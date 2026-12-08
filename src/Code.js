/**
 * Code.js — サーバー側（スプレッドシートの読み書き・Googleカレンダー・メニュー）
 *
 * 時間割の計算（展開・集計・交換の適用・重複チェック）はすべて画面側（Index.html）で行います。
 * ここは「データの保存」と「Googleカレンダーへの書き込み」だけを受け持つので、
 * 画面の操作はサーバーを待たずに反応し、保存はあとから行われます。
 *
 * データはこのスクリプトが紐づくスプレッドシートのシートに入ります。
 * 末尾が「_」でない関数は google.script.run から呼べます（画面からの入口は api_ で始まるもの）。
 */

/* ================================================================== 定数・シート定義 */

const APP_TITLE = '授業時間割マネージャー';

/** Googleカレンダーの予定に付ける目印（この目印が付いた予定だけを同期・削除の対象にする） */
const TAG_KEY = 'jikanwari';

const WEEKDAY_CHARS = ['日', '月', '火', '水', '木', '金', '土'];
const DAY_KINDS = ['休業', '授業'];
/** 変更シートの「操作」列の表示名 */
const OP_LABELS = { cancel: '削除', add: '追加' };
const MAX_RANGE_DAYS = 400;

/**
 * 各シートの定義。列の順序を入れ替えても、見出し（label）で列を探すので動作します。
 *   type: text | raw | int | date | time | weekday | daykind | op | color | ref:<table>
 *   aliases: 以前のバージョンで使っていた見出し。作り直さなくても、古いシートをそのまま読めるようにする
 *   auto: 値は他の欄から自動で作られる（講座ID = クラス + 略称）。入力された値は使わない
 */
const SCHEMAS = {
  teachers: {
    sheet: '教員',
    desc: '担当者の一覧。カレンダーIDを入れると、その人の授業をGoogleカレンダーに登録できます。色は時間割で教員名の文字色になります（「自動」なら自動で割り当て）。',
    cols: [
      { key: 'name', label: '氏名', type: 'text', required: true, width: 110 },
      { key: 'calendarId', label: 'カレンダーID', type: 'text', width: 320 },
      { key: 'note', label: '備考', type: 'text', width: 200 },
      { key: 'color', label: '色', type: 'color', width: 80 }
    ]
  },
  courses: {
    sheet: '講座',
    desc: 'クラス × 科目（区分）の単位。授業時数（回数表）はこの単位で数えます。講座IDは「クラス＋略称」から自動で作られます（例: 2-3 ＋ 総探 → 2-3総探）。同じクラス・略称でも担当教員が違えば別の講座です（総探・LHR など）。クラス・略称・担当教員の組み合わせが同じ行があるとエラーになります。クラス欄は先頭を半角の 1〜3（学年）にします（例: 1 / 2-3 / 3sv）。学年ごと・科目ごとに自動で色分けされます。',
    cols: [
      { key: 'id', label: '講座ID', type: 'text', auto: true, width: 100 },
      { key: 'class', label: 'クラス', type: 'text', width: 80 },
      { key: 'subject', label: '科目', type: 'text', required: true, width: 130 },
      { key: 'part', label: '区分', type: 'text', width: 70 },
      { key: 'abbr', label: '略称', type: 'text', required: true, width: 70 },
      { key: 'teacher', label: '担当教員', type: 'ref:teachers', width: 100 },
      { key: 'eventName', label: '予定名', type: 'text', width: 110 }
    ]
  },
  base: {
    sheet: '基本時間割',
    desc: '毎週くり返す時間割。1行 = 週1コマ。「講座」は 講座ID／クラス／担当教員 の形（例: 総探／2-3／守安）で、講座の表から選びます。有効開始/有効終了を入れると学期ごとに切り替えられます。',
    cols: [
      { key: 'weekday', label: '曜日', type: 'weekday', required: true, width: 60 },
      { key: 'period', label: '時限', type: 'int', required: true, width: 60 },
      { key: 'courseId', label: '講座', aliases: ['講座ID'], type: 'ref:courses', required: true, width: 200 },
      { key: 'from', label: '有効開始', type: 'date', width: 110 },
      { key: 'to', label: '有効終了', type: 'date', width: 110 }
    ]
  },
  terms: {
    sheet: '期間',
    desc: '授業時数を数える単位（考査から考査までなど）を 1〜9 の番号で管理します。画面の「期間・日程」カレンダーで設定できます。',
    cols: [
      { key: 'no', label: '期間', aliases: ['期間名'], type: 'int', required: true, width: 60 },
      { key: 'from', label: '初日', aliases: ['開始日'], type: 'date', width: 110 },
      { key: 'to', label: '最終日', aliases: ['終了日'], type: 'date', width: 110 }
    ]
  },
  days: {
    sheet: '日程',
    desc: '授業なしの日（休業）などの例外。区分「授業」は土曜授業・曜日振替・午前授業（最終時限）に使えます。',
    cols: [
      { key: 'date', label: '日付', type: 'date', required: true, width: 110 },
      { key: 'kind', label: '区分', type: 'daykind', required: true, width: 80 },
      { key: 'weekday', label: '曜日振替', type: 'weekday', width: 80 },
      { key: 'lastPeriod', label: '最終時限', type: 'int', width: 80 },
      { key: 'note', label: '備考', type: 'text', width: 220 }
    ]
  },
  periods: {
    sheet: '時限',
    desc: '時限ごとの開始・終了時刻（カレンダー登録に使います）。',
    cols: [
      { key: 'period', label: '時限', type: 'int', required: true, width: 60 },
      { key: 'start', label: '開始', type: 'time', required: true, width: 80 },
      { key: 'end', label: '終了', type: 'time', required: true, width: 80 }
    ]
  },
  colors: {
    sheet: '色',
    desc: '学年・科目の色の設定（画面の「マスタ → 色」で選びます）。ここに無い学年・科目は自動で色が付きます。',
    cols: [
      { key: 'kind', label: '区分', type: 'text', required: true, width: 70 },
      { key: 'name', label: '名前', type: 'text', required: true, width: 160 },
      { key: 'color', label: '色', type: 'color', required: true, width: 80 }
    ]
  },
  marks: {
    sheet: '目印',
    desc: '授業時数画面で日付をダブルクリックして付けた目印（＊）。小テスト実施日など、覚えておきたい日に使います。メモは自由に書けます（画面ではマウスを載せると表示）。',
    cols: [
      { key: 'date', label: '日付', type: 'date', required: true, width: 110 },
      { key: 'courseId', label: '講座', type: 'ref:courses', required: true, width: 200 },
      { key: 'note', label: 'メモ', type: 'text', width: 260 }
    ]
  },
  notes: {
    sheet: '掲示板',
    desc: '掲示板の付箋（セクション）の一覧。内容は「掲示板内容」シートに入ります。画面の「掲示板」タブで編集してください。',
    cols: [
      { key: 'id', label: '付箋ID', type: 'text', required: true, width: 130 },
      { key: 'title', label: 'タイトル', type: 'text', width: 220 },
      { key: 'color', label: '色', type: 'color', width: 80 },
      { key: 'order', label: '並び順', type: 'int', width: 70 },
      { key: 'at', label: '更新日時', type: 'text', width: 140 }
    ]
  },
  notebody: {
    sheet: '掲示板内容',
    desc: '掲示板の付箋の本文（見出し・文章・表・リンクなどの並びを JSON で保存）。長い内容は、セルの文字数上限のため複数行に分けて入ります。直接は編集しないでください。',
    cols: [
      { key: 'id', label: '付箋ID', type: 'text', required: true, width: 130 },
      { key: 'seq', label: '順', type: 'int', required: true, width: 50 },
      { key: 'text', label: '本文', type: 'raw', width: 400 }
    ]
  },
  changes: {
    sheet: '変更',
    desc: '時間割の変更記録。1行 = 授業1コマの「削除」または「追加」。交換は削除＋追加の組で記録されます（変更IDが同じ行）。',
    cols: [
      { key: 'id', label: '変更ID', type: 'text', required: true, width: 110 },
      { key: 'date', label: '日付', type: 'date', required: true, width: 110 },
      { key: 'period', label: '時限', type: 'int', required: true, width: 60 },
      { key: 'op', label: '操作', type: 'op', required: true, width: 70 },
      { key: 'courseId', label: '講座', aliases: ['講座ID'], type: 'ref:courses', required: true, width: 200 },
      { key: 'teacher', label: '担当教員', type: 'ref:teachers', width: 100 },
      { key: 'note', label: '備考', type: 'text', width: 260 },
      { key: 'at', label: '登録日時', type: 'text', width: 140 }
    ]
  }
};

