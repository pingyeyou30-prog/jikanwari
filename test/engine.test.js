'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { newEnv } = require('./helpers.js');

const env = newEnv({ sample: false });
/** サンプルのマスタを加工してから vm 内で式を評価する */
function run(code, mutate = '') {
  return env.eval(`(function(){ const T = sampleTables_(); ${mutate}; const m = toMasters_(T); const ctx = buildCtx_(m); return ${code}; })()`);
}

test('日付ユーティリティ', () => {
  assert.equal(env.eval('weekdayOf_("2026-04-14")'), 2);           // 火
  assert.equal(env.eval('mondayOf_("2026-04-19")'), '2026-04-13'); // 日曜 → 前の月曜
  assert.equal(env.eval('addDays_("2026-02-28", 1)'), '2026-03-01');
  assert.equal(env.eval('isIso_("2026-02-30")'), false);
  assert.equal(env.eval('fmtMD_("2026-06-02")'), '6/2(火)');
  assert.equal(env.eval('normWeekday_("月曜日")'), '月');
  assert.equal(env.eval('normOp_("休講")'), 'cancel');
});

test('期間外・週末・休業日は授業がなく、午前授業は最終時限で切れる', () => {
  const r = run(`expand_(ctx, '2026-04-13', '2026-05-06')`);
  const dates = [...new Set(r.lessons.map(l => l.date))];
  assert.ok(!dates.includes('2026-04-13'), '期間前の月曜');
  assert.ok(!dates.includes('2026-04-18') && !dates.includes('2026-04-19'), '週末');
  assert.ok(!dates.includes('2026-04-24') && !dates.includes('2026-04-29') && !dates.includes('2026-05-04'), '休業日');
  assert.equal(r.days['2026-04-24'].reason, '授業なし');
  assert.equal(Math.max(...r.lessons.filter(l => l.date === '2026-04-23').map(l => l.period)), 4, '午前授業');
});

test('土曜授業と曜日振替（日程シートの「授業」）', () => {
  const r = run(`expand_(ctx, '2026-05-09', '2026-05-09')`,
    `T.days.push({ date: '2026-05-09', kind: '授業', weekday: '月', lastPeriod: '', note: '土曜授業（月曜日課）' })`);
  assert.ok(r.lessons.length > 0);
  assert.ok(r.lessons.some(l => l.courseId === '1-1漢'), '月曜4限の 1-1漢');
  assert.equal(r.lessons.every(l => l.wd === 6), true);
});

test('期間が1つもなければ平日すべてが授業日', () => {
  const r = run(`expand_(ctx, '2026-08-03', '2026-08-04')`, `T.terms = []`);
  assert.ok(r.lessons.some(l => l.date === '2026-08-03'));
});

test('基本時間割の有効期間で学期ごとに切り替えられる', () => {
  const r = run(`countRange_(ctx, '2026-04-14', '2026-07-02').courses.find(c => c.courseId === '2-1論')`,
    `T.base.filter(b => b.courseId === '2-1論' && b.weekday === '木').forEach(b => { b.to = '2026-05-15'; })`);
  // 木曜2限の 2-1論 は 5/15 までで終わる
  assert.ok(r.entries.filter(e => e.text.includes('(木)')).every(e => e.date <= '2026-05-15'));
});

test('変更: 削除→追加の順に適用され、適用できない操作は unapplied に出る', () => {
  const r = run(`expand_(ctx, '2026-05-01', '2026-05-31')`, `
    T.changes = [
      { id: 'X1', date: '2026-05-12', period: 3, op: '削除', courseId: '1-1現' },
      { id: 'X1', date: '2026-05-12', period: 5, op: '追加', courseId: '1-1現', teacher: '北川', note: 'テスト' },
      { id: 'X2', date: '2026-05-12', period: 3, op: '削除', courseId: '1-1現', note: 'もう無い' }
    ]`);
  assert.equal(r.cancelled.length, 1);
  const added = r.lessons.find(l => l.changeId === 'X1');
  assert.equal(added.period, 5); assert.equal(added.teacher, '北川'); assert.equal(added.note, 'テスト');
  assert.equal(r.unapplied.length, 1);
  assert.match(r.unapplied[0].reason, /削除する授業がありません/);
});

test('競合検出: 教員・クラスの二重登録を見つける', () => {
  const c = run(`findConflicts_(expand_(ctx, '2026-06-01', '2026-06-05').lessons)`, `
    T.changes = [{ id: 'X', date: '2026-06-02', period: 3, op: '追加', courseId: '2-1論' }]`);
  // 6/2 火3限: 野元の 1-1現 と 守安の 2-1論 は別人・別クラス → 競合なし。 3-4論（平野）と… も別
  assert.equal(c.length, 0);
  const d = run(`findConflicts_(expand_(ctx, '2026-06-02', '2026-06-02').lessons)`, `
    T.changes = [{ id: 'X', date: '2026-06-02', period: 3, op: '追加', courseId: '3-1論' }, { id: 'X', date: '2026-06-02', period: 3, op: '追加', courseId: '3-2論' }]`);
  assert.ok(d.some(x => x.type === 'teacher' && x.who === '平野'));
});

