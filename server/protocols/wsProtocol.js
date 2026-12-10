/**
 * wsProtocol.js  (Student 2)  --  PROTOCOL A: JSON over WebSocket
 * ------------------------------------------------------------------
 * One full-duplex TCP connection per device:   ws://<laptop-ip>:3000/ws?token=...&lastId=N
 *
 * Rules of Protocol A:
 *   - Every WebSocket text frame carries EXACTLY ONE JSON object (an "envelope").
 *     WebSocket has its own framing (length in the frame header), so two
 *     messages are never merged and one message is never split, even though
 *     TCP itself is just a stream of bytes.
 *   - client -> server : { type: "send", clientMsgId, to | groupId, body, enc, ts }
 *                        { type: "ping", t, rtt }
 *   - server -> client : { type: "ack", clientMsgId, id }
 *                        { type: "deliver", message }
 *                        { type: "synced", lastId }   (end of the offline catch-up)
 *                        { type: "pong", t } | { type: "presence", online } |
 *                        { type: "users" } | { type: "group", group } | { type: "error", error }
 *   - On connect the server first sends every message with id > lastId (sync).
 *   - Server sends a WebSocket ping frame every 3 s; no answer for 8 s = dead.
 */
const { WebSocketServer } = require('ws');
const auth = require('../auth/auth');
const cm = require('../core/connectionManager');
const router = require('../core/router');
const metrics = require('../metrics/metrics');

const PING_EVERY_MS = 3000;

function attach(httpServer) {
  const wss = new WebSocketServer({ server: httpServer, path: '/ws', maxPayload: 256 * 1024 });

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url, 'http://localhost');
    const username = auth.userFromToken(url.searchParams.get('token'));
    if (!username) {
      ws.close(4001, 'unauthorized'); // custom close code the client understands
      return;
    }
    const lastSeenId = parseInt(url.searchParams.get('lastId') || '0', 10) || 0;

    // How the core sends one envelope to this device: one JSON object = one frame.
    const send = (envelope) => {
      if (ws.readyState !== ws.OPEN) return;
      const text = JSON.stringify(envelope);
      ws.send(text);
      metrics.recordOut(Buffer.byteLength(text));
    };
    const conn = cm.add(username, 'ws', send, () => ws.terminate());

    ws.on('pong', () => cm.alive(conn.id)); // answer to our ping frame

    ws.on('message', (data, isBinary) => {
      cm.alive(conn.id);
      metrics.recordIn(data.length);
      if (isBinary) return conn.send({ type: 'error', error: 'binary frames are not supported' });

      let env;
      try {
        env = JSON.parse(data.toString('utf8'));
      } catch (err) {
        return conn.send({ type: 'error', error: 'invalid JSON' });
      }

      try {
        switch (env.type) {
          case 'ping':
            cm.setRtt(conn.id, env.rtt);
            conn.send({ type: 'pong', t: env.t });
            break;
          case 'send':
            conn.send(router.handleSend(username, env, 'ws'));
            break;
          default:
            conn.send({ type: 'error', error: `unknown type "${env.type}"` });
        }
      } catch (err) {
        console.error('[ws] error while handling a message:', err);
        conn.send({ type: 'error', clientMsgId: env.clientMsgId || null, error: 'server error' });
      }
    });

    // Closing one socket must never affect the others.
    ws.on('close', () => cm.remove(conn.id));
    ws.on('error', (err) => {
      console.warn(`[ws] socket error (${username}): ${err.message}`);
      cm.remove(conn.id);
    });

    // First thing after connecting: catch up on everything missed while offline.
    router.syncConnection(conn, lastSeenId);
  });

  // Heartbeat: a ping frame to every client every 3 s. The 'pong' marks them alive.
  setInterval(() => {
    for (const ws of wss.clients) {
      try {
        ws.ping();
      } catch (err) {
        /* socket already broken, the reaper will remove it */
      }
    }
  }, PING_EVERY_MS).unref();

  console.log('[ws] Protocol A ready at /ws');
  return wss;
}

module.exports = { attach };
