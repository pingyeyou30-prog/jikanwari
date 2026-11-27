/**
 * Config.js — 定数とシート定義
 *
 * データはすべて、このスクリプトが紐づくスプレッドシートのシートに保存されます。
 * シートは手で編集しても、ウェブアプリの「マスタ」タブから編集しても構いません。
 */

const APP_TITLE = '授業時間割マネージャー';

/** Googleカレンダーの予定に付ける目印（この目印が付いた予定だけを同期・削除の対象にする） */
const TAG_KEY = 'jikanwari';

const WEEKDAY_CHARS = ['日', '月', '火', '水', '木', '金', '土'];
const DAY_KINDS = ['休業', '授業'];
/** 変更シートの「操作」列の表示名 */
const OP_LABELS = { cancel: '削除', add: '追加' };

/** 1回の API で扱える日付範囲の上限（日） */
const MAX_RANGE_DAYS = 400;

/** 変更された授業につけるカレンダーの色（CalendarApp.EventColor.ORANGE = '6'） */
const CHANGED_COLOR_ID = '6';

/**
 * 各シートの定義。
 *   type: text | int | date | time | weekday | daykind | op | ref:<table>
 *   ※ 列の順序を入れ替えても、見出し（label）で列を探すので動作します。
 */
const SCHEMAS = {
  teachers: {
    sheet: '教員',
    desc: '担当者の一覧。カレンダーIDを入れると、その人の授業をGoogleカレンダーに登録できます。',
    cols: [
      { key: 'name', label: '氏名', type: 'text', required: true, width: 110 },
      { key: 'calendarId', label: 'カレンダーID', type: 'text', width: 320 },
      { key: 'note', label: '備考', type: 'text', width: 200 }
    ]
  },
  courses: {
    sheet: '講座',
    desc: 'クラス × 科目（区分）の単位。授業時数はこの単位で数えます。',
    cols: [
      { key: 'id', label: '講座ID', type: 'text', required: true, width: 100 },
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
    desc: '毎週くり返す時間割。1行 = 週1コマ。有効開始/有効終了を入れると学期ごとに切り替えられます。',
    cols: [
      { key: 'weekday', label: '曜日', type: 'weekday', required: true, width: 60 },
      { key: 'period', label: '時限', type: 'int', required: true, width: 60 },
      { key: 'courseId', label: '講座ID', type: 'ref:courses', required: true, width: 110 },
      { key: 'from', label: '有効開始', type: 'date', width: 110 },
      { key: 'to', label: '有効終了', type: 'date', width: 110 }
    ]
  },
  terms: {
    sheet: '期間',
    desc: '授業時数を数える単位（考査から考査までなど）。授業は期間内の平日にだけ行われます。',
    cols: [
      { key: 'name', label: '期間名', type: 'text', required: true, width: 140 },
      { key: 'from', label: '開始日', type: 'date', required: true, width: 110 },
      { key: 'to', label: '終了日', type: 'date', required: true, width: 110 }
    ]
  },
  days: {
    sheet: '日程',
    desc: '休業日・行事日・振替授業日・午前授業などの例外。区分「休業」はその日の授業なし、「授業」は土曜授業や曜日振替、最終時限（午前授業）に使います。',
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
  changes: {
    sheet: '変更',
    desc: '時間割の変更記録。1行 = 授業1コマの「削除」または「追加」。交換は削除＋追加の組で記録されます（変更IDが同じ行が1組）。',
    cols: [
      { key: 'id', label: '変更ID', type: 'text', required: true, width: 110 },
      { key: 'date', label: '日付', type: 'date', required: true, width: 110 },
      { key: 'period', label: '時限', type: 'int', required: true, width: 60 },
      { key: 'op', label: '操作', type: 'op', required: true, width: 70 },
      { key: 'courseId', label: '講座ID', type: 'ref:courses', required: true, width: 110 },
      { key: 'teacher', label: '担当教員', type: 'ref:teachers', width: 100 },
      { key: 'note', label: '備考', type: 'text', width: 260 },
      { key: 'at', label: '登録日時', type: 'text', width: 140 }
    ]
  }
};

const TABLE_ORDER = ['teachers', 'courses', 'base', 'terms', 'days', 'periods', 'changes'];

/**
 * Engine.js — 時間割の展開・集計・変更の適用・競合検出（純粋ロジック）
 *
 * Google の API には一切依存しません（Node でそのままテストできます）。
 * 日付はすべて 'YYYY-MM-DD' の文字列、時刻は 'HH:mm' の文字列で扱います。
 *
 * 考え方:
 *   基本時間割（毎週のくり返し） × 学校の日程（期間・休業日） → 日ごとの授業コマに展開
 *   → 変更（削除/追加）を登録順に適用 → これが「実際の時間割」
 */

/* ------------------------------------------------------------------ 日付ユーティリティ */

function pad2_(n) { return (n < 10 ? '0' : '') + n; }

function isoToDays_(iso) {
  const p = iso.split('-');
  return Math.round(Date.UTC(+p[0], +p[1] - 1, +p[2]) / 86400000);
}
function daysToIso_(n) {
  const d = new Date(n * 86400000);
  return d.getUTCFullYear() + '-' + pad2_(d.getUTCMonth() + 1) + '-' + pad2_(d.getUTCDate());
}
/** 実在する日付の 'YYYY-MM-DD' かどうか */
function isIso_(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  return daysToIso_(isoToDays_(s)) === s;
}
function addDays_(iso, n) { return daysToIso_(isoToDays_(iso) + n); }
function weekdayOf_(iso) { return new Date(isoToDays_(iso) * 86400000).getUTCDay(); }
function mondayOf_(iso) { const w = weekdayOf_(iso); return addDays_(iso, w === 0 ? -6 : 1 - w); }
function eachDate_(from, to) {
  const out = [];
  if (!isIso_(from) || !isIso_(to)) return out;
  const a = isoToDays_(from), b = isoToDays_(to);
  for (let i = a; i <= b && out.length <= MAX_RANGE_DAYS * 3; i++) out.push(daysToIso_(i));
  return out;
}
/** 'M/D(曜)' */
function fmtMD_(iso) {
  const p = iso.split('-');
  return (+p[1]) + '/' + (+p[2]) + '(' + WEEKDAY_CHARS[weekdayOf_(iso)] + ')';
}
function toMinutes_(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm || '');
  return m ? (+m[1]) * 60 + (+m[2]) : null;
}
function overlaps_(aFrom, aTo, bFrom, bTo) {
  return (aFrom || '0000-00-00') <= (bTo || '9999-99-99') && (bFrom || '0000-00-00') <= (aTo || '9999-99-99');
}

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

/**
 * シートの行（文字列・数値に正規化済み）から、エンジンが使う形に変換する。
 * T: { teachers, courses, base, terms, days, periods, changes } それぞれ行オブジェクトの配列
 */
function toMasters_(T) {
  T = T || {};
  const num = v => (v === '' || v == null || isNaN(Number(v))) ? null : Number(v);
  const m = {
    teachers: (T.teachers || []).filter(r => r.name).map(r => ({
      name: String(r.name), calendarId: r.calendarId || '', note: r.note || '', row: r._row || 0
    })),
    courses: (T.courses || []).filter(r => r.id).map(r => {
      const cls = r.class || '';
      const abbr = r.abbr || r.part || r.subject || '';
      return {
        id: String(r.id), class: cls, subject: r.subject || '', part: r.part || '', abbr: abbr,
        teacher: r.teacher || '', eventName: r.eventName || '',
        label: r.eventName || (cls + abbr) || String(r.id), row: r._row || 0
      };
    }),
    base: (T.base || []).filter(r => r.weekday || r.courseId).map(r => ({
      weekday: WEEKDAY_CHARS.indexOf(normWeekday_(r.weekday)),
      weekdayRaw: r.weekday, period: num(r.period), courseId: r.courseId || '',
      from: r.from || '', to: r.to || '', row: r._row || 0
    })),
    terms: (T.terms || []).filter(r => r.name || r.from || r.to).map(r => ({
      name: String(r.name || ''), from: r.from || '', to: r.to || '', row: r._row || 0
    })),
    days: (T.days || []).filter(r => r.date).map(r => {
      const wd = normWeekday_(r.weekday);
      return {
        date: r.date, kind: normDayKind_(r.kind),
        weekday: wd === '' ? null : WEEKDAY_CHARS.indexOf(wd), weekdayRaw: r.weekday,
        lastPeriod: num(r.lastPeriod), note: r.note || '', row: r._row || 0
      };
    }),
    periods: (T.periods || []).filter(r => r.period !== '' && r.period != null).map(r => ({
      period: num(r.period), start: r.start || '', end: r.end || '', row: r._row || 0
    })),
    changes: (T.changes || []).filter(r => r.id || r.date || r.courseId).map(r => ({
      id: String(r.id || ''), date: r.date || '', period: num(r.period), op: normOp_(r.op), opRaw: r.op,
      courseId: r.courseId || '', teacher: r.teacher || '', note: r.note || '', at: r.at || '', row: r._row || 0
    }))
  };
  return m;
}

/* ------------------------------------------------------------------ コンテキスト */

function buildCtx_(m) {
  const ctx = {
    m: m, courseById: {}, teacherByName: {}, baseByWd: {}, dayByDate: {}, periodByNo: {},
    terms: (m.terms || []).filter(t => isIso_(t.from) && isIso_(t.to) && t.from <= t.to)
  };
  m.courses.forEach(c => { if (!(c.id in ctx.courseById)) ctx.courseById[c.id] = c; });
  m.teachers.forEach(t => { ctx.teacherByName[t.name] = t; });
  m.base.forEach(b => {
    if (b.weekday < 0 || b.period == null || !ctx.courseById[b.courseId]) return;
    (ctx.baseByWd[b.weekday] = ctx.baseByWd[b.weekday] || []).push(b);
  });
  m.days.forEach(d => { if (isIso_(d.date)) ctx.dayByDate[d.date] = d; });
  m.periods.forEach(p => { if (p.period != null) ctx.periodByNo[p.period] = p; });
  return ctx;
}

/** その日に授業があるか。期間外・週末・休業日は授業なし。 */
function dayStatus_(ctx, iso) {
  const wd = weekdayOf_(iso);
  const d = ctx.dayByDate[iso];
  const inTerm = ctx.terms.length === 0 || ctx.terms.some(t => iso >= t.from && iso <= t.to);
  const st = { date: iso, wd: wd, usedWd: wd, isClassDay: false, reason: '', note: d ? d.note : '', lastPeriod: null };
  if (d && d.kind === '休業') {
    st.reason = d.note || '休業';
  } else if (d && d.kind === '授業') {
    st.isClassDay = true;
    if (d.weekday != null && d.weekday >= 0) st.usedWd = d.weekday;
    if (d.lastPeriod) st.lastPeriod = d.lastPeriod;
  } else if (!inTerm) {
    st.reason = '期間外';
  } else if (wd === 0 || wd === 6) {
    st.reason = '週末';
  } else {
    st.isClassDay = true;
  }
  if (d && d.kind === '授業' && d.note) st.reason = d.note;
  return st;
}

/* ------------------------------------------------------------------ 展開 */

function makeLesson_(ctx, date, period, course, teacher, source, op) {
  const p = ctx.periodByNo[period];
  return {
    id: date + '|' + period + '|' + course.id,
    date: date, wd: weekdayOf_(date), period: period,
    courseId: course.id, class: course.class, subject: course.subject, part: course.part,
    abbr: course.abbr, label: course.label, teacher: teacher || course.teacher,
    source: source, changeId: op ? op.id : '', note: op ? op.note : '',
    start: p ? p.start : '', end: p ? p.end : ''
  };
}

function cmpLesson_(a, b) {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  if (a.period !== b.period) return a.period - b.period;
  if (a.class !== b.class) return a.class < b.class ? -1 : 1;
  return a.courseId < b.courseId ? -1 : (a.courseId > b.courseId ? 1 : 0);
}

/**
 * 期間 [from, to] の授業を展開する。
 *   opts.noChanges = true で変更を適用しない（基本時間割どおりの姿）
 * 戻り値: { lessons, cancelled, unapplied, days }
 *   cancelled … 変更で削除された授業（表示用）
 *   unapplied … 適用できなかった変更（該当する授業がない等）
 */
function expand_(ctx, from, to, opts) {
  opts = opts || {};
  const lessons = [], cancelled = [], unapplied = [], days = {};

  eachDate_(from, to).forEach(iso => {
    const st = dayStatus_(ctx, iso);
    days[iso] = st;
    if (!st.isClassDay) return;
    (ctx.baseByWd[st.usedWd] || []).forEach(b => {
      if (b.from && iso < b.from) return;
      if (b.to && iso > b.to) return;
      if (st.lastPeriod && b.period > st.lastPeriod) return;
      lessons.push(makeLesson_(ctx, iso, b.period, ctx.courseById[b.courseId], '', 'base', null));
    });
  });

  if (!opts.noChanges) {
    ctx.m.changes.forEach(op => {
      if (!isIso_(op.date) || op.date < from || op.date > to) return;
      const bad = reason => unapplied.push({ changeId: op.id, row: op.row, date: op.date, period: op.period, op: op.op, courseId: op.courseId, reason: reason });
      if (!op.op) return bad('操作が「削除」「追加」のどちらでもありません');
      if (op.period == null) return bad('時限が正しくありません');
      const course = ctx.courseById[op.courseId];
      if (!course) return bad('講座ID「' + op.courseId + '」が講座シートにありません');
      if (op.op === 'cancel') {
        const i = lessons.findIndex(l => l.date === op.date && l.period === op.period && l.courseId === op.courseId);
        if (i < 0) return bad('削除する授業がありません（' + fmtMD_(op.date) + op.period + '限 ' + course.label + '）');
        const removed = lessons.splice(i, 1)[0];
        cancelled.push(Object.assign({}, removed, { changeId: op.id, note: op.note }));
      } else {
        lessons.push(makeLesson_(ctx, op.date, op.period, course, op.teacher, 'add', op));
      }
    });
  }
  lessons.sort(cmpLesson_);
  cancelled.sort(cmpLesson_);
  return { lessons: lessons, cancelled: cancelled, unapplied: unapplied, days: days };
}

/* ------------------------------------------------------------------ 競合検出 */

/** 同じ日・同じ時限に、同じ教員またはクラスが複数の授業に入っていないか */
function findConflicts_(lessons) {
  const groups = {};
  lessons.forEach(l => {
    if (l.teacher) (groups['t|' + l.date + '|' + l.period + '|' + l.teacher] = groups['t|' + l.date + '|' + l.period + '|' + l.teacher] || []).push(l);
    if (l.class) (groups['c|' + l.date + '|' + l.period + '|' + l.class] = groups['c|' + l.date + '|' + l.period + '|' + l.class] || []).push(l);
  });
  const out = [];
  Object.keys(groups).forEach(k => {
    const g = groups[k];
    if (g.length < 2) return;
    const p = k.split('|');
    out.push({
      key: k, type: p[0] === 't' ? 'teacher' : 'class', date: p[1], period: +p[2], who: p[3],
      message: (p[0] === 't' ? p[3] + ' 先生が' : p[3] + ' に') + fmtMD_(p[1]) + p[2] + '限で重複: ' + g.map(l => l.label).join(' / '),
      lessonIds: g.map(l => l.id)
    });
  });
  out.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.period - b.period);
  return out;
}

