'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { newEnv } = require('./helpers.js');

test('空のスプレッドシートで起動すると必要なシートが作られる', () => {
  const env = newEnv({ sample: false });
  const b = env.call('api_bootstrap');
  assert.equal(b.isEmpty, true);
  assert.deepEqual(env.ss.getSheets().map(s => s.getName()), ['教員', '講座', '基本時間割', '期間', '日程', '時限', '変更']);
  assert.deepEqual(env.ss.getSheetByName('講座').getRange(1, 1, 1, 7).getValues()[0], ['講座ID', 'クラス', '科目', '区分', '略称', '担当教員', '予定名']);
});

test('サンプル読み込み後は検証エラーなし・保存→再読込で値が変わらない', () => {
  const env = newEnv();
  const b = env.call('api_bootstrap');
  assert.equal(b.isEmpty, false);
  assert.deepEqual(b.issues, []);
  for (const key of b.tableOrder) {
    const rows = env.call('api_getTable', key);
    env.call('api_saveTable', key, rows);
    assert.deepEqual(env.call('api_getTable', key), rows, key);
  }
});

test('マスタ保存: 入力チェック（必須・日付・時刻・数字・曜日）', () => {
  const env = newEnv({ sample: false });
  const bad = (key, row, re) => assert.throws(() => env.call('api_saveTable', key, [row]), re);
  bad('courses', { id: '', subject: 'x', abbr: 'x' }, /講座ID.*必須/);
  bad('terms', { name: 'a', from: '2026-13-01', to: '2026-12-01' }, /日付が正しくありません/);
  bad('periods', { period: 1, start: '9時', end: '10:00' }, /HH:mm/);
  bad('periods', { period: 'x', start: '09:00', end: '10:00' }, /数字/);
  bad('base', { weekday: '祝', period: 1, courseId: 'a' }, /月〜日/);
  bad('changes', { id: 'a', date: '2026-04-01', period: 1, op: '変更', courseId: 'a' }, /削除 \/ 追加/);
  // 正常系: 全角の「月曜」「3限」「2026/4/1」なども受け付ける
  env.call('api_saveTable', 'base', [{ weekday: '月曜', period: '3限', courseId: 'a', from: '2026/4/1', to: '' }]);
  assert.deepEqual(env.call('api_getTable', 'base'), [{ weekday: '月', period: 3, courseId: 'a', from: '2026-04-01', to: '' }]);
});

test('「1-1」のようなクラス名が日付に化けない（文字列として保存される）', () => {
  const env = newEnv({ sample: false });
  env.call('api_saveTable', 'courses', [{ id: 'A', class: '1-1', subject: '現代の国語', abbr: '現' }]);
  assert.equal(env.ss.getSheetByName('講座').getRange(2, 2).getValues()[0][0], '1-1');
});

test('列の並びを入れ替えても読める・見出しが足りなくても動く', () => {
  const env = newEnv();
  const sh = env.ss.getSheetByName('教員');
  // 「氏名」と「備考」を入れ替える
  sh.data.forEach(row => { const t = row[0]; row[0] = row[2]; row[2] = t; });
  const rows = env.call('api_getTable', 'teachers');
  assert.deepEqual(rows.map(r => r.name), ['野元', '守安', '平野', '北川']);
});

