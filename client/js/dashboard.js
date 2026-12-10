/**
 * dashboard.js  (Student 3)  --  polls GET /api/metrics every second and redraws the numbers.
 */
(() => {
  const $ = (id) => document.getElementById(id);
  const history = new Array(60).fill(0); // messages/sec for the last 60 s

  function fmtBytes(n) {
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1024 / 1024).toFixed(2) + ' MB';
  }

  function fmtUptime(s) {
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return (h ? h + 'h ' : '') + m + 'm ' + (s % 60) + 's';
  }

  function draw(m) {
    $('m-active').textContent = m.activeConnections;
    $('m-proto').textContent = `WebSocket: ${m.connectionsByProtocol.ws || 0} - SSE: ${m.connectionsByProtocol.sse || 0}`;
    $('m-mps').textContent = m.messagesPerSec;
    $('m-bin').textContent = fmtBytes(m.bytesInPerSec);
    $('m-bout').textContent = fmtBytes(m.bytesOutPerSec);
    $('m-rtt').textContent = m.avgRttMs === null ? '-' : m.avgRttMs + ' ms';
    $('m-proc').textContent = m.avgProcessingMs + ' ms';
    $('m-total').textContent = m.totalMessages;
    $('m-total-proto').textContent = `since start - WS: ${m.messagesByProtocol.ws || 0}, SSE: ${m.messagesByProtocol.sse || 0}`;
    $('m-up').textContent = fmtUptime(m.uptimeSec);
    $('updated').textContent = 'Last update: ' + new Date(m.time).toLocaleTimeString();

    history.push(m.messagesPerSec);
    if (history.length > 60) history.shift();
    const max = Math.max(1, ...history);
    const spark = $('spark');
    spark.textContent = '';
    for (const v of history) {
      const bar = document.createElement('div');
      bar.style.height = (v / max) * 100 + '%';
      bar.title = v + ' msg/s';
      spark.appendChild(bar);
    }

    const table = $('online');
    table.textContent = '';
    if (!m.onlineUsers.length) {
      table.innerHTML = '<tr><td class="muted">nobody online</td></tr>';
    }
    for (const u of m.onlineUsers) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.textContent = u;
      tr.appendChild(td);
      table.appendChild(tr);
    }
  }

  async function tick() {
    try {
      const res = await fetch('/api/metrics', { cache: 'no-store' });
      draw(await res.json());
    } catch (e) {
      $('updated').textContent = 'Server not reachable';
    }
  }

  tick();
  setInterval(tick, 1000);
})();
