import { buildAdminCsvRows, filterApprovedEntries, jstAdminCsvClock, type CsvSourceEntry } from '../csv';
import { customImageFilesWith, posterUrlForProject, type CustomImageFile } from '../posterFiles';
import { base64Encode } from './signature';

/*
 * 長谷工のサイネージへ送る本文（受け側との取り決め V-8 の POST の JSON）。
 * CSV は管理画面の「CSV」ボタンと同じ処理（generateAdminCsv の中身 buildAdminCsvRows・同じ URL の判定）で作り、BOM 付き UTF-8 にする
 */

/** 送る申請（承認済みの読み込みで取る列。CSV の列に加えて、取込済みにするときの版 updated_at） */
export interface PushEntry extends CsvSourceEntry {
  id: string;
  status: string | null;
  updated_at: string | null;
}

/** signage_entries から読む列（PushEntry と同じ。select に渡す） */
export const PUSH_ENTRY_COLUMNS = [
  'id',
  'status',
  'inspection_co',
  'terminal_id',
  'property_code',
  'vendor_name',
  'emergency_contact',
  'inspection_type',
  'template_no',
  'inspection_start',
  'inspection_end',
  'display_start_date',
  'display_end_date',
  'display_start_time',
  'display_end_time',
  'display_duration',
  'remarks',
  'announcement',
  'poster_type',
  'poster_position',
  'poster_image',
  'extra_posters',
  'created_at',
  'updated_at',
].join(',');

/** 受け側の上限（本文 10MB・画像 1000 件） */
export const MAX_BODY_BYTES = 10 * 1024 * 1024;
export const MAX_IMAGES = 1000;

/** 申請ごとの CSV の行（見出しを除いて 0 から数えた番号。同じ申請の行は続く） */
export interface EntryRows {
  id: string;
  status: string | null;
  updatedAt: string | null;
  firstRow: number;
  rowCount: number;
}

export interface PushPayload {
  /** POST の本文（UTF-8 の JSON）。署名の SHA-256 はこのバイト列で取る */
  body: Uint8Array;
  fileName: string;
  /** 承認済みの申請の数 */
  entryCount: number;
  /** CSV の行の数（見出しを除く） */
  rowCount: number;
  /** 未取込（ready）の申請の数 */
  readyCount: number;
  images: CustomImageFile[];
  entryRows: EntryRows[];
  /** CSV の本体（BOM 付き UTF-8 のバイト列）。テストと確認用 */
  csvBytes: Uint8Array;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** 送る CSV のファイル名（設備点検_YYYYMMDD_HHMMSS.csv。日本時間） */
export function pushFileName(now: Date): string {
  const j = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  return `設備点検_${j.getUTCFullYear()}${pad(j.getUTCMonth() + 1)}${pad(j.getUTCDate())}_${pad(j.getUTCHours())}${pad(
    j.getUTCMinutes(),
  )}${pad(j.getUTCSeconds())}.csv`;
}

/**
 * 承認済みの申請から本文を作る。entries は全件（承認済み以外が混じっていても除く）。
 * supabaseUrl は追加の貼紙の画像を許すプロジェクト（画面の safePosterUrl と同じ判定。受け側も同じ origin だけ取りに行く）
 */
export function buildPushPayload(params: {
  entries: PushEntry[];
  displayTimeDefault: string | number | null | undefined;
  supabaseUrl: string;
  now: Date;
  requestedBy?: string | null;
}): PushPayload {
  const approved = filterApprovedEntries(params.entries);
  const safeUrl = (url: string | null | undefined) => posterUrlForProject(url, params.supabaseUrl);
  const { header, rows } = buildAdminCsvRows(
    approved,
    params.displayTimeDefault,
    (url) => safeUrl(url) !== null,
    jstAdminCsvClock(params.now),
  );

  const entryRows: EntryRows[] = approved.map((e) => ({
    id: e.id,
    status: e.status,
    updatedAt: e.updated_at,
    firstRow: -1,
    rowCount: 0,
  }));
  rows.forEach((row, index) => {
    const er = entryRows[row.entryIndex]!;
    if (er.firstRow < 0) er.firstRow = index;
    er.rowCount++;
  });

  const csvText = approved.length === 0 ? '' : [header, ...rows.map((r) => r.line)].join('\n');
  const csvUtf8 = new TextEncoder().encode(csvText);
  const csvBytes = new Uint8Array(3 + csvUtf8.length);
  csvBytes.set([0xef, 0xbb, 0xbf], 0);
  csvBytes.set(csvUtf8, 3);

  const images = approved.flatMap((e) => customImageFilesWith(e, safeUrl));
  const fileName = pushFileName(params.now);
  const json: Record<string, unknown> = {
    fileName,
    csvBase64: base64Encode(csvBytes),
    images: images.map((f) => ({ templateNo: f.baseName, url: f.url })),
  };
  const requestedBy = (params.requestedBy ?? '').slice(0, 200);
  if (requestedBy) json.requestedBy = requestedBy;

  return {
    body: new TextEncoder().encode(JSON.stringify(json)),
    fileName,
    entryCount: approved.length,
    rowCount: rows.length,
    readyCount: approved.filter((e) => e.status === 'ready').length,
    images,
    entryRows,
    csvBytes,
  };
}

/**
 * 取込済みにしてよい申請: 未取込（ready）で、その申請の CSV の行が全部「反映が確定した行」に入っているもの。
 * 行が1つも無い申請（CSV に出なかった）は対象にしない
 */
export function entriesFullyApplied(entryRows: EntryRows[], appliedRowIndexes: number[]): {
  toMark: EntryRows[];
  partial: number;
} {
  const applied = new Set(appliedRowIndexes);
  const toMark: EntryRows[] = [];
  let partial = 0;
  for (const er of entryRows) {
    if (er.status !== 'ready' || er.rowCount === 0) continue;
    let all = true;
    for (let r = er.firstRow; r < er.firstRow + er.rowCount; r++) {
      if (!applied.has(r)) {
        all = false;
        break;
      }
    }
    if (all) toMark.push(er);
    else partial++;
  }
  return { toMark, partial };
}

/**
 * 承認済みを全件読む（PostgREST は1回に返す行に上限がある。本番は 1000 行）。fetchPage(from, to) は両端を含む範囲を返す。
 * 返った行の数だけ進め、空のページで終える（上限が pageSize より小さく設定されていても、途中で読み終えたことにしない。
 * 欠けた CSV を送ると、受け側は CSV に出てこない行を消してしまう）。並びは呼び出し側で固定する（作成日時の新しい順・同じなら id）
 */
export async function loadAllPages<T>(
  fetchPage: (from: number, to: number) => Promise<T[]>,
  pageSize = 1000,
): Promise<T[]> {
  const all: T[] = [];
  for (;;) {
    const from = all.length;
    const page = await fetchPage(from, from + pageSize - 1);
    if (page.length === 0) return all;
    all.push(...page);
  }
}
