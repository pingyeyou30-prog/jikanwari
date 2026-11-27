'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createEnv } = require('../dev/mock-gas.js');

/** サーバー側（Code.js）のモック環境。sample: true でサンプルデータ入り。 */
function newEnv({ sample = true } = {}) {
  const env = createEnv();
  if (sample) env.call('api_loadSample');
  return env;
}

/** 画面側の計算エンジン（Index.html の <script id="engine">）を単独で読み込む */
function loadEngine() {
  const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'Index.html'), 'utf8');
  const m = /<script id="engine">([\s\S]*?)<\/script>/.exec(html);
  if (!m) throw new Error('Index.html に <script id="engine"> がありません');
  const ctx = vm.createContext({ console, JSON, Math, Object, Array, String, Number, Date, RegExp, Error, Set, Map, isNaN });
  vm.runInContext(m[1], ctx, { filename: 'Index.html#engine' });
  return ctx;
}
const engineCtx = loadEngine();

/**
 * 表データ tables からマスタと ctx を作り、式 code を評価して JSON で返す。
 * mutate: tables（変数 T）を加工するコード
 */
function run(tables, code, mutate = '') {
  const src = `(function(){ const T = ${JSON.stringify(tables)}; ${mutate}; const m = toMasters_(T); const ctx = buildCtx_(m); return JSON.stringify(${code}); })()`;
  return JSON.parse(vm.runInContext(src, engineCtx));
}
/** 純粋な式を評価する */
function evalEngine(code) { return JSON.parse(vm.runInContext(`JSON.stringify(${code})`, engineCtx)); }

/** サーバー（モック）に保存されている全表 */
const tablesOf = env => env.call('api_load').tables;

/** CSV パーサ（引用符つきフィールド対応） */
function parseCsv(text) {
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}
const loadCsv = name => parseCsv(fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8'));

/** サンプルの講座IDから、講座の識別キー（講座ID／クラス／担当教員）を引く。ID が複数あるときは cls で絞る */
const SAMPLE_COURSES = tablesOf(newEnv()).courses;
function K(id, cls) {
  const hit = SAMPLE_COURSES.filter(c => c.id === id && (cls === undefined || c.class === cls));
  if (hit.length !== 1) throw new Error('講座 ' + id + ' が' + hit.length + '件あります');
  return hit[0].id + '／' + hit[0].class + '／' + hit[0].teacher;
}

module.exports = { newEnv, run, evalEngine, tablesOf, parseCsv, loadCsv, K };
