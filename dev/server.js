'use strict';
/**
 * ローカル開発サーバー — Google に接続せず、ブラウザで画面を確認するためのもの。
 *   npm run dev            → http://localhost:8787  （サンプルデータ入り・今日は 2026-06-02 に固定）
 *   npm run dev -- --empty → 空のスプレッドシートで起動（初回の画面を確認）
 *   npm run dev -- --today=2026-05-12
 * データはメモリ上にあり、再起動すると消えます。カレンダーも画面上のモックです。
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { createEnv, SRC } = require('./mock-gas.js');

const args = process.argv.slice(2);
const flag = n => { const a = args.find(x => x === '--' + n || x.startsWith('--' + n + '=')); return a ? (a.split('=')[1] || true) : null; };
const today = flag('today') || '2026-06-02';
const port = Number(process.env.PORT || flag('port') || 8787);
const [Y, M, D] = today.split('-').map(Number);
const now = Date.UTC(Y, M - 1, D, 3, 0, 0); // 12:00 JST

const env = createEnv({ now });
if (!flag('empty')) env.call('api_loadSample');
if (!flag('empty') && !flag('nocal')) {
  // デモ用に平野先生のカレンダーIDを入れておく
  const t = env.call('api_getTable', 'teachers');
  t.find(x => x.name === '平野').calendarId = 'hirano@example.com';
  env.call('api_saveTable', 'teachers', t);
}

const SHIM = `<script>
window.google = { script: { run: (function () {
  function make(ok, err) {
    return new Proxy({}, { get: function (_, name) {
      if (name === 'withSuccessHandler') return function (f) { return make(f, err); };
      if (name === 'withFailureHandler') return function (f) { return make(ok, f); };
      return function () {
        var args = Array.prototype.slice.call(arguments);
        fetch('/rpc', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: name, args: args }) })
          .then(function (r) { return r.json(); })
          .then(function (j) { if (j.error) { (err || console.error)({ message: j.error }); } else { (ok || function () {})(j.result); } });
      };
    } });
  }
  return make(null, null);
})() } };
</script>`;

function page() {
  let html = fs.readFileSync(path.join(SRC, 'Index.html'), 'utf8');
  html = html.replace(/<\?!= include\('(\w+)'\) \?>/g, (_, n) => fs.readFileSync(path.join(SRC, n + '.html'), 'utf8'));
  return html.replace('</head>', SHIM + '</head>');
}

http.createServer((req, res) => {
  if (req.method === 'GET' && (req.url === '/' || req.url.startsWith('/?') || req.url.startsWith('/#'))) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(page());
  }
  if (req.method === 'GET' && req.url === '/__calendars') {
    const out = {};
    Object.keys(env.calendars).forEach(id => {
      out[id] = env.calendars[id].events.map(e => ({ title: e.title, start: e.start.toISOString(), end: e.end.toISOString(), color: e.color, description: e.description, tags: e.tags }));
    });
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify(out, null, 1));
  }
  if (req.method === 'POST' && req.url === '/rpc') {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      try {
        const { name, args } = JSON.parse(body);
        if (!/^[A-Za-z]\w*$/.test(name) || name.endsWith('_')) throw new Error('呼び出せない関数です: ' + name);
        res.end(JSON.stringify({ result: env.call(name, ...args) }));
      } catch (e) {
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }
  res.writeHead(404); res.end('not found');
}).listen(port, () => console.log(`http://localhost:${port}  （今日 = ${today}${flag('empty') ? '・空データ' : '・サンプルデータ'}）`));
