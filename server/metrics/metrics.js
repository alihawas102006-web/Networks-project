/**
 * metrics.js  (Student 3)
 * ------------------------------------------------------------------
 * Live server statistics for monitoring and debugging.
 *
 *   GET /api/metrics  -> JSON snapshot, read every second by dashboard.html
 *
 * Metrics:
 *   - active connections (total, per protocol) and online users
 *   - messages per second   (average over the last 5 seconds)
 *   - bytes in / out per second (last 5 seconds)
 *   - average round-trip time (RTT) send -> ack, measured by the phones
 *     and reported in their heartbeat pings (so phone/laptop clocks do not matter)
 *   - average server processing time per message
 *   - total messages, uptime
 */
const express = require('express');
const cm = require('../core/connectionManager');

const WINDOW_MS = 5000;
const startedAt = Date.now();

let totalMessages = 0;
let totalBytesIn = 0;
let totalBytesOut = 0;
const perProtocol = { ws: 0, sse: 0 };

// Recent events, kept only for the last WINDOW_MS so we can compute "per second" values.
let recentMessages = []; // timestamps
let recentIn = [];       // { t, bytes }
let recentOut = [];      // { t, bytes }
let processingSamples = []; // last 200 processing times (ms)

function trim(now) {
  const from = now - WINDOW_MS;
  recentMessages = recentMessages.filter((t) => t >= from);
  recentIn = recentIn.filter((e) => e.t >= from);
  recentOut = recentOut.filter((e) => e.t >= from);
}

/** Called by router.js after every new message. */
function recordMessage(protocol, processingMs) {
  totalMessages++;
  perProtocol[protocol] = (perProtocol[protocol] || 0) + 1;
  recentMessages.push(Date.now());
  processingSamples.push(processingMs);
  if (processingSamples.length > 200) processingSamples.shift();
}

/** Called by the protocol adapters for every received / sent payload. */
function recordIn(bytes) {
  totalBytesIn += bytes;
  recentIn.push({ t: Date.now(), bytes });
}

function recordOut(bytes) {
  totalBytesOut += bytes;
  recentOut.push({ t: Date.now(), bytes });
}

const round = (x, digits = 1) => Math.round(x * 10 ** digits) / 10 ** digits;
const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);

function snapshot() {
  const now = Date.now();
  trim(now);
  const conn = cm.stats();
  const seconds = WINDOW_MS / 1000;
  const rtts = conn.rtts.filter((x) => typeof x === 'number');
  return {
    time: now,
    uptimeSec: Math.round((now - startedAt) / 1000),
    activeConnections: conn.active,
    connectionsByProtocol: conn.byProtocol,
    onlineUsers: conn.onlineUsers,
    messagesPerSec: round(recentMessages.length / seconds),
    bytesInPerSec: Math.round(recentIn.reduce((s, e) => s + e.bytes, 0) / seconds),
    bytesOutPerSec: Math.round(recentOut.reduce((s, e) => s + e.bytes, 0) / seconds),
    avgRttMs: rtts.length ? round(avg(rtts)) : null,
    avgProcessingMs: round(avg(processingSamples), 3),
    totalMessages,
    messagesByProtocol: perProtocol,
    totalBytesIn,
    totalBytesOut,
  };
}

function createRouter() {
  const router = express.Router();
  router.get('/metrics', (req, res) => res.json(snapshot()));
  return router;
}

module.exports = { recordMessage, recordIn, recordOut, snapshot, createRouter };
