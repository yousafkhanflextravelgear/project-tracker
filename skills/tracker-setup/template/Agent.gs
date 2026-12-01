/**
 * Delivery Tracker - PM agent (Google Apps Script), added in v1.19.0. Dormant until the owner runs setupAgentUser.
 * One entry point for the PM agent (doPost) with tighter limits than a person:
 *  - the agent signs in through the API only, with its own user ("PM Agent", Team role "Agent");
 *  - a fixed allowlist of actions (AGENT_ACTIONS below), a second layer on top of the page permissions;
 *  - at most 50 writes a day, a kill switch (Script Property AGENT_ENABLED), every write in the Change log with Source "agent";
 *  - schedule changes go through applyAgentScheduleChange: applied at once, stored as a change set, reviewed by a person;
 *  - the weekly narrative stays a proposal (proposeNarrative) until the owner or an Admin uses it.
 * Nothing here weakens the sign-in of people: a person's session cannot use doPost, and an agent session cannot be used from the page.
 */

var AGENT_ROLE = 'Agent';
var AGENT_NAME = 'PM Agent';
var AGENT_EMAIL = 'pm-agent@example.com';   // CHANGE THIS before using the agent: an alias you control, not a real person's mailbox
var AGENT_ORG = '{{PROJECT_NAME}}';
var AGENT_DAILY_LIMIT = 50;                     // writes a day; one task edit counts as one write
var AGENT_MAX_BODY = 200 * 1024;                // bytes of request body
var AGENT_MAX_TASKS = 15;                       // task edits in one applyAgentScheduleChange call
var AGENT_PW_PROPERTY = 'AGENT_PASSWORD_NEW';   // Script Property read once by setupAgentUser, hashed, then deleted
var AGENT_ENABLED_PROPERTY = 'AGENT_ENABLED';   // 'false' pauses the agent everywhere; anything else (or missing) means on
var AGENT_SET_MAX_CELL = 45000;                 // a sheet cell holds 50,000 characters
/* Highest page level the agent can ever have, whatever the Access tab says (a missing row means Edit for people, never for the agent). */
var AGENT_CAPS = { backlog: 'Edit', plan: 'Edit', raid: 'Edit', docs: 'Edit', raci: 'Edit', comms: 'None', status: 'View', testing: 'View' };
/* What setupAgentUser writes in the Access tab (column label -> level). */
var AGENT_ACCESS_ROW = { 'Backlog': 'Edit', 'Schedule': 'Edit', 'RAID log': 'Edit', 'Documents': 'Edit', 'Communications': 'None', 'Status Report': 'View', 'RACI': 'Edit' };
/* setField: the only fields the agent may change (Severity, which is the RAID Impact, and the type, title, details and decisions stay with people). */
var AGENT_FIELDS = { raid: ['Status', 'Owner', 'Due or decide by', 'Resolution or decision'], backlog: ['Stage', 'Owner'] };
/* applyAgentScheduleChange: the task fields the agent may set. A summary task (one with subtasks) takes only name, notes and scope. */
var AGENT_TASK_FIELDS = ['name', 'dur', 'work', 'start', 'pct', 'aStart', 'aFinish', 'preds', 'res', 'scope', 'notes', 'cal'];
var AGENT_SUMMARY_FIELDS = ['name', 'notes', 'scope'];
/* Public functions the agent is told "not permitted for agent" for (and the attempt is logged). Anything else is an unknown action and is ignored.
 * tests/agent.test.js checks that every public function is either an allowed action or listed here. */
var AGENT_DENIED = ['deleteDoc', 'deleteRaciPerson', 'deleteRaciActivity', 'deleteRaciArea', 'deleteRaciPoint', 'saveRaciPoint', 'splitStory', 'saveSchedule', 'saveCalendar',
  'setBacklogDates', 'createBacklogItem', 'saveBacklogItem', 'sendEmail', 'sendStatusReport', 'statusEmailPreview', 'savePrefs', 'saveStatusNarrative', 'setScheduleBaseline',
  'getAccessAdmin', 'setAccessLevel', 'setAdminRole', 'setup', 'signOutEveryone', 'resetPasswordForSelected', 'loadMasterSchedule', 'setupAgentUser',
  'addTestIssue', 'setTestField', 'addTestUpdate', 'startTestUpload', 'sendTestChunk', 'removeTestAttachment',
  'reviewAgentChangeSet', 'useAgentProposal', 'dismissAgentProposal', 'setAgentPaused', 'getAgentAdmin', 'login', 'signOut', 'doGet', 'onOpen'];

var _apiCall = false;   // true only while doPost runs: an agent session is refused anywhere else (the page, google.script.run)

/* ---------- helpers ---------- */