/** 講座シートの右端に置く補助列（講座の識別キー）。基本時間割・変更の「講座」プルダウンの候補になる */
const COURSE_REF_HEADER = '参照名';
const COURSE_REF_ROWS = 300;
/** シートの作りに変更があったら上げる。上がっていれば、起動時に1回だけ入力規則などを作り直す */
const SHEET_SCHEMA_VERSION = '2';

const TABLE_ORDER = ['teachers', 'courses', 'base', 'terms', 'days', 'periods', 'colors', 'marks', 'notes', 'notebody', 'changes'];

/** 掲示板の本文は、1セル 50,000 文字の上限があるため、この長さで分けて保存する */
const NOTE_CHUNK = 30000;

/* ================================================================== 小さな共通関数 */

/** クラス欄の先頭が半角の 1〜3（学年）か。空欄は可（クラスのない講座）。違えばエラーメッセージを返す。 */
function classError_(cls) {
  const c = String(cls == null ? '' : cls).trim();
  if (!c || /^[1-3]/.test(c)) return '';
  return 'クラス「' + c + '」の学年が読み取れません。先頭を半角の数字 1〜3 にしてください（例: 1 / 2-3 / 3sv）';
}

/** 講座の識別キー「講座ID／クラス／担当教員」。基本時間割・変更は講座をこの形で指す */
/** 講座ID = クラス + 略称（例: 2-3 + 総探 → 2-3総探） */
function courseIdOf_(cls, abbr) { return String(cls == null ? '' : cls).trim() + String(abbr == null ? '' : abbr).trim(); }

function courseKey_(id, cls, teacher) { return [id, cls, teacher].map(v => String(v == null ? '' : v).trim()).join('／'); }

function pad2_(n) { return (n < 10 ? '0' : '') + n; }
function isoToDays_(iso) { const p = iso.split('-'); return Math.round(Date.UTC(+p[0], +p[1] - 1, +p[2]) / 86400000); }
function daysToIso_(n) { const d = new Date(n * 86400000); return d.getUTCFullYear() + '-' + pad2_(d.getUTCMonth() + 1) + '-' + pad2_(d.getUTCDate()); }
/** 実在する日付の 'YYYY-MM-DD' かどうか */
function isIso_(s) { return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && daysToIso_(isoToDays_(s)) === s; }
function addDays_(iso, n) { return daysToIso_(isoToDays_(iso) + n); }
function toMinutes_(hhmm) { const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm || ''); return m ? (+m[1]) * 60 + (+m[2]) : null; }

/* ------------------------------------------------------------------ マスタの正規化 */

function normWeekday_(v) {
  if (v === '' || v == null) return '';
  if (typeof v === 'number') return WEEKDAY_CHARS[v] || String(v);
  const s = String(v).trim();
  const i = WEEKDAY_CHARS.indexOf(s.charAt(0));
  if (i >= 0 && /^[日月火水木金土](曜日?)?$/.test(s)) return WEEKDAY_CHARS[i];
  const en = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].indexOf(s.slice(0, 3).toLowerCase());
  if (en >= 0 && /^[a-z]+$/i.test(s)) return WEEKDAY_CHARS[en];
  return s;
}

function normOp_(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  if (['削除', '休講', '取消', 'cancel', 'remove', 'del', 'delete'].indexOf(s) >= 0) return 'cancel';
  if (['追加', '補講', '振替', 'add'].indexOf(s) >= 0) return 'add';
  return '';
}

function normDayKind_(v) {
  const s = String(v == null ? '' : v).trim();
  if (['休業', '休み', '休', '休日', 'off'].indexOf(s) >= 0) return '休業';
  if (['授業', '授業日', 'class', 'on'].indexOf(s) >= 0) return '授業';
  return s;
}

/* ================================================================== シートの読み書き */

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
  const s = String(v).trim().replace(/^第(?=\d)/, '').replace(/[限時期]$/, '');   // 「3限」「第1期」も数字として読む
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
    case 'raw': return v == null ? '' : String(v);   // 前後の空白も含めてそのまま（掲示板の本文の断片など）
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

