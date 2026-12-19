import { SUPABASE_URL } from '@/lib/supabase';
import { posterUrlForProject } from './posterFiles';

/**
 * 追加画像の URL を、このプロジェクトの poster-images（公開バケット）のものだけに限る。
 * 値は保守会社が書けるので、javascript: などをそのまま href / src に入れると、開いた管理会社・管理者のブラウザで動いてしまう。
 * 点検一覧の詳細（inspection-portal）と承認待ちの「追加登録された画像」で共通に使う
 */
export function safePosterUrl(url: string | null | undefined): string | null {
  // SUPABASE_URL を読むのも try の中（読めない環境では今までどおり null）
  try {
    return posterUrlForProject(url, SUPABASE_URL);
  } catch {
    return null;
  }
}

/** safePosterUrl が通す URL か（管理画面の CSV で、追加画像 ZIP に入らない2枚目以降の貼紙の行を出さないのに使う） */
export function isServablePosterUrl(url: string): boolean {
  return safePosterUrl(url) !== null;
}
