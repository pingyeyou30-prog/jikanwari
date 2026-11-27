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
