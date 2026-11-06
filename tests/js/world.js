'use strict';
// Builds a fresh in-memory tracker: tabs made by the real setup (as the sheet owner), a Team tab, passwords, signed-in sessions.
const { load, Sheet } = require('./gas-mock');
const OWNER = 'owner@example.test', ADMIN = 'admin@example.test', STAFF = 'staff@example.test', OUTSIDER = 'outsider@example.test';
/** A fresh sheet: tabs made by the real setup (run as the sheet owner), a Team tab, passwords, signed-in sessions. */
function makeWorld(FILES) {
  const w = { activeEmail: '', sheetOwner: OWNER, now: '2026-10-26T09:00:00Z' };   // a fixed Monday morning
  const g = load(FILES, w);
  const bl = g.sheets['Epics and Stories'] = new Sheet('Epics and Stories');
  ['ID', 'Type', 'Parent epic', 'Title', 'Status', 'Stage'].forEach((h, i) => bl.set(1, i + 1, h));
  w.activeEmail = OWNER;
  g.call('setup');                                        // bootstrap: first run, no Team tab yet
  const team = g.sheets.Team;
  const put = (name, role, org, email) => { const r = team.getLastRow() + 1; [name, role, org, email, 'Yes', 'Yes', ''].forEach((v, i) => team.set(r, i + 1, v)); };
  team.cells = {}; team.lastRow = 0; team.lastCol = 0;
  ['Name', 'Role', 'Organisation', 'Email', 'Daily update', 'Active', 'Password set'].forEach((h, i) => team.set(1, i + 1, h));
  put('Pat Owner', 'PM', 'Project team', OWNER);
  put('Adam Admin', 'Developer', 'Dev team', ADMIN);
  put('Sam Staff', 'SME', 'Client', STAFF);
  g.call('seedOwner_'); delete g.cacheData.team_v1;
  const tokens = {};
  [OWNER, ADMIN, STAFF].forEach(e => { const salt = 's' + e; g.props['pw_' + e] = JSON.stringify({ salt, hash: g.call('hashPw_', salt, 'pw-' + e), v: 1 }); tokens[e] = g.call('login', e, 'pw-' + e).token; });
  g.call('setAdminRole', tokens[OWNER], ADMIN, true);     // ADMIN is an Admin, not the owner
  w.activeEmail = '';
  return { g, w, tokens };
}

module.exports = { makeWorld, OWNER, ADMIN, STAFF, OUTSIDER };
