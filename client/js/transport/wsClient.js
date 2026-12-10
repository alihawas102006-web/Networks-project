/**
 * wsClient.js  (Student 2)  --  PROTOCOL A on the phone (WebSocket)
 * ------------------------------------------------------------------
 * Same interface as SseTransport, so chatClient.js does not care which one is used:
 *     connect(getLastId)   start + keep the connection alive forever
 *     send(envelope)       send one message (the ack comes back through onMessage)
 *     onMessage(cb)        cb(envelope) for every envelope from the server
 *     onStatus(cb)         cb('connecting' | 'online' | 'offline' | 'unauthorized')
 *
 * Reconnecting is the key to "instant sync": when a phone leaves airplane
 * mode we reconnect at once (browser 'online' event) and send ?lastId=N, so
 * the server replays everything we missed. A heartbeat ping every 3 s detects
 * a dead connection that the browser has not noticed (no reply for 7 s).
 */
class WsTransport {
  constructor(token) {
    this.token = token;
    this.ws = null;
    this.messageCb = () => {};
    this.statusCb = () => {};
    this.getLastId = () => 0;
    this.getRtt = () => null; // set by chatClient (average send->ack time)
    this.retryDelay = 500;
    this.retryTimer = null;
    this.lastHeard = 0;
    this.stopped = false;
  }

  onMessage(cb) { this.messageCb = cb; }
  onStatus(cb) { this.statusCb = cb; }

  connect(getLastId) {
    this.getLastId = getLastId;
    this._open();
    // Back from airplane mode / network change -> reconnect immediately.
    window.addEventListener('online', () => this._reconnectNow('browser is online again'));
    // Phone screen turned on again / tab visible -> check the connection right away.
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this._heartbeat(true); });
    setInterval(() => this._heartbeat(false), 3000);
  }

  _open() {
    clearTimeout(this.retryTimer);
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
    const url = `${scheme}://${location.host}/ws?token=${encodeURIComponent(this.token)}&lastId=${this.getLastId()}`;
    const ws = new WebSocket(url);
    this.ws = ws;
    this.lastHeard = Date.now();
    this.statusCb('connecting');

    ws.onopen = () => {
      this.retryDelay = 500;
      this.lastHeard = Date.now();
      this.statusCb('online');
    };

    ws.onmessage = (event) => {
      this.lastHeard = Date.now();
      let env;
      try { env = JSON.parse(event.data); } catch (e) { return; } // one frame = one JSON object
      if (env.type === 'pong') return;
      this.messageCb(env);
    };

    ws.onclose = (event) => {
      if (this.ws !== ws) return; // an old socket we already replaced
      this.ws = null;
      if (event.code === 4001) { this.statusCb('unauthorized'); return; }
      this.statusCb('offline');
      this._scheduleReconnect();
    };

    ws.onerror = () => { /* onclose follows and handles it */ };
  }

  _scheduleReconnect() {
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => this._open(), this.retryDelay);
    this.retryDelay = Math.min(this.retryDelay * 2, 5000); // 0.5s, 1s, 2s, 4s, 5s...
  }

  /** Throw away the current socket (even if it looks open) and open a new one. */
  _reconnectNow(reason) {
    console.log('[ws] reconnecting:', reason);
    const old = this.ws;
    this.ws = null;
    if (old) { old.onclose = null; try { old.close(); } catch (e) { /* ignore */ } }
    this.statusCb('offline');
    this.retryDelay = 500;
    this._open();
  }

  _heartbeat(force) {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    if (Date.now() - this.lastHeard > 7000) return this._reconnectNow('no answer for 7 s');
    if (force && Date.now() - this.lastHeard > 3500) return this._reconnectNow('page visible again');
    ws.send(JSON.stringify({ type: 'ping', t: Date.now(), rtt: this.getRtt() }));
  }

  /** Returns true if it was handed to the socket. The outbox in chatClient retries otherwise. */
  send(envelope) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(envelope));
    return true;
  }
}

window.WsTransport = WsTransport;
