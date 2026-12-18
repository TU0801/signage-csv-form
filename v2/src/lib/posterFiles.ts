import { customImageBaseName, extraPosterBaseName, type CsvSourceEntry } from './csv';
import { parseExtraPosters } from './extraPosters';

/*
 * 追加の貼紙の URL の判定と、申請の追加画像の一覧（supabase クライアントを読み込まない純関数）。
 * 画面（posterUrl.ts・customImageFiles.ts）と、長谷工のサイネージへ送る Edge Function（signage-hasekou-push）で同じものを使う
 */

/** 公開の画像置き場のパス（これで始まり、後ろに名前がある URL だけ通す） */
export const POSTER_PATH_PREFIX = '/storage/v1/object/public/poster-images/';

/** URL の長さの上限（長谷工のサイネージの受け口と同じ） */
export const MAX_POSTER_URL_LENGTH = 2048;

/**
 * url が supabaseUrl のプロジェクトの poster-images（公開バケット）のものなら、その URL（正規化したもの）。違えば null。
 * 値は保守会社が書けるので、javascript: などや他所の URL を通さない。
 * 長谷工のサイネージの受け口（PosterImageFetcher.IsAllowed）が断る形も通さない: 利用者の情報（user@）・「#」・「..」・「\」・
 * 符号化した「.」「/」「\」（%2e・%2f・%5c）・空白と制御文字・置き場のパスの後ろに名前が無い・長すぎる。
 * 通すと、受け側に送った画像が取りに行けない URL として止まり、その申請を直すまで毎回の送信が止まるため。
 * 判定は返す URL（href。画面と受け側が実際に使う値）で行う。https かは origin が supabaseUrl と同じかで決まる（手元の開発は http）
 */
export function posterUrlForProject(url: string | null | undefined, supabaseUrl: string): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    const base = new URL(supabaseUrl);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (u.origin !== base.origin || u.username !== '' || u.password !== '') return null;
    if (!u.pathname.startsWith(POSTER_PATH_PREFIX) || u.pathname.length <= POSTER_PATH_PREFIX.length) return null;
    const href = u.href;
    if (href.length > MAX_POSTER_URL_LENGTH || href.includes('#') || href.includes('..') || href.includes('\\')) return null;
    if (/%2e|%2f|%5c/i.test(href) || /\s/.test(href) || [...href].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f)) {
      return null;
    }
    return href;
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
