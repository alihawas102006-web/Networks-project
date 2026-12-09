/**
 * ui.js  (Student 4)  --  the chat screen
 * ------------------------------------------------------------------
 * - Every user and every group has its OWN chat log.
 *   chat key = "u:<username>" for 1-to-1, "g:<groupId>" for groups.
 *   A message with a groupId ALWAYS goes to the group log, never a 1-to-1 log.
 * - Text is shown with textContent (never innerHTML) + CSS "white-space: pre-wrap",
 *   so Arabic, quotes, {}, |, \, \n, \t and new lines appear exactly as typed
 *   and nobody can inject HTML/JS.
 * - Messages are sorted by server id; the same id is never shown twice.
 */
(() => {
  // ------------------------------------------------------------ session
  const session = JSON.parse(localStorage.getItem('chatSession') || 'null');
  if (!session) { location.replace('/login.html'); return; }
  const me = session.username;

  const $ = (id) => document.getElementById(id);
  const isTouch = window.matchMedia('(pointer: coarse)').matches;

  // ------------------------------------------------------------ state
  const users = new Map();  // username -> { username, publicKey }
  const groups = new Map(); // groupId -> group
  const chats = new Map();  // chatKey -> { key, messages: Map, unread }
  let online = new Set();
  let current = null;       // current chat key
  let encryptOn = localStorage.getItem('encryptOn') !== 'false';

  // ------------------------------------------------------------ helpers
  async function api(path, options = {}) {
    const res = await fetch(path, {
      ...options,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.token },
    });
    if (res.status === 401) { logout(); throw new Error('logged out'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'request failed');
    return data;
  }

  function logout() {
    fetch('/api/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + session.token } }).catch(() => {});
    localStorage.removeItem('chatSession');
    location.replace('/login.html');
  }

  function toast(text) {
    const t = $('toast');
    t.textContent = text;
    t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { t.hidden = true; }, 3500);
  }

  const chatKeyOf = (m) => (m.groupId ? 'g:' + m.groupId : 'u:' + (m.from === me ? m.to : m.from));

  function getChat(key) {
    if (!chats.has(key)) chats.set(key, { key, messages: new Map(), unread: 0 });
    return chats.get(key);
  }

  function titleOf(key) {
    if (key.startsWith('g:')) {
      const g = groups.get(key.slice(2));
      return g ? g.name : 'Group';
    }
    return key.slice(2);
  }

  /** Decrypt if needed. The text is computed when drawing, so it works after keys arrive. */
  function textOf(m) {
    if (!m.enc) return m.body;
    const peer = m.from === me ? m.to : m.from;
    const u = users.get(peer);
    const plain = u && u.publicKey ? E2E.decrypt(m.body, u.publicKey, session.secretKey) : null;
    return plain === null ? '[encrypted message - cannot decrypt]' : plain;
  }

  const timeOf = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  // ------------------------------------------------------------ data loading
  async function loadUsers() {
    for (const u of await api('/api/users')) users.set(u.username, u);
    renderList();
    renderLog();
  }

  async function loadGroups() {
    for (const g of await api('/api/groups')) groups.set(g.id, g);
    renderList();
  }

  // ------------------------------------------------------------ rendering
  function renderList() {
    const list = $('chatList');
    list.textContent = '';
    const keys = [
      ...[...groups.values()].sort((a, b) => a.name.localeCompare(b.name)).map((g) => 'g:' + g.id),
      ...[...users.keys()].filter((u) => u !== me)
        .sort((a, b) => (online.has(b) - online.has(a)) || a.localeCompare(b))
        .map((u) => 'u:' + u),
    ];
    if (!keys.length) {
      const li = document.createElement('li');
      li.className = 'muted empty';
      li.textContent = 'No other users yet. Ask your team to register.';
      list.appendChild(li);
    }
    for (const key of keys) {
      const chat = getChat(key);
      const li = document.createElement('li');
      li.className = 'chat-item' + (key === current ? ' active' : '');
      const dot = document.createElement('span');
      dot.className = 'dot' + (key.startsWith('g:') ? ' group' : online.has(key.slice(2)) ? ' on' : '');
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = (key.startsWith('g:') ? '# ' : '') + titleOf(key);
      li.append(dot, name);
      if (chat.unread) {
        const badge = document.createElement('span');
        badge.className = 'unread';
        badge.textContent = chat.unread;
        li.appendChild(badge);
      }
      li.addEventListener('click', () => openChat(key));
      list.appendChild(li);
    }
  }

  function renderLog() {
    const log = $('log');
    if (!current) { log.textContent = ''; return; }
    const chat = getChat(current);
    const isGroup = current.startsWith('g:');
    // confirmed messages by id, pending ones (not yet on the server) at the end
    const items = [...chat.messages.values()].sort((a, b) =>
      (a.pending - b.pending) || (a.pending ? a.ts - b.ts : a.id - b.id));

    const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
    log.textContent = '';
    for (const m of items) {
      const mine = m.from === me;
      const row = document.createElement('div');
      row.className = 'msg ' + (mine ? 'mine' : 'theirs') + (m.pending ? ' pending' : '');
      if (isGroup && !mine) {
        const who = document.createElement('div');
        who.className = 'sender';
        who.textContent = m.from;
        row.appendChild(who);
      }
      const text = document.createElement('div');
      text.className = 'text';
      text.textContent = textOf(m); // textContent = safe + exact
      const meta = document.createElement('div');
      meta.className = 'meta';
      meta.textContent = (m.enc ? 'locked - ' : '') + timeOf(m.serverTs || m.ts) +
        (mine ? (m.pending ? (m.acked ? '  sent' : '  sending...') : '  delivered') : '') +
        (m.id ? '  #' + m.id : '');
      row.append(text, meta);
      log.appendChild(row);
    }
    if (nearBottom || items.length < 15) log.scrollTop = log.scrollHeight;
  }

  function openChat(key) {
    current = key;
    getChat(key).unread = 0;
    $('app').classList.remove('show-list');
    $('chatTitle').textContent = titleOf(key);
    const isGroup = key.startsWith('g:');
    $('chatSubtitle').textContent = isGroup
      ? groups.get(key.slice(2)).members.join(', ')
      : online.has(key.slice(2)) ? 'online' : 'offline';
    updateEncryptToggle();
    $('input').disabled = false;
    $('sendBtn').disabled = false;
    renderList();
    renderLog();
    if (!isTouch) $('input').focus();
  }

  /** Encryption is offered for 1-to-1 chats when both users have a public key. */
  function updateEncryptToggle() {
    const wrap = $('encWrap');
    const peer = current && current.startsWith('u:') ? users.get(current.slice(2)) : null;
    const possible = Boolean(peer && peer.publicKey && session.secretKey);
    wrap.hidden = !possible;
    $('encToggle').checked = encryptOn;
  }

  // ------------------------------------------------------------ sending
  function sendCurrent() {
    const text = $('input').value; // NOT trimmed: must arrive exactly as typed
    if (!current || text.trim() === '') return;
    const target = current.startsWith('g:') ? { groupId: current.slice(2) } : { to: current.slice(2) };
    const peer = target.to ? users.get(target.to) : null;
    const encrypt = Boolean(target.to && encryptOn && peer && peer.publicKey && session.secretKey);
    const body = encrypt ? E2E.encrypt(text, peer.publicKey, session.secretKey) : text;
    client.send({ ...target, body, enc: encrypt });
    $('input').value = '';
    autoGrow();
  }

  function autoGrow() {
    const input = $('input');
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 140) + 'px';
  }

  // ------------------------------------------------------------ chat client events
  const client = new ChatClient(session);

  // shown immediately, before the server confirms it
  client.on('pending', (env) => {
    const key = env.groupId ? 'g:' + env.groupId : 'u:' + env.to;
    getChat(key).messages.set('p:' + env.clientMsgId, { ...env, from: me, pending: true });
    if (key === current) renderLog();
  });

  client.on('ack', (ack) => {
    for (const chat of chats.values()) {
      const p = chat.messages.get('p:' + ack.clientMsgId);
      if (p) { p.acked = true; if (chat.key === current) renderLog(); }
    }
  });

  client.on('message', (m) => {
    const chat = getChat(chatKeyOf(m));
    if (m.from === me) chat.messages.delete('p:' + m.clientMsgId); // replace the pending copy
    chat.messages.set('m:' + m.id, { ...m, pending: false });
    if (chat.key !== current && m.from !== me) chat.unread++;
    if (m.from !== me && !m.groupId && !users.has(m.from)) loadUsers(); // brand-new user
    if (chat.key === current) renderLog();
    renderList();
  });

  client.on('error', (env) => {
    toast('Not sent: ' + env.error);
    for (const chat of chats.values()) chat.messages.delete('p:' + env.clientMsgId);
    renderLog();
  });

  client.on('event', (env) => {
    if (env.type === 'presence') {
      online = new Set(env.online);
      renderList();
      if (current && current.startsWith('u:')) $('chatSubtitle').textContent = online.has(current.slice(2)) ? 'online' : 'offline';
    } else if (env.type === 'users') {
      loadUsers();
    } else if (env.type === 'group') {
      groups.set(env.group.id, env.group);
      renderList();
    }
  });

  client.on('status', (status) => {
    const el = $('status');
    el.textContent = status;
    el.className = 'status ' + status;
    if (status === 'unauthorized') logout();
  });

  setInterval(() => {
    const rtt = client.avgRtt();
    $('rtt').textContent = 'RTT (send -> ack): ' + (rtt === null ? '-' : rtt + ' ms');
  }, 1000);

  // ------------------------------------------------------------ buttons
  $('me').textContent = me;
  $('protocolBadge').textContent = client.protocol === 'sse' ? 'Protocol B: SSE' : 'Protocol A: WebSocket';
  $('logoutBtn').addEventListener('click', logout);
  $('backBtn').addEventListener('click', () => { current = null; $('app').classList.add('show-list'); renderList(); });
  $('encToggle').addEventListener('change', (e) => {
    encryptOn = e.target.checked;
    localStorage.setItem('encryptOn', encryptOn);
  });
  $('composer').addEventListener('submit', (e) => { e.preventDefault(); sendCurrent(); });
  $('input').addEventListener('input', autoGrow);
  $('input').addEventListener('keydown', (e) => {
    // Laptop: Enter sends, Shift+Enter = new line. Phone: Enter = new line, use the Send button.
    if (e.key === 'Enter' && !e.shiftKey && !isTouch) { e.preventDefault(); sendCurrent(); }
  });

  GroupsUI.init({
    api,
    me,
    getUsers: () => [...users.keys()].filter((u) => u !== me).sort(),
    onCreated: (group) => {
      groups.set(group.id, group);
      renderList();
      openChat('g:' + group.id);
    },
    onError: toast,
  });

  // ------------------------------------------------------------ start
  Promise.all([loadUsers(), loadGroups()])
    .catch(() => {})
    .finally(() => client.start());
})();