test('変更の登録: 交換 → 時間割・集計に反映、競合は警告、削除で元に戻る', () => {
  const env = newEnv();
  // 平野の 3-2論（6/9 火4限）と 3-1論（6/11 木4限）を交換
  const ops = [
    { date: '2026-06-09', period: 4, op: 'cancel', courseId: '3-2論' },
    { date: '2026-06-11', period: 4, op: 'cancel', courseId: '3-1論' },
    { date: '2026-06-11', period: 4, op: 'add', courseId: '3-2論' },
    { date: '2026-06-09', period: 4, op: 'add', courseId: '3-1論' }
  ];
  const pv = env.call('api_previewChange', ops);
  assert.deepEqual(pv.unapplied, []); assert.deepEqual(pv.conflicts, []);
  const before = env.call('api_counts', '2026-06-01', '2026-06-30');
  const r = env.call('api_addChange', ops, '守安先生と交換（テスト）');
  assert.equal(r.id, 'C-0005');
  const tt = env.call('api_timetable', '2026-06-09', '2026-06-11');
  const at = (d, p) => tt.lessons.filter(l => l.date === d && l.period === p).map(l => l.courseId).sort();
  assert.deepEqual(at('2026-06-09', 4), ['1-3古', '3-1論']);
  assert.deepEqual(at('2026-06-11', 4), ['1-3漢', '3-2論']);
  assert.equal(tt.cancelled.length, 2);
  const groups = env.call('api_changes');
  assert.equal(groups[0].id, 'C-0005');                      // 新しい日付順（降順）
  assert.equal(groups[0].ops.length, 4);
  assert.equal(groups[0].note, '守安先生と交換（テスト）');
  assert.equal(groups.every(g => !g.hasProblem), true);
  // 授業時数は交換しても変わらない
  const after = env.call('api_counts', '2026-06-01', '2026-06-30');
  assert.equal(after.total, before.total);
  assert.equal(after.baseTotal, before.baseTotal);
  const by = id => after.courses.find(c => c.courseId === id);
  assert.equal(by('3-1論').count, before.courses.find(c => c.courseId === '3-1論').count);

  env.call('api_deleteChange', 'C-0005');
  const tt2 = env.call('api_timetable', '2026-06-09', '2026-06-11');
  assert.deepEqual(tt2.lessons.filter(l => l.date === '2026-06-09' && l.period === 4).map(l => l.courseId).sort(), ['1-3古', '3-2論']);
  assert.throws(() => env.call('api_deleteChange', 'C-0005'), /見つかりません/);
});

test('変更の登録: 担当を指定すると別の教員の授業になり、同一教員が重複する場合は警告される', () => {
  const env = newEnv();
  const ops = [{ date: '2026-06-09', period: 1, op: 'add', courseId: '3-2論', teacher: '平野' }];
  const pv = env.call('api_previewChange', ops);
  assert.equal(pv.conflicts.length, 1);       // 火1限は 3sv古全 で授業中
  assert.equal(pv.conflicts[0].type, 'teacher');
  const sub = env.call('api_addChange', [{ date: '2026-06-09', period: 6, op: 'add', courseId: '3-2論', teacher: '北川' }], '代講');
  const row = env.call('api_getTable', 'changes').filter(r => r.id === sub.id)[0];
  assert.equal(row.teacher, '北川');
  // 講座の担当と同じなら担当欄は空にして保存する
  const same = env.call('api_addChange', [{ date: '2026-06-09', period: 7, op: 'add', courseId: '3-2論', teacher: '平野' }]);
  assert.equal(env.call('api_getTable', 'changes').filter(r => r.id === same.id)[0].teacher, '');
});

test('変更の登録: 存在しない授業の削除・不正な値は登録できない', () => {
  const env = newEnv();
  assert.throws(() => env.call('api_addChange', [{ date: '2026-06-09', period: 6, op: 'cancel', courseId: '3-2論' }]), /削除する授業がありません/);
  assert.throws(() => env.call('api_addChange', [{ date: '2026-06-09', period: 6, op: 'add', courseId: 'nai' }]), /見つかりません/);
  assert.throws(() => env.call('api_addChange', [{ date: '2026-06-09', period: 6, op: 'add', courseId: '3-2論', teacher: '誰か' }]), /教員シートにありません/);
  assert.throws(() => env.call('api_addChange', [{ date: 'x', period: 6, op: 'add', courseId: '3-2論' }]), /日付が不正/);
  assert.throws(() => env.call('api_addChange', []), /内容がありません/);
  assert.equal(env.call('api_getTable', 'changes').length, 9); // サンプルの9行のまま
});

test('日付範囲のチェック', () => {
  const env = newEnv();
  assert.throws(() => env.call('api_timetable', '2026-06-10', '2026-06-01'), /開始日が終了日より後/);
  assert.throws(() => env.call('api_counts', '2026-01-01', '2028-01-01'), /範囲が長すぎます/);
});

/* ---------------------------------------------------------------- カレンダー同期 */

