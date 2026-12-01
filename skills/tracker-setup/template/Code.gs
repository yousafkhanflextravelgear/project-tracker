/**
 * {{PROJECT_NAME}} Delivery Tracker - server side (Google Apps Script).
 * Backend: the project's Google Sheet (see CONFIG.SHEET_ID).
 * Run setup() once from the editor, then deploy as a web app
 * (Execute as: Me, Who has access: Anyone). People sign in with the email in
 * the Team tab and a password the PM creates from the sheet's Tracker menu.
 */

var APP_VERSION = '1.23.0, 30 Nov 2026'; // keep in step with PAGE_VERSION in Index.html

var CONFIG = {
  SHEET_ID: '{{SHEET_ID}}',
  BACKLOG: 'Epics and Stories',
  RAID: 'RAID',
  DOCS: 'Documents',
  TEAM: 'Team',
  COMMS: 'Comms log',
  CHANGES: 'Change log',
  SCHED: 'Schedule',
  RACI_P: 'RACI people',
  RACI_A: 'RACI',
  RACI_X: 'RACI points',
  ACCESS: 'Access',
  STATUS: 'Status report',
  BASELINE: 'Baseline',
  AGENT_PROPOSALS: 'Agent proposals',
  AGENT_SETS: 'Agent change sets',
  TESTING: 'Test issues',
  SCENARIOS: 'Test scenarios',
  // Non-working dates for the plan (yyyy-mm-dd), e.g. bank holidays or shutdown days. Fri to Sun are already non-working.
  NON_WORKING: [],
  KEY_DATES: [],   // [['yyyy-mm-dd', 'Label'], ...] shown on the Overview
  UPDATE_CELL_WARN: 45000,
  UPDATE_CELL_MAX: 49000
};

var STAGES = ['Preparation', 'Ready', 'Development', 'Testing', 'Approved'];
var STATUS_TO_STAGE = { 'Proposed': 'Preparation', 'Defined': 'Preparation', 'Ready for sprint': 'Ready', 'In build': 'Development', 'In test': 'Testing', 'Done': 'Approved' };
var RAID_TYPES = ['Risk', 'Issue', 'Action', 'Decision'];
var RAID_STATUS = ['Open', 'In progress', 'Closed'];
var IMPACTS = ['High', 'Medium', 'Low'];
var DECISIONS = ['Undecided', 'Include', 'Defer', 'Drop'];
var STREAMS = ['S1', 'S2', 'S3', 'All'];
var DOC_CATEGORIES = ['Requirements', 'Backlog and plan', 'Design and build', 'Test and acceptance', 'Client inputs', 'Meeting notes', 'Training', 'Other'];

/* ---------- Pages (the one list of pages in the app) ----------
 * When you add a page to the app, add it here too and follow the "Adding a page" steps in docs/architecture.md:
 *   key     short id, the same as the page's S.view in Index.html
 *   label   column heading in the Access tab and name in the Admin page
 *   hide    true: the Admin can hide this page from a person (level None). false: everyone can always view it (level View or Edit).
 *   fixed   true: nothing on the page can be changed, so it has no Access column
 *   tabs    CONFIG names of the sheet tabs that hold the page's data
 *   writes  the server functions that change the page's data. Each one starts with authPage_(token, key, 'Edit').
 * The Admin page itself is not in this list: it is for Admins only (see authAdmin_). */
var PAGES = [
  { key: 'overview', label: 'Overview', hide: false, fixed: true, tabs: ['BACKLOG', 'RAID', 'SCHED'], writes: [] },
  { key: 'backlog', label: 'Backlog', hide: false, tabs: ['BACKLOG'], writes: ['addBacklogItem', 'createBacklogItem', 'saveBacklogItem', 'splitStory', 'setItemLinks', 'setField (backlog)', 'addUpdate (backlog)'] },
  { key: 'plan', label: 'Schedule', hide: false, tabs: ['SCHED'], writes: ['saveSchedule', 'saveCalendar', 'setBacklogDates'] },
  { key: 'raid', label: 'RAID log', hide: false, tabs: ['RAID'], writes: ['addRaid', 'setRaidLinks', 'setField (raid)', 'addUpdate (raid)'] },
  { key: 'docs', label: 'Documents', hide: false, tabs: ['DOCS'], writes: ['addDoc', 'updateDoc', 'deleteDoc'] },
  { key: 'comms', label: 'Communications', hide: true, tabs: ['COMMS'], writes: ['sendEmail', 'sendStatusReport'] },
  { key: 'status', label: 'Status Report', hide: false, tabs: ['STATUS', 'BACKLOG', 'RAID', 'SCHED'], writes: ['saveStatusNarrative'] },
  { key: 'raci', label: 'RACI', hide: false, tabs: ['RACI_P', 'RACI_A', 'RACI_X'], writes: ['saveRaciPerson', 'deleteRaciPerson', 'addRaciActivity', 'updateRaciActivity', 'setRaciCell', 'deleteRaciActivity', 'renameRaciArea', 'deleteRaciArea', 'saveRaciPoint', 'deleteRaciPoint'] },
  { key: 'testing', label: 'Testing', hide: true, tabs: ['TESTING', 'SCENARIOS'], writes: ['addTestIssue', 'setTestField', 'addTestUpdate', 'startTestUpload', 'sendTestChunk', 'removeTestAttachment', 'addScenario', 'saveScenario'] }
];

var HEADERS = {
  RAID: ['RAID ID', 'Type', 'Title', 'Details', 'Linked item ID', 'Owner', 'Raised by', 'Raised on', 'Due or decide by', 'Impact', 'Status', 'Resolution or decision', 'Updates', 'Last update', 'Links'],
  DOCS: ['Doc ID', 'Title', 'URL', 'Stored in', 'Category', 'Linked item ID', 'Owner', 'Added by', 'Added on'],
  TEAM: ['Name', 'Role', 'Organisation', 'Email', 'Daily update', 'Active', 'Password set'],
  COMMS: ['Timestamp', 'Sent by', 'Template', 'To', 'Cc', 'Subject', 'Body', 'Sent or draft'],
  CHANGES: ['Timestamp', 'User', 'Tab', 'Row ID', 'Field', 'Old value', 'New value', 'Source'],
  RACI_P: ['Key', 'Name', 'Role', 'Not named yet', 'Order'],
  RACI_A: ['ID', 'Area', 'Order', 'Activity', 'Linked items', 'Cells'],
  RACI_X: ['ID', 'Title', 'Detail', 'Recommendation', 'Order'],
  STATUS: ['Week of', 'RAG override', 'Override reason', 'Summary', 'This week', 'Next week', 'Updated by', 'Updated at'],
  SCHED: ['Task ID', 'WBS', 'Level', 'Task name', 'Predecessors', 'Resources', 'Work (h)', 'Duration (d)', 'Start', 'Finish', '% complete', 'Actual start', 'Actual finish', 'Scope', 'Notes', 'Last change', 'Works through non-working days']
};
/* Access tab: one row per person. Admin is Owner, Yes or blank. Each page that can be controlled has a column holding None, View or Edit (blank = DEFAULT_LEVEL). */
HEADERS.BASELINE = ['Baseline', 'Set at', 'Set by', 'Note', 'Task ID', 'WBS', 'Task name', 'Start', 'Finish', 'Milestone'];
/* Agent tabs (see Agent.gs). Proposals: the weekly narrative the agent drafts. Change sets: before and after of every task an agent schedule change moved. */
HEADERS.AGENT_PROPOSALS = ['Proposal ID', 'Date', 'Kind', 'Text', 'RAG', 'Reason', 'Status', 'Decided by', 'Decided at'];
HEADERS.AGENT_SETS = ['Set ID', 'Date', 'Reason', 'Evidence', 'Task IDs', 'Before', 'After', 'Status', 'Reviewed by', 'Reviewed at', 'Review note'];
/* Testing page (v1.21.0): one row per reported test issue. Attachments holds a JSON list of Drive files. */
HEADERS.TESTING = ['Issue ID', 'Title', 'Environment', 'Area', 'Test case', 'Type', 'Severity', 'Steps', 'Expected', 'Actual', 'Related item ID', 'Browser or device', 'Reported by', 'Reported on', 'Status', 'Assigned to', 'Resolution', 'Attachments', 'Updates', 'Last update'];
/* Test scenarios (v1.22.0): one row per scenario. Parent ID is empty for a top-level scenario. Linked stories is a comma separated list of Epics and Stories IDs. */
HEADERS.SCENARIOS = ['Scenario ID', 'Parent ID', 'Title', 'Description', 'Linked stories', 'Status', 'Owner', 'Test cases', 'Module'];
HEADERS.ACCESS = ['Email', 'Name', 'Admin'].concat(PAGES.filter(function (p) { return !p.fixed; }).map(function (p) { return p.label; }));
var BACKLOG_EXTRA = ['Stage', 'Updates', 'Last update', 'Planned start', 'Planned finish', 'Item links'];
var SESSION_DAYS = 180;      // stay signed in on a device for up to 180 days of inactivity
var MAX_FAILS = 5;           // failed sign-ins before a 15 minute pause

/* ---------- Web app entry ---------- */

function doGet(e) {
  if (e && e.parameter && e.parameter.ping === '1') {
    // ?ping=1 answers the version and nothing else: no sheet data, no sign-in
    return ContentService.createTextOutput(JSON.stringify({ version: APP_VERSION })).setMimeType(ContentService.MimeType.JSON);
  }
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('{{PROJECT_NAME}}')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/* ---------- Helpers ---------- */

var _ss = null, _tz = null, _me = null;
function ss_() { if (!_ss) _ss = SpreadsheetApp.openById(CONFIG.SHEET_ID); return _ss; }
function tz_() { if (!_tz) _tz = ss_().getSpreadsheetTimeZone() || 'Europe/London'; return _tz; }
function fmt_(d, pattern) { return Utilities.formatDate(d, tz_(), pattern); }
function today_() { return fmt_(new Date(), 'yyyy-MM-dd'); }
function stamp_() { return fmt_(new Date(), 'd MMM yyyy HH:mm'); }
function str_(v) { return v === null || v === undefined ? '' : String(v).trim(); }
function pad_(n, w) { var s = String(n); while (s.length < w) s = '0' + s; return s; }

function val_(v) {
  if (v instanceof Date) return fmt_(v, 'yyyy-MM-dd');
  if (v === null || v === undefined) return '';
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  return String(v);
}

/** Cleans user text: trims, limits length, blocks spreadsheet formula injection. */
function clean_(v, max) {
  var s = str_(v);
  if (max && s.length > max) s = s.slice(0, max);
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return s;
}
function required_(v, label, max) {
  var s = clean_(v, max || 300);
  if (!s) throw new Error(label + ' is required.');
  return s;
}
function oneOf_(v, list, label) {
  var s = str_(v);
  if (list.indexOf(s) < 0) throw new Error(label + ' must be one of: ' + list.join(', ') + '.');
  return s;
}
function date_(v) {
  var s = str_(v);
  if (!s) return '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error('Dates must be in the form yyyy-mm-dd.');
  return s;
}

function me_() {
  if (_me) return _me;
  var email = '';
  try { email = Session.getActiveUser().getEmail() || ''; } catch (e) { email = ''; }
  var name = '';
  var team = ss_().getSheetByName(CONFIG.TEAM);
  if (team && email) {
    readRows_(team, 'Name').forEach(function (r) {
      if (str_(r['Email']).toLowerCase() === email.toLowerCase()) name = str_(r['Name']);
    });
  }
  if (!name) name = email ? email.split('@')[0] : 'Unknown user';
  _me = { email: email, name: name };
  return _me;
}

/** Finds the header row (first column equals firstHeader) within the first 10 rows. */
function header_(sheet, firstHeader) {
  var lastRow = Math.max(1, Math.min(10, sheet.getLastRow()));
  var lastCol = Math.max(1, sheet.getLastColumn());
  var vals = sheet.getRange(1, 1, lastRow, lastCol).getValues();
  for (var r = 0; r < vals.length; r++) {
    if (str_(vals[r][0]) === firstHeader) {
      var cols = {};
      vals[r].forEach(function (h, i) { var k = str_(h); if (k && !cols[k]) cols[k] = i + 1; });
      return { row: r + 1, cols: cols, lastCol: lastCol };
    }
  }
  throw new Error('Could not find the header row in tab "' + sheet.getName() + '".');
}

function readRows_(sheet, firstHeader) {
  var h = header_(sheet, firstHeader);
  var last = sheet.getLastRow();
  if (last <= h.row) return [];
  var vals = sheet.getRange(h.row + 1, 1, last - h.row, h.lastCol).getValues();
  return vals.map(function (row, i) {
    var o = { _row: h.row + 1 + i };
    Object.keys(h.cols).forEach(function (k) { o[k] = val_(row[h.cols[k] - 1]); });
    return o;
  });
}

function findRow_(sheet, firstHeader, id) {
  var h = header_(sheet, firstHeader);
  var last = sheet.getLastRow();
  if (last > h.row) {
    var ids = sheet.getRange(h.row + 1, h.cols[firstHeader], last - h.row, 1).getValues();
    for (var i = 0; i < ids.length; i++) if (str_(ids[i][0]) === id) return { h: h, row: h.row + 1 + i };
  }
  throw new Error(id + ' was not found in tab "' + sheet.getName() + '". Refresh and try again.');
}

/** One row as an object keyed by header (same shape readRows_ gives). */
function rowObj_(sh, h, row) {
  var vals = sh.getRange(row, 1, 1, h.lastCol).getValues()[0], o = { _row: row };
  Object.keys(h.cols).forEach(function (k) { o[k] = val_(vals[h.cols[k] - 1]); });
  return o;
}
/** One row as the record the page uses (kind: 'backlog', 'raid' or 'doc'). */
function recAt_(kind, sh, h, row) {
  var o = rowObj_(sh, h, row);
  return kind === 'raid' ? raidRec_(o) : kind === 'doc' ? docRec_(o) : kind === 'test' ? testRec_(o) : backlogRec_(o);
}
/** The non-empty values of the first column (the IDs), read in one call. */
function idCol_(sh, firstHeader) {
  var h = header_(sh, firstHeader), last = sh.getLastRow(), out = [];
  if (last > h.row) sh.getRange(h.row + 1, h.cols[firstHeader], last - h.row, 1).getValues().forEach(function (r) { var v = str_(r[0]); if (v) out.push(v); });
  return out;
}
function backlogIds_() {
  var m = {};
  idCol_(ss_().getSheetByName(CONFIG.BACKLOG), 'ID').forEach(function (id) { m[id] = 1; });
  return m;
}

/** Appends a record (object keyed by header) and copies formulas from the last row of the same type. */
function appendRec_(sheet, h, rec, sameTypeCol) {
  var arr = [];
  for (var c = 0; c < h.lastCol; c++) arr.push('');
  Object.keys(rec).forEach(function (k) { if (h.cols[k]) arr[h.cols[k] - 1] = rec[k]; });
  sheet.appendRow(arr);
  var newRow = sheet.getLastRow();
  // Copy formula columns from the nearest earlier row (of the same type when given).
  var src = 0;
  if (newRow - 1 > h.row) {
    if (!sameTypeCol) src = newRow - 1;
    else {
      var top = Math.max(h.row + 1, newRow - 400);
      var types = sheet.getRange(top, h.cols[sameTypeCol], newRow - top, 1).getValues();
      for (var r = types.length - 1; r >= 0; r--) {
        if (str_(types[r][0]) === str_(rec[sameTypeCol])) { src = top + r; break; }
      }
    }
  }
  if (src) {
    var f = sheet.getRange(src, 1, 1, h.lastCol).getFormulasR1C1()[0];
    f.forEach(function (formula, i) {
      if (formula && arr[i] === '') sheet.getRange(newRow, i + 1).setFormulaR1C1(formula);
    });
  }
  return newRow;
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  _lockDepth++;
  try { return fn(); } finally {
    _lockDepth--;
    try { if (!_lockDepth) flushLog_(); } finally { lock.releaseLock(); }
  }
}

var _logq = [], _lockDepth = 0;
/** Queues one Change log line. Lines are written together in one go when the save finishes (or at once outside a save). */
function log_(tab, id, field, oldV, newV) {
  var me = me_();
  _logq.push([stamp_(), me.name + (me.email ? ' <' + me.email + '>' : ''), tab, id, field, String(oldV).slice(0, 500), String(newV).slice(0, 500), me.role === 'Agent' ? 'agent' : '']);
  if (!_lockDepth) flushLog_();
}
function flushLog_() {
  if (!_logq.length) return;
  var rows = _logq; _logq = [];
  var sh = ss_().getSheetByName(CONFIG.CHANGES);
  if (!sh) return;
  var start = sh.getLastRow() + 1, endRow = start + rows.length - 1;
  if (endRow > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), endRow - sh.getMaxRows() + 200);
  sh.getRange(start, 1, rows.length, 8).setValues(rows);
}

function srcOf_(u) {
  u = str_(u).toLowerCase();
  if (u.indexOf('docs.google.com') >= 0 || u.indexOf('drive.google.com') >= 0) return 'Google Drive';
  if (u.indexOf('onedrive.live.com') >= 0 || u.indexOf('sharepoint.com') >= 0 || u.indexOf('1drv.ms') >= 0) return 'OneDrive';
  if (u.indexOf('github.com') >= 0) return 'GitHub';
  return 'Other link';
}

function parseUpdates_(cell) {
  var s = str_(cell);
  if (!s) return [];
  return s.split('\n').filter(function (l) { return l.trim(); }).map(function (l) {
    var m = l.match(/^\[(.+?), (.+?)\] ([\s\S]*)$/);
    return m ? { at: m[1], by: m[2], text: m[3] } : { at: '', by: '', text: l };
  });
}

/* ---------- Sign-in ---------- */

function props_() { return PropertiesService.getScriptProperties(); }
function digest_(s) { return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8)); }
/** Salted, repeated SHA-256. Passwords are never stored, only this hash. */
function hashPw_(salt, pw) { var v = salt + '|' + pw; for (var i = 0; i < 2000; i++) v = digest_(v + '|' + salt); return v; }

/** The active people in the Team tab. Cached for 60 seconds so each save does not re-read the sheet; sign-in (fresh) always reads the sheet. */
function teamList_(fresh) {
  var cache = null, list = null;
  try { cache = CacheService.getScriptCache(); } catch (e) { cache = null; }
  if (!fresh && cache) { try { var raw = cache.get('team_v1'); if (raw) list = JSON.parse(raw); } catch (e2) { list = null; } }
  if (!list) {
    list = [];
    readRows_(ss_().getSheetByName(CONFIG.TEAM), 'Name').forEach(function (r) {
      if (str_(r['Name']) && str_(r['Active']) !== 'No') list.push({ name: str_(r['Name']), email: str_(r['Email']).toLowerCase(), role: str_(r['Role']) });
    });
    if (cache) { try { cache.put('team_v1', JSON.stringify(list), 60); } catch (e3) { /* not cached */ } }
  }
  return list;
}

function teamByEmail_(email, fresh) {
  email = str_(email).toLowerCase();
  if (!email) return null;
  var found = null;
  teamList_(fresh).forEach(function (m) { if (m.email === email) found = { name: m.name, email: email, role: m.role }; });
  return found;
}

/** Checks a session token and sets the current user. Throws AUTH errors the page understands. */
function auth_(token) {
  token = str_(token);
  if (!token) throw new Error('AUTH: Please sign in.');
  var key = 'sess_' + digest_(token);
  var raw = props_().getProperty(key);
  if (!raw) throw new Error('AUTH: Please sign in again.');
  var s = JSON.parse(raw);
  var cred = JSON.parse(props_().getProperty('pw_' + s.email) || 'null');
  var member = teamByEmail_(s.email);
  var now = Date.now();
  if (!cred || cred.v !== s.v || !member || now - s.seen > SESSION_DAYS * 864e5) {
    props_().deleteProperty(key);
    throw new Error('AUTH: Please sign in again.');
  }
  if (member.role === 'Agent') {
    // the agent works through doPost only (never the page), and not at all while paused
    if (!_apiCall) throw new Error('AUTH: The agent signs in through the API only.');
    if (!agentEnabled_()) throw new Error('AUTH: The agent is paused.');
  }
  if (now - s.seen > 864e5) { s.seen = now; props_().setProperty(key, JSON.stringify(s)); }
  _me = member;
  return member;
}

