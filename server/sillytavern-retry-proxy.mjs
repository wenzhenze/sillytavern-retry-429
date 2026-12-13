import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Socket } from 'node:net';
import { promisify } from 'node:util';

const script = fileURLToPath(new URL('./v2rayN.ps1', import.meta.url));
const run = promisify(execFile);
const tagPattern = /^[^\u0000-\u001f\u007f]+$/;
const cooldownMs = 5000;

export const info = {
    id: 'retry-proxy',
    name: 'Retry proxy failover',
    description: 'Rotate v2rayN subscription nodes or V2Fly outbounds.',
};

function readConfig() {
    if (process.env.ST_RETRY_PROXY_MODE === 'v2rayN' || (!process.env.ST_RETRY_PROXY_BALANCER && existsSync(script))) return { desktop: true };
    const { ST_RETRY_PROXY_OUTBOUNDS, ST_RETRY_PROXY_BALANCER, ST_RETRY_PROXY_API, ST_RETRY_PROXY_V2RAY } = process.env;
    if (!ST_RETRY_PROXY_OUTBOUNDS || !tagPattern.test(ST_RETRY_PROXY_BALANCER ?? '')) return null;

    const address = ST_RETRY_PROXY_API || '127.0.0.1:10085';
    const port = /^(?:127\.0\.0\.1|\[::1\]):([0-9]{1,5})$/.exec(address)?.[1];
    if (!port || Number(port) < 1 || Number(port) > 65535) return null;

    try {
        const tags = JSON.parse(ST_RETRY_PROXY_OUTBOUNDS);
        if (!Array.isArray(tags) || tags.some(tag => typeof tag !== 'string' || !tag.trim() || !tagPattern.test(tag))) return null;
        const outbounds = [...new Set(tags)];
        if (outbounds.length < 2) return null;
        return { balancer: ST_RETRY_PROXY_BALANCER, address, outbounds, executable: ST_RETRY_PROXY_V2RAY || 'v2ray' };
    } catch {
        return null;
    }
}

async function switchOutbound({ desktop, executable, address, balancer, outbounds }) {
    if (desktop) return switchDesktop();
    const options = { timeout: 5000, maxBuffer: 32 * 1024, windowsHide: true };
    const target = ['-s', address, '-t', '3'];
    const { stdout } = await run(executable, ['api', 'bi', '-json', ...target, '--', balancer], options);
    const current = JSON.parse(stdout).balancer;
    if (!current) throw new Error('Balancer information missing');

    const candidates = current.principleTarget?.tag ?? [];
    const active = current.override?.target || (candidates.length === 1 ? candidates[0] : null);
    const index = outbounds.indexOf(active);
    if (index < 0) throw new Error('The active outbound is ambiguous or absent from the configured list');

    const next = outbounds[(index + 1) % outbounds.length];
    await run(executable, ['api', 'bo', ...target, '-b', balancer, '--', next], options);
}

export function init(router) {
    const config = readConfig();
    let inFlight;
    let lastSwitch = 0;

    router.post('/switch', async (request, response) => {
        if (request.user?.profile?.admin !== true) return response.sendStatus(403);
        if (!config) return response.sendStatus(503);
        if (!config.desktop && Date.now() - lastSwitch < cooldownMs) return response.json({ switched: true, shared: true });

        try {
            inFlight ??= switchOutbound(config).then(() => { lastSwitch = Date.now(); }).finally(() => { inFlight = undefined; });
            await inFlight;
            return response.json({ switched: true });
        } catch (error) {
            console.warn('[retry-proxy] Switch failed:', config.desktop ? error.stage ?? 'v2rayN unavailable' : error.code ?? error.message);
            return response.sendStatus(502);
        }
    });
}

function fail(stage) {
    throw Object.assign(new Error(stage), { stage });
}

