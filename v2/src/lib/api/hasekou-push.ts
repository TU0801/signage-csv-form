import { FunctionsHttpError } from '@supabase/supabase-js';
import { supabase, EDGE_FUNCTIONS } from '@/lib/supabase';
import type { PushFailure, PushPreview, PushStarted, PushStatusResult } from '@/lib/hasekouPush/types';

/*
 * 長谷工のサイネージへ送る（Edge Function signage-hasekou-push）。押せるのは有効な管理者だけで、Edge Function の中で確かめる。
 * Edge Function が断った（401・403・503 など）ときは、返した日本語の error を投げる。
 * 受け側（hasekou）が断った・届かなかったときは { ok: false, reason, message } を返す（投げない）
 */
async function invokePush<T>(body: Record<string, unknown>): Promise<T | PushFailure> {
  const { data, error } = await supabase.functions.invoke(EDGE_FUNCTIONS.hasekouPush, { body });
  if (error) {
    let message: string = error.message;
    if (error instanceof FunctionsHttpError) {
      try {
        const payload = (await error.context.json()) as { error?: string };
        message = payload.error || message;
      } catch {
        // レスポンス本文が JSON でない場合は SDK のメッセージを使う
      }
    }
    throw new Error(message);
  }
  return data as T | PushFailure;
}

/** 送る前の件数（承認済みの全件。画面の絞り込みには依らない） */
export function previewHasekouPush() {
  return invokePush<PushPreview>({ action: 'preview' });
}

/** 送る（受け側は受け付けたらすぐ importId を返し、反映は後で進む） */
export function startHasekouPush() {
  return invokePush<PushStarted>({ action: 'start' });
}

/** 受け側の状態。反映が確定していたら Edge Function が取込済みにした件数も返す */
export function fetchHasekouPushStatus(importId: number, ticket: string) {
  return invokePush<PushStatusResult>({ action: 'status', importId, ticket });
}