function login(email, password) {
  email = str_(email).toLowerCase();
  var pw = String(password || '');
  var cache = CacheService.getScriptCache();
  var fk = 'fail_' + digest_(email);
  var fails = Number(cache.get(fk) || 0);
  if (fails >= MAX_FAILS) throw new Error('Too many attempts. Wait 15 minutes, then try again.');
  var member = teamByEmail_(email, true);
  var cred = JSON.parse(props_().getProperty('pw_' + email) || 'null');
  if (!member || !cred || hashPw_(cred.salt, pw) !== cred.hash || member.role === 'Agent') {   // the agent signs in through doPost, never here
    cache.put(fk, String(fails + 1), 900);
    Utilities.sleep(400);
    throw new Error('Email or password not recognised.');
  }
  cache.remove(fk);
  var token = Utilities.getUuid() + '-' + Utilities.getUuid();
  props_().setProperty('sess_' + digest_(token), JSON.stringify({ email: email, v: cred.v, seen: Date.now() }));
  _me = member;
  log_('Sign-in', email, 'Signed in', '', '');
  return { token: token, data: getData_() };
}

function signOut(token) {
  try { props_().deleteProperty('sess_' + digest_(str_(token))); } catch (e) { /* already gone */ }
  return true;
}

/* ---------- Access control ----------
 * Who may see and change which page. Settings live in the Access tab (one row per person) and an Admin manages them in the Admin page.
 *  - Admin and Communications can be hidden from a person (None). Every other page can always be viewed; changing it can be switched off (View).
 *  - A person or a page with no setting yet gets full access (DEFAULT_LEVEL) until an Admin changes it.
 *  - Admins and the owner have full access everywhere. Only the owner adds or removes Admins. The owner cannot be changed in the app.
 *  - A person whose Team role is "Agent" can never be an Admin.
 *  - The server enforces all of this. The page only hides or disables controls to match.
 * Admin saves clear the cache at once. Edits made directly in the sheet take up to 60 seconds to apply. */
var ACCESS_LEVELS = ['None', 'View', 'Edit'];
var ADMIN_VALUES = ['Owner', 'Yes'];
var DEFAULT_LEVEL = 'Edit';
var _accList = null, _admMemo = {};

function pageDef_(key) { var f = null; PAGES.forEach(function (p) { if (p.key === key) f = p; }); return f; }
function pageCols_() { return PAGES.filter(function (p) { return !p.fixed; }); }
function clearAccessCache_() {
  _accList = null; _admMemo = {};
  try { CacheService.getScriptCache().remove('access_v1'); } catch (e) { /* no cache */ }
}

/** The Access tab as a list: [{ email, name, admin, lv: { pageKey: level } }]. A level that is not None, View or Edit is kept as '?' (treated as the safest). */
function accessList_(fresh) {
  if (!fresh && _accList) return _accList;
  var cache = null, list = null;
  try { cache = CacheService.getScriptCache(); } catch (e) { cache = null; }
  if (!fresh && cache) { try { var raw = cache.get('access_v1'); if (raw) list = JSON.parse(raw); } catch (e2) { list = null; } }
  if (!list) {
    list = [];
    var sh = ss_().getSheetByName(CONFIG.ACCESS);
    if (sh) readRows_(sh, 'Email').forEach(function (r) {
      var email = str_(r['Email']).toLowerCase();
      if (!email) return;
      var lv = {};
      pageCols_().forEach(function (p) { var v = str_(r[p.label]); if (v) lv[p.key] = ACCESS_LEVELS.indexOf(v) >= 0 ? v : '?'; });
      var ad = str_(r['Admin']);
      list.push({ email: email, name: str_(r['Name']), admin: ADMIN_VALUES.indexOf(ad) >= 0 ? ad : '', lv: lv });
    });
    if (cache) { try { cache.put('access_v1', JSON.stringify(list), 60); } catch (e3) { /* not cached */ } }
  }
  _accList = list;
  return list;
}

/** 'owner', 'admin' or '' for one person. If no active person is named Admin in the Access tab, the active team member with the role PM counts as owner, so the app is never left without one. */
function adminOf_(email) {
  email = str_(email).toLowerCase();
  if (!email) return '';
  if (_admMemo[email] !== undefined) return _admMemo[email];
  var team = teamList_(false), act = {}, role = '';
  team.forEach(function (m) { act[m.email] = m; if (m.email === email) role = m.role; });
  var any = false, mine = '';
  accessList_(false).forEach(function (a) { if (a.admin && act[a.email]) any = true; if (a.email === email) mine = a.admin; });
  var out = '';
  if (role === 'Agent') out = '';
  else if (any) out = mine === 'Owner' ? 'owner' : mine === 'Yes' ? 'admin' : '';
  else {
    var pm = '';
    team.forEach(function (m) { if (!pm && m.role === 'PM') pm = m.email; });
    out = pm && pm === email ? 'owner' : '';
  }
  _admMemo[email] = out;
  return out;
}

/** 'None', 'View' or 'Edit' for one person on one page. */
function pageLevel_(email, key) {
  var def = pageDef_(key);
  if (!def) return 'None';
  if (def.fixed) return 'View';
  if (adminOf_(email)) return 'Edit';
  email = str_(email).toLowerCase();
  var lv = '';
  accessList_(false).forEach(function (a) { if (a.email === email) lv = a.lv[key] || ''; });
  if (lv === '?') lv = def.hide ? 'None' : 'View';
  else if (ACCESS_LEVELS.indexOf(lv) < 0) lv = DEFAULT_LEVEL;
  if (!def.hide && lv === 'None') lv = 'View';
  if (agentRoleOf_(email)) lv = agentCap_(lv, key);   // the agent never gets more than its caps, whatever the Access tab says
  return lv;
}
function levelsFor_(email) { var o = {}; PAGES.forEach(function (p) { o[p.key] = pageLevel_(email, p.key); }); return o; }

/** Sign-in check plus page permission. need is 'View' or 'Edit'. Throws NOACCESS errors the page understands. */
function authPage_(token, key, need) {
  var me = auth_(token), lv = pageLevel_(me.email, key), def = pageDef_(key);
  if (need === 'Edit' ? lv !== 'Edit' : lv === 'None') {
    log_('Access', me.email, 'Refused', key + ' ' + need, '');
    throw new Error('NOACCESS: ' + (lv === 'None' ? 'You do not have access to ' : 'You can view but not change ') + (def ? def.label : key) + '. Ask the Admin if you need it.');
  }
  return me;
}
/** Sign-in check for the Admin page and its functions. Returns { me, level } where level is 'owner' or 'admin'. */
function authAdmin_(token) {
  var me = auth_(token), lvl = adminOf_(me.email);
  if (!lvl) {
    log_('Access', me.email, 'Refused', 'Admin', '');
    throw new Error('NOACCESS: This is for the Admin only.');
  }
  return { me: me, level: lvl };
}

function ensureAccess_() { return ensureTab_(ss_(), CONFIG.ACCESS, HEADERS.ACCESS); }
function accessValidation_(sh) {
  var h = header_(sh, 'Email'), rows = Math.max(1, sh.getMaxRows() - h.row);
  function put(name, list) {
    if (h.cols[name]) sh.getRange(h.row + 1, h.cols[name], rows, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(list, true).setAllowInvalid(false).build());
  }
  put('Admin', ADMIN_VALUES);
  pageCols_().forEach(function (p) { put(p.label, p.hide ? ACCESS_LEVELS : ['View', 'Edit']); });
}
/** Makes sure one active person is named Owner in the Access tab: the first active team member with the role PM. */
function seedOwner_() {
  var sh = ss_().getSheetByName(CONFIG.ACCESS);
  if (!sh) return;
  var team = teamList_(true), act = {}, pm = null;
  team.forEach(function (m) { act[m.email] = m; if (!pm && m.role === 'PM' && m.email) pm = m; });
  var rows = readRows_(sh, 'Email'), have = false, existing = null;
  rows.forEach(function (r) {
    var e = str_(r['Email']).toLowerCase();
    if (str_(r['Admin']) === 'Owner' && act[e]) have = true;
    if (pm && e === pm.email) existing = r;
  });
  if (have || !pm) return;
  var h = header_(sh, 'Email');
  if (existing) sh.getRange(existing._row, h.cols['Admin']).setValue('Owner');
  else appendRec_(sh, h, { 'Email': pm.email, 'Name': pm.name, 'Admin': 'Owner' });
  log_('Access', pm.email, 'Admin', '', 'Owner (set up)');
  clearAccessCache_();
}
/** The row for a person in the Access tab (created if missing). */
function accessRowFor_(email, name) {
  var sh = ensureAccess_(), h = header_(sh, 'Email'), found = 0;
  readRows_(sh, 'Email').forEach(function (r) { if (!found && str_(r['Email']).toLowerCase() === email) found = r._row; });
  if (!found) found = appendRec_(sh, h, { 'Email': email, 'Name': name });
  return { sh: sh, h: h, row: found };
}

/** What the Admin page shows: every active person with an email, their admin status and their effective level on each page. */
function adminPayload_() {
  var people = [];
  teamList_(true).forEach(function (m) {
    if (!m.email) return;
    var lv = {};
    pageCols_().forEach(function (p) { lv[p.key] = pageLevel_(m.email, p.key); });
    people.push({ name: m.name, email: m.email, role: m.role, admin: adminOf_(m.email), agent: m.role === 'Agent', lv: lv });
  });
  return {
    pages: pageCols_().map(function (p) { return { key: p.key, label: p.label, hide: !!p.hide }; }),
    people: people, defaultLevel: DEFAULT_LEVEL
  };
}

function getAccessAdmin(token) {
  authAdmin_(token);
  return adminPayload_();
}

/** Sets one person's level on one page (Admins only). */
function setAccessLevel(token, email, page, level) {
  authAdmin_(token);
  return withLock_(function () {
    email = str_(email).toLowerCase(); page = str_(page); level = str_(level);
    var def = pageDef_(page);
    if (!def || def.fixed) throw new Error('That page has no access setting.');
    var allowed = def.hide ? ACCESS_LEVELS : ['View', 'Edit'];
    if (allowed.indexOf(level) < 0) throw new Error(def.label + ' can be set to: ' + allowed.join(', ') + '.');
    var member = teamByEmail_(email, true);
    if (!member) throw new Error('That person is not an active member of the Team tab.');
    if (adminOf_(email)) throw new Error(member.name + ' is an Admin and has full access. Remove Admin first.');
    var r = accessRowFor_(email, member.name), col = r.h.cols[def.label];
    if (!col) throw new Error('The Access tab has no "' + def.label + '" column yet. Reload the page and try again.');
    var old = str_(r.sh.getRange(r.row, col).getValue());
    if (old !== level) {
      r.sh.getRange(r.row, col).setValue(level);
      log_('Access', email, def.label, old || (DEFAULT_LEVEL + ' (default)'), level);
    }
    clearAccessCache_();
    return adminPayload_();
  });
}

/** Adds or removes an Admin. Owner only. The owner cannot be changed here and an agent can never be an Admin. */
function setAdminRole(token, email, on) {
  var who = authAdmin_(token);
  if (who.level !== 'owner') throw new Error('NOACCESS: Only the owner can add or remove Admins.');
  return withLock_(function () {
    email = str_(email).toLowerCase(); on = (on === true || on === 'true');
    var member = teamByEmail_(email, true);
    if (!member) throw new Error('That person is not an active member of the Team tab.');
    if (on && member.role === 'Agent') throw new Error('An agent can never be an Admin.');
    if (adminOf_(email) === 'owner') throw new Error('The owner cannot be changed here.');
    seedOwner_();
    var r = accessRowFor_(email, member.name), col = r.h.cols['Admin'];
    var old = str_(r.sh.getRange(r.row, col).getValue()), want = on ? 'Yes' : '';
    if (old === 'Owner') throw new Error('The owner cannot be changed here.');
    if (old !== want) {
      r.sh.getRange(r.row, col).setValue(want);
      log_('Access', email, 'Admin', old || 'No', on ? 'Yes' : 'No');
    }
    clearAccessCache_();
    return adminPayload_();
  });
}

/* ---------- Owner-only tools (setup, signOutEveryone, resetPasswordForSelected, loadMasterSchedule) ----------
 * These are public functions, so anyone who can reach the web app could call them with google.script.run. Each now starts with guardOwner_.
 *  - Called with a session token (the page, or any external call that sends one): the token must be valid AND belong to the owner.
 *  - Called with no token (Apps Script editor, sheet Tracker menu, or an external call that leaves it out): Google's own identity of the
 *    person running it must be the tracker owner or the owner of the spreadsheet. An anonymous or other caller has no such identity.
 *  - Every refusal is written to the Change log (tab "Access", field "Refused"). The token and passwords are never logged. */
function activeEmail_() { try { return str_(Session.getActiveUser().getEmail()).toLowerCase(); } catch (e) { return ''; } }
function sheetOwnerEmail_() { try { var o = ss_().getOwner(); return o ? str_(o.getEmail()).toLowerCase() : ''; } catch (e) { return ''; } }
function isTrackerOwner_(email) { try { return adminOf_(email) === 'owner'; } catch (e) { return false; } }
/** Logs one refused owner-only call (at most one line a minute for the same function and caller, so a flood cannot fill the log). */
function refuseOwner_(fn, via, who, why) {
  var cache = null, k = 'ownref_' + fn + '_' + digest_(who || 'anonymous');
  try { cache = CacheService.getScriptCache(); if (cache.get(k)) return; cache.put(k, '1', 60); } catch (e) { /* log anyway */ }
  log_('Access', who || '(not signed in)', 'Refused', fn + ' via ' + via, why);
}
/** Throws unless the caller may run an owner-only function. Returns the caller's email. */
function guardOwner_(fn, token) {
  token = str_(token);
  var email;
  if (token) {
    try { email = auth_(token).email; } catch (e) { refuseOwner_(fn, 'page', '', 'no valid sign-in'); throw e; }
    if (isTrackerOwner_(email)) return email;
    refuseOwner_(fn, 'page', email, 'not the owner');
  } else {
    email = activeEmail_();
    if (email && (isTrackerOwner_(email) || email === sheetOwnerEmail_())) return email;
    refuseOwner_(fn, 'editor, menu or no token', email, email ? 'not the owner' : 'caller not identified');
  }
  throw new Error('NOACCESS: ' + fn + ' is for the owner only.');
}

/* ---------- PM tools in the sheet (Tracker menu) ---------- */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Tracker')
    .addItem('Create or reset password for selected person', 'resetPasswordForSelected')
    .addItem('Sign everyone out', 'signOutEveryone')
    .addToUi();
}

