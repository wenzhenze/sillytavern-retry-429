import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const tagPattern = /^[^\u0000-\u001f\u007f]+$/;
const cooldownMs = 5000;

export const info = {
    id: 'retry-proxy',
    name: 'Retry proxy failover',
    description: 'Switch the dedicated SillyTavern V2Ray outbound group.',
};

function readConfig() {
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

async function switchOutbound({ executable, address, balancer, outbounds }) {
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
        if (Date.now() - lastSwitch < cooldownMs) return response.json({ switched: true, shared: true });

        try {
            inFlight ??= switchOutbound(config).then(() => { lastSwitch = Date.now(); }).finally(() => { inFlight = undefined; });
            await inFlight;
            return response.json({ switched: true });
        } catch (error) {
            console.warn('[retry-proxy] V2Ray outbound switch failed:', error.code ?? error.message);
            return response.sendStatus(502);
        }
    });
}
