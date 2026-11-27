/**
 * Config.js — 定数とシート定義
 *
 * データはすべて、このスクリプトが紐づくスプレッドシートのシートに保存されます。
 * シートは手で編集しても、ウェブアプリの「マスタ」タブから編集しても構いません。
 */

const APP_TITLE = '授業時間割マネージャー';

/** Googleカレンダーの予定に付ける目印（この目印が付いた予定だけを同期・削除の対象にする） */
const TAG_KEY = 'jikanwari';

const WEEKDAY_CHARS = ['日', '月', '火', '水', '木', '金', '土'];
const DAY_KINDS = ['休業', '授業'];
/** 変更シートの「操作」列の表示名 */
const OP_LABELS = { cancel: '削除', add: '追加' };

/** 1回の API で扱える日付範囲の上限（日） */
const MAX_RANGE_DAYS = 400;

/** 変更された授業につけるカレンダーの色（CalendarApp.EventColor.ORANGE = '6'） */
const CHANGED_COLOR_ID = '6';

/**
 * 各シートの定義。
 *   type: text | int | date | time | weekday | daykind | op | ref:<table>
 *   ※ 列の順序を入れ替えても、見出し（label）で列を探すので動作します。
 */
const SCHEMAS = {
  teachers: {
    sheet: '教員',
    desc: '担当者の一覧。カレンダーIDを入れると、その人の授業をGoogleカレンダーに登録できます。',
    cols: [
      { key: 'name', label: '氏名', type: 'text', required: true, width: 110 },
      { key: 'calendarId', label: 'カレンダーID', type: 'text', width: 320 },
      { key: 'note', label: '備考', type: 'text', width: 200 }
    ]
  },
  courses: {
    sheet: '講座',
    desc: 'クラス × 科目（区分）の単位。授業時数はこの単位で数えます。',
    cols: [
      { key: 'id', label: '講座ID', type: 'text', required: true, width: 100 },
      { key: 'class', label: 'クラス', type: 'text', width: 80 },
      { key: 'subject', label: '科目', type: 'text', required: true, width: 130 },
      { key: 'part', label: '区分', type: 'text', width: 70 },
      { key: 'abbr', label: '略称', type: 'text', required: true, width: 70 },
      { key: 'teacher', label: '担当教員', type: 'ref:teachers', width: 100 },
      { key: 'eventName', label: '予定名', type: 'text', width: 110 }
    ]
  },
  base: {
    sheet: '基本時間割',
    desc: '毎週くり返す時間割。1行 = 週1コマ。有効開始/有効終了を入れると学期ごとに切り替えられます。',
    cols: [
      { key: 'weekday', label: '曜日', type: 'weekday', required: true, width: 60 },
      { key: 'period', label: '時限', type: 'int', required: true, width: 60 },
      { key: 'courseId', label: '講座ID', type: 'ref:courses', required: true, width: 110 },
      { key: 'from', label: '有効開始', type: 'date', width: 110 },
      { key: 'to', label: '有効終了', type: 'date', width: 110 }
    ]
  },
  terms: {
    sheet: '期間',
    desc: '授業時数を数える単位（考査から考査までなど）。授業は期間内の平日にだけ行われます。',
    cols: [
      { key: 'name', label: '期間名', type: 'text', required: true, width: 140 },
      { key: 'from', label: '開始日', type: 'date', required: true, width: 110 },
      { key: 'to', label: '終了日', type: 'date', required: true, width: 110 }
    ]
  },
  days: {
    sheet: '日程',
    desc: '休業日・行事日・振替授業日・午前授業などの例外。区分「休業」はその日の授業なし、「授業」は土曜授業や曜日振替、最終時限（午前授業）に使います。',
    cols: [
      { key: 'date', label: '日付', type: 'date', required: true, width: 110 },
      { key: 'kind', label: '区分', type: 'daykind', required: true, width: 80 },
      { key: 'weekday', label: '曜日振替', type: 'weekday', width: 80 },
      { key: 'lastPeriod', label: '最終時限', type: 'int', width: 80 },
      { key: 'note', label: '備考', type: 'text', width: 220 }
    ]
  },
  periods: {
    sheet: '時限',
    desc: '時限ごとの開始・終了時刻（カレンダー登録に使います）。',
    cols: [
      { key: 'period', label: '時限', type: 'int', required: true, width: 60 },
      { key: 'start', label: '開始', type: 'time', required: true, width: 80 },
      { key: 'end', label: '終了', type: 'time', required: true, width: 80 }
    ]
  },
  changes: {
    sheet: '変更',
    desc: '時間割の変更記録。1行 = 授業1コマの「削除」または「追加」。交換は削除＋追加の組で記録されます（変更IDが同じ行が1組）。',
    cols: [
      { key: 'id', label: '変更ID', type: 'text', required: true, width: 110 },
      { key: 'date', label: '日付', type: 'date', required: true, width: 110 },
      { key: 'period', label: '時限', type: 'int', required: true, width: 60 },
      { key: 'op', label: '操作', type: 'op', required: true, width: 70 },
      { key: 'courseId', label: '講座ID', type: 'ref:courses', required: true, width: 110 },
      { key: 'teacher', label: '担当教員', type: 'ref:teachers', width: 100 },
      { key: 'note', label: '備考', type: 'text', width: 260 },
      { key: 'at', label: '登録日時', type: 'text', width: 140 }
    ]
  }
};

const TABLE_ORDER = ['teachers', 'courses', 'base', 'terms', 'days', 'periods', 'changes'];
