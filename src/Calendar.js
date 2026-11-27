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
