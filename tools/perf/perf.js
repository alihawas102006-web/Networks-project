/**
 * perf.js  (Student 3)  --  performance measurements for the report
 * ------------------------------------------------------------------
 * Opens N test clients against a RUNNING server, sends numbered messages and
 * measures the latency (time from "send" to "received by the other client").
 * Sender and receiver run in this same process, so they share one clock.
 *
 * Usage (server must be running, e.g. npm start in another terminal):
 *   node tools/perf/perf.js --protocol ws  --clients 2  --messages 50
 *   node tools/perf/perf.js --protocol sse --clients 2  --messages 50
 *   node tools/perf/perf.js --protocol ws  --clients 20 --messages 50          (scalability)
 *   node tools/perf/perf.js --protocol ws  --clients 10 --mode group           (group fan-out)
 *   node tools/perf/perf.js --protocol ws  --mode burst --messages 500         (throughput)
 *   node tools/perf/perf.js --url http://192.168.1.10:3000 ...                 (run from ANOTHER laptop over Wi-Fi)
 *
 * Options: --url  --protocol ws|sse  --clients N  --messages M  --size BYTES
 *          --interval MS (pause between sends)  --mode pair|group|burst  --label NAME
 * Results: a summary in the terminal + a CSV in tools/perf/results/ (for tables/charts).
 */
const fs = require('fs');
const path = require('path');
const { api, loginOrRegister, WsTestClient, SseTestClient } = require('../test/testClients');

// ---------------------------------------------------------------- options
function parseArgs() {
  const opts = { url: 'http://localhost:3000', protocol: 'ws', clients: 2, messages: 50, size: 100, interval: 100, mode: 'pair', label: '' };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i].replace(/^--/, '');
    if (!(key in opts)) throw new Error('unknown option --' + key);
    opts[key] = typeof opts[key] === 'number' ? Number(argv[i + 1]) : argv[i + 1];
  }
  if (opts.clients < 2) opts.clients = 2;
  if (!opts.label) opts.label = `${opts.mode}-${opts.protocol}-${opts.clients}clients-${opts.size}B`;
  return opts;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function stats(values) {
  const s = [...values].sort((a, b) => a - b);
  const avg = s.reduce((a, b) => a + b, 0) / s.length;
  const pct = (p) => s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
  return { count: s.length, avg, min: s[0], median: pct(50), p95: pct(95), max: s[s.length - 1] };
}

/** Body of exactly `size` characters starting with "#n ". */
function makeBody(n, size) {
  const head = `#${n} `;
  return head + 'x'.repeat(Math.max(0, size - head.length));
}

// ---------------------------------------------------------------- main
async function main() {
  const o = parseArgs();
  console.log(`\nPerf test: ${JSON.stringify(o)}`);
  const Client = o.protocol === 'sse' ? SseTestClient : WsTestClient;

  // 1. create / log in perf users and connect them
  const clients = [];
  for (let i = 1; i <= o.clients; i++) {
    const name = `perf${i}`;
    const token = await loginOrRegister(o.url, name, 'perf1234');
    clients.push(await new Client(o.url, token, name).connect());
  }
  await sleep(500); // let the initial sync finish
  for (const c of clients) { c.received = []; c.onDeliver = null; }
  console.log(`connected ${clients.length} ${o.protocol.toUpperCase()} clients`);

  const sender = clients[0];
  const rows = []; // CSV rows
  let latencies = [];

  if (o.mode === 'pair' || o.mode === 'burst') {
    // 2a. sender -> receiver; other clients just stay connected (load)
    const receiver = clients[1];
    const sentAt = new Map();
    const recvAt = new Map();
    let done;
    const allIn = new Promise((r) => { done = r; });
    receiver.onDeliver = (m) => {
      const n = Number(m.body.slice(1, m.body.indexOf(' ')));
      if (sentAt.has(n) && !recvAt.has(n)) {
        recvAt.set(n, performance.now());
        if (recvAt.size === o.messages) done();
      }
    };

    const t0 = performance.now();
    for (let n = 1; n <= o.messages; n++) {
      sentAt.set(n, performance.now());
      const p = sender.send({ to: receiver.username }, makeBody(n, o.size));
      if (o.mode === 'pair') { await p; await sleep(o.interval); }
    }
    await Promise.race([allIn, sleep(30000)]);
    const totalMs = performance.now() - t0;

    for (let n = 1; n <= o.messages; n++) {
      const lat = recvAt.has(n) ? recvAt.get(n) - sentAt.get(n) : null;
      rows.push([n, o.protocol, o.clients, o.size, lat === null ? 'LOST' : lat.toFixed(2)]);
      if (lat !== null) latencies.push(lat);
    }
    const lost = o.messages - recvAt.size;
    if (o.mode === 'burst') {
      console.log(`burst: ${recvAt.size}/${o.messages} messages in ${totalMs.toFixed(0)} ms -> ${(recvAt.size / (totalMs / 1000)).toFixed(1)} msg/s`);
    }
    console.log(`lost: ${lost}`);
  } else if (o.mode === 'group') {
    // 2b. one group with everybody; latency = time until the LAST member got it
    const g = (await api(o.url, '/api/groups', { name: 'perf group', members: clients.slice(1).map((c) => c.username) }, sender.token)).data;
    for (let n = 1; n <= o.messages; n++) {
      const body = makeBody(n, o.size);
      const waits = clients.slice(1).map((c) => c.waitFor((e) => e.type === 'deliver' && e.message.body === body, 10000));
      const start = performance.now();
      await sender.send({ groupId: g.id }, body);
      await Promise.all(waits);
      const lat = performance.now() - start;
      latencies.push(lat);
      rows.push([n, o.protocol, o.clients, o.size, lat.toFixed(2)]);
      await sleep(o.interval);
    }
  } else {
    throw new Error('mode must be pair, group or burst');
  }

  // 3. summary + CSV
  const s = stats(latencies);
  console.log(`latency (ms): avg ${s.avg.toFixed(2)} | min ${s.min.toFixed(2)} | median ${s.median.toFixed(2)} | p95 ${s.p95.toFixed(2)} | max ${s.max.toFixed(2)}  (${s.count} samples)`);

  const dir = path.join(__dirname, 'results');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, o.label + '.csv');
  fs.writeFileSync(file, 'n,protocol,clients,size_bytes,latency_ms\n' + rows.map((r) => r.join(',')).join('\n') + '\n');
  console.log('saved ' + path.relative(process.cwd(), file));

  for (const c of clients) c.close();
  setTimeout(() => process.exit(0), 200);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