/**
 * 変更（ops）を登録したらどうなるかを試算する。
 * 戻り値: { conflicts: 新たに発生する重複, unapplied: 適用できない操作 }
 */
function previewOps_(ctx, ops) {
  const dates = ops.map(o => o.date).filter(isIso_).sort();
  if (!dates.length) return { conflicts: [], unapplied: [{ reason: '日付が正しくありません' }] };
  const from = dates[0], to = dates[dates.length - 1];
  const before = expand_(ctx, from, to);
  const beforeKeys = {};
  findConflicts_(before.lessons).forEach(c => { beforeKeys[c.key] = true; });
  const tagged = ops.map((o, i) => ({
    id: '(試算)', date: o.date, period: Number(o.period), op: normOp_(o.op), opRaw: o.op,
    courseId: o.courseId, teacher: o.teacher || '', note: o.note || '', at: '', row: 1e9 + i
  }));
  const m2 = Object.assign({}, ctx.m, { changes: ctx.m.changes.concat(tagged) });
  const ctx2 = buildCtx_(m2);
  const after = expand_(ctx2, from, to);
  return {
    conflicts: findConflicts_(after.lessons).filter(c => !beforeKeys[c.key]),
    unapplied: after.unapplied.filter(u => u.changeId === '(試算)'),
    lessons: after.lessons.filter(l => l.changeId === '(試算)')
  };
}

