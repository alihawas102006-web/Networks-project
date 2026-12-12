/**
 * groups.js  (Student 4)  --  ADDITIONAL FEATURE 2: Group chat
 * ------------------------------------------------------------------
 *   POST /api/groups  { name, members: ["omar", "sara"] }  -> creates a group (creator is added)
 *   GET  /api/groups                                        -> groups I am a member of
 *
 * Main design decision: a group message is stored ONCE (with groupId set and
 * to = null). router.js then delivers it to every member that is online.
 * Members that are offline get it later through the normal id-based sync,
 * exactly once, because the client ignores ids it already has.
 * Group messages carry a groupId, so the UI never puts them in a 1-to-1 chat.
 */
const express = require('express');
const db = require('../db/database');

let groups = []; // same array object as in database.js

function init() {
  groups = db.loadGroups();
}

function find(groupId) {
  return groups.find((g) => g.id === groupId) || null;
}

function isMember(groupId, username) {
  const g = find(groupId);
  return Boolean(g && g.members.includes(username));
}

/** Everyone who should receive a message sent to this group. */
function members(groupId) {
  const g = find(groupId);
  return g ? [...g.members] : [];
}

function groupsOf(username) {
  return groups.filter((g) => g.members.includes(username));
}

/** Validate and create a new group. Returns { group } or { error }. */
function create(name, memberList, creator) {
  name = String(name || '').trim();
  if (name.length < 1 || name.length > 40) return { error: 'group name must be 1-40 characters' };
  if (!Array.isArray(memberList)) return { error: 'members must be a list' };

  const all = [...new Set([creator, ...memberList.map((m) => String(m).toLowerCase())])];
  const unknown = all.filter((m) => !db.userExists(m));
  if (unknown.length) return { error: `unknown user(s): ${unknown.join(', ')}` };
  if (all.length < 3) return { error: 'a group needs at least 3 members (you + 2)' };

  const group = {
    id: 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name,
    members: all,
    createdBy: creator,
    createdAt: Date.now(),
  };
  db.addGroup(group);
  return { group };
}

/**
 * requireAuth: middleware from auth.js
 * notifyUser(username, envelope): used to tell members a new group exists
 */
function createRouter(requireAuth, notifyUser) {
  const router = express.Router();

  router.get('/groups', requireAuth, (req, res) => {
    res.json(groupsOf(req.username));
  });

  router.post('/groups', requireAuth, (req, res) => {
    const { name, members: list } = req.body || {};
    const result = create(name, list, req.username);
    if (result.error) return res.status(400).json({ error: result.error });
    console.log(`[group] ${req.username} created "${result.group.name}" with ${result.group.members.join(', ')}`);
    for (const m of result.group.members) notifyUser(m, { type: 'group', group: result.group });
    res.status(201).json(result.group);
  });

  return router;
}

module.exports = { init, isMember, members, groupsOf, create, createRouter };