function colLetter_(n) {   // 1 → A
  let s = '';
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s;
  return s;
}

/**
 * 講座シートの右端に「参照名」の列（講座ID／クラス／担当教員）を数式で作る。
 * 基本時間割・変更の「講座」プルダウンの候補にするため。戻り値: その列の A1 範囲（なければ null）
 */
function ensureCourseRefColumn_() {
  const sh = getSS_().getSheetByName(SCHEMAS.courses.sheet);
  if (!sh) return null;
  const def = SCHEMAS.courses;
  const head = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), def.cols.length + 1)).getValues()[0].map(v => String(v == null ? '' : v).trim());
  const pos = headerPositions_(head, def);
  const at = k => pos[def.cols.findIndex(c => c.key === k)];
  if (at('class') < 0 || at('abbr') < 0 || at('teacher') < 0) return null;
  let col = head.indexOf(COURSE_REF_HEADER);
  if (col < 0) {
    col = head.length;
    while (col > 0 && head[col - 1] === '') col--;
    sh.getRange(1, col + 1).setNumberFormat('@').setValue(COURSE_REF_HEADER).setFontWeight('bold').setBackground('#eceff4');
  }
  const C = colLetter_(at('class') + 1), A = colLetter_(at('abbr') + 1), T = colLetter_(at('teacher') + 1), n = COURSE_REF_ROWS;
  sh.getRange(2, col + 1).setFormula('=ARRAYFORMULA(IF(' + C + '2:' + C + n + '&' + A + '2:' + A + n + '="","",' + C + '2:' + C + n + '&' + A + '2:' + A + n + '&"／"&' + C + '2:' + C + n + '&"／"&' + T + '2:' + T + n + '))');
  const L = colLetter_(col + 1);
  return L + '2:' + L + (n + 1);
}

function addValidations_(sh, def) {
  const ss = getSS_();
  // 入力規則は、見出しから探した実際の列位置に付ける（列を並べ替えたシートでも正しい列に付く）
  const head = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), def.cols.length)).getValues()[0];
  const pos = headerPositions_(head, def);
  const rows = Math.max(sh.getMaxRows() - 1, 1);
  let courseRange = null;
  def.cols.forEach((c, i) => {
    if (pos[i] < 0) return;
    let rule = null;
    if (c.type === 'weekday') rule = SpreadsheetApp.newDataValidation().requireValueInList(['月', '火', '水', '木', '金', '土', '日'], true).setAllowInvalid(false).build();
    else if (c.type === 'daykind') rule = SpreadsheetApp.newDataValidation().requireValueInList(DAY_KINDS, true).setAllowInvalid(false).build();
    else if (c.type === 'op') rule = SpreadsheetApp.newDataValidation().requireValueInList(['削除', '追加'], true).setAllowInvalid(false).build();
    else if (def.sheet === SCHEMAS.courses.sheet && c.key === 'class' && pos[i] < 26) {
      const L = colLetter_(pos[i] + 1);
      rule = SpreadsheetApp.newDataValidation().requireFormulaSatisfied('=OR(' + L + '2="",REGEXMATCH(TO_TEXT(' + L + '2),"^[1-3]"))')
        .setAllowInvalid(false).setHelpText('学年が読み取れません。先頭を半角の 1〜3 にしてください（例: 1 / 2-3 / 3sv）').build();
    } else if (c.type === 'ref:teachers') {
      const t = ss.getSheetByName(SCHEMAS.teachers.sheet);
      if (t) rule = SpreadsheetApp.newDataValidation().requireValueInRange(t.getRange('A2:A'), true).setAllowInvalid(true).build();
    } else if (c.type === 'ref:courses') {
      // 講座の識別キー（講座ID／クラス／担当教員）の一覧。古いバージョンの「講座IDだけのリスト」はここで置き換わる
      if (courseRange === null) courseRange = ensureCourseRefColumn_() || '';
      const t = ss.getSheetByName(SCHEMAS.courses.sheet);
      if (t && courseRange) rule = SpreadsheetApp.newDataValidation().requireValueInRange(t.getRange(courseRange), true).setAllowInvalid(true).build();
    }
    if (rule) sh.getRange(2, pos[i] + 1, rows, 1).setDataValidation(rule);
  });
}

/**
 * 必要なシートを作る。新しく作ったとき、またはシートの作りが新しくなったとき（SHEET_SCHEMA_VERSION）は、
 * 参照名の列・入力規則を作り直す（以前のバージョンのシートに残った古い入力規則の不整合表示もこれで直る）。
 */
function ensureAllSheets_() {
  const ss = getSS_();
  const existing = {};
  ss.getSheets().forEach(sh => { existing[sh.getName()] = true; });
  let created = false;
  TABLE_ORDER.forEach(k => {
    if (!existing[SCHEMAS[k].sheet]) { created = true; ensureSheet_(k); }
  });
  const props = PropertiesService.getScriptProperties();
  let ver = null;
  try { ver = props.getProperty('SHEET_SCHEMA'); } catch (e) { ver = null; }
  if (!created && ver === SHEET_SCHEMA_VERSION) return;
  try { ensureCourseRefColumn_(); } catch (e) { /* 数式を置けなくても続行 */ }
  TABLE_ORDER.forEach(k => {
    const sh = ss.getSheetByName(SCHEMAS[k].sheet);
    if (sh) { try { addValidations_(sh, SCHEMAS[k]); } catch (e) { /* 入力規則は付けられなくても続行 */ } }
  });
  try { props.setProperty('SHEET_SCHEMA', SHEET_SCHEMA_VERSION); } catch (e) { /* 保存できなくても、次回また行うだけ */ }
}

/** 見出し行から列の位置を調べる。見つからない見出しは右端に追加する。 */
function headerIndex_(sh, def) {
  const lastCol = Math.max(sh.getLastColumn(), def.cols.length);
  const head = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(v => String(v == null ? '' : v).trim());
  let next = head.length;
  while (next > 0 && head[next - 1] === '') next--;
  return def.cols.map((c, i) => {
    let at = head.indexOf(c.label);
    if (at < 0 && c.aliases) {                                   // 古い見出し → 同じ列として使い、見出しを新しい名前に直す
      const j = c.aliases.map(a => head.indexOf(a)).find(x => x >= 0);
      if (j !== undefined) { at = j; sh.getRange(1, at + 1).setNumberFormat('@').setValue(c.label); }
    }
    if (at < 0) {
      if (head[i] === '' || head[i] == null) at = i;           // 空いていれば既定の位置
      else { at = next++; }
      sh.getRange(1, at + 1).setNumberFormat('@').setValue(c.label).setFontWeight('bold').setBackground('#e8eefc');
    }
    return at;
  });
}

