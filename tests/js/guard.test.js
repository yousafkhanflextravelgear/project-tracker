// Tests for the owner-only guard (v1.18.1) and the "every public function is guarded" check.
// Run: TRACKER_DIR=<rendered folder> node tests/js/guard.test.js
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { makeWorld, OWNER, ADMIN, STAFF, OUTSIDER } = require('./world');

// TRACKER_DIR points at a rendered copy of the template (see tests/test_guard.py); it is never the raw template.
const ROOT = process.env.TRACKER_DIR || path.join(__dirname, '..');
const FILES = ['Code.gs', 'Agent.gs'].map(f => path.join(ROOT, f));
const GUARDED = ['setup', 'signOutEveryone', 'resetPasswordForSelected'];

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok    ' + name); } catch (e) { failed++; console.log('  FAIL  ' + name + '\n        ' + (e && e.message)); }
}
const throwsMsg = (fn, re) => { let m = null; try { fn(); } catch (e) { m = String(e.message || e); } assert.ok(m !== null, 'expected a refusal, but the call succeeded'); assert.ok(re.test(m), 'wrong error: ' + m); };

const world = () => makeWorld(FILES);
const accessLog = g => g.sheets['Change log'].rows().filter(r => r[2] === 'Access' && r[4] === 'Refused');
const sessions = g => Object.keys(g.props).filter(k => k.indexOf('sess_') === 0).length;

console.log('1. Signed-out calls are refused');
{
  const { g, w } = world();
  GUARDED.forEach(fn => {
    test(fn + ': no token, caller not identified (anonymous web call)', () => {
      w.activeEmail = '';
      const s0 = sessions(g), pw0 = g.props['pw_' + STAFF];
      throwsMsg(() => g.call(fn), /NOACCESS/);
      assert.strictEqual(sessions(g), s0, 'sessions changed'); assert.strictEqual(g.props['pw_' + STAFF], pw0);
    });
    test(fn + ': invalid token', () => { w.activeEmail = ''; throwsMsg(() => g.call(fn, 'not-a-real-token'), /AUTH/); });
    test(fn + ': no token, another Google user (not the owner)', () => { w.activeEmail = OUTSIDER; throwsMsg(() => g.call(fn), /NOACCESS/); });
  });
  test('refusals are in the Change log, tab Access, and hold no token or password', () => {
    const rows = accessLog(g);
    assert.ok(rows.length >= GUARDED.length, 'expected a refused line per function, got ' + rows.length);
    GUARDED.forEach(fn => assert.ok(rows.some(r => r[5] === fn + ' via editor, menu or no token' || r[5] === fn + ' via page' || String(r[5]).indexOf(fn) === 0), 'no line for ' + fn));
    const text = JSON.stringify(g.sheets['Change log'].rows());
    assert.ok(!/not-a-real-token/.test(text), 'token text found in log');
    assert.ok(!/pw-/.test(text), 'password text found in log');
  });
  test('a flood from one caller writes one line a minute, not one per call', () => {
    const before = accessLog(g).length; w.activeEmail = '';
    for (let i = 0; i < 20; i++) { try { g.call('setup'); } catch (e) { /* refused */ } }
    assert.ok(accessLog(g).length - before <= 1, 'log grew by ' + (accessLog(g).length - before));
  });
}

console.log('2. Signed-in non-owner calls are refused');
{
  const { g, w, tokens } = world();
  [[STAFF, 'staff member'], [ADMIN, 'Admin (not owner)']].forEach(([who, label]) => GUARDED.forEach(fn => {
    test(fn + ': ' + label + ' with a valid session', () => {
      w.activeEmail = ''; const s0 = sessions(g);
      throwsMsg(() => g.call(fn, tokens[who]), /NOACCESS/);
      assert.strictEqual(sessions(g), s0, 'sessions changed');
    });
  }));
  GUARDED.forEach(fn => test(fn + ': a non-owner running it in the editor or sheet menu with no token', () => {
    w.activeEmail = STAFF; throwsMsg(() => g.call(fn), /NOACCESS/);
    w.activeEmail = ADMIN; throwsMsg(() => g.call(fn), /NOACCESS/);
  }));
  test('the refusals name the person in the Access log', () => { assert.ok(accessLog(g).some(r => /staff@example.test/.test(r[1]) || /staff@example.test/.test(r[3]))); });
}

