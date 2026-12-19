import type { DbEntry } from '@/types/database';
import { customImageFilesWith, type CustomImageFile } from './posterFiles';
import { safePosterUrl } from './posterUrl';

export type { CustomImageFile };

/**
 * 申請の追加画像（1枚目が追加の貼紙ならその画像、続けて2枚目以降の貼紙。修正依頼1025 D3）。
 * このプロジェクトの poster-images の URL だけ（safePosterUrl。値は保守会社が書けるので）
 */
export function customImageFiles(
  entry: Pick<DbEntry, 'poster_type' | 'poster_image' | 'property_code' | 'inspection_type' | 'id'> & { extra_posters?: unknown },
): CustomImageFile[] {
  return customImageFilesWith(entry, safePosterUrl);
}
