'use strict';
/**
 * 元の CSV（スプレッドシートの書き出し）を「正解」として、サンプルデータ + エンジンが
 * 同じ結果を出すかを確かめる。下段（日付×時限の時間割）と上段（講座ごとの第N回の日付）の両方。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { isDeepStrictEqual } = require('node:util');
const { newEnv, run, tablesOf, loadCsv, K } = require('./helpers.js');

const YEAR = 2026;
// CSV の「選」（現代文探究の選択クラス）は、学年が読み取れるよう「3選」として登録している
const CLASS_NAME = { 選: '3選' };
const NO_CLASS_IN_CSV = ['総探', 'LHR'];
const iso = (md) => { const [m, d] = md.split('/').map(Number); return `${YEAR}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`; };

// 上段の列 → 講座ID
const TOP_COLUMNS = {};
['1-1', '1-2', '1-3', '1-4'].forEach((c, i) => {
  TOP_COLUMNS[3 + i] = c + '現'; TOP_COLUMNS[7 + i] = c + '古'; TOP_COLUMNS[11 + i] = c + '漢';
});
['2-1', '2-2', '2-3', '2-4'].forEach((c, i) => { TOP_COLUMNS[15 + i] = c + '論'; });
TOP_COLUMNS[19] = '2sv古'; TOP_COLUMNS[20] = '2sv漢';
['3-1', '3-2', '3-3', '3-4'].forEach((c, i) => { TOP_COLUMNS[21 + i] = c + '論'; });
TOP_COLUMNS[25] = '3sv古全'; TOP_COLUMNS[26] = '3sv古文';

const TERMS = [
  { csv: 'term1.csv', name: '第1期', no: 1 },
  { csv: 'term2.csv', name: '第2期', no: 2 }
];

for (const t of TERMS) {
  const rows = loadCsv(t.csv);
  // サーバー（シートの読み書き）を一度通した表データを、画面側のエンジンで計算する
  const tables = tablesOf(newEnv());
  const term = tables.terms.find(x => x.no === t.no);

  test(`${t.name}: 下段（日付×時限の時間割）がCSVと一致する`, () => {
    const classes = rows[23].slice(3, 18);
    const teachers = rows[22].slice(18, 22);
    const expected = {};
    let first = null, last = null;
    for (const r of rows.slice(24)) {
      if (!r[0]) continue;
      const date = iso(r[0]);
      first = first || date; last = date;
      const key = `${date}|${r[2]}`;
      const cls = {}, tch = {};
      classes.forEach((c, i) => { if (r[3 + i]) cls[CLASS_NAME[c] || c] = r[3 + i]; });
      teachers.forEach((n, i) => { if (r[18 + i]) tch[n] = r[18 + i]; });
      expected[key] = { cls, tch };
    }
    const tt = run(tables, `expand_(ctx, '${first}', '${last}')`);
    const actual = {};
    for (const l of tt.lessons) {
      const key = `${l.date}|${l.period}`;
      const a = actual[key] || (actual[key] = { cls: {}, tch: {} });
      if (l.class && !NO_CLASS_IN_CSV.includes(l.abbr)) a.cls[l.class] = l.abbr;   // 総探・LHR は CSV にクラス列の記載がない
      if (l.teacher) a.tch[l.teacher] = l.label;
    }
    const diffs = [];
    const keys = new Set([...Object.keys(expected), ...Object.keys(actual)]);
    for (const k of keys) {
      const e = expected[k] || { cls: {}, tch: {} };
      const a = actual[k] || { cls: {}, tch: {} };
      if (!isDeepStrictEqual(e, a)) diffs.push({ k, expected: e, actual: a });
    }
    assert.deepEqual(diffs, [], 'CSVとの差分:\n' + JSON.stringify(diffs.slice(0, 5), null, 1));
    assert.ok(Object.keys(expected).length > 150);
  });

  test(`${t.name}: 上段（講座ごとの第N回の日付）がCSVと一致する`, () => {
    const counts = run(tables, `courseEntries_(ctx, '${term.from}', '${term.to}')`);
    const byId = Object.fromEntries(counts.courses.map(c => [c.courseId, c]));
    // 上段は 4行目以降、空行まで
    const body = [];
    for (let i = 3; i < rows.length && rows[i].slice(3, 27).some(Boolean); i++) body.push(rows[i]);
    const diffs = [];
    for (const [col, id] of Object.entries(TOP_COLUMNS)) {
      const expectedDates = body.map(r => r[col]).filter(Boolean).map(s => {
        const m = /^(\d+\/\d+)\((.)\)(.+)$/.exec(s);
        return { iso: iso(m[1]), wd: m[2], abbr: m[3] };
      });
      const actual = byId[K(id)].entries.map(e => ({ iso: e.date, wd: e.text.slice(-2, -1), abbr: e.abbr }));
      if (JSON.stringify(expectedDates) !== JSON.stringify(actual)) diffs.push({ id, expected: expectedDates.map(x => x.iso), actual: actual.map(x => x.iso) });
    }
    assert.deepEqual(diffs, []);
  });
}

test('第2期: 変更（交換）が授業時数に現れる（回数表の件数）', () => {
  const tables = tablesOf(newEnv());
  const by = (code, mutate) => Object.fromEntries(run(tables, code, mutate).courses.map(x => [x.courseId, x]));
  const range = "courseEntries_(ctx, '2026-05-25', '2026-07-02')";
  const act = by(range), base = by(range, 'T.changes = []');
  const delta = key => act[key].count - base[key].count;
  // 6/3 の 3-3論 は 3-4 に譲り、6/4 の 3-4論 は他教科へ → 3-3: -1, 3-4: 0, 3-1: 0（6/4→6/2で移動）
  assert.equal(delta(K('3-3論')), -1);
  assert.equal(delta(K('3-4論')), 0);
  assert.equal(delta(K('3-1論')), 0);
  // 1-3: 古→漢 に1回振り替え（担当は守安）
  assert.equal(delta(K('1-3古')), -1);
  assert.equal(delta(K('1-3漢')), 1);
  assert.deepEqual(act[K('1-3漢')].teachers, { 野元: 5, 守安: 1 });
});