/* ------------------------------------------------------------------ 授業時数の集計 */

/**
 * 期間 [from, to] の授業時数を、講座・科目・教員・クラスごとに数える。
 *   count … 実際（変更を反映）  base … 基本時間割どおりなら  delta … 変更による増減
 * 講座の entries は「第N回 → 日付」の一覧（同じ日に連続する授業は1行にまとめ、periods に時限を入れる）。
 */
function countRange_(ctx, from, to) {
  const act = expand_(ctx, from, to);
  const base = expand_(ctx, from, to, { noChanges: true });

  const courses = ctx.m.courses.map(c => ({
    courseId: c.id, label: c.label, class: c.class, subject: c.subject, part: c.part, abbr: c.abbr,
    teacher: c.teacher, count: 0, base: 0, delta: 0, days: 0, entries: [], teachers: {}
  }));
  const byId = {};
  courses.forEach(c => { if (!(c.courseId in byId)) byId[c.courseId] = c; });

  act.lessons.forEach(l => {
    const c = byId[l.courseId]; if (!c) return;
    c.count++;
    c.teachers[l.teacher] = (c.teachers[l.teacher] || 0) + 1;
    const last = c.entries[c.entries.length - 1];
    if (last && last.date === l.date) {
      last.periods.push(l.period);
      if (l.source === 'add') last.changed = true;
    } else {
      c.entries.push({ date: l.date, text: fmtMD_(l.date), periods: [l.period], abbr: l.abbr, changed: l.source === 'add', note: l.note });
    }
  });
  courses.forEach(c => { c.days = c.entries.length; });
  base.lessons.forEach(l => { const c = byId[l.courseId]; if (c) c.base++; });
  courses.forEach(c => { c.delta = c.count - c.base; });

  const agg = (keyFn, order) => {
    const map = {}, list = [];
    const get = k => {
      if (!map[k]) { map[k] = { name: k, count: 0, base: 0, delta: 0, bySubject: {} }; list.push(map[k]); }
      return map[k];
    };
    (order || []).forEach(get);
    act.lessons.forEach(l => { const a = get(keyFn(l)); a.count++; a.bySubject[l.subject] = (a.bySubject[l.subject] || 0) + 1; });
    base.lessons.forEach(l => { get(keyFn(l)).base++; });
    list.forEach(a => { a.delta = a.count - a.base; });
    return list;
  };
  const uniq = arr => arr.filter((v, i) => arr.indexOf(v) === i);

  return {
    from: from, to: to,
    total: act.lessons.length, baseTotal: base.lessons.length,
    teachingDays: Object.keys(act.days).filter(d => act.days[d].isClassDay).length,
    courses: courses,
    subjects: agg(l => l.subject, uniq(ctx.m.courses.map(c => c.subject))),
    teachers: agg(l => l.teacher || '(未設定)', ctx.m.teachers.map(t => t.name)),
    classes: agg(l => l.class || '(クラスなし)', uniq(ctx.m.courses.map(c => c.class || '(クラスなし)'))),
    unapplied: act.unapplied
  };
}

/** 教員ごとの週あたりコマ数（基本時間割から） */
function weeklyHours_(m) {
  const byCourse = {};
  m.courses.forEach(c => { byCourse[c.id] = c; });
  const out = {};
  m.base.forEach(b => {
    const c = byCourse[b.courseId];
    if (c && c.teacher && b.weekday >= 0 && b.period != null) out[c.teacher] = (out[c.teacher] || 0) + 1;
  });
  return out;
}

/* ------------------------------------------------------------------ マスタの検証 */

