/**
 * database.js  (Student 3)
 * ------------------------------------------------------------------
 * Very small file-based database. No installation needed.
 *
 *   data/users.json      -> registered users (password is HASHED)
 *   data/sessions.json   -> login tokens (so a server restart does not log people out)
 *   data/groups.json     -> group chats and their members
 *   data/messages.jsonl  -> every accepted message, ONE JSON object per line
 *
 * Messages use an append-only "JSON lines" log: saving a message only adds
 * one line at the end of the file (fast, and a crash can at most damage
 * the last line, which we skip when loading).
 *
 * IMPORTANT design rule: a message is written to disk BEFORE the server
 * sends the "ack" to the sender. So if the server is restarted, every
 * message that was acknowledged is still there.
 */
const fs = require('fs');
const path = require('path');

// The folder can be changed with the DATA_DIR environment variable (used by the tests).
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', '..', 'data');

const FILES = {
  users: path.join(DATA_DIR, 'users.json'),
  sessions: path.join(DATA_DIR, 'sessions.json'),
  groups: path.join(DATA_DIR, 'groups.json'),
  messages: path.join(DATA_DIR, 'messages.jsonl'),
};

// In-memory copies (loaded once at start-up, written back on every change).
let users = {};     // username -> { username, salt, hash, publicKey, createdAt }
let sessions = {};  // token -> username
let groups = [];    // [{ id, name, members: [...], createdBy, createdAt }]

/** Read a JSON file, or return `fallback` if it does not exist / is broken. */
function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    return fallback;
  }
}

/** Write a JSON file (pretty printed so you can open it and look inside). */
function writeJson(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

/** Load everything from disk. Called once by server/index.js. */
function load() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  users = readJson(FILES.users, {});
  sessions = readJson(FILES.sessions, {});
  groups = readJson(FILES.groups, []);
  console.log(`[db] data folder: ${DATA_DIR}`);
  console.log(`[db] loaded ${Object.keys(users).length} users, ${groups.length} groups`);
}

// ---------------------------------------------------------------- users
function getUser(username) {
  return users[username] || null;
}

function userExists(username) {
  return Boolean(users[username]);
}

function addUser(user) {
  users[user.username] = user;
  writeJson(FILES.users, users);
}

function setPublicKey(username, publicKey) {
  if (!users[username]) return;
  users[username].publicKey = publicKey;
  writeJson(FILES.users, users);
}

/** Public info only (never send salt/hash to clients). */
function listUsers() {
  return Object.values(users).map((u) => ({ username: u.username, publicKey: u.publicKey || null }));
}

// ---------------------------------------------------------------- sessions
function addSession(token, username) {
  sessions[token] = username;
  writeJson(FILES.sessions, sessions);
}

function getSessionUser(token) {
  return sessions[token] || null;
}

function removeSession(token) {
  delete sessions[token];
  writeJson(FILES.sessions, sessions);
}

// ---------------------------------------------------------------- groups
function loadGroups() {
  return groups;
}

function addGroup(group) {
  groups.push(group);
  writeJson(FILES.groups, groups);
}

// ---------------------------------------------------------------- messages
/** Append one message as one line. Synchronous on purpose: it is on disk before we return. */
function appendMessage(message) {
  fs.appendFileSync(FILES.messages, JSON.stringify(message) + '\n');
}

/** Read all saved messages (skips a broken last line if the server crashed mid-write). */
function loadMessages() {
  let text = '';
  try {
    text = fs.readFileSync(FILES.messages, 'utf8');
  } catch (err) {
    return [];
  }
  const messages = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      messages.push(JSON.parse(line));
    } catch (err) {
      console.warn('[db] skipped a broken line in messages.jsonl');
    }
  }
  return messages;
}

module.exports = {
  DATA_DIR,
  load,
  getUser,
  userExists,
  addUser,
  setPublicKey,
  listUsers,
  addSession,
  getSessionUser,
  removeSession,
  loadGroups,
  addGroup,
  appendMessage,
  loadMessages,
};