/** 見出し行（文字列の配列）から列の位置を求める。見つからない列は -1。 */
function headerPositions_(head, def) {
  const h = head.map(v => String(v == null ? '' : v).trim());
  return def.cols.map((c, i) => {
    let at = h.indexOf(c.label);
    if (at < 0 && c.aliases) { const j = c.aliases.map(a => h.indexOf(a)).find(x => x >= 0); if (j !== undefined) at = j; }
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
    const o = { _row: i + 1 };   // シート上の行番号（画面へは渡さず、問題の報告にだけ使う）
    def.cols.forEach((c, k) => { o[c.key] = idx[k] < 0 ? '' : normCell_(c, r[idx[k]]); });
    rows.push(o);
  }
  return rows;
}

/** 画面から送られた行を型に合わせて整える。不正ならエラーを投げる。 */
function sanitizeRows_(key, rows) {
  try { return sanitizeRowsRaw_(key, rows); } catch (e) { throw new Error('「' + SCHEMAS[key].sheet + '」シート: ' + e.message); }
}

/** 行の内容の要約（エラー表示用） */
function rowPreview_(def, o) {
  return def.cols.filter(c => o[c.key] !== '' && o[c.key] != null).map(c => c.label + '=' + o[c.key]).join(' ');
}

function sanitizeRowsRaw_(key, rows) {
  const def = SCHEMAS[key];
  if (!Array.isArray(rows)) throw new Error('行データが不正です');
  const out = [], rowNos = [];
  rows.forEach((r, i) => {
    const o = {};
    let empty = true;
    def.cols.forEach(c => {
      const v = normCell_(c, r[c.key]);
      o[c.key] = v;
      if (v !== '' && v != null) empty = false;
    });
    if (empty) return;
    if (key === 'courses') o.id = courseIdOf_(o.class, o.abbr);   // 講座ID = クラス + 略称（入力された値は使わない）
    def.cols.forEach(c => {
      if (c.required && (o[c.key] === '' || o[c.key] == null)) throw new Error((i + 1) + '行目: 「' + c.label + '」は必須です（この行: ' + rowPreview_(def, o) + '）');
      if (c.type === 'date' && o[c.key] !== '' && !isIso_(o[c.key])) throw new Error((i + 1) + '行目: 「' + c.label + '」の日付が正しくありません（' + o[c.key] + '）');
      if (c.type === 'time' && o[c.key] !== '' && toMinutes_(o[c.key]) == null) throw new Error((i + 1) + '行目: 「' + c.label + '」は HH:mm 形式で入力してください（' + o[c.key] + '）');
      if (c.type === 'int' && o[c.key] !== '' && typeof o[c.key] !== 'number') throw new Error((i + 1) + '行目: 「' + c.label + '」は数字で入力してください（' + o[c.key] + '）');
      if (c.type === 'weekday' && o[c.key] !== '' && WEEKDAY_CHARS.indexOf(o[c.key]) < 0) throw new Error((i + 1) + '行目: 「' + c.label + '」は 月〜日 のいずれかです（' + o[c.key] + '）');
      if (c.type === 'daykind' && DAY_KINDS.indexOf(o[c.key]) < 0 && o[c.key] !== '') throw new Error((i + 1) + '行目: 「' + c.label + '」は 休業 / 授業 のいずれかです');
      if (c.type === 'color' && o[c.key] !== '' && !/^#[0-9a-fA-F]{6}$/.test(o[c.key])) throw new Error((i + 1) + '行目: 「' + c.label + '」は #rrggbb 形式で入力してください（' + o[c.key] + '）');
      if (key === 'courses' && c.key === 'class' && classError_(o[c.key])) throw new Error((i + 1) + '行目: ' + classError_(o[c.key]));
      if (c.type === 'op' && (o[c.key] !== OP_LABELS.cancel && o[c.key] !== OP_LABELS.add)) throw new Error((i + 1) + '行目: 「' + c.label + '」は 削除 / 追加 のいずれかです');
    });
    out.push(o); rowNos.push(i + 1);
  });
  if (key === 'notebody') {
    out.forEach((o, i) => { if (o.text.length > 49000) throw new Error(rowNos[i] + '行目: 本文が長すぎます（' + o.text.length + '文字）'); });
  }
  if (key === 'marks') {   // 同じ日・同じ講座の重複は先の行だけ残す（シートを直接編集して重複しても保存が止まらないように）
    const seen = {};
    const keep = out.filter(o => { const k = o.date + '|' + o.courseId; if (seen[k]) return false; seen[k] = true; return true; });
    out.length = 0; keep.forEach(o => out.push(o));
  }
  if (key === 'colors') {
    const seen = {};
    out.forEach((o, i) => {
      if (o.kind !== '学年' && o.kind !== '科目') throw new Error(rowNos[i] + '行目: 「区分」は 学年 / 科目 のどちらかです（' + o.kind + '）');
      if (o.kind === '学年' && !/^[1-3]$/.test(o.name)) throw new Error(rowNos[i] + '行目: 学年の「名前」は 1〜3 です（' + o.name + '）');
      o.color = o.color.toLowerCase();
      const k = o.kind + '／' + o.name;
      if (seen[k]) throw new Error(rowNos[i] + '行目: ' + k + ' の色が重複しています');
      seen[k] = true;
    });
  }
  if (key === 'courses') {
    const seen = {};
    out.forEach((o, i) => {
      ['id', 'class', 'teacher'].forEach(k => { if (String(o[k]).indexOf('／') >= 0) throw new Error(rowNos[i] + '行目: 「／」は使えません（' + o[k] + '）'); });
      const k = courseKey_(o.id, o.class, o.teacher);
      if (seen[k]) throw new Error(rowNos[i] + '行目: クラス・略称・担当教員の組み合わせ「' + k + '」が重複しています（講座ID／クラス／担当教員）');
      seen[k] = true;
    });
  }
  if (key === 'terms') {
    const seen = {};
    out.forEach(o => {
      if (!(o.no >= 1 && o.no <= 9)) throw new Error('「期間」は 1〜9 の番号で入力してください（' + o.no + '）');
      if (seen[o.no]) throw new Error('期間 ' + o.no + ' が重複しています');
      seen[o.no] = true;
    });
  }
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

function lockRun_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try { return fn(); } finally { lock.releaseLock(); }
}

/* ================================================================== Googleカレンダー連携 */
/*
 * 画面側が組み立てた「あるべき予定」の一覧を受け取り、教員のカレンダーと突き合わせます。
 * 作成した予定には非公開のタグ（TAG_KEY）を付け、同期のたびに
 *   足りない分は作成・ずれた分は更新・不要になった分（授業が交換で消えた等）は削除します。
 * タグのない予定（本人が手で入れた予定）には一切触れません。何度実行しても重複しません。
 */

/** 1回の実行で許す最長時間（Apps Script の上限 6 分に余裕を持たせる） */
const SYNC_TIME_BUDGET_MS = 270000;

/**
 * Google の「短時間に作成したカレンダーまたは予定の数が多すぎます」制限（および類似のレート制限）か。
 * 一度に大量の予定を作ると起きる。待てば解除されるので、例外にせず途中で止めて、あとで続きから再開できるようにする。
 */
function isRateLimit_(e) {
  return /短時間|too many times|rate ?limit|userRateLimit|quota/i.test(String(e && e.message || e));
}
/** 制限に当たったときに待つ時間（ミリ秒）。順に試し、それでもだめなら諦めて途中で止める */
const RATE_BACKOFF_MS = [20000, 45000];
/** 予定を1件作る間隔（ミリ秒）。続けて作るほど制限にかかりやすいため、少し間をあける */
const CREATE_PACE_MS = 500;

/** fn を実行。制限に当たったら待って再試行する。それでもだめなら false（例外にしない）。それ以外のエラーは投げる。 */
function retryOnRateLimit_(fn, t0) {
  for (let attempt = 0; ; attempt++) {
    try { fn(); return true; } catch (e) {
      if (!isRateLimit_(e)) throw e;
      const wait = RATE_BACKOFF_MS[attempt];
      if (wait === undefined || Date.now() - t0 + wait > SYNC_TIME_BUDGET_MS) return false;
      Utilities.sleep(wait);
    }
  }
}

function getTeacherCalendar_(teacherName) {
  const t = readTable_('teachers').find(x => x.name === teacherName);
  if (!t) throw new Error('教員「' + teacherName + '」が教員シートにありません');
  if (!t.calendarId) throw new Error(teacherName + ' 先生のカレンダーIDが未設定です');
  let cal = null;
  try { cal = CalendarApp.getCalendarById(t.calendarId); } catch (e) {
    throw new Error(teacherName + ' 先生のカレンダーを開けません: ' + e.message);
  }
  if (!cal) throw new Error(teacherName + ' 先生のカレンダー（' + t.calendarId + '）が見つかりません。IDと共有設定（予定の変更権限）を確認してください');
  return { teacher: t, cal: cal };
}

/** カレンダー上の、このアプリが作った予定（範囲内） */
function ownedEvents_(cal, from, to) {
  const start = toDateTime_(from, '00:00');
  const end = toDateTime_(addDays_(to, 1), '00:00');
  return cal.getEvents(start, end).filter(e => e.getTag(TAG_KEY) === '1');
}

function checkRange_(from, to) {
  if (!isIso_(from) || !isIso_(to)) throw new Error('日付の形式が正しくありません');
  if (from > to) throw new Error('開始日が終了日より後になっています');
  if (isoToDays_(to) - isoToDays_(from) > MAX_RANGE_DAYS) throw new Error('範囲が長すぎます（' + MAX_RANGE_DAYS + '日以内）');
}

/** 画面から届いた予定を検証する（範囲外・形式不正は拒否） */
function checkEvents_(events, from, to) {
  if (!Array.isArray(events)) throw new Error('予定の一覧が不正です');
  if (events.length > 2000) throw new Error('予定が多すぎます');
  events.forEach(e => {
    const ok = e && typeof e.key === 'string' && typeof e.title === 'string' && isIso_(e.date) && e.date >= from && e.date <= to &&
      toMinutes_(e.start) != null && toMinutes_(e.end) != null && toMinutes_(e.end) > toMinutes_(e.start) &&
      typeof e.description === 'string' && typeof e.sig === 'string' && (e.colorId === '' || /^\d{1,2}$/.test(String(e.colorId)));
    if (!ok) throw new Error('不正な予定が含まれています');
  });
}

/**
 * 同期する。events: 画面側で組み立てた予定 [{key,title,date,start,end,description,colorId,changed,sig}]
 * 戻り値: { teacher, created, updated, deleted, unchanged, details, partial }
 */
function syncTeacher_(teacherName, from, to, events, dryRun) {
  checkRange_(from, to);
  checkEvents_(events, from, to);
  const target = getTeacherCalendar_(teacherName);
  const existing = ownedEvents_(target.cal, from, to);
  const byKey = {}, dupes = [];
  existing.forEach(e => {
    const k = e.getTag(TAG_KEY + '_key') || '';
    if (byKey[k]) dupes.push(e); else byKey[k] = e;
  });

  const plan = { create: [], update: [], del: [], same: 0 };
  const wanted = {};
  events.forEach(ev => {
    wanted[ev.key] = true;
    const cur = byKey[ev.key];
    if (!cur) plan.create.push(ev);
    else if (cur.getTag(TAG_KEY + '_sig') !== ev.sig) {
      // 色付き（変更あり）→ 通常色 には setColor で戻せないため、作り直す
      plan.update.push({ ev: ev, event: cur, recreate: cur.getTag(TAG_KEY + '_chg') === '1' && !ev.changed });
    } else plan.same++;
  });
  Object.keys(byKey).forEach(k => { if (!wanted[k]) plan.del.push(byKey[k]); });
  dupes.forEach(e => plan.del.push(e));

  const details = [];
  const detail = (action, title, date, start, end) => { if (details.length < 300) details.push({ action: action, title: title, date: date, start: start, end: end }); };
  plan.create.forEach(ev => detail('create', ev.title, ev.date, ev.start, ev.end));
  plan.update.forEach(u => detail('update', u.ev.title, u.ev.date, u.ev.start, u.ev.end));
  plan.del.forEach(e => detail('delete', e.getTitle(), Utilities.formatDate(e.getStartTime(), tz_(), 'yyyy-MM-dd'), Utilities.formatDate(e.getStartTime(), tz_(), 'HH:mm'), Utilities.formatDate(e.getEndTime(), tz_(), 'HH:mm')));

  const result = {
    teacher: teacherName, dryRun: !!dryRun, created: 0, updated: 0, deleted: 0, unchanged: plan.same, details: details, partial: false, rateLimited: false, remaining: 0
  };
  if (dryRun) {
    result.created = plan.create.length; result.updated = plan.update.length; result.deleted = plan.del.length;
    return result;
  }

  const t0 = Date.now();
  const out = () => Date.now() - t0 > SYNC_TIME_BUDGET_MS;
  const create = ev => {
    const event = target.cal.createEvent(ev.title, toDateTime_(ev.date, ev.start), toDateTime_(ev.date, ev.end), { description: ev.description });
    try {
      if (ev.colorId) event.setColor(String(ev.colorId));
      event.setTag(TAG_KEY, '1');
      event.setTag(TAG_KEY + '_key', ev.key);
      event.setTag(TAG_KEY + '_sig', ev.sig);
      event.setTag(TAG_KEY + '_chg', ev.changed ? '1' : '0');
    } catch (e) {
      try { event.deleteEvent(); } catch (_) { /* 目印のない予定を残さない */ }
      throw e;
    }
  };
  const apply = (ev, event) => {
    event.setTitle(ev.title);
    event.setTime(toDateTime_(ev.date, ev.start), toDateTime_(ev.date, ev.end));
    event.setDescription(ev.description);
    if (ev.colorId) event.setColor(String(ev.colorId));
    event.setTag(TAG_KEY + '_sig', ev.sig);
    event.setTag(TAG_KEY + '_chg', ev.changed ? '1' : '0');
  };
  // list を順に処理する。時間切れ・制限で止まったら false（途中までの結果は残る。再実行すると続きから）
  const run = (list, step, counter, paceMs) => {
    for (const x of list) {
      if (out()) { result.partial = true; return false; }
      if (!retryOnRateLimit_(() => step(x), t0)) { result.partial = true; result.rateLimited = true; return false; }
      result[counter]++;
      if (paceMs) Utilities.sleep(paceMs);
    }
    return true;
  };
  run(plan.del, e => e.deleteEvent(), 'deleted', 0) &&
    run(plan.update, u => {
      if (u.recreate) { if (!u.gone) { u.event.deleteEvent(); u.gone = true; } create(u.ev); } else apply(u.ev, u.event);
    }, 'updated', 0) &&
    run(plan.create, create, 'created', CREATE_PACE_MS);
  result.remaining = (plan.del.length - result.deleted) + (plan.update.length - result.updated) + (plan.create.length - result.created);
  return result;
}

/** このアプリが作った予定を範囲内ぶんすべて削除する（手で入れた予定は残る） */
function clearTeacherEvents_(teacherName, from, to, dryRun) {
  checkRange_(from, to);
  const target = getTeacherCalendar_(teacherName);
  const events = ownedEvents_(target.cal, from, to);
  const result = { teacher: teacherName, dryRun: !!dryRun, created: 0, updated: 0, deleted: 0, unchanged: 0, details: [], partial: false, rateLimited: false };
  const t0 = Date.now();
  for (const e of events) {
    if (result.details.length < 300) {
      result.details.push({ action: 'delete', title: e.getTitle(), date: Utilities.formatDate(e.getStartTime(), tz_(), 'yyyy-MM-dd'), start: Utilities.formatDate(e.getStartTime(), tz_(), 'HH:mm'), end: Utilities.formatDate(e.getEndTime(), tz_(), 'HH:mm') });
    }
    if (dryRun) { result.deleted++; continue; }
    if (Date.now() - t0 > SYNC_TIME_BUDGET_MS) { result.partial = true; break; }
    if (!retryOnRateLimit_(() => e.deleteEvent(), t0)) { result.partial = true; result.rateLimited = true; break; }
    result.deleted++;
  }
  return result;
}

/* ================================================================== サンプルデータ */
/*
 * 国語科 4名（野元・守安・平野・北川）の 2026年度 1学期の時間割です。
 * 元の CSV（4/14〜5/15 と 5/25〜7/2）の内容をこのアプリのデータ形式に変換したもので、
 * 動作確認と「こう入力する」という見本を兼ねています。自分の学校のデータに置き換えて使ってください。
 */

/**
 * Seed.js — サンプルデータ
 *
 * 国語科 4名（野元・守安・平野・北川）の 2026年度 1学期の時間割です。
 * 元の CSV（4/14〜5/15 と 5/25〜7/2）の内容を、このアプリのデータ形式に変換したもので、
 * 動作確認と「こう入力する」という見本を兼ねています。自分の学校のデータに置き換えて使ってください。
 */

function sampleTables_() {
  const teachers = ['野元', '守安', '平野', '北川'].map(n => ({ name: n, calendarId: '', note: '', color: '' }));

  const courses = [];
  const ref = {};   // 下の時間割で使う短い名前 → 講座の識別キー（講座ID／クラス／担当教員）
  const add = (token, cls, subject, part, abbr, teacher, eventName, alias) => {
    const id = courseIdOf_(cls, abbr);   // 講座ID = クラス + 略称
    courses.push({ id: id, class: cls, subject: subject, part: part, abbr: abbr, teacher: teacher, eventName: eventName });
    ref[alias || token] = courseKey_(id, cls, teacher);
  };
  ['1-1', '1-2', '1-3', '1-4'].forEach(c => add(c + '現', c, '現代の国語', '', '現', '野元', c + '現'));
  ['1-1', '1-2', '1-3', '1-4'].forEach(c => add(c + '古', c, '言語文化', '古', '古', '守安', c + '言'));
  ['1-1', '1-2', '1-3', '1-4'].forEach(c => add(c + '漢', c, '言語文化', '漢', '漢', '野元', c + '言'));
  ['2-1', '2-2', '2-3', '2-4'].forEach(c => add(c + '論', c, '論理国語', '', '論', '守安', c + '論'));
  add('2sv古', '2sv', '古典探究', '古', '古', '守安', '2sv古');
  add('2sv漢', '2sv', '古典探究', '漢', '漢', '野元', '2sv古');
  ['3-1', '3-2', '3-3', '3-4'].forEach(c => add(c + '論', c, '論理国語', '', '論', '平野', c + '論'));
  add('3選現探', '3選', '現代文探究', '', '現探', '北川', '現探');
  add('3sv古全', '3sv', '古典探究', '全', '古全', '平野', '3sv全');
  add('3sv古文', '3sv', '古典探究', '文', '古文', '野元', '古文');
  // 総探・LHR のように、同じ講座IDが複数のクラス・担当者にまたがるものは「組み合わせ」で区別する
  add('総探', '2-3', '総合的な探究の時間', '', '総探', '守安', '総探', '総探(守安)');
  add('総探', '3年', '総合的な探究の時間', '', '総探', '平野', '総探', '総探(平野)');
  add('LHR', '2-3', 'ロングホームルーム', '', 'LHR', '守安', 'LHR', 'LHR(守安)');

  // 曜日 → 時限 → 講座ID
  const week = {
    '月': { 1: ['2-2論'], 2: ['2-3論'], 3: ['1-4現', '2-4論'], 4: ['1-1漢'], 5: ['2-1論', '3-3論'], 6: ['1-2漢', '3-1論'] },
    '火': { 1: ['1-2現', '3sv古全'], 2: ['3sv古全'], 3: ['1-1現', '3-4論'], 4: ['1-3古', '3-2論'], 5: ['3選現探'], 6: ['2-3論', '3選現探'] },
    '水': { 1: ['1-3現'], 2: ['1-2現'], 3: ['3sv古文', '3選現探'], 4: ['3sv古文', '3選現探'], 5: ['3-3論', '総探(守安)'], 6: ['総探(守安)', '総探(平野)'] },
    '木': { 1: ['2-4論'], 2: ['2-1論'], 3: ['3-4論'], 4: ['1-3漢', '3-1論'], 5: ['1-1古', '2sv漢'], 6: ['1-4漢', '2sv古'] },
    '金': { 1: ['1-4現'], 2: ['1-1現'], 3: ['1-2古', '1-3現'], 4: ['1-4古'], 5: ['2-2論', '3-2論'], 6: ['LHR(守安)'] }
  };
  const base = [];
  Object.keys(week).forEach(wd => {
    Object.keys(week[wd]).forEach(p => {
      week[wd][p].forEach(id => base.push({ weekday: wd, period: Number(p), courseId: ref[id], from: '', to: '' }));
    });
  });

  const terms = [
    { no: 1, from: '2026-04-14', to: '2026-05-15' },
    { no: 2, from: '2026-05-25', to: '2026-07-02' }
  ];

  const days = [
    { date: '2026-04-23', kind: '授業', weekday: '', lastPeriod: 4, note: '午前授業' },
    { date: '2026-04-24', kind: '休業', weekday: '', lastPeriod: '', note: '授業なし' },
    { date: '2026-04-29', kind: '休業', weekday: '', lastPeriod: '', note: '昭和の日' },
    { date: '2026-05-04', kind: '休業', weekday: '', lastPeriod: '', note: 'みどりの日' },
    { date: '2026-05-05', kind: '休業', weekday: '', lastPeriod: '', note: 'こどもの日' },
    { date: '2026-05-06', kind: '休業', weekday: '', lastPeriod: '', note: '振替休日' },
    { date: '2026-06-25', kind: '休業', weekday: '', lastPeriod: '', note: '授業なし' }
  ];

  const times = [['09:00', '09:45'], ['09:55', '10:40'], ['10:50', '11:35'], ['11:45', '12:30'], ['13:20', '14:05'], ['14:15', '15:00'], ['15:10', '15:55']];
  const periods = times.map((t, i) => ({ period: i + 1, start: t[0], end: t[1] }));

  const changes = [];
  const op = (id, date, period, kind, courseId, teacher, note) =>
    changes.push({ id: id, date: date, period: period, op: kind, courseId: ref[courseId], teacher: teacher || '', note: note || '', at: 'サンプル' });
  op('C-0001', '2026-05-07', 3, '削除', '3-4論', '', '前川先生 実用英語3-4');
  op('C-0001', '2026-05-07', 3, '追加', '3-3論', '', '前川先生 実用英語3-4');
  op('C-0002', '2026-06-02', 4, '削除', '1-3古', '', '1-3 古→漢（守安が担当）');
  op('C-0002', '2026-06-02', 4, '追加', '1-3漢', '守安', '1-3 古→漢（守安が担当）');
  op('C-0003', '2026-06-04', 4, '削除', '3-1論', '', '田部先生 政経と交換');
  op('C-0003', '2026-06-02', 7, '追加', '3-1論', '', '田部先生 政経と交換');
  op('C-0004', '2026-06-03', 5, '削除', '3-3論', '', '福田先生 実用数学と交換（3-3売）');
  op('C-0004', '2026-06-04', 3, '削除', '3-4論', '', '福田先生 実用数学と交換（3-3売）');
  op('C-0004', '2026-06-03', 5, '追加', '3-4論', '', '福田先生 実用数学と交換（3-3売）');

  return { teachers: teachers, courses: courses, base: base, terms: terms, days: days, periods: periods, colors: [], marks: [], notes: sampleNotes_().notes, notebody: sampleNotes_().notebody, changes: changes };
}

/** 文字列を n 文字ずつに分ける（絵文字などのサロゲートペアを途中で切らない） */
function splitText_(str, n) {
  const out = [];
  for (let i = 0; i < str.length;) {
    let e = Math.min(i + n, str.length);
    if (e < str.length && str.charCodeAt(e - 1) >= 0xD800 && str.charCodeAt(e - 1) <= 0xDBFF) e--;
    out.push(str.slice(i, e)); i = e;
  }
  return out.length ? out : [''];
}

/** 掲示板のサンプル（付箋2枚）。ブロック: h=見出し p=文章 ul=箇条書き table=表 link=リンク */
function sampleNotes_() {
  const defs = [
    { id: 'Nsample1', title: '定期考査の申し合わせ', color: '#fef9c3', blocks: [
      { t: 'h', text: '作問・実施' },
      { t: 'ul', text: '作問は実施の2週間前までに共有フォルダへ\n共通問題は学年で統一（記述は各担当で採点）\n採点基準は事前に学年で確認する' },
      { t: 'h', text: '日程' },
      { t: 'table', head: true, rows: [['作業', '期限', '担当'], ['原案提出', '考査2週間前', '各担当'], ['相互確認', '考査1週間前', '学年主任'], ['印刷', '考査3日前', '全員']] },
      { t: 'p', text: '詳細は下のリンクを参照してください。' },
      { t: 'link', label: '考査実施要領（例）', url: 'https://example.com/' } ] },
    { id: 'Nsample2', title: 'リンク集・連絡先', color: '#dbeafe', blocks: [
      { t: 'p', text: '年度の初めに確認しておく資料。URL をそのまま書いてもリンクになります: https://example.com/' },
      { t: 'link', label: '教科の共有フォルダ', url: 'https://example.com/folder' },
      { t: 'link', label: '年間指導計画', url: 'https://example.com/plan' } ] }
  ];
  const notes = [], notebody = [];
  defs.forEach((d, i) => {
    notes.push({ id: d.id, title: d.title, color: d.color, order: i + 1, at: 'サンプル' });
    splitText_(JSON.stringify(d.blocks), NOTE_CHUNK).forEach((text, k) => notebody.push({ id: d.id, seq: k + 1, text: text }));
  });
  return { notes: notes, notebody: notebody };
}

/** サンプルデータをシートに書き込む（既存の内容は置き換わる） */
function loadSample_() {
  ensureAllSheets_();
  const T = sampleTables_();
  TABLE_ORDER.forEach(k => { writeTable_(k, sanitizeRows_(k, T[k])); });
}

/* ================================================================== メニュー・ウェブアプリ */

function onOpen() {
  try { getSS_(); } catch (e) { /* 単純トリガーでは保存できないことがある。メニューの初期設定で保存される */ }
  SpreadsheetApp.getUi().createMenu('時間割')
    .addItem('アプリを開く', 'menuOpenApp')
    .addItem('ウェブアプリのURLを表示', 'menuShowUrl')
    .addSeparator()
    .addItem('初期設定（必要なシートを作成）', 'menuSetup')
    .addItem('サンプルデータを読み込む', 'menuLoadSample')
    .addToUi();
}

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle(APP_TITLE)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function menuOpenApp() {
  const html = HtmlService.createHtmlOutputFromFile('Index').setWidth(1280).setHeight(860);
  SpreadsheetApp.getUi().showModelessDialog(html, APP_TITLE);
}

function menuShowUrl() {
  const ui = SpreadsheetApp.getUi();
  let url = '';
  try { url = ScriptApp.getService().getUrl(); } catch (e) { url = ''; }
  ui.alert(APP_TITLE, url
    ? 'ウェブアプリのURL:\n\n' + url
    : 'まだウェブアプリとしてデプロイされていません。\n拡張機能 → Apps Script → デプロイ → 新しいデプロイ → 種類「ウェブアプリ」で公開してください。\n（それまでは「アプリを開く」からも使えます）', ui.ButtonSet.OK);
}

function menuSetup() {
  getSS_(); // ID を保存しておく
  ensureAllSheets_();
  SpreadsheetApp.getUi().alert(APP_TITLE, '必要なシートを作成しました。\n「サンプルデータを読み込む」で見本を入れるか、各シートに自校のデータを入力してください。', SpreadsheetApp.getUi().ButtonSet.OK);
}

function menuLoadSample() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.alert(APP_TITLE, 'サンプルデータ（国語科4名・2026年度1学期）を読み込みます。\n各シートの内容は置き換わります。よろしいですか？', ui.ButtonSet.OK_CANCEL);
  if (r !== ui.Button.OK) return;
  getSS_();
  lockRun_(loadSample_);
  ui.alert(APP_TITLE, 'サンプルデータを読み込みました。', ui.ButtonSet.OK);
}

/* ================================================================== 画面からの API */

/** 起動時に1回だけ呼ばれ、全データを返す。以降の計算・表示はすべて画面側で行う。 */
function api_load() {
  getSS_();
  ensureAllSheets_();
  const tables = {}, problems = [];
  TABLE_ORDER.forEach(k => {
    const def = SCHEMAS[k];
    tables[k] = readTable_(k).map((r, index) => {
      // 必須の欄が空の行（読み込めなかった・手で消した等）は、保存時に弾かれる原因になるので報告する
      const missing = def.cols.filter(c => c.required && (r[c.key] === '' || r[c.key] == null)).map(c => c.label);
      if (missing.length) problems.push({ table: k, sheet: def.sheet, index: index, row: r._row, missing: missing, cells: rowPreview_(def, r) });
      const o = {}; def.cols.forEach(c => { o[c.key] = r[c.key]; });
      return o;
    });
  });
  const schemas = {};
  TABLE_ORDER.forEach(k => {
    schemas[k] = { sheet: SCHEMAS[k].sheet, desc: SCHEMAS[k].desc, cols: SCHEMAS[k].cols.map(c => ({ key: c.key, label: c.label, type: c.type, required: !!c.required, auto: !!c.auto, width: c.width })) };
  });
  let appUrl = '', ssUrl = '';
  try { appUrl = ScriptApp.getService().getUrl() || ''; } catch (e) { appUrl = ''; }
  try { ssUrl = getSS_().getUrl(); } catch (e) { ssUrl = ''; }
  return { title: APP_TITLE, today: todayIso_(), tz: tz_(), appUrl: appUrl, spreadsheetUrl: ssUrl, schemas: schemas, tables: tables, problems: problems };
}

function api_loadSample() {
  lockRun_(loadSample_);
  return api_load();
}

/** テーブルの全行を置き換える。型を整えた行を返す。 */
function api_saveTable(key, rows) {
  if (!SCHEMAS[key]) throw new Error('不明なテーブルです: ' + key);
  return lockRun_(() => {
    const clean = sanitizeRows_(key, rows);
    writeTable_(key, clean);
    return { saved: clean.length, rows: clean };
  });
}

function api_syncPreview(teacher, from, to, events) { return syncTeacher_(teacher, from, to, events, true); }
function api_syncRun(teacher, from, to, events) { return lockRun_(() => syncTeacher_(teacher, from, to, events, false)); }
function api_clearPreview(teacher, from, to) { return clearTeacherEvents_(teacher, from, to, true); }
function api_clearRun(teacher, from, to) { return lockRun_(() => clearTeacherEvents_(teacher, from, to, false)); }