function genPassword_() {
  var abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  var hex = (Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  var out = '';
  for (var i = 0; out.length < 14 && i + 1 < hex.length; i += 2) {
    var n = parseInt(hex.substr(i, 2), 16);
    if (n < 224) out += abc.charAt(n % abc.length); // 224 = 4 x 56, avoids bias
  }
  return out;
}

function resetPasswordForSelected(token) {
  guardOwner_('resetPasswordForSelected', token);
  var ui = SpreadsheetApp.getUi();
  var sh = SpreadsheetApp.getActiveSheet();
  if (sh.getName() !== CONFIG.TEAM) { ui.alert('Open the Team tab and click any cell in the person\'s row first.'); return; }
  var h = header_(sh, 'Name');
  var row = sh.getActiveRange().getRow();
  if (row <= h.row) { ui.alert('Click a cell in the person\'s row first.'); return; }
  var name = str_(sh.getRange(row, h.cols['Name']).getValue());
  var email = str_(sh.getRange(row, h.cols['Email']).getValue()).toLowerCase();
  if (!name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { ui.alert('This row needs a name and a valid email address first.'); return; }
  var ans = ui.alert('New password for ' + name, 'Create a new password for ' + email + '? Any old password and sign-ins for this person stop working.', ui.ButtonSet.YES_NO);
  if (ans !== ui.Button.YES) return;
  var old = JSON.parse(props_().getProperty('pw_' + email) || 'null');
  var pw = genPassword_(), salt = Utilities.getUuid();
  props_().setProperty('pw_' + email, JSON.stringify({ salt: salt, hash: hashPw_(salt, pw), v: old ? old.v + 1 : 1 }));
  sh.getRange(row, h.cols['Password set']).setValue(stamp_());
  log_(CONFIG.TEAM, email, 'Password', '', 'created or reset');
  ui.alert('Password for ' + name, 'Email: ' + email + '\nPassword: ' + pw + '\n\nSend it to them privately, separately from the app link. It is not stored and cannot be shown again.', ui.ButtonSet.OK);
}

function signOutEveryone(token) {
  guardOwner_('signOutEveryone', token);
  var p = props_(), n = 0;
  Object.keys(p.getProperties()).forEach(function (k) { if (k.indexOf('sess_') === 0) { p.deleteProperty(k); n++; } });
  try { SpreadsheetApp.getUi().alert(n + ' sign-ins ended. Everyone must sign in again.'); } catch (e) { /* run from editor */ }
  return n;
}

/* ---------- Setup (run once from the editor; safe to re-run) ---------- */

function setup(token) {
  guardOwner_('setup', token);
  return setupCore_();
}
/** The work of setup(), with no caller check. ensureSetup_ also uses it, so the page can still repair a missing tab or column for any signed-in person. */
function setupCore_() {
  var ss = ss_();
  ensureTab_(ss, CONFIG.RAID, HEADERS.RAID);
  ensureTab_(ss, CONFIG.DOCS, HEADERS.DOCS);
  ensureTab_(ss, CONFIG.TEAM, HEADERS.TEAM);
  ensureTab_(ss, CONFIG.COMMS, HEADERS.COMMS);
  ensureTab_(ss, CONFIG.CHANGES, HEADERS.CHANGES);
  ensureTab_(ss, CONFIG.SCHED, HEADERS.SCHED);
  ensureTab_(ss, CONFIG.RACI_P, HEADERS.RACI_P);
  ensureTab_(ss, CONFIG.RACI_A, HEADERS.RACI_A);
  ensureTab_(ss, CONFIG.RACI_X, HEADERS.RACI_X);
  ensureTab_(ss, CONFIG.STATUS, HEADERS.STATUS);
  ensureTab_(ss, CONFIG.BASELINE, HEADERS.BASELINE);
  ensureTab_(ss, CONFIG.AGENT_PROPOSALS, HEADERS.AGENT_PROPOSALS);
  ensureTab_(ss, CONFIG.AGENT_SETS, HEADERS.AGENT_SETS);
  ensureTab_(ss, CONFIG.TESTING, HEADERS.TESTING);
  ensureTab_(ss, CONFIG.SCENARIOS, HEADERS.SCENARIOS);

  var bl = ss.getSheetByName(CONFIG.BACKLOG);
  if (!bl) throw new Error('Tab "' + CONFIG.BACKLOG + '" not found.');
  var h = header_(bl, 'ID');
  BACKLOG_EXTRA.forEach(function (name) {
    if (!h.cols[name]) {
      var c = bl.getLastColumn() + 1;
      if (c > bl.getMaxColumns()) bl.insertColumnAfter(bl.getMaxColumns());
      bl.getRange(h.row, c).setValue(name).setFontWeight('bold');
    }
  });
  h = header_(bl, 'ID');

  // Default Stage for stories from the existing Status column.
  var last = bl.getLastRow();
  if (last > h.row) {
    var n = last - h.row;
    var types = bl.getRange(h.row + 1, h.cols['Type'], n, 1).getValues();
    var status = h.cols['Status'] ? bl.getRange(h.row + 1, h.cols['Status'], n, 1).getValues() : null;
    var stageRange = bl.getRange(h.row + 1, h.cols['Stage'], n, 1);
    var stage = stageRange.getValues();
    for (var i = 0; i < n; i++) {
      if (str_(types[i][0]) === 'Story' && !str_(stage[i][0])) {
        stage[i][0] = (status && STATUS_TO_STAGE[str_(status[i][0])]) || 'Preparation';
      }
    }
    stageRange.setValues(stage);
  }
  var rows = bl.getMaxRows() - h.row;
  if (rows > 0) {
    bl.getRange(h.row + 1, h.cols['Stage'], rows, 1).setDataValidation(
      SpreadsheetApp.newDataValidation().requireValueInList(STAGES, true).setAllowInvalid(false).build());
  }

  // Dropdowns on the RAID tab.
  var raid = ss.getSheetByName(CONFIG.RAID);
  var rh = header_(raid, 'RAID ID');
  var rRows = raid.getMaxRows() - 1;
  [['Type', RAID_TYPES], ['Status', RAID_STATUS], ['Impact', IMPACTS]].forEach(function (p) {
    raid.getRange(2, rh.cols[p[0]], rRows, 1).setDataValidation(
      SpreadsheetApp.newDataValidation().requireValueInList(p[1], true).setAllowInvalid(false).build());
  });

  // Seed the team list once.
  var team = ss.getSheetByName(CONFIG.TEAM);
  if (team.getLastRow() < 2) {
    var myEmail = '';
    try { myEmail = Session.getActiveUser().getEmail(); } catch (e) { myEmail = ''; }
    // The PM row must have Role "PM" and an email: the first active PM becomes the owner (the only person who can add Admins).
    var seed = /*TEAM_SEED_BEGIN*/[
      ['{{PM_NAME}}', 'PM', '{{PM_ORGANISATION}}', myEmail || '{{PM_EMAIL}}', 'Yes', 'Yes', '']
    ]/*TEAM_SEED_END*/;
    team.getRange(2, 1, seed.length, 7).setValues(seed);
  }
  var acc = ensureTab_(ss, CONFIG.ACCESS, HEADERS.ACCESS);
  accessValidation_(acc);
  seedOwner_();
  return 'Setup complete. Add email addresses in the Team tab.';
}

function ensureTab_(ss, name, headers) {
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sh.setFrozenRows(1);
    return sh;
  }
  var existing = sh.getRange(1, 1, 1, Math.max(1, sh.getLastColumn())).getValues()[0].map(str_);
  headers.forEach(function (hd) {
    if (existing.indexOf(hd) < 0) {
      var c = sh.getLastColumn() + 1;
      sh.getRange(1, c).setValue(hd).setFontWeight('bold');
      existing.push(hd);
    }
  });
  return sh;
}

function ensureSetup_() {
  var ss = ss_();
  var missing = [CONFIG.RAID, CONFIG.DOCS, CONFIG.TEAM, CONFIG.COMMS, CONFIG.CHANGES, CONFIG.SCHED, CONFIG.RACI_P, CONFIG.RACI_A, CONFIG.RACI_X, CONFIG.ACCESS, CONFIG.STATUS, CONFIG.BASELINE, CONFIG.AGENT_PROPOSALS, CONFIG.AGENT_SETS, CONFIG.TESTING, CONFIG.SCENARIOS].some(function (n) { return !ss.getSheetByName(n); });
  if (!missing) {
    var h = header_(ss.getSheetByName(CONFIG.BACKLOG), 'ID');
    missing = BACKLOG_EXTRA.some(function (n) { return !h.cols[n]; });
  }
  if (!missing) {
    var rh = header_(ss.getSheetByName(CONFIG.RAID), 'RAID ID');
    missing = HEADERS.RAID.some(function (n) { return !rh.cols[n]; });
  }
  if (!missing) {
    var ah = header_(ss.getSheetByName(CONFIG.ACCESS), 'Email');
    missing = HEADERS.ACCESS.some(function (n) { return !ah.cols[n]; });
  }
  if (!missing) {
    var th = header_(ss.getSheetByName(CONFIG.TESTING), 'Issue ID');
    missing = HEADERS.TESTING.some(function (n) { return !th.cols[n]; });
  }
  if (!missing) {
    var sch = header_(ss.getSheetByName(CONFIG.SCENARIOS), 'Scenario ID');
    missing = HEADERS.SCENARIOS.some(function (n) { return !sch.cols[n]; });
  }
  if (!missing) {
    var ch = header_(ss.getSheetByName(CONFIG.CHANGES), 'Timestamp');
    missing = HEADERS.CHANGES.some(function (n) { return !ch.cols[n]; });
  }
  if (missing) setupCore_();
}

/* ---------- Read ---------- */

/* Records as the page sees them. getData_ (the full load) and the single-row saves share these, so both give the same shape. */
function backlogRec_(r) {
  return {
    id: str_(r['ID']), type: str_(r['Type']), parent: str_(r['Parent epic']), stream: str_(r['Stream']), module: str_(r['Module']),
    title: str_(r['Title']), desc: str_(r['Description']), category: str_(r['Category']), decision: str_(r['Phase 1 decision']) || 'Undecided',
    rank: str_(r['Priority rank']), size: str_(r['Size']), owner: str_(r['Owner']), status: str_(r['Status']),
    build: str_(r['Build status']), openQ: str_(r['Open question']), stage: str_(r['Stage']), updates: parseUpdates_(r['Updates']), lastUpdate: str_(r['Last update']),
    pStart: str_(r['Planned start']), pFinish: str_(r['Planned finish']),
    source: str_(r['Source']), links: parseLinks_(r['Item links'])
  };
}

function raidRec_(r) {
  return {
    id: str_(r['RAID ID']), type: str_(r['Type']), title: str_(r['Title']), desc: str_(r['Details']), link: (raidLinks_(r)[0] || { id: '' }).id, links: raidLinks_(r),
    owner: str_(r['Owner']), raisedBy: str_(r['Raised by']), raisedOn: str_(r['Raised on']), due: str_(r['Due or decide by']),
    impact: str_(r['Impact']), status: str_(r['Status']) || 'Open', resolution: str_(r['Resolution or decision']),
    updates: parseUpdates_(r['Updates']), lastUpdate: str_(r['Last update'])
  };
}

function docRec_(r) {
  return {
    id: str_(r['Doc ID']), title: str_(r['Title']), url: str_(r['URL']), source: str_(r['Stored in']) || srcOf_(r['URL']),
    category: str_(r['Category']), link: str_(r['Linked item ID']), owner: str_(r['Owner']), addedBy: str_(r['Added by']), added: str_(r['Added on'])
  };
}


function getData(token) {
  auth_(token);
  return getData_();
}

function getData_() {
  ensureSetup_();
  try { schedRollForward_(); } catch (e) { /* a page load never fails because of the roll-forward */ }
  var ss = ss_();
  var me = me_();
  var now = new Date();
  var next = new Date(now.getTime());
  do { next.setDate(next.getDate() + 1); } while (next.getDay() === 0 || next.getDay() === 6);
  var monday = new Date(now.getTime());
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));

  var backlog = readRows_(ss.getSheetByName(CONFIG.BACKLOG), 'ID').filter(function (r) { return str_(r['ID']); }).map(function (r) { return backlogRec_(r); });
  var raid = readRows_(ss.getSheetByName(CONFIG.RAID), 'RAID ID').filter(function (r) { return str_(r['RAID ID']); }).map(function (r) { return raidRec_(r); });
  var docs = readRows_(ss.getSheetByName(CONFIG.DOCS), 'Doc ID').filter(function (r) { return str_(r['Doc ID']); }).map(function (r) { return docRec_(r); });
  var team = readRows_(ss.getSheetByName(CONFIG.TEAM), 'Name').filter(function (r) { return str_(r['Name']) && str_(r['Active']) !== 'No'; }).map(function (r) {
    return { name: str_(r['Name']), role: str_(r['Role']), org: str_(r['Organisation']), email: str_(r['Email']), daily: str_(r['Daily update']) !== 'No' };
  });
  var access = { admin: adminOf_(me.email), pages: levelsFor_(me.email) };
  var comms = access.pages.comms === 'None' ? [] : readRows_(ss.getSheetByName(CONFIG.COMMS), 'Timestamp').filter(function (r) { return str_(r['Subject']); }).slice(-15).reverse().map(function (r) {
    return { when: str_(r['Timestamp']), by: str_(r['Sent by']), template: str_(r['Template']), to: str_(r['To']), subject: str_(r['Subject']), kind: str_(r['Sent or draft']) };
  });
  var tests = access.pages.testing === 'None' ? [] : readRows_(ss.getSheetByName(CONFIG.TESTING), 'Issue ID').filter(function (r) { return str_(r['Issue ID']); }).map(function (r) { return testRec_(r); });
  var scenarios = access.pages.testing === 'None' ? [] : readRows_(ss.getSheetByName(CONFIG.SCENARIOS), 'Scenario ID').filter(function (r) { return str_(r['Scenario ID']); }).map(function (r) { return scenRec_(r); });
  var schedule = readRows_(ss.getSheetByName(CONFIG.SCHED), 'Task ID').filter(function (r) { return str_(r['Task ID']); }).map(function (r) {
    return {
      id: str_(r['Task ID']), wbs: str_(r['WBS']), level: Number(r['Level']) || 1, name: str_(r['Task name']), preds: str_(r['Predecessors']),
      res: str_(r['Resources']), work: r['Work (h)'] === '' ? '' : Number(r['Work (h)']), dur: str_(r['Duration (d)']), start: str_(r['Start']),
      finish: str_(r['Finish']), pct: Number(r['% complete']) || 0, aStart: str_(r['Actual start']), aFinish: str_(r['Actual finish']),
      scope: str_(r['Scope']), notes: str_(r['Notes']), lastChange: str_(r['Last change']), cal: str_(r['Works through non-working days']) === 'Yes' ? 'Yes' : ''
    };
  });
  var prefs = {};
  try { prefs = JSON.parse(props_().getProperty('prefs_' + me.email) || '{}'); } catch (e) { prefs = {}; }
  var appUrl = '';
  try { appUrl = ScriptApp.getService().getUrl() || ''; } catch (e) { appUrl = ''; }

  return {
    me: me, access: access, serverVersion: APP_VERSION, tz: tz_(),
    today: fmt_(now, 'yyyy-MM-dd'), todayLabel: fmt_(now, 'EEE d MMM'), todayStampPrefix: fmt_(now, 'd MMM yyyy'),
    nextDay: fmt_(next, 'yyyy-MM-dd'), nextDayLabel: fmt_(next, 'EEE d MMM'), weekLabel: fmt_(monday, 'd MMM'),
    keyDates: CONFIG.KEY_DATES.map(function (k) { return { date: k[0], label: k[1] }; }),
    backlog: backlog, raid: raid, docs: docs, team: team, comms: comms, tests: tests, scenarios: scenarios, prefs: prefs,
    raci: getRaci_(me), status: getStatus_(), baseline: getBaseline_(), schedule: schedule, scheduleVersion: Number(props_().getProperty('schedVersion') || 0), calendar: calendar_(), nonWorking: nonWorking_(),
    agent: agentPayload_(me),
    sheetUrl: ss.getUrl(), appUrl: appUrl
  };
}

/* ---------- Write ---------- */

function backlogIndex_() {
  var map = {};
  readRows_(ss_().getSheetByName(CONFIG.BACKLOG), 'ID').forEach(function (r) { var id = str_(r['ID']); if (id) map[id] = r; });
  return map;
}

function addRaid(token, input) {
  authPage_(token, 'raid', 'Edit');
  return withLock_(function () {
    input = input || {};
    var type = oneOf_(input.type, RAID_TYPES, 'Type');
    var title = required_(input.title, 'Title', 200);
    var ids = backlogIds_();
    var links = input.links ? cleanLinks_(input.links, ids) : cleanLinks_([{ rel: input.rel || 'Relates to', id: str_(input.link) }], ids);
    var link = links[0].id;
    var needsImpact = type === 'Risk' || type === 'Issue';
    var sh = ss_().getSheetByName(CONFIG.RAID);
    var h = header_(sh, 'RAID ID');
    var prefix = type.charAt(0) + '-', max = 0;
    idCol_(sh, 'RAID ID').forEach(function (rid) {
      if (rid.indexOf(prefix) === 0) { var n = parseInt(rid.slice(2), 10); if (n > max) max = n; }
    });
    var id = prefix + pad_(max + 1, 3);
    var me = me_();
    var row = appendRec_(sh, h, {
      'RAID ID': id, 'Type': type, 'Title': title, 'Details': clean_(input.desc, 2000), 'Linked item ID': link, 'Links': formatLinks_(links),
      'Owner': clean_(input.owner, 60), 'Raised by': me.name, 'Raised on': today_(), 'Due or decide by': date_(input.due),
      'Impact': needsImpact ? oneOf_(input.impact, IMPACTS, 'Impact') : '', 'Status': 'Open'
    });
    log_(CONFIG.RAID, id, '(new row)', '', type + ': ' + title + ' -> ' + link);
    return { id: id, kind: 'raid', recs: [recAt_('raid', sh, h, row)] };
  });
}

function addBacklogItem(token, input) {
  authPage_(token, 'backlog', 'Edit');
  return withLock_(function () {
    input = input || {};
    var title = required_(input.title, 'Title', 200);
    var stream = oneOf_(input.stream, STREAMS, 'Stream');
    var parent = str_(input.parent);
    var idx = backlogIndex_();
    var isEpic = parent === 'NEW';
    if (!isEpic && (!idx[parent] || str_(idx[parent]['Type']) !== 'Epic')) throw new Error('Parent epic "' + parent + '" was not found.');
    var id, max = 0;
    Object.keys(idx).forEach(function (k) {
      if (isEpic) { var m = k.match(/^E(\d+)$/); if (m && +m[1] > max) max = +m[1]; }
      else if (k.indexOf(parent + '-S') === 0) { var n = parseInt(k.split('-S')[1], 10); if (n > max) max = n; }
    });
    id = isEpic ? 'E' + pad_(max + 1, 2) : parent + '-S' + (max + 1);
    var me = me_();
    var sh = ss_().getSheetByName(CONFIG.BACKLOG);
    var h = header_(sh, 'ID');
    var row = appendRec_(sh, h, {
      'ID': id, 'Type': isEpic ? 'Epic' : 'Story', 'Parent epic': isEpic ? '' : parent, 'Stream': stream,
      'Module': isEpic ? '' : str_(idx[parent]['Module']), 'Title': title, 'Description': clean_(input.desc, 1000),
      'Category': isEpic ? 'To confirm' : '', 'Phase 1 decision': 'Undecided', 'Owner': clean_(input.owner, 60) || 'TBC',
      'Status': 'Proposed', 'Build status': isEpic ? '' : 'Not started',
      'Source': 'Added in tracker app by ' + me.name + ' on ' + today_(), 'Stage': isEpic ? '' : 'Preparation'
    }, 'Type');
    log_(CONFIG.BACKLOG, id, '(new row)', '', title);
    return { id: id, kind: 'backlog', recs: [recAt_('backlog', sh, h, row)] };
  });
}

/** Appends one update line to the record's Updates cell. kind: 'backlog' or 'raid'. */
function addUpdate(token, kind, id, text) {
  authPage_(token, kind === 'raid' ? 'raid' : 'backlog', 'Edit');
  return withLock_(function () {
    var t = required_(text, 'Update', 2000).replace(/\s*\n\s*/g, ' / ');
    var tab = kind === 'raid' ? CONFIG.RAID : CONFIG.BACKLOG, rk = kind === 'raid' ? 'raid' : 'backlog';
    var first = kind === 'raid' ? 'RAID ID' : 'ID';
    var sh = ss_().getSheetByName(tab);
    var f = findRow_(sh, first, str_(id));
    var old = str_(rowObj_(sh, f.h, f.row)['Updates']);
    var me = me_();
    var at = stamp_();
    var line = '[' + at + ', ' + me.name + '] ' + t;
    var next = old ? old + '\n' + line : line;
    if (next.length > CONFIG.UPDATE_CELL_MAX) throw new Error('The Updates cell for ' + id + ' is full. Ask the PM to archive older updates.');
    var cu = f.h.cols['Updates'], cl = f.h.cols['Last update'], by = at + ', ' + me.name;
    if (cl === cu + 1) sh.getRange(f.row, cu, 1, 2).setValues([[next, by]]);
    else { sh.getRange(f.row, cu).setValue(next); sh.getRange(f.row, cl).setValue(by); }
    log_(tab, id, 'Updates', '', line);
    return { warn: next.length > CONFIG.UPDATE_CELL_WARN, kind: rk, recs: [recAt_(rk, sh, f.h, f.row)] };
  });
}

/* ---------- RAID links: several backlog items per RAID item, each with a Jira-style relationship ---------- */
var LINK_RELS = ['Relates to', 'Blocks', 'Is blocked by', 'Duplicates', 'Is duplicated by', 'Clones', 'Is cloned by', 'Causes', 'Is caused by'];

/** "Blocks E01-S1; Relates to E27" -> [{rel, id}]. Older rows with only "Linked item ID" count as one "Relates to" link. */
function parseLinks_(cell, legacyId) {
  var out = [];
  str_(cell).split(/\s*;\s*/).forEach(function (p) {
    p = p.trim(); if (!p) return;
    var m = p.match(/^(.+?)\s+(\S+)$/);
    if (m && LINK_RELS.indexOf(m[1]) >= 0) out.push({ rel: m[1], id: m[2] });
    else if (/^\S+$/.test(p)) out.push({ rel: 'Relates to', id: p });
  });
  if (!out.length && str_(legacyId)) out.push({ rel: 'Relates to', id: str_(legacyId) });
  return out;
}
function raidLinks_(r) { return parseLinks_(r['Links'], r['Linked item ID']); }
function formatLinks_(links) { return links.map(function (l) { return l.rel + ' ' + l.id; }).join('; '); }

/** Checks a list of {rel, id}: at least one, every id must exist, no repeats. */
function cleanLinks_(links, idx) {
  if (!Array.isArray(links) || !links.length) throw new Error('Every RAID item must link to at least one backlog item.');
  if (links.length > 20) throw new Error('A RAID item can have at most 20 links.');
  var seen = {}, out = [];
  links.forEach(function (l) {
    var id = str_(l && l.id), rel = oneOf_(l && l.rel, LINK_RELS, 'Relationship');
    if (!id || !idx[id]) throw new Error('"' + id + '" is not in Epics and Stories. Every RAID link must point to a backlog item.');
    var key = rel + ' ' + id;
    if (seen[key]) throw new Error('Duplicate link: ' + key + '.');
    seen[key] = 1; out.push({ rel: rel, id: id });
  });
  return out;
}

/** Replaces the whole list of links on one RAID item. links: [{ rel, id }]. The first link is also kept in "Linked item ID". */
function setRaidLinks(token, id, links) {
  authPage_(token, 'raid', 'Edit');
  return withLock_(function () {
    var sh = ss_().getSheetByName(CONFIG.RAID), f = findRow_(sh, 'RAID ID', str_(id));
    if (!f.h.cols['Links']) throw new Error('The RAID tab has no Links column yet. Reload the page and try again.');
    var clean = cleanLinks_(links, backlogIds_());
    var o = rowObj_(sh, f.h, f.row), oldCell = str_(o['Links']);
    var oldShown = oldCell || ('Relates to ' + str_(o['Linked item ID']));
    var v = formatLinks_(clean);
    if (oldShown !== v) {
      sh.getRange(f.row, f.h.cols['Links']).setValue(v);
      sh.getRange(f.row, f.h.cols['Linked item ID']).setValue(clean[0].id);
      log_(CONFIG.RAID, str_(id), 'Links', oldShown, v);
    }
    return { kind: 'raid', recs: [recAt_('raid', sh, f.h, f.row)] };
  });
}

/** Checks a list of {rel, id} on a backlog item: may be empty, every id must exist, no repeats, no link to itself. */
function cleanItemLinks_(links, idx, selfId) {
  links = links || [];
  if (!Array.isArray(links)) throw new Error('Links must be a list.');
  if (links.length > 20) throw new Error('An item can have at most 20 links.');
  var seen = {}, out = [];
  links.forEach(function (l) {
    var id = str_(l && l.id), rel = oneOf_(l && l.rel, LINK_RELS, 'Relationship');
    if (!id || !idx[id]) throw new Error('"' + id + '" is not in Epics and Stories.');
    if (id === selfId) throw new Error('An item cannot link to itself.');
    var key = rel + ' ' + id;
    if (seen[key]) throw new Error('Duplicate link: ' + key + '.');
    seen[key] = 1; out.push({ rel: rel, id: id });
  });
  return out;
}

