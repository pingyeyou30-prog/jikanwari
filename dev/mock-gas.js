'use strict';
/**
 * dev/mock-gas.js — Apps Script の実行環境を Node 上で再現する最小限のモック。
 * テスト（test/）とローカル開発サーバー（dev/server.js）の両方で使います。
 * 実際の Google サービスには一切接続しません。
 */
const vm = require('vm');
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', 'src');
const SOURCE_ORDER = ['Code.js'];

/* ---------------------------------------------------------------- タイムゾーン */
function tzParts(ms, tz) {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit'
  });
  const o = {};
  f.formatToParts(new Date(ms)).forEach(p => { o[p.type] = p.value; });
  return { y: +o.year, M: +o.month, d: +o.day, H: +o.hour, m: +o.minute, s: +o.second };
}
function tzOffset(ms, tz) {
  const p = tzParts(ms, tz);
  return Date.UTC(p.y, p.M - 1, p.d, p.H, p.m, p.s) - Math.floor(ms / 1000) * 1000;
}
function pad(n, w = 2) { return String(n).padStart(w, '0'); }
function formatDate(date, tz, pattern) {
  const p = tzParts(date.getTime(), tz);
  return pattern.replace(/yyyy|MM|dd|HH|mm|ss/g, t => ({ yyyy: pad(p.y, 4), MM: pad(p.M), dd: pad(p.d), HH: pad(p.H), mm: pad(p.m), ss: pad(p.s) })[t]);
}
function parseDate(str, tz, pattern) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}))?$/.exec(str);
  if (!m) throw new Error('parseDate: unsupported ' + str + ' / ' + pattern);
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0));
  let ms = guess - tzOffset(guess, tz);
  ms = guess - tzOffset(ms, tz);
  return new Date(ms);
}

/* ---------------------------------------------------------------- スプレッドシート */
function chain(target) {
  // 書式設定系のメソッドは何もせず自分自身を返す
  const proxy = new Proxy(target, {
    get(t, p, r) {
      if (p in t) return Reflect.get(t, p, r);
      if (typeof p === 'symbol') return undefined;
      return () => proxy;
    }
  });
  return proxy;
}

class MockRange {
  constructor(sheet, r, c, nr, nc) { Object.assign(this, { sheet, r, c, nr, nc }); }
  getValues() {
    const out = [];
    for (let i = 0; i < this.nr; i++) {
      const row = [];
      for (let j = 0; j < this.nc; j++) {
        const v = (this.sheet.data[this.r - 1 + i] || [])[this.c - 1 + j];
        row.push(v === undefined || v === null ? '' : v);
      }
      out.push(row);
    }
    return out;
  }
  setValues(vals) {
    vals.forEach((row, i) => row.forEach((v, j) => this.sheet._set(this.r + i, this.c + j, v)));
    return chain(this);
  }
  setValue(v) { this.sheet._set(this.r, this.c, v); return chain(this); }
  /** 入力規則・数式は記録する（テストで、どの列にどんな規則が付いたかを確認できる） */
  setDataValidation(rule) { for (let j = 0; j < this.nc; j++) this.sheet.validations[this.c + j] = rule; return chain(this); }
  setFormula(f) { this.sheet.formulas[this.r + ',' + this.c] = f; return chain(this); }
  clearContent() {
    for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) this.sheet._set(this.r + i, this.c + j, '');
    return chain(this);
  }
}

class MockSheet {
  constructor(ss, name, id) { this.ss = ss; this.name = name; this.id = id; this.data = []; this.frozen = 0; this.maxRows = 1000; this.validations = {}; this.formulas = {}; }
  _set(r, c, v) {
    while (this.data.length < r) this.data.push([]);
    const row = this.data[r - 1];
    while (row.length < c) row.push('');
    row[c - 1] = v;
  }
  getName() { return this.name; }
  getSheetId() { return this.id; }
  getMaxRows() { return this.maxRows; }
  getLastRow() {
    for (let i = this.data.length - 1; i >= 0; i--) if (this.data[i].some(v => v !== '' && v != null)) return i + 1;
    return 0;
  }
  getLastColumn() {
    let max = 0;
    this.data.forEach(row => row.forEach((v, j) => { if (v !== '' && v != null) max = Math.max(max, j + 1); }));
    return max;
  }
  getRange(a, b, c, d) {
    if (typeof a === 'string') {
      const m = /^([A-Z]+)(\d+)?(?::([A-Z]+)(\d+)?)?$/.exec(a);
      const col = s => s.split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
      const r1 = +(m[2] || 1), c1 = col(m[1]);
      const r2 = m[4] ? +m[4] : (m[3] ? this.maxRows : r1), c2 = m[3] ? col(m[3]) : c1;
      return chain(new MockRange(this, r1, c1, r2 - r1 + 1, c2 - c1 + 1));
    }
    return chain(new MockRange(this, a, b, c || 1, d || 1));
  }
  getDataRange() { return chain(new MockRange(this, 1, 1, Math.max(this.getLastRow(), 1), Math.max(this.getLastColumn(), 1))); }
  deleteRow(n) { this.data.splice(n - 1, 1); }
  clear() { this.data = []; }
  setFrozenRows(n) { this.frozen = n; }
  setColumnWidth() {}
  autoResizeColumns() {}
}

