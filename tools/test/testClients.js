/**
 * testClients.js  (Student 1)  --  small Node.js clients used by the automated test and the perf tool.
 * They speak exactly the same two protocols as the phones.
 */
const http = require('http');
const crypto = require('crypto');
const WebSocket = require('ws');

const newId = () => crypto.randomBytes(8).toString('hex');

async function api(base, path, body, token) {
  const res = await fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

/** Register, or log in if the user already exists. Returns the token. */
async function loginOrRegister(base, username, password) {
  let r = await api(base, '/api/register', { username, password });
  if (r.status === 409) r = await api(base, '/api/login', { username, password });
  if (!r.data.token) throw new Error(`login failed for ${username}: ${JSON.stringify(r.data)}`);
  return r.data.token;
}

/** Common part: keeps received messages, waits for things. */
class BaseClient {
  constructor(base, token, username) {
    this.base = base;
    this.token = token;
    this.username = username;
    this.received = []; // deliver messages (deduplicated by id like the real client)
    this.seen = new Set();
    this.lastId = 0;
    this.waiters = [];
    this.onDeliver = null;
  }

  _handle(env) {
    if (env.type === 'deliver') {
      const m = env.message;
      if (this.seen.has(m.id)) return;
      this.seen.add(m.id);
      this.lastId = Math.max(this.lastId, m.id);
      this.received.push(m);
      if (this.onDeliver) this.onDeliver(m);
    }
    this.waiters = this.waiters.filter((w) => !w(env));
  }

  /** Resolves when predicate(envelope) is true (or rejects after timeoutMs). */
  waitFor(predicate, timeoutMs = 4000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${this.username}: timeout waiting`)), timeoutMs);
      this.waiters.push((env) => {
        if (predicate(env)) { clearTimeout(timer); resolve(env); return true; }
        return false;
      });
    });
  }

  makeEnvelope(target, body, clientMsgId = newId()) {
    return { type: 'send', clientMsgId, ...target, body, enc: false, ts: Date.now() };
  }
}

/** Protocol A client. */
class WsTestClient extends BaseClient {
  connect() {
    return new Promise((resolve, reject) => {
      const url = this.base.replace('http', 'ws') + `/ws?token=${this.token}&lastId=${this.lastId}`;
      this.ws = new WebSocket(url);
      this.ws.on('message', (data) => this._handle(JSON.parse(data.toString())));
      this.ws.on('open', () => resolve(this));
      this.ws.on('error', reject);
    });
  }

  /** Send and wait for the ack. */
  async send(target, body, clientMsgId) {
    const env = this.makeEnvelope(target, body, clientMsgId);
    const ack = this.waitFor((e) => (e.type === 'ack' || e.type === 'error') && e.clientMsgId === env.clientMsgId);
    this.ws.send(JSON.stringify(env));
    return ack;
  }

  sendRaw(text) { this.ws.send(text); }
  close() { this.ws.close(); }
  kill() { this.ws.terminate(); } // abrupt, like a phone losing power
}

/** Protocol B client (SSE stream + HTTP POST). */
class SseTestClient extends BaseClient {
  connect() {
    return new Promise((resolve, reject) => {
      const url = `${this.base}/api/events?token=${this.token}&lastId=${this.lastId}`;
      this.req = http.get(url, (res) => {
        if (res.statusCode !== 200) return reject(new Error('SSE status ' + res.statusCode));
        res.setEncoding('utf8');
        let buffer = '';
        res.on('data', (chunk) => {
          buffer += chunk;
          let idx;
          while ((idx = buffer.indexOf('\n\n')) >= 0) {
            const raw = buffer.slice(0, idx);
            buffer = buffer.slice(idx + 2);
            const dataLine = raw.split('\n').find((l) => l.startsWith('data: '));
            if (!dataLine) continue;
            const env = JSON.parse(dataLine.slice(6));
            if (env.type === 'welcome') { this.connId = env.connId; resolve(this); }
            this._handle(env);
          }
        });
      });
      this.req.on('error', (e) => { if (!this.connId) reject(e); });
    });
  }

  async send(target, body, clientMsgId) {
    const env = this.makeEnvelope(target, body, clientMsgId);
    const r = await api(this.base, '/api/send', env, this.token);
    return r.data;
  }

  close() { this.req.destroy(); }
  kill() { this.req.destroy(); }
}

module.exports = { api, loginOrRegister, WsTestClient, SseTestClient, newId };
