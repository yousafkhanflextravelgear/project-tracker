// Minimal in-memory Google Apps Script runtime, enough to run Code.gs in Node (vm) and test its access rules.
// Not Google's behaviour: it only models what Code.gs uses. Run: node tests/guard.test.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

class Range {
  constructor(sh, r, c, nr, nc) { this.sh = sh; this.r = r; this.c = c; this.nr = nr || 1; this.nc = nc || 1; }
  getValues() { const o = []; for (let i = 0; i < this.nr; i++) { const row = []; for (let j = 0; j < this.nc; j++) row.push(this.sh.get(this.r + i, this.c + j)); o.push(row); } return o; }
  getFormulasR1C1() { return this.getValues().map(r => r.map(() => '')); }
  setValues(v) { v.forEach((row, i) => row.forEach((x, j) => this.sh.set(this.r + i, this.c + j, x))); return this; }
  setValue(x) { this.sh.set(this.r, this.c, x); return this; }
  getValue() { return this.sh.get(this.r, this.c); }
  getRow() { return this.r; }
  clearContent() { for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) delete this.sh.cells[(this.r + i) + ',' + (this.c + j)]; return this; }
  setFontWeight() { return this; }
  setDataValidation() { return this; }
  setFormulaR1C1() { return this; }
}
class Sheet {
  constructor(name) { this.name = name; this.cells = {}; this.maxRows = 1000; this.maxCols = 26; this.lastRow = 0; this.lastCol = 0; }
  getName() { return this.name; }
  get(r, c) { const v = this.cells[r + ',' + c]; return v === undefined ? '' : v; }
  set(r, c, v) { this.cells[r + ',' + c] = v; if (v !== '' && v !== null) { this.lastRow = Math.max(this.lastRow, r); this.lastCol = Math.max(this.lastCol, c); } }
  getRange(r, c, nr, nc) { return new Range(this, r, c, nr, nc); }
  getLastRow() { return this.lastRow; }
  getLastColumn() { return this.lastCol; }
  getMaxRows() { return this.maxRows; }
  getMaxColumns() { return this.maxCols; }
  insertRowsAfter(n, k) { this.maxRows += k; }
  insertColumnAfter() { this.maxCols += 1; }
  setFrozenRows() {}
  appendRow(arr) { const r = this.lastRow + 1; arr.forEach((v, i) => this.set(r, i + 1, v)); this.lastRow = r; }
  getActiveRange() { return { getRow: () => 1 }; }
  rows() { const o = []; for (let r = 1; r <= this.lastRow; r++) { const row = []; for (let c = 1; c <= this.lastCol; c++) row.push(this.get(r, c)); o.push(row); } return o; }
}

