/**
 * Seed.js — サンプルデータ
 *
 * 国語科 4名（野元・守安・平野・北川）の 2026年度 1学期の時間割です。
 * 元の CSV（4/14〜5/15 と 5/25〜7/2）の内容を、このアプリのデータ形式に変換したもので、
 * 動作確認と「こう入力する」という見本を兼ねています。自分の学校のデータに置き換えて使ってください。
 */

function sampleTables_() {
  const teachers = ['野元', '守安', '平野', '北川'].map(n => ({ name: n, calendarId: '', note: '' }));

  const courses = [];
  const add = (id, cls, subject, part, abbr, teacher, eventName) =>
    courses.push({ id: id, class: cls, subject: subject, part: part, abbr: abbr, teacher: teacher, eventName: eventName });
  ['1-1', '1-2', '1-3', '1-4'].forEach(c => add(c + '現', c, '現代の国語', '', '現', '野元', c + '現'));
  ['1-1', '1-2', '1-3', '1-4'].forEach(c => add(c + '古', c, '言語文化', '古', '古', '守安', c + '言'));
  ['1-1', '1-2', '1-3', '1-4'].forEach(c => add(c + '漢', c, '言語文化', '漢', '漢', '野元', c + '言'));
  ['2-1', '2-2', '2-3', '2-4'].forEach(c => add(c + '論', c, '論理国語', '', '論', '守安', c + '論'));
  add('2sv古', '2sv', '古典探究', '古', '古', '守安', '2sv古');
  add('2sv漢', '2sv', '古典探究', '漢', '漢', '野元', '2sv古');
  ['3-1', '3-2', '3-3', '3-4'].forEach(c => add(c + '論', c, '論理国語', '', '論', '平野', c + '論'));
  add('選現探', '選', '現代文探究', '', '現探', '北川', '現探');
  add('3sv古全', '3sv', '古典探究', '全', '古全', '平野', '3sv全');
  add('3sv古文', '3sv', '古典探究', '文', '古文', '野元', '古文');
  add('総探(守安)', '', '総合的な探究の時間', '', '総探', '守安', '総探');
  add('総探(平野)', '', '総合的な探究の時間', '', '総探', '平野', '総探');
  add('LHR(守安)', '', 'ロングホームルーム', '', 'LHR', '守安', 'LHR');

  // 曜日 → 時限 → 講座ID
  const week = {
    '月': { 1: ['2-2論'], 2: ['2-3論'], 3: ['1-4現', '2-4論'], 4: ['1-1漢'], 5: ['2-1論', '3-3論'], 6: ['1-2漢', '3-1論'] },
    '火': { 1: ['1-2現', '3sv古全'], 2: ['3sv古全'], 3: ['1-1現', '3-4論'], 4: ['1-3古', '3-2論'], 5: ['選現探'], 6: ['2-3論', '選現探'] },
    '水': { 1: ['1-3現'], 2: ['1-2現'], 3: ['3sv古文', '選現探'], 4: ['3sv古文', '選現探'], 5: ['3-3論', '総探(守安)'], 6: ['総探(守安)', '総探(平野)'] },
    '木': { 1: ['2-4論'], 2: ['2-1論'], 3: ['3-4論'], 4: ['1-3漢', '3-1論'], 5: ['1-1古', '2sv漢'], 6: ['1-4漢', '2sv古'] },
    '金': { 1: ['1-4現'], 2: ['1-1現'], 3: ['1-2古', '1-3現'], 4: ['1-4古'], 5: ['2-2論', '3-2論'], 6: ['LHR(守安)'] }
  };
  const base = [];
  Object.keys(week).forEach(wd => {
    Object.keys(week[wd]).forEach(p => {
      week[wd][p].forEach(id => base.push({ weekday: wd, period: Number(p), courseId: id, from: '', to: '' }));
    });
  });

  const terms = [
    { name: '第1期', from: '2026-04-14', to: '2026-05-15' },
    { name: '第2期', from: '2026-05-25', to: '2026-07-02' }
  ];

  const days = [
    { date: '2026-04-23', kind: '授業', weekday: '', lastPeriod: 4, note: '午前授業' },
    { date: '2026-04-24', kind: '休業', weekday: '', lastPeriod: '', note: '授業なし' },
    { date: '2026-04-29', kind: '休業', weekday: '', lastPeriod: '', note: '昭和の日' },
    { date: '2026-05-04', kind: '休業', weekday: '', lastPeriod: '', note: 'みどりの日' },
    { date: '2026-05-05', kind: '休業', weekday: '', lastPeriod: '', note: 'こどもの日' },
    { date: '2026-05-06', kind: '休業', weekday: '', lastPeriod: '', note: '振替休日' },
    { date: '2026-06-25', kind: '休業', weekday: '', lastPeriod: '', note: '授業なし' }
  ];

  const times = [['09:00', '09:45'], ['09:55', '10:40'], ['10:50', '11:35'], ['11:45', '12:30'], ['13:20', '14:05'], ['14:15', '15:00'], ['15:10', '15:55']];
  const periods = times.map((t, i) => ({ period: i + 1, start: t[0], end: t[1] }));

  const changes = [];
  const op = (id, date, period, kind, courseId, teacher, note) =>
    changes.push({ id: id, date: date, period: period, op: kind, courseId: courseId, teacher: teacher || '', note: note || '', at: 'サンプル' });
  op('C-0001', '2026-05-07', 3, '削除', '3-4論', '', '前川先生 実用英語3-4');
  op('C-0001', '2026-05-07', 3, '追加', '3-3論', '', '前川先生 実用英語3-4');
  op('C-0002', '2026-06-02', 4, '削除', '1-3古', '', '1-3 古→漢（守安が担当）');
  op('C-0002', '2026-06-02', 4, '追加', '1-3漢', '守安', '1-3 古→漢（守安が担当）');
  op('C-0003', '2026-06-04', 4, '削除', '3-1論', '', '田部先生 政経と交換');
  op('C-0003', '2026-06-02', 7, '追加', '3-1論', '', '田部先生 政経と交換');
  op('C-0004', '2026-06-03', 5, '削除', '3-3論', '', '福田先生 実用数学と交換（3-3売）');
  op('C-0004', '2026-06-04', 3, '削除', '3-4論', '', '福田先生 実用数学と交換（3-3売）');
  op('C-0004', '2026-06-03', 5, '追加', '3-4論', '', '福田先生 実用数学と交換（3-3売）');

  return { teachers: teachers, courses: courses, base: base, terms: terms, days: days, periods: periods, changes: changes };
}

/** サンプルデータをシートに書き込む（既存の内容は置き換わる） */
function loadSample_() {
  ensureAllSheets_();
  const T = sampleTables_();
  TABLE_ORDER.forEach(k => { writeTable_(k, sanitizeRows_(k, T[k])); });
}