function agentRoleOf_(email) {
  email = str_(email).toLowerCase();
  if (!email) return false;
  var f = false;
  teamList_(false).forEach(function (m) { if (m.email === email && m.role === AGENT_ROLE) f = true; });
  return f;
}
function agentEnabled_() { return str_(props_().getProperty(AGENT_ENABLED_PROPERTY)).toLowerCase() !== 'false'; }
var AGENT_LEVEL_RANK = { None: 0, View: 1, Edit: 2 };
/** The lower of the level the Access tab gives and the highest level the agent may have on that page. */
function agentCap_(level, key) {
  var cap = AGENT_CAPS[key] || 'View';
  return AGENT_LEVEL_RANK[level] <= AGENT_LEVEL_RANK[cap] ? level : cap;
}
/** A second lock on the schedule writers the agent must never use, on top of the API allowlist: even if one were reached, the agent is refused. */
function agentBlock_(me) {
  if (me && me.role === AGENT_ROLE) throw new Error('NOACCESS: not permitted for agent');
  return me;
}
/** Constant-time string comparison (no early exit on the first different character). */
function constEq_(a, b) {
  a = String(a); b = String(b);
  var d = a.length ^ b.length, n = Math.max(a.length, b.length);
  for (var i = 0; i < n; i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return d === 0;
}
function agentJson_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function agentFail_(code, message) { return { ok: false, code: code, error: message }; }
/** An error from a tracker function as an API answer. Validation messages are plain text written for people; nothing else is passed on. */
function agentFailFrom_(err) {
  if (err && /^(TypeError|ReferenceError|RangeError|SyntaxError|EvalError|URIError)$/.test(String(err.name))) {
    // a fault in the script, not a refusal: say so without the detail (the detail is in the Apps Script executions)
    try { console.error(String(err.stack || err)); } catch (e) { /* no console */ }
    return agentFail_('ERROR', 'The request could not be completed (internal error).');
  }
  var m = String((err && err.message) || err);
  var code = 'ERROR';
  if (/AUTH:/.test(m)) code = /paused/i.test(m) ? 'PAUSED' : 'AUTH';
  else if (/NOACCESS:/.test(m)) code = 'NO_ACCESS';
  else if (/CONFLICT:|CHANGED:/.test(m)) code = 'CONFLICT';
  m = m.replace(/^.*?(AUTH|NOACCESS|CONFLICT|CHANGED):\s*/, '').replace(/[\r\n]+/g, ' ');
  return agentFail_(code, m.slice(0, 600));
}
/** Logs one refused agent call, at most one line a minute for the same reason, so a flood cannot fill the log. */
function agentRefuse_(who, what, why) {
  var cache = null, k = 'agref_' + digest_(who + '|' + what + '|' + why);
  try { cache = CacheService.getScriptCache(); if (cache.get(k)) return; cache.put(k, '1', 60); } catch (e) { /* log anyway */ }
  log_('Access', who || '(not signed in)', 'Refused', what, why);
}

/* ---------- daily write counter (Script Properties, so it survives a cache flush) ---------- */
function agentUsedKey_() { return 'agent_w_' + today_(); }
function agentUsed_() { return Number(props_().getProperty(agentUsedKey_()) || 0); }
/** Takes n places from today's allowance in one step under the script lock (read, check, add), so two calls at once cannot both take the last place. Returns today's key, or '' when n places are not left (nothing taken). */
function agentReserve_(n) {
  var taken = '';
  withLock_(function () {
    var p = props_(), key = agentUsedKey_(), used = Number(p.getProperty(key) || 0);
    if (used + n > AGENT_DAILY_LIMIT) return;
    Object.keys(p.getProperties()).forEach(function (k) { if (k.indexOf('agent_w_') === 0 && k !== key) p.deleteProperty(k); });
    p.setProperty(key, String(used + n));
    taken = key;
  });
  return taken;
}
/** Gives n places back to the day they were taken on (a call that failed does not count). */
function agentRelease_(key, n) {
  withLock_(function () {
    var p = props_(), used = Number(p.getProperty(key) || 0);
    if (used > 0) p.setProperty(key, String(Math.max(0, used - n)));
  });
}

/* ---------- the API ---------- */

/** What the agent may call. cost = writes counted against the daily limit (0 for a read). run(token, args) calls the tracker function. */
function agentActions_() {
  var one = function () { return 1; }, zero = function () { return 0; };
  return {
    getData: { cost: zero, run: function (t) { return getData(t); } },
    addUpdate: { cost: one, run: function (t, a) { return addUpdate(t, a[0], a[1], a[2]); } },
    addRaid: { cost: one, run: function (t, a) { return addRaid(t, a[0]); } },
    addBacklogItem: { cost: one, run: function (t, a) { return addBacklogItem(t, a[0]); } },
    setField: { cost: one, run: function (t, a) { return setField(t, a[0], a[1], a[2], a[3], a[4]); } },
    setRaidLinks: { cost: one, run: function (t, a) { return setRaidLinks(t, a[0], a[1]); } },
    setItemLinks: { cost: one, run: function (t, a) { return setItemLinks(t, a[0], a[1]); } },
    applyAgentScheduleChange: { cost: function (a) { return Array.isArray(a[0]) ? Math.max(1, a[0].length) : 1; }, run: function (t, a) { return applyAgentScheduleChange(t, a[0], a[1], a[2]); } },
    addDoc: { cost: one, run: function (t, a) { return addDoc(t, a[0]); } },
    updateDoc: { cost: one, run: function (t, a) { return updateDoc(t, a[0], a[1], a[2]); } },
    setRaciCell: { cost: one, run: function (t, a) { return setRaciCell(t, a[0], a[1], a[2]); } },
    saveRaciPerson: { cost: one, run: function (t, a) { return saveRaciPerson(t, a[0]); } },
    addRaciActivity: { cost: one, run: function (t, a) { return addRaciActivity(t, a[0], a[1]); } },
    updateRaciActivity: { cost: one, run: function (t, a) { return updateRaciActivity(t, a[0], a[1], a[2]); } },
    renameRaciArea: { cost: one, run: function (t, a) { return renameRaciArea(t, a[0], a[1]); } },
    proposeNarrative: { cost: one, run: function (t, a) { return proposeNarrative(t, a[0], a[1], a[2]); } }
  };
}

/** The web app's POST entry. Body: {"action", "token" or (action "login") "email" + "password", "args": [...]}. Answers JSON. */
function doPost(e) {
  var out;
  _apiCall = true; _me = null;
  try { out = agentApi_(e); }
  catch (err) { out = agentFailFrom_(err); }
  finally { _apiCall = false; _me = null; }
  return agentJson_(out);
}

function agentApi_(e) {
  var pd = e && e.postData, body = pd ? String(pd.contents || '') : '';
  if (!pd || !body) return agentFail_('EMPTY', 'The request has no body.');
  if (body.length > AGENT_MAX_BODY || Number(pd.length || 0) > AGENT_MAX_BODY) { agentRefuse_('(api)', 'api request', 'body over ' + (AGENT_MAX_BODY / 1024) + ' KB'); return agentFail_('TOO_LARGE', 'The request is too large (200 KB at most).'); }
  var req;
  try { req = JSON.parse(body); } catch (x) { return agentFail_('BAD_JSON', 'The body is not valid JSON.'); }
  if (!req || typeof req !== 'object' || Array.isArray(req)) return agentFail_('BAD_REQUEST', 'The body must be a JSON object.');
  var action = typeof req.action === 'string' ? req.action : '';
  var args = req.args === undefined || req.args === null ? [] : req.args;
  if (!Array.isArray(args) || args.length > 8) return agentFail_('BAD_REQUEST', 'args must be a list of at most 8 values.');
  if (action === 'login') return agentLogin_(req);

  // everything else needs a session token that belongs to the agent
  var token = typeof req.token === 'string' ? req.token : '', me;
  try { me = auth_(token); } catch (err) { return agentFailFrom_(err); }
  if (me.role !== AGENT_ROLE) return agentFail_('AUTH', 'Please sign in again.');
  if (action === 'logout') { signOut(token); return { ok: true, result: true }; }
  var table = agentActions_(), def = Object.prototype.hasOwnProperty.call(table, action) ? table[action] : null;
  if (!def) {
    if (action && AGENT_DENIED.indexOf(action) >= 0) {
      agentRefuse_(me.email, 'agent: ' + action, 'not permitted for agent');
      return agentFail_('NOT_PERMITTED', 'not permitted for agent');
    }
    return agentFail_('UNKNOWN_ACTION', 'Unknown action.');
  }
  var cost = def.cost(args);
  var taken = cost > 0 ? agentReserve_(cost) : '';
  if (cost > 0 && !taken) {
    agentRefuse_(me.email, 'agent: ' + action, 'daily limit of ' + AGENT_DAILY_LIMIT + ' writes reached');
    return agentFail_('LIMIT', 'The daily limit of ' + AGENT_DAILY_LIMIT + ' writes is used up (' + agentUsed_() + ' today, this call needs ' + cost + '). Try again tomorrow, or ask the PM.');
  }
  var result;
  try { result = def.run(token, args); } catch (err2) { if (taken) agentRelease_(taken, cost); return agentFailFrom_(err2); }
  return { ok: true, result: result };
}

/** Signs the agent in. Same pause after failed attempts as people (5, then 15 minutes), compares the hash in constant time and says nothing about which part was wrong. */
function agentLogin_(req) {
  var email = str_(req.email).toLowerCase().slice(0, 200), pw = String(req.password === undefined || req.password === null ? '' : req.password).slice(0, 200);
  var cache = CacheService.getScriptCache(), fk = 'fail_' + digest_(email);
  var fails = Number(cache.get(fk) || 0);
  if (fails >= MAX_FAILS) return agentFail_('LOCKED', 'Too many attempts. Wait 15 minutes, then try again.');
  var member = teamByEmail_(email, true);
  var cred = JSON.parse(props_().getProperty('pw_' + email) || 'null');
  var hash = hashPw_(cred ? cred.salt : 'no-such-user', pw);   // always hash, so a wrong email takes as long as a wrong password
  var ok = !!(member && cred && member.role === AGENT_ROLE && constEq_(hash, cred.hash));
  if (!ok) {
    cache.put(fk, String(fails + 1), 900);
    Utilities.sleep(400);
    agentRefuse_('(api)', 'api login', 'email or password not recognised');
    return agentFail_('AUTH', 'Email or password not recognised.');
  }
  if (!agentEnabled_()) return agentFail_('PAUSED', 'The agent is paused.');
  cache.remove(fk);
  var token = Utilities.getUuid() + '-' + Utilities.getUuid();
  props_().setProperty('sess_' + digest_(token), JSON.stringify({ email: email, v: cred.v, seen: Date.now() }));
  _me = member;
  log_('Sign-in', email, 'Signed in', '', 'api');
  return { ok: true, token: token };
}

/* ---------- agent user (owner only, run once from the editor) ---------- */

/** Creates the "PM Agent" Team row, tightens its Access row, and sets its password from the Script Property AGENT_PASSWORD_NEW (then deletes that property). Safe to re-run. */
function setupAgentUser(token) {
  guardOwner_('setupAgentUser', token);
  return withLock_(function () {
    ensureSetup_();
    var ss = ss_(), team = ss.getSheetByName(CONFIG.TEAM), h = header_(team, 'Name'), found = null;
    readRows_(team, 'Name').forEach(function (r) { if (str_(r['Email']).toLowerCase() === AGENT_EMAIL) found = r; });
    if (!found) {
      appendRec_(team, h, { 'Name': AGENT_NAME, 'Role': AGENT_ROLE, 'Organisation': AGENT_ORG, 'Email': AGENT_EMAIL, 'Daily update': 'No', 'Active': 'Yes' });
      log_(CONFIG.TEAM, AGENT_EMAIL, '(new row)', '', AGENT_NAME + ' (' + AGENT_ROLE + ')');
    } else {
      [['Role', AGENT_ROLE], ['Daily update', 'No']].forEach(function (p) {   // Active is left as the owner set it
        if (str_(found[p[0]]) !== p[1]) { team.getRange(found._row, h.cols[p[0]]).setValue(p[1]); log_(CONFIG.TEAM, AGENT_EMAIL, p[0], found[p[0]], p[1]); }
      });
    }
    try { CacheService.getScriptCache().remove('team_v1'); } catch (e) { /* no cache */ }
    var r = accessRowFor_(AGENT_EMAIL, AGENT_NAME);
    Object.keys(AGENT_ACCESS_ROW).concat(['Admin']).forEach(function (label) {
      var want = label === 'Admin' ? '' : AGENT_ACCESS_ROW[label], col = r.h.cols[label];
      if (!col) return;
      var old = str_(r.sh.getRange(r.row, col).getValue());
      if (old !== want) { r.sh.getRange(r.row, col).setValue(want); log_('Access', AGENT_EMAIL, label, old || (DEFAULT_LEVEL + ' (default)'), want || '(none)'); }
    });
    clearAccessCache_();
    var msg = 'Agent user ready: ' + AGENT_EMAIL + '.';
    var pw = props_().getProperty(AGENT_PW_PROPERTY);
    if (pw) {
      if (String(pw).length < 20) throw new Error('The password in the Script Property ' + AGENT_PW_PROPERTY + ' is too short. Use at least 20 characters.');
      var old2 = JSON.parse(props_().getProperty('pw_' + AGENT_EMAIL) || 'null'), salt = Utilities.getUuid();
      props_().setProperty('pw_' + AGENT_EMAIL, JSON.stringify({ salt: salt, hash: hashPw_(salt, String(pw)), v: old2 ? old2.v + 1 : 1 }));
      props_().deleteProperty(AGENT_PW_PROPERTY);
      var tr = readRows_(team, 'Name').filter(function (x) { return str_(x['Email']).toLowerCase() === AGENT_EMAIL; })[0];
      if (tr) team.getRange(tr._row, h.cols['Password set']).setValue(stamp_());
      log_(CONFIG.TEAM, AGENT_EMAIL, 'Password', '', 'created or reset');
      msg += ' Password set; the Script Property ' + AGENT_PW_PROPERTY + ' was deleted.';
    } else if (!props_().getProperty('pw_' + AGENT_EMAIL)) {
      msg += ' No password yet: set the Script Property ' + AGENT_PW_PROPERTY + ' and run this again.';
    }
    return msg;
  });
}

/* ---------- Admin: kill switch and the agent's changes ---------- */

function agentAdminPayload_() {
  var out = [], sh = ss_().getSheetByName(CONFIG.CHANGES);
  if (sh) {
    var h = header_(sh, 'Timestamp'), src = h.cols['Source'], last = sh.getLastRow();
    if (src && last > h.row) {
      var from = Math.max(h.row + 1, last - 1999);   // the newest 2,000 lines are enough for the list
      var vals = sh.getRange(from, 1, last - from + 1, h.lastCol).getValues();
      for (var i = vals.length - 1; i >= 0 && out.length < 150; i--) {
        if (str_(vals[i][src - 1]) !== 'agent') continue;
        out.push({ when: str_(vals[i][0]), who: str_(vals[i][1]), tab: str_(vals[i][2]), id: str_(vals[i][3]), field: str_(vals[i][4]), old: str_(vals[i][5]), now: str_(vals[i][6]) });
      }
    }
  }
  return { enabled: agentEnabled_(), used: agentUsed_(), limit: AGENT_DAILY_LIMIT, email: AGENT_EMAIL, changes: out };
}
function getAgentAdmin(token) {
  authAdmin_(token);
  return agentAdminPayload_();
}
/** The "Pause agent" button. paused true sets AGENT_ENABLED to false; false turns the agent back on. */
function setAgentPaused(token, paused) {
  authAdmin_(token);
  return withLock_(function () {
    var want = (paused === true || paused === 'true') ? 'false' : 'true', old = agentEnabled_() ? 'true' : 'false';
    if (old !== want) { props_().setProperty(AGENT_ENABLED_PROPERTY, want); log_('Agent', AGENT_ENABLED_PROPERTY, 'Agent enabled', old, want); }
    return agentAdminPayload_();
  });
}

/* ---------- narrative proposals ---------- */

function agentProposalRec_(r) {
  var d = jsonOr_(r['Text'], { summary: str_(r['Text']), done: [], next: [] });
  return { id: str_(r['Proposal ID']), date: str_(r['Date']), kind: str_(r['Kind']), summary: str_(d.summary), done: d.done || [], next: d.next || [], rag: str_(r['RAG']), reason: str_(r['Reason']), status: str_(r['Status']), by: str_(r['Decided by']), at: str_(r['Decided at']) };
}
function agentProposals_(pendingOnly) {
  var sh = ss_().getSheetByName(CONFIG.AGENT_PROPOSALS), out = [];
  if (!sh) return out;
  readRows_(sh, 'Proposal ID').forEach(function (r) { if (str_(r['Proposal ID']) && (!pendingOnly || str_(r['Status']) === 'Pending')) out.push(agentProposalRec_(r)); });
  return out;
}
/** The agent proposes this week's narrative. It is stored as a draft and changes nothing live: the owner or an Admin uses or dismisses it on the Status Report page. */
function proposeNarrative(token, text, rag, reason) {
  var me = authPage_(token, 'status', 'View');
  if (me.role !== AGENT_ROLE) throw new Error('NOACCESS: Only the agent proposes a narrative. People write it on the Status Report page.');
  _me = me;
  return withLock_(function () {
    var L = STATUS_LIMITS, d = typeof text === 'string' ? { summary: text } : (text && typeof text === 'object' ? text : {});
    function pack(v, label) {
      var ls = (Array.isArray(v) ? v : lines_(v)).map(function (l) { return clean_(String(l).replace(/^[-*•]\s+/, ''), L.line); }).filter(Boolean);
      if (ls.length > L.lines) throw new Error(label + ' can have at most ' + L.lines + ' lines.');
      return ls;
    }
    var summary = clean_(d.summary, L.summary);
    if (!summary) throw new Error('A summary is required.');
    rag = str_(rag);
    if (rag && STATUS_RAGS.indexOf(rag) < 0) throw new Error('The suggested RAG must be Red, Amber or Green.');
    reason = clean_(reason, L.reason);
    if (rag && reason.length < 3) throw new Error('Give the reason for the suggested RAG.');
    var body = JSON.stringify({ summary: summary, done: pack(d.done, 'This week'), next: pack(d.next, 'Next week') });
    var sh = ensureTab_(ss_(), CONFIG.AGENT_PROPOSALS, HEADERS.AGENT_PROPOSALS), h = header_(sh, 'Proposal ID'), max = 0;
    readRows_(sh, 'Proposal ID').forEach(function (r) {
      var n = parseInt(str_(r['Proposal ID']).slice(3), 10); if (n > max) max = n;
      if (str_(r['Status']) === 'Pending') sh.getRange(r._row, h.cols['Status']).setValue('Superseded');
    });
    var id = 'AP-' + pad_(max + 1, 3);
    appendRec_(sh, h, { 'Proposal ID': id, 'Date': today_(), 'Kind': 'Narrative', 'Text': body, 'RAG': rag, 'Reason': reason, 'Status': 'Pending' });
    log_(CONFIG.AGENT_PROPOSALS, id, '(new proposal)', '', 'Narrative draft' + (rag ? ', suggested RAG ' + rag : ''));
    return { id: id, status: 'Pending' };
  });
}
function agentProposalRow_(sh, id) {
  var f = findRow_(sh, 'Proposal ID', str_(id)), o = rowObj_(sh, f.h, f.row);
  if (str_(o['Status']) !== 'Pending') throw new Error('CHANGED: ' + id + ' was already ' + str_(o['Status']).toLowerCase() + '. Refresh and try again.');
  return { f: f, o: o };
}
function agentProposalDecide_(f, status, who) {
  var sh = ss_().getSheetByName(CONFIG.AGENT_PROPOSALS);
  sh.getRange(f.row, f.h.cols['Status']).setValue(status);
  sh.getRange(f.row, f.h.cols['Decided by']).setValue(who);
  sh.getRange(f.row, f.h.cols['Decided at']).setValue(stamp_());
}
/** "Use this": copies the draft into the live narrative under the signed-in person's name. Owner or Admin only. */
function useAgentProposal(token, id) {
  var who = authAdmin_(token);
  _me = who.me;
  var sh = ss_().getSheetByName(CONFIG.AGENT_PROPOSALS);
  if (!sh) throw new Error('There is no agent draft.');
  var p = agentProposalRow_(sh, id), d = agentProposalRec_(p.o);
  var input = { summary: d.summary, done: d.done, next: d.next, override: d.rag, reason: d.rag ? d.reason : '' };
  var res = saveStatusNarrative(token, input);
  withLock_(function () {
    agentProposalDecide_(p.f, 'Used', who.me.name);
    log_(CONFIG.AGENT_PROPOSALS, str_(id), 'Status', 'Pending', 'Used by ' + who.me.name);
  });
  return { status: res.status, agent: agentPayload_(who.me) };
}
function dismissAgentProposal(token, id) {
  var who = authAdmin_(token);
  _me = who.me;
  return withLock_(function () {
    var sh = ss_().getSheetByName(CONFIG.AGENT_PROPOSALS);
    if (!sh) throw new Error('There is no agent draft.');
    var p = agentProposalRow_(sh, id);
    agentProposalDecide_(p.f, 'Dismissed', who.me.name);
    log_(CONFIG.AGENT_PROPOSALS, str_(id), 'Status', 'Pending', 'Dismissed by ' + who.me.name);
    return { agent: agentPayload_(who.me) };
  });
}

/* ---------- setField for the agent ---------- */
/** Called inside setField when the caller is the agent: only the listed fields, and always with the value the agent last saw. */
function agentFieldGuard_(kind, field, expected) {
  var list = AGENT_FIELDS[kind === 'raid' ? 'raid' : 'backlog'];
  if (list.indexOf(str_(field)) < 0) throw new Error('NOACCESS: The agent may change only these fields: ' + list.join(', ') + '. "' + field + '" stays with people.');
  if (expected === undefined || expected === null) throw new Error('setField needs the expected current value (the fifth argument) so a newer edit by a person is never overwritten.');
}

/* ====================================================================================================
 * Schedule: a server copy of the page's scheduler (Index.html computeSchedule), so a change made by the agent
 * moves linked tasks, skips non-working days and rolls up summary tasks exactly as the page would.
 * tests/agent.test.js runs this copy and the page's own code on the same plans and fails if they differ.
 * Mon to Thu, 8 hour days.
 * ==================================================================================================== */

function isoAdd_(iso, n) { var p = iso.split('-'), d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] + n)); return d.getUTCFullYear() + '-' + pad_(d.getUTCMonth() + 1, 2) + '-' + pad_(d.getUTCDate(), 2); }
function isoDow_(iso) { var p = iso.split('-'); return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])).getUTCDay(); }
function isoOk_(v) { return /^\d{4}-\d{2}-\d{2}$/.test(v || ''); }