class MockSpreadsheet {
  constructor(tz) { this.tz = tz; this.sheets = []; this.nextId = 1; }
  getId() { return 'mock-spreadsheet-id'; }
  getUrl() { return 'https://docs.google.com/spreadsheets/d/mock-spreadsheet-id/edit'; }
  getSpreadsheetTimeZone() { return this.tz; }
  getSheetByName(n) { return this.sheets.find(s => s.name === n) || null; }
  getSheets() { return this.sheets.slice(); }
  insertSheet(n) {
    if (this.getSheetByName(n)) throw new Error('同じ名前のシートがあります: ' + n);
    const s = new MockSheet(this, n, this.nextId++); this.sheets.push(s); return s;
  }
}

/* ---------------------------------------------------------------- カレンダー */
class MockEvent {
  constructor(cal, title, start, end, description) {
    Object.assign(this, { cal, title, start, end, description: description || '', tags: {}, color: '' });
  }
  getTitle() { return this.title; } setTitle(t) { this.title = t; return this; }
  getStartTime() { return this.start; } getEndTime() { return this.end; }
  setTime(s, e) { this.start = s; this.end = e; return this; }
  getDescription() { return this.description; } setDescription(d) { this.description = d; return this; }
  getTag(k) { return k in this.tags ? this.tags[k] : null; } setTag(k, v) { this.tags[k] = v; return this; }
  getColor() { return this.color; }
  setColor(c) { if (!/^\d+$/.test(String(c))) throw new Error('Invalid color: ' + c); this.color = String(c); return this; }
  deleteEvent() { this.cal.events = this.cal.events.filter(e => e !== this); }
}
class MockCalendar {
  constructor(id) { this.id = id; this.events = []; this.log = []; this.createLimit = Infinity; this.createdCount = 0; }
  /** テスト用: 「しばらく待った」ことにして、作成数のカウントを戻す */
  resetLimit() { this.createdCount = 0; }
  getEvents(start, end) { return this.events.filter(e => e.start < end && e.end > start); }
  createEvent(title, start, end, opts) {
    if (this.createdCount >= this.createLimit) throw new Error('Exception: 短時間に作成したカレンダーまたはカレンダーの予定の数が多すぎます。しばらくしてからもう一度お試しください。');
    this.createdCount++;
    const e = new MockEvent(this, title, start, end, opts && opts.description);
    this.events.push(e); this.log.push('create'); return e;
  }
  /** テスト用: 本人が手で入れた予定（タグなし） */
  addManual(title, start, end) { return this.createEvent(title, start, end, {}); }
}

/* ---------------------------------------------------------------- 環境の作成 */
function createEnv(opts = {}) {
  const tz = opts.tz || 'Asia/Tokyo';
  const ss = new MockSpreadsheet(tz);
  const calendars = {};
  const props = {};
  const uiLog = [];
  const sleeps = [];

  // 入力規則のビルダー: 呼ばれたメソッドを記録して build() で返す
  const newValidation = () => {
    const calls = [];
    const b = new Proxy({}, { get(_, p) { if (p === 'build') return () => ({ calls }); return (...a) => { calls.push([p, ...a]); return b; }; } });
    return b;
  };
  const ui = {
    alert(...a) { uiLog.push(['alert', ...a]); return 'OK'; },
    ButtonSet: { OK: 'OK', OK_CANCEL: 'OK_CANCEL' }, Button: { OK: 'OK', CANCEL: 'CANCEL' },
    createMenu() { return chain({ addToUi() {} }); },
    showModelessDialog(...a) { uiLog.push(['dialog', ...a]); }
  };

  // opts.now を渡すと「現在時刻」を固定できる（デモ・テスト用）
  const RealDate = Date;
  const FakeDate = opts.now == null ? RealDate : class extends RealDate {
    constructor(...a) { if (a.length === 0) super(opts.now); else super(...a); }
    static now() { return opts.now; }
  };
  const sandbox = {
    console, JSON, Math, Object, Array, String, Number, Date: FakeDate, RegExp, Error, Set, Map, Intl, isNaN, parseInt, parseFloat, Symbol, Promise,
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ss, openById: () => ss, getUi: () => ui,
      newDataValidation: newValidation
    },
    CalendarApp: {
      getCalendarById: id => {
        if (calendars[id]) return calendars[id];
        if (opts.autoCalendars !== false && /@/.test(id)) return (calendars[id] = new MockCalendar(id));
        return null;
      },
      EventColor: { ORANGE: '6' }
    },
    Utilities: { formatDate, parseDate, getUuid: () => require('crypto').randomUUID(), sleep(ms) { sleeps.push(ms); } },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = v; } }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Session: { getScriptTimeZone: () => tz, getActiveUser: () => ({ getEmail: () => 'teacher@example.com' }) },
    ScriptApp: { getService: () => ({ getUrl: () => 'http://localhost/mock-exec' }) },
    HtmlService: {
      createHtmlOutputFromFile: name => chain({ name })
    }
  };
  const ctx = vm.createContext(sandbox);
  SOURCE_ORDER.forEach(f => vm.runInContext(fs.readFileSync(path.join(SRC, f), 'utf8'), ctx, { filename: f }));

  return {
    ctx, ss, calendars, props, uiLog, sleeps, MockCalendar,
    /** サーバー関数を呼ぶ。引数・戻り値は JSON 経由（google.script.run と同じ）。 */
    call(name, ...args) {
      const out = vm.runInContext(`JSON.stringify((function(){ const r = ${name}.apply(null, JSON.parse(${JSON.stringify(JSON.stringify(args))})); return r === undefined ? null : r; })())`, ctx);
      return JSON.parse(out);
    },
    /** vm 内で任意の式を評価（テスト用） */
    eval(code) { return JSON.parse(vm.runInContext(`JSON.stringify(${code})`, ctx)); }
  };
}

module.exports = { createEnv, formatDate, parseDate, SRC, MockCalendar };
