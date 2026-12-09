# CSEN 503 - Real-Time Client-Server Messaging System

A real-time chat for the local network. One **laptop runs the server**, and every team member's **phone is a client** in its mobile browser. No app install is needed.

## Features
| | |
|---|---|
| Core | 1-to-1 chat, separate chat log per user, many clients at once, auto-reconnect, offline sync, no message loss, no duplicates |
| Protocol A | JSON envelopes over **WebSocket** (one full-duplex connection) |
| Protocol B | **Server-Sent Events + HTTP POST** (server push stream and one request per message) |
| Feature 1 | **Registration + persistent storage**: hashed passwords, full history on any device, survives a server restart |
| Feature 2 | **Group chat**: groups of 3+ members, offline members get missed group messages exactly once |
| Bonus | **End-to-end encryption** for 1-to-1 chats (X25519 key exchange + XSalsa20-Poly1305, tweetnacl) |
| Monitoring | Live server dashboard: connections, msg/s, bytes/s, RTT, processing time |

## Requirements
- [Node.js](https://nodejs.org) 18 or newer (LTS recommended)
- A laptop and phones on the **same Wi-Fi or hotspot**

## How to run
```bash
npm install        # first time only
npm start          # starts the server on port 3000
```
The terminal prints the laptop's addresses and a **QR code**.
1. On each phone, scan the QR code, or open `http://<laptop-ip>:3000`.
2. **Register** a user, then choose Protocol A (WebSocket) or Protocol B (SSE).
3. Open the dashboard on the laptop: `http://localhost:3000/dashboard.html`.

> **Windows:** the first time, Windows Firewall asks about Node.js. Allow it on **Private and Public** networks, or the phones cannot connect.
> If you use the laptop's Mobile Hotspot, the laptop address is usually `192.168.137.1`.

Other commands:
```bash
npm test                                   # automated test of all rubric scenarios (uses its own temp server)
node tools/perf/perf.js --protocol ws      # performance measurements (server must be running)
PORT=4000 npm start                        # other port  (PowerShell: $env:PORT=4000; npm start)
```
Saved data lives in `data/`. Delete that folder to start from scratch.

## Folder structure
```
server/
  index.js                 starts HTTP + WebSocket on one port, prints QR
  core/                    protocol-independent logic
    connectionManager.js   open connections, heartbeats, dead-connection reaper
    messageStore.js        message ids, duplicate detection, "messages since id"
    router.js              validate -> dedup -> store -> deliver -> ack, offline sync
  protocols/
    wsProtocol.js          Protocol A (WebSocket)
    sseProtocol.js         Protocol B (SSE + HTTP POST)
  db/database.js           file-based storage (JSON + append-only message log)
  auth/auth.js             register / login / tokens / public keys
  groups/groups.js         group chat
  metrics/metrics.js       live statistics (/api/metrics)
client/
  login.html, index.html, dashboard.html, css/style.css
  js/chatClient.js         outbox + retry + dedup + lastId (reliability on the phone)
  js/transport/            wsClient.js (Protocol A), sseClient.js (Protocol B)
  js/crypto/e2e.js         end-to-end encryption (bonus)
  js/ui.js, js/groupsUi.js, js/login.js, js/dashboard.js
tools/
  test/smokeTest.js        automated rubric test (npm test)
  perf/perf.js             latency / throughput / scalability measurements
docs/report.md             design document (exported to docs/report.pdf)
```

## How it works (short)
- Every message gets a **server id** (1, 2, 3, ...). Each phone remembers the biggest id it has. On every reconnect it sends `lastId`, and the server replays newer messages. This is the **offline sync**.
- The phone keeps each message in an **outbox** until the server **acks** it, and resends if needed. This prevents **message loss**.
- Every message has a random `clientMsgId`. The server stores a resent message only once, and the phone ignores ids it already shows. This prevents **duplicates**.
- A message is saved to disk **before** it is acked, so a server restart loses nothing.
- Heartbeats run every 3 s. A connection that is silent for 8 s (for example, a phone in airplane mode) is closed. The other phones are not affected.

## Team
| Student | Part |
|---|---|
| Student 1 -Omar Kassem | Server core, connection handling, sync, reliability, tests |
| Student 2 - Mahmoud Ahmed Abdelaziz | Protocol A + Protocol B, encapsulation, end-to-end encryption (bonus) |
| Student 3 - Omar Sultan | Registration + persistent storage, metrics dashboard, performance evaluation |
| Student 4 - Ali Hawas| Mobile UI, group chat, README, design document |
