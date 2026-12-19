import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase', () => ({ SUPABASE_URL: 'https://example.supabase.co', supabase: {} }));

const { safePosterUrl } = await import('../posterUrl');

describe('safePosterUrl', () => {
  it('このプロジェクトの poster-images の公開 URL だけを通す', () => {
    const ok = 'https://example.supabase.co/storage/v1/object/public/poster-images/u1/a.png';
    expect(safePosterUrl(ok)).toBe(ok);
    expect(safePosterUrl('javascript:alert(1)')).toBeNull();
    expect(safePosterUrl('https://evil.example.com/storage/v1/object/public/poster-images/a.png')).toBeNull();
    expect(safePosterUrl('https://example.supabase.co/storage/v1/object/public/other/a.png')).toBeNull();
    expect(safePosterUrl(null)).toBeNull();
  });

  // 長谷工のサイネージの受け口（PosterImageFetcher.IsAllowed。CsvInboundTests の同じ表）が断る形は、こちらでも通さない
  it.each([
    ['利用者の情報', 'https://x@example.supabase.co/storage/v1/object/public/poster-images/u1/a.png'],
    ['「#」', 'https://example.supabase.co/storage/v1/object/public/poster-images/u1/a.png#1'],
    ['空の「#」', 'https://example.supabase.co/storage/v1/object/public/poster-images/u1/a.png#'],
    ['名前が無い', 'https://example.supabase.co/storage/v1/object/public/poster-images/'],
    ['符号化した「/」', 'https://example.supabase.co/storage/v1/object/public/poster-images/a%2Fb.png'],
    ['符号化した「.」', 'https://example.supabase.co/storage/v1/object/public/poster-images/%2e%2e/secret'],
    ['符号化した「\\」', 'https://example.supabase.co/storage/v1/object/public/poster-images/a%5Cb.png'],
    ['「..」', 'https://example.supabase.co/storage/v1/object/public/poster-images/a..png'],
    ['長すぎる', `https://example.supabase.co/storage/v1/object/public/poster-images/${'a'.repeat(2048)}.png`],
    ['ほかのポート', 'https://example.supabase.co:8443/storage/v1/object/public/poster-images/a.png'],
  ])('%s の URL は通さない', (_label, url) => {
    expect(safePosterUrl(url)).toBeNull();
  });

  it('クエリ（?v=）と、受け側が読めるように直した形は通す', () => {
    const base = 'https://example.supabase.co/storage/v1/object/public/poster-images/u1/';
    expect(safePosterUrl(`${base}a.png?v=2`)).toBe(`${base}a.png?v=2`);
    // 画面が上げる画像の置き場の形（storage.ts の uploadPosterImage・poster-library.ts の uploadLibraryImage）は通る
    const own = `${base.replace('u1/', '')}0b5d6f1e-1234-4abc-8def-0123456789ab/1734480000000_ab12cd.png`;
    expect(safePosterUrl(own)).toBe(own);
    const lib = `${base.replace('u1/', '')}library/common/1734480000000_ab12cd.jpg`;
    expect(safePosterUrl(lib)).toBe(lib);
    // 空白は href で %20 になる（受け側も通す）
    expect(safePosterUrl(`${base}a b.png`)).toBe(`${base}a%20b.png`);
  });
});
