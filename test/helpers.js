'use strict';
const fs = require('fs');
const path = require('path');
const { createEnv } = require('../dev/mock-gas.js');

/** 新しいモック環境（サンプルデータ読み込み済みにもできる） */
function newEnv({ sample = true } = {}) {
  const env = createEnv();
  if (sample) env.call('api_loadSample');
  return env;
}

/** 引用符つきフィールドに対応した最小限の CSV パーサ */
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

function loadCsv(name) {
  return parseCsv(fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8'));
}

module.exports = { newEnv, parseCsv, loadCsv };