function schedCal_(today, nonList) {
  var non = {}; (nonList || []).forEach(function (x) { non[x] = 1; });
  var days = [], map = {}, cum = [0], iso = isoAdd_(today, -500), end = isoAdd_(today, 1500);
  while (iso <= end) {
    var wd = isoDow_(iso);
    if (wd >= 1 && wd <= 4) { map[iso] = days.length; days.push(iso); cum.push(cum[cum.length - 1] + (non[iso] ? 0 : 1)); }
    iso = isoAdd_(iso, 1);
  }
  return { days: days, map: map, non: non, cum: cum };
}
function schedParsePreds_(s) {
  return String(s || '').split(/[;,]/).map(function (p) { return p.trim(); }).filter(Boolean).map(function (p) {
    var m = p.match(/^(T\d+)(FS|SS|FF|SF)?([+-]\d+)?$/i);
    return m ? { id: m[1].toUpperCase(), type: (m[2] || 'FS').toUpperCase(), lag: m[3] ? parseInt(m[3], 10) : 0 } : null;
  }).filter(Boolean);
}
function schedFmtPreds_(a) { return a.filter(function (p) { return p.id; }).map(function (p) { var l = parseInt(p.lag, 10) || 0; return p.id + p.type + (l ? (l > 0 ? '+' : '') + l : ''); }).join('; '); }
function schedParseRes_(s) {
  return String(s || '').split(';').map(function (r) { return r.trim(); }).filter(Boolean).map(function (r) {
    var m = r.match(/^(.+?)\s*:\s*(\d+)%?$/); return m ? { name: m[1].trim(), alloc: +m[2] } : { name: r, alloc: 100 };
  });
}
function schedFmtRes_(a) { return a.filter(function (r) { return r.name; }).map(function (r) { return r.name + ':' + (parseInt(r.alloc, 10) || 100); }).join('; '); }
function schedUnits_(t) { var u = 0; (t.res || []).forEach(function (r) { u += (+r.alloc || 0); }); return u > 0 ? u / 100 : 1; }
function schedDur_(t) { var w = +t.work || 0; return w <= 0 ? 0 : Math.max(1, Math.ceil(w / (8 * schedUnits_(t)) - 1e-9)); }

