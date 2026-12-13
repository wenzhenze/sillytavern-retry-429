import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { init, nextProfile, socksReady } from '../server/sillytavern-retry-proxy.mjs';

const db = new DatabaseSync(':memory:');
db.exec(`
    CREATE TABLE ProfileItem(IndexId, Subid, IsSub, Remarks, Address);
    CREATE TABLE ProfileExItem(IndexId, Sort);
    CREATE TABLE SubItem(Id);
    INSERT INTO SubItem VALUES ('A'), ('B');
    INSERT INTO ProfileItem VALUES
        ('a','A',1,'Alpha','1'), ('b','B',1,'Beta','2'),
        ('c','A',1,'Charlie','3'), ('d','A',1,'Delta','4'),
        ('e','A',0,'Manual','5');
    INSERT INTO ProfileExItem VALUES ('a',2),('c',1),('d',3);
`);
assert.equal(nextProfile(db, 'c').id, 'a');
assert.equal(nextProfile(db, 'a').id, 'd');
assert.equal(nextProfile(db, 'd').id, 'c');
for (const id of ['b', 'unknown', 'e']) assert.throws(() => nextProfile(db, id));
assert.throws(() => nextProfile(db, 'a', 'B'));
db.exec("UPDATE ProfileItem SET Remarks='Alpha' WHERE IndexId='d'");
assert.equal(nextProfile(db, 'a').filter, '4');
db.exec("UPDATE ProfileItem SET Address='1' WHERE IndexId='d'");
assert.throws(() => nextProfile(db, 'a'));
db.close();
let handler;
init({ post(path, callback) { handler = callback; } });
assert.equal(await handler({}, { sendStatus: code => code }), 403);
for (const code of [0, 255]) {
    const server = createServer(socket => socket.once('data', data => {
        assert.deepEqual([...data], [5, 1, 0]);
        socket.end(Buffer.from([5, code]));
    })).listen(0, '127.0.0.1');
    await once(server, 'listening');
    assert.equal(await socksReady(server.address().port), code === 0);
    server.close();
}
console.log('Passed subscription rotation, ambiguity, admin and SOCKS5 checks');