function validateMasters_(m) {
  const issues = [];
  const add = (level, table, row, message) => issues.push({ level: level, table: table, row: row || null, message: message });
  const ctx = buildCtx_(m);

  const seenT = {};
  m.teachers.forEach(t => {
    if (seenT[t.name]) add('error', 'teachers', t.row, '教員「' + t.name + '」が重複しています');
    seenT[t.name] = true;
  });

  const seenC = {};
  m.courses.forEach(c => {
    if (seenC[c.id]) add('error', 'courses', c.row, '講座ID「' + c.id + '」が重複しています');
    seenC[c.id] = true;
    if (!c.teacher) add('warn', 'courses', c.row, '講座「' + c.id + '」の担当教員が未設定です');
    else if (!seenT[c.teacher]) add('warn', 'courses', c.row, '講座「' + c.id + '」の担当教員「' + c.teacher + '」が教員シートにありません');
  });

  const periodSeen = {};
  m.periods.forEach(p => {
    if (p.period == null) return add('error', 'periods', p.row, '時限が数字ではありません');
    if (periodSeen[p.period]) add('error', 'periods', p.row, '時限 ' + p.period + ' が重複しています');
    periodSeen[p.period] = true;
    const a = toMinutes_(p.start), b = toMinutes_(p.end);
    if (a == null || b == null) add('error', 'periods', p.row, '時限 ' + p.period + ' の時刻が「HH:mm」形式ではありません');
    else if (b <= a) add('error', 'periods', p.row, '時限 ' + p.period + ' の終了が開始より前です');
  });

  m.terms.forEach((t, i) => {
    if (!isIso_(t.from) || !isIso_(t.to)) return add('error', 'terms', t.row, '期間「' + t.name + '」の日付が正しくありません');
    if (t.from > t.to) return add('error', 'terms', t.row, '期間「' + t.name + '」の開始日が終了日より後です');
    m.terms.slice(i + 1).forEach(u => {
      if (isIso_(u.from) && isIso_(u.to) && overlaps_(t.from, t.to, u.from, u.to)) add('warn', 'terms', u.row, '期間「' + t.name + '」と「' + u.name + '」が重なっています');
    });
  });

  m.days.forEach(d => {
    if (!isIso_(d.date)) return add('error', 'days', d.row, '日程の日付が正しくありません: ' + d.date);
    if (d.kind !== '休業' && d.kind !== '授業') add('error', 'days', d.row, fmtMD_(d.date) + ' の区分は「休業」か「授業」にしてください');
    if (d.weekdayRaw && (d.weekday == null || d.weekday < 0)) add('error', 'days', d.row, fmtMD_(d.date) + ' の曜日振替が正しくありません');
  });

  m.base.forEach(b => {
    if (b.weekday < 0) return add('error', 'base', b.row, '基本時間割の曜日が正しくありません: ' + (b.weekdayRaw || '(空)'));
    if (b.period == null) return add('error', 'base', b.row, '基本時間割の時限が数字ではありません');
    if (!ctx.courseById[b.courseId]) return add('error', 'base', b.row, '基本時間割の講座ID「' + b.courseId + '」が講座シートにありません');
    if (!ctx.periodByNo[b.period]) add('warn', 'base', b.row, WEEKDAY_CHARS[b.weekday] + b.period + '限が時限シートにありません（カレンダー登録できません）');
    if ((b.from && !isIso_(b.from)) || (b.to && !isIso_(b.to))) add('error', 'base', b.row, '基本時間割の有効期間の日付が正しくありません');
  });
  // 基本時間割での二重登録（同じ曜日・時限に同じ教員/クラス）
  const slots = {};
  m.base.forEach(b => {
    const c = ctx.courseById[b.courseId];
    if (!c || b.weekday < 0 || b.period == null) return;
    (slots[b.weekday + '|' + b.period] = slots[b.weekday + '|' + b.period] || []).push({ b: b, c: c });
  });
  Object.keys(slots).forEach(k => {
    const g = slots[k], p = k.split('|');
    for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) {
      const A = g[i], B = g[j];
      if (!overlaps_(A.b.from, A.b.to, B.b.from, B.b.to)) continue;
      const where = WEEKDAY_CHARS[+p[0]] + p[1] + '限';
      if (A.c.teacher && A.c.teacher === B.c.teacher) add('warn', 'base', B.b.row, where + ': ' + A.c.teacher + ' 先生に「' + A.c.label + '」と「' + B.c.label + '」が重なっています');
      if (A.c.class && A.c.class === B.c.class) add('warn', 'base', B.b.row, where + ': クラス ' + A.c.class + ' に「' + A.c.label + '」と「' + B.c.label + '」が重なっています');
    }
  });

  // 変更の整合（適用できない変更）
  const cd = m.changes.map(c => c.date).filter(isIso_).sort();
  m.changes.forEach(c => {
    if (!c.id) add('warn', 'changes', c.row, '変更IDが空の行があります');
    if (!isIso_(c.date)) add('error', 'changes', c.row, '変更の日付が正しくありません: ' + c.date);
  });
  if (cd.length) {
    expand_(ctx, cd[0], cd[cd.length - 1]).unapplied.forEach(u => add('error', 'changes', u.row, '適用できない変更: ' + u.reason));
  }
  return issues;
}

/* ------------------------------------------------------------------ カレンダー用イベント */

function hash_(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
  return (h >>> 0).toString(16);
}

/**
 * 教員 teacher の授業を、カレンダーに登録する予定の一覧にする。
 *   opts.merge = true … 連続する同じ講座の授業（休み時間のみを挟む）を1つの予定にまとめる
 */
function buildEvents_(ctx, teacher, from, to, opts) {
  opts = opts || {};
  const mine = expand_(ctx, from, to).lessons.filter(l => l.teacher === teacher);
  const skipped = [], raw = [];
  let cur = null;
  mine.forEach(l => {
    if (toMinutes_(l.start) == null || toMinutes_(l.end) == null) {
      skipped.push({ date: l.date, period: l.period, label: l.label, reason: '時限' + l.period + 'の時刻が未設定' });
      return;
    }
    const gap = cur ? toMinutes_(l.start) - toMinutes_(cur.end) : 0;
    if (opts.merge && cur && cur.date === l.date && cur.courseId === l.courseId && cur.lastPeriod + 1 === l.period && gap >= 0 && gap <= 15) {
      cur.end = l.end; cur.lastPeriod = l.period; cur.periods.push(l.period);
      if (l.source === 'add') cur.changed = true;
      if (l.note && cur.notes.indexOf(l.note) < 0) cur.notes.push(l.note);
    } else {
      cur = {
        date: l.date, courseId: l.courseId, label: l.label, class: l.class, subject: l.subject, part: l.part,
        start: l.start, end: l.end, periods: [l.period], lastPeriod: l.period,
        changed: l.source === 'add', notes: l.note ? [l.note] : []
      };
      raw.push(cur);
    }
  });
  const events = raw.map(e => {
    const per = e.periods.length > 1 ? e.periods[0] + '〜' + e.periods[e.periods.length - 1] + '限' : e.periods[0] + '限';
    const lines = [
      '科目: ' + e.subject + (e.part ? '（' + e.part + '）' : ''),
      e.class ? 'クラス: ' + e.class : '',
      '時限: ' + per + '（' + e.start + '〜' + e.end + '）'
    ];
    if (e.changed || e.notes.length) lines.push('【時間割変更】' + (e.notes.join(' / ') || '変更あり'));
    lines.push('', '※「' + APP_TITLE + '」が自動作成した予定です');
    const description = lines.filter((x, i) => x !== '' || i > 0).join('\n');
    const colorId = e.changed ? CHANGED_COLOR_ID : '';
    return {
      key: e.date + '|' + e.courseId + '|' + e.periods[0],
      title: e.label, date: e.date, start: e.start, end: e.end, periods: e.periods,
      description: description, colorId: colorId, changed: e.changed,
      sig: hash_([e.label, e.date, e.start, e.end, description, colorId].join('\u0001'))
    };
  });
  return { events: events, skipped: skipped };
}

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

/**
 * Calendar.js — 教員ごとの Google カレンダーへの授業登録
 *
 * 作成した予定には非公開のタグ（TAG_KEY）を付けます。同期のたびに
 *   「あるべき予定」と「タグ付きの既存予定」を突き合わせ、足りない分を作成・
 *   ずれた分を更新・不要になった分（授業が交換で消えた等）を削除します。
 * タグのない予定（本人が手で入れた予定）には一切触れません。何度実行しても重複しません。
 */

/** 1回の実行で許す最長時間（Apps Script の上限 6 分に余裕を持たせる） */
const SYNC_TIME_BUDGET_MS = 270000;

