'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { newEnv, run, evalEngine, tablesOf, K } = require('./helpers.js');

const tables = tablesOf(newEnv());
const R = (code, mutate) => run(tables, code, mutate);

test('日付ユーティリティ', () => {
  assert.equal(evalEngine('weekdayOf_("2026-04-14")'), 2);           // 火
  assert.equal(evalEngine('mondayOf_("2026-04-19")'), '2026-04-13'); // 日曜 → 前の月曜
  assert.equal(evalEngine('addDays_("2026-02-28", 1)'), '2026-03-01');
  assert.equal(evalEngine('isIso_("2026-02-30")'), false);
  assert.equal(evalEngine('fmtMD_("2026-06-02")'), '6/2(火)');
});

test('期間外・週末・休業日は授業がなく、午前授業は最終時限で切れる', () => {
  const r = R(`expand_(ctx, '2026-04-13', '2026-05-06')`);
  const dates = [...new Set(r.lessons.map(l => l.date))];
  assert.ok(!dates.includes('2026-04-13'), '期間前の月曜');
  assert.ok(!dates.includes('2026-04-18') && !dates.includes('2026-04-19'), '週末');
  assert.ok(!dates.includes('2026-04-24') && !dates.includes('2026-04-29') && !dates.includes('2026-05-04'), '休業日');
  assert.equal(r.days['2026-04-24'].reason, '授業なし');
  assert.equal(Math.max(...r.lessons.filter(l => l.date === '2026-04-23').map(l => l.period)), 4, '午前授業');
});

test('期間は初日・最終日の両方が入って初めて有効（片方だけなら無視）', () => {
  // 第1期の最終日を消す → 有効な期間は第2期だけになり、4月は授業なし
  const r = R(`expand_(ctx, '2026-04-14', '2026-04-14')`, `T.terms[0].to = ''`);
  assert.equal(r.lessons.length, 0);
  assert.equal(r.days['2026-04-14'].reason, '期間外');
});

test('土曜授業と曜日振替（日程シートの「授業」）', () => {
  const r = R(`expand_(ctx, '2026-05-09', '2026-05-09')`,
    `T.days.push({ date: '2026-05-09', kind: '授業', weekday: '月', lastPeriod: '', note: '土曜授業（月曜日課）' })`);
  assert.ok(r.lessons.length > 0);
  assert.ok(r.lessons.some(l => l.courseId === K('1-1漢')), '月曜4限の 1-1漢');
  assert.equal(r.lessons.every(l => l.wd === 6), true);
});

test('期間が1つもなければ平日すべてが授業日', () => {
  const r = R(`expand_(ctx, '2026-08-03', '2026-08-04')`, `T.terms = []`);
  assert.ok(r.lessons.some(l => l.date === '2026-08-03'));
});

test('基本時間割の有効期間で学期ごとに切り替えられる', () => {
  const key = K('2-1論');
  const r = R(`courseEntries_(ctx, '2026-04-14', '2026-07-02').courses.find(c => c.courseId === ${JSON.stringify(key)})`,
    `T.base.filter(b => b.courseId === ${JSON.stringify(key)} && b.weekday === '木').forEach(b => { b.to = '2026-05-15'; })`);
  assert.ok(r.entries.filter(e => e.text.includes('(木)')).every(e => e.date <= '2026-05-15'));
});