function withCalendar() {
  const env = newEnv();
  const teachers = env.call('api_getTable', 'teachers');
  teachers.find(t => t.name === '平野').calendarId = 'hirano@example.com';
  env.call('api_saveTable', 'teachers', teachers);
  return env;
}

test('カレンダー同期: プレビュー → 実行 → 再実行しても重複しない', () => {
  const env = withCalendar();
  const from = '2026-05-25', to = '2026-06-05';
  const pv = env.call('api_syncPreview', '平野', from, to, { merge: true });
  assert.equal(pv.dryRun, true);
  assert.ok(pv.created >= 18 && pv.created <= 22, '2週間ぶんの予定数: ' + pv.created);
  const cal0 = env.calendars['hirano@example.com'];
  assert.equal(cal0 ? cal0.events.length : 0, 0, 'プレビューでは予定を作らない');

  const r1 = env.call('api_syncRun', '平野', from, to, { merge: true });
  assert.equal(r1.created, pv.created);
  const cal = env.calendars['hirano@example.com'];
  assert.equal(cal.events.length, pv.created);
  const e0 = cal.events.find(e => e.title === '3sv全');
  assert.equal(e0.tags.jikanwari, '1');
  // 5/26(火) 1-2限が1つの予定（9:00〜10:40）
  const t = e0.start; assert.equal(t.getHours(), 9); assert.equal(e0.end.getHours(), 10); assert.equal(e0.end.getMinutes(), 40);

  const r2 = env.call('api_syncRun', '平野', from, to, { merge: true });
  assert.deepEqual([r2.created, r2.updated, r2.deleted], [0, 0, 0]);
  assert.equal(r2.unchanged, r1.created);
  assert.equal(cal.events.length, r1.created);
});

test('カレンダー同期: 交換を登録して再同期すると、移動・削除・追加が反映され、手で入れた予定には触れない', () => {
  const env = withCalendar();
  const from = '2026-06-08', to = '2026-06-12';
  env.call('api_syncRun', '平野', from, to, { merge: true });
  const cal = env.calendars['hirano@example.com'];
  const manual = cal.addManual('歯医者', new Date(2026, 5, 9, 17, 0), new Date(2026, 5, 9, 18, 0));
  const before = cal.events.length;

  // 6/9(火)4限の 3-2論 を 6/10(水)7限 へ移動（他教科の先生との交換）
  env.call('api_addChange', [
    { date: '2026-06-09', period: 4, op: 'cancel', courseId: '3-2論' },
    { date: '2026-06-10', period: 7, op: 'add', courseId: '3-2論' }
  ], '田部先生 政経と交換');
  const pv = env.call('api_syncPreview', '平野', from, to, {});
  assert.deepEqual([pv.created, pv.updated, pv.deleted], [1, 0, 1]);
  const r = env.call('api_syncRun', '平野', from, to, {});
  assert.deepEqual([r.created, r.updated, r.deleted], [1, 0, 1]);
  assert.equal(cal.events.length, before);
  assert.ok(cal.events.includes(manual), '手動の予定は残る');
  const moved = cal.events.find(e => e.title === '3-2論' && e.start.getDate() === 10);
  assert.equal(moved.start.getHours(), 15);
  assert.equal(moved.color, '6');
  assert.match(moved.description, /田部先生 政経と交換/);
  assert.equal(cal.events.some(e => e.title === '3-2論' && e.start.getDate() === 9 && e.start.getHours() === 11), false);

  // 変更を取り消す → 元に戻る（色付きの予定は作り直される）
  env.call('api_deleteChange', env.call('api_changes')[0].id);
  const r2 = env.call('api_syncRun', '平野', from, to, {});
  assert.deepEqual([r2.created, r2.updated, r2.deleted], [1, 0, 1]); // 戻した予定を作り、移動先の色付き予定を消す
  assert.equal(cal.events.filter(e => e.color === '6').length, 0);
  assert.ok(cal.events.includes(manual));
});

