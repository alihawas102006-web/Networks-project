/**
 * sseProtocol.js  (Student 2)  --  PROTOCOL B: Server-Sent Events + HTTP POST
 * ------------------------------------------------------------------
 * Two separate channels instead of one socket:
 *
 *   server -> client :  GET  /api/events?token=...&lastId=N     (one long-lived HTTP response)
 *   client -> server :  POST /api/send   (one HTTP request per message, ack in the response)
 *                       POST /api/ping   (heartbeat every 3 s: { connId, rtt })
 *
 * SSE wire format (text/event-stream). Each event is:
 *
 *       id: 42                       <- only on "deliver" events = message id
 *       data: {"type":"deliver",...}  <- ONE line of JSON
 *       <empty line>                  <- end of the event
 *
 * Because JSON.stringify turns a real new-line inside the text into the two
 * characters \n, the JSON is always one line, so a multi-line message is
 * still exactly one event (never split).
 *
 * The browser's EventSource remembers the last "id:" and sends it back in
 * the "Last-Event-ID" header when it reconnects -> the server resumes from there.
 */
const express = require('express');
const auth = require('../auth/auth');
const cm = require('../core/connectionManager');
const router = require('../core/router');
const metrics = require('../metrics/metrics');

const KEEPALIVE_EVERY_MS = 3000;

function createRouter() {
  const r = express.Router();

  // ---------------------------------------------------------- server -> client stream
  r.get('/events', (req, res) => {
    const username = auth.userFromToken(auth.tokenFromRequest(req));
    if (!username) return res.status(401).end();

    // Resume point: the bigger of ?lastId= and the Last-Event-ID header.
    const fromQuery = parseInt(req.query.lastId || '0', 10) || 0;
    const fromHeader = parseInt(req.headers['last-event-id'] || '0', 10) || 0;
    const lastSeenId = Math.max(fromQuery, fromHeader);

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.socket.setNoDelay(true); // send small events immediately (no Nagle delay)
    res.write('retry: 1000\n\n'); // ask the browser to retry after 1 s if the stream breaks

    // One envelope = one SSE event.
    const send = (envelope) => {
      let chunk = '';
      if (envelope.type === 'deliver') chunk += `id: ${envelope.message.id}\n`;
      chunk += `data: ${JSON.stringify(envelope)}\n\n`;
      res.write(chunk);
      metrics.recordOut(Buffer.byteLength(chunk));
    };
    const conn = cm.add(username, 'sse', send, () => res.end());

    // Tell the client its connection id (it needs it for /api/ping).
    send({ type: 'welcome', connId: conn.id });
    router.syncConnection(conn, lastSeenId);

    // A small event every 3 s lets the CLIENT notice a dead stream (watchdog).
    const keepalive = setInterval(() => send({ type: 'ping', t: Date.now() }), KEEPALIVE_EVERY_MS);

    req.on('close', () => {
      clearInterval(keepalive);
      cm.remove(conn.id);
    });
  });

  // ---------------------------------------------------------- client -> server messages
  r.post('/send', auth.requireAuth, (req, res) => {
    metrics.recordIn(Number(req.headers['content-length']) || 0);
    const env = req.body || {};
    try {
      const reply = router.handleSend(req.username, env, 'sse');
      res.status(reply.type === 'ack' ? 200 : 400).json(reply);
    } catch (err) {
      console.error('[sse] error while handling a message:', err);
      res.status(500).json({ type: 'error', clientMsgId: env.clientMsgId || null, error: 'server error' });
    }
  });

  // ---------------------------------------------------------- heartbeat from client
  r.post('/ping', auth.requireAuth, (req, res) => {
    const conn = cm.get(Number(req.body && req.body.connId));
    if (conn && conn.username === req.username) {
      cm.alive(conn.id);
      cm.setRtt(conn.id, req.body.rtt);
      return res.json({ type: 'pong' });
    }
    res.status(404).json({ type: 'error', error: 'unknown connection' }); // client will reconnect
  });

  console.log('[sse] Protocol B ready at /api/events + /api/send');
  return r;
}

module.exports = { createRouter };
