import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POSTER, SB, pushEntries } from './fixtures';

vi.mock('@/lib/supabase', () => ({ SUPABASE_URL: 'https://example.supabase.co', supabase: {} }));

const { downloadCsv, filterApprovedEntries, generateAdminCsv } = await import('@/lib/csv');
const { isServablePosterUrl } = await import('@/lib/posterUrl');
const { customImageFiles } = await import('@/lib/customImageFiles');
const { buildPushPayload, entriesFullyApplied, loadAllPages, pushFileName } = await import('../payload');

// UTC 2026-12-18 15:30:00 = JST 2026-12-19 00:30:00（変更日は UTC の日付、変更日時は JST の時刻になる時刻）
const NOW = new Date('2026-12-18T15:30:00Z');

/** 管理画面の「CSV」ボタンがダウンロードさせるバイト列 */
async function manualCsvBytes(): Promise<Uint8Array> {
  let blob: Blob | null = null;
  const create = vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => {
    blob = b as Blob;
    return 'blob:test';
  });
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  downloadCsv(generateAdminCsv(filterApprovedEntries(pushEntries), '10', isServablePosterUrl), 'x.csv');
  create.mockRestore();
  revoke.mockRestore();
  click.mockRestore();
  return new Uint8Array(await (blob as unknown as Blob).arrayBuffer());
}

describe('長谷工へ送る本文', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('CSV は管理画面の「CSV」でダウンロードするものと同じバイト列（BOM 付き UTF-8・同じ URL の判定）', async () => {
    const payload = buildPushPayload({ entries: pushEntries, displayTimeDefault: '10', supabaseUrl: SB, now: NOW });
    const manual = await manualCsvBytes();
    expect(Buffer.from(payload.csvBytes).toString('hex')).toBe(Buffer.from(manual).toString('hex'));
    expect(Array.from(payload.csvBytes.subarray(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    // 本文の csvBase64 も同じバイト列
    const body = JSON.parse(new TextDecoder().decode(payload.body)) as { csvBase64: string };
    expect(Buffer.from(body.csvBase64, 'base64').equals(Buffer.from(manual))).toBe(true);
  });

  it('本文は取り決めの JSON（fileName・csvBase64・images・requestedBy）', () => {
    const payload = buildPushPayload({
      entries: pushEntries,
      displayTimeDefault: '10',
      supabaseUrl: SB,
      now: NOW,
      requestedBy: 'admin@example.com',
    });
    const body = JSON.parse(new TextDecoder().decode(payload.body)) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['csvBase64', 'fileName', 'images', 'requestedBy']);
    expect(body.fileName).toBe('設備点検_20261219_003000.csv');
    expect(body.requestedBy).toBe('admin@example.com');
    // 画像は管理画面の追加画像 ZIP と同じ一覧（出せない URL の2枚目は入れない）
    const expected = filterApprovedEntries(pushEntries).flatMap((e) => customImageFiles(e as Parameters<typeof customImageFiles>[0]));
    expect(body.images).toEqual(expected.map((f) => ({ templateNo: f.baseName, url: f.url })));
    expect(body.images).toContainEqual({ templateNo: '9090_排水管清掃_99999999_4', url: `${POSTER}/lib/extra3.jpg` });
    expect(JSON.stringify(body.images)).not.toContain('evil.example.com');
  });

  it('申請ごとの行の番号: 改行を含む備考があっても CSV の行（レコード）で数え、出せない2枚目は飛ばす', () => {
    const payload = buildPushPayload({ entries: pushEntries, displayTimeDefault: '10', supabaseUrl: SB, now: NOW });
    const approved = filterApprovedEntries(pushEntries);
    expect(payload.entryCount).toBe(approved.length);
    const last = payload.entryRows[payload.entryRows.length - 1]!;
    // 1枚目＋2枚目以降のうち出せる2枚
    expect(last.rowCount).toBe(3);
    expect(payload.rowCount).toBe(last.firstRow + 3);
    // 行は続き、重ならない
    let next = 0;
    for (const er of payload.entryRows) {
      expect(er.firstRow).toBe(next);
      next += er.rowCount;
    }
    expect(next).toBe(payload.rowCount);
  });

  it('ファイル名は日本時間', () => {
    expect(pushFileName(new Date('2026-12-31T15:00:01Z'))).toBe('設備点検_20270101_000001.csv');
  });
});

describe('取込済みにしてよい申請', () => {
  const rows = [
    { id: 'a', status: 'ready', updatedAt: null, firstRow: 0, rowCount: 1 },
    { id: 'b', status: 'ready', updatedAt: null, firstRow: 1, rowCount: 3 },
    { id: 'c', status: 'exported', updatedAt: null, firstRow: 4, rowCount: 1 },
    { id: 'd', status: 'ready', updatedAt: null, firstRow: 5, rowCount: 2 },
  ];

  it('未取込で、その申請の行が全部反映された申請だけ', () => {
    const { toMark, partial } = entriesFullyApplied(rows, [0, 1, 2, 3, 4, 5]);
    expect(toMark.map((r) => r.id)).toEqual(['a', 'b']);
    // d は 6 行目が反映されていない（端末が無いなど）
    expect(partial).toBe(1);
  });

  it('2枚目以降の行が1つ欠けた申請は変えない', () => {
    expect(entriesFullyApplied(rows, [0, 1, 3, 5, 6]).toMark.map((r) => r.id)).toEqual(['a', 'd']);
  });
});

describe('承認済みの全件の読み込み（PostgREST の 1000 行の上限）', () => {
  it('1000 件を超えてもページ送りで全部読み、空のページで終える', async () => {
    const all = Array.from({ length: 2345 }, (_, i) => i);
    const calls: [number, number][] = [];
    const got = await loadAllPages(async (from, to) => {
      calls.push([from, to]);
      return all.slice(from, Math.min(to + 1, from + 1000));
    });
    expect(got).toEqual(all);
    expect(calls).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
      [2345, 3344],
    ]);
  });

  it('上限が 1000 より小さい設定でも、途中で読み終えたことにしない', async () => {
    const all = Array.from({ length: 1234 }, (_, i) => i);
    const got = await loadAllPages(async (from, to) => all.slice(from, Math.min(to + 1, from + 500)));
    expect(got).toEqual(all);
  });
});
