/**
 * Db.js — スプレッドシートの読み書き
 *
 * 各テーブルは 1シート。1行目が見出し、2行目以降がデータです。
 * 見出し文字（SCHEMAS の label）で列を探すので、列の順序を入れ替えても動きます。
 */

/* ------------------------------------------------------------------ スプレッドシート取得 */

var SS_MEMO_ = null;
var TZ_MEMO_ = null;

/**
 * このスクリプトが紐づくスプレッドシートを返す。
 * ウェブアプリとして実行されたときに getActiveSpreadsheet() が使えない場合に備え、
 * 一度開いたときに ID を保存しておき、openById で開き直せるようにしている。
 */
function getSS_() {
  if (SS_MEMO_) return SS_MEMO_;
  let ss = null;
  try { ss = SpreadsheetApp.getActiveSpreadsheet(); } catch (e) { ss = null; }
  const props = PropertiesService.getScriptProperties();
  if (ss) {
    try { if (props.getProperty('SS_ID') !== ss.getId()) props.setProperty('SS_ID', ss.getId()); } catch (e) { /* 権限がなければ保存しない */ }
  } else {
    const id = props.getProperty('SS_ID');
    if (!id) throw new Error('スプレッドシートが見つかりません。スプレッドシートを開き、メニュー「時間割」→「初期設定」を一度実行してください。');
    ss = SpreadsheetApp.openById(id);
  }
  SS_MEMO_ = ss;
  return ss;
}

function tz_() {
  if (!TZ_MEMO_) TZ_MEMO_ = getSS_().getSpreadsheetTimeZone() || 'Asia/Tokyo';
  return TZ_MEMO_;
}

