/**
 * router.js  (Student 1)
 * ------------------------------------------------------------------
 * Protocol-independent message logic. Both Protocol A (WebSocket) and
 * Protocol B (SSE + HTTP) call the same two functions:
 *
 *   handleSend(fromUser, envelope, protocol) -> reply envelope (ack or error)
 *   syncConnection(conn, lastSeenId)          -> sends missed messages
 *
 * Flow of one message:
 *   1. validate  2. dedup  3. store (saved to disk)  4. deliver to the
 *   receiver's devices + the sender's other devices  5. return the ack.
 * A message is only ever delivered to its receiver(s) and its sender.
 */
const store = require('./messageStore');
const cm = require('./connectionManager');
const db = require('../db/database');
const groups = require('../groups/groups');
const metrics = require('../metrics/metrics');

const MAX_BODY_CHARS = 20000;

const error = (clientMsgId, text) => ({ type: 'error', clientMsgId: clientMsgId || null, error: text });

/** Short preview for the server log. Encrypted messages show only ciphertext. */
function preview(body) {
  const oneLine = JSON.stringify(body);
  return oneLine.length > 70 ? oneLine.slice(0, 67) + '..."' : oneLine;
}

function handleSend(fromUser, env, protocol) {
  const started = process.hrtime.bigint();

  // ---- 1. validate
  if (!env || typeof env !== 'object') return error(null, 'message must be a JSON object');
  const { clientMsgId, to, groupId, body } = env;
  if (typeof clientMsgId !== 'string' || clientMsgId.length < 6 || clientMsgId.length > 64) {
    return error(clientMsgId, 'missing clientMsgId');
  }
  if (typeof body !== 'string' || body.length === 0) return error(clientMsgId, 'empty message');
  if (body.length > MAX_BODY_CHARS) return error(clientMsgId, 'message too long');
  if (Boolean(to) === Boolean(groupId)) return error(clientMsgId, 'give exactly one of "to" or "groupId"');

  // ---- 2. duplicate? (client resent because it did not get the ack)
  const dup = store.findDuplicate(fromUser, clientMsgId);
  if (dup) return { type: 'ack', clientMsgId, id: dup.id, duplicate: true };

  // ---- check the receiver
  let recipients;
  if (to) {
    if (!db.userExists(to)) return error(clientMsgId, `unknown user "${to}"`);
    recipients = [to, fromUser];
  } else {
    if (!groups.isMember(groupId, fromUser)) return error(clientMsgId, 'you are not in this group');
    recipients = groups.members(groupId);
  }

  // ---- 3. store (written to disk before we continue)
  const message = store.add({ from: fromUser, to, groupId, body, enc: env.enc, ts: env.ts, clientMsgId });

  // ---- 4. deliver to every online device of every recipient (incl. sender's other devices)
  const deliver = { type: 'deliver', message };
  for (const user of new Set(recipients)) cm.sendToUser(user, deliver);

  const target = to ? to : `group ${groupId}`;
  console.log(`[msg #${message.id}] ${fromUser} -> ${target} (${protocol}${message.enc ? ', encrypted' : ''}) body: ${preview(body)}`);

  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  metrics.recordMessage(protocol, ms, env.ts);

  // ---- 5. ack back to the sender
  return { type: 'ack', clientMsgId, id: message.id };
}

/** Send every message this connection missed, then a "synced" marker. */
function syncConnection(conn, lastSeenId) {
  const missed = store.since(conn.username, Number(lastSeenId) || 0, groups.isMember);
  for (const message of missed) conn.send({ type: 'deliver', message });
  conn.send({ type: 'synced', lastId: store.getLastId(), count: missed.length });
  if (missed.length) console.log(`[sync] sent ${missed.length} missed message(s) to ${conn.username} (conn ${conn.id})`);
}

module.exports = { handleSend, syncConnection };