export function nextProfile(db, current, group = '') {
    const nodes = db.prepare(`
        SELECT p.IndexId AS id, p.Remarks AS label, p.Address AS host, p.Subid AS subscription
        FROM ProfileItem p JOIN SubItem s ON s.Id=p.Subid
        LEFT JOIN ProfileExItem e ON e.IndexId=p.IndexId
        WHERE p.Subid=(SELECT Subid FROM ProfileItem WHERE IndexId=?)
        AND p.Subid<>'' AND p.IsSub=1
        ORDER BY COALESCE(e.Sort,0), p.rowid`).all(current);
    const index = nodes.findIndex(node => node.id === current);
    if (index < 0 || nodes.length < 2) fail('Need two subscribed profiles in the active subscription');
    const next = nodes[(index + 1) % nodes.length];
    if (group && group !== next.subscription) fail('Select the active subscription in v2rayN');
    // The desktop filter performs LIKE matching on both fields across visible groups.
    const lookup = db.prepare("SELECT IndexId AS id FROM ProfileItem WHERE (Remarks LIKE ? OR Address LIKE ?) AND (?='' OR Subid=?)");
    for (const filter of [next.label, next.host]) {
        if (!filter?.trim() || /['\x00-\x1f]/.test(filter)) continue;
        const matches = lookup.all('%' + filter + '%', '%' + filter + '%', group, group);
        if (matches.length === 1 && matches[0].id === next.id) return { id: next.id, filter };
    }
    fail('The next node needs a unique name or address');
}

async function desktop(action, extra = {}) {
    try {
        const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-File', script, action],
            { windowsHide: true, timeout: 7000, env: { ...process.env, ...extra } });
        return stdout.trim();
    } catch (e) {
        fail(e.stderr?.match(/VN_[A-Z_]+/)?.[0] ?? 'Check PowerShell policy, script path and v2rayN window');
    }
}

export function socksReady(port = 10808) {
    return new Promise(resolve => {
        const socket = new Socket();
        const finish = ok => { socket.destroy(); resolve(ok); };
        let reply = Buffer.alloc(0);
        socket.setTimeout(600, () => finish(false));
        socket.on('error', () => finish(false));
        socket.on('end', () => finish(false));
        socket.on('data', data => {
            reply = Buffer.concat([reply, data]);
            if (reply.length >= 2) finish(reply[0] === 5 && reply[1] === 0);
        });
        socket.connect(port, '127.0.0.1', () => socket.write(Buffer.from([5, 1, 0])));
    });
}

async function switchDesktop() {
    const { DatabaseSync } = await import('node:sqlite');
    const { pid, folder } = JSON.parse(await desktop('Locate'));
    const dir = process.env.ST_RETRY_GUI_CONFIG || join(folder, 'guiConfigs');
    const config = join(dir, 'guiNConfig.json');
    const readConfigFile = async () => JSON.parse((await readFile(config, 'utf8')).replace(/^\uFEFF/, ''));
    const current = async () => (await readConfigFile()).IndexId;
    const { IndexId: id, SubIndexId: group } = await readConfigFile();
    const db = new DatabaseSync(join(dir, 'guiNDB.db'), { readOnly: true });
    let next;
    try { next = nextProfile(db, id, group || ''); } finally { db.close(); }
    if (!await socksReady()) fail('SOCKS5 unavailable on 127.0.0.1:10808');
    await desktop('Select', { VN_PID: String(pid), VN_LABEL: next.filter, VN_CONFIG: config, VN_CURRENT: id, VN_GROUP: group || '' });
    const deadline = Date.now() + 7000;
    let confirmedAt = 0;
    while (Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 250));
        const active = await current().catch(() => null);
        if (active && active !== id && active !== next.id) fail('Unexpected active profile');
        if (active !== next.id) continue;
        confirmedAt ||= Date.now();
        // v2rayN saves IndexId before it reloads the core.
        if (Date.now() - confirmedAt >= 1500 && await socksReady() && await current() === next.id) return;
    }
    fail('Active profile or SOCKS5 not confirmed');
}