function getTeacherCalendar_(m, teacherName) {
  const t = m.teachers.find(x => x.name === teacherName);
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

/**
 * 同期する。opts: { merge: bool, dryRun: bool }
 * 戻り値: { teacher, created, updated, deleted, unchanged, skipped, details, partial }
 */
function syncTeacher_(teacherName, from, to, opts) {
  opts = opts || {};
  if (!isIso_(from) || !isIso_(to) || from > to) throw new Error('日付の範囲が正しくありません');
  if (isoToDays_(to) - isoToDays_(from) > MAX_RANGE_DAYS) throw new Error('範囲が長すぎます（' + MAX_RANGE_DAYS + '日以内）');
  const m = loadMasters_();
  const ctx = buildCtx_(m);
  const target = getTeacherCalendar_(m, teacherName);
  const built = buildEvents_(ctx, teacherName, from, to, { merge: opts.merge !== false });

  const existing = ownedEvents_(target.cal, from, to);
  const byKey = {}, dupes = [];
  existing.forEach(e => {
    const k = e.getTag(TAG_KEY + '_key') || '';
    if (byKey[k]) dupes.push(e); else byKey[k] = e;
  });

  const plan = { create: [], update: [], del: [], same: 0 };
  const wanted = {};
  built.events.forEach(ev => {
    wanted[ev.key] = true;
    const cur = byKey[ev.key];
    if (!cur) plan.create.push(ev);
    else if (cur.getTag(TAG_KEY + '_sig') !== ev.sig) {
      // 色付き（変更あり）→ 通常色 には setColor で戻せないため、作り直す
      plan.update.push({ ev: ev, event: cur, recreate: cur.getTag(TAG_KEY + '_chg') === '1' && !ev.changed });
    }
    else plan.same++;
  });
  Object.keys(byKey).forEach(k => { if (!wanted[k]) plan.del.push(byKey[k]); });
  dupes.forEach(e => plan.del.push(e));

  const details = [];
  const detail = (action, title, date, start, end) => { if (details.length < 300) details.push({ action: action, title: title, date: date, start: start, end: end }); };
  plan.create.forEach(ev => detail('create', ev.title, ev.date, ev.start, ev.end));
  plan.update.forEach(u => detail('update', u.ev.title, u.ev.date, u.ev.start, u.ev.end));
  plan.del.forEach(e => detail('delete', e.getTitle(), Utilities.formatDate(e.getStartTime(), tz_(), 'yyyy-MM-dd'), Utilities.formatDate(e.getStartTime(), tz_(), 'HH:mm'), Utilities.formatDate(e.getEndTime(), tz_(), 'HH:mm')));

  const result = {
    teacher: teacherName, calendarId: target.teacher.calendarId, dryRun: !!opts.dryRun,
    created: 0, updated: 0, deleted: 0, unchanged: plan.same, skipped: built.skipped, details: details, partial: false,
    planned: { create: plan.create.length, update: plan.update.length, del: plan.del.length }
  };
  if (opts.dryRun) {
    result.created = plan.create.length; result.updated = plan.update.length; result.deleted = plan.del.length;
    return result;
  }

  const t0 = Date.now();
  const out = () => Date.now() - t0 > SYNC_TIME_BUDGET_MS;
  const create = ev => {
    const event = target.cal.createEvent(ev.title, toDateTime_(ev.date, ev.start), toDateTime_(ev.date, ev.end), { description: ev.description });
    if (ev.colorId) event.setColor(ev.colorId);
    event.setTag(TAG_KEY, '1');
    event.setTag(TAG_KEY + '_key', ev.key);
    event.setTag(TAG_KEY + '_sig', ev.sig);
    event.setTag(TAG_KEY + '_chg', ev.changed ? '1' : '0');
  };
  const apply = (ev, event) => {
    event.setTitle(ev.title);
    event.setTime(toDateTime_(ev.date, ev.start), toDateTime_(ev.date, ev.end));
    event.setDescription(ev.description);
    if (ev.colorId) event.setColor(ev.colorId);
    event.setTag(TAG_KEY + '_sig', ev.sig);
    event.setTag(TAG_KEY + '_chg', ev.changed ? '1' : '0');
  };
  for (const e of plan.del) {
    if (out()) { result.partial = true; break; }
    e.deleteEvent(); result.deleted++;
  }
  for (const u of plan.update) {
    if (out()) { result.partial = true; break; }
    if (u.recreate) { u.event.deleteEvent(); create(u.ev); } else apply(u.ev, u.event);
    result.updated++;
  }
  for (const ev of plan.create) {
    if (out()) { result.partial = true; break; }
    create(ev); result.created++;
  }
  return result;
}

/** このアプリが作った予定を範囲内ぶんすべて削除する（手で入れた予定は残る） */
function clearTeacherEvents_(teacherName, from, to, opts) {
  opts = opts || {};
  if (!isIso_(from) || !isIso_(to) || from > to) throw new Error('日付の範囲が正しくありません');
  const m = loadMasters_();
  const target = getTeacherCalendar_(m, teacherName);
  const events = ownedEvents_(target.cal, from, to);
  const result = { teacher: teacherName, dryRun: !!opts.dryRun, created: 0, updated: 0, deleted: 0, unchanged: 0, skipped: [], details: [], partial: false };
  const t0 = Date.now();
  for (const e of events) {
    if (result.details.length < 300) {
      result.details.push({ action: 'delete', title: e.getTitle(), date: Utilities.formatDate(e.getStartTime(), tz_(), 'yyyy-MM-dd'), start: Utilities.formatDate(e.getStartTime(), tz_(), 'HH:mm'), end: Utilities.formatDate(e.getEndTime(), tz_(), 'HH:mm') });
    }
    if (opts.dryRun) { result.deleted++; continue; }
    if (Date.now() - t0 > SYNC_TIME_BUDGET_MS) { result.partial = true; break; }
    e.deleteEvent(); result.deleted++;
  }
  return result;
}

/**
 * Export.js — 期間の集計と時間割を、元の CSV と同じ並びでシートに書き出す
 *
 *   上段: 講座ごとの「第N回 → 日付」の一覧（先頭に授業時数）
 *   下段: 日付 × 時限 のクラス別・教員別の時間割（変更の備考つき）
 */

function exportSheetName_(name) {
  return ('出力_' + String(name || '').replace(/[\[\]\*\?\/\\:]/g, '_')).slice(0, 90);
}

/** 書き出す行列（シートに触らない部分。テストしやすいよう分離） */
function buildExportGrid_(ctx, from, to) {
  const m = ctx.m;
  const counts = countRange_(ctx, from, to);
  const act = expand_(ctx, from, to);

  // ---- 上段
  const courses = counts.courses.filter(c => c.count > 0 || c.base > 0);
  const maxEntries = courses.reduce((a, c) => Math.max(a, c.entries.length), 0);
  const top = [];
  top.push(['', '', ''].concat(courses.map(c => c.abbr)));
  top.push(['', '', ''].concat(courses.map(c => c.subject)));
  top.push(['', '', ''].concat(courses.map(c => c.class)));
  top.push(['', '', '授業時数'].concat(courses.map(c => c.count)));
  top.push(['', '', '基本時間割との差'].concat(courses.map(c => c.delta === 0 ? '' : (c.delta > 0 ? '+' + c.delta : String(c.delta)))));
  for (let i = 0; i < maxEntries; i++) {
    top.push(['', '', '第' + (i + 1) + '回'].concat(courses.map(c => {
      const e = c.entries[i];
      if (!e) return '';
      const times = e.periods.length > 1 ? ' ×' + e.periods.length : '';
      return e.text + c.abbr + times + (e.changed ? ' ★' : '');
    })));
  }

  // ---- 下段
  const classes = [], teachers = m.teachers.map(t => t.name);
  m.courses.forEach(c => { if (c.class && classes.indexOf(c.class) < 0) classes.push(c.class); });
  act.lessons.forEach(l => { if (l.teacher && teachers.indexOf(l.teacher) < 0) teachers.push(l.teacher); });
  const periodNos = m.periods.map(p => p.period).sort((a, b) => a - b);

  const noteAt = {};   // 日付|時限 → 備考
  const addNote = (l) => { if (l.note) { const k = l.date + '|' + l.period; (noteAt[k] = noteAt[k] || []); if (noteAt[k].indexOf(l.note) < 0) noteAt[k].push(l.note); } };
  act.lessons.forEach(addNote);
  act.cancelled.forEach(addNote);

  const header = ['日付', '曜日', '時限', '時間'].concat(classes, teachers.map(t => t + '（教員）'), ['変更の備考']);
  const lower = [header];
  Object.keys(act.days).sort().forEach(iso => {
    const st = act.days[iso];
    const dayLessons = act.lessons.filter(l => l.date === iso);
    if (!st.isClassDay && !dayLessons.length) return;
    const maxP = dayLessons.reduce((a, l) => Math.max(a, l.period), 0);
    let bp = (ctx.baseByWd[st.usedWd] || []).reduce((a, b) => Math.max(a, b.period), 0);
    if (st.lastPeriod) bp = Math.min(bp, st.lastPeriod);
    const lim = Math.max(bp, maxP);
    periodNos.forEach(p => {
      if (p > lim) return;
      const here = dayLessons.filter(l => l.period === p);
      const per = ctx.periodByNo[p];
      const row = [iso, WEEKDAY_CHARS[st.wd], p, per ? per.start + '-' + per.end : ''];
      classes.forEach(c => { row.push(here.filter(l => l.class === c).map(l => l.abbr).join(' / ')); });
      teachers.forEach(t => { row.push(here.filter(l => l.teacher === t).map(l => l.label).join(' / ')); });
      row.push((noteAt[iso + '|' + p] || []).join(' / '));
      lower.push(row);
    });
  });
  return { top: top, lower: lower, counts: counts };
}

/** 期間を新しいシートに書き出す。戻り値: { sheetName, gid, url } */
function exportRange_(from, to, name) {
  const ctx = buildCtx_(loadMasters_());
  const grid = buildExportGrid_(ctx, from, to);
  const ss = getSS_();
  const sheetName = exportSheetName_(name || (from + '〜' + to));
  let sh = ss.getSheetByName(sheetName);
  if (sh) { sh.clear(); } else { sh = ss.insertSheet(sheetName); }

  const width = Math.max(grid.top.reduce((a, r) => Math.max(a, r.length), 0), grid.lower[0].length, 4);
  const pad = rows => rows.map(r => { const x = r.slice(); while (x.length < width) x.push(''); return x; });

  const title = [[(name || '') + '  ' + fmtMD_(from) + ' 〜 ' + fmtMD_(to) + '　（授業時数 ' + grid.counts.total + '）'].concat(new Array(width - 1).fill(''))];
  const all = title.concat(pad(grid.top), [new Array(width).fill('')], pad(grid.lower));
  sh.getRange(1, 1, 1, width).setNumberFormat('@');
  sh.getRange(1, 1, all.length, width).setNumberFormat('@');
  sh.getRange(1, 1, all.length, width).setValues(all);

  sh.getRange(1, 1).setFontWeight('bold').setFontSize(12);
  const topH = 1 + grid.top.length;
  sh.getRange(2, 1, 5, width).setFontWeight('bold').setBackground('#eef2ff');
  const lowerStart = topH + 2;
  sh.getRange(lowerStart, 1, 1, width).setFontWeight('bold').setBackground('#e8eefc');
  sh.setFrozenRows(1);
  try { sh.autoResizeColumns(1, Math.min(width, 30)); } catch (e) { /* ignore */ }
  return { sheetName: sheetName, gid: sh.getSheetId(), url: ss.getUrl() + '#gid=' + sh.getSheetId() };
}

/**
 * Seed.js — サンプルデータ
 *
 * 国語科 4名（野元・守安・平野・北川）の 2026年度 1学期の時間割です。
 * 元の CSV（4/14〜5/15 と 5/25〜7/2）の内容を、このアプリのデータ形式に変換したもので、
 * 動作確認と「こう入力する」という見本を兼ねています。自分の学校のデータに置き換えて使ってください。
 */

function sampleTables_() {
  const teachers = ['野元', '守安', '平野', '北川'].map(n => ({ name: n, calendarId: '', note: '' }));

  const courses = [];
  const add = (id, cls, subject, part, abbr, teacher, eventName) =>
    courses.push({ id: id, class: cls, subject: subject, part: part, abbr: abbr, teacher: teacher, eventName: eventName });
  ['1-1', '1-2', '1-3', '1-4'].forEach(c => add(c + '現', c, '現代の国語', '', '現', '野元', c + '現'));
  ['1-1', '1-2', '1-3', '1-4'].forEach(c => add(c + '古', c, '言語文化', '古', '古', '守安', c + '言'));
  ['1-1', '1-2', '1-3', '1-4'].forEach(c => add(c + '漢', c, '言語文化', '漢', '漢', '野元', c + '言'));
  ['2-1', '2-2', '2-3', '2-4'].forEach(c => add(c + '論', c, '論理国語', '', '論', '守安', c + '論'));
  add('2sv古', '2sv', '古典探究', '古', '古', '守安', '2sv古');
  add('2sv漢', '2sv', '古典探究', '漢', '漢', '野元', '2sv古');
  ['3-1', '3-2', '3-3', '3-4'].forEach(c => add(c + '論', c, '論理国語', '', '論', '平野', c + '論'));
  add('選現探', '選', '現代文探究', '', '現探', '北川', '現探');
  add('3sv古全', '3sv', '古典探究', '全', '古全', '平野', '3sv全');
  add('3sv古文', '3sv', '古典探究', '文', '古文', '野元', '古文');
  add('総探(守安)', '', '総合的な探究の時間', '', '総探', '守安', '総探');
  add('総探(平野)', '', '総合的な探究の時間', '', '総探', '平野', '総探');
  add('LHR(守安)', '', 'ロングホームルーム', '', 'LHR', '守安', 'LHR');

  // 曜日 → 時限 → 講座ID
  const week = {
    '月': { 1: ['2-2論'], 2: ['2-3論'], 3: ['1-4現', '2-4論'], 4: ['1-1漢'], 5: ['2-1論', '3-3論'], 6: ['1-2漢', '3-1論'] },
    '火': { 1: ['1-2現', '3sv古全'], 2: ['3sv古全'], 3: ['1-1現', '3-4論'], 4: ['1-3古', '3-2論'], 5: ['選現探'], 6: ['2-3論', '選現探'] },
    '水': { 1: ['1-3現'], 2: ['1-2現'], 3: ['3sv古文', '選現探'], 4: ['3sv古文', '選現探'], 5: ['3-3論', '総探(守安)'], 6: ['総探(守安)', '総探(平野)'] },
    '木': { 1: ['2-4論'], 2: ['2-1論'], 3: ['3-4論'], 4: ['1-3漢', '3-1論'], 5: ['1-1古', '2sv漢'], 6: ['1-4漢', '2sv古'] },
    '金': { 1: ['1-4現'], 2: ['1-1現'], 3: ['1-2古', '1-3現'], 4: ['1-4古'], 5: ['2-2論', '3-2論'], 6: ['LHR(守安)'] }
  };
  const base = [];
  Object.keys(week).forEach(wd => {
    Object.keys(week[wd]).forEach(p => {
      week[wd][p].forEach(id => base.push({ weekday: wd, period: Number(p), courseId: id, from: '', to: '' }));
    });
  });

  const terms = [
    { name: '第1期', from: '2026-04-14', to: '2026-05-15' },
    { name: '第2期', from: '2026-05-25', to: '2026-07-02' }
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
    changes.push({ id: id, date: date, period: period, op: kind, courseId: courseId, teacher: teacher || '', note: note || '', at: 'サンプル' });
  op('C-0001', '2026-05-07', 3, '削除', '3-4論', '', '前川先生 実用英語3-4');
  op('C-0001', '2026-05-07', 3, '追加', '3-3論', '', '前川先生 実用英語3-4');
  op('C-0002', '2026-06-02', 4, '削除', '1-3古', '', '1-3 古→漢（守安が担当）');
  op('C-0002', '2026-06-02', 4, '追加', '1-3漢', '守安', '1-3 古→漢（守安が担当）');
  op('C-0003', '2026-06-04', 4, '削除', '3-1論', '', '田部先生 政経と交換');
  op('C-0003', '2026-06-02', 7, '追加', '3-1論', '', '田部先生 政経と交換');
  op('C-0004', '2026-06-03', 5, '削除', '3-3論', '', '福田先生 実用数学と交換（3-3売）');
  op('C-0004', '2026-06-04', 3, '削除', '3-4論', '', '福田先生 実用数学と交換（3-3売）');
  op('C-0004', '2026-06-03', 5, '追加', '3-4論', '', '福田先生 実用数学と交換（3-3売）');

  return { teachers: teachers, courses: courses, base: base, terms: terms, days: days, periods: periods, changes: changes };
}

/** サンプルデータをシートに書き込む（既存の内容は置き換わる） */
function loadSample_() {
  ensureAllSheets_();
  const T = sampleTables_();
  TABLE_ORDER.forEach(k => { writeTable_(k, sanitizeRows_(k, T[k])); });
}

/**
 * Code.js — エントリポイント（メニュー・ウェブアプリ）とクライアント向け API
 *
 * 末尾が「_」でない関数は google.script.run から呼べます（api_ で始まるものが画面からの入口）。
 */

/* ------------------------------------------------------------------ メニュー / ウェブアプリ */

function onOpen() {
  try { getSS_(); } catch (e) { /* 単純トリガーでは保存できないことがある。メニューの初期設定で保存される */ }
  SpreadsheetApp.getUi().createMenu('時間割')
    .addItem('アプリを開く', 'menuOpenApp')
    .addItem('ウェブアプリのURLを表示', 'menuShowUrl')
    .addSeparator()
    .addItem('初期設定（必要なシートを作成）', 'menuSetup')
    .addItem('サンプルデータを読み込む', 'menuLoadSample')
    .addItem('データを検証', 'menuValidate')
    .addSeparator()
    .addItem('全員のカレンダーに同期（今の期間）', 'menuSyncAll')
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
  const r = ui.alert(APP_TITLE, 'サンプルデータ（国語科4名・2026年度1学期）を読み込みます。\n教員・講座・基本時間割・期間・日程・時限・変更シートの内容は置き換わります。よろしいですか？', ui.ButtonSet.OK_CANCEL);
  if (r !== ui.Button.OK) return;
  getSS_();
  lockRun_(loadSample_);
  ui.alert(APP_TITLE, 'サンプルデータを読み込みました。', ui.ButtonSet.OK);
}

function menuValidate() {
  const ui = SpreadsheetApp.getUi();
  const issues = validateMasters_(loadMasters_());
  if (!issues.length) return void ui.alert(APP_TITLE, '問題は見つかりませんでした。', ui.ButtonSet.OK);
  const text = issues.slice(0, 25).map(i => '・[' + SCHEMAS[i.table].sheet + (i.row ? ' ' + i.row + '行目' : '') + '] ' + i.message).join('\n');
  ui.alert(APP_TITLE, issues.length + ' 件の指摘があります。\n\n' + text + (issues.length > 25 ? '\n…ほか ' + (issues.length - 25) + ' 件' : ''), ui.ButtonSet.OK);
}

function menuSyncAll() {
  const ui = SpreadsheetApp.getUi();
  const m = loadMasters_();
  const term = pickCurrentTerm_(m.terms, todayIso_());
  if (!term) return void ui.alert(APP_TITLE, '期間シートに有効な期間がありません。', ui.ButtonSet.OK);
  const targets = m.teachers.filter(t => t.calendarId);
  if (!targets.length) return void ui.alert(APP_TITLE, 'カレンダーIDが設定された教員がいません。教員シートの「カレンダーID」を入力してください。', ui.ButtonSet.OK);
  const r = ui.alert(APP_TITLE, '「' + term.name + '」（' + term.from + '〜' + term.to + '）の授業を、次の教員のGoogleカレンダーに同期します。\n\n' + targets.map(t => t.name).join('、') + '\n\n（このアプリが作った予定だけを更新・削除します）', ui.ButtonSet.OK_CANCEL);
  if (r !== ui.Button.OK) return;
  const lines = [];
  targets.forEach(t => {
    try {
      const x = lockRun_(() => syncTeacher_(t.name, term.from, term.to, { merge: true }));
      lines.push('・' + t.name + ': 作成 ' + x.created + ' / 更新 ' + x.updated + ' / 削除 ' + x.deleted + (x.partial ? '（時間切れ。もう一度実行してください）' : ''));
    } catch (e) {
      lines.push('・' + t.name + ': 失敗 — ' + e.message);
    }
  });
  ui.alert(APP_TITLE, lines.join('\n'), ui.ButtonSet.OK);
}

/** 今日を含む期間。なければ今日以降で最も近い期間、それもなければ最後の期間 */
function pickCurrentTerm_(terms, today) {
  const ok = terms.filter(t => isIso_(t.from) && isIso_(t.to) && t.from <= t.to).sort((a, b) => a.from < b.from ? -1 : 1);
  return ok.find(t => t.from <= today && today <= t.to) || ok.find(t => t.from > today) || ok[ok.length - 1] || null;
}

/* ------------------------------------------------------------------ クライアント向け API */

function checkRange_(from, to) {
  if (!isIso_(from) || !isIso_(to)) throw new Error('日付の形式が正しくありません');
  if (from > to) throw new Error('開始日が終了日より後になっています');
  if (isoToDays_(to) - isoToDays_(from) > MAX_RANGE_DAYS) throw new Error('範囲が長すぎます（' + MAX_RANGE_DAYS + '日以内）');
}

function uniq_(arr) { return arr.filter((v, i) => v !== '' && arr.indexOf(v) === i); }

function bootPayload_(m) {
  const weekly = weeklyHours_(m);
  let appUrl = '';
  try { appUrl = ScriptApp.getService().getUrl() || ''; } catch (e) { appUrl = ''; }
  let ssUrl = '';
  try { ssUrl = getSS_().getUrl(); } catch (e) { ssUrl = ''; }
  const schemas = {};
  TABLE_ORDER.forEach(k => { schemas[k] = { sheet: SCHEMAS[k].sheet, desc: SCHEMAS[k].desc, cols: SCHEMAS[k].cols.map(c => ({ key: c.key, label: c.label, type: c.type, required: !!c.required, width: c.width })) }; });
  return {
    title: APP_TITLE, today: todayIso_(), tz: tz_(), appUrl: appUrl, spreadsheetUrl: ssUrl,
    weekdays: WEEKDAY_CHARS, dayKinds: DAY_KINDS, tableOrder: TABLE_ORDER, schemas: schemas,
    teachers: m.teachers.map(t => ({ name: t.name, calendarId: t.calendarId, note: t.note, weekly: weekly[t.name] || 0 })),
    courses: m.courses,
    classes: uniq_(m.courses.map(c => c.class)),
    subjects: uniq_(m.courses.map(c => c.subject)),
    terms: m.terms.filter(t => isIso_(t.from) && isIso_(t.to)).sort((a, b) => a.from < b.from ? -1 : 1),
    periods: m.periods.filter(p => p.period != null).sort((a, b) => a.period - b.period),
    issues: validateMasters_(m),
    isEmpty: !m.courses.length && !m.teachers.length && !m.base.length
  };
}

function api_bootstrap() {
  getSS_();
  ensureAllSheets_();
  return bootPayload_(loadMasters_());
}

function api_loadSample() {
  return lockRun_(() => { loadSample_(); return bootPayload_(loadMasters_()); });
}

function api_validate() {
  return validateMasters_(loadMasters_());
}

/* ---- マスタ（汎用テーブル編集） */

function api_getTable(key) {
  if (!SCHEMAS[key]) throw new Error('不明なテーブルです: ' + key);
  return readTable_(key).map(r => { const o = {}; SCHEMAS[key].cols.forEach(c => { o[c.key] = r[c.key]; }); return o; });
}

function api_saveTable(key, rows) {
  if (!SCHEMAS[key]) throw new Error('不明なテーブルです: ' + key);
  return lockRun_(() => {
    const clean = sanitizeRows_(key, rows);
    writeTable_(key, clean);
    return { saved: clean.length, boot: bootPayload_(loadMasters_()) };
  });
}

/* ---- 時間割・授業時数 */

function api_timetable(from, to) {
  checkRange_(from, to);
  const ctx = buildCtx_(loadMasters_());
  const r = expand_(ctx, from, to);
  return { from: from, to: to, lessons: r.lessons, cancelled: r.cancelled, days: r.days, unapplied: r.unapplied, conflicts: findConflicts_(r.lessons) };
}

function api_counts(from, to) {
  checkRange_(from, to);
  return countRange_(buildCtx_(loadMasters_()), from, to);
}

function api_export(from, to, name) {
  checkRange_(from, to);
  return lockRun_(() => exportRange_(from, to, name));
}

/* ---- 変更（交換・休講・補講） */

function cleanOps_(ctx, ops) {
  if (!Array.isArray(ops) || !ops.length) throw new Error('変更の内容がありません');
  if (ops.length > 20) throw new Error('一度に登録できる操作は20件までです');
  return ops.map((o, i) => {
    const n = i + 1;
    const op = normOp_(o.op);
    if (!op) throw new Error(n + '件目: 操作が不正です');
    if (!isIso_(o.date)) throw new Error(n + '件目: 日付が不正です');
    const period = Number(o.period);
    if (!(period >= 1 && period <= 30) || Math.floor(period) !== period) throw new Error(n + '件目: 時限が不正です');
    const course = ctx.courseById[o.courseId];
    if (!course) throw new Error(n + '件目: 講座「' + o.courseId + '」が見つかりません');
    const teacher = String(o.teacher || '').trim();
    if (teacher && !ctx.teacherByName[teacher]) throw new Error(n + '件目: 教員「' + teacher + '」が教員シートにありません');
    return { date: o.date, period: period, op: op, courseId: o.courseId, teacher: teacher, note: String(o.note || '').trim() };
  });
}

function api_previewChange(ops) {
  const ctx = buildCtx_(loadMasters_());
  const clean = cleanOps_(ctx, ops);
  const pv = previewOps_(ctx, clean);
  return { conflicts: pv.conflicts, unapplied: pv.unapplied, lessons: pv.lessons || [] };
}

function nextChangeId_(changes) {
  let max = 0;
  changes.forEach(c => { const m = /^C-(\d+)$/.exec(c.id); if (m) max = Math.max(max, Number(m[1])); });
  const n = String(max + 1);
  return 'C-' + ('0000' + n).slice(-Math.max(4, n.length));
}

function api_addChange(ops, note) {
  return lockRun_(() => {
    const m = loadMasters_();
    const ctx = buildCtx_(m);
    const clean = cleanOps_(ctx, ops);
    const pv = previewOps_(ctx, clean);
    if (pv.unapplied.length) throw new Error('登録できない操作があります: ' + pv.unapplied.map(u => u.reason).join(' / '));
    const id = nextChangeId_(m.changes);
    const at = Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd HH:mm');
    const rows = clean.map(o => ({
      id: id, date: o.date, period: o.period, op: OP_LABELS[o.op], courseId: o.courseId,
      teacher: ctx.courseById[o.courseId].teacher === o.teacher ? '' : o.teacher,
      note: String(note || o.note || '').trim(), at: at
    }));
    appendRows_('changes', rows);
    return { id: id, conflicts: pv.conflicts };
  });
}

function api_deleteChange(id) {
  return lockRun_(() => {
    const rows = readTable_('changes').filter(r => r.id === id);
    if (!rows.length) throw new Error('変更「' + id + '」が見つかりません');
    deleteRows_('changes', rows.map(r => r._row));
    return { deleted: rows.length };
  });
}

/** 変更の一覧（変更IDごとにまとめる）。適用できない操作には印を付ける。 */
function api_changes() {
  const m = loadMasters_();
  const ctx = buildCtx_(m);
  const dates = m.changes.map(c => c.date).filter(isIso_).sort();
  const bad = {};
  if (dates.length) {
    expand_(ctx, dates[0], dates[dates.length - 1]).unapplied.forEach(u => { bad[u.row] = u.reason; });
  }
  const groups = [], byId = {};
  m.changes.forEach(c => {
    const course = ctx.courseById[c.courseId];
    const g = byId[c.id] || (byId[c.id] = { id: c.id, at: c.at, note: '', ops: [], from: '', to: '', hasProblem: false });
    if (g.ops.length === 0) groups.push(g);
    if (c.note && !g.note) g.note = c.note;
    g.ops.push({
      row: c.row, date: c.date, period: c.period, op: c.op, courseId: c.courseId,
      label: course ? course.label : c.courseId, teacher: c.teacher || (course ? course.teacher : ''),
      problem: bad[c.row] || ''
    });
    if (bad[c.row]) g.hasProblem = true;
    if (isIso_(c.date)) { if (!g.from || c.date < g.from) g.from = c.date; if (!g.to || c.date > g.to) g.to = c.date; }
  });
  groups.sort((a, b) => (a.from || '') < (b.from || '') ? 1 : (a.from || '') > (b.from || '') ? -1 : 0);
  return groups;
}

/* ---- Google カレンダー連携 */

function api_syncPreview(teacher, from, to, opts) {
  return syncTeacher_(teacher, from, to, { merge: !opts || opts.merge !== false, dryRun: true });
}

function api_syncRun(teacher, from, to, opts) {
  return lockRun_(() => syncTeacher_(teacher, from, to, { merge: !opts || opts.merge !== false, dryRun: false }));
}

function api_clearPreview(teacher, from, to) {
  return clearTeacherEvents_(teacher, from, to, { dryRun: true });
}

function api_clearRun(teacher, from, to) {
  return lockRun_(() => clearTeacherEvents_(teacher, from, to, { dryRun: false }));
}