const RealDate = Date;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** Utilities.formatDate for the patterns Code.gs uses (in UTC, so the tests do not depend on the machine's time zone). */
function formatDate(d, pat) {
  const p2 = n => String(n).padStart(2, '0');
  return pat.replace(/yyyy|MMM|MM|dd|EEE|HH|mm|ss|d/g, t => ({ yyyy: d.getUTCFullYear(), MMM: MON[d.getUTCMonth()], MM: p2(d.getUTCMonth() + 1), dd: p2(d.getUTCDate()), EEE: DOW[d.getUTCDay()], HH: p2(d.getUTCHours()), mm: p2(d.getUTCMinutes()), ss: p2(d.getUTCSeconds()), d: d.getUTCDate() })[t]);
}

/** world: { activeEmail, sheetOwner, now } is changed by tests to say who is "running" the next call. world.now (an ISO string) fixes the clock. */
function load(codeFiles, world) {
  world = world || {};
  const sheets = {};
  const ss = {
    getSheetByName: n => sheets[n] || null,
    insertSheet: n => (sheets[n] = new Sheet(n)),
    getSpreadsheetTimeZone: () => 'Europe/London', getUrl: () => 'https://docs.google.com/spreadsheets/d/X',
    getOwner: () => (world.sheetOwner ? { getEmail: () => world.sheetOwner } : null)
  };
  const props = {};
  const cacheData = {};
  const locks = { held: 0, max: 0 };
  const alerts = [];
  class FixedDate extends RealDate {
    constructor(...a) { if (a.length === 0 && world.now) super(world.now); else super(...a); }
    static now() { return world.now ? new RealDate(world.now).getTime() : RealDate.now(); }
  }
  const ctx = {
    console, Date: FixedDate, Math, JSON, Object, Array, String, Number, Error, RegExp, parseInt, parseFloat, isNaN, encodeURIComponent, decodeURIComponent,
    SpreadsheetApp: {
      openById: () => ss,
      getUi: () => ({
        createMenu: () => ({ addItem() { return this; }, addToUi() {} }),
        alert: (...a) => { alerts.push(a.join(' | ')); return 'YES'; },
        ButtonSet: { YES_NO: 'YES_NO', OK: 'OK' }, Button: { YES: 'YES' }
      }),
      getActiveSheet: () => sheets.Team,
      newDataValidation: () => { const b = { requireValueInList() { return b; }, setAllowInvalid() { return b; }, build() { return {}; } }; return b; }
    },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: k => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = String(v); }, deleteProperty: k => { delete props[k]; },
      getProperties: () => Object.assign({}, props) }) },
    // CacheService as Google's: a value expires after its lifetime (default 600 s, at most 21600 s = 6 h) and may be evicted at any time. A test can plant a raw string (no expiry) or empty the whole cache.
    CacheService: { getScriptCache: () => {
      const nowMs = () => new RealDate(world.now || RealDate.now()).getTime();
      return {
        get: k => { if (!(k in cacheData)) return null; const e = cacheData[k]; if (e && typeof e === 'object') { if (e.exp <= nowMs()) { delete cacheData[k]; return null; } return e.v; } return e; },
        put: (k, v, sec) => { cacheData[k] = { v: String(v), exp: nowMs() + Math.min(sec === undefined ? 600 : sec, 21600) * 1000 }; },
        remove: k => { delete cacheData[k]; }
      };
    } },
    // LockService: locks.held is how many are held now, locks.max the most at once (a lock taken inside another one counts).
    LockService: { getScriptLock: () => ({ waitLock() { locks.held++; locks.max = Math.max(locks.max, locks.held); }, releaseLock() { locks.held--; } }) },
    Session: { getActiveUser: () => ({ getEmail: () => world.activeEmail || '' }), getEffectiveUser: () => ({ getEmail: () => 'owner@example.com' }) },
    ScriptApp: { getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/X/exec' }) },
    HtmlService: { createHtmlOutputFromFile: () => ({ setTitle() { return this; }, addMetaTag() { return this; }, setXFrameOptionsMode() { return this; } }), XFrameOptionsMode: { ALLOWALL: 1 } },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: s => { const o = { text: String(s), mime: '', setMimeType(m) { o.mime = m; return o; }, getContent() { return o.text; }, getMimeType() { return o.mime; } }; return o; }
    },
    Logger: { log() {} },
    Utilities: {
      formatDate: (d, tz, pat) => formatDate(d, pat),
      sleep() {}, getUuid: () => crypto.randomUUID(),
      computeDigest: (alg, s) => Array.from(crypto.createHash('sha256').update(s, 'utf8').digest()),
      base64EncodeWebSafe: bytes => Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
      DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' }
    },
    MailApp: { sendEmail() {} }, GmailApp: { sendEmail() {}, createDraft() {} }
  };
  vm.createContext(ctx);
  codeFiles.forEach(f => vm.runInContext(fs.readFileSync(f, 'utf8'), ctx, { filename: path.basename(f) }));
  // The interesting top-level names are var/function declarations: copy function names so tests can call them.
  return { ctx, sheets, props, cacheData, locks, alerts, world, call: (fn, ...a) => ctx[fn](...a), run: src => vm.runInContext(src, ctx) };
}
module.exports = { load, Sheet };