test('変更: 削除→追加の順に適用され、適用できない操作は unapplied に出る', () => {
  const r = R(`expand_(ctx, '2026-05-01', '2026-05-31')`, `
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

test('重複チェック: 教員・クラスの二重登録を見つける', () => {
  const ok = R(`findConflicts_(expand_(ctx, '2026-06-01', '2026-06-05').lessons)`,
    `T.changes = [{ id: 'X', date: '2026-06-02', period: 3, op: '追加', courseId: '2-1論' }]`);
  assert.equal(ok.length, 0);   // 6/2 火3限: 野元・平野と守安の 2-1論 は別人・別クラス
  const bad = R(`findConflicts_(expand_(ctx, '2026-06-02', '2026-06-02').lessons)`,
    `T.changes = [{ id: 'X', date: '2026-06-02', period: 3, op: '追加', courseId: '3-1論' }, { id: 'X', date: '2026-06-02', period: 3, op: '追加', courseId: '3-2論' }]`);
  assert.ok(bad.some(x => x.type === 'teacher' && x.who === '平野'));
});

test('試算: 交換を登録したときに新しく生じる重複だけを返す', () => {
  const ops = [
    { date: '2026-06-09', period: 4, op: 'cancel', courseId: '3-2論' },
    { date: '2026-06-09', period: 1, op: 'add', courseId: '3-2論' } // 火1限は平野が 3sv古全 で授業中
  ];
  const pv = R(`previewOps_(ctx, ${JSON.stringify(ops)})`);
  assert.equal(pv.unapplied.length, 0);
  assert.ok(pv.conflicts.some(c => c.type === 'teacher' && c.who === '平野' && c.period === 1));
  const bad = R(`previewOps_(ctx, ${JSON.stringify([{ date: '2026-06-09', period: 6, op: 'cancel', courseId: '3-2論' }])})`);
  assert.equal(bad.unapplied.length, 1);
});

test('変更の組み立て: 交換・移動・削除・追加が時間割に反映され、IDは連番', () => {
  // 平野の 3-2論（6/9 火4限）と 3-1論（6/11 木4限）を交換
  const swap = R(`(function(){
    const ex = (d, p) => expand_(ctx, d, d).lessons.filter(l => l.period === p).map(l => l.courseId);
    const a = expand_(ctx, '2026-06-09', '2026-06-09').lessons.find(l => l.courseId === ${JSON.stringify(K('3-2論'))});
    const b = expand_(ctx, '2026-06-11', '2026-06-11').lessons.find(l => l.courseId === ${JSON.stringify(K('3-1論'))});
    const id = nextChangeId_(T.changes);
    const rows = changeRows_(ctx, opsSwap_(a, b), id, '交換テスト', '2026-06-01 10:00');
    T.changes = T.changes.concat(rows);
    const ctx2 = buildCtx_(toMasters_(T));
    const ex2 = (d, p) => expand_(ctx2, d, d).lessons.filter(l => l.period === p).map(l => l.courseId).sort();
    return { id, rows, tue: ex2('2026-06-09', 4), thu: ex2('2026-06-11', 4), conflicts: findConflicts_(expand_(ctx2, '2026-06-09', '2026-06-11').lessons).length };
  })()`);
  assert.equal(swap.id, 'C-0005');                 // サンプルには C-0004 までがある
  assert.equal(swap.rows.length, 4);
  assert.deepEqual(swap.rows.map(r => r.op), ['削除', '削除', '追加', '追加']);
  assert.ok(swap.rows.every(r => r.teacher === '' && r.note === '交換テスト'));  // 担当は講座どおりなので空
  assert.deepEqual(swap.tue, [K('1-3古'), K('3-1論')].sort());
  assert.deepEqual(swap.thu, [K('1-3漢'), K('3-2論')].sort());
  assert.equal(swap.conflicts, 0);

  // 移動（他教科との交換）: 担当を変える（代講）と担当欄に入る
  const mv = R(`(function(){
    const a = expand_(ctx, '2026-06-09', '2026-06-09').lessons.find(l => l.courseId === ${JSON.stringify(K('3-2論'))});
    const rows = changeRows_(ctx, opsMove_(a, '2026-06-10', 7, '北川'), 'C-9', '代講', '');
    return rows;
  })()`);
  assert.deepEqual(mv.map(r => [r.op, r.date, r.period, r.teacher]), [['削除', '2026-06-09', 4, ''], ['追加', '2026-06-10', 7, '北川']]);

  // 休講・補講
  const c = R(`changeRows_(ctx, opsCancel_({ date: '2026-06-09', period: 4, courseId: '3-2論' }), 'C-8', '', '')`);
  assert.deepEqual(c.map(r => r.op), ['削除']);
  const a = R(`changeRows_(ctx, opsAdd_('3-2論', '2026-06-09', 7, ''), 'C-7', '補講', '')`);
  assert.deepEqual(a.map(r => [r.op, r.period, r.note]), [['追加', 7, '補講']]);
});

test('回数表: 講座ごとの回数・実施日数・変更による追加の印', () => {
  const c = R(`courseEntries_(ctx, '2026-04-14', '2026-05-15')`);
  assert.equal(c.total, 170);
  const by = n => c.courses.find(x => x.courseId === K(n));
  assert.equal(by('1-1現').count, 8);
  assert.equal(by('3sv古全').count, 8);      // 4日 × 2コマ
  assert.equal(by('3sv古全').days, 4);       // 実施日数
  assert.deepEqual(by('3sv古全').entries[0].periods, [1, 2]);
  assert.ok(by('3-3論').entries.some(e => e.date === '2026-05-07' && e.changed));   // 5/7 は 3-4 から 3-3 へ
  assert.ok(!by('3-4論').entries.some(e => e.date === '2026-05-07'));
});

test('カレンダー予定: 連続する同じ講座は1つに（昼休みはまたがない）、変更は説明に残る', () => {
  const ev = R(`buildEvents_(ctx, '平野', '2026-06-02', '2026-06-02', { merge: true })`);
  assert.deepEqual(ev.events.map(e => [e.title, e.start, e.end]), [
    ['3sv全', '09:00', '10:40'], ['3-4論', '10:50', '11:35'], ['3-2論', '11:45', '12:30'], ['3-1論', '15:10', '15:55']
  ]);
  const swap = ev.events.find(e => e.title === '3-1論');
  assert.equal(swap.changed, true); assert.equal(swap.colorId, '6');
  assert.match(swap.description, /【時間割変更】田部先生 政経と交換/);
  assert.equal(R(`buildEvents_(ctx, '平野', '2026-06-02', '2026-06-02', { merge: false })`).events.length, 5);
  const lunch = R(`buildEvents_(ctx, '平野', '2026-06-02', '2026-06-02', { merge: true })`, `T.base.push({ weekday: '火', period: 5, courseId: '3-2論' })`);
  assert.equal(lunch.events.filter(e => e.title === '3-2論').length, 2);
});

test('カレンダー予定: 時限の時刻が未設定なら登録せず skipped に出す', () => {
  const ev = R(`buildEvents_(ctx, '平野', '2026-06-02', '2026-06-02', { merge: true })`, `T.periods = T.periods.filter(p => p.period !== 7)`);
  assert.equal(ev.skipped.length, 1);
  assert.equal(ev.skipped[0].period, 7);
});

test('色: 学年はクラス欄の先頭の半角 1〜3、科目は同名なら同色、教員は設定色を優先して自動色を補う', () => {
  assert.deepEqual(['1', '1-2', '2sv', '3選', '3', '選', 'A1', '４', '１-1', '0', ''].map(c => evalEngine(`gradeOf_(${JSON.stringify(c)})`)), [1, 1, 2, 3, 3, 0, 0, 0, 0, 0, 0]);
  assert.equal(evalEngine('classError_("")'), '');
  assert.equal(evalEngine('classError_("2sv")'), '');
  assert.match(evalEngine('classError_("選")'), /学年が読み取れません/);

  const m = R('m');
  assert.equal(m.courses.find(c => c.id === '3選現探').grade, 3);
  assert.equal(m.courses.find(c => c.id === '3年総探').grade, 3);   // クラス「3年」→ 3年
  const lesson = R(`expand_(ctx, '2026-06-02', '2026-06-02')`).lessons.find(l => l.courseId === K('1-1現'));
  assert.equal(lesson.grade, 1);

  const sc = R('subjectColors_(m.courses, m.colors)');
  const subjects = [...new Set(m.courses.map(c => c.subject))];
  assert.deepEqual(Object.keys(sc), subjects);                            // 科目名ごとに1つ（言語文化は 1-1古/1-1漢… すべて同じ色）
  assert.equal(new Set(Object.values(sc)).size, subjects.length);         // 科目どうしは別の色
  assert.ok(Object.values(sc).every(c => evalEngine('SUBJECT_PALETTE').includes(c)));   // 自動色は淡色パレットから
  assert.deepEqual(R('subjectColors_(m.courses, m.colors)'), sc);         // 何度求めても同じ

  const tc = R('teacherColors_(m.teachers)');
  assert.ok(Object.values(tc).every(c => /^#[0-9a-f]{6}$/.test(c)));
  assert.equal(new Set(Object.values(tc)).size, 4);
  const set = R('teacherColors_(m.teachers)', `T.teachers[1].color = '#ff0000'`);
  assert.equal(set['守安'], '#ff0000');
  assert.equal(set['野元'], tc['野元']);                                   // 他の教員の自動色は変わらない
  assert.equal(evalEngine('hslToHex_(0, 100, 50)'), '#ff0000');
});

test('講座IDは クラス＋略称 で自動作成。同じクラス・略称でも担当教員が違えば別の講座（総探・LHR など）', () => {
  const m = R('m');
  assert.deepEqual(m.courses.filter(c => c.abbr === '総探').map(c => c.key), ['2-3総探／2-3／守安', '3年総探／3年／平野']);
  assert.equal(m.courses.find(c => c.abbr === 'LHR').key, '2-3LHR／2-3／守安');
  assert.ok(m.courses.every(c => c.id === c.class + c.abbr));

  // 水曜6限は 守安の「2-3総探」と 平野の「3年総探」が同時に入っているが、別の講座・別のクラスなので重複ではない
  const wed = R(`expand_(ctx, '2026-06-03', '2026-06-03')`);
  const at6 = wed.lessons.filter(l => l.period === 6 && l.abbr === '総探');
  assert.deepEqual(at6.map(l => [l.courseId, l.class, l.teacher]), [['2-3総探／2-3／守安', '2-3', '守安'], ['3年総探／3年／平野', '3年', '平野']]);
  assert.equal(R(`findConflicts_(expand_(ctx, '2026-06-03', '2026-06-03').lessons)`).length, 0);

  // 回数表も別々に数える
  const c = R(`courseEntries_(ctx, '2026-05-25', '2026-07-02')`).courses;
  assert.equal(c.find(x => x.courseId === '2-3総探／2-3／守安').count, 12);   // 水5・6限 × 6週
  assert.equal(c.find(x => x.courseId === '3年総探／3年／平野').count, 6);    // 水6限 × 6週

  // 同じクラス・略称に担当教員が2人（同じクラスに二人でかかる）: 別の講座として両方が数えられ、片方だけを削除できる
  const two = R(`(function(){
    T.courses.push({ id: '', class: '2-3', subject: '総合的な探究の時間', part: '', abbr: '総探', teacher: '北川', eventName: '総探' });
    T.base.push({ weekday: '水', period: 6, courseId: '2-3総探／2-3／北川' });
    const m2 = toMasters_(T); const c2 = buildCtx_(m2);
    const at = () => expand_(c2, '2026-06-03', '2026-06-03').lessons.filter(l => l.period === 6 && l.abbr === '総探').map(l => l.teacher);
    const before = at();
    c2.m.changes = [{ id: 'X', date: '2026-06-03', period: 6, op: 'cancel', courseId: '2-3総探／2-3／北川', teacher: '', note: '', at: '' }];
    return { before: before, after: at(), keys: m2.courses.filter(c => c.abbr === '総探').map(c => c.key) };
  })()`);
  assert.deepEqual(two.before.slice().sort(), ['北川', '平野', '守安'].sort());
  assert.equal(two.before.length, 3);
  assert.deepEqual(two.after.slice().sort(), ['平野', '守安'].sort());   // 北川の分だけ消え、同じクラス・略称の守安の分は残る
  assert.equal(new Set(two.keys).size, 3);
});

test('旧形式（講座IDだけ）の参照は、IDが一意の講座にだけ使える。曖昧なら適用できない変更になる', () => {
  const ok = R(`expand_(ctx, '2026-06-02', '2026-06-02')`, `T.changes = [{ id: 'X', date: '2026-06-02', period: 3, op: '削除', courseId: '3-4論' }]`);
  assert.equal(ok.unapplied.length, 0);
  assert.equal(ok.cancelled[0].courseId, K('3-4論'));          // 内部では識別キーに解決される
  const ng = R(`expand_(ctx, '2026-06-03', '2026-06-03')`, `T.courses.push({ id: '', class: '2-3', subject: 's', part: '', abbr: '総探', teacher: '北川', eventName: '' }); T.changes = [{ id: 'X', date: '2026-06-03', period: 6, op: '削除', courseId: '2-3総探' }]`);
  assert.equal(ng.unapplied.length, 1);   // 同じ「2-3総探」が2つ（守安・北川）あるので、IDだけでは決められない
  assert.match(ng.unapplied[0].reason, /講座の表にありません/);
  // 変更の記録を作るときは、旧形式のIDも識別キーに直して書く
  const rows = R(`changeRows_(ctx, opsCancel_({ date: '2026-06-02', period: 3, courseId: '3-4論' }), 'X', '', '')`);
  assert.equal(rows[0].courseId, K('3-4論'));
});

test('講座の表の検査と、キー変更時の参照の付け替え', () => {
  const rows = (...cs) => cs.map(([cls, abbr, teacher]) => ({ class: cls, abbr, teacher, subject: 's' }));
  const err = rs => evalEngine(`courseRowsError_(${JSON.stringify(rs)})`);
  assert.equal(err(rows(['2-3', '総探', '守安'], ['3年', '総探', '平野'], ['2-3', '総探', '平野'], ['2-3', 'LHR', '守安'])), '');   // クラスか略称か担当が違えばよい
  assert.match(err(rows(['2-3', '総探', '守安'], ['2-3', '総探', '守安'])), /2行目: クラス・略称・担当教員の組み合わせ「2-3総探／2-3／守安」が重複しています/);
  assert.match(err(rows(['2-3', '総探', '守安'], ['3年／A', 'LHR', '守安'])), /「／」は使えません/);
  assert.equal(err([{ class: '', abbr: '', teacher: '' }]), '');   // 空行は無視
  assert.equal(evalEngine(`courseIdOf_(' 2-3 ', '総探')`), '2-3総探');

  const map = { '2-3総探／2-3／守安': '2-3総探／2-3／北川' };
  const out = evalEngine(`remapCourseRefs_([{ courseId: '2-3総探／2-3／守安', x: 1 }, { courseId: '2-3LHR／2-3／守安' }], ${JSON.stringify(map)})`);
  assert.deepEqual(out.map(r => r.courseId), ['2-3総探／2-3／北川', '2-3LHR／2-3／守安']);
});


test('色の設定: 学年は濃色パレット・科目は淡色パレットから選べ、設定がなければ標準色', () => {
  // 標準の学年色は系統がはっきり違う（青・黄・赤紫）。色相の差が大きいこと
  const g = evalEngine('gradeColors_([])');
  const hue = hex => { const [r, gg, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255); const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b), d = mx - mn;
    let h = d === 0 ? 0 : mx === r ? ((gg - b) / d) % 6 : mx === gg ? (b - r) / d + 2 : (r - gg) / d + 4; h = Math.round(h * 60); return (h + 360) % 360; };
  const hs = [g[1], g[2], g[3]].map(hue);
  const diff = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
  assert.ok(diff(hs[0], hs[1]) >= 50 && diff(hs[1], hs[2]) >= 50 && diff(hs[0], hs[2]) >= 50, '学年の標準色の色相: ' + hs);
  assert.ok(evalEngine('GRADE_PALETTE').includes(g[1]) && evalEngine('GRADE_PALETTE').includes(g[2]) && evalEngine('GRADE_PALETTE').includes(g[3]));

  const rows = [{ kind: '学年', name: '2', color: '#0f766e' }, { kind: '科目', name: '論理国語', color: '#fce7f3' }, { kind: '学年', name: '9', color: '#000000' }, { kind: '科目', name: '現代の国語', color: 'red' }];
  const g2 = evalEngine(`gradeColors_(${JSON.stringify(rows)})`);
  assert.equal(g2[2], '#0f766e'); assert.equal(g2[1], g[1]); assert.equal(g2[9], undefined);     // 不正な行は無視
  const auto = R('subjectColors_(m.courses, [])');
  const set = R(`subjectColors_(m.courses, ${JSON.stringify(rows)})`);
  assert.equal(set['論理国語'], '#fce7f3');
  assert.equal(set['現代の国語'], auto['現代の国語']);                    // 不正な色は無視して自動色
  assert.equal(set['言語文化'], auto['言語文化']);                         // 他の科目の自動色は動かない
  // 色の表（サーバー経由）がマスタに入る
  assert.deepEqual(R('m.colors', `T.colors = [{ kind: '学年', name: '1', color: '#111827' }]`), [{ kind: '学年', name: '1', color: '#111827' }]);
});

test('回数表のまとまり: 科目・担当者・クラスのうち2つ以上が違えば別、クラスだけが違うのは同じ', () => {
  const g = cols => evalEngine(`courseGroupIndex_(${JSON.stringify(cols)})`);
  const c = (subject, teacher, cls) => ({ subject, teacher, class: cls });
  assert.deepEqual(g([c('現代の国語', '野元', '1-1'), c('現代の国語', '野元', '1-2'), c('現代の国語', '野元', '1-3')]), [0, 0, 0]);   // クラスのみ違う
  assert.deepEqual(g([c('論', 'A', '1-1'), c('論', 'B', '1-1')]), [0, 0]);                  // 担当者だけ違う → 同じ（違いは1つ）
  assert.deepEqual(g([c('論', 'A', '1-1'), c('国', 'A', '1-1')]), [0, 0]);                  // 科目だけ違う → 同じ（違いは1つ）
  assert.deepEqual(g([c('論', 'A', '1-1'), c('論', 'B', '1-2')]), [0, 1]);                  // 担当者とクラス → 別
  assert.deepEqual(g([c('論', 'A', '1-1'), c('国', 'A', '1-2')]), [0, 1]);                  // 科目とクラス → 別
  assert.deepEqual(g([c('論', 'A', '1-1'), c('国', 'B', '1-1')]), [0, 1]);                  // 科目と担当者 → 別
  assert.deepEqual(g([c('論', 'A', '1-1'), c('国', 'B', '2-1'), c('国', 'B', '2-2')]), [0, 1, 1]);
  assert.deepEqual(g([]), []);

  // サンプル（第2期）の列の並び: 現×4 / 古×4 / 漢×4 / 2年論×4 / 2sv(古・漢) / 3年論×4 / 3選 / 3sv(古全・古文) / 総探 / 総探 / LHR
  const groups = R(`(function(){ const cols = courseEntries_(ctx, '2026-05-25', '2026-07-02').courses.filter(c => c.count > 0);
    const gi = courseGroupIndex_(cols); const sizes = []; gi.forEach(x => { sizes[x] = (sizes[x] || 0) + 1; }); return sizes; })()`);
  assert.deepEqual(groups, [4, 4, 4, 4, 2, 4, 1, 2, 1, 1, 1]);
});

test('回数表の目印（＊）: 講座ごと・日付ごと。旧形式の講座の参照でも付き、存在しない講座の目印は無視', () => {
  const key = K('1-1現');
  const marks = [{ date: '2026-06-05', courseId: key, note: '小テスト' }, { date: '2026-06-10', courseId: '1-2現', note: '' }, { date: '2026-06-08', courseId: key, note: '授業のない日' }, { date: '2026-06-09', courseId: 'ない／x／y' }];
  const c = R(`courseEntries_(ctx, '2026-06-01', '2026-06-30').courses`, `T.marks = ${JSON.stringify(marks)}`);
  const by = n => c.find(x => x.courseId === K(n));
  const m11 = by('1-1現').entries.filter(e => e.marked);
  assert.deepEqual(m11.map(e => [e.date, e.markNote]), [['2026-06-05', '小テスト']]);
  assert.deepEqual(by('1-2現').entries.filter(e => e.marked).map(e => e.date), ['2026-06-10']);   // 旧形式（講座IDだけ）でも付く
  assert.equal(by('1-3現').entries.some(e => e.marked), false);                                    // ほかの講座には付かない
  assert.equal(c.every(x => x.entries.every(e => !e.marked || ['2026-06-05', '2026-06-10'].includes(e.date))), true);
});

test('掲示板: 付箋 ⇄ 保存用の表。長い本文は分割され、絵文字を途中で切らず、壊れた本文は内容を残す', () => {
  const T = tablesOf(newEnv());
  const notes = R(`notesFromTables_(T)`);
  assert.deepEqual(notes.map(n => [n.title, n.blocks.length, n.broken]), [['定期考査の申し合わせ', 6, false], ['リンク集・連絡先', 3, false]]);
  assert.deepEqual(notes[0].blocks.map(b => b.t), ['h', 'ul', 'h', 'table', 'p', 'link']);

  // 表に戻して、もう一度付箋にしても同じ
  const back = evalEngine(`(function(){ const n = ${JSON.stringify(notes)}; const t = tablesFromNotes_(n); return notesFromTables_(t); })()`);
  assert.deepEqual(back.map(n => n.blocks), notes.map(n => n.blocks));
  assert.deepEqual(back.map(n => n.id), notes.map(n => n.id));

  // 長い本文（30000文字ごとに分割）。境目に絵文字（サロゲートペア）があっても壊れない
  const big = 'あ'.repeat(29999) + '😀' + 'い'.repeat(31000);
  const r = evalEngine(`(function(){ const n = [{ id: 'N1', title: 't', color: '', order: 1, at: '', blocks: [{ t: 'p', text: ${JSON.stringify(big)} }] }];
    const t = tablesFromNotes_(n); const back = notesFromTables_(t);
    return { parts: t.notebody.length, seqs: t.notebody.map(x => x.seq), ok: back[0].blocks[0].text === ${JSON.stringify(big)}, maxLen: Math.max(...t.notebody.map(x => x.text.length)),
      lone: t.notebody.some(x => /[\uD800-\uDBFF]$/.test(x.text) || /^[\uDC00-\uDFFF]/.test(x.text)) }; })()`);
  assert.ok(r.parts >= 3 && r.seqs.join() === '1,2,3'.slice(0, r.parts * 2 - 1));
  assert.equal(r.ok, true); assert.equal(r.lone, false); assert.ok(r.maxLen <= 30000);

  // 順（seq）がばらばらでも正しく結合。本文が壊れていても内容（raw）を残し、保存し直しても消えない
  const broken = evalEngine(`(function(){ const t = { notes: [{ id: 'B', title: '壊れ', order: 1 }], notebody: [{ id: 'B', seq: 2, text: 'ってる' }, { id: 'B', seq: 1, text: '{壊れ' }] };
    const n = notesFromTables_(t); const t2 = tablesFromNotes_(n); return { broken: n[0].broken, raw: n[0].raw, saved: t2.notebody.map(x => x.text).join('') }; })()`);
  assert.deepEqual(broken, { broken: true, raw: '{壊れってる', saved: '{壊れってる' });
  assert.deepEqual(evalEngine(`tablesFromNotes_([{ id: 'E', title: '', color: '', order: 1, at: '', blocks: [] }]).notebody`), [{ id: 'E', seq: 1, text: '[]' }]);
});

test('掲示板: URL の自動リンク・安全なURLだけ許可・要約・検索・表の貼り付け', () => {
  const lk = t => evalEngine(`linkify_(${JSON.stringify(t)}, s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'))`);
  assert.equal(lk('見て https://example.com/a?x=1&y=2 です'), '見て <a href="https://example.com/a?x=1&amp;y=2" target="_blank" rel="noopener noreferrer">https://example.com/a?x=1&amp;y=2</a> です');
  assert.equal(lk('（https://example.com/p）。'), '（<a href="https://example.com/p" target="_blank" rel="noopener noreferrer">https://example.com/p</a>）。');   // 括弧・句点はリンクに含めない
  assert.equal(lk('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');                                                       // タグはそのまま文字として出る
  assert.equal(lk('"https://x.example"'), '&quot;<a href="https://x.example" target="_blank" rel="noopener noreferrer">https://x.example</a>&quot;');
  const safe = u => evalEngine(`safeUrl_(${JSON.stringify(u)})`);
  assert.equal(safe(' https://a.example/x '), 'https://a.example/x'); assert.equal(safe('mailto:a@b.example'), 'mailto:a@b.example');
  for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'ftp://x', '//x.example', '', 'https:/x']) assert.equal(safe(bad), '', bad);

  const note = (blocks, title = 't') => ({ id: 'N', title, blocks });
  const snip = n => evalEngine(`noteSnippet_(${JSON.stringify(n)})`);
  assert.equal(snip(note([{ t: 'h', text: '見出し' }, { t: 'p', text: '  本文\n  です ' }])), '本文 です');   // 見出し以外を優先
  assert.equal(snip(note([{ t: 'h', text: '見出しだけ' }])), '見出しだけ');
  assert.equal(snip(note([{ t: 'table', rows: [['氏名', '科目'], ['a', 'b']] }])), '氏名 | 科目');
  assert.equal(snip(note([{ t: 'link', label: '共有', url: 'https://x.example' }])), '↗ 共有');
  assert.equal(snip(note([])), '');
  const hit = (n, q) => evalEngine(`noteSearchText_(${JSON.stringify(n)})`).toLowerCase().includes(q.toLowerCase());
  const n2 = note([{ t: 'table', rows: [['氏名', '科目'], ['平野', '論理国語']] }, { t: 'link', label: '共有フォルダ', url: 'https://drive.example/abc' }], '考査');
  assert.ok(hit(n2, '考査') && hit(n2, '論理国語') && hit(n2, '共有フォルダ') && hit(n2, 'DRIVE.example') && !hit(n2, '存在しない'));
  const tsv = t => evalEngine(`parseTsv_(${JSON.stringify(t)})`);
  assert.deepEqual(tsv('a\tb\r\nc\td\r\n'), [['a', 'b'], ['c', 'd']]);
  assert.deepEqual(tsv('x'), [['x']]);
  assert.match(evalEngine('newNoteId_()'), /^N[0-9a-z]+$/);
});