/** Replaces the whole list of links from one backlog item to others. links: [{ rel, id }]. The other item shows the reverse wording. */
function setItemLinks(token, id, links) {
  authPage_(token, 'backlog', 'Edit');
  return withLock_(function () {
    id = str_(id);
    var sh = ss_().getSheetByName(CONFIG.BACKLOG), f = findRow_(sh, 'ID', id);
    if (!f.h.cols['Item links']) throw new Error('The backlog has no Item links column yet. Reload the page and try again.');
    var clean = cleanItemLinks_(links, backlogIds_(), id);
    var old = str_(rowObj_(sh, f.h, f.row)['Item links']), v = formatLinks_(clean), changed = 0;
    if (old !== v) {
      sh.getRange(f.row, f.h.cols['Item links']).setValue(v);
      log_(CONFIG.BACKLOG, id, 'Item links', old, v);
      changed = 1;
    }
    return { changed: changed, kind: 'backlog', recs: [recAt_('backlog', sh, f.h, f.row)] };
  });
}

/** Changes one allowed field on a record. */
var RAID_FIELD_KEY_ = { 'Type': 'type', 'Status': 'status', 'Owner': 'owner', 'Impact': 'impact', 'Due or decide by': 'due', 'Resolution or decision': 'resolution', 'Title': 'title', 'Details': 'desc' };
var BL_FIELD_KEY_ = { 'Stage': 'stage', 'Phase 1 decision': 'decision', 'Owner': 'owner' };

/** Changes one allowed field on a record. "expected" (optional) is what the page last saw in that field; if the sheet now differs, nothing is saved. */
function setField(token, kind, id, field, value, expected) {
  var who = authPage_(token, kind === 'raid' ? 'raid' : 'backlog', 'Edit');
  if (who.role === 'Agent') agentFieldGuard_(kind, field, expected);   // the agent: listed fields only, and always with expected
  return withLock_(function () {
    var isRaid = kind === 'raid';
    var rules = isRaid
      ? { 'Type': RAID_TYPES, 'Status': RAID_STATUS, 'Owner': 'text', 'Impact': IMPACTS, 'Due or decide by': 'date', 'Resolution or decision': 'text', 'Title': 'title', 'Details': 'details' }
      : { 'Stage': STAGES, 'Phase 1 decision': DECISIONS, 'Owner': 'text' };
    if (!rules[field]) throw new Error('The field "' + field + '" cannot be changed from the app.');
    var rule = rules[field], v;
    if (rule === 'text') v = clean_(value, 1000);
    else if (rule === 'date') v = date_(value);
    else if (rule === 'title') v = required_(value, 'Title', 200);
    else if (rule === 'details') v = clean_(value, 2000);
    else if (rule === 'link') { v = str_(value); if (!backlogIds_()[v]) throw new Error('"' + v + '" is not in Epics and Stories. Every RAID item must link to a backlog item.'); }
    else v = oneOf_(value, rule, field);
    var tab = isRaid ? CONFIG.RAID : CONFIG.BACKLOG, rk = isRaid ? 'raid' : 'backlog';
    var sh = ss_().getSheetByName(tab);
    var f = findRow_(sh, isRaid ? 'RAID ID' : 'ID', str_(id));
    var o = rowObj_(sh, f.h, f.row);
    if (field === 'Stage' && str_(o['Type']) !== 'Story') throw new Error('Stage is set on stories only.');
    if (expected !== undefined && expected !== null) {
      var cur = (isRaid ? raidRec_(o) : backlogRec_(o))[(isRaid ? RAID_FIELD_KEY_ : BL_FIELD_KEY_)[field]];
      if (str_(cur) !== str_(expected)) throw new Error('CHANGED: ' + id + ' ' + field + ' was changed by someone else just now (it is now "' + str_(cur) + '"). Your change was not saved.');
    }
    var old = o[field];
    sh.getRange(f.row, f.h.cols[field]).setValue(v);
    log_(tab, id, field, old, v);
    var parent = null;
    if (!isRaid && field === 'Phase 1 decision' && v === 'Include') parent = includeParentEpic_(sh, f, id, o);
    var recs = [recAt_(rk, sh, f.h, f.row)];
    if (parent) recs.push(recAt_('backlog', sh, parent.h, parent.row));
    return { kind: rk, recs: recs };
  });
}

/* ---------- Backlog items: create, edit, split ---------- */
var CATEGORIES = ['Must Have (core)', 'Must Have (technical)', 'Should Have (enhancement)', 'Could Have (later)', 'To confirm'];
var SIZES = ['S', 'M', 'L', 'XL'];
var ITEM_STATUS = ['Proposed', 'Defined', 'Ready for sprint', 'In build', 'In test', 'Done'];
var BUILD_STATUS = ['Not started', 'Partly built', 'Built on test', 'Built on production', 'Decision needed', 'To verify'];
var ITEM_FIELDS = { title: 'Title', desc: 'Description', stream: 'Stream', module: 'Module', category: 'Category', decision: 'Phase 1 decision', rank: 'Priority rank', size: 'Size', owner: 'Owner', status: 'Status', build: 'Build status', stage: 'Stage', source: 'Source', openQ: 'Open question' };

/** Checks and cleans one backlog field. */
function itemValue_(key, value, selfId, idx, isEpic) {
  var s = str_(value);
  switch (key) {
    case 'title': return required_(value, 'Title', 200);
    case 'desc': return clean_(value, 1000);
    case 'stream': return oneOf_(s, STREAMS, 'Stream');
    case 'module': return clean_(value, 80);
    case 'category': return s ? oneOf_(s, CATEGORIES, 'Category') : '';
    case 'decision': return oneOf_(s, DECISIONS, 'Phase 1 decision');
    case 'rank':
      if (!s) return '';
      if (!/^\d{1,3}$/.test(s)) throw new Error('Priority rank must be a whole number.');
      return Number(s);
    case 'size': return s ? oneOf_(s, SIZES, 'Size') : '';
    case 'owner': return clean_(value, 60) || 'TBC';
    case 'status': return oneOf_(s, ITEM_STATUS, 'Status');
    case 'build': return s ? oneOf_(s, BUILD_STATUS, 'Build status') : '';
    case 'stage': return isEpic ? '' : (s ? oneOf_(s, STAGES, 'Stage') : '');
    case 'source': return clean_(value, 300);
    case 'openQ': return clean_(value, 1000);
  }
  throw new Error('Unknown field ' + key + '.');
}

function nextItemId_(idx, parent, isEpic) {
  var max = 0;
  Object.keys(idx).forEach(function (k) {
    if (isEpic) { var m = k.match(/^E(\d+)$/); if (m && +m[1] > max) max = +m[1]; }
    else if (k.indexOf(parent + '-S') === 0) { var n = parseInt(k.split('-S')[1], 10); if (n > max) max = n; }
  });
  return isEpic ? 'E' + pad_(max + 1, 2) : parent + '-S' + (max + 1);
}

/** Adds one Update line to a backlog record (the caller holds the lock). */
function appendUpdate_(sh, id, text) {
  var f = findRow_(sh, 'ID', id), cell = sh.getRange(f.row, f.h.cols['Updates']);
  var old = str_(cell.getValue()), me = me_(), at = stamp_();
  var line = '[' + at + ', ' + me.name + '] ' + text;
  var next = old ? old + '\n' + line : line;
  if (next.length > CONFIG.UPDATE_CELL_MAX) return;
  cell.setValue(next);
  sh.getRange(f.row, f.h.cols['Last update']).setValue(at + ', ' + me.name);
  log_(CONFIG.BACKLOG, id, 'Updates', '', line);
}

/** Creates a story (or an epic when type is Epic). input: { type, parent, fields }. The caller holds the lock. */
function createItem_(input) {
  var idx = backlogIndex_(), isEpic = str_(input.type) === 'Epic', parent = isEpic ? '' : str_(input.parent);
  if (!isEpic && (!idx[parent] || str_(idx[parent]['Type']) !== 'Epic')) throw new Error('Parent epic "' + parent + '" was not found.');
  var fl = input.fields || {};
  if (fl.title === undefined) throw new Error('Title is required.');
  var v = {};
  Object.keys(ITEM_FIELDS).forEach(function (k) { if (fl[k] !== undefined) v[k] = itemValue_(k, fl[k], '', idx, isEpic); });
  var newLinks = cleanItemLinks_(fl.links, idx, '');
  var id = nextItemId_(idx, parent, isEpic), me = me_();
  var sh = ss_().getSheetByName(CONFIG.BACKLOG), h = header_(sh, 'ID');
  var newRow = appendRec_(sh, h, {
    'ID': id, 'Type': isEpic ? 'Epic' : 'Story', 'Parent epic': parent,
    'Stream': v.stream || (isEpic ? 'S1' : str_(idx[parent]['Stream'])),
    'Module': v.module || (isEpic ? '' : str_(idx[parent]['Module'])),
    'Title': v.title, 'Description': v.desc || '',
    'Category': v.category !== undefined ? v.category : (isEpic ? 'To confirm' : ''),
    'Phase 1 decision': v.decision || 'Undecided', 'Priority rank': v.rank === undefined ? '' : v.rank,
    'Item links': formatLinks_(newLinks), 'Size': v.size || '',
    'Owner': v.owner || 'TBC', 'Status': v.status || 'Proposed',
    'Build status': v.build || (isEpic ? '' : 'Not started'),
    'Source': v.source || ('Added in tracker app by ' + me.name + ' on ' + today_()),
    'Open question': v.openQ || '', 'Stage': isEpic ? '' : (v.stage || 'Preparation')
  }, 'Type');
  log_(CONFIG.BACKLOG, id, '(new row)', '', v.title);
  var par = null;
  if (v.decision === 'Include' && !isEpic) par = includeParentEpic_(sh, { h: h, row: newRow }, id, { 'Type': 'Story', 'Parent epic': parent });
  var recs = [recAt_('backlog', sh, h, newRow)];
  if (par) recs.push(recAt_('backlog', sh, par.h, par.row));
  return { id: id, kind: 'backlog', recs: recs };
}

function createBacklogItem(token, input) {
  authPage_(token, 'backlog', 'Edit');
  return withLock_(function () {
    return createItem_(input || {});
  });
}

/** Changes any of the editable fields of a story or epic. fields uses the short keys of ITEM_FIELDS. */
function saveBacklogItem(token, id, fields, expected) {
  authPage_(token, 'backlog', 'Edit');
  return withLock_(function () {
    id = str_(id); fields = fields || {};
    var sh = ss_().getSheetByName(CONFIG.BACKLOG), f = findRow_(sh, 'ID', id);
    var o = rowObj_(sh, f.h, f.row), cur = backlogRec_(o);
    var isEpic = str_(o['Type']) === 'Epic', n = 0, parent = null;
    if (expected) Object.keys(expected).forEach(function (k) {
      if (fields[k] !== undefined && ITEM_FIELDS[k] && str_(cur[k]) !== str_(expected[k])) {
        throw new Error('CHANGED: ' + id + ' ' + ITEM_FIELDS[k] + ' was changed by someone else just now (it is now "' + str_(cur[k]) + '"). Your change was not saved.');
      }
    });
    Object.keys(fields).forEach(function (k) {
      var header = ITEM_FIELDS[k];
      if (!header || !f.h.cols[header]) return;
      if (isEpic && k === 'stage') return;
      var v = itemValue_(k, fields[k], id, null, isEpic);
      var old = o[header];
      if (String(old) === String(v)) return;
      sh.getRange(f.row, f.h.cols[header]).setValue(v); n++;
      log_(CONFIG.BACKLOG, id, header, old, v);
      if (k === 'decision' && v === 'Include' && !isEpic) parent = includeParentEpic_(sh, f, id, o) || parent;
    });
    var recs = [recAt_('backlog', sh, f.h, f.row)];
    if (parent) recs.push(recAt_('backlog', sh, parent.h, parent.row));
    return { changed: n, kind: 'backlog', recs: recs };
  });
}

/** Splits a story: creates a new story in the same epic and notes the split on both. input: { fields }. */
function splitStory(token, id, input) {
  authPage_(token, 'backlog', 'Edit');
  return withLock_(function () {
    id = str_(id); input = input || {};
    var idx = backlogIndex_(), o = idx[id];
    if (!o || str_(o['Type']) !== 'Story') throw new Error('Only a story can be split.');
    var fl = input.fields || {};
    if (!str_(fl.source)) fl.source = 'Split from ' + id;
    var res = createItem_({ type: 'Story', parent: str_(o['Parent epic']), fields: fl });
    var sh = ss_().getSheetByName(CONFIG.BACKLOG);
    appendUpdate_(sh, id, 'Split: part of this story moved to ' + res.id + ' ' + str_(fl.title) + '.');
    appendUpdate_(sh, res.id, 'Split from ' + id + ' ' + str_(o['Title']) + '.');
    var recs = [], again = [res.id, id];
    res.recs.slice(1).forEach(function (r) { again.push(r.id); });
    again.forEach(function (rid) { var ff = findRow_(sh, 'ID', rid); recs.push(recAt_('backlog', sh, ff.h, ff.row)); });
    return { id: res.id, kind: 'backlog', recs: recs };
  });
}

/** Including a story also includes its parent epic. */
function includeParentEpic_(sh, f, id, o) {
  var type = o ? str_(o['Type']) : str_(sh.getRange(f.row, f.h.cols['Type']).getValue());
  if (type !== 'Story') return null;
  var parent = o ? str_(o['Parent epic']) : str_(sh.getRange(f.row, f.h.cols['Parent epic']).getValue());
  if (!parent) return null;
  var p = findRow_(sh, 'ID', parent);
  var pc = sh.getRange(p.row, p.h.cols['Phase 1 decision']);
  var old = val_(pc.getValue());
  if (old === 'Include') return null;
  pc.setValue('Include');
  log_(CONFIG.BACKLOG, parent, 'Phase 1 decision', old, 'Include (automatic: story ' + id + ' included)');
  return p;
}

function addDoc(token, input) {
  authPage_(token, 'docs', 'Edit');
  return withLock_(function () {
    input = input || {};
    var url = str_(input.url);
    if (!/^https:\/\/\S+\.\S+$/.test(url) || url.length > 1000) throw new Error('The link must be a full web address starting with https://');
    var title = required_(input.title, 'Title', 200);
    var category = oneOf_(input.category, DOC_CATEGORIES, 'Category');
    var link = str_(input.link);
    if (link && !backlogIds_()[link]) throw new Error('"' + link + '" is not in Epics and Stories.');
    var sh = ss_().getSheetByName(CONFIG.DOCS);
    var h = header_(sh, 'Doc ID');
    var max = 0;
    idCol_(sh, 'Doc ID').forEach(function (d) { var n = parseInt(d.slice(4), 10); if (n > max) max = n; });
    var id = 'DOC-' + pad_(max + 1, 3);
    var me = me_();
    var row = appendRec_(sh, h, {
      'Doc ID': id, 'Title': title, 'URL': url, 'Stored in': srcOf_(url), 'Category': category,
      'Linked item ID': link, 'Owner': clean_(input.owner, 60), 'Added by': me.name, 'Added on': today_()
    });
    log_(CONFIG.DOCS, id, '(new row)', '', title);
    return { id: id, kind: 'doc', recs: [recAt_('doc', sh, h, row)] };
  });
}

/** Edits one field of a document link (title, URL, category, owner or linked item). */
function updateDoc(token, id, field, value) {
  authPage_(token, 'docs', 'Edit');
  return withLock_(function () {
    var sh = ss_().getSheetByName(CONFIG.DOCS);
    var f = findRow_(sh, 'Doc ID', str_(id));
    var v;
    if (field === 'Title') v = required_(value, 'Title', 200);
    else if (field === 'URL') {
      v = str_(value);
      if (!/^https:\/\/\S+\.\S+$/.test(v) || v.length > 1000) throw new Error('The link must be a full web address starting with https://');
    }
    else if (field === 'Category') v = oneOf_(value, DOC_CATEGORIES, 'Category');
    else if (field === 'Owner') v = clean_(value, 60);
    else if (field === 'Linked item ID') {
      v = str_(value);
      if (v && !backlogIds_()[v]) throw new Error('"' + v + '" is not in Epics and Stories.');
    } else throw new Error('That field cannot be changed.');
    var old = rowObj_(sh, f.h, f.row)[field];
    if (String(old) !== String(v)) {
      sh.getRange(f.row, f.h.cols[field]).setValue(v);
      log_(CONFIG.DOCS, str_(id), field, old, v);
      if (field === 'URL' && f.h.cols['Stored in']) sh.getRange(f.row, f.h.cols['Stored in']).setValue(srcOf_(v));
    }
    return { kind: 'doc', recs: [recAt_('doc', sh, f.h, f.row)] };
  });
}

/** Removes a document link row (the file itself is never touched). The old title and link go in the Change log. */
function deleteDoc(token, id) {
  authPage_(token, 'docs', 'Edit');
  return withLock_(function () {
    var sh = ss_().getSheetByName(CONFIG.DOCS);
    var f = findRow_(sh, 'Doc ID', str_(id));
    var o = rowObj_(sh, f.h, f.row);
    sh.deleteRow(f.row);
    log_(CONFIG.DOCS, str_(id), '(row deleted)', o['Title'] + ' | ' + o['URL'], '');
    return { kind: 'doc', removed: str_(id) };
  });
}

/* ---------- Formatted email body (v1.20.0) ----------
 * The page sends the message as HTML from its editor. Nothing from the page is trusted: this allow-list rebuilds the HTML tag by tag.
 * Only the tags below are kept, with no style, class or script. Links must be https or mailto. Everything else is dropped or escaped. */