console.log('3. Owner calls work (page with session, and editor/menu)');
{
  const { g, w, tokens } = world();
  test('signOutEveryone from the page (owner session) ends the sessions', () => { w.activeEmail = ''; const n = g.call('signOutEveryone', tokens[OWNER]); assert.ok(n >= 3, 'ended ' + n); assert.strictEqual(sessions(g), 0); });
  const w2 = world();   // fresh sessions
  test('setup from the page (owner session) runs and returns its message', () => { w2.w.activeEmail = ''; assert.match(w2.g.call('setup', w2.tokens[OWNER]), /Setup complete/); });
  test('resetPasswordForSelected from the page (owner session) passes the guard and reaches its own screen prompt', () => {
    w2.w.activeEmail = ''; w2.g.call('resetPasswordForSelected', w2.tokens[OWNER]);
    assert.ok(w2.g.alerts.some(a => /Click a cell/.test(a)), 'alerts: ' + JSON.stringify(w2.g.alerts));
  });
  test('setup from the editor as the tracker owner', () => { w.activeEmail = OWNER; assert.match(g.call('setup'), /Setup complete/); });
  test('signOutEveryone from the sheet menu / editor as the tracker owner', () => { w.activeEmail = OWNER; assert.ok(g.call('signOutEveryone') >= 0); });
  test('resetPasswordForSelected from the sheet menu as the tracker owner', () => { w.activeEmail = OWNER; g.alerts.length = 0; g.call('resetPasswordForSelected'); assert.ok(g.alerts.some(a => /Click a cell/.test(a))); });
  test('break glass: the spreadsheet owner can still run setup when the Team tab is gone', () => {
    const f = world(); delete f.g.sheets.Team; f.w.activeEmail = OWNER;
    assert.match(f.g.call('setup'), /Setup complete/);
  });
  test('the page can still repair a missing tab for a signed-in non-owner (ensureSetup_ is not guarded)', () => {
    const f = world(); delete f.g.sheets.Baseline; f.w.activeEmail = '';
    f.g.call('ensureSetup_'); assert.ok(f.g.sheets.Baseline, 'Baseline tab was not rebuilt');
  });
}

console.log('4. Every public function is guarded');
{
  const ALLOWED_OPEN = { doGet: 'serves the page, no data', onOpen: 'builds the sheet menu', login: 'the sign-in itself (rate limited)', doPost: 'the agent API: signs the agent in or checks its token inside, then applies the allowlist (Agent.gs)', signOut: 'ends only the caller\'s own session token' };
  const GUARD_CALLS = /\b(auth_|authPage_|authAdmin_|guardOwner_|raciWrite_)\(/;   // raciWrite_ is the RACI wrapper: it starts with authPage_ (checked below)
  FILES.forEach(f => {
    const lines = fs.readFileSync(f, 'utf8').split(/\r?\n/);
    lines.forEach((l, i) => {
      const m = l.match(/^function ([A-Za-z0-9]+)\(/);       // a name ending in _ is private to the script
      if (!m) return;
      const name = m[1];
      test(path.basename(f) + ' ' + name + (ALLOWED_OPEN[name] ? ' (open on purpose: ' + ALLOWED_OPEN[name] + ')' : ' is guarded'), () => {
        if (ALLOWED_OPEN[name]) return;
        const body = lines.slice(i + 1, i + 14).join('\n');
        assert.ok(GUARD_CALLS.test(body), 'no auth_ / authPage_ / authAdmin_ / guardOwner_ in its first lines');
      });
    });
  });
  test('raciWrite_ itself starts with authPage_(token, raci, Edit)', () => {
    const code = fs.readFileSync(FILES[0], 'utf8');
    assert.match(code, /function raciWrite_\(token, fn\) \{\s*var me = authPage_\(token, 'raci', 'Edit'\);/);
  });
  test('the owner-only tools all use guardOwner_ specifically', () => {
    const all = FILES.map(f => fs.readFileSync(f, 'utf8')).join('\n');
    GUARDED.forEach(fn => assert.ok(new RegExp('function ' + fn + '\\(token\\) \\{\\s*guardOwner_\\(\'' + fn + '\'').test(all), fn));
  });
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
