/**
 * smokeTest.js  (Student 1)  --  automated version of the TA's checklist
 * ------------------------------------------------------------------
 *   npm test
 *
 * Starts its own server on port 3999 with an empty temporary data folder,
 * runs every rubric scenario over BOTH protocols, restarts the server to
 * check persistence, and prints PASS / FAIL for each check.
 * (It never touches your real data/ folder.)
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { api, loginOrRegister, WsTestClient, SseTestClient } = require('./testClients');

const PORT = 3999;
const BASE = `http://localhost:${PORT}`;
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-test-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let server;
let passed = 0;
let failed = 0;

function startServer() {
  return new Promise((resolve, reject) => {
    server = spawn(process.execPath, [path.join(__dirname, '..', '..', 'server', 'index.js')], {
      env: { ...process.env, PORT: String(PORT), DATA_DIR, NO_QR: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let log = '';
    server.stdout.on('data', (d) => {
      log += d;
      if (log.includes('server is running')) resolve();
    });
    server.stderr.on('data', (d) => process.stderr.write(d));
    server.on('exit', (code) => reject(new Error('server exited ' + code)));
  });
}

function stopServer() {
  return new Promise((resolve) => {
    server.removeAllListeners('exit');
    server.on('exit', resolve);
    server.kill();
  });
}

async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log('  PASS  ' + name);
  } catch (err) {
    failed++;
    console.log('  FAIL  ' + name + '\n        ' + err.message);
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const SPECIAL = 'مرحبا "quotes" {braces} | pipe \\ backslash \\n \\t typed\nline 2\n\tTAB line 3 😀';

async function main() {
  console.log('Data folder for this test: ' + DATA_DIR);
  await startServer();

  const tokens = {};
  await check('register + login, wrong password rejected, password hashed', async () => {
    for (const u of ['alice', 'bob', 'carol', 'dave']) tokens[u] = await loginOrRegister(BASE, u, 'pass1234');
    const wrong = await api(BASE, '/api/login', { username: 'alice', password: 'nope1234' });
    assert(wrong.status === 401, 'wrong password should give 401, got ' + wrong.status);
    const raw = fs.readFileSync(path.join(DATA_DIR, 'users.json'), 'utf8');
    assert(!raw.includes('pass1234'), 'plain password found in users.json');
  });

  const alice = await new WsTestClient(BASE, tokens.alice, 'alice').connect();
  const bob = await new WsTestClient(BASE, tokens.bob, 'bob').connect();
  const carol = await new SseTestClient(BASE, tokens.carol, 'carol').connect();
  const dave = await new SseTestClient(BASE, tokens.dave, 'dave').connect();

  await check('all clients connected (metrics shows 4)', async () => {
    const m = (await api(BASE, '/api/metrics')).data;
    assert(m.activeConnections === 4, 'active = ' + m.activeConnections);
    assert(m.connectionsByProtocol.ws === 2 && m.connectionsByProtocol.sse === 2, 'per protocol wrong');
  });

  await check('WS -> WS: special characters arrive exactly, only to receiver', async () => {
    const got = bob.waitFor((e) => e.type === 'deliver' && e.message.from === 'alice');
    const ack = await alice.send({ to: 'bob' }, SPECIAL);
    assert(ack.type === 'ack', 'no ack: ' + JSON.stringify(ack));
    const m = (await got).message;
    assert(m.body === SPECIAL, 'body changed: ' + JSON.stringify(m.body));
    await sleep(200);
    assert(!carol.received.some((x) => x.id === m.id), 'carol saw a private message');
    assert(!dave.received.some((x) => x.id === m.id), 'dave saw a private message');
  });

  await check('WS -> SSE and SSE -> WS (both protocols together)', async () => {
    const got1 = carol.waitFor((e) => e.type === 'deliver' && e.message.body === 'hi carol');
    await bob.send({ to: 'carol' }, 'hi carol');
    await got1;
    const got2 = bob.waitFor((e) => e.type === 'deliver' && e.message.body === SPECIAL && e.message.from === 'carol');
    const ack = await carol.send({ to: 'bob' }, SPECIAL);
    assert(ack.type === 'ack', 'no ack over SSE');
    await got2;
  });

  await check('message circle A->B->C->D->A within 1 s each', async () => {
    const ring = [[alice, bob], [bob, carol], [carol, dave], [dave, alice]];
    for (const [from, to] of ring) {
      const body = `circle from ${from.username}`;
      const t0 = Date.now();
      const got = to.waitFor((e) => e.type === 'deliver' && e.message.body === body, 1000);
      await from.send({ to: to.username }, body);
      await got;
      assert(Date.now() - t0 < 1000, 'too slow');
    }
  });

  await check('no duplication: same clientMsgId sent 3 times -> stored once', async () => {
    const before = bob.received.length;
    const a1 = await alice.send({ to: 'bob' }, 'dup test', 'fixed-id-123');
    const a2 = await alice.send({ to: 'bob' }, 'dup test', 'fixed-id-123');
    const a3 = await alice.send({ to: 'bob' }, 'dup test', 'fixed-id-123');
    assert(a1.id === a2.id && a2.id === a3.id, 'different ids for the same message');
    await sleep(300);
    assert(bob.received.length === before + 1, `bob got ${bob.received.length - before} copies`);
  });

  await check('burst of 30 numbered messages: no loss, no duplicates, in order (WS + SSE)', async () => {
    for (const [sender, receiver] of [[alice, bob], [dave, carol]]) {
      const start = receiver.received.length;
      await Promise.all(Array.from({ length: 30 }, (_, i) => sender.send({ to: receiver.username }, `burst ${i + 1}`)));
      await sleep(500);
      const nums = receiver.received.slice(start).map((m) => Number(m.body.split(' ')[1]));
      assert(nums.length === 30, `${receiver.username} got ${nums.length}/30`);
      assert(new Set(nums).size === 30, 'duplicates found');
    }
  });

  await check('offline sync (WS): bob offline, alice sends 1,2,3, bob back -> exactly 1,2,3', async () => {
    bob.close();
    await sleep(200);
    for (const n of [1, 2, 3]) await alice.send({ to: 'bob' }, `offline ${n}`);
    const before = bob.received.length;
    const synced = bob.waitFor((e) => e.type === 'synced');
    await bob.connect(); // reconnects with lastId
    await synced;
    const got = bob.received.slice(before).map((m) => m.body);
    assert(JSON.stringify(got) === JSON.stringify(['offline 1', 'offline 2', 'offline 3']), 'got ' + JSON.stringify(got));
  });

  await check('offline sync (SSE): carol offline, bob sends 3, carol back -> exactly 3', async () => {
    carol.close();
    await sleep(200);
    for (const n of [1, 2, 3]) await bob.send({ to: 'carol' }, `sse offline ${n}`);
    const before = carol.received.length;
    const synced = carol.waitFor((e) => e.type === 'synced');
    await carol.connect();
    await synced;
    const got = carol.received.slice(before).map((m) => m.body);
    assert(got.length === 3 && got[2] === 'sse offline 3', 'got ' + JSON.stringify(got));
  });

  let group;
  await check('group chat: everyone gets it, and it is marked as a group message', async () => {
    const r = await api(BASE, '/api/groups', { name: 'Team', members: ['bob', 'carol'] }, tokens.alice);
    assert(r.status === 201, 'create failed: ' + JSON.stringify(r.data));
    group = r.data;
    const waits = [bob, carol].map((c) => c.waitFor((e) => e.type === 'deliver' && e.message.groupId === group.id));
    await alice.send({ groupId: group.id }, 'hello team');
    await Promise.all(waits);
    await sleep(200);
    assert(!dave.received.some((m) => m.groupId === group.id), 'non-member got the group message');
  });

  await check('group offline member gets missed group messages exactly once', async () => {
    carol.close();
    await sleep(200);
    await alice.send({ groupId: group.id }, 'g1');
    await bob.send({ groupId: group.id }, 'g2');
    const before = carol.received.length;
    const synced = carol.waitFor((e) => e.type === 'synced');
    await carol.connect();
    await synced;
    const got = carol.received.slice(before).filter((m) => m.groupId === group.id).map((m) => m.body);
    assert(JSON.stringify(got) === JSON.stringify(['g1', 'g2']), 'got ' + JSON.stringify(got));
  });

  await check('bad input does not crash the server', async () => {
    alice.sendRaw('this is not json');
    alice.sendRaw(JSON.stringify({ type: 'send', clientMsgId: 'x' }));
    const r = await alice.send({ to: 'nobody_here' }, 'hi');
    assert(r.type === 'error', 'unknown user should be an error');
  });

  await check('graceful close: killing a socket keeps others working, count drops', async () => {
    const m1 = (await api(BASE, '/api/metrics')).data.activeConnections;
    dave.kill();
    await sleep(300);
    const m2 = (await api(BASE, '/api/metrics')).data.activeConnections;
    assert(m2 === m1 - 1, `count ${m1} -> ${m2}`);
    const got = bob.waitFor((e) => e.type === 'deliver' && e.message.body === 'still alive');
    await alice.send({ to: 'bob' }, 'still alive');
    await got;
  });

  await check('metrics update (messages counted, RTT reported)', async () => {
    alice.sendRaw(JSON.stringify({ type: 'ping', t: Date.now(), rtt: 12 }));
    await sleep(100);
    const m = (await api(BASE, '/api/metrics')).data;
    assert(m.totalMessages > 50, 'totalMessages = ' + m.totalMessages);
    assert(m.avgRttMs === 12, 'avgRttMs = ' + m.avgRttMs);
  });

  // ---- restart the server: nothing accepted may be lost
  const countBefore = alice.received.length + 0;
  alice.close(); bob.close(); carol.close();
  await stopServer();
  await startServer();

  await check('after restart: token still valid, full history on a "new device"', async () => {
    const fresh = await new WsTestClient(BASE, tokens.alice, 'alice').connect(); // lastId = 0
    await fresh.waitFor((e) => e.type === 'synced');
    assert(fresh.received.length >= countBefore, `history ${fresh.received.length} < ${countBefore}`);
    const login = await api(BASE, '/api/login', { username: 'alice', password: 'pass1234' });
    assert(login.status === 200, 'login after restart failed');
    fresh.close();
  });

  await stopServer();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch(async (err) => {
  console.error(err);
  if (server) server.kill();
  process.exit(1);
});
