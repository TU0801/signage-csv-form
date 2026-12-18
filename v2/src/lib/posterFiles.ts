import { customImageBaseName, extraPosterBaseName, type CsvSourceEntry } from './csv';
import { parseExtraPosters } from './extraPosters';

/*
 * 追加の貼紙の URL の判定と、申請の追加画像の一覧（supabase クライアントを読み込まない純関数）。
 * 画面（posterUrl.ts・customImageFiles.ts）と、長谷工のサイネージへ送る Edge Function（signage-hasekou-push）で同じものを使う
 */

/**
 * url が supabaseUrl のプロジェクトの poster-images（公開バケット）のものなら、その URL（正規化したもの）。違えば null。
 * 値は保守会社が書けるので、javascript: などや他所の URL を通さない
 */
export function posterUrlForProject(url: string | null | undefined, supabaseUrl: string): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    const base = new URL(supabaseUrl);
    return (u.protocol === 'https:' || u.protocol === 'http:') &&
      u.origin === base.origin &&
      u.pathname.startsWith('/storage/v1/object/public/poster-images/')
      ? u.href
      : null;
  } catch {
    return null;
  }
}

/** 申請の追加画像1枚（ZIP に入れるファイル・長谷工へ送る画像）。baseName は CSV の点検案内TPLNo と同じ */
export interface CustomImageFile {
  url: string;
  baseName: string;
}

/**
 * 申請の追加画像（1枚目が追加の貼紙ならその画像、続けて2枚目以降の貼紙。修正依頼1025 D3）。
 * safeUrl が通した URL だけ
 */
export function customImageFilesWith(
  entry: Pick<CsvSourceEntry, 'poster_type' | 'poster_image' | 'property_code' | 'inspection_type' | 'id' | 'extra_posters'>,
  safeUrl: (url: string | null | undefined) => string | null,
): CustomImageFile[] {
  const files: CustomImageFile[] = [];
  const main = entry.poster_type === 'custom' ? safeUrl(entry.poster_image) : null;
  if (main) files.push({ url: main, baseName: customImageBaseName(entry) });
  parseExtraPosters(entry.extra_posters).forEach((extra, i) => {
    const url = safeUrl(extra.image_url);
    if (url) files.push({ url, baseName: extraPosterBaseName(entry, i) });
  });
  return files;
}