/** Planned windows of backlog items (own dates, or rolled up from stories for epics). backlog: records as backlogRec_ gives them. */
function schedWindows_(backlog) {
  var w = {};
  backlog.forEach(function (b) { if (b.pStart || b.pFinish) w[b.id] = { s: b.pStart || '', f: b.pFinish || '', own: true }; });
  backlog.forEach(function (b) {
    if (b.type !== 'Epic' || w[b.id]) return;
    var s = '', f = '';
    backlog.forEach(function (k) { var x = w[k.id]; if (k.parent === b.id && x) { if (x.s && (!s || x.s < s)) s = x.s; if (x.f && (!f || x.f > f)) f = x.f; } });
    if (s || f) w[b.id] = { s: s, f: f, own: false };
  });
  return w;
}

/** Forward-pass scheduler: a copy of the page's computeSchedule (without the critical path, which the page works out for display only). */
function schedCompute_(tasks, windows, CAL, todayIso) {
  function isOpenAt(i) { return !CAL.non[CAL.days[i]]; }
  function snapOpen(i) { var n = CAL.days.length - 1; while (i < n && !isOpenAt(i)) i++; return i; }
  function spanF(S0, d) { var n = CAL.days.length - 1, i = S0, left = d; while (left > 0 && i <= n) { if (isOpenAt(i)) left--; i++; } return i; }
  function spanS(F0, d) { var i = F0, left = d; while (left > 0 && i > 0) { i--; if (isOpenAt(i)) left--; } return i; }
  function gapIdx(a, b, raw) { if (raw) return b - a; var n = CAL.days.length; a = Math.max(0, Math.min(n, a)); b = Math.max(0, Math.min(n, b)); return CAL.cum[b] - CAL.cum[a]; }
  function wAfter(iso) { if (!isoOk_(iso)) return 0; if (iso < CAL.days[0]) return 0; if (iso > CAL.days[CAL.days.length - 1]) return CAL.days.length - 1; for (var i = 0; i < 400; i++) { var k = CAL.map[iso]; if (k !== undefined) return k; iso = isoAdd_(iso, 1); } return 0; }
  function wBefore(iso) { if (!isoOk_(iso)) return 0; if (iso < CAL.days[0]) return 0; if (iso > CAL.days[CAL.days.length - 1]) return CAL.days.length - 1; for (var i = 0; i < 400; i++) { var k = CAL.map[iso]; if (k !== undefined) return k; iso = isoAdd_(iso, -1); } return 0; }
  function wDate(i) { i = Math.max(0, Math.min(CAL.days.length - 1, i)); return CAL.days[i]; }

  var T = wAfter(todayIso), kids = [], parent = [], stack = [], counters = [];
  tasks.forEach(function (t, i) {
    var maxLv = i === 0 ? 1 : tasks[i - 1].level + 1;
    t.level = Math.max(1, Math.min(parseInt(t.level, 10) || 1, maxLv, 8));
    counters.length = t.level; counters[t.level - 1] = (counters[t.level - 1] || 0) + 1;
    t.wbs = counters.join('.');
    while (stack.length && tasks[stack[stack.length - 1]].level >= t.level) stack.pop();
    parent[i] = stack.length ? stack[stack.length - 1] : -1;
    kids[i] = []; if (parent[i] >= 0) kids[parent[i]].push(i);
    stack.push(i);
  });
  windows = windows || {};
  var byId = {}; tasks.forEach(function (t, i) { byId[t.id] = i; });
  var R = tasks.map(function (t, i) { return { t: t, i: i, sum: kids[i].length > 0, S: 0, F: 0, d: 0, pct: 0, work: 0, st: 0 }; });
  function visit(i) {
    var r = R[i];
    if (r.st === 2) return r;
    if (r.st === 1) throw new Error('Circular link: ' + r.t.wbs + ' ' + r.t.name + ' ends up depending on itself.');
    r.st = 1;
    var t = r.t;
    if (r.sum) {
      var s = Infinity, f = -Infinity, w = 0, wp = 0, pp = 0;
      kids[i].forEach(function (k) { var c = visit(k); s = Math.min(s, c.S); f = Math.max(f, c.F); w += c.work; wp += c.work * c.pct; pp += c.pct; });
      r.S = s; r.F = f; r.d = f - s; r.work = w; r.pct = w > 0 ? Math.round(wp / w) : Math.round(pp / kids[i].length);
    } else {
      var d = schedDur_(t), Sx;
      r.d = d; r.pct = Math.max(0, Math.min(100, +t.pct || 0)); r.work = +t.work || 0;
      if (r.pct > 0 && t.aStart) Sx = wAfter(t.aStart);
      else {
        Sx = t.start ? wAfter(t.start) : T;
        var cal = !!t.cal;
        if (t.preds.length) {
          var best = -Infinity;
          t.preds.forEach(function (p) {
            var pi = byId[p.id]; if (pi === undefined) return;
            var pr = visit(pi), lag = parseInt(p.lag, 10) || 0, c;
            if (d === 0) c = (p.type === 'SS' || p.type === 'SF') ? pr.S + lag : pr.F - 1 + lag;
            else c = p.type === 'SS' ? pr.S + lag : p.type === 'FF' ? (cal ? pr.F + lag - d : spanS(pr.F + lag, d)) : p.type === 'SF' ? (cal ? pr.S + lag - d : spanS(pr.S + lag, d)) : pr.F + lag;
            if (c > best) best = c;
          });
          if (best > -Infinity) Sx = best;
        }
        t.scope.forEach(function (b) {
          var x = windows[b]; if (!x) return;
          if (x.s) Sx = Math.max(Sx, wAfter(x.s));
          if (x.f) Sx = Math.max(Sx, d === 0 ? wBefore(x.f) : cal ? wBefore(x.f) + 1 - d : spanS(wBefore(x.f) + 1, d));
        });
        if (r.pct === 0) Sx = Math.max(Sx, T);
      }
      if (!t.cal) Sx = snapOpen(Sx);
      var Fx = d === 0 ? Sx + 1 : t.cal ? Sx + d : spanF(Sx, d);
      if (r.pct >= 100 && t.aFinish) { Fx = Math.max(Sx, wBefore(t.aFinish)) + 1; if (d === 0) Sx = Fx - 1; }
      else if (d > 0 && r.pct > 0 && r.pct < 100 && T > Sx) { var rem = Math.ceil(d * (1 - r.pct / 100)); Fx = Math.max(Fx, t.cal ? T + rem : spanF(snapOpen(T), rem)); }
      r.S = Sx; r.F = Fx;
    }
    r.st = 2;
    return r;
  }
  var err = null;
  try { for (var i = 0; i < R.length; i++) visit(i); } catch (e) { err = e.message; }
  var idx = {}, endDate = '';
  var rows = R.map(function (r) {
    var ms = !r.sum && r.d === 0;
    var row = { id: r.t.id, t: r.t, wbs: r.t.wbs, level: r.t.level, sum: r.sum, ms: ms, S: r.S, F: r.F, d: r.sum ? gapIdx(r.S, r.F) : r.d, pct: r.pct, work: r.work,
      start: wDate(r.S), end: r.F > r.S ? wDate(r.F - 1) : wDate(r.S), parent: parent[r.i] };
    idx[row.id] = r.i; if (row.end > endDate) endDate = row.end;
    return row;
  });
  return { rows: rows, idx: idx, err: err, endDate: endDate };
}