test('カレンダー同期: 範囲の外の予定は触らない・「同期した予定を削除」はこのアプリの予定だけ消す', () => {
  const env = withCalendar();
  env.call('api_syncRun', '平野', '2026-06-01', '2026-06-12', {});
  const cal = env.calendars['hirano@example.com'];
  const manual = cal.addManual('会議', new Date(2026, 5, 3, 16, 0), new Date(2026, 5, 3, 17, 0));
  const total = cal.events.length;
  env.call('api_syncRun', '平野', '2026-06-08', '2026-06-12', {});    // 別の範囲を同期しても前半は残る
  assert.equal(cal.events.length, total);
  const pv = env.call('api_clearPreview', '平野', '2026-06-01', '2026-06-05');
  assert.ok(pv.deleted > 0 && cal.events.length === total);
  const r = env.call('api_clearRun', '平野', '2026-06-01', '2026-06-05');
  assert.equal(r.deleted, pv.deleted);
  assert.ok(cal.events.includes(manual));
});

test('カレンダー同期: IDの未設定・見つからないIDは分かりやすいエラー', () => {
  const env = newEnv();
  assert.throws(() => env.call('api_syncPreview', '平野', '2026-06-01', '2026-06-05', {}), /カレンダーIDが未設定/);
  const t = env.call('api_getTable', 'teachers'); t.find(x => x.name === '平野').calendarId = 'invalid-id';
  env.call('api_saveTable', 'teachers', t);
  assert.throws(() => env.call('api_syncPreview', '平野', '2026-06-01', '2026-06-05', {}), /見つかりません/);
  assert.throws(() => env.call('api_syncPreview', '誰か', '2026-06-01', '2026-06-05', {}), /教員シートにありません/);
});

/* ---------------------------------------------------------------- 出力・メニュー */

test('シート出力: 元のCSVと同じ上段・下段のレイアウトで書き出す', () => {
  const env = newEnv();
  const r = env.call('api_export', '2026-05-25', '2026-07-02', '第2期');
  assert.equal(r.sheetName, '出力_第2期');
  const sh = env.ss.getSheetByName('出力_第2期');
  const v = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
  assert.match(v[0][0], /第2期.*授業時数 \d+/);
  assert.equal(v[4][2], '授業時数');
  // 上段: 3-1論 の列（クラス行が '3-1' かつ略称が '論'）。第3回は 6/1、第4回は交換で追加された 6/2
  const c31 = v[1].findIndex((a, i) => a === '論' && v[3][i] === '3-1');
  assert.ok(c31 > 2);
  assert.equal(v[6 + 2][c31].slice(0, 6), '6/1(月)');
  assert.match(v[6 + 3][c31], /^6\/2\(火\)論/);
  assert.match(v[6 + 3][c31], /★/);   // 変更で追加された授業
  // 下段の見出し
  const hi = v.findIndex(row => row[0] === '日付');
  assert.deepEqual(v[hi].slice(0, 4), ['日付', '曜日', '時限', '時間']);
  assert.ok(v[hi].includes('平野（教員）'));
  const row = v.find(r => r[0] === '2026-06-02' && r[2] === 7);
  assert.equal(row[v[hi].indexOf('3-1')], '論');
  assert.equal(row[v[hi].indexOf('平野（教員）')], '3-1論');
  assert.match(row[v[hi].indexOf('変更の備考')], /田部先生 政経と交換/);
  // もう一度書き出しても同名シートが置き換わるだけ
  env.call('api_export', '2026-05-25', '2026-07-02', '第2期');
  assert.equal(env.ss.getSheets().filter(s => s.getName() === '出力_第2期').length, 1);
});

test('メニュー関数が例外なく動く', () => {
  const env = newEnv({ sample: false });
  env.call('menuSetup');
  env.call('menuLoadSample');
  env.call('menuValidate');
  env.call('menuOpenApp');
  env.call('menuShowUrl');
  assert.ok(env.uiLog.length >= 4);
  const t = env.call('api_getTable', 'teachers'); t[2].calendarId = 'hirano@example.com';
  env.call('api_saveTable', 'teachers', t);
  env.call('menuSyncAll');
  assert.ok(env.calendars['hirano@example.com'].events.length > 0);
  assert.equal(env.eval(`pickCurrentTerm_(toMasters_(sampleTables_()).terms, '2026-05-20').name`), '第2期'); // 期間の合間 → 次の期間
});
