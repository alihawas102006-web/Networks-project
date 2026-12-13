# CSEN 503 – Real-Time Client-Server Messaging System (Design Document)

**Team:** Omar Kassem (S1) · Mahmoud Ahmed Abdelaziz (S2) · Omar Sultan (S3) · Ali Hawas (S4)  
**Repo:** github.com/alihawas102006-web/Networks-project · **Stack:** Node.js server, mobile web client (HTML/CSS/JS)

## 1. Architecture
- One laptop runs the server (Node.js, port 3000). Every team member's phone is a client through a mobile web page, so there is nothing to install.
- One HTTP server carries the web page, the REST API (`/api/...`), Protocol A (`/ws`) and Protocol B (`/api/events`, `/api/send`).
- The core (`server/core/`) does not depend on the protocol. Both protocols only call `handleSend()` and `syncConnection()`, so the same rules hold for both.
- The code is split by responsibility: `core/`, `protocols/`, `db/`, `auth/`, `groups/`, `metrics/` on the server; `transport/`, `crypto/` and the UI on the client.

## 2. Network / link layer
- The laptop and all phones join the same Wi-Fi or hotspot (one LAN). Phones reach the server at `http://<laptop-ip>:3000`.
- Discovery: on start the server prints all its LAN IPv4 addresses and a QR code. Phones scan it, so nobody types or edits anything on a phone.
- Before the demo we check that the hotspot has no client isolation and that Windows Firewall allows Node.js (Private and Public).

## 3. Transport layer
- TCP is under both protocols. Each phone keeps one long-lived TCP connection to the server (the WebSocket or the SSE stream).
- Many clients at once: Node.js is event-driven with non-blocking I/O, so a silent or joining client never blocks the others.
- TCP is reliable only inside one connection, so we added our own layer across reconnections:
  - **Message ids:** the server gives every accepted message an increasing id (1, 2, 3…).
  - **No loss:** the phone keeps each message in an outbox (`localStorage`) until its ack arrives, and resends on reconnect and every 3 s. The server saves a message to disk before it acks it.
  - **No duplication:** each message has a random `clientMsgId`. The server stores a (sender, clientMsgId) pair only once and just re-acks a resend. The phone ignores ids it already shows.
  - **Offline sync:** the phone remembers `lastId`. On every reconnect the server sends every message with id > lastId, then `synced`. The phone reconnects at once on the browser `online` event, so no manual refresh is needed.
  - **Closed / dead sockets:** a phone in airplane mode sends no TCP FIN, so we use heartbeats every 3 s. A connection silent for 8 s is closed by a reaper; the other connections are not affected and the server never crashes on one bad client.

## 4. Application layer protocols
**Shared envelope (same JSON in both protocols):** `{type, clientMsgId, id, from, to | groupId, body, enc, ts}`

- **Fields:** `id` = server sequence number · `clientMsgId` = sender UUID for dedup · `to` or `groupId` = exactly one is set · `body` = text (or ciphertext) · `enc` = true if the body is encrypted · `ts` = send time.
- **Types:** `send` (client → server) · `ack {clientMsgId, id}` · `deliver {message}` · `synced {lastId}` · `presence {online}` · `group` · `users` · `error` · `ping` / `pong`.

**Protocol A – JSON over WebSocket** (`ws://<ip>:3000/ws?token=..&lastId=N`)

- One full-duplex connection per phone. Rule: one WebSocket frame = exactly one JSON envelope. Frames carry a length header, so messages are never merged or split.
- Rules: the server first replays missed messages (sync), then sends live `deliver`s. Every `send` gets an `ack` on the same socket.
- Heartbeat: ping every 3 s; the phone reconnects if it hears nothing for 7 s (backoff 0.5 s, 1 s, 2 s…).

**Protocol B – Server-Sent Events + HTTP POST**

- Server → phone: `GET /api/events?token=..&lastId=N` is a never-ending `text/event-stream`. Each event = `id: <msgId>` + `data: <one-line JSON>` + empty line. A real new line becomes `\n` inside the JSON, so one message is always one event.
- Phone → server: one `POST /api/send` per message. The ack is the HTTP response body. Heartbeat: `POST /api/ping` every 3 s.
- Resume: `Last-Event-ID` (sent by EventSource) or `?lastId=` tells the server where to continue.

**Difference between A and B**

- A uses one full-duplex socket. B uses two half-duplex channels: a push stream plus a new HTTP request for every message sent.
- Overhead: B adds about 300–500 bytes of HTTP headers to every sent message; A adds a 2–6 byte frame header. So B is slower and heavier when sending (see M2).
- B is plain HTTP, so it passes proxies and firewalls easily and EventSource reconnects by itself. A needs its own reconnect logic.
- Both run at the same time on the same server; each phone picks one on the login page.

