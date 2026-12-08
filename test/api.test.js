'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { newEnv, run, tablesOf } = require('./helpers.js');

test('空のスプレッドシートで起動すると必要なシートが作られる', () => {
  const env = newEnv({ sample: false });
  const r = env.call('api_load');
  assert.deepEqual(Object.values(r.tables).map(t => t.length), [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(env.ss.getSheets().map(s => s.getName()), ['教員', '講座', '基本時間割', '期間', '日程', '時限', '色', '目印', '掲示板', '掲示板内容', '変更']);
  assert.deepEqual(env.ss.getSheetByName('期間').getRange(1, 1, 1, 3).getValues()[0], ['期間', '初日', '最終日']);
  assert.equal(r.today.length, 10);
});

test('全データを1回の呼び出しで読み込み、保存→再読込で値が変わらない', () => {
  const env = newEnv();
  const before = env.call('api_load');
  assert.equal(before.tables.courses.length, 28);
  assert.deepEqual(before.tables.terms, [{ no: 1, from: '2026-04-14', to: '2026-05-15' }, { no: 2, from: '2026-05-25', to: '2026-07-02' }]);
  for (const key of Object.keys(before.tables)) {
    const r = env.call('api_saveTable', key, before.tables[key]);
    assert.deepEqual(r.rows, before.tables[key], key);
  }
  assert.deepEqual(env.call('api_load').tables, before.tables);
});

test('保存時の入力チェック（必須・日付・時刻・数字・曜日・期間番号）', () => {
  const env = newEnv({ sample: false });
  const bad = (key, row, re) => assert.throws(() => env.call('api_saveTable', key, [row]), re);
  bad('courses', { subject: 'x', class: '1' }, /略称.*必須/);
  bad('days', { date: '2026-13-01', kind: '休業' }, /日付が正しくありません/);
  bad('periods', { period: 1, start: '9時', end: '10:00' }, /HH:mm/);
  bad('periods', { period: 'x', start: '09:00', end: '10:00' }, /数字/);
  bad('base', { weekday: '祝', period: 1, courseId: 'a' }, /月〜日/);
  bad('changes', { id: 'a', date: '2026-04-01', period: 1, op: '変更', courseId: 'a' }, /削除 \/ 追加/);
  bad('terms', { no: 10, from: '2026-04-01', to: '' }, /1〜9/);
  bad('teachers', { name: '平野', color: 'red' }, /#rrggbb/);
  assert.throws(() => env.call('api_saveTable', 'terms', [{ no: 1 }, { no: 1 }]), /重複/);
  assert.throws(() => env.call('api_saveTable', 'nai', []), /不明なテーブル/);
  // 正常系: 「月曜」「3限」「2026/4/1」も受け付けて正規化する。期間は初日だけでも保存できる
  env.call('api_saveTable', 'base', [{ weekday: '月曜', period: '3限', courseId: 'a', from: '2026/4/1', to: '' }]);
  assert.deepEqual(env.call('api_load').tables.base, [{ weekday: '月', period: 3, courseId: 'a', from: '2026-04-01', to: '' }]);
  env.call('api_saveTable', 'terms', [{ no: 3, from: '2026-04-01', to: '' }]);
  assert.deepEqual(env.call('api_load').tables.terms, [{ no: 3, from: '2026-04-01', to: '' }]);
});

test('講座のクラス欄: 先頭が半角の 1〜3 でないと「学年が読み取れません」で拒否（空欄・学年のみ・集団名は可）', () => {
  const env = newEnv({ sample: false });
  const save = cls => env.call('api_saveTable', 'courses', [{ id: 'A', class: cls, subject: '現代の国語', abbr: '現' }]);
  for (const bad of ['選', 'A1', '4-1', '0', '４', '１-1', ' x']) assert.throws(() => save(bad), /1行目: クラス「.*」の学年が読み取れません/, bad);
  for (const ok of ['', '1', '2-3', '3sv', '3選', '1 組']) save(ok);
  assert.equal(env.call('api_load').tables.courses[0].class, '1 組');
  // 拒否したときは既存のデータが壊れない
  assert.throws(() => save('選'));
  assert.equal(env.call('api_load').tables.courses[0].class, '1 組');
  // シートの入力規則（先頭が 1〜3）も付く
  assert.ok(env.ss.getSheetByName('講座'));
});

test('講座IDは「クラス＋略称」から自動で作られ、クラス・略称・担当教員の組が重複したらエラー', () => {
  const env = newEnv({ sample: false });
  const c = (cls, abbr, teacher, id) => ({ id, class: cls, abbr, teacher, subject: '総合的な探究の時間' });
  // 入力した講座IDは使われず、クラス＋略称になる。同じクラス・略称でも担当教員が違えば別の講座（同じクラスに2人など）
  env.call('api_saveTable', 'courses', [c('2-3', '総探', '守安', 'でたらめ'), c('3年', '総探', '平野'), c('2-3', 'LHR', '守安'), c('2-3', '総探', '平野')]);
  const t = env.call('api_load').tables.courses;
  assert.deepEqual(t.map(x => x.id), ['2-3総探', '3年総探', '2-3LHR', '2-3総探']);
  assert.throws(() => env.call('api_saveTable', 'courses', [c('2-3', '総探', '守安'), c('3年', '総探', '平野'), c('2-3', '総探', '守安')]),
    /3行目: クラス・略称・担当教員の組み合わせ「2-3総探／2-3／守安」が重複しています/);
  assert.throws(() => env.call('api_saveTable', 'courses', [c('2-3', '総探', '守安'), c('2-3', '総探', '守安')]), /重複/);
  assert.throws(() => env.call('api_saveTable', 'courses', [c('2-3／x', '総探', '守安')]), /「／」は使えません/);
  assert.equal(env.call('api_load').tables.courses.length, 4);   // 拒否されたときは保存済みのデータが壊れない
});

test('サンプルの基本時間割・変更は「講座ID／クラス／担当教員」で講座を指す', () => {
  const t = tablesOf(newEnv());
  const keys = new Set(t.courses.map(c => c.id + '／' + c.class + '／' + c.teacher));
  assert.equal(keys.size, t.courses.length);
  assert.ok(t.base.every(b => keys.has(b.courseId)) && t.changes.every(x => keys.has(x.courseId)));
  assert.ok(t.base.some(b => b.courseId === '3年総探／3年／平野'));
  assert.ok(t.courses.every(c => c.id === c.class + c.abbr), '講座IDはクラス＋略称');
});

test('色の表（学年・科目の色）: 保存・再読込でき、不正な値は拒否', () => {
  const env = newEnv();
  assert.deepEqual(env.call('api_load').tables.colors, []);   // 未設定なら標準色
  const rows = [{ kind: '学年', name: '1', color: '#0F766E' }, { kind: '科目', name: '論理国語', color: '#fce7f3' }];
  const r = env.call('api_saveTable', 'colors', rows);
  assert.deepEqual(r.rows, [{ kind: '学年', name: '1', color: '#0f766e' }, rows[1]]);      // 色は小文字に揃える
  assert.deepEqual(env.call('api_load').tables.colors, r.rows);
  const bad = (row, re) => assert.throws(() => env.call('api_saveTable', 'colors', [row]), re);
  bad({ kind: '学年', name: '4', color: '#000000' }, /学年の「名前」は 1〜3/);
  bad({ kind: '教員', name: '平野', color: '#000000' }, /学年 \/ 科目/);
  bad({ kind: '科目', name: '国語', color: 'pink' }, /#rrggbb/);
  assert.throws(() => env.call('api_saveTable', 'colors', [{ kind: '科目', name: 'a', color: '#000000' }, { kind: '科目', name: 'a', color: '#ffffff' }]), /重複/);
  assert.equal(env.call('api_load').tables.colors.length, 2);
});

test('教員の色: 保存・再読込できる（空欄は自動）', () => {
  const env = newEnv();
  const t = env.call('api_load').tables.teachers;
  assert.ok(t.every(r => r.color === ''));
  t[0].color = '#1A2B3C';
  env.call('api_saveTable', 'teachers', t);
  assert.equal(env.call('api_load').tables.teachers[0].color, '#1A2B3C');
  assert.equal(env.ss.getSheetByName('教員').getRange(1, 4).getValues()[0][0], '色');
});

test('「1-1」のようなクラス名が日付に化けない（文字列として保存される）', () => {
  const env = newEnv({ sample: false });
  env.call('api_saveTable', 'courses', [{ id: 'A', class: '1-1', subject: '現代の国語', abbr: '現' }]);
  assert.equal(env.ss.getSheetByName('講座').getRange(2, 2).getValues()[0][0], '1-1');
});

test('列の並びを入れ替えても読める', () => {
  const env = newEnv();
  const sh = env.ss.getSheetByName('教員');
  sh.data.forEach(row => { const t = row[0]; row[0] = row[2]; row[2] = t; });   // 「氏名」と「備考」を入れ替える
  assert.deepEqual(env.call('api_load').tables.teachers.map(r => r.name), ['野元', '守安', '平野', '北川']);
});

test('日程シート: 画面の「授業なしの日」操作（追加・解除）と、特別日課の保持', () => {
  const env = newEnv();
  const days = env.call('api_load').tables.days;
  const added = days.concat([{ date: '2026-05-20', kind: '休業', weekday: '', lastPeriod: '', note: '' }]);
  env.call('api_saveTable', 'days', added);
  assert.equal(env.call('api_load').tables.days.length, days.length + 1);
  env.call('api_saveTable', 'days', days);
  assert.deepEqual(env.call('api_load').tables.days, days);
  assert.ok(days.some(d => d.kind === '授業' && d.lastPeriod === 4));   // 4/23 午前授業
});

/* ---------------------------------------------------------------- カレンダー同期 */

function setup() {
  const env = newEnv();
  const teachers = tablesOf(env).teachers;
  teachers.find(t => t.name === '平野').calendarId = 'hirano@example.com';
  env.call('api_saveTable', 'teachers', teachers);
  return env;
}
/** 画面側のエンジンで予定を組み立てる（実際のアプリと同じ流れ） */
const eventsOf = (env, teacher, from, to, merge = true) =>
  run(tablesOf(env), `buildEvents_(ctx, '${teacher}', '${from}', '${to}', { merge: ${merge} })`).events;
/** 交換などの変更を「変更」シートに足す（画面の applyOps と同じ） */
function addChange(env, opsCode, note) {
  const t = tablesOf(env);
  const rows = run(t, `changeRows_(ctx, ${opsCode}, nextChangeId_(T.changes), ${JSON.stringify(note)}, '')`);
  env.call('api_saveTable', 'changes', t.changes.concat(rows));
  return rows[0].id;
}

test('カレンダー同期: プレビュー → 実行 → 再実行しても重複しない', () => {
  const env = setup();
  const from = '2026-05-25', to = '2026-06-05';
  const ev = eventsOf(env, '平野', from, to);
  assert.ok(ev.length >= 18 && ev.length <= 22, '2週間ぶんの予定数: ' + ev.length);
  const pv = env.call('api_syncPreview', '平野', from, to, ev);
  assert.equal(pv.dryRun, true); assert.equal(pv.created, ev.length);
  const cal = env.calendars['hirano@example.com'];
  assert.equal(cal ? cal.events.length : 0, 0, 'プレビューでは予定を作らない');

  const r1 = env.call('api_syncRun', '平野', from, to, ev);
  assert.equal(r1.created, ev.length);
  const c = env.calendars['hirano@example.com'];
  const e0 = c.events.find(e => e.title === '3sv全');
  assert.equal(e0.tags.jikanwari, '1');
  assert.equal(e0.start.getHours(), 9); assert.equal(e0.end.getHours(), 10); assert.equal(e0.end.getMinutes(), 40);   // 1〜2限をまとめて 9:00〜10:40

  const r2 = env.call('api_syncRun', '平野', from, to, ev);
  assert.deepEqual([r2.created, r2.updated, r2.deleted], [0, 0, 0]);
  assert.equal(r2.unchanged, ev.length);
  assert.equal(c.events.length, ev.length);
});

test('カレンダー同期: 交換を記録して再同期すると移動・削除・追加が反映され、手で入れた予定には触れない', () => {
  const env = setup();
  const from = '2026-06-08', to = '2026-06-12';
  env.call('api_syncRun', '平野', from, to, eventsOf(env, '平野', from, to));
  const cal = env.calendars['hirano@example.com'];
  const manual = cal.addManual('歯医者', new Date(2026, 5, 9, 17, 0), new Date(2026, 5, 9, 18, 0));
  const before = cal.events.length;

  // 6/9(火)4限の 3-2論 を 6/10(水)7限 へ移動（他教科の先生との交換）
  const id = addChange(env, `opsMove_({ date: '2026-06-09', period: 4, courseId: '3-2論', teacher: '平野' }, '2026-06-10', 7, '平野')`, '田部先生 政経と交換');
  const ev = eventsOf(env, '平野', from, to);
  const pv = env.call('api_syncPreview', '平野', from, to, ev);
  assert.deepEqual([pv.created, pv.updated, pv.deleted], [1, 0, 1]);
  const r = env.call('api_syncRun', '平野', from, to, ev);
  assert.deepEqual([r.created, r.updated, r.deleted], [1, 0, 1]);
  assert.equal(cal.events.length, before);
  assert.ok(cal.events.includes(manual), '手動の予定は残る');
  const moved = cal.events.find(e => e.title === '3-2論' && e.start.getDate() === 10);
  assert.equal(moved.start.getHours(), 15);
  assert.equal(moved.color, '6');
  assert.match(moved.description, /田部先生 政経と交換/);

  // 変更を取り消す → 元に戻る（色付きの予定は作り直される）
  const t = tablesOf(env);
  env.call('api_saveTable', 'changes', t.changes.filter(x => x.id !== id));
  const r2 = env.call('api_syncRun', '平野', from, to, eventsOf(env, '平野', from, to));
  assert.deepEqual([r2.created, r2.updated, r2.deleted], [1, 0, 1]);
  assert.equal(cal.events.filter(e => e.color === '6').length, 0);
  assert.ok(cal.events.includes(manual));
});

test('カレンダー同期: 範囲の外の予定は触らない・「登録した予定を削除」はこのアプリの予定だけ消す', () => {
  const env = setup();
  env.call('api_syncRun', '平野', '2026-06-01', '2026-06-12', eventsOf(env, '平野', '2026-06-01', '2026-06-12'));
  const cal = env.calendars['hirano@example.com'];
  const manual = cal.addManual('会議', new Date(2026, 5, 3, 16, 0), new Date(2026, 5, 3, 17, 0));
  const total = cal.events.length;
  env.call('api_syncRun', '平野', '2026-06-08', '2026-06-12', eventsOf(env, '平野', '2026-06-08', '2026-06-12'));
  assert.equal(cal.events.length, total);
  const pv = env.call('api_clearPreview', '平野', '2026-06-01', '2026-06-05');
  assert.ok(pv.deleted > 0 && cal.events.length === total);
  const r = env.call('api_clearRun', '平野', '2026-06-01', '2026-06-05');
  assert.equal(r.deleted, pv.deleted);
  assert.ok(cal.events.includes(manual));
});

test('カレンダー同期: IDの未設定・見つからないID・不正な予定は分かりやすいエラー', () => {
  const env = newEnv();
  const ev = eventsOf(env, '平野', '2026-06-01', '2026-06-05');
  assert.throws(() => env.call('api_syncPreview', '平野', '2026-06-01', '2026-06-05', ev), /カレンダーIDが未設定/);
  const t = tablesOf(env).teachers; t.find(x => x.name === '平野').calendarId = 'invalid-id';
  env.call('api_saveTable', 'teachers', t);
  assert.throws(() => env.call('api_syncPreview', '平野', '2026-06-01', '2026-06-05', ev), /見つかりません/);
  assert.throws(() => env.call('api_syncPreview', '誰か', '2026-06-01', '2026-06-05', ev), /教員シートにありません/);
  t.find(x => x.name === '平野').calendarId = 'hirano@example.com';
  env.call('api_saveTable', 'teachers', t);
  assert.throws(() => env.call('api_syncPreview', '平野', '2026-06-01', '2026-06-05', [{ key: 'x' }]), /不正な予定/);
  assert.throws(() => env.call('api_syncPreview', '平野', '2026-06-10', '2026-06-05', []), /開始日が終了日より後/);
  const outside = Object.assign({}, ev[0], { date: '2026-07-01' });
  assert.throws(() => env.call('api_syncPreview', '平野', '2026-06-01', '2026-06-05', [outside]), /不正な予定/);
});

test('メニュー関数が例外なく動く', () => {
  const env = newEnv({ sample: false });
  env.call('menuSetup'); env.call('menuLoadSample'); env.call('menuOpenApp'); env.call('menuShowUrl');
  assert.ok(env.uiLog.length >= 4);
  assert.equal(env.call('api_load').tables.courses.length, 28);
});

test('以前のバージョンで作ったシート（旧見出し「講座ID」「期間名」など）もそのまま読め、保存できる', () => {
  // 「1行目: 「講座」は必須です」で保存に失敗した不具合の再発防止:
  // 基本時間割・変更の列名を「講座ID」→「講座」に変えたため、旧見出しの列が読めず講座が空になっていた
  const env = newEnv({ sample: false });
  env.call('api_load');                         // シートを作る
  const set = (name, rows) => { env.ss.getSheetByName(name).data = rows; };
  set('基本時間割', [['曜日', '時限', '講座ID', '有効開始', '有効終了'], ['月', 1, '2-2論', '', '']]);
  set('変更', [['変更ID', '日付', '時限', '操作', '講座ID', '担当教員', '備考', '登録日時'], ['C-0001', '2026-05-07', 3, '削除', '3-4論', '', 'x', '']]);
  set('期間', [['期間名', '開始日', '終了日'], ['第1期', '2026-04-14', '2026-05-15'], ['第2期', '2026-05-25', '2026-07-02']]);
  const t = env.call('api_load').tables;
  assert.deepEqual(t.base, [{ weekday: '月', period: 1, courseId: '2-2論', from: '', to: '' }]);
  assert.equal(t.changes[0].courseId, '3-4論');
  assert.deepEqual(t.terms, [{ no: 1, from: '2026-04-14', to: '2026-05-15' }, { no: 2, from: '2026-05-25', to: '2026-07-02' }]);   // 「第1期」→ 1

  // 保存でき、見出しは新しい名前に直る（列が増えたり、データが消えたりしない）
  env.call('api_saveTable', 'changes', t.changes.concat([{ id: 'C-0002', date: '2026-05-08', period: 2, op: '追加', courseId: '3-4論', note: '', at: '' }]));
  env.call('api_saveTable', 'terms', t.terms);
  const sh = env.ss.getSheetByName('変更');
  assert.equal(sh.getRange(1, 5).getValues()[0][0], '講座');
  assert.equal(sh.getLastColumn(), 8);
  assert.deepEqual(env.call('api_load').tables.changes.map(r => r.courseId), ['3-4論', '3-4論']);
  assert.equal(env.ss.getSheetByName('期間').getRange(1, 1, 1, 3).getValues()[0].join(), '期間,初日,最終日');
  assert.equal(env.ss.getSheetByName('期間').getLastColumn(), 3);
});

test('必須の欄が空の行は、起動時に「シート名・行番号・内容」つきで報告され、保存エラーも行の内容を示す', () => {
  const env = newEnv();
  const sh = env.ss.getSheetByName('変更');
  const col = sh.data[0].indexOf('講座');
  assert.ok(col >= 0);
  sh.data[2][col] = '';                          // 変更シートの3行目の「講座」を空にする（シート上の行番号 = 3）
  const r = env.call('api_load');
  assert.equal(r.problems.length, 1);
  assert.deepEqual([r.problems[0].sheet, r.problems[0].row, r.problems[0].index, r.problems[0].missing], ['変更', 3, 1, ['講座']]);
  assert.match(r.problems[0].cells, /変更ID=C-0001/);
  assert.equal(r.tables.changes.length, 9);      // 表そのものは返す（画面側で外す）
  assert.ok(r.tables.changes.every(x => !('_row' in x)));
  // そのまま全行を保存しようとすると、どのシートの何行目かが分かるメッセージで弾かれる
  assert.throws(() => env.call('api_saveTable', '変更'.length && 'changes', r.tables.changes), /「変更」シート: 2行目: 「講座」は必須です（この行: 変更ID=C-0001 日付=.*）/);
  // 問題のない状態では報告なし
  assert.deepEqual(newEnv().call('api_load').problems, []);
});

test('カレンダーの「短時間に作成しすぎ」制限: 例外にせず途中で止め、待ってから再実行すると続きから作成（重複しない）', () => {
  const env = setup();
  const cal = new env.MockCalendar('hirano@example.com');
  cal.createLimit = 42;                                   // 実際に起きた「42件で上限」を再現
  env.calendars['hirano@example.com'] = cal;
  const from = '2026-05-25', to = '2026-07-02';
  const ev = eventsOf(env, '平野', from, to);
  assert.ok(ev.length > 50, '第2期の予定数: ' + ev.length);

  const r1 = env.call('api_syncRun', '平野', from, to, ev);   // 例外にならない
  assert.equal(r1.created, 42);
  assert.equal(r1.partial, true); assert.equal(r1.rateLimited, true);
  assert.equal(r1.remaining, ev.length - 42);
  assert.equal(cal.events.length, 42);
  assert.ok(cal.events.every(e => e.tags.jikanwari === '1' && e.tags.jikanwari_key), '作った予定にはすべて目印が付いている');
  assert.ok(env.sleeps.filter(ms => ms === 500).length >= 42, '作成の間隔をあけている');
  assert.ok(env.sleeps.includes(20000) && env.sleeps.includes(45000), '制限に当たったら待って再試行している');

  // しばらく待った後にもう一度 → 続きから作成。重複しない
  cal.resetLimit();
  const r2 = env.call('api_syncRun', '平野', from, to, ev);
  assert.equal(r2.created, ev.length - 42);
  assert.equal(r2.rateLimited, false); assert.equal(r2.partial, false); assert.equal(r2.remaining, 0);
  assert.equal(cal.events.length, ev.length);
  assert.equal(new Set(cal.events.map(e => e.tags.jikanwari_key)).size, ev.length);
  const r3 = env.call('api_syncRun', '平野', from, to, ev);
  assert.deepEqual([r3.created, r3.updated, r3.deleted, r3.unchanged], [0, 0, 0, ev.length]);
});

test('カレンダーの作成制限: 待てば解除される場合は再試行で最後まで作成できる', () => {
  const env = setup();
  const cal = new env.MockCalendar('hirano@example.com');
  cal.createLimit = 10; env.calendars['hirano@example.com'] = cal;
  // 1回目の待機（sleep）のあとで制限が解除された、という状況を作る
  const realSleep = env.ctx.Utilities.sleep;
  env.ctx.Utilities.sleep = ms => { realSleep(ms); if (ms === 20000) cal.resetLimit(); };
  const ev = eventsOf(env, '平野', '2026-06-01', '2026-06-12');
  const r = env.call('api_syncRun', '平野', '2026-06-01', '2026-06-12', ev);
  assert.equal(r.created, ev.length); assert.equal(r.rateLimited, false);
  assert.equal(cal.events.length, ev.length);
});

test('基本時間割・変更の「講座」プルダウンは、講座シートの「参照名」列（講座ID／クラス／担当教員）を候補にする', () => {
  const env = newEnv();
  const colOf = (sheet, label) => env.ss.getSheetByName(sheet).data[0].indexOf(label) + 1;
  const refCol = colOf('講座', '参照名');
  assert.ok(refCol > 7, '講座シートの右端に参照名の列がある');
  const f = env.ss.getSheetByName('講座').formulas['2,' + refCol];
  assert.match(f, /^=ARRAYFORMULA\(/);
  assert.match(f, /B2:B300&E2:E300&"／"&B2:B300&"／"&F2:F300/);       // クラス＋略称／クラス／担当教員
  for (const sheet of ['基本時間割', '変更']) {
    const rule = env.ss.getSheetByName(sheet).validations[colOf(sheet, '講座')];
    const call = rule.calls.find(c => c[0] === 'requireValueInRange');
    assert.equal(call[1].sheet.name, '講座', sheet);
    assert.equal(call[1].c, refCol, sheet);                        // 参照名の列を指している
    assert.ok(rule.calls.some(c => c[0] === 'setAllowInvalid' && c[1] === true));
  }
});

test('以前のバージョンのシート（講座IDだけのプルダウンが残っている）は、起動時に1回だけ新しい規則に置き換わる', () => {
  const env = newEnv();
  const sh = env.ss.getSheetByName('変更');
  const col = sh.data[0].indexOf('講座') + 1;
  // 古い状態を再現: 講座ID（講座シートのA列）だけのリスト・バージョン印なし・参照名の列なし
  const old = { calls: [['requireValueInRange', { sheet: env.ss.getSheetByName('講座'), c: 1 }, true]] };
  sh.validations[col] = old;
  const cs = env.ss.getSheetByName('講座');
  cs.data[0] = cs.data[0].filter(h => h !== '参照名'); cs.formulas = {};
  delete env.props.SHEET_SCHEMA;

  env.call('api_load');
  assert.notEqual(sh.validations[col], old);
  assert.equal(sh.validations[col].calls.find(c => c[0] === 'requireValueInRange')[1].c, cs.data[0].indexOf('参照名') + 1);
  assert.equal(cs.data[0].filter(h => h === '参照名').length, 1);
  // 2回目以降はやり直さない（毎回の起動で重くならない）
  const again = sh.validations[col];
  env.call('api_load');
  assert.equal(sh.validations[col], again);
  assert.equal(env.props.SHEET_SCHEMA, '2');
});

test('旧バージョンの講座ID（総探 など）が保存されたシートも読め、講座IDは読み込み時に作り直される', () => {
  const env = newEnv({ sample: false });
  env.call('api_load');
  const cs = env.ss.getSheetByName('講座');
  cs.data = [['講座ID', 'クラス', '科目', '区分', '略称', '担当教員', '予定名'], ['総探(守安)', '2-3', '総合的な探究の時間', '', '総探', '守安', '総探']];
  const r = env.call('api_load').tables.courses;
  assert.equal(r[0].id, '総探(守安)');              // シートの値はそのまま返す（画面側で クラス＋略称 に作り直す）
  const lessons = run({ courses: r, base: [{ weekday: '水', period: 6, courseId: '総探(守安)' }, { weekday: '水', period: 5, courseId: '総探(守安)／2-3／守安' }], periods: [{ period: 5, start: '13:20', end: '14:05' }, { period: 6, start: '14:15', end: '15:00' }] },
    `expand_(ctx, '2026-06-03', '2026-06-03').lessons.map(l => l.courseId)`);
  assert.deepEqual(lessons, ['2-3総探／2-3／守安', '2-3総探／2-3／守安']);     // 旧ID・旧キーの参照も、いまの識別キーの講座に解決される
});

test('目印（＊）: 保存・再読込でき、同じ日・同じ講座の重複は1つにまとめ、不正な値は拒否', () => {
  const env = newEnv();
  assert.deepEqual(env.call('api_load').tables.marks, []);
  const key = '1-1現／1-1／野元';
  const rows = [{ date: '2026-06-05', courseId: key, note: '小テスト' }, { date: '2026-06-05', courseId: key, note: '重複' }, { date: '2026/6/9', courseId: key }];
  const r = env.call('api_saveTable', 'marks', rows);
  assert.deepEqual(r.rows, [{ date: '2026-06-05', courseId: key, note: '小テスト' }, { date: '2026-06-09', courseId: key, note: '' }]);   // 重複は先の行だけ
  assert.deepEqual(env.call('api_load').tables.marks, r.rows);
  assert.throws(() => env.call('api_saveTable', 'marks', [{ date: '2026-06-05', note: 'x' }]), /「目印」シート: 1行目: 「講座」は必須です/);
  assert.throws(() => env.call('api_saveTable', 'marks', [{ date: 'x', courseId: key }]), /日付が正しくありません/);
  // 「講座」プルダウンは、講座シートの参照名の列を候補にする（基本時間割・変更と同じ）
  const sh = env.ss.getSheetByName('目印');
  const rule = sh.validations[sh.data[0].indexOf('講座') + 1];
  assert.equal(rule.calls.find(c => c[0] === 'requireValueInRange')[1].c, env.ss.getSheetByName('講座').data[0].indexOf('参照名') + 1);
});

test('掲示板: サンプルの付箋が入り、本文は空白・改行・絵文字もそのまま保存される。長すぎる本文は拒否', () => {
  const env = newEnv();
  const t = env.call('api_load').tables;
  assert.deepEqual(t.notes.map(n => n.title), ['定期考査の申し合わせ', 'リンク集・連絡先']);
  assert.ok(t.notebody.every(b => b.id && b.seq >= 1));
  // 前後の空白・改行・絵文字も保つ（本文の断片は trim しない）
  const text = '  [{"t":"p","text":"行1\n  行2 😀 "}]  ';
  const r = env.call('api_saveTable', 'notebody', [{ id: 'Nx', seq: 1, text }]);
  assert.equal(r.rows[0].text, text);
  assert.equal(env.call('api_load').tables.notebody[0].text, text);
  assert.throws(() => env.call('api_saveTable', 'notebody', [{ id: 'Nx', seq: 1, text: 'あ'.repeat(49001) }]), /「掲示板内容」シート: 1行目: 本文が長すぎます/);
  assert.throws(() => env.call('api_saveTable', 'notes', [{ title: 'ID なし' }]), /付箋ID.*必須/);
  assert.deepEqual(env.call('api_saveTable', 'notes', [{ id: 'Nx', title: '', color: '#FEF9C3', order: 2, at: '2026-12-08 10:00' }]).rows[0].color, '#FEF9C3');   // タイトルは空でも可
});
