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
  /** 押した管理者の利用者 ID（受け側のログに残る。メールアドレスは送らない） */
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
    // 受け側は読んだ行の数と比べ、違えば受けない（行の番号で取込済みにするため）
    rowCount: rows.length,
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
 * 取込済みにしてよい申請: 未取込（ready）で、その申請の CSV の行が全部「済んだ行」に入っているもの。
 * 済んだ行は、反映が確定した行（appliedRowIndexes）と、期間が終わったので取り込まなかった行（endedRowIndexes）を合わせたもの。
 * 行が1つも無い申請（CSV に出なかった）は対象にしない
 */
export function entriesFullyApplied(entryRows: EntryRows[], doneRowIndexes: number[]): {
  toMark: EntryRows[];
  partial: number;
} {
  const applied = new Set(doneRowIndexes);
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
 * 承認済みを全件読む（PostgREST は1回に返す行に上限がある。本番は 1000 行）。
 * fetchPage(afterId, limit) は、id が afterId より大きい行（afterId が null なら最初から）を id の昇順で limit 行まで返す。
 * offset で読まず id の続きから読む（読んでいる途中に承認・差し戻し・取り下げがあっても、同じ申請を2回読んだり、
 * 承認済みのままの申請を読み飛ばしたりしない。読み飛ばすと、受け側はその申請の行を CSV から消えた行として消してしまう）。
 * 返った行の数だけ進め、空のページで終える（上限が limit より小さく設定されていても、途中で読み終えたことにしない）。
 * 読み終えたら、作成日時の新しい順・同じなら id の順に並べる（CSV の行の並び。今までの読み方と同じ並び）
 */
export async function loadAllPages<T extends { id: string; created_at?: string | null }>(
  fetchPage: (afterId: string | null, limit: number) => Promise<T[]>,
  pageSize = 1000,
): Promise<T[]> {
  const all: T[] = [];
  let after: string | null = null;
  for (;;) {
    const page = await fetchPage(after, pageSize);
    if (page.length === 0) break;
    for (const row of page) {
      // id の昇順で、前のページの続きでなければ（読み方が約束と違う）、欠けや重なりがあるかもしれないので送らない
      if (after !== null && !(row.id > after)) throw new Error('承認済みの申請を id の順に読めませんでした');
      after = row.id;
      all.push(row);
    }
  }
  return all.sort(compareCreatedDescIdAsc);
}

/** 作成日時の新しい順（無いものは先。Postgres の desc と同じ）・同じなら id の順 */
function compareCreatedDescIdAsc(a: { id: string; created_at?: string | null }, b: { id: string; created_at?: string | null }): number {
  const ca = a.created_at ?? null;
  const cb = b.created_at ?? null;
  if (ca !== cb) {
    if (ca === null) return -1;
    if (cb === null) return 1;
    const ta = Date.parse(ca);
    const tb = Date.parse(cb);
    if (ta !== tb) return tb - ta;
    // 同じミリ秒の中（マイクロ秒の違い）は文字列で比べる（同じ DB が返す同じ形の値）
    if (ca !== cb) return ca < cb ? 1 : -1;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