/* ---------- reading and writing the Schedule tab ---------- */
function schedLoad_() {
  var sh = ensureTab_(ss_(), CONFIG.SCHED, HEADERS.SCHED), hc = header_(sh, 'Task ID').cols;
  HEADERS.SCHED.forEach(function (name, i) { if (hc[name] !== i + 1) throw new Error('The Schedule tab columns are not in the expected order. Nothing was changed.'); });
  var rows = readRows_(sh, 'Task ID').filter(function (r) { return str_(r['Task ID']); });
  return { sh: sh, rows: rows, byId: rows.reduce(function (m, r) { m[str_(r['Task ID'])] = r; return m; }, {}) };
}
function schedTask_(r) {
  var work = r['Work (h)'], scope = str_(r['Scope']);
  return { id: str_(r['Task ID']), level: Number(r['Level']) || 1, name: str_(r['Task name']), preds: schedParsePreds_(r['Predecessors']), res: schedParseRes_(r['Resources']),
    work: work === '' ? 8 : (Number(work) || 0), start: str_(r['Start']), pct: Number(r['% complete']) || 0, aStart: str_(r['Actual start']), aFinish: str_(r['Actual finish']),
    scope: scope ? scope.split(/\s*,\s*/).filter(Boolean) : [], notes: str_(r['Notes']), cal: str_(r['Works through non-working days']) === 'Yes' };
}
function schedClone_(t) { return JSON.parse(JSON.stringify(t)); }
/** What the page would save for one row (the columns Level to Works through non-working days, except Last change). */
function schedPayload_(x) {
  var t = x.t;
  return { 'Level': x.level, 'Task name': t.name, 'Predecessors': schedFmtPreds_(t.preds), 'Resources': schedFmtRes_(t.res), 'Work (h)': x.sum ? x.work : (+t.work || 0),
    'Duration (d)': x.d, 'Start': x.start, 'Finish': x.end, '% complete': x.pct, 'Actual start': t.aStart || '', 'Actual finish': t.aFinish || '',
    'Scope': t.scope.join(', '), 'Notes': t.notes || '', 'Works through non-working days': t.cal ? 'Yes' : '' };
}
function sv_(v) { return v === null || v === undefined ? '' : (typeof v === 'number' ? String(v) : String(v).trim()); }
function schedModel_(L) {
  var backlog = readRows_(ss_().getSheetByName(CONFIG.BACKLOG), 'ID').filter(function (r) { return str_(r['ID']); }).map(backlogRec_);
  return { tasks: L.rows.map(schedTask_), windows: schedWindows_(backlog), cal: schedCal_(today_(), nonWorking_()) };
}
function schedPlan_(tasks, M) { return schedCompute_(tasks, M.windows, M.cal, today_()); }
function schedWrite_(L, rowNo, cols) {
  Object.keys(cols).forEach(function (c) { L.sh.getRange(rowNo, HEADERS.SCHED.indexOf(c) + 1).setValue(cols[c]); });
}
/** A short fingerprint of everything in a stored task row (columns Level to Works through non-working days): any edit by anyone changes it. */
function schedRowHash_(r) { return digest_(HEADERS.SCHED.slice(2).map(function (c) { return sv_(r[c]); }).join('\u0001')).slice(0, 16); }
function schedBump_() { var n = Number(props_().getProperty('schedVersion') || 0) + 1; props_().setProperty('schedVersion', String(n)); return n; }

