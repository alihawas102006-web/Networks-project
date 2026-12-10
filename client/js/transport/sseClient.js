/**
 * sseClient.js  (Student 2)  --  PROTOCOL B on the phone (SSE + HTTP POST)
 * ------------------------------------------------------------------
 * Same interface as WsTransport (connect / send / onMessage / onStatus).
 *
 *   receiving : EventSource on GET /api/events  (server pushes events)
 *   sending   : fetch POST /api/send            (ack is the HTTP response)
 *   heartbeat : fetch POST /api/ping every 3 s  (server knows we are alive)
 *
 * Watchdog: the server sends a small "ping" event every 3 s. If we hear
 * nothing for 8 s the stream is dead (e.g. after airplane mode), so we close
 * it and open a new one with ?lastId=N to get everything we missed.
 */
class SseTransport {
  constructor(token) {
    this.token = token;
    this.es = null;
    this.connId = null;
    this.messageCb = () => {};
    this.statusCb = () => {};
    this.getLastId = () => 0;
    this.getRtt = () => null;
    this.lastHeard = 0;
    this.online = false;
  }

  onMessage(cb) { this.messageCb = cb; }
  onStatus(cb) { this.statusCb = cb; }

  connect(getLastId) {
    this.getLastId = getLastId;
    this._open();
    window.addEventListener('online', () => this._reconnectNow('browser is online again'));
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && Date.now() - this.lastHeard > 3500) this._reconnectNow('page visible again');
    });
    setInterval(() => this._watchdog(), 2000);
    setInterval(() => this._ping(), 3000);
  }

  _open() {
    const url = `/api/events?token=${encodeURIComponent(this.token)}&lastId=${this.getLastId()}`;
    const es = new EventSource(url);
    this.es = es;
    this.connId = null;
    this.lastHeard = Date.now();
    this._setOnline(false, 'connecting');

    es.onmessage = (event) => {
      if (this.es !== es) return;
      this.lastHeard = Date.now();
      let env;
      try { env = JSON.parse(event.data); } catch (e) { return; } // one event = one JSON line
      if (env.type === 'welcome') { this.connId = env.connId; this._setOnline(true); return; }
      if (env.type === 'ping') return;
      this.messageCb(env);
    };

    es.onerror = () => {
      if (this.es !== es) return;
      // EventSource reconnects by itself (sending Last-Event-ID) unless it gave up (CLOSED).
      this._setOnline(false, es.readyState === EventSource.CLOSED ? 'offline' : 'connecting');
      if (es.readyState === EventSource.CLOSED) setTimeout(() => this._reconnectNow('stream closed'), 1000);
    };
  }

  _setOnline(isOnline, status) {
    this.online = isOnline;
    this.statusCb(isOnline ? 'online' : status);
  }

  _reconnectNow(reason) {
    console.log('[sse] reconnecting:', reason);
    if (this.es) this.es.close();
    this.es = null;
    this._open();
  }

  _watchdog() {
    if (Date.now() - this.lastHeard > 8000) this._reconnectNow('no event for 8 s');
  }

  async _ping() {
    if (!this.online || !this.connId) return;
    try {
      const res = await this._post('/api/ping', { connId: this.connId, rtt: this.getRtt() });
      if (res.status === 404) this._reconnectNow('server forgot our connection');
      if (res.status === 401) this.statusCb('unauthorized');
    } catch (e) { /* network down: the watchdog will notice */ }
  }

  _post(path, body) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    return fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + this.token },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    }).finally(() => clearTimeout(timer));
  }

  /** POST the message; the JSON response (ack or error) is passed on like any server envelope. */
  send(envelope) {
    if (!this.online) return false;
    this._post('/api/send', envelope)
      .then((res) => res.json())
      .then((reply) => this.messageCb(reply))
      .catch(() => { /* not acked -> chatClient's outbox will resend it */ });
    return true;
  }
}

window.SseTransport = SseTransport;
