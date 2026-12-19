import { normalizeTerminalId } from './terminal';
import { extraPosterPosition, parseExtraPosters } from './extraPosters';

/**
 * CSV 28列ヘッダー（固定順序）
 */
export const CSV_HEADERS = [
  '点検CO',
  '端末ID',
  '物件コード',
  '受注先名',
  '緊急連絡先番号',
  '点検工事案内',
  '掲示板に表示する',
  '点検案内TPLNo',
  '点検開始日',
  '点検完了日',
  '掲示備考',
  '掲示板用案内文',
  'frame_No',
  '表示開始日',
  '表示終了日',
  '表示開始時刻',
  '表示終了時刻',
  '表示時間',
  '統合ポリシー',
  '制御',
  '変更日',
  '変更時刻',
  '最終エクスポート日時',
  'ID',
  '変更日時',
  '点検日時',
  '表示日時',
  '貼紙区分',
] as const;

/** CSVをBlobとしてダウンロード（BOM付き UTF-8。v1 admin-export.js exportCSV と同じ組み立て） */
export function downloadCsv(csv: string, filename: string): void {
  const bom = new Uint8Array([0xef, 0xbb, 0xbf]);
  const blob = new Blob([bom, csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** CSVをクリップボードにコピー */
export async function copyCsvToClipboard(csv: string): Promise<void> {
  await navigator.clipboard.writeText(csv);
}

// ---------------------------------------------------------------------------
// 本番出力（v1 js/admin-export.js generateCSV とバイト一致させる）
// 長谷工側の取込に使われるため、v1 の癖（UTC/ローカル混在など）もそのまま再現する
// ---------------------------------------------------------------------------

/** CSV出力・追加画像DLの対象になる承認ステータス（v1 APPROVED_STATUSES） */
export const APPROVED_STATUSES = ['ready', 'exported'] as const;

/** generateAdminCsv が読む signage_entries の列（DbEntry はこの型に代入できる） */
export interface CsvSourceEntry {
  id?: string | null;
  status?: string | null;
  inspection_co?: number | null;
  terminal_id?: unknown;
  property_code?: string | null;
  vendor_name?: string | null;
  emergency_contact?: string | null;
  inspection_type?: string | null;
  template_no?: string | null;
  inspection_start?: string | null;
  inspection_end?: string | null;
  display_start_date?: string | null;
  display_end_date?: string | null;
  display_start_time?: string | null;
  display_end_time?: string | null;
  display_duration?: number | null;
  remarks?: string | null;
  announcement?: string | null;
  poster_type?: string | null;
  poster_position?: string | null;
  poster_image?: string | null;
  /** 2枚目以降の貼紙（修正依頼1025 D3。jsonb のまま受け取り parseExtraPosters で読む） */
  extra_posters?: unknown;
}

/** 承認済み（ready/exported）だけに絞る */
export function filterApprovedEntries<T extends { status?: string | null }>(entries: T[]): T[] {
  const approved: readonly (string | null | undefined)[] = APPROVED_STATUSES;
  return entries.filter((e) => approved.includes(e.status));
}

/**
 * 追加画像のファイル名（拡張子なし）: 物件コード_点検種別_ID先頭8文字
 * ZIP内ファイル名と CSV の点検案内TPLNo をこの関数で揃える（サイネージ側は名前一致で登録する）
 */
export function customImageBaseName(
  entry: Pick<CsvSourceEntry, 'property_code' | 'inspection_type' | 'id'>,
): string {
  const safe = (v: string | null | undefined) => (v || 'unknown').replace(/[/\\:*?"<>|]/g, '_');
  return `${safe(entry.property_code)}_${safe(entry.inspection_type)}_${String(entry.id || '').slice(0, 8)}`;
}

/**
 * 2枚目以降の貼紙のファイル名（拡張子なし）: customImageBaseName の後ろに _n（n は 2 から。index は extra_posters の添字）。
 * 最初の1枚がテンプレートでも 2 から数える（申請ごと・枚数ごとに一意。ZIP 内のファイル名と CSV の点検案内TPLNo を揃える）
 */
export function extraPosterBaseName(
  entry: Pick<CsvSourceEntry, 'property_code' | 'inspection_type' | 'id'>,
  index: number,
): string {
  return `${customImageBaseName(entry)}_${index + 2}`;
}

/**
 * CSVフィールドのエスケープ（カンマ・ダブルクォート・LF・CR を含む場合だけクォート。v1 escapeCSVField に CR を足した）。
 * CR を足したのは、値の中の単独の CR（LF の無い \r）をクォートしないと、長谷工のサイネージの取込（CsvHelper）が
 * そこで行を分けてしまうため（行の番号がずれる）。CR を含まない値の出力は v1 と同じ
 */
function escapeCsvField(v: unknown): string {
  if (v == null) return '';
  const s = String(v);
  return s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r') ? '"' + s.replace(/"/g, '""') + '"' : s;
}

/**
 * 本番CSV（管理画面の CSV 出力・コピー）を生成する。ステータスでは絞らないので呼び出し側で filterApprovedEntries を通す。
 * ダウンロードは downloadCsv（BOM付き）、コピーは BOM なしでそのまま渡す（v1 と同じ）
 * @param displayTimeDefault 設定 display_time_default（signage_master_settings.setting_value は text）
 * @param extraPosterUrlOk 2枚目以降の貼紙の URL を出してよいか（画面は safePosterUrl。追加画像 ZIP（customImageFiles）が
 *   入れない画像の行を CSV にも出さない＝CSV の点検案内TPLNo に ZIP のファイルが無い行を作らない）。省略すると全部出す
 */
export function generateAdminCsv(
  data: CsvSourceEntry[],
  displayTimeDefault: string | number | null | undefined,
  extraPosterUrlOk?: (url: string) => boolean,
): string {
  if (data.length === 0) return '';
  const { header, rows } = buildAdminCsvRows(data, displayTimeDefault, extraPosterUrlOk, localAdminCsvClock(new Date()));
  return [header, ...rows.map((r) => r.line)].join('\n');
}

/** CSV の変更日・変更日時に入れる日付と時刻 */
export interface AdminCsvClock {
  /** 変更日（YYYY/MM/DD） */
  dateStr: string;
  /** 変更日時の時刻（HH:MM:SS） */
  timeStr: string;
}

/**
 * 画面で出すときの日付と時刻: 変更日は UTC の日付、変更日時の時刻は端末のローカル時刻
 * （v1 と同じ混在。JST 0:00〜8:59 は日付が前日になる）
 */
export function localAdminCsvClock(now: Date): AdminCsvClock {
  return {
    dateStr: now.toISOString().split('T')[0]!.replace(/-/g, '/'),
    timeStr: now.toTimeString().substring(0, 8),
  };
}

/**
 * 日本の画面で出したときと同じ日付と時刻（時刻は JST）。サーバー（時計が UTC の Edge Function）から送る CSV 用。
 * 受け側（hasekou）の取込は変更日・変更日時を変更の判定に使わないので、ずれても取込の結果は変わらない
 */
export function jstAdminCsvClock(now: Date): AdminCsvClock {
  return {
    dateStr: now.toISOString().split('T')[0]!.replace(/-/g, '/'),
    timeStr: new Date(now.getTime() + 9 * 60 * 60 * 1000).toISOString().substring(11, 19),
  };
}

/** CSV の1行（見出しを除く）と、その行を作った申請（data の添字） */
export interface AdminCsvRow {
  entryIndex: number;
  line: string;
}

/**
 * generateAdminCsv の中身。行ごとに、どの申請から作ったかを返す（2枚目以降の貼紙は同じ申請の行が続く。
 * 掲示備考・案内文はクォートの中に改行を含むので、出来上がった CSV を改行で分けて数えない）
 */
export function buildAdminCsvRows(
  data: CsvSourceEntry[],
  displayTimeDefault: string | number | null | undefined,
  extraPosterUrlOk: ((url: string) => boolean) | undefined,
  clock: AdminCsvClock,
): { header: string; rows: AdminCsvRow[] } {
  const { dateStr, timeStr } = clock;
  const rows: AdminCsvRow[] = [];

  const formatDate = (d: string | null | undefined) => (d ? d.replace(/-/g, '/') : '');
  const defaultTime = displayTimeDefault || 6;

  data.forEach((entry, entryIndex) => {
    const displayTime = entry.display_duration || defaultTime;
    const displayTimeFormatted = `0:00:${String(displayTime).padStart(2, '0')}`;

    const sd = formatDate(entry.inspection_start);
    const ed = formatDate(entry.inspection_end) || sd;
    const dsd = formatDate(entry.display_start_date || entry.inspection_start);
    const ded = formatDate(entry.display_end_date || entry.inspection_end) || ed;
    const displayStartTime = entry.display_start_time || '';
    const displayEndTime = entry.display_end_time || '';

    const remarksText = (entry.remarks || '').replace(/\n/g, '\r\n');
    const noticeText = (entry.announcement || '').replace(/\n/g, '\r\n');

    // 追加画像は画像そのものを表示するため、点検工事案内・日付・備考・案内文を空にする
    // （入れるとサイネージ側で画像に文字が合成される）
    const isCustom = entry.poster_type === 'custom';
    const posterTypeText = entry.poster_type === 'template' ? 'テンプレート' : '追加';
    const frameNo = entry.poster_position || '2';

    const values = [
      entry.inspection_co || '', // 点検CO
      normalizeTerminalId(entry.terminal_id), // 端末ID
      entry.property_code || '', // 物件コード
      entry.vendor_name || '', // 受注先名
      entry.emergency_contact || '', // 緊急連絡先番号
      isCustom ? '' : entry.inspection_type || '', // 点検工事案内
      'TRUE', // 掲示板に表示する
      isCustom ? customImageBaseName(entry) : entry.template_no || '', // 点検案内TPLNo
      isCustom ? '' : sd, // 点検開始日
      isCustom ? '' : ed, // 点検完了日
      isCustom ? '' : remarksText, // 掲示備考
      isCustom ? '' : noticeText, // 掲示板用案内文
      frameNo, // frame_No
      dsd, // 表示開始日
      ded, // 表示終了日
      displayStartTime, // 表示開始時刻
      displayEndTime, // 表示終了時刻
      displayTimeFormatted, // 表示時間
      '', // 統合ポリシー
      '', // 制御
      dateStr, // 変更日
      '', // 変更時刻
      '', // 最終エクスポート日時
      '', // ID
      `${dateStr} [${timeStr}]`, // 変更日時
      `${sd} [00:00:00]`, // 点検日時
      `${dsd} [00:00:00]`, // 表示日時
      posterTypeText, // 貼紙区分
    ];

    rows.push({ entryIndex, line: values.map(escapeCsvField).join(',') });

    // 2枚目以降の貼紙（修正依頼1025 D3）: 同じ物件・端末・表示期間で、追加の貼紙と同じ形の行を枚数分足す
    // 添字 i は ZIP のファイル名（extraPosterBaseName の _n）と同じ数え方のまま（飛ばした分は番号が空く）
    parseExtraPosters(entry.extra_posters).forEach((extra, i) => {
      if (extraPosterUrlOk && !extraPosterUrlOk(extra.image_url)) return;
      const extraValues = [...values];
      extraValues[5] = ''; // 点検工事案内
      extraValues[7] = extraPosterBaseName(entry, i); // 点検案内TPLNo
      extraValues[8] = ''; // 点検開始日
      extraValues[9] = ''; // 点検完了日
      extraValues[10] = ''; // 掲示備考
      extraValues[11] = ''; // 掲示板用案内文
      extraValues[12] = extraPosterPosition(extra, frameNo); // frame_No
      extraValues[27] = '追加'; // 貼紙区分
      rows.push({ entryIndex, line: extraValues.map(escapeCsvField).join(',') });
    });
  });

  return { header: CSV_HEADERS.join(','), rows };
}