/**
 * The Sheet is the source of truth, so a date the scheduler would show must be in the Sheet before the page shows it.
 * Runs at the start of every data load: re-plans the stored schedule with today's date and the calendar, and writes any Start, Finish or Duration that differs
 * (typically an unstarted task whose saved start has passed, which the scheduler moves to the next working day). Nothing else is written: no notes, names, links or % complete,
 * no Last change stamp, never the baseline. Tasks in a pending agent change set are left alone so that rejecting the set stays exact. Each move is one Change log line
 * "re-planned" by "System (roll forward)". Never blocks a page load: any problem is skipped.
 */
function schedRollForward_() {
  var DATE_COLS = ['Start', 'Finish', 'Duration (d)'];
  var saved = _me;
  try {
    return withLock_(function () {
      var L = schedLoad_();
      if (!L.rows.length) return 0;
      var M = schedModel_(L), plan = schedPlan_(M.tasks.map(schedClone_), M);
      if (plan.err) return 0;
      var pend = {};
      agentSets_(true).forEach(function (r) { agentSetRec_(r, false).tasks.forEach(function (id) { pend[id] = 1; }); });
      var moves = [];
      plan.rows.forEach(function (x) {
        if (pend[x.id]) return;
        var st = L.byId[x.id], pa = schedPayload_(x), cols = {};
        if (!st) return;
        DATE_COLS.forEach(function (c) { if (sv_(pa[c]) !== sv_(st[c])) cols[c] = pa[c]; });
        if (Object.keys(cols).length) moves.push({ id: x.id, row: st._row, cols: cols, st: st, pa: pa });
      });
      if (!moves.length) return 0;
      _me = { email: '', name: 'System (roll forward)', role: '' };
      moves.forEach(function (m) {
        schedWrite_(L, m.row, m.cols);
        log_(CONFIG.SCHED, m.id, 're-planned', sv_(m.st['Start']) + ' to ' + sv_(m.st['Finish']), m.pa['Start'] + ' to ' + m.pa['Finish']);
      });
      schedBump_();
      return moves.length;
    });
  } finally { _me = saved; }
}

/* ---------- change sets ---------- */

function agentSetRec_(r, full) {
  var o = { id: str_(r['Set ID']), at: str_(r['Date']), reason: str_(r['Reason']), evidence: str_(r['Evidence']), tasks: str_(r['Task IDs']).split(/\s*,\s*/).filter(Boolean), status: str_(r['Status']),
    by: str_(r['Reviewed by']), reviewedAt: str_(r['Reviewed at']), note: str_(r['Review note']) };
  if (full) {
    o.before = jsonOr_(r['Before'], {}); o.after = jsonOr_(r['After'], {});
    o.direct = o.after._direct || []; delete o.after._direct;
    o.hashes = o.after._h || {}; delete o.after._h;
  }
  return o;
}
function agentSets_(pendingOnly) {
  var sh = ss_().getSheetByName(CONFIG.AGENT_SETS), out = [];
  if (!sh) return out;
  // read the Status column first: old sets hold big before and after images, and every page load asks for the pending ones
  var h = header_(sh, 'Set ID'), last = sh.getLastRow();
  if (last <= h.row) return out;
  var st = sh.getRange(h.row + 1, h.cols['Status'], last - h.row, 1).getValues();
  for (var i = 0; i < st.length; i++) {
    if (pendingOnly && str_(st[i][0]) !== 'Pending') continue;
    var o = rowObj_(sh, h, h.row + 1 + i);
    if (str_(o['Set ID'])) out.push(o);
  }
  return out;
}
function agentUnreviewedCount_() {
  try {
    var sh = ss_().getSheetByName(CONFIG.AGENT_SETS);
    if (!sh) return 0;
    var h = header_(sh, 'Set ID'), last = sh.getLastRow(), n = 0;
    if (last <= h.row) return 0;
    sh.getRange(h.row + 1, h.cols['Status'], last - h.row, 1).getValues().forEach(function (r) { if (str_(r[0]) === 'Pending') n++; });
    return n;
  } catch (e) { return 0; }
}

/** What getData sends about the agent: the pending change sets (to colour the tasks), and for Admins the drafts. The day's write count goes to Admins and to the agent itself (v1.19.0 sent it to Admins only, so the agent always read 0). */
function agentPayload_(me) {
  var admin = !!adminOf_(me.email), pend = agentSets_(true);
  return {
    enabled: agentEnabled_(), unreviewed: pend.length,
    pending: pend.slice(-10).map(function (r) { return agentSetRec_(r, true); }),
    proposals: admin ? agentProposals_(true) : [],
    used: (admin || me.role === AGENT_ROLE) ? agentUsed_() : 0, limit: AGENT_DAILY_LIMIT
  };
}

/** Checks one task edit and applies it to the model task t (changed in place). */
function agentApplyEdit_(t, set, known, bidx, isSum) {
  var f = Object.keys(set);
  f.forEach(function (k) {
    if (AGENT_TASK_FIELDS.indexOf(k) < 0) throw new Error('Task ' + t.id + ': "' + k + '" cannot be set by the agent. Allowed: ' + AGENT_TASK_FIELDS.join(', ') + '.');
    if (isSum && AGENT_SUMMARY_FIELDS.indexOf(k) < 0) throw new Error('Task ' + t.id + ' is a summary task (it has subtasks): only ' + AGENT_SUMMARY_FIELDS.join(', ') + ' can be set. Its dates come from the subtasks.');
  });
  if (set.work !== undefined && set.dur !== undefined) throw new Error('Task ' + t.id + ': set work or dur, not both.');
  var v;
  if (set.name !== undefined) t.name = required_(set.name, 'Task name', 200);
  if (set.notes !== undefined) t.notes = clean_(set.notes, 1000);
  if (set.scope !== undefined) {
    var sc = Array.isArray(set.scope) ? set.scope.map(str_) : str_(set.scope).split(/\s*,\s*/).filter(Boolean);
    sc.forEach(function (b) { if (!bidx[b]) throw new Error('Task ' + t.id + ': scope item "' + b + '" is not in Epics and Stories.'); });
    t.scope = sc;
  }
  if (set.cal !== undefined) t.cal = (set.cal === true || str_(set.cal) === 'Yes');
  if (set.preds !== undefined) {
    var txt = str_(set.preds), ps = schedParsePreds_(txt);
    if (ps.length !== txt.split(/[;,]/).map(function (p) { return p.trim(); }).filter(Boolean).length) throw new Error('Task ' + t.id + ': a predecessor is not in the form T001, T001FS, T001SS+2 (FS, SS, FF or SF, lag in working days).');
    ps.forEach(function (p) { if (!known[p.id] || p.id === t.id) throw new Error('Task ' + t.id + ': predecessor "' + p.id + '" is not another task in the plan.'); });
    t.preds = ps;
  }
  if (set.res !== undefined) {
    var rs = str_(set.res).split(';').map(str_).filter(Boolean);
    rs.forEach(function (r) {
      var m = r.match(/^([^:;=+@\-][^:;]{0,59}):(\d{1,3})$/);
      if (!m || +m[2] < 1 || +m[2] > 200) throw new Error('Task ' + t.id + ': a resource must look like "Name:100" (allocation 1 to 200), separated by semicolons.');
    });
    t.res = schedParseRes_(rs.join('; '));
  }
  if (set.pct !== undefined) {
    v = Number(set.pct);
    if (!(v >= 0 && v <= 100) || v !== Math.round(v)) throw new Error('Task ' + t.id + ': pct must be a whole number from 0 to 100.');
    t.pct = v;
    if (v <= 0) { t.aStart = ''; t.aFinish = ''; }
    else { if (!t.aStart) t.aStart = today_(); if (v >= 100) { if (!t.aFinish) t.aFinish = today_(); } else t.aFinish = ''; }
  }
  if (set.aStart !== undefined) { t.aStart = date_(set.aStart); }
  if (set.aFinish !== undefined) { t.aFinish = date_(set.aFinish); }
  if (set.start !== undefined) {
    if (t.preds.length || t.pct > 0) throw new Error('Task ' + t.id + ': start is set by its predecessors or its actual start. Change the predecessors, the duration or the actual start instead.');
    t.start = date_(set.start);
  }
  if (set.work !== undefined) {
    v = Number(set.work);
    if (!(v >= 0 && v <= 100000)) throw new Error('Task ' + t.id + ': work must be between 0 and 100,000 hours.');
    t.work = v;
  }
  if (set.dur !== undefined) {
    v = Number(set.dur);
    if (!(v >= 0 && v <= 5000) || v !== Math.round(v)) throw new Error('Task ' + t.id + ': dur must be a whole number of working days from 0 to 5000.');
    t.work = v * 8 * schedUnits_(t);
  }
  if (t.aStart && !isoOk_(t.aStart)) throw new Error('Task ' + t.id + ': dates must be in the form yyyy-mm-dd.');
}
/** The value of a task field as the agent saw it in getData, for the "expected" check. */
function agentCurrent_(r, k) {
  switch (k) {
    case 'name': return str_(r['Task name']);
    case 'notes': return str_(r['Notes']);
    case 'start': return str_(r['Start']);
    case 'pct': return String(Number(r['% complete']) || 0);
    case 'aStart': return str_(r['Actual start']);
    case 'aFinish': return str_(r['Actual finish']);
    case 'preds': return schedFmtPreds_(schedParsePreds_(r['Predecessors']));
    case 'res': return schedFmtRes_(schedParseRes_(r['Resources']));
    case 'scope': return str_(r['Scope']).split(/\s*,\s*/).filter(Boolean).join(',');
    case 'work': return String(Number(r['Work (h)']) || 0);
    case 'dur': return String(Number(r['Duration (d)']) || 0);
    case 'cal': return str_(r['Works through non-working days']) === 'Yes' ? 'Yes' : '';
  }
  return '';
}
function agentExpected_(k, v) {
  switch (k) {
    case 'pct': case 'work': case 'dur': return String(Number(v) || 0);
    case 'preds': return schedFmtPreds_(schedParsePreds_(v));
    case 'res': return schedFmtRes_(schedParseRes_(v));
    case 'scope': return (Array.isArray(v) ? v.map(str_) : str_(v).split(/\s*,\s*/)).filter(Boolean).join(',');
    case 'cal': return (v === true || str_(v) === 'Yes') ? 'Yes' : '';
  }
  return str_(v);
}