function todayIso_() { return Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd'); }

/** 'YYYY-MM-DD' と 'HH:mm' から、スプレッドシートのタイムゾーンでの Date を作る */
function toDateTime_(iso, hhmm) {
  return Utilities.parseDate(iso + ' ' + (hhmm || '00:00'), tz_(), 'yyyy-MM-dd HH:mm');
}

/* ------------------------------------------------------------------ セルの変換 */

function isDate_(v) { return Object.prototype.toString.call(v) === '[object Date]'; }

function cellToIso_(v) {
  if (v === '' || v == null) return '';
  if (isDate_(v)) return isNaN(v.getTime()) ? '' : Utilities.formatDate(v, tz_(), 'yyyy-MM-dd');
  const s = String(v).trim();
  const m = /^(\d{4})[-\/.年](\d{1,2})[-\/.月](\d{1,2})日?$/.exec(s);
  if (m) return m[1] + '-' + pad2_(+m[2]) + '-' + pad2_(+m[3]);
  return s; // 解釈できない文字列はそのまま返し、検証で指摘する
}

function cellToTime_(v) {
  if (v === '' || v == null) return '';
  if (isDate_(v)) return isNaN(v.getTime()) ? '' : Utilities.formatDate(v, tz_(), 'HH:mm');
  if (typeof v === 'number') {
    const mins = Math.round(v * 24 * 60);
    return pad2_(Math.floor(mins / 60) % 24) + ':' + pad2_(mins % 60);
  }
  const s = String(v).trim();
  const m = /^(\d{1,2})[:：時](\d{2})/.exec(s);
  return m ? pad2_(+m[1]) + ':' + m[2] : s;
}

function cellToInt_(v) {
  if (v === '' || v == null) return '';
  if (typeof v === 'number') return Math.round(v);
  const s = String(v).trim().replace(/[限時]$/, '');
  return /^-?\d+$/.test(s) ? Number(s) : s;
}

function normCell_(col, v) {
  switch (col.type) {
    case 'date': return cellToIso_(v);
    case 'time': return cellToTime_(v);
    case 'int': return cellToInt_(v);
    case 'weekday': return normWeekday_(v);
    case 'daykind': return v === '' || v == null ? '' : normDayKind_(v);
    case 'op': { const o = normOp_(v); return o ? OP_LABELS[o] : String(v == null ? '' : v).trim(); }
    default: return v == null ? '' : String(v).trim();
  }
}

/** 書き込み用のセル値に変換（日付は Date にして、シート上で日付として扱えるようにする） */
function toCell_(col, v) {
  if (v === '' || v == null) return '';
  if (col.type === 'date') return isIso_(v) ? toDateTime_(v, '00:00') : String(v);
  if (col.type === 'int') return typeof v === 'number' ? v : (/^-?\d+$/.test(String(v)) ? Number(v) : String(v));
  return String(v);
}

/* ------------------------------------------------------------------ シートの作成 */

function colFormat_(col) {
  if (col.type === 'date') return 'yyyy/mm/dd';
  if (col.type === 'int') return '0';
  return '@'; // 文字列（「1-1」が日付に化けないように）
}

/** シートがなければ作る。見出し・書式・入力規則も整える。 */
function ensureSheet_(key) {
  const def = SCHEMAS[key];
  const ss = getSS_();
  let sh = ss.getSheetByName(def.sheet);
  if (sh) return sh;
  sh = ss.insertSheet(def.sheet);
  const n = def.cols.length;
  const head = sh.getRange(1, 1, 1, n);
  head.setNumberFormat('@');
  head.setValues([def.cols.map(c => c.label)]);
  head.setFontWeight('bold').setBackground('#e8eefc');
  sh.setFrozenRows(1);
  def.cols.forEach((c, i) => {
    sh.setColumnWidth(i + 1, c.width || 100);
    sh.getRange(2, i + 1, Math.max(sh.getMaxRows() - 1, 1), 1).setNumberFormat(colFormat_(c));
  });
  try { addValidations_(sh, def); } catch (e) { /* 入力規則は付けられなくても続行 */ }
  return sh;
}

function addValidations_(sh, def) {
  const ss = getSS_();
  def.cols.forEach((c, i) => {
    let rule = null;
    const rows = Math.max(sh.getMaxRows() - 1, 1);
    if (c.type === 'weekday') rule = SpreadsheetApp.newDataValidation().requireValueInList(['月', '火', '水', '木', '金', '土', '日'], true).setAllowInvalid(false).build();
    else if (c.type === 'daykind') rule = SpreadsheetApp.newDataValidation().requireValueInList(DAY_KINDS, true).setAllowInvalid(false).build();
    else if (c.type === 'op') rule = SpreadsheetApp.newDataValidation().requireValueInList(['削除', '追加'], true).setAllowInvalid(false).build();
    else if (c.type === 'ref:teachers') {
      const t = ss.getSheetByName(SCHEMAS.teachers.sheet);
      if (t) rule = SpreadsheetApp.newDataValidation().requireValueInRange(t.getRange('A2:A'), true).setAllowInvalid(true).build();
    } else if (c.type === 'ref:courses') {
      const t = ss.getSheetByName(SCHEMAS.courses.sheet);
      if (t) rule = SpreadsheetApp.newDataValidation().requireValueInRange(t.getRange('A2:A'), true).setAllowInvalid(true).build();
    }
    if (rule) sh.getRange(2, i + 1, rows, 1).setDataValidation(rule);
  });
}

function ensureAllSheets_() {
  const ss = getSS_();
  const existing = {};
  ss.getSheets().forEach(sh => { existing[sh.getName()] = true; });
  let created = false;
  TABLE_ORDER.forEach(k => {
    if (!existing[SCHEMAS[k].sheet]) { created = true; ensureSheet_(k); }
  });
  if (!created) return;
  // 参照先のシートができた後で、入力規則を付け直す（新しくシートを作ったときだけ）
  TABLE_ORDER.forEach(k => {
    const sh = ss.getSheetByName(SCHEMAS[k].sheet);
    if (sh) { try { addValidations_(sh, SCHEMAS[k]); } catch (e) { /* ignore */ } }
  });
}

/** 見出し行から列の位置を調べる。見つからない見出しは右端に追加する。 */
function headerIndex_(sh, def) {
  const lastCol = Math.max(sh.getLastColumn(), def.cols.length);
  const head = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(v => String(v == null ? '' : v).trim());
  let next = head.length;
  while (next > 0 && head[next - 1] === '') next--;
  return def.cols.map((c, i) => {
    let at = head.indexOf(c.label);
    if (at < 0) {
      if (head[i] === '' || head[i] == null) at = i;           // 空いていれば既定の位置
      else { at = next++; }
      sh.getRange(1, at + 1).setNumberFormat('@').setValue(c.label).setFontWeight('bold').setBackground('#e8eefc');
    }
    return at;
  });
}

/* ------------------------------------------------------------------ テーブルの読み書き */

/** 見出し行（文字列の配列）から列の位置を求める。見つからない列は -1。 */
function headerPositions_(head, def) {
  const h = head.map(v => String(v == null ? '' : v).trim());
  return def.cols.map((c, i) => {
    const at = h.indexOf(c.label);
    if (at >= 0) return at;
    return (h[i] === '' || h[i] === undefined) ? i : -1;   // 見出しが無ければ既定の位置とみなす
  });
}

function readTable_(key) {
  const def = SCHEMAS[key];
  const sh = getSS_().getSheetByName(def.sheet);
  if (!sh || sh.getLastRow() < 2) return [];
  const all = sh.getDataRange().getValues();           // 見出しとデータを1回で読む
  const idx = headerPositions_(all[0], def);
  const rows = [];
  for (let i = 1; i < all.length; i++) {
    const r = all[i];
    if (idx.every(j => j < 0 || r[j] === '' || r[j] == null)) continue;
    const o = { _row: i + 1 };
    def.cols.forEach((c, k) => { o[c.key] = idx[k] < 0 ? '' : normCell_(c, r[idx[k]]); });
    rows.push(o);
  }
  return rows;
}

function loadMasters_() {
  const T = {};
  TABLE_ORDER.forEach(k => { T[k] = readTable_(k); });
  return toMasters_(T);
}

/** 画面から送られた行を型に合わせて整える。不正ならエラーを投げる。 */
function sanitizeRows_(key, rows) {
  const def = SCHEMAS[key];
  if (!Array.isArray(rows)) throw new Error('行データが不正です');
  const out = [];
  rows.forEach((r, i) => {
    const o = {};
    let empty = true;
    def.cols.forEach(c => {
      const v = normCell_(c, r[c.key]);
      o[c.key] = v;
      if (v !== '' && v != null) empty = false;
    });
    if (empty) return;
    def.cols.forEach(c => {
      if (c.required && (o[c.key] === '' || o[c.key] == null)) throw new Error((i + 1) + '行目: 「' + c.label + '」は必須です');
      if (c.type === 'date' && o[c.key] !== '' && !isIso_(o[c.key])) throw new Error((i + 1) + '行目: 「' + c.label + '」の日付が正しくありません（' + o[c.key] + '）');
      if (c.type === 'time' && o[c.key] !== '' && toMinutes_(o[c.key]) == null) throw new Error((i + 1) + '行目: 「' + c.label + '」は HH:mm 形式で入力してください（' + o[c.key] + '）');
      if (c.type === 'int' && o[c.key] !== '' && typeof o[c.key] !== 'number') throw new Error((i + 1) + '行目: 「' + c.label + '」は数字で入力してください（' + o[c.key] + '）');
      if (c.type === 'weekday' && o[c.key] !== '' && WEEKDAY_CHARS.indexOf(o[c.key]) < 0) throw new Error((i + 1) + '行目: 「' + c.label + '」は 月〜日 のいずれかです（' + o[c.key] + '）');
      if (c.type === 'daykind' && DAY_KINDS.indexOf(o[c.key]) < 0 && o[c.key] !== '') throw new Error((i + 1) + '行目: 「' + c.label + '」は 休業 / 授業 のいずれかです');
      if (c.type === 'op' && (o[c.key] !== OP_LABELS.cancel && o[c.key] !== OP_LABELS.add)) throw new Error((i + 1) + '行目: 「' + c.label + '」は 削除 / 追加 のいずれかです');
    });
    out.push(o);
  });
  return out;
}

/** startRow 行目から rows を書き込む（列ごとにまとめて書く） */
function writeRowsAt_(sh, def, idx, startRow, rows) {
  if (!rows.length) return;
  def.cols.forEach((c, k) => {
    const rng = sh.getRange(startRow, idx[k] + 1, rows.length, 1);
    rng.setNumberFormat(colFormat_(c));
    rng.setValues(rows.map(r => [toCell_(c, r[c.key])]));
  });
}

/** テーブルの全行を置き換える */
function writeTable_(key, rows) {
  const def = SCHEMAS[key];
  const sh = ensureSheet_(key);
  const idx = headerIndex_(sh, def);
  const last = sh.getLastRow();
  if (last >= 2) {
    def.cols.forEach((c, k) => { sh.getRange(2, idx[k] + 1, last - 1, 1).clearContent(); });
  }
  writeRowsAt_(sh, def, idx, 2, rows);
}

function appendRows_(key, rows) {
  if (!rows.length) return;
  const def = SCHEMAS[key];
  const sh = ensureSheet_(key);
  const idx = headerIndex_(sh, def);
  // 最終行は「データのある最後の行」（書式だけの空行を無視する）
  const last = Math.max(sh.getLastRow(), 1);
  writeRowsAt_(sh, def, idx, last + 1, rows);
}

/** シート上の行番号（_row）を指定して行を削除する */
function deleteRows_(key, rowNumbers) {
  const sh = getSS_().getSheetByName(SCHEMAS[key].sheet);
  if (!sh) return;
  rowNumbers.slice().sort((a, b) => b - a).forEach(n => { if (n >= 2) sh.deleteRow(n); });
}

function lockRun_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try { return fn(); } finally { lock.releaseLock(); }
}
