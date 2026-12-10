/**
 * messageStore.js  (Student 1)
 * ------------------------------------------------------------------
 * Every accepted message gets a unique, increasing number: its "id".
 * The id is the key to the three hardest rubric items:
 *
 *  - Offline sync: a client remembers the biggest id it has (lastSeenId).
 *    When it reconnects, the server sends every message with id > lastSeenId.
 *  - No duplication: the sender gives each message a random clientMsgId.
 *    If the same (from, clientMsgId) arrives twice (because the client resent
 *    it after a lost ack), we return the ORIGINAL message instead of storing
 *    it again. The client also ignores ids it has already shown.
 *  - No loss: the message is saved to disk (database.js) before it is acked.
 */
const db = require('../db/database');

let messages = [];        // all messages, sorted by id
const byClientKey = new Map(); // "from|clientMsgId" -> message
let lastId = 0;

const keyOf = (from, clientMsgId) => `${from}|${clientMsgId}`;

/** Load saved messages from disk (called once at start-up). */
function init() {
  messages = db.loadMessages().sort((a, b) => a.id - b.id);
  for (const m of messages) {
    byClientKey.set(keyOf(m.from, m.clientMsgId), m);
    if (m.id > lastId) lastId = m.id;
  }
  console.log(`[store] loaded ${messages.length} messages, last id = ${lastId}`);
}

/** Returns the already-stored message if this exact message was received before. */
function findDuplicate(from, clientMsgId) {
  return byClientKey.get(keyOf(from, clientMsgId)) || null;
}

/** Store a new message: give it an id, save it to disk, keep it in memory. */
function add({ from, to, groupId, body, enc, ts, clientMsgId }) {
  const message = {
    id: lastId + 1,
    clientMsgId,
    from,
    to: to || null,
    groupId: groupId || null,
    body,
    enc: Boolean(enc),
    ts: Number(ts) || Date.now(), // time on the sender's device
    serverTs: Date.now(),         // time the server accepted it
  };
  db.appendMessage(message); // 1) save to disk FIRST
  lastId = message.id;        // 2) only then make it official
  messages.push(message);
  byClientKey.set(keyOf(from, clientMsgId), message);
  return message;
}

/** Can this user see this message? (sender, receiver, or member of the group) */
function isVisibleTo(message, username, isGroupMember) {
  if (message.groupId) return isGroupMember(message.groupId, username);
  return message.from === username || message.to === username;
}

/** All messages this user may see with id > lastSeenId, in id order. */
function since(username, lastSeenId, isGroupMember) {
  const result = [];
  // messages are sorted, so we can skip quickly to the first id > lastSeenId
  for (let i = messages.length - 1; i >= 0 && messages[i].id > lastSeenId; i--) {
    if (isVisibleTo(messages[i], username, isGroupMember)) result.push(messages[i]);
  }
  return result.reverse();
}

function getLastId() {
  return lastId;
}

function count() {
  return messages.length;
}

module.exports = { init, findDuplicate, add, since, getLastId, count };