/**
 * The agent's one schedule function. changes: [{ id: 'T012', set: { start: '2026-11-02', pct: 50 }, expected: { start: '2026-10-30', pct: 0 } }, ...] (at most 15 tasks).
 * Every field in set needs its current value in expected: if any differs, nothing is changed (CONFLICT). reason and evidence are required.
 * The change is applied to the live plan at once (linked tasks, non-working days and summary tasks move as they would on the page) and stored as a change set
 * with the before and after of every task that moved. Until a person approves it, the tasks show as an agent change.
 */
function applyAgentScheduleChange(token, changes, reason, evidence) {
  var me = authPage_(token, 'plan', 'Edit');
  if (me.role !== AGENT_ROLE) throw new Error('NOACCESS: This is for the agent. People change the plan on the Schedule page.');
  _me = me;
  if (!Array.isArray(changes) || !changes.length) throw new Error('changes must be a list of task edits.');
  if (changes.length > AGENT_MAX_TASKS) throw new Error('At most ' + AGENT_MAX_TASKS + ' tasks in one call; this call has ' + changes.length + '. Split it.');
  var why = clean_(reason, 500), src = clean_(evidence, 500);
  if (why.length < 3) throw new Error('A reason is required.');
  if (src.length < 5) throw new Error('Evidence is required: name the source in the project pack, for example the meeting transcript file name and date.');
  return withLock_(function () {
    var L = schedLoad_(), M = schedModel_(L), known = {};
    L.rows.forEach(function (r) { known[str_(r['Task ID'])] = 1; });
    var base = schedPlan_(M.tasks.map(schedClone_), M);
    if (base.err) throw new Error('The saved plan has a problem (' + base.err + '). Nothing was changed.');
    var tasks = M.tasks.map(schedClone_), byId = {}, hasKids = {}, direct = [], seen = {}, conflicts = [], bidx = backlogIds_();
    tasks.forEach(function (t, i) { byId[t.id] = t; if (i > 0 && t.level > tasks[i - 1].level) hasKids[tasks[i - 1].id] = 1; });
    base.rows.forEach(function (x) { if (x.sum) hasKids[x.id] = 1; });
    changes.forEach(function (c) {
      var id = str_(c && c.id);
      if (!byId[id]) throw new Error('"' + id + '" is not a task in the plan.');
      if (seen[id]) throw new Error('Task ' + id + ' appears twice in one call.');
      seen[id] = 1;
      if (!c.set || typeof c.set !== 'object' || !Object.keys(c.set).length) throw new Error('Task ' + id + ': set must say what to change.');
      if (!c.expected || typeof c.expected !== 'object') throw new Error('Task ' + id + ': expected must give the current value of every field in set.');
      Object.keys(c.set).forEach(function (k) {
        if (AGENT_TASK_FIELDS.indexOf(k) < 0) throw new Error('Task ' + id + ': "' + k + '" cannot be set by the agent. Allowed: ' + AGENT_TASK_FIELDS.join(', ') + '.');
        if (c.expected[k] === undefined) throw new Error('Task ' + id + ': expected.' + k + ' is missing. Send the value you last saw so a newer edit is never overwritten.');
        var cur = agentCurrent_(L.byId[id], k), exp = agentExpected_(k, c.expected[k]);
        if (cur !== exp) conflicts.push(id + ' ' + k + ' is now "' + cur + '", not "' + exp + '"');
      });
      direct.push(id);
    });
    if (conflicts.length) throw new Error('CONFLICT: ' + conflicts.slice(0, 10).join('; ') + '. Nothing was changed; read the plan again and decide.');
    changes.forEach(function (c) { var id = str_(c.id); agentApplyEdit_(byId[id], c.set, known, bidx, !!hasKids[id]); });
    // A change that only edits text (notes, name) must not store re-planned dates: an unstarted task whose saved start is in the past would be moved to the next working day (CS-0004, 2026-11-06).
    var textOnly = {};
    changes.forEach(function (c) { if (Object.keys(c.set).every(function (k) { return k === 'notes' || k === 'name'; })) textOnly[str_(c.id)] = 1; });
    var after = schedPlan_(tasks, M);
    if (after.err) throw new Error('The change was not made: ' + after.err);
    // which tasks changed, and in which columns
    var before = {}, afterImg = {}, ids = [], logs = [], stamp = stamp_() + ', ' + me.name;
    after.rows.forEach(function (x, i) {
      var id = x.id, isDirect = direct.indexOf(id) >= 0, pa = schedPayload_(x), pb = schedPayload_(base.rows[i]), stored = L.byId[id], cols = {};
      if (!isDirect && Object.keys(pa).every(function (c) { return sv_(pa[c]) === sv_(pb[c]); })) return;
      Object.keys(pa).forEach(function (c) { if (sv_(pa[c]) !== sv_(stored[c]) && !(textOnly[id] && c !== 'Notes' && c !== 'Task name')) cols[c] = pa[c]; });
      if (!Object.keys(cols).length) return;
      var bimg = {}, aimg = {};
      Object.keys(cols).forEach(function (c) { bimg[c] = stored[c]; aimg[c] = cols[c]; });
      bimg['Last change'] = stored['Last change'];
      aimg['Last change'] = isDirect ? stamp : stored['Last change'];
      if (isDirect) cols['Last change'] = stamp;
      before[id] = bimg; afterImg[id] = aimg; ids.push(id);
      schedWrite_(L, stored._row, cols);
      Object.keys(bimg).forEach(function (c) { if (c !== 'Last change' && isDirect) logs.push([id, c, bimg[c], aimg[c]]); });
      if (!isDirect) logs.push([id, 're-planned', (sv_(bimg['Start']) || sv_(stored['Start'])) + ' to ' + (sv_(bimg['Finish']) || sv_(stored['Finish'])), (aimg['Start'] || sv_(stored['Start'])) + ' to ' + (aimg['Finish'] || sv_(stored['Finish']))]);
    });
    if (!ids.length) throw new Error('Nothing to change: the plan already has these values.');
    direct = direct.filter(function (d) { return !!before[d]; });
    afterImg._direct = direct;
    var L3 = schedLoad_(); afterImg._h = {};
    ids.forEach(function (id) { afterImg._h[id] = schedRowHash_(L3.byId[id]); });
    var bj = JSON.stringify(before), aj = JSON.stringify(afterImg);
    if (bj.length > AGENT_SET_MAX_CELL || aj.length > AGENT_SET_MAX_CELL) throw new Error('This change moves too many tasks to record as one change set (' + ids.length + ' tasks). Split it into smaller changes.');
    var sh = ensureTab_(ss_(), CONFIG.AGENT_SETS, HEADERS.AGENT_SETS), h = header_(sh, 'Set ID'), max = 0;
    idCol_(sh, 'Set ID').forEach(function (s) { var n = parseInt(s.slice(3), 10); if (n > max) max = n; });
    var setId = 'CS-' + pad_(max + 1, 4);
    appendRec_(sh, h, { 'Set ID': setId, 'Date': stamp_(), 'Reason': why, 'Evidence': src, 'Task IDs': ids.join(', '), 'Before': bj, 'After': aj, 'Status': 'Pending' });
    var version = schedBump_();
    log_(CONFIG.AGENT_SETS, setId, '(new change set)', '', why + ' | Evidence: ' + src + ' | ' + ids.length + ' tasks');
    logs.forEach(function (l) { log_(CONFIG.SCHED, l[0], l[1], l[2], l[3]); });
    return { setId: setId, status: 'Pending', direct: direct, replanned: ids.filter(function (i) { return direct.indexOf(i) < 0; }), scheduleVersion: version };
  });
}

