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
  return HtmlService.createTemplateFromFile('Index').evaluate()
    .setTitle(APP_TITLE)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/** HTML テンプレートからの部品取り込み用 */
function include(name) {
  return HtmlService.createHtmlOutputFromFile(name).getContent();
}

function menuOpenApp() {
  const html = HtmlService.createTemplateFromFile('Index').evaluate().setWidth(1280).setHeight(860);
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