## 5. Additional feature 1: registration + persistent storage
- **What it does:** users register and log in; a wrong password is rejected. The full history appears on any device, and nothing is lost when the server restarts.
- **How it works:** passwords are hashed with scrypt and a random 16-byte salt per user (never stored in plain text). Data lives in `data/`: users, sessions and groups as JSON, messages in an append-only `messages.jsonl` log.
- **Main design decision:** a message is written to disk *before* it is acked. On start the server reloads the log and continues numbering. A new device starts at `lastId = 0`, so it receives the whole history.
- **Limits:** a single-file store, not a real DBMS, and all messages are kept in memory. Login tokens never expire and travel over plain HTTP.

## 6. Additional feature 2: group chat
- **What it does:** a user creates a named group of 3+ members. Every member gets group messages live; an offline member gets the missed ones when it comes back, each exactly once. Group messages never appear in 1-to-1 chats.
- **How it works – main design decision:** a group message is stored **once** with `groupId` set (`to = null`), not one copy per member. The server sends that one copy to each member's online devices (fan-out). Offline members get it through the normal id-based sync.
- Membership (`isMember()`) is checked before accepting a group message and during sync, so non-members never receive it. The UI routes every message by `groupId` into the group's own log.
- **Limits:** members are fixed at creation (no add or leave), no admin roles, and group messages are not end-to-end encrypted.

## 7. Bonus: end-to-end encryption (1-to-1 chats)
- **What it does:** phones show plaintext; the server only stores and logs ciphertext (`enc: true`).
- **How the key reaches both phones:** each user has an X25519 key pair derived from username + password (same on every device). Only public keys go to the server (`/api/keys`). Both phones compute the same shared key with Diffie-Hellman, so the key never crosses the network.
- **Algorithm and library:** XSalsa20-Poly1305 (authenticated, symmetric) from tweetnacl, with a random 24-byte nonce per message.
- **Limits:** groups are not encrypted. Public keys are not verified (a malicious server could swap them). The password is sent over plain HTTP at login.

## 8. Performance evaluation
**Common setup:** server laptop = HP Laptop 15s-fq5xxx, Windows, Node.js 26 · network = home Wi-Fi router · M2 and M3 use text messages of 100 bytes and `tools/perf/perf.js` (sender and receiver in one program, so one clock).

**M1 – Latency vs distance to the access point (network conditions)**

- Method: 1 phone on Protocol A chatting with a second user on the laptop; 20 short messages at 1 m from the router, then 20 from behind two walls. RTT (send → ack) is measured on the same phone, so clocks do not matter.

| Position | Avg RTT (ms) | Max RTT (ms) |
|---|---|---|
| Near (1 m) | 131 | 281 |
| Far (behind two walls) | 101 | 387 |

- Result: the far position had a higher maximum RTT but a lower average. With 20 messages per position, distance showed no consistent effect on average latency; normal Wi-Fi variation likely outweighed it.

**M2 – Protocol A vs Protocol B (protocol comparison)**

- Method: 2 clients, 50 messages each sent 100 ms apart (latency), then a burst of 500 messages (throughput). Run on the server laptop, so Wi-Fi noise is excluded and only the protocol cost is compared.

| Protocol | Avg latency (ms) | p95 (ms) | Burst throughput (msg/s) |
|---|---|---|---|
| A – WebSocket | 2.20 | 4.09 | 1162 |
| B – SSE + POST | 7.32 | 11.68 | 675 |

- Result: WebSocket had about 3.3× lower average latency and 1.7× higher burst throughput. B needs a full HTTP request and response with headers for every message, while A reuses one open socket.

**M3 – Scalability of group chat (comparison for the additional feature)**

- Method: Protocol A, one group of N clients, 30 messages each run; we measure the time until the *last* member receives each message.

| Group size (clients) | 3 | 5 | 10 | 20 |
|---|---|---|---|---|
| Avg latency to last member (ms) | 3.75 | 2.69 | 3.98 | 4.79 |

- Result: average latency to the last member stayed under 5 ms for groups of up to 20 clients. It rose slightly from 5 to 20 clients; the higher value at 3 is likely measurement noise.

## 9. User interface
- Mobile-first web page: on screens under 700 px one panel shows at a time (chat list or chat, with a back button); on a laptop both are side by side.
- The chat list shows groups, then users with online dots and unread badges. Every chat has its own log (key `u:<user>` or `g:<groupId>`), so each message appears only in the right chat.
- Text is drawn with `textContent` and `white-space: pre-wrap`, and is not trimmed: Arabic, quotes, `\`, tabs and new lines show exactly as typed, and HTML cannot be injected.
- Message status: sending… → sent (ack) → delivered. Arabic lines go right-to-left automatically (`unicode-bidi: plaintext`).
- Monitoring: a live dashboard (`/dashboard.html`) shows active connections per protocol, messages/s, bytes in/out per s, average RTT and server processing time, updated every second without reload.