/** Appends one line about a review to the Updates of the backlog items the changed tasks are scoped to. */
function agentNoteItems_(taskIds, L, text) {
  var sh = ss_().getSheetByName(CONFIG.BACKLOG), idx = backlogIds_(), done = {}, n = 0;
  taskIds.forEach(function (tid) {
    var r = L.byId[tid]; if (!r) return;
    str_(r['Scope']).split(/\s*,\s*/).filter(Boolean).forEach(function (b) {
      if (!idx[b] || done[b] || n >= 30) return;
      done[b] = 1; n++; appendUpdate_(sh, b, text + ' [' + tid + ' ' + str_(r['Task name']) + ']');
    });
  });
}

/**
 * Approve or reject an agent change set. Owner or Admin only (the agent cannot review its own work).
 * Approve: status Approved, the tasks lose the agent colour. Reject (note required): every task in the set goes back to its before-image and the plan is re-planned.
 * A task a person changed after the agent is not overwritten: the others are restored and the conflicting ones are listed for the reviewer to fix by hand.
 * The baseline is never touched.
 */
function reviewAgentChangeSet(token, setId, decision, note) {
  var who = authAdmin_(token);
  _me = who.me;
  decision = str_(decision).toLowerCase();
  if (decision !== 'approve' && decision !== 'reject') throw new Error('The decision must be approve or reject.');
  note = clean_(note, 500);
  if (decision === 'reject' && note.length < 3) throw new Error('Say why you are rejecting this change set.');
  return withLock_(function () {
    var sh = ss_().getSheetByName(CONFIG.AGENT_SETS);
    if (!sh) throw new Error('There are no agent change sets.');
    var f = findRow_(sh, 'Set ID', str_(setId)), set = agentSetRec_(rowObj_(sh, f.h, f.row), true);
    if (set.status !== 'Pending') throw new Error('CHANGED: ' + set.id + ' was already ' + set.status.toLowerCase() + '. Refresh and try again.');
    var ids = Object.keys(set.after), L = schedLoad_(), restored = [], conflicts = [], replanned = [], finalNote = note;
    if (decision === 'reject') {
      var M0 = schedModel_(L), pre = schedPlan_(M0.tasks.map(schedClone_), M0);
      ids.forEach(function (id) {
        var cur = L.byId[id];
        if (!cur) { conflicts.push({ id: id, columns: ['task no longer exists'] }); return; }
        var bad = Object.keys(set.after[id]).filter(function (c) { return sv_(cur[c]) !== sv_(set.after[id][c]); });
        if (!bad.length && set.hashes[id] && schedRowHash_(cur) !== set.hashes[id]) bad = ['other fields'];
        if (bad.length) { conflicts.push({ id: id, columns: bad }); return; }
        var cols = {}; Object.keys(set.before[id]).forEach(function (c) { cols[c] = set.before[id][c] === undefined ? '' : set.before[id][c]; });
        schedWrite_(L, cur._row, cols);
        restored.push(id);
        Object.keys(set.before[id]).forEach(function (c) { if (c !== 'Last change') log_(CONFIG.SCHED, id, c, set.after[id][c], set.before[id][c]); });
      });
      // re-plan: anything outside the set that the restore moves is written the way the page would
      var L2 = schedLoad_(), M2 = schedModel_(L2), post = schedPlan_(M2.tasks.map(schedClone_), M2);
      if (!post.err) post.rows.forEach(function (x, i) {
        if (ids.indexOf(x.id) >= 0) return;
        var pa = schedPayload_(x), pb = schedPayload_(pre.rows[i]), cols = {};
        if (Object.keys(pa).every(function (c) { return sv_(pa[c]) === sv_(pb[c]); })) return;
        Object.keys(pa).forEach(function (c) { if (sv_(pa[c]) !== sv_(L2.byId[x.id][c])) cols[c] = pa[c]; });
        if (!Object.keys(cols).length) return;
        schedWrite_(L2, L2.byId[x.id]._row, cols); replanned.push(x.id);
        log_(CONFIG.SCHED, x.id, 're-planned', sv_(L2.byId[x.id]['Start']) + ' to ' + sv_(L2.byId[x.id]['Finish']), (cols['Start'] || sv_(L2.byId[x.id]['Start'])) + ' to ' + (cols['Finish'] || sv_(L2.byId[x.id]['Finish'])));
      });
      if (restored.length || replanned.length) schedBump_();
      if (conflicts.length) finalNote = (note + ' [Not restored, changed by a person since: ' + conflicts.map(function (c) { return c.id + ' (' + c.columns.join(', ') + ')'; }).join('; ') + ']').slice(0, 1000);
    }
    var status = decision === 'approve' ? 'Approved' : 'Rejected';
    sh.getRange(f.row, f.h.cols['Status']).setValue(status);
    sh.getRange(f.row, f.h.cols['Reviewed by']).setValue(who.me.name);
    sh.getRange(f.row, f.h.cols['Reviewed at']).setValue(stamp_());
    sh.getRange(f.row, f.h.cols['Review note']).setValue(finalNote);
    log_(CONFIG.AGENT_SETS, set.id, 'Status', 'Pending', status + (finalNote ? ': ' + finalNote : ''));
    agentNoteItems_(ids, schedLoad_(), 'Agent schedule change ' + set.id + ' ' + status.toLowerCase() + ' by ' + who.me.name + (note ? ': ' + note : '') + (conflicts.length ? ' (' + conflicts.length + ' task' + (conflicts.length === 1 ? '' : 's') + ' not restored, fix by hand)' : ''));
    return { setId: set.id, status: status, restored: restored, conflicts: conflicts, replanned: replanned, scheduleVersion: Number(props_().getProperty('schedVersion') || 0) };
  });
}
