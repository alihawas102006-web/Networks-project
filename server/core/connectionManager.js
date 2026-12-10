/**
 * connectionManager.js  (Student 1)
 * ------------------------------------------------------------------
 * Keeps track of every open connection, no matter which protocol it uses.
 *
 * A "connection" is one device (phone tab / laptop tab) connected over
 * Protocol A (WebSocket) or Protocol B (SSE). One user can have several
 * connections at the same time (e.g. phone + laptop).
 *
 * The protocol adapters only need 3 functions:
 *    add(username, protocol, sendFn, closeFn) -> conn
 *    alive(connId)      (call whenever we hear from the device)
 *    remove(connId)     (call when the socket closes)
 *
 * Dead connections: a phone in airplane mode does NOT close its TCP
 * connection (no FIN packet is ever sent), so the server would think it is
 * still online forever. The "reaper" below closes every connection that has
 * not been heard from for 8 seconds. WebSocket pings every 3 s and SSE
 * client pings every 3 s keep healthy connections alive.
 */
const DEAD_AFTER_MS = 8000;
const REAPER_EVERY_MS = 2000;

const conns = new Map(); // connId -> conn
let nextConnId = 1;

/** Register a new connection. sendFn(envelope) must deliver one envelope to the device. */
function add(username, protocol, sendFn, closeFn) {
  const wasOnline = isOnline(username);
  const conn = {
    id: nextConnId++,
    username,
    protocol, // 'ws' or 'sse'
    connectedAt: Date.now(),
    lastAlive: Date.now(),
    rtt: null, // average send->ack time reported by the device (ms)
    send(envelope) {
      try {
        sendFn(envelope);
      } catch (err) {
        // A broken socket must never crash the server.
        console.warn(`[conn ${conn.id}] send failed: ${err.message}`);
      }
    },
    close() {
      try {
        closeFn();
      } catch (err) {
        /* already closed */
      }
    },
  };
  conns.set(conn.id, conn);
  console.log(`[conn ${conn.id}] + ${username} via ${protocol}  (active: ${conns.size})`);
  if (!wasOnline) broadcastPresence();
  return conn;
}

/** Remove a connection (safe to call twice). */
function remove(connId) {
  const conn = conns.get(connId);
  if (!conn) return;
  conns.delete(connId);
  console.log(`[conn ${connId}] - ${conn.username} via ${conn.protocol}  (active: ${conns.size})`);
  if (!isOnline(conn.username)) broadcastPresence();
}

/** Mark a connection as alive (we just received something from it). */
function alive(connId) {
  const conn = conns.get(connId);
  if (conn) conn.lastAlive = Date.now();
}

/** Store the round-trip time the device measured (sent inside its heartbeat ping). */
function setRtt(connId, rtt) {
  const conn = conns.get(connId);
  if (conn && typeof rtt === 'number' && rtt >= 0 && rtt < 60000) conn.rtt = rtt;
}

function get(connId) {
  return conns.get(connId) || null;
}

function isOnline(username) {
  for (const c of conns.values()) if (c.username === username) return true;
  return false;
}

/** Send an envelope to every device of one user. */
function sendToUser(username, envelope) {
  for (const c of conns.values()) if (c.username === username) c.send(envelope);
}

/** Send an envelope to everybody. */
function broadcast(envelope) {
  for (const c of conns.values()) c.send(envelope);
}

function onlineUsers() {
  return [...new Set([...conns.values()].map((c) => c.username))].sort();
}

function broadcastPresence() {
  broadcast({ type: 'presence', online: onlineUsers() });
}

/** Numbers for the metrics dashboard. */
function stats() {
  const byProtocol = { ws: 0, sse: 0 };
  for (const c of conns.values()) byProtocol[c.protocol] = (byProtocol[c.protocol] || 0) + 1;
  const rtts = [...conns.values()].map((c) => c.rtt);
  return { active: conns.size, byProtocol, onlineUsers: onlineUsers(), rtts };
}

/** Every 2 s close connections that have been silent for more than 8 s (rubric: count must drop within ~10 s). */
function startReaper() {
  setInterval(() => {
    const now = Date.now();
    for (const c of [...conns.values()]) {
      if (now - c.lastAlive > DEAD_AFTER_MS) {
        console.log(`[conn ${c.id}] no heartbeat for ${DEAD_AFTER_MS / 1000}s -> closing (${c.username})`);
        c.close();
        remove(c.id);
      }
    }
  }, REAPER_EVERY_MS).unref();
}

module.exports = { add, remove, alive, setRtt, get, isOnline, sendToUser, broadcast, onlineUsers, stats, startReaper };