test('試算: 交換を登録したときに新しく生じる重複だけを返す', () => {
  const ops = [
    { date: '2026-06-09', period: 4, op: 'cancel', courseId: '3-2論' },
    { date: '2026-06-09', period: 1, op: 'add', courseId: '3-2論' } // 火1限は平野が 3sv古全 で授業中
  ];
  const pv = run(`previewOps_(ctx, ${JSON.stringify(ops)})`);
  assert.equal(pv.unapplied.length, 0);
  assert.ok(pv.conflicts.some(c => c.type === 'teacher' && c.who === '平野' && c.period === 1));
  const bad = run(`previewOps_(ctx, ${JSON.stringify([{ date: '2026-06-09', period: 6, op: 'cancel', courseId: '3-2論' }])})`);
  assert.equal(bad.unapplied.length, 1);
});

test('集計: 科目別・教員別・クラス別と、基本時間割との差', () => {
  const c = run(`countRange_(ctx, '2026-04-14', '2026-05-15')`);
  assert.equal(c.total, 170);
  assert.equal(c.baseTotal, 170);   // 5/7 は同数の入れ替え
  const by = n => c.courses.find(x => x.courseId === n);
  assert.equal(by('1-1現').count, 8);
  assert.equal(by('3sv古全').count, 8);      // 4日 × 2コマ
  assert.equal(by('3sv古全').days, 4);       // 実施日数
  assert.deepEqual(by('3sv古全').entries[0].periods, [1, 2]);
  assert.equal(by('3-3論').delta, 1); assert.equal(by('3-4論').delta, -1);
  const subj = Object.fromEntries(c.subjects.map(s => [s.name, s.count]));
  assert.equal(subj['現代の国語'], 8 + 7 + 7 + 7);   // 1-1〜1-4 の現（CSVの上段の行数）
  assert.equal(c.teachers.find(t => t.name === '北川').count, 14); // 火5,6限×4回 + 水3,4限×3回
  const total = c.classes.reduce((a, x) => a + x.count, 0);
  assert.equal(total, c.total);
});

test('検証: サンプルは問題なし。壊したデータは指摘される', () => {
  assert.deepEqual(run('validateMasters_(m)'), []);
  const issues = run('validateMasters_(m)', `
    T.courses.push({ id: '1-1現', class: '1-1', subject: 'x', part: '', abbr: 'x', teacher: '誰か', eventName: '' });
    T.base.push({ weekday: '月', period: 3, courseId: '2-4論' });
    T.base.push({ weekday: '月', period: 3, courseId: 'ない' });
    T.terms.push({ name: '逆', from: '2026-09-02', to: '2026-09-01' });
    T.changes.push({ id: 'Z', date: '2026-05-12', period: 1, op: '削除', courseId: '3-1論' });`);
  const msgs = issues.map(i => i.message).join('\n');
  assert.match(msgs, /講座ID「1-1現」が重複/);
  assert.match(msgs, /担当教員「誰か」が教員シートにありません/);
  assert.match(msgs, /基本時間割の講座ID「ない」/);
  assert.match(msgs, /開始日が終了日より後/);
  assert.match(msgs, /適用できない変更/);
  assert.match(msgs, /月3限: 守安 先生に/);
});

test('週あたりの授業数', () => {
  const w = run('weeklyHours_(m)');
  assert.deepEqual(w, { 野元: 15, 守安: 16, 平野: 11, 北川: 4 });
});

test('カレンダー予定: 連続する同じ講座は1つに（昼休みはまたがない）、変更は説明に残る', () => {
  const ev = run(`buildEvents_(ctx, '平野', '2026-06-02', '2026-06-02', { merge: true })`);
  // 火: 1-2限 3sv全（連続）、3限 3-4論、4限 3-2論、7限 3-1論（交換で追加）
  assert.deepEqual(ev.events.map(e => [e.title, e.start, e.end]), [
    ['3sv全', '09:00', '10:40'], ['3-4論', '10:50', '11:35'], ['3-2論', '11:45', '12:30'], ['3-1論', '15:10', '15:55']
  ]);
  const swap = ev.events.find(e => e.title === '3-1論');
  assert.equal(swap.changed, true); assert.equal(swap.colorId, '6');
  assert.match(swap.description, /【時間割変更】田部先生 政経と交換/);
  const un = run(`buildEvents_(ctx, '平野', '2026-06-02', '2026-06-02', { merge: false })`);
  assert.equal(un.events.length, 5);
  // 昼休みをはさむ 4限→5限 は連続でも合体しない
  const lunch = run(`buildEvents_(ctx, '平野', '2026-06-02', '2026-06-02', { merge: true })`,
    `T.base.push({ weekday: '火', period: 5, courseId: '3-2論' })`);
  assert.equal(lunch.events.filter(e => e.title === '3-2論').length, 2);
});

test('カレンダー予定: 時限の時刻が未設定なら登録せず skipped に出す', () => {
  const ev = run(`buildEvents_(ctx, '平野', '2026-06-02', '2026-06-02', { merge: true })`, `T.periods = T.periods.filter(p => p.period !== 7)`);
  assert.equal(ev.skipped.length, 1);
  assert.equal(ev.skipped[0].period, 7);
});