var MAIL_OK_ = { p: 1, br: 1, b: 1, strong: 1, i: 1, em: 1, u: 1, ul: 1, ol: 1, li: 1, h2: 1, h3: 1, a: 1, table: 1, thead: 1, tbody: 1, tr: 1, th: 1, td: 1, hr: 1, div: 1, span: 1 };
var MAIL_VOID_ = { br: 1, hr: 1 };
var MAIL_SKIP_ = { script: 1, style: 1, iframe: 1, object: 1, embed: 1, template: 1, noscript: 1, head: 1, title: 1, svg: 1, math: 1, form: 1, textarea: 1, select: 1, button: 1, video: 1, audio: 1 };
var MAIL_MAX_ = 60000;
function mailUrl_(u) { u = String(u || '').replace(/&amp;/g, '&').trim(); return /^(https:\/\/|mailto:)[^\s"'<>]+$/i.test(u) && u.length <= 1000 ? u : ''; }
function mailClean_(html) {
  html = String(html || '');
  if (html.length > MAIL_MAX_) throw new Error('The message is too long.');
  var re = /<!--[\s\S]*?-->|<\/?[a-zA-Z][^<>]*>|[^<]+|</g, out = '', stack = [], skip = '', m;
  while ((m = re.exec(html)) !== null) {
    var tok = m[0];
    if (tok.charAt(0) !== '<' || tok === '<') {
      if (skip) continue;
      out += tok === '<' ? '&lt;' : tok.replace(/&(?!(amp|lt|gt|quot|#39|nbsp);)/g, '&amp;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      continue;
    }
    if (tok.indexOf('<!--') === 0) continue;
    var tm = tok.match(/^<(\/?)([a-zA-Z][a-zA-Z0-9]*)/), close = !!tm[1], name = tm[2].toLowerCase();
    if (skip) { if (close && name === skip) skip = ''; continue; }
    if (MAIL_SKIP_[name]) { if (!close && !/\/>$/.test(tok)) skip = name; continue; }
    if (!MAIL_OK_[name]) continue;
    if (name === 'div') name = 'p';
    if (name === 'span') continue;
    if (close) {
      var at = stack.lastIndexOf(name);
      if (at < 0 || MAIL_VOID_[name]) continue;
      while (stack.length > at) out += '</' + stack.pop() + '>';
      continue;
    }
    if (MAIL_VOID_[name]) { out += '<' + name + '>'; continue; }
    var attrs = '';
    if (name === 'a') {
      var hm = tok.match(/\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i), u = hm ? mailUrl_(hm[1] !== undefined ? hm[1] : hm[2] !== undefined ? hm[2] : hm[3]) : '';
      if (!u) continue;
      attrs = ' href="' + esc_(u) + '"';
    } else if (name === 'td' || name === 'th') {
      ['colspan', 'rowspan'].forEach(function (k) { var x = tok.match(new RegExp('\\s' + k + '\\s*=\\s*"?(\\d{1,2})"?', 'i')); if (x && Number(x[1]) > 1 && Number(x[1]) <= 20) attrs += ' ' + k + '="' + x[1] + '"'; });
    }
    if (stack.length > 40) continue;
    var top = stack[stack.length - 1];
    if ((name === 'li' && top === 'li') || (name === 'p' && top === 'p') || ((name === 'td' || name === 'th') && (top === 'td' || top === 'th')) || (name === 'tr' && (top === 'td' || top === 'th'))) out += '</' + stack.pop() + '>';
    if (name === 'tr' && stack[stack.length - 1] === 'tr') out += '</' + stack.pop() + '>';
    stack.push(name);
    out += '<' + name + attrs + '>';
  }
  while (stack.length) out += '</' + stack.pop() + '>';
  return out;
}
function mailEnt_(s) { return s.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&'); }
/** Plain text copy of cleaned HTML, sent with the HTML as the fallback version and kept in the Comms log. */
function mailText_(safe) {
  var t = String(safe)
    .replace(/<a href="([^"]*)">([\s\S]*?)<\/a>/g, function (x, u, label) { var url = mailEnt_(u), l = label.replace(/<[^>]*>/g, ''); return mailEnt_(l).trim() === url.replace(/^mailto:/, '') || mailEnt_(l).trim() === url ? l : l + ' (' + url + ')'; })
    .replace(/<br>/g, '\n').replace(/<hr>/g, '\n----\n')
    .replace(/<li>/g, '\n- ').replace(/<\/(p|h2|h3|ul|ol|tr|table)>/g, '\n').replace(/<\/(td|th)>/g, ' | ')
    .replace(/<[^>]*>/g, '');
  return mailEnt_(t).replace(/ \|[ \t]*\n/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
/** Adds the inline styling mail apps need (they ignore style sheets) around the cleaned body. */
function mailWrap_(safe) {
  var F = 'font-family:Inter,Arial,Helvetica,sans-serif;', cell = 'border:1px solid #D0D0CB;padding:6px 10px;text-align:left;vertical-align:top;';
  var s = safe
    .replace(/<p>/g, '<p style="margin:0 0 10px 0;">')
    .replace(/<h2>/g, '<h2 style="margin:16px 0 6px 0;font-size:18px;color:#163F73;">')
    .replace(/<h3>/g, '<h3 style="margin:14px 0 6px 0;font-size:15px;color:#163F73;">')
    .replace(/<ul>/g, '<ul style="margin:0 0 10px 20px;padding:0;">').replace(/<ol>/g, '<ol style="margin:0 0 10px 20px;padding:0;">')
    .replace(/<li>/g, '<li style="margin:0 0 4px 0;">')
    .replace(/<table>/g, '<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:0 0 12px 0;font-size:13px;">')
    .replace(/<th( [^>]*)?>/g, function (x, a) { return '<th' + (a || '') + ' style="' + cell + 'background:#F1F1EE;font-weight:700;">'; })
    .replace(/<td( [^>]*)?>/g, function (x, a) { return '<td' + (a || '') + ' style="' + cell + '">'; })
    .replace(/<a href=/g, '<a style="color:#1F5FAD;" href=')
    .replace(/<hr>/g, '<hr style="border:0;border-top:1px solid #D0D0CB;margin:14px 0;">');
  return '<div style="' + F + 'font-size:14px;line-height:1.5;color:#18181B;">' + s + '</div>';
}

/** Sends (or saves as a Gmail draft) from the app owner's Gmail; replies go to the person who sent it. */
function sendEmail(token, input) {
  authPage_(token, 'comms', 'Edit');
  input = input || {};
  var names = Array.isArray(input.toNames) ? input.toNames.map(str_) : [];
  var team = getTeamMap_();
  var missing = [], to = [];
  names.forEach(function (n) { if (!team[n]) missing.push(n); else to.push(team[n]); });
  if (missing.length) throw new Error('No email address in the Team tab for: ' + missing.join(', ') + '.');
  var cc = str_(input.cc).split(',').map(str_).filter(Boolean);
  cc.forEach(function (e) { if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) throw new Error('"' + e + '" is not a valid email address.'); });
  if (!to.length && !cc.length) throw new Error('Choose at least one person.');
  var subject = required_(input.subject, 'Subject', 250).replace(/^'/, '');
  var body = str_(input.body), html = '';
  if (str_(input.bodyHtml)) { var safe = mailClean_(input.bodyHtml); body = mailText_(safe); html = mailWrap_(safe); }
  if (!body) throw new Error('The message is empty.');
  if (body.length > 20000) throw new Error('The message is too long.');
  var me = me_();
  var opts = { name: me.name + ' ({{PROJECT_NAME}} tracker)', replyTo: me.email };
  if (html) opts.htmlBody = html;
  if (cc.length) opts.cc = cc.join(',');
  var toList = to.length ? to.join(',') : cc.join(',');
  if (input.draft) GmailApp.createDraft(toList, subject, body, opts);
  else GmailApp.sendEmail(toList, subject, body, opts);
  withLock_(function () {
    ss_().getSheetByName(CONFIG.COMMS).appendRow([stamp_(), me.name, clean_(input.template, 40), names.join(', '), cc.join(', '), clean_(subject, 250), clean_(body, 20000), input.draft ? 'Draft' : 'Sent']);
  });
  return getData_();
}

function getTeamMap_() {
  var map = {};
  readRows_(ss_().getSheetByName(CONFIG.TEAM), 'Name').forEach(function (r) {
    var e = str_(r['Email']);
    if (str_(r['Name']) && e && str_(r['Active']) !== 'No') map[str_(r['Name'])] = e;
  });
  return map;
}

/** Sets a backlog item's planned dates. Plan tasks scoped to the item can't start before its start or finish before its finish. */
function setBacklogDates(token, id, start, finish) {
  agentBlock_(authPage_(token, 'plan', 'Edit'));
  return withLock_(function () {
    var s = date_(start), f = date_(finish);
    if (s && f && f < s) throw new Error('Planned finish must be on or after planned start.');
    var sh = ss_().getSheetByName(CONFIG.BACKLOG);
    var fr = findRow_(sh, 'ID', str_(id));
    var o = rowObj_(sh, fr.h, fr.row);
    [['Planned start', s], ['Planned finish', f]].forEach(function (p) {
      var old = o[p[0]];
      if (String(old) !== p[1]) { sh.getRange(fr.row, fr.h.cols[p[0]]).setValue(p[1]); log_(CONFIG.BACKLOG, id, p[0], old, p[1]); }
    });
    return { kind: 'backlog', recs: [recAt_('backlog', sh, fr.h, fr.row)] };
  });
}

/** Saves the whole plan. The page calculates dates; this checks every value, logs input changes and writes the Schedule tab. */
function saveSchedule(token, baseVersion, tasks) {
  return saveScheduleCore_(agentBlock_(authPage_(token, 'plan', 'Edit')), baseVersion, tasks);
}

/** Shared by the web app and by one-off loaders run from the editor. */
function saveScheduleCore_(me, baseVersion, tasks) {
  _me = me;
  return withLock_(function () {
    var cur = Number(props_().getProperty('schedVersion') || 0);
    if (Number(baseVersion) !== cur) throw new Error('CONFLICT: Someone else changed the plan just now. The latest plan is loaded; please redo your last change.');
    if (!Array.isArray(tasks) || tasks.length > 1000) throw new Error('The plan is too large to save.');
    var bidx = backlogIds_();
    var ids = {};
    tasks.forEach(function (t) {
      var id = str_(t && t.id);
      if (!/^T\d{3,6}$/.test(id) || ids[id]) throw new Error('Task ID "' + id + '" is missing or used twice.');
      ids[id] = 1;
    });
    var predMap = {};
    var rows = tasks.map(function (t, i) {
      var id = str_(t.id);
      var level = Math.round(Number(t.level));
      if (!(level >= 1 && level <= 8)) throw new Error('Task ' + id + ' has an invalid outline level.');
      if (i === 0 && level !== 1) throw new Error('The first task must be at the top level.');
      var name = required_(t.name, 'Task name', 200);
      var preds = str_(t.preds).split(';').map(str_).filter(Boolean);
      preds.forEach(function (p) {
        var m = p.match(/^(T\d{3,6})(FS|SS|FF|SF)([+-]\d{1,4})?$/);
        if (!m || !ids[m[1]] || m[1] === id) throw new Error('Task ' + id + ' has an invalid predecessor "' + p + '".');
      });
      predMap[id] = preds.map(function (p) { return p.match(/^T\d+/)[0]; });
      var res = str_(t.res).split(';').map(str_).filter(Boolean);
      res.forEach(function (r) {
        var m = r.match(/^([^:;=+@\-][^:;]{0,59}):(\d{1,3})$/);
        if (!m || +m[2] < 1 || +m[2] > 200) throw new Error('Task ' + id + ' has an invalid resource "' + r + '".');
      });
      var work = Number(t.work), dur = Number(t.dur), pct = Number(t.pct);
      if (!(work >= 0 && work <= 100000)) throw new Error('Task ' + id + ': work must be between 0 and 100,000 hours.');
      if (!(dur >= 0 && dur <= 5000) || dur !== Math.round(dur)) throw new Error('Task ' + id + ': invalid duration.');
      if (!(pct >= 0 && pct <= 100)) throw new Error('Task ' + id + ': % complete must be 0 to 100.');
      var scope = str_(t.scope).split(',').map(str_).filter(Boolean);
      scope.forEach(function (b) { if (!bidx[b]) throw new Error('Task ' + id + ': scope item "' + b + '" is not in Epics and Stories.'); });
      var wbs = str_(t.wbs);
      if (!/^\d+(\.\d+){0,7}$/.test(wbs)) throw new Error('Task ' + id + ' has an invalid WBS number.');
      return [id, "'" + wbs, level, name, preds.join('; '), res.join('; '), work, Math.round(dur), date_(t.start), date_(t.finish), Math.round(pct),
        date_(t.aStart), date_(t.aFinish), scope.join(', '), clean_(t.notes, 1000), '', str_(t.cal) === 'Yes' ? 'Yes' : ''];
    });
    // Reject circular links (the page checks too).
    var state = {};
    function walk(id) {
      if (state[id] === 1) throw new Error('The plan has a circular link involving task ' + id + '.');
      if (state[id] === 2) return;
      state[id] = 1; (predMap[id] || []).forEach(walk); state[id] = 2;
    }
    Object.keys(predMap).forEach(walk);

    var sh = ensureTab_(ss_(), CONFIG.SCHED, HEADERS.SCHED);
    var hc = header_(sh, 'Task ID').cols;
    HEADERS.SCHED.forEach(function (name, i) { if (hc[name] !== i + 1) throw new Error('The Schedule tab columns are not in the expected order. Nothing was saved.'); });
    var old = {};
    readRows_(sh, 'Task ID').forEach(function (r) { var k = str_(r['Task ID']); if (k) old[k] = r; });
    var stamp = stamp_() + ', ' + me.name;
    var watch = [[2, 'Level'], [3, 'Task name'], [4, 'Predecessors'], [5, 'Resources'], [6, 'Work (h)'], [10, '% complete'], [11, 'Actual start'], [12, 'Actual finish'], [13, 'Scope'], [14, 'Notes'], [16, 'Works through non-working days']];
    rows.forEach(function (row) {
      var o = old[row[0]];
      if (!o) { log_(CONFIG.SCHED, row[0], '(new task)', '', row[3]); row[15] = stamp; return; }
      var changed = false;
      var fields = row[4] ? watch : watch.concat([[8, 'Start']]); // a linked task's start is calculated, so it is not logged
      fields.forEach(function (p) {
        var ov = String(val_(o[p[1]])), nv = String(row[p[0]]);
        if (ov !== nv) { log_(CONFIG.SCHED, row[0], p[1], ov, nv); changed = true; }
      });
      row[15] = changed ? stamp : str_(o['Last change']);
    });
    Object.keys(old).forEach(function (k) { if (!ids[k]) log_(CONFIG.SCHED, k, '(deleted)', str_(old[k]['Task name']), ''); });

    var h = header_(sh, 'Task ID');
    var n = HEADERS.SCHED.length, last = sh.getLastRow();
    if (last > h.row) sh.getRange(h.row + 1, 1, last - h.row, n).clearContent();
    if (rows.length) sh.getRange(h.row + 1, 1, rows.length, n).setValues(rows);
    props_().setProperty('schedVersion', String(cur + 1));
    return { scheduleVersion: cur + 1 };
  });
}

/* ---------- Schedule baseline (Admin only) ---------- */

var BASELINE_NOTE_MAX = 200;

/** The latest baseline (task start and finish as they were when it was set) plus a short history. Everyone can read it; only an Admin can set one. */
function getBaseline_() {
  var sh = ss_().getSheetByName(CONFIG.BASELINE), out = { n: 0, at: '', by: '', note: '', tasks: {}, history: [] };
  if (!sh) return out;
  var rows = readRows_(sh, 'Baseline'), seen = {}, i;
  for (i = 0; i < rows.length; i++) {
    var n = Number(rows[i]['Baseline']) || 0;
    if (!n) continue;
    if (!seen[n]) { seen[n] = { n: n, at: str_(rows[i]['Set at']), by: str_(rows[i]['Set by']), note: str_(rows[i]['Note']), count: 0 }; out.history.push(seen[n]); }
    seen[n].count++;
    if (n > out.n) out.n = n;
  }
  out.history.sort(function (a, b) { return b.n - a.n; });
  if (out.n) {
    out.at = seen[out.n].at; out.by = seen[out.n].by; out.note = seen[out.n].note;
    rows.forEach(function (r) {
      if ((Number(r['Baseline']) || 0) !== out.n) return;
      var id = str_(r['Task ID']);
      if (id) out.tasks[id] = { s: str_(r['Start']), f: str_(r['Finish']), ms: str_(r['Milestone']) === 'Yes' };
    });
  }
  out.history = out.history.slice(0, 10);
  return out;
}

/** Freezes the plan as the Admin sees it on screen (task ids and dates sent by the page, checked against the saved plan) as the next baseline. Old baselines are kept; the latest one is the one used. */
function setScheduleBaseline(token, note, seenN, seenVersion, dates) {
  var who = authAdmin_(token);
  note = str_(note).replace(/[\r\n\t]+/g, ' ').trim();
  if (!note) throw new Error('Add a short reason for this baseline, for example "Plan agreed with the sponsor".');
  if (note.length > BASELINE_NOTE_MAX) throw new Error('The reason can be at most ' + BASELINE_NOTE_MAX + ' characters.');
  return withLock_(function () {
    var cur = getBaseline_();
    if (Number(seenN) !== cur.n) throw new Error('CHANGED: A baseline was set just now (number ' + cur.n + '). The latest is loaded; check it before setting another.');
    if (Number(seenVersion) !== Number(props_().getProperty('schedVersion') || 0)) throw new Error('CONFLICT: The plan changed since you opened it. The latest plan is loaded; check it and try again.');
    var sch = ss_().getSheetByName(CONFIG.SCHED);
    var tasks = readRows_(sch, 'Task ID').filter(function (r) { return str_(r['Task ID']); });
    if (!tasks.length) throw new Error('There is no saved plan with dates to baseline yet.');
    dates = (dates && typeof dates === 'object') ? dates : {};
    tasks.forEach(function (r) {
      var d = dates[str_(r['Task ID'])];
      if (!Array.isArray(d) || !/^\d{4}-\d{2}-\d{2}$/.test(str_(d[0])) || !/^\d{4}-\d{2}-\d{2}$/.test(str_(d[1])) || str_(d[1]) < str_(d[0])) throw new Error('CONFLICT: The plan on screen does not match the saved plan. The latest plan is loaded; check it and try again.');
    });
    var n = cur.n + 1, at = stamp_(), by = who.me.name, sh = ensureTab_(ss_(), CONFIG.BASELINE, HEADERS.BASELINE);
    var out = tasks.map(function (r) {
      return [n, at, by, note, str_(r['Task ID']), str_(r['WBS']), clean_(r["Task name"], 200), str_(dates[str_(r['Task ID'])][0]), str_(dates[str_(r['Task ID'])][1]), Number(r['Work (h)']) === 0 && !Number(r['Duration (d)']) ? 'Yes' : ''];
    });
    var h = header_(sh, 'Baseline'), start = Math.max(sh.getLastRow(), h.row) + 1;
    sh.getRange(start, 1, out.length, HEADERS.BASELINE.length).setValues(out);
    log_(CONFIG.SCHED, 'Baseline', 'Baseline set', cur.n ? String(cur.n) : '(none)', n + ': ' + note + ' (' + out.length + ' tasks)');
    return { baseline: getBaseline_() };
  });
}

/* ---------- Non-working days (bank holidays, shutdowns, leave) ---------- */

var CAL_MAX = 60;

/** The saved list of non-working ranges: [{from, to, label}] (yyyy-mm-dd). Kept in a script property. */
function calendar_() {
  var list = [];
  try { list = JSON.parse(props_().getProperty('calendar') || '[]'); } catch (e) { list = []; }
  return Array.isArray(list) ? list : [];
}

/** Every individual non-working date: the fixed CONFIG.NON_WORKING list plus the saved ranges. */
function nonWorking_() {
  var out = {};
  CONFIG.NON_WORKING.forEach(function (d) { out[d] = 1; });
  calendar_().forEach(function (e) {
    var d = new Date(e.from + 'T12:00:00'), end = new Date(e.to + 'T12:00:00');
    while (d <= end) { out[fmt_(d, 'yyyy-MM-dd')] = 1; d.setDate(d.getDate() + 1); }
  });
  return Object.keys(out).sort();
}

/** Replaces the whole list. The page calls this when the user accepts a calendar change. */
function saveCalendar(token, entries) {
  var me = agentBlock_(authPage_(token, 'plan', 'Edit'));
  _me = me;
  return withLock_(function () {
    if (!Array.isArray(entries) || entries.length > CAL_MAX) throw new Error('The list can hold at most ' + CAL_MAX + ' entries.');
    var clean = entries.map(function (e) {
      var from = date_(e && e.from), to = date_((e && e.to) || (e && e.from));
      if (!from) throw new Error('Each entry needs a start date.');
      if (to < from) throw new Error('An end date cannot be before its start date.');
      var span = (new Date(to + 'T12:00:00') - new Date(from + 'T12:00:00')) / 864e5;
      if (span > 400) throw new Error('A range can be at most about 13 months.');
      return { from: from, to: to, label: required_(e.label, 'Label', 60) };
    }).sort(function (a, b) { return a.from < b.from ? -1 : a.from > b.from ? 1 : 0; });
    var json = JSON.stringify(clean);
    if (json.length > 8500) throw new Error('The list is too long to store. Remove some entries.');
    var key = function (e) { return e.from + ' to ' + e.to + ' ' + e.label; };
    var oldL = calendar_(), oldK = {}, newK = {};
    oldL.forEach(function (e) { oldK[key(e)] = 1; });
    clean.forEach(function (e) { newK[key(e)] = 1; });
    clean.forEach(function (e) { if (!oldK[key(e)]) log_('Calendar', e.from, 'Non-working days added', '', e.from + ' to ' + e.to + ': ' + e.label); });
    oldL.forEach(function (e) { if (!newK[key(e)]) log_('Calendar', e.from, 'Non-working days removed', e.from + ' to ' + e.to + ': ' + e.label, ''); });
    props_().setProperty('calendar', json);
    return { calendar: clean, nonWorking: nonWorking_() };
  });
}

/** Stores per-person preferences (for example, which email sections to include). */
function savePrefs(token, prefs) {
  var me = auth_(token);
  var s = JSON.stringify(prefs || {});
  if (s.length > 8000) throw new Error('Preferences too large.');
  props_().setProperty('prefs_' + me.email, s);
  return true;
}



/* ---------- Status report (Governance menu) ----------
 * One saved narrative per week (tab "Status report", keyed by the Monday of the week). The numbers, charts and RAG on the
 * page are calculated in the browser from the other tabs; only the narrative and an optional RAG override are stored.
 * The email version is built here from a plain data model sent by the page. Every value is checked and escaped,
 * so the page can never send its own HTML or links. */
var STATUS_RAGS = ['Red', 'Amber', 'Green'];
var STATUS_LIMITS = { summary: 500, reason: 200, line: 140, lines: 6 };
var STATUS_PAGES = ['overview', 'backlog', 'plan', 'raid', 'docs', 'comms', 'raci', 'status'];
var RAG_COLOURS = { Red: ['#B42318', '#FFFFFF'], Amber: ['#E2B04A', '#3A2A00'], Green: ['#1E6B3A', '#FFFFFF'], Grey: ['#9AA7BA', '#FFFFFF'] };
var STAGE_COLOURS = ['#9A9A94', '#D9A23A', '#4F86D2', '#8E74C6', '#2E7D4F'];

/** The Monday (yyyy-mm-dd) of the current week, in the sheet's time zone. */
function weekStart_() {
  var t = today_().split('-');
  var d = new Date(Date.UTC(Number(t[0]), Number(t[1]) - 1, Number(t[2])));
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.getUTCFullYear() + '-' + pad_(d.getUTCMonth() + 1, 2) + '-' + pad_(d.getUTCDate(), 2);
}
function lines_(v) { return str_(v).split('\n').map(function (l) { return l.trim(); }).filter(Boolean); }
function statusRec_(r) {
  return { week: str_(r['Week of']), override: str_(r['RAG override']), reason: str_(r['Override reason']), summary: str_(r['Summary']),
    done: lines_(r['This week']), next: lines_(r['Next week']), by: str_(r['Updated by']), at: str_(r['Updated at']) };
}
/** This week's saved narrative, or null if none has been written yet. */
function getStatus_() {
  var sh = ss_().getSheetByName(CONFIG.STATUS), week = weekStart_(), rec = null;
  if (sh) readRows_(sh, 'Week of').forEach(function (r) { if (str_(r['Week of']) === week) rec = statusRec_(r); });
  return { week: week, rec: rec };
}

/** Saves this week's narrative and RAG override. expectedAt (optional) is the "Updated at" the page last saw; if the sheet differs, nothing is saved. */
function saveStatusNarrative(token, input, expectedAt) {
  var me = authPage_(token, 'status', 'Edit');
  _me = me;
  return withLock_(function () {
    input = input || {};
    var L = STATUS_LIMITS;
    var summary = clean_(input.summary, L.summary);
    var override = str_(input.override);
    if (override && STATUS_RAGS.indexOf(override) < 0) throw new Error('The RAG override must be Red, Amber or Green.');
    var reason = clean_(input.reason, L.reason);
    if (override && reason.length < 3) throw new Error('Give a reason for overriding the calculated RAG.');
    if (!override) reason = '';
    function pack(v, label) {
      var ls = (Array.isArray(v) ? v : lines_(v)).map(function (l) { return str_(l).replace(/^[-*•]\s+/, '').slice(0, L.line); }).filter(Boolean);
      if (ls.length > L.lines) throw new Error(label + ' can have at most ' + L.lines + ' lines.');
      return clean_(ls.join('\n'), 2000);
    }
    var done = pack(input.done, 'This week'), next = pack(input.next, 'Next week');
    var sh = ss_().getSheetByName(CONFIG.STATUS);
    if (!sh) { ensureSetup_(); sh = ss_().getSheetByName(CONFIG.STATUS); }
    var h = header_(sh, 'Week of'), week = weekStart_(), found = null;
    readRows_(sh, 'Week of').forEach(function (r) { if (str_(r['Week of']) === week) found = r; });
    if (found && expectedAt !== undefined && expectedAt !== null && str_(found['Updated at']) !== str_(expectedAt)) {
      throw new Error('CHANGED: This week\'s status report was saved by someone else just now (' + str_(found['Updated by']) + ', ' + str_(found['Updated at']) + '). Your change was not saved.');
    }
    var by = me.name, at = stamp_() + ', ' + me.name;
    var vals = { 'Week of': week, 'RAG override': override, 'Override reason': reason, 'Summary': summary, 'This week': done, 'Next week': next, 'Updated by': by, 'Updated at': at };
    var fields = ['RAG override', 'Override reason', 'Summary', 'This week', 'Next week'];
    if (found) {
      fields.forEach(function (f) { if (String(found[f]) !== String(vals[f])) log_(CONFIG.STATUS, week, f, found[f], vals[f]); });
      ['Updated by', 'Updated at'].concat(fields).forEach(function (f) { sh.getRange(found._row, h.cols[f]).setValue(vals[f]); });
    } else {
      appendRec_(sh, h, vals);
      log_(CONFIG.STATUS, week, '(new report)', '', 'Week of ' + week);
    }
    return { status: getStatus_() };
  });
}

/* ----- Email version of the status report ----- */
function esc_(s) { return String(s === null || s === undefined ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
function mtxt_(v, max) { return str_(v).replace(/[\r\n\t]+/g, ' ').slice(0, max || 200); }
function mnum_(v) { var n = Number(v); return isFinite(n) ? Math.max(0, Math.min(100000, Math.round(n))) : 0; }
function mrag_(v) { v = str_(v); return (v === 'Red' || v === 'Amber' || v === 'Green') ? v : 'Grey'; }
function mdate_(v) { v = str_(v); return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : ''; }
function mlist_(v, max, len) { return (Array.isArray(v) ? v : []).slice(0, max).map(function (x) { return mtxt_(x, len); }).filter(Boolean); }
function dshort_(iso) {
  if (!mdate_(iso)) return '';
  var p = iso.split('-');
  return Number(p[2]) + ' ' + ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(p[1]) - 1];
}

/** Checks and trims the data model the page sends for the email. Anything unexpected is dropped, never passed on. */
function statusModelClean_(m) {
  m = m || {};
  var ov = m.overall || {}, t = m.tiles || {}, ra = t.raid || {}, ph = Array.isArray(m.phases) ? m.phases : [], ms = Array.isArray(m.milestones) ? m.milestones : [];
  var nar = m.narrative || {};
  return {
    week: mdate_(m.week), today: mdate_(m.today), weekLabel: mtxt_(m.weekLabel, 20),
    overall: { rag: mrag_(ov.rag), reason: mtxt_(ov.reason, 400), override: !!ov.override, calc: mrag_(ov.calc), by: mtxt_(ov.by, 60) },
    areas: (Array.isArray(m.areas) ? m.areas : []).slice(0, 6).map(function (a) {
      a = a || {}; var pg = str_(a.page);
      return { label: mtxt_(a.label, 30), rag: mrag_(a.rag), note: mtxt_(a.note, 200), page: STATUS_PAGES.indexOf(pg) >= 0 ? pg : 'status', type: RAID_TYPES.indexOf(str_(a.type)) >= 0 ? str_(a.type) : '' };
    }),
    epics: { n: mnum_((t.epics || {}).n), decided: mnum_((t.epics || {}).decided) },
    stories: { open: mnum_((t.stories || {}).open), closed: mnum_((t.stories || {}).closed) },
    raid: { Risk: mnum_(ra.Risk), Issue: mnum_(ra.Issue), Action: mnum_(ra.Action), Decision: mnum_(ra.Decision), overdue: mnum_(ra.overdue) },
    due: { n: mnum_((t.due || {}).n), tasks: mnum_((t.due || {}).tasks), raid: mnum_((t.due || {}).raid) },
    stages: (Array.isArray(m.stages) ? m.stages : []).slice(0, 5).map(function (s, i) { s = s || {}; return { name: mtxt_(s.name, 20), n: mnum_(s.n), colour: STAGE_COLOURS[i] }; }),
    narrative: { summary: mtxt_(nar.summary, STATUS_LIMITS.summary), done: mlist_(nar.done, STATUS_LIMITS.lines, STATUS_LIMITS.line), next: mlist_(nar.next, STATUS_LIMITS.lines, STATUS_LIMITS.line), saved: !!nar.saved, by: mtxt_(nar.by, 60) },
    plan: { pct: Math.min(100, mnum_((m.plan || {}).pct)), finish: mdate_((m.plan || {}).finish), baseline: ((m.plan || {}).baseline && mnum_(m.plan.baseline.n)) ? { n: mnum_(m.plan.baseline.n), at: mtxt_(m.plan.baseline.at, 30) } : null },
    phases: ph.slice(0, 12).map(function (p) { p = p || {}; return { name: mtxt_(p.name, 60), start: mdate_(p.start), finish: mdate_(p.finish), pct: Math.min(100, mnum_(p.pct)), exp: Math.min(100, mnum_(p.exp)), slip: mnum_(p.slip), rag: mrag_(p.rag) }; }),
    milestones: ms.slice(0, 6).map(function (x) { x = x || {}; return { name: mtxt_(x.name, 80), date: mdate_(x.date), days: Math.round(Number(x.days)) || 0, slip: mnum_(x.slip) }; })
  };
}

function statusLink_(page, type) {
  var base = '';
  try { base = ScriptApp.getService().getUrl() || ''; } catch (e) { base = ''; }
  if (!base) return '';
  return base + '?page=' + page + (type ? '&type=' + encodeURIComponent(type) : '');
}

function statusEmailHtml_(m, intro) {
  var F = 'font-family:Inter,Arial,Helvetica,sans-serif;';
  var LIGHT = { Green: '#A9D3B8', Amber: '#F3DFA3', Red: '#EDB1A8', Grey: '#D9D9D4' };
  function chip(rag, label) { var c = RAG_COLOURS[rag] || RAG_COLOURS.Grey; return '<span style="display:inline-block;background:' + c[0] + ';color:' + c[1] + ';font-weight:700;font-size:12px;padding:3px 10px;border-radius:12px;' + F + '">' + esc_(label || rag) + '</span>'; }
  function link(page, type, inner, style) { var u = statusLink_(page, type); return u ? '<a href="' + esc_(u) + '" style="color:inherit;text-decoration:none;' + (style || '') + '">' + inner + '</a>' : inner; }
  /* a card with a coloured header band, as in the dashboard on screen */
  function panel(title, band, inner, page, type) {
    var head = '<tr><td style="background:' + band + ';padding:9px 14px;' + F + 'color:#FFFFFF;font-size:14px;font-weight:700;border-radius:10px 10px 0 0">' + (page ? link(page, type, esc_(title), 'color:#FFFFFF') : esc_(title)) + '</td></tr>';
    return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #E4E4E0;border-radius:10px;background:#FFFFFF;margin:0 0 12px 0">' + head + '<tr><td style="padding:12px 14px;' + F + 'color:#18181B;font-size:13px;line-height:1.45">' + inner + '</td></tr></table>';
  }
  function bar(pct, exp, rag) {
    var c = (RAG_COLOURS[rag] || RAG_COLOURS.Grey)[0], p = Math.max(0, Math.min(100, pct)), e = Math.max(0, Math.min(100, exp));
    var gap = (e > p && rag !== 'Grey') ? e - p : 0, rest = 100 - p - gap;
    var cells = (p > 0 ? '<td width="' + p + '%" style="background:' + c + ';height:14px;line-height:14px;font-size:1px">&nbsp;</td>' : '') +
      (gap > 0 ? '<td width="' + gap + '%" style="background:' + (LIGHT[rag] || LIGHT.Grey) + ';height:14px;line-height:14px;font-size:1px">&nbsp;</td>' : '') +
      (rest > 0 ? '<td width="' + rest + '%" style="background:#ECECEA;height:14px;line-height:14px;font-size:1px">&nbsp;</td>' : '');
    return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-radius:7px;overflow:hidden"><tr>' + cells + '</tr></table>';
  }
  function list(items) { return items.length ? '<ul style="margin:0 0 0 18px;padding:0">' + items.map(function (x) { return '<li style="margin:0 0 4px 0">' + esc_(x) + '</li>'; }).join('') + '</ul>' : '<div style="color:#5F5F66">Nothing recorded.</div>'; }
  /* a solid colour tile with a big number */
  function tile(bg, ink, label, big, inner, page, type, last) {
    return '<td width="25%" valign="top" style="padding:0 ' + (last ? '0' : '8px') + ' 0 0"><table role="presentation" width="100%" height="176" cellpadding="0" cellspacing="0" style="background:' + bg + ';border-radius:12px;height:176px"><tr><td align="center" valign="middle" style="padding:12px 8px;' + F + 'color:' + ink + '">' +
      link(page, type, '<div style="font-size:11px;font-weight:700;letter-spacing:.5px;text-transform:uppercase;color:' + ink + '">' + esc_(label) + '</div><div style="font-size:38px;font-weight:700;line-height:1.15;color:' + ink + '">' + esc_(big) + '</div>', 'color:' + ink) + inner + '</td></tr></table></td>';
  }
  var o = m.overall, s = m.stories, r = m.raid, totalStories = s.open + s.closed, openRaid = r.Risk + r.Issue + r.Action + r.Decision;
  var out = '<div style="background:#F6F6F4;padding:16px 8px;' + F + '"><table role="presentation" width="680" align="center" cellpadding="0" cellspacing="0" style="max-width:680px;width:100%"><tr><td>';
  out += '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#163F73;border-radius:12px;margin:0 0 12px 0"><tr><td style="padding:14px 18px;' + F + 'color:#FFFFFF"><div style="font-size:20px;font-weight:700">{{PROJECT_NAME}}: status report</div><div style="font-size:13px;color:#DCE5F2">Week of ' + esc_(dshort_(m.week)) + ', as at ' + esc_(dshort_(m.today)) + '</div></td><td align="right" style="padding:14px 18px;white-space:nowrap">' + chip(o.rag, 'Overall: ' + o.rag) + '</td></tr></table>';
  if (str_(intro)) out += panel('Message', '#5B2E91', '<div style="white-space:pre-wrap">' + esc_(str_(intro).slice(0, 1500)) + '</div>');
  var unrev = agentUnreviewedCount_();   // the plan in this report includes agent changes nobody has reviewed yet
  if (unrev) out += panel('Unreviewed agent schedule changes', '#0B6168', '<b>' + unrev + ' unreviewed agent schedule change' + (unrev === 1 ? '' : 's') + '.</b> The schedule below includes changes made by the PM agent that a person has not reviewed yet.', 'plan', '');
  /* tiles */
  var openP = totalStories ? Math.round(s.open / totalStories * 100) : 0;
  var storyBar = totalStories ? '<table role="presentation" width="90%" cellpadding="0" cellspacing="0" style="border-radius:6px;overflow:hidden;margin:6px auto 4px auto"><tr>' +
    (s.open ? '<td width="' + openP + '%" style="background:#FFFFFF;height:10px;line-height:10px;font-size:1px">&nbsp;</td>' : '') + (s.closed ? '<td width="' + (100 - openP) + '%" style="background:#5A260A;height:10px;line-height:10px;font-size:1px">&nbsp;</td>' : '') + '</tr></table>' : '';
  var maxR = Math.max(1, r.Risk, r.Issue, r.Action, r.Decision);
  function rrow(label, n, type) {
    var w = Math.max(n ? 6 : 0, Math.round(n / maxR * 100));
    return '<tr><td width="52" align="left" style="font-size:11px;color:#18181B;' + F + '">' + link('raid', type, label, 'color:#18181B') + '</td><td><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F9DA6B;border-radius:4px;overflow:hidden"><tr>' + (w ? '<td width="' + w + '%" style="background:#3B2F00;height:8px;line-height:8px;font-size:1px">&nbsp;</td>' : '') + (w < 100 ? '<td style="height:8px;line-height:8px;font-size:1px">&nbsp;</td>' : '') + '</tr></table></td><td width="22" align="right" style="font-size:11px;font-weight:700;color:#18181B;' + F + '">' + n + '</td></tr>';
  }
  out += '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 12px 0"><tr>' +
    tile('#1F5FAD', '#FFFFFF', 'Epics', m.epics.n, '<div style="font-size:12px;color:#FFFFFF;margin-top:2px">' + m.epics.decided + ' decided for Phase 1</div>', 'backlog', '') +
    tile('#B8501A', '#FFFFFF', 'Stories', totalStories, storyBar + '<div style="font-size:12px;color:#FFFFFF">Open <b>' + s.open + '</b> &nbsp; Closed <b>' + s.closed + '</b></div>', 'backlog', '') +
    tile('#F2B705', '#18181B', 'Open RAID', openRaid, '<table role="presentation" width="100%" cellpadding="0" cellspacing="2" style="margin-top:4px">' + rrow('Risks', r.Risk, 'Risk') + rrow('Actions', r.Action, 'Action') + rrow('Issues', r.Issue, 'Issue') + rrow('Decisions', r.Decision, 'Decision') + '</table>' + (r.overdue ? '<div style="font-size:11px;font-weight:700;color:#7A1F12;margin-top:3px">' + r.overdue + ' overdue</div>' : ''), 'raid', '') +
    tile('#1E7B4F', '#FFFFFF', 'Due next week', m.due.n, '<div style="font-size:12px;color:#FFFFFF;margin-top:2px">' + m.due.tasks + ' tasks, ' + m.due.raid + ' RAID</div>', 'plan', '', true) + '</tr></table>';
  /* stages | narrative */
  var stagesTotal = 0; m.stages.forEach(function (x) { stagesTotal += x.n; });
  var seg = '', leg = '';
  m.stages.forEach(function (x) {
    if (x.n > 0 && stagesTotal > 0) seg += '<td width="' + Math.max(1, Math.round(x.n / stagesTotal * 100)) + '%" style="background:' + x.colour + ';height:16px;line-height:16px;font-size:1px">&nbsp;</td>';
    leg += '<tr><td width="14" style="padding:2px 0"><span style="display:inline-block;width:10px;height:10px;background:' + x.colour + ';border-radius:2px"></span></td><td style="font-size:12px;padding:2px 0">' + esc_(x.name) + '</td><td align="right" style="font-size:12px;font-weight:700;padding:2px 0">' + x.n + '</td></tr>';
  });
  var stagesH = panel('Stories by stage', '#1E7B4F', '<div style="font-size:30px;font-weight:700;line-height:1.1">' + stagesTotal + ' <span style="font-size:12px;font-weight:400;color:#5F5F66">stories</span></div>' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-radius:8px;overflow:hidden;background:#ECECEA;margin:8px 0"><tr>' + (seg || '<td style="height:16px">&nbsp;</td>') + '</tr></table><table role="presentation" width="100%" cellpadding="0" cellspacing="0">' + leg + '</table>', 'backlog', '');
  var n = m.narrative;
  var narH = panel('Narrative update', '#B8501A', '<div style="margin:0 0 10px 0">' + chip(o.rag, 'Overall ' + o.rag) + ' ' + esc_(n.summary || 'No summary written.') + '</div>' +
    '<div style="font-weight:700;margin:0 0 4px 0">Activities this week</div>' + list(n.done) +
    '<div style="font-weight:700;margin:10px 0 4px 0">Planned for next week</div>' + list(n.next));
  out += '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td width="36%" valign="top" style="padding-right:12px">' + stagesH + '</td><td width="64%" valign="top">' + narH + '</td></tr></table>';
  /* RAG | milestones */
  var rag = '';
  m.areas.forEach(function (a) {
    rag += '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 8px 0"><tr><td width="66" valign="top">' + link(a.page, a.type, chip(a.rag, a.rag)) + '</td><td style="font-size:13px;color:#FFFFFF"><b>' + link(a.page, a.type, esc_(a.label), 'color:#FFFFFF') + '</b><div style="font-size:12px;color:#E6DCF3">' + esc_(a.note) + '</div></td></tr></table>';
  });
  if (o.reason) rag += '<div style="font-size:12px;color:#E6DCF3;margin-top:6px">' + esc_(o.reason) + '</div>';
  var ragH = '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#5B2E91;border-radius:10px;margin:0 0 12px 0"><tr><td style="padding:12px 14px;' + F + 'color:#FFFFFF"><div style="font-size:14px;font-weight:700;margin:0 0 10px 0">RAG status</div>' + rag + '</td></tr></table>';
  var bl = m.plan.baseline;
  var sch = '<div style="font-size:12px;color:#5F5F66;margin:0 0 8px 0">Plan ' + m.plan.pct + '% complete' + (m.plan.finish ? ', finishing ' + esc_(dshort_(m.plan.finish)) : '') + '. ' +
    (bl ? 'Measured against baseline ' + bl.n + (bl.at ? ', set ' + esc_(bl.at) : '') + '. ' : 'No baseline set yet. ') + 'Solid is done; the lighter part is what should be done by today.</div>';
  m.phases.forEach(function (p) {
    sch += '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 8px 0"><tr><td style="font-size:13px"><b>' + esc_(p.name) + '</b> <span style="color:#5F5F66">' + esc_(dshort_(p.start)) + ' to ' + esc_(dshort_(p.finish)) + ', ' + p.pct + '%</span>' + (p.slip ? ' ' + chip('Red', 'Late ' + p.slip + 'd') : '') + '</td></tr><tr><td>' + bar(p.pct, p.exp, p.rag) + '</td></tr></table>';
  });
  if (m.milestones.length) {
    sch += '<div style="font-weight:700;margin:10px 0 4px 0">Next milestones</div>' + m.milestones.map(function (x) {
      return '<div style="font-size:13px;margin:0 0 3px 0"><b>' + esc_(dshort_(x.date)) + '</b> ' + esc_(x.name) + (x.slip ? ' ' + chip('Red', 'Slipped ' + x.slip + 'd') : '') + '</div>';
    }).join('');
  }
  out += '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td width="36%" valign="top" style="padding-right:12px">' + ragH + '</td><td width="64%" valign="top">' + panel('Milestone schedule progress', '#1F5FAD', sch, 'plan', '') + '</td></tr></table>';
  var open = statusLink_('status', ''), tr = statusLink_('overview', '');
  out += '<div style="font-size:12px;color:#5F5F66;text-align:center;padding:4px 0 8px 0">' + (open ? '<a href="' + esc_(open) + '" style="color:#1F5FAD">Open the full status report</a> &middot; <a href="' + esc_(tr) + '" style="color:#1F5FAD">Open the tracker</a>' : '') + '</div>';
  return out + '</td></tr></table></div>';
}

function statusEmailText_(m, intro) {
  var o = m.overall, L = [];
  if (str_(intro)) L.push(str_(intro).slice(0, 1500), '');
  L.push('{{PROJECT_NAME}}: status report', 'Week of ' + dshort_(m.week) + ', as at ' + dshort_(m.today), '', 'Overall: ' + o.rag + (o.reason ? ' (' + o.reason + ')' : ''), '');
  var unrev = agentUnreviewedCount_();
  if (unrev) L.push(unrev + ' unreviewed agent schedule change' + (unrev === 1 ? '' : 's') + ' (made by the PM agent, not yet reviewed by a person)', '');
  m.areas.forEach(function (a) { L.push(a.label + ': ' + a.rag + (a.note ? ' - ' + a.note : '')); });
  L.push('', 'Epics ' + m.epics.n + ' (' + m.epics.decided + ' decided). Stories ' + (m.stories.open + m.stories.closed) + ' (' + m.stories.open + ' open, ' + m.stories.closed + ' closed).',
    'Open RAID: ' + m.raid.Risk + ' risks, ' + m.raid.Action + ' actions, ' + m.raid.Issue + ' issues, ' + m.raid.Decision + ' decisions (' + m.raid.overdue + ' overdue).',
    'Due next week: ' + m.due.n + ' (' + m.due.tasks + ' tasks, ' + m.due.raid + ' RAID).', '', m.narrative.summary, '', 'Activities this week');
  m.narrative.done.forEach(function (x) { L.push('- ' + x); });
  L.push('', 'Planned for next week');
  m.narrative.next.forEach(function (x) { L.push('- ' + x); });
  L.push('', 'Milestone schedule: plan ' + m.plan.pct + '% complete' + (m.plan.finish ? ', finishing ' + dshort_(m.plan.finish) : '') + '. ' + (m.plan.baseline ? 'Measured against baseline ' + m.plan.baseline.n + (m.plan.baseline.at ? ', set ' + m.plan.baseline.at : '') + '.' : 'No baseline set yet.'));
  m.phases.forEach(function (p) { L.push('- ' + p.name + ': ' + p.pct + '% (' + dshort_(p.start) + ' to ' + dshort_(p.finish) + ')' + (p.slip ? ', late ' + p.slip + ' working days against baseline' : '')); });
  var u = statusLink_('status', '');
  if (u) L.push('', 'Open the full status report: ' + u);
  return L.join('\n');
}

/** Shows the email exactly as it will be sent. Needs at least view access to Communications. */
function statusEmailPreview(token, model, intro) {
  authPage_(token, 'comms', 'View');
  var m = statusModelClean_(model);
  return { html: statusEmailHtml_(m, intro), text: statusEmailText_(m, intro) };
}

/** Sends (or saves as a Gmail draft) the status report as an HTML email. The server builds the HTML from the checked data model. */
function sendStatusReport(token, input) {
  authPage_(token, 'comms', 'Edit');
  input = input || {};
  var names = Array.isArray(input.toNames) ? input.toNames.map(str_) : [];
  var team = getTeamMap_();
  var missing = [], to = [];
  names.forEach(function (n) { if (!team[n]) missing.push(n); else to.push(team[n]); });
  if (missing.length) throw new Error('No email address in the Team tab for: ' + missing.join(', ') + '.');
  var cc = str_(input.cc).split(',').map(str_).filter(Boolean);
  cc.forEach(function (e) { if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) throw new Error('"' + e + '" is not a valid email address.'); });
  if (!to.length && !cc.length) throw new Error('Choose at least one person.');
  var subject = required_(input.subject, 'Subject', 250).replace(/^'/, '');
  var m = statusModelClean_(input.model);
  var saved = getStatus_().rec;
  if (!input.draft && !saved) throw new Error('Write and save this week\'s narrative on the Status Report page before sending.');
  if (!m.week || !m.today) throw new Error('The status report data is incomplete. Refresh the page and try again.');
  var intro = clean_(input.intro, 1500).replace(/^'/, '');
  var html = statusEmailHtml_(m, intro), text = statusEmailText_(m, intro);
  var me = me_();
  var opts = { name: me.name + ' ({{PROJECT_NAME}} tracker)', replyTo: me.email, htmlBody: html };
  if (cc.length) opts.cc = cc.join(',');
  var toList = to.length ? to.join(',') : cc.join(',');
  if (input.draft) GmailApp.createDraft(toList, subject, text, opts);
  else GmailApp.sendEmail(toList, subject, text, opts);
  withLock_(function () {
    ss_().getSheetByName(CONFIG.COMMS).appendRow([stamp_(), me.name, 'status', names.join(', '), cc.join(', '), clean_(subject, 250), clean_(text, 20000), input.draft ? 'Draft' : 'Sent']);
  });
  return getData_();
}


/* ---------- RACI (Governance menu) ---------- */

var RACI_LETTERS = ['', 'R', 'A', 'AR', 'C', 'I'];

function raciCanEdit_(me) { return pageLevel_(me.email, 'raci') === 'Edit'; }
function jsonOr_(v, d) { try { var x = JSON.parse(v); return x === null || x === undefined ? d : x; } catch (e) { return d; } }

function getRaci_(me) {
  var ss = ss_();
  var people = readRows_(ss.getSheetByName(CONFIG.RACI_P), 'Key').filter(function (r) { return str_(r['Key']); }).map(function (r) {
    return { key: str_(r['Key']), n: str_(r['Name']), r: str_(r['Role']), gap: str_(r['Not named yet']) === 'Yes', order: Number(r['Order']) || 0 };
  }).sort(function (a, b) { return a.order - b.order; });
  var acts = readRows_(ss.getSheetByName(CONFIG.RACI_A), 'ID').filter(function (r) { return str_(r['ID']); }).map(function (r) {
    var links = jsonOr_(r['Linked items'], []);
    return { id: str_(r['ID']), area: str_(r['Area']), order: Number(r['Order']) || 0, act: str_(r['Activity']), links: Array.isArray(links) ? links : [], m: jsonOr_(r['Cells'], {}) };
  }).sort(function (a, b) { return a.order - b.order; });
  var points = readRows_(ss.getSheetByName(CONFIG.RACI_X), 'ID').filter(function (r) { return str_(r['ID']); }).map(function (r) {
    return { id: str_(r['ID']), title: str_(r['Title']), detail: str_(r['Detail']), recommend: str_(r['Recommendation']), order: Number(r['Order']) || 0 };
  }).sort(function (a, b) { return a.order - b.order; });
  return { people: people, activities: acts, points: points, canEdit: raciCanEdit_(me || me_()) };
}

/** Runs a RACI write: sign-in check, permission check, lock, then returns the fresh RACI data. */
function raciWrite_(token, fn) {
  var me = authPage_(token, 'raci', 'Edit');
  _me = me;
  return withLock_(function () { fn(); return getRaci_(me); });
}
function raciText_(v, label, max) { return required_(v, label, max); }
function raciOptText_(v, max) { return clean_(v, max); }
function raciSet_(tabName, firstHeader, id, field, value) {
  var sh = ss_().getSheetByName(tabName);
  var f = findRow_(sh, firstHeader, id);
  var col = f.h.cols[field];
  var old = sh.getRange(f.row, col).getValue();
  if (String(old) === String(value)) return;
  sh.getRange(f.row, col).setValue(value);
  log_(tabName, id, field, old, value);
}
function raciNextId_(tabName, prefix) {
  var rows = readRows_(ss_().getSheetByName(tabName), 'ID'), max = 0;
  rows.forEach(function (r) { var m = String(r['ID']).match(/(\d+)$/); if (m) max = Math.max(max, Number(m[1])); });
  return prefix + (max + 1);
}
function raciMaxOrder_(tabName, firstHeader, areaName) {
  var max = 0;
  readRows_(ss_().getSheetByName(tabName), firstHeader).forEach(function (r) {
    if (!areaName || str_(r['Area']) === areaName) max = Math.max(max, Number(r['Order']) || 0);
  });
  return max;
}
function raciClean_(links) {
  if (!Array.isArray(links) || links.length > 30) throw new Error('A line can hold at most 30 linked items.');
  return links.map(function (l) {
    var id = raciOptText_(l && l.id, 12).toUpperCase();
    if (!/^(T\d+|[DR]-\d+|E\d+)$/.test(id)) throw new Error('"' + id + '" is not a valid number. Use T003, D-001, R-001 or E19.');
    return { id: id, n: raciOptText_(l && l.n, 200) };
  });
}

function saveRaciPerson(token, p) {
  return raciWrite_(token, function () {
    var sh = ss_().getSheetByName(CONFIG.RACI_P);
    var name = raciText_(p.n, 'Name', 60), role = raciOptText_(p.r, 200), gap = p.gap ? 'Yes' : '';
    var key = str_(p.key);
    if (key) {
      raciSet_(CONFIG.RACI_P, 'Key', key, 'Name', name);
      raciSet_(CONFIG.RACI_P, 'Key', key, 'Role', role);
      raciSet_(CONFIG.RACI_P, 'Key', key, 'Not named yet', gap);
      return;
    }
    var rows = readRows_(sh, 'Key');
    if (rows.some(function (r) { return str_(r['Name']).toLowerCase() === name.toLowerCase(); })) throw new Error('There is already a person or role called "' + name + '".');
    var base = name.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6) || 'p', k = base, i = 2;
    var used = {}; rows.forEach(function (r) { used[str_(r['Key'])] = 1; });
    while (used[k]) k = base + (i++);
    var order = 0; rows.forEach(function (r) { order = Math.max(order, Number(r['Order']) || 0); });
    sh.appendRow([k, name, role, gap, order + 1]);
    log_(CONFIG.RACI_P, k, 'Added', '', name);
  });
}

function deleteRaciPerson(token, key) {
  return raciWrite_(token, function () {
    key = str_(key);
    var sh = ss_().getSheetByName(CONFIG.RACI_P);
    var f = findRow_(sh, 'Key', key);
    var name = sh.getRange(f.row, f.h.cols['Name']).getValue();
    // Remove the person's letters from every activity so no orphan data is left.
    var ash = ss_().getSheetByName(CONFIG.RACI_A);
    readRows_(ash, 'ID').forEach(function (r) {
      var m = jsonOr_(r['Cells'], {});
      if (m[key] !== undefined) { delete m[key]; ash.getRange(r._row, header_(ash, 'ID').cols['Cells']).setValue(JSON.stringify(m)); }
    });
    sh.deleteRow(f.row);
    log_(CONFIG.RACI_P, key, 'Deleted', name, '');
  });
}

function addRaciActivity(token, area, act) {
  return raciWrite_(token, function () {
    area = raciText_(area, 'Area', 80); act = raciText_(act, 'Activity', 200);
    var sh = ss_().getSheetByName(CONFIG.RACI_A);
    var inArea = readRows_(sh, 'ID').some(function (r) { return str_(r['Area']) === area; });
    var order = inArea ? raciMaxOrder_(CONFIG.RACI_A, 'ID', area) + 0.001 : raciMaxOrder_(CONFIG.RACI_A, 'ID') + 1;
    var id = raciNextId_(CONFIG.RACI_A, 'a');
    sh.appendRow([id, area, Math.round(order * 1000) / 1000, act, '[]', '{}']);
    log_(CONFIG.RACI_A, id, 'Added', '', area + ': ' + act);
  });
}

function updateRaciActivity(token, id, field, value) {
  return raciWrite_(token, function () {
    if (field === 'act') raciSet_(CONFIG.RACI_A, 'ID', id, 'Activity', raciText_(value, 'Activity', 200));
    else if (field === 'links') raciSet_(CONFIG.RACI_A, 'ID', id, 'Linked items', JSON.stringify(raciClean_(value)));
    else throw new Error('That field cannot be changed.');
  });
}

function setRaciCell(token, id, key, letter) {
  return raciWrite_(token, function () {
    letter = str_(letter);
    if (RACI_LETTERS.indexOf(letter) < 0) throw new Error('"' + letter + '" is not R, A, AR, C or I.');
    findRow_(ss_().getSheetByName(CONFIG.RACI_P), 'Key', str_(key));
    var sh = ss_().getSheetByName(CONFIG.RACI_A);
    var f = findRow_(sh, 'ID', id), col = f.h.cols['Cells'];
    var m = jsonOr_(sh.getRange(f.row, col).getValue(), {});
    var old = m[key] || '';
    if (letter) m[key] = letter; else delete m[key];
    sh.getRange(f.row, col).setValue(JSON.stringify(m));
    log_(CONFIG.RACI_A, id, 'Cell ' + key, old, letter);
  });
}

function deleteRaciActivity(token, id) {
  return raciWrite_(token, function () {
    var sh = ss_().getSheetByName(CONFIG.RACI_A);
    var f = findRow_(sh, 'ID', id);
    var act = sh.getRange(f.row, f.h.cols['Activity']).getValue();
    sh.deleteRow(f.row);
    log_(CONFIG.RACI_A, id, 'Deleted', act, '');
  });
}

function renameRaciArea(token, oldName, newName) {
  return raciWrite_(token, function () {
    newName = raciText_(newName, 'Area', 80); oldName = str_(oldName);
    var sh = ss_().getSheetByName(CONFIG.RACI_A), rows = readRows_(sh, 'ID');
    if (newName !== oldName && rows.some(function (r) { return str_(r['Area']) === newName; })) throw new Error('There is already an area called "' + newName + '".');
    var col = header_(sh, 'ID').cols['Area'];
    rows.forEach(function (r) { if (str_(r['Area']) === oldName) sh.getRange(r._row, col).setValue(newName); });
    if (newName !== oldName) log_(CONFIG.RACI_A, oldName, 'Area renamed', oldName, newName);
  });
}

function deleteRaciArea(token, area) {
  return raciWrite_(token, function () {
    area = str_(area);
    var sh = ss_().getSheetByName(CONFIG.RACI_A), rows = readRows_(sh, 'ID').filter(function (r) { return str_(r['Area']) === area; });
    rows.sort(function (a, b) { return b._row - a._row; }).forEach(function (r) { sh.deleteRow(r._row); });
    log_(CONFIG.RACI_A, area, 'Area deleted', rows.length + ' activities', '');
  });
}

function saveRaciPoint(token, p) {
  return raciWrite_(token, function () {
    var title = raciText_(p.title, 'Title', 120), detail = raciOptText_(p.detail, 600), rec = raciOptText_(p.recommend, 600);
    var id = str_(p.id);
    if (id) {
      raciSet_(CONFIG.RACI_X, 'ID', id, 'Title', title);
      raciSet_(CONFIG.RACI_X, 'ID', id, 'Detail', detail);
      raciSet_(CONFIG.RACI_X, 'ID', id, 'Recommendation', rec);
      return;
    }
    id = raciNextId_(CONFIG.RACI_X, 'p');
    ss_().getSheetByName(CONFIG.RACI_X).appendRow([id, title, detail, rec, raciMaxOrder_(CONFIG.RACI_X, 'ID') + 1]);
    log_(CONFIG.RACI_X, id, 'Added', '', title);
  });
}

function deleteRaciPoint(token, id) {
  return raciWrite_(token, function () {
    var sh = ss_().getSheetByName(CONFIG.RACI_X);
    var f = findRow_(sh, 'ID', id);
    var t = sh.getRange(f.row, f.h.cols['Title']).getValue();
    sh.deleteRow(f.row);
    log_(CONFIG.RACI_X, id, 'Deleted', t, '');
  });
}

/* ---------- Testing page (v1.21.0) ----------
 * Testers report issues (with photos, videos and other files); the team triages them, adds updates and manages the status.
 * One tab, "Test issues". Files live in a Google Drive folder ("{{PROJECT_NAME}} tracker - Test attachments", made on first upload; the Script
 * Property TESTING_FOLDER_ID holds its id and can be pointed at another folder). The sheet keeps only the file's Drive id, name and size.
 * Uploads go in 3 MB pieces through a Drive resumable upload, so a 25 MB video does not have to fit in one call. */
var TEST_ENVS = ['Test system', 'Live system', 'Mock or prototype', 'Delivery Tracker', 'Other'];
var TEST_TYPES = ['Bug', 'Wrong result', 'Missing feature', 'Change request', 'Question'];
var TEST_SEVERITY = ['Critical', 'High', 'Medium', 'Low'];
var TEST_STATUS = ['New', 'Triaged', 'In progress', 'Needs info', 'Ready to retest', 'Closed', 'Rejected'];
var TEST_FILE_MAX = 25 * 1024 * 1024;      // bytes per file
var TEST_FILES_PER_ISSUE = 10;
var TEST_CHUNK = 12 * 262144;              // 3 MB: Drive wants every piece except the last to be a multiple of 256 KB
var TEST_LINK_SHARING = true;              // true: each file is "anyone with the link can view" so people on any email can open it. false: share the folder yourself.
var TEST_MIME_ = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic', bmp: 'image/bmp',
  mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', m4v: 'video/x-m4v', avi: 'video/x-msvideo', mkv: 'video/x-matroska',
  pdf: 'application/pdf', txt: 'text/plain', log: 'text/plain', csv: 'text/csv', json: 'application/json',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
};
var TEST_FIELD_KEY_ = { 'Title': 'title', 'Environment': 'env', 'Area': 'area', 'Test case': 'tcase', 'Type': 'type', 'Severity': 'severity', 'Steps': 'steps', 'Expected': 'expected', 'Actual': 'actual',
  'Related item ID': 'link', 'Browser or device': 'device', 'Status': 'status', 'Assigned to': 'assignee', 'Resolution': 'resolution' };

function testFiles_(cell) {
  var a = jsonOr_(cell, []);
  if (!Array.isArray(a)) return [];
  return a.filter(function (f) { return f && /^[A-Za-z0-9_-]{10,}$/.test(String(f.id || '')); }).map(function (f) {
    return { id: String(f.id), name: str_(f.name).slice(0, 150), mime: str_(f.mime).slice(0, 100), size: Number(f.size) || 0, kind: f.kind === 'image' || f.kind === 'video' ? f.kind : 'file', by: str_(f.by), at: str_(f.at), shared: f.shared !== false };
  });
}
function testRec_(r) {
  return {
    id: str_(r['Issue ID']), title: str_(r['Title']), env: str_(r['Environment']), area: str_(r['Area']), tcase: str_(r['Test case']), type: str_(r['Type']), severity: str_(r['Severity']),
    steps: str_(r['Steps']), expected: str_(r['Expected']), actual: str_(r['Actual']), link: str_(r['Related item ID']), device: str_(r['Browser or device']),
    by: str_(r['Reported by']), on: str_(r['Reported on']), status: str_(r['Status']) || 'New', assignee: str_(r['Assigned to']), resolution: str_(r['Resolution']),
    files: testFiles_(r['Attachments']), updates: parseUpdates_(r['Updates']), lastUpdate: str_(r['Last update'])
  };
}
function testExt_(name) { var m = /\.([A-Za-z0-9]{1,5})$/.exec(str_(name)); return m ? m[1].toLowerCase() : ''; }
function testSafeName_(name) {
  var s = str_(name).replace(/^.*[\\\/]/, '').replace(/[\u0000-\u001f<>:"|?*]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (s.length > 120) { var e = testExt_(s); s = s.slice(0, 110 - (e ? e.length + 1 : 0)) + (e ? '.' + e : ''); }
  return s;
}
function testKind_(ext) { var m = TEST_MIME_[ext] || ''; return m.indexOf('image/') === 0 ? 'image' : m.indexOf('video/') === 0 ? 'video' : 'file'; }

/** Adds one line to the Updates cell of a test issue (the caller holds the lock). Returns false if the cell is full. */
function testUpdateLine_(sh, f, text) {
  var old = str_(rowObj_(sh, f.h, f.row)['Updates']), me = me_(), at = stamp_();
  var line = '[' + at + ', ' + me.name + '] ' + text;
  var next = old ? old + '\n' + line : line;
  if (next.length > CONFIG.UPDATE_CELL_MAX) return false;
  var cu = f.h.cols['Updates'], cl = f.h.cols['Last update'];
  sh.getRange(f.row, cu).setValue(next); sh.getRange(f.row, cl).setValue(at + ', ' + me.name);
  log_(CONFIG.TESTING, str_(rowObj_(sh, f.h, f.row)['Issue ID']), 'Updates', '', line);
  return true;
}

/** Reports a new test issue. Files are added afterwards with startTestUpload and sendTestChunk, using the new id. */
function addTestIssue(token, input) {
  authPage_(token, 'testing', 'Edit');
  return withLock_(function () {
    input = input || {};
    var title = required_(input.title, 'Title', 200);
    var env = oneOf_(input.env, TEST_ENVS, 'Environment');
    var type = oneOf_(input.type, TEST_TYPES, 'Type');
    var sev = oneOf_(input.severity, TEST_SEVERITY, 'Severity');
    var expected = required_(input.expected, 'What you expected', 1500);
    var actual = required_(input.actual, 'What happened', 1500);
    var link = str_(input.link);
    if (link && !backlogIds_()[link]) throw new Error('"' + link + '" is not in Epics and Stories. Leave the related item empty if you do not know it.');
    var sh = ss_().getSheetByName(CONFIG.TESTING), h = header_(sh, 'Issue ID'), max = 0;
    idCol_(sh, 'Issue ID').forEach(function (id) { var n = parseInt(id.slice(3), 10); if (id.indexOf('TI-') === 0 && n > max) max = n; });
    var id = 'TI-' + pad_(max + 1, 3), me = me_();
    var row = appendRec_(sh, h, {
      'Issue ID': id, 'Title': title, 'Environment': env, 'Area': clean_(input.area, 80), 'Test case': clean_(input.tcase, 80), 'Type': type, 'Severity': sev,
      'Steps': clean_(input.steps, 3000), 'Expected': expected, 'Actual': actual, 'Related item ID': link, 'Browser or device': clean_(input.device, 100),
      'Reported by': me.name, 'Reported on': today_(), 'Status': 'New'
    });
    log_(CONFIG.TESTING, id, '(new row)', '', sev + ' ' + type + ': ' + title);
    return { id: id, kind: 'test', recs: [testRec_(rowObj_(sh, h, row))] };
  });
}

/** Changes one field of a test issue. "expected" (optional) is what the page last saw; if the sheet differs nothing is saved. A status change also adds an Updates line. */
function setTestField(token, id, field, value, expected) {
  authPage_(token, 'testing', 'Edit');
  return withLock_(function () {
    var rules = { 'Title': 'title', 'Environment': TEST_ENVS, 'Area': 80, 'Test case': 80, 'Type': TEST_TYPES, 'Severity': TEST_SEVERITY, 'Steps': 3000, 'Expected': 1500, 'Actual': 1500,
      'Related item ID': 'link', 'Browser or device': 100, 'Status': TEST_STATUS, 'Assigned to': 'person', 'Resolution': 2000 };
    if (!rules[field]) throw new Error('The field "' + field + '" cannot be changed from the app.');
    var rule = rules[field], v;
    if (rule === 'title') v = required_(value, 'Title', 200);
    else if (rule === 'link') { v = str_(value); if (v && !backlogIds_()[v]) throw new Error('"' + v + '" is not in Epics and Stories.'); }
    else if (rule === 'person') v = clean_(value, 80);
    else if (typeof rule === 'number') { v = clean_(value, rule); if ((field === 'Expected' || field === 'Actual') && !v) throw new Error(field + ' cannot be empty.'); }
    else v = oneOf_(value, rule, field);
    var sh = ss_().getSheetByName(CONFIG.TESTING), f = findRow_(sh, 'Issue ID', str_(id)), o = rowObj_(sh, f.h, f.row);
    if (expected !== undefined && expected !== null) {
      var cur = testRec_(o)[TEST_FIELD_KEY_[field]];
      if (str_(cur) !== str_(expected)) throw new Error('CHANGED: ' + id + ' ' + field + ' was changed by someone else just now (it is now "' + str_(cur) + '"). Your change was not saved.');
    }
    var old = o[field];
    sh.getRange(f.row, f.h.cols[field]).setValue(v);
    log_(CONFIG.TESTING, id, field, old, v);
    if (field === 'Status' && str_(old) !== v) testUpdateLine_(sh, f, 'Status changed from ' + (str_(old) || 'New') + ' to ' + v + '.');
    return { kind: 'test', recs: [testRec_(rowObj_(sh, f.h, f.row))] };
  });
}

/* ---------- Test scenarios (v1.22.0) ---------- */
var SCEN_STATUS = ['Not started', 'In progress', 'Passed', 'Failed', 'Blocked'];
var SCEN_FIELD_KEY_ = { 'Title': 'title', 'Description': 'desc', 'Linked stories': 'stories', 'Status': 'status', 'Owner': 'owner', 'Test cases': 'cases', 'Module': 'module' };

/** Checks a list of story or epic IDs against Epics and Stories and returns them as "E03-S6, E04-S10". */
function scenStories_(value) {
  var ids = backlogIds_(), out = [];
  String(value == null ? '' : value).split(/[\s,;]+/).forEach(function (s) {
    s = s.trim().toUpperCase();
    if (!s) return;
    if (!ids[s]) throw new Error('"' + s + '" is not in Epics and Stories.');
    if (out.indexOf(s) < 0) out.push(s);
  });
  return out.join(', ');
}

function scenRec_(r) {
  var tokens = str_(r['Linked stories']).split(/[\s,;]+/).filter(function (x) { return x; });
  return { id: str_(r['Scenario ID']), parent: str_(r['Parent ID']), title: str_(r['Title']), desc: str_(r['Description']), stories: tokens.join(', '), status: str_(r['Status']) || 'Not started', owner: str_(r['Owner']), cases: str_(r['Test cases']), module: str_(r['Module']) };
}

/** Adds a test scenario. input: { title, parent (a top-level scenario ID or empty), stories, desc, owner }. IDs are TS-01 for top level and TS-01.1 under it. */
function addScenario(token, input) {
  authPage_(token, 'testing', 'Edit');
  return withLock_(function () {
    input = input || {};
    var title = required_(input.title, 'Title', 200), parent = str_(input.parent);
    var sh = ss_().getSheetByName(CONFIG.SCENARIOS), h = header_(sh, 'Scenario ID'), ids = idCol_(sh, 'Scenario ID').map(str_), max = 0, id;
    if (parent && ids.indexOf(parent) < 0) throw new Error('"' + parent + '" is not a test scenario.');
    if (parent && parent.indexOf('.') >= 0) throw new Error('Scenarios go two levels deep for now. Pick a top-level scenario.');
    if (parent) {
      ids.forEach(function (x) { if (x.indexOf(parent + '.') === 0) { var n = parseInt(x.slice(parent.length + 1), 10); if (n > max) max = n; } });
      id = parent + '.' + (max + 1);
    } else {
      ids.forEach(function (x) { var m = /^TS-(\d+)$/.exec(x); if (m && Number(m[1]) > max) max = Number(m[1]); });
      id = 'TS-' + pad_(max + 1, 2);
    }
    var mod = clean_(input.module, 80);
    if (parent) { var pf = findRow_(sh, 'Scenario ID', parent); mod = str_(rowObj_(sh, pf.h, pf.row)['Module']) || mod; }
    var row = appendRec_(sh, h, { 'Scenario ID': id, 'Parent ID': parent, 'Module': mod, 'Title': title, 'Description': clean_(input.desc, 1500), 'Linked stories': scenStories_(input.stories), 'Status': 'Not started', 'Owner': clean_(input.owner, 80) });
    log_(CONFIG.SCENARIOS, id, '(new row)', '', title);
    return { id: id, kind: 'scen', recs: [scenRec_(rowObj_(sh, h, row))] };
  });
}

/** Changes one field of a test scenario. "expected" (optional) is what the page last saw; if the sheet differs nothing is saved. */
function saveScenario(token, id, field, value, expected) {
  authPage_(token, 'testing', 'Edit');
  return withLock_(function () {
    var rules = { 'Title': 'title', 'Description': 1500, 'Linked stories': 'stories', 'Status': SCEN_STATUS, 'Owner': 80, 'Test cases': 6000, 'Module': 80 };
    if (!rules[field]) throw new Error('The field "' + field + '" cannot be changed from the app.');
    var rule = rules[field], v;
    if (rule === 'title') v = required_(value, 'Title', 200);
    else if (rule === 'stories') v = scenStories_(value);
    else if (typeof rule === 'number') v = clean_(value, rule);
    else v = oneOf_(value, rule, field);
    var sh = ss_().getSheetByName(CONFIG.SCENARIOS), f = findRow_(sh, 'Scenario ID', str_(id)), o = rowObj_(sh, f.h, f.row);
    if (expected !== undefined && expected !== null) {
      var cur = scenRec_(o)[SCEN_FIELD_KEY_[field]];
      if (str_(cur) !== str_(expected)) throw new Error('CHANGED: ' + id + ' ' + field + ' was changed by someone else just now (it is now "' + str_(cur) + '"). Your change was not saved.');
    }
    var old = o[field];
    sh.getRange(f.row, f.h.cols[field]).setValue(v);
    log_(CONFIG.SCENARIOS, id, field, old, v);
    var recs = [scenRec_(rowObj_(sh, f.h, f.row))];
    if (field === 'Module' && !str_(o['Parent ID'])) {
      idCol_(sh, 'Scenario ID').map(str_).forEach(function (cid) {
        if (cid.indexOf(str_(id) + '.') !== 0) return;
        var cf = findRow_(sh, 'Scenario ID', cid);
        sh.getRange(cf.row, cf.h.cols['Module']).setValue(v);
        recs.push(scenRec_(rowObj_(sh, cf.h, cf.row)));
      });
    }
    return { kind: 'scen', recs: recs };
  });
}

/** Adds one update to a test issue. */
function addTestUpdate(token, id, text) {
  authPage_(token, 'testing', 'Edit');
  return withLock_(function () {
    var t = required_(text, 'Update', 2000).replace(/\s*\n\s*/g, ' / ');
    var sh = ss_().getSheetByName(CONFIG.TESTING), f = findRow_(sh, 'Issue ID', str_(id));
    if (!testUpdateLine_(sh, f, t)) throw new Error('The Updates cell for ' + id + ' is full. Ask the PM to archive older updates.');
    return { kind: 'test', recs: [testRec_(rowObj_(sh, f.h, f.row))] };
  });
}

/* ----- attachments: Google Drive resumable upload in pieces ----- */
function testFolder_() {
  var id = props_().getProperty('TESTING_FOLDER_ID'), folder = null;
  if (id) { try { folder = DriveApp.getFolderById(id); if (folder.isTrashed()) folder = null; } catch (e) { folder = null; } }
  if (!folder) { folder = DriveApp.createFolder('{{PROJECT_NAME}} tracker - Test attachments'); props_().setProperty('TESTING_FOLDER_ID', folder.getId()); }
  return folder;
}
function testHeader_(res, name) {
  var h = res.getHeaders() || {}, k;
  for (k in h) if (String(k).toLowerCase() === name.toLowerCase()) return String(h[k]);
  return '';
}

/** Step 1 of a file upload: checks the file and opens an upload with Google Drive. Returns { uploadId, chunk } (chunk = bytes per piece). */
function startTestUpload(token, id, name, size) {
  var me = authPage_(token, 'testing', 'Edit');
  var sh = ss_().getSheetByName(CONFIG.TESTING), f = findRow_(sh, 'Issue ID', str_(id)), rec = testRec_(rowObj_(sh, f.h, f.row));
  size = Number(size);
  var safe = testSafeName_(name), ext = testExt_(safe), mime = TEST_MIME_[ext];
  if (!safe || !mime) throw new Error('That file type is not allowed. Use an image, a video, a PDF, or a txt, log, csv, json, docx or xlsx file.');
  if (!(size > 0)) throw new Error('That file is empty.');
  if (size > TEST_FILE_MAX) throw new Error('"' + safe + '" is over 25 MB. Paste a link to it in an update instead.');
  if (rec.files.length >= TEST_FILES_PER_ISSUE) throw new Error(id + ' already has ' + TEST_FILES_PER_ISSUE + ' files, which is the most.');
  var folder = testFolder_();
  var res = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,name,size', {
    method: 'post', contentType: 'application/json; charset=UTF-8', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'X-Upload-Content-Type': mime, 'X-Upload-Content-Length': String(size) },
    payload: JSON.stringify({ name: str_(id) + ' - ' + safe, parents: [folder.getId()] })
  });
  var loc = testHeader_(res, 'Location');
  if (res.getResponseCode() !== 200 || !loc) throw new Error('Google Drive would not start the upload (code ' + res.getResponseCode() + '). Try again, or ask the owner to check the Drive permission.');
  var uploadId = Utilities.getUuid();
  CacheService.getScriptCache().put('tup_' + uploadId, JSON.stringify({ loc: loc, id: str_(id), name: safe, mime: mime, kind: testKind_(ext), size: size, next: 0, n: 0, by: me.email }), 21600);
  return { uploadId: uploadId, chunk: TEST_CHUNK };
}

/** Step 2: sends one piece (base64) of the file, in order from index 0. The last piece finishes the upload and adds the file to the issue. */
function sendTestChunk(token, uploadId, index, b64) {
  var me = authPage_(token, 'testing', 'Edit');
  var cache = CacheService.getScriptCache(), key = 'tup_' + str_(uploadId), raw = cache.get(key);
  if (!raw) throw new Error('This upload has expired. Add the file again.');
  var s = JSON.parse(raw);
  if (s.by !== me.email) throw new Error('This upload belongs to someone else.');
  index = Number(index);
  if (index === s.n - 1) return { done: false, next: s.next };    // the same piece sent twice (a retry after a lost answer): already stored
  if (index !== s.n) throw new Error('The pieces arrived out of order. Add the file again.');
  var bytes = Utilities.base64Decode(String(b64 || ''));
  var start = s.next, end = start + bytes.length - 1, last = end + 1 >= s.size;
  if (!bytes.length || end + 1 > s.size) throw new Error('The piece does not fit the file size. Add the file again.');
  if (!last && bytes.length % 262144 !== 0) throw new Error('The piece size is wrong. Add the file again.');
  var res = UrlFetchApp.fetch(s.loc, { method: 'put', contentType: s.mime, payload: bytes, muteHttpExceptions: true, headers: { 'Content-Range': 'bytes ' + start + '-' + end + '/' + s.size } });
  var code = res.getResponseCode();
  if (code === 308) {
    var m = /bytes=0-(\d+)/.exec(testHeader_(res, 'Range'));
    s.next = m ? Number(m[1]) + 1 : end + 1; s.n = s.n + 1;
    cache.put(key, JSON.stringify(s), 21600);
    return { done: false, next: s.next };
  }
  if (code !== 200 && code !== 201) {
    if (code >= 400 && code < 500) cache.remove(key);
    throw new Error('Google Drive refused the upload (code ' + code + '). ' + (code >= 500 ? 'Try the same file again.' : 'Add the file again.'));
  }
  var meta = jsonOr_(res.getContentText(), {}), fid = str_(meta.id);
  cache.remove(key);
  if (!/^[A-Za-z0-9_-]{10,}$/.test(fid)) throw new Error('Google Drive did not return the file. Add the file again.');
  var file = null, shared = true;
  try { file = DriveApp.getFileById(fid); } catch (e) { file = null; }
  if (file && (file.getSize() > TEST_FILE_MAX || file.getSize() !== s.size)) { try { file.setTrashed(true); } catch (e2) { /* left in the folder */ } throw new Error('The file arrived with the wrong size and was removed. Add it again.'); }
  if (file && TEST_LINK_SHARING) { try { file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e3) { shared = false; } }
  return withLock_(function () {
    var sh = ss_().getSheetByName(CONFIG.TESTING), f = findRow_(sh, 'Issue ID', s.id), o = rowObj_(sh, f.h, f.row), files = testFiles_(o['Attachments']);
    files.push({ id: fid, name: s.name, mime: s.mime, size: s.size, kind: s.kind, by: me.name, at: stamp_(), shared: shared });
    sh.getRange(f.row, f.h.cols['Attachments']).setValue(JSON.stringify(files));
    log_(CONFIG.TESTING, s.id, 'Attachment added', '', s.name + ' (' + s.size + ' bytes)' + (shared ? '' : ', link sharing refused by Drive'));
    testUpdateLine_(sh, f, 'Attached ' + s.name + '.');
    return { done: true, kind: 'test', recs: [testRec_(rowObj_(sh, f.h, f.row))], shared: shared };
  });
}

/** Removes a file from an issue and moves it to the Drive bin (30 days). The person who added it, or an Admin, can do this. */
function removeTestAttachment(token, id, fileId) {
  var me = authPage_(token, 'testing', 'Edit');
  return withLock_(function () {
    var sh = ss_().getSheetByName(CONFIG.TESTING), f = findRow_(sh, 'Issue ID', str_(id)), o = rowObj_(sh, f.h, f.row), files = testFiles_(o['Attachments']), hit = null;
    files.forEach(function (x) { if (x.id === str_(fileId)) hit = x; });
    if (!hit) throw new Error('That file is not on ' + id + '. Refresh and try again.');
    if (hit.by !== me.name && !adminOf_(me.email)) throw new Error('NOACCESS: Only the person who added a file, or an Admin, can remove it.');
    try { DriveApp.getFileById(hit.id).setTrashed(true); } catch (e) { /* already gone from Drive: still take it off the issue */ }
    sh.getRange(f.row, f.h.cols['Attachments']).setValue(JSON.stringify(files.filter(function (x) { return x.id !== hit.id; })));
    log_(CONFIG.TESTING, id, 'Attachment removed', hit.name, '');
    testUpdateLine_(sh, f, 'Removed ' + hit.name + '.');
    return { kind: 'test', recs: [testRec_(rowObj_(sh, f.h, f.row))] };
  });
}
