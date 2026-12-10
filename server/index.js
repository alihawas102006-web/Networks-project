/**
 * index.js  (Student 1)  --  starts everything
 * ------------------------------------------------------------------
 *   npm start                 -> http://<laptop-ip>:3000
 *   PORT=4000 npm start       -> other port
 *
 * One HTTP server (port 3000) is shared by:
 *   - the web client files (client/ folder)
 *   - the REST API under /api (auth, groups, metrics, Protocol B)
 *   - the WebSocket endpoint /ws (Protocol A)
 * Both protocols run at the same time; each phone chooses one on the login page.
 */
const http = require('http');
const os = require('os');
const path = require('path');
const express = require('express');
const qrcode = require('qrcode-terminal');

const db = require('./db/database');
const store = require('./core/messageStore');
const cm = require('./core/connectionManager');
const groups = require('./groups/groups');
const auth = require('./auth/auth');
const metrics = require('./metrics/metrics');
const wsProtocol = require('./protocols/wsProtocol');
const sseProtocol = require('./protocols/sseProtocol');

const PORT = Number(process.env.PORT) || 3000;

// ---------------------------------------------------------------- load saved data
db.load();
store.init();
groups.init();

// ---------------------------------------------------------------- HTTP app
const app = express();
app.use(express.json({ limit: '128kb' }));

// The web client (HTML/CSS/JS) + the encryption library for the browser.
app.use(express.static(path.join(__dirname, '..', 'client')));
app.get('/vendor/nacl.min.js', (req, res) => res.sendFile(require.resolve('tweetnacl/nacl-fast.min.js')));

// REST API
app.use('/api', auth.createRouter({ onUsersChanged: () => cm.broadcast({ type: 'users' }) }));
app.use('/api', groups.createRouter(auth.requireAuth, cm.sendToUser));
app.use('/api', metrics.createRouter());
app.use('/api', sseProtocol.createRouter()); // Protocol B

// Bad JSON in a request body -> clean 400 instead of an HTML error page.
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') return res.status(400).json({ type: 'error', error: 'invalid JSON' });
  console.error('[http] error:', err);
  res.status(500).json({ type: 'error', error: 'server error' });
});

const server = http.createServer(app);
wsProtocol.attach(server); // Protocol A shares the same port
cm.startReaper();

// Never let one bad client crash the whole server.
process.on('uncaughtException', (err) => console.error('[server] uncaught exception:', err));
process.on('unhandledRejection', (err) => console.error('[server] unhandled rejection:', err));

// ---------------------------------------------------------------- start
/** All IPv4 addresses of this laptop on the local network. */
function lanAddresses() {
  const list = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family === 'IPv4' && !a.internal) list.push({ name, address: a.address });
    }
  }
  return list;
}

server.listen(PORT, '0.0.0.0', () => {
  const addrs = lanAddresses();
  console.log('\n==============================================');
  console.log(' CSEN 503 messaging server is running');
  console.log(`   this laptop : http://localhost:${PORT}`);
  for (const a of addrs) console.log(`   ${a.name.padEnd(11).slice(0, 11)} : http://${a.address}:${PORT}`);
  console.log(`   dashboard   : http://localhost:${PORT}/dashboard.html`);
  console.log('==============================================');
  // QR code for the first private address (phones scan it to join).
  const best = addrs.find((a) => /^(192\.168|10\.|172\.(1[6-9]|2\d|3[01]))/.test(a.address)) || addrs[0];
  if (best && !process.env.NO_QR) {
    console.log(`Scan to open http://${best.address}:${PORT} on a phone:`);
    qrcode.generate(`http://${best.address}:${PORT}`, { small: true });
  }
});
