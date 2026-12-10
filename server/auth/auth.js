/**
 * auth.js  (Student 3)
 * ------------------------------------------------------------------
 * Registration, login and tokens.
 *
 *   POST /api/register  { username, password }  -> 201 { token, username }
 *   POST /api/login     { username, password }  -> 200 { token, username } | 401
 *   POST /api/logout                             -> 200
 *   GET  /api/me                                 -> 200 { username } | 401
 *   GET  /api/users                              -> list of users + their PUBLIC keys
 *   POST /api/keys      { publicKey }            -> store my public key (for E2E encryption)
 *
 * Passwords are never stored in plain text. We use scrypt (built into Node.js)
 * with a random 16-byte salt per user. To check a password we hash the typed
 * password with the same salt and compare the two hashes.
 */
const crypto = require('crypto');
const express = require('express');
const db = require('../db/database');

const USERNAME_RE = /^[a-z0-9_]{3,20}$/; // lower-case letters, digits, underscore

/** Hash a password with a salt. Returns { salt, hash } as hex strings. */
function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

/** Constant-time comparison of the typed password against the stored hash. */
function checkPassword(password, user) {
  const { hash } = hashPassword(password, user.salt);
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(user.hash, 'hex'));
}

/** Create a random login token and remember it. */
function newSession(username) {
  const token = crypto.randomBytes(24).toString('hex');
  db.addSession(token, username);
  return token;
}

/** Returns the username for a token, or null. Used by both protocols. */
function userFromToken(token) {
  if (!token || typeof token !== 'string') return null;
  return db.getSessionUser(token);
}

/** Reads the token from "Authorization: Bearer <token>" or from ?token=... */
function tokenFromRequest(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) return header.slice(7);
  return req.query.token || null;
}

/** Express middleware: only lets logged-in users through, sets req.username. */
function requireAuth(req, res, next) {
  const username = userFromToken(tokenFromRequest(req));
  if (!username) return res.status(401).json({ error: 'not logged in' });
  req.username = username;
  req.token = tokenFromRequest(req);
  next();
}

/** Clean up and validate the username/password sent by the client. */
function readCredentials(body) {
  const username = String((body && body.username) || '').trim().toLowerCase();
  const password = String((body && body.password) || '');
  if (!USERNAME_RE.test(username)) {
    return { error: 'username must be 3-20 characters: a-z, 0-9 or _' };
  }
  if (password.length < 4) return { error: 'password must be at least 4 characters' };
  return { username, password };
}

/**
 * Builds the express router.
 * onUsersChanged() is called when a user registers or uploads a key, so the
 * server can tell online clients to refresh their contact list.
 */
function createRouter({ onUsersChanged = () => {} } = {}) {
  const router = express.Router();

  router.post('/register', (req, res) => {
    const creds = readCredentials(req.body);
    if (creds.error) return res.status(400).json({ error: creds.error });
    if (db.userExists(creds.username)) return res.status(409).json({ error: 'username already taken' });

    const { salt, hash } = hashPassword(creds.password);
    db.addUser({ username: creds.username, salt, hash, publicKey: null, createdAt: Date.now() });
    const token = newSession(creds.username);
    console.log(`[auth] registered "${creds.username}"`);
    onUsersChanged();
    res.status(201).json({ token, username: creds.username });
  });

  router.post('/login', (req, res) => {
    const creds = readCredentials(req.body);
    if (creds.error) return res.status(401).json({ error: 'wrong username or password' });
    const user = db.getUser(creds.username);
    if (!user || !checkPassword(creds.password, user)) {
      return res.status(401).json({ error: 'wrong username or password' });
    }
    const token = newSession(user.username);
    console.log(`[auth] "${user.username}" logged in`);
    res.json({ token, username: user.username });
  });

  router.post('/logout', requireAuth, (req, res) => {
    db.removeSession(req.token);
    res.json({ ok: true });
  });

  router.get('/me', requireAuth, (req, res) => {
    res.json({ username: req.username });
  });

  router.get('/users', requireAuth, (req, res) => {
    res.json(db.listUsers());
  });

  router.post('/keys', requireAuth, (req, res) => {
    const publicKey = String((req.body && req.body.publicKey) || '');
    if (publicKey.length < 40 || publicKey.length > 60) return res.status(400).json({ error: 'bad public key' });
    db.setPublicKey(req.username, publicKey);
    onUsersChanged();
    res.json({ ok: true });
  });

  return router;
}

module.exports = { createRouter, requireAuth, userFromToken, tokenFromRequest, hashPassword };
