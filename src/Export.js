/**
 * Export.js — 期間の集計と時間割を、元の CSV と同じ並びでシートに書き出す
 *
 *   上段: 講座ごとの「第N回 → 日付」の一覧（先頭に授業時数）
 *   下段: 日付 × 時限 のクラス別・教員別の時間割（変更の備考つき）
 */

function exportSheetName_(name) {
  return ('出力_' + String(name || '').replace(/[\[\]\*\?\/\\:]/g, '_')).slice(0, 90);
}

/** 書き出す行列（シートに触らない部分。テストしやすいよう分離） */
function buildExportGrid_(ctx, from, to) {
  const m = ctx.m;
  const counts = countRange_(ctx, from, to);
  const act = expand_(ctx, from, to);

  // ---- 上段
  const courses = counts.courses.filter(c => c.count > 0 || c.base > 0);
  const maxEntries = courses.reduce((a, c) => Math.max(a, c.entries.length), 0);
  const top = [];
  top.push(['', '', ''].concat(courses.map(c => c.abbr)));
  top.push(['', '', ''].concat(courses.map(c => c.subject)));
  top.push(['', '', ''].concat(courses.map(c => c.class)));
  top.push(['', '', '授業時数'].concat(courses.map(c => c.count)));
  top.push(['', '', '基本時間割との差'].concat(courses.map(c => c.delta === 0 ? '' : (c.delta > 0 ? '+' + c.delta : String(c.delta)))));
  for (let i = 0; i < maxEntries; i++) {
    top.push(['', '', '第' + (i + 1) + '回'].concat(courses.map(c => {
      const e = c.entries[i];
      if (!e) return '';
      const times = e.periods.length > 1 ? ' ×' + e.periods.length : '';
      return e.text + c.abbr + times + (e.changed ? ' ★' : '');
    })));
  }

  // ---- 下段
  const classes = [], teachers = m.teachers.map(t => t.name);
  m.courses.forEach(c => { if (c.class && classes.indexOf(c.class) < 0) classes.push(c.class); });
  act.lessons.forEach(l => { if (l.teacher && teachers.indexOf(l.teacher) < 0) teachers.push(l.teacher); });
  const periodNos = m.periods.map(p => p.period).sort((a, b) => a - b);

  const noteAt = {};   // 日付|時限 → 備考
  const addNote = (l) => { if (l.note) { const k = l.date + '|' + l.period; (noteAt[k] = noteAt[k] || []); if (noteAt[k].indexOf(l.note) < 0) noteAt[k].push(l.note); } };
  act.lessons.forEach(addNote);
  act.cancelled.forEach(addNote);

  const header = ['日付', '曜日', '時限', '時間'].concat(classes, teachers.map(t => t + '（教員）'), ['変更の備考']);
  const lower = [header];
  Object.keys(act.days).sort().forEach(iso => {
    const st = act.days[iso];
    const dayLessons = act.lessons.filter(l => l.date === iso);
    if (!st.isClassDay && !dayLessons.length) return;
    const maxP = dayLessons.reduce((a, l) => Math.max(a, l.period), 0);
    let bp = (ctx.baseByWd[st.usedWd] || []).reduce((a, b) => Math.max(a, b.period), 0);
    if (st.lastPeriod) bp = Math.min(bp, st.lastPeriod);
    const lim = Math.max(bp, maxP);
    periodNos.forEach(p => {
      if (p > lim) return;
      const here = dayLessons.filter(l => l.period === p);
      const per = ctx.periodByNo[p];
      const row = [iso, WEEKDAY_CHARS[st.wd], p, per ? per.start + '-' + per.end : ''];
      classes.forEach(c => { row.push(here.filter(l => l.class === c).map(l => l.abbr).join(' / ')); });
      teachers.forEach(t => { row.push(here.filter(l => l.teacher === t).map(l => l.label).join(' / ')); });
      row.push((noteAt[iso + '|' + p] || []).join(' / '));
      lower.push(row);
    });
  });
  return { top: top, lower: lower, counts: counts };
}

/** 期間を新しいシートに書き出す。戻り値: { sheetName, gid, url } */
function exportRange_(from, to, name) {
  const ctx = buildCtx_(loadMasters_());
  const grid = buildExportGrid_(ctx, from, to);
  const ss = getSS_();
  const sheetName = exportSheetName_(name || (from + '〜' + to));
  let sh = ss.getSheetByName(sheetName);
  if (sh) { sh.clear(); } else { sh = ss.insertSheet(sheetName); }

  const width = Math.max(grid.top.reduce((a, r) => Math.max(a, r.length), 0), grid.lower[0].length, 4);
  const pad = rows => rows.map(r => { const x = r.slice(); while (x.length < width) x.push(''); return x; });

  const title = [[(name || '') + '  ' + fmtMD_(from) + ' 〜 ' + fmtMD_(to) + '　（授業時数 ' + grid.counts.total + '）'].concat(new Array(width - 1).fill(''))];
  const all = title.concat(pad(grid.top), [new Array(width).fill('')], pad(grid.lower));
  sh.getRange(1, 1, 1, width).setNumberFormat('@');
  sh.getRange(1, 1, all.length, width).setNumberFormat('@');
  sh.getRange(1, 1, all.length, width).setValues(all);

  sh.getRange(1, 1).setFontWeight('bold').setFontSize(12);
  const topH = 1 + grid.top.length;
  sh.getRange(2, 1, 5, width).setFontWeight('bold').setBackground('#eef2ff');
  const lowerStart = topH + 2;
  sh.getRange(lowerStart, 1, 1, width).setFontWeight('bold').setBackground('#e8eefc');
  sh.setFrozenRows(1);
  try { sh.autoResizeColumns(1, Math.min(width, 30)); } catch (e) { /* ignore */ }
  return { sheetName: sheetName, gid: sh.getSheetId(), url: ss.getUrl() + '#gid=' + sh.getSheetId() };
}
