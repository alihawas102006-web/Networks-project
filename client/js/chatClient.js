/**
 * chatClient.js  (Student 1)  --  reliability layer on the phone
 * ------------------------------------------------------------------
 * Sits between the UI and the transport (WebSocket or SSE). It guarantees:
 *
 *  NO LOSS     : every message goes into an OUTBOX (saved in localStorage)
 *                and stays there until the server acks it. Unacked messages
 *                are resent when we reconnect and every 3 s while online.
 *  NO DUPLICATE: each message has a random clientMsgId, so a resent message
 *                is recognised by the server. Here we also ignore any message
 *                id we have already shown (seenIds).
 *  SYNC        : lastId = biggest message id we have. The transport sends it
 *                on every (re)connect and the server replays newer messages.
 *
 * Events for the UI:  on('message'|'pending'|'ack'|'error'|'status'|'event', cb)
 */
class ChatClient {
  constructor({ token, username, protocol }) {
    this.username = username;
    this.protocol = protocol === 'sse' ? 'sse' : 'ws';
    this.transport = this.protocol === 'sse' ? new SseTransport(token) : new WsTransport(token);
    this.transport.getRtt = () => this.avgRtt();
    this.lastId = 0;            // always starts at 0 -> a new device gets the full history
    this.seenIds = new Set();
    this.status = 'connecting';
    this.rtts = [];             // last 20 send->ack times in ms
    this.listeners = {};
    this.outboxKey = 'outbox:' + username;
    this.outbox = this._loadOutbox(); // [{ env, sentAt }]
  }

  on(event, cb) {
    (this.listeners[event] = this.listeners[event] || []).push(cb);
  }

  _emit(event, data) {
    for (const cb of this.listeners[event] || []) cb(data);
  }

  start() {
    this.transport.onMessage((env) => this._handle(env));
    this.transport.onStatus((status) => {
      this.status = status;
      this._emit('status', status);
      if (status === 'online') this._flushOutbox(true);
    });
    this.transport.connect(() => this.lastId);
    setInterval(() => this._flushOutbox(false), 3000); // retry anything not acked after 3 s
    // Messages still in the outbox from before a page reload are shown as "pending".
    for (const item of this.outbox) this._emit('pending', item.env);
  }

  /** Send a message to a user ({to}) or a group ({groupId}). Returns the envelope. */
  send({ to = null, groupId = null, body, enc = false }) {
    const env = {
      type: 'send',
      clientMsgId: ChatClient.newId(),
      to,
      groupId,
      body,
      enc,
      ts: Date.now(),
    };
    const item = { env, sentAt: 0 };
    this.outbox.push(item);
    this._saveOutbox();
    this._emit('pending', env);
    this._trySend(item);
    return env;
  }

  _trySend(item) {
    if (this.status !== 'online') return;
    if (this.transport.send(item.env)) item.sentAt = Date.now();
  }

  /** force=true: resend everything (just reconnected). Otherwise only items unacked for 3 s. */
  _flushOutbox(force) {
    const now = Date.now();
    for (const item of this.outbox) {
      if (force || now - item.sentAt > 3000) this._trySend(item);
    }
  }

  _removeFromOutbox(clientMsgId) {
    const item = this.outbox.find((i) => i.env.clientMsgId === clientMsgId);
    if (!item) return null;
    this.outbox = this.outbox.filter((i) => i !== item);
    this._saveOutbox();
    return item;
  }

  _handle(env) {
    switch (env.type) {
      case 'deliver': {
        const m = env.message;
        if (this.seenIds.has(m.id)) return; // duplicate -> ignore
        this.seenIds.add(m.id);
        if (m.id > this.lastId) this.lastId = m.id;
        if (m.from === this.username) this._removeFromOutbox(m.clientMsgId);
        this._emit('message', m);
        break;
      }
      case 'ack': {
        const item = this._removeFromOutbox(env.clientMsgId);
        if (item && item.sentAt) {
          this.rtts.push(Date.now() - item.sentAt);
          if (this.rtts.length > 20) this.rtts.shift();
        }
        this._emit('ack', env);
        break;
      }
      case 'error': {
        // A rejected message (e.g. unknown user) will never succeed -> drop it from the outbox.
        if (env.clientMsgId) this._removeFromOutbox(env.clientMsgId);
        this._emit('error', env);
        break;
      }
      default:
        this._emit('event', env); // synced, presence, users, group
    }
  }

  avgRtt() {
    if (!this.rtts.length) return null;
    return Math.round(this.rtts.reduce((a, b) => a + b, 0) / this.rtts.length);
  }

  _loadOutbox() {
    try { return JSON.parse(localStorage.getItem(this.outboxKey)) || []; } catch (e) { return []; }
  }

  _saveOutbox() {
    try { localStorage.setItem(this.outboxKey, JSON.stringify(this.outbox)); } catch (e) { /* storage full */ }
  }

  /** Random id. (crypto.randomUUID() only works on https, so we build our own.) */
  static newId() {
    const bytes = new Uint8Array(12);
    crypto.getRandomValues(bytes);
    return Date.now().toString(36) + '-' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
}

window.ChatClient = ChatClient;
