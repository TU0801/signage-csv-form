// signage-hasekou-push - 管理者が「長谷工のサイネージへ送る」を押したときに、承認済み全件の CSV と追加の貼紙の画像の一覧を
// 長谷工のサイネージ（hasekou、https://haseko.baran.jp）の CSV の受け口へ署名して送り、反映の状態を読む。
// 反映が確定した行（受け側の appliedRowIndexes）の申請だけを取込済み（exported）にする。定時の送信はしない（押したときだけ）。
//
// 中身は core.generated.mjs（v2/src/lib/hasekouPush から v2/scripts/build-edge-hasekou-push.mjs で作る。CSV は管理画面の
// 「CSV」ボタンと同じ処理）。このファイルは Deno の依存（DB・時刻・fetch・秘密の値）を渡すだけ。
//
// 秘密の値（supabase secrets。値はリポジトリに書かない）:
//   SIGNAGE_HASEKOU_INBOUND_KEY  受け側の SSM /dsignage/hasekou/csv-inbound/key と同じ文字列（32文字以上）
//   SIGNAGE_HASEKOU_INBOUND_URL  受け側の URL（https://haseko.baran.jp。u の無い haseko）
// デプロイ: supabase functions deploy signage-hasekou-push --project-ref pdouwmjyswswfmzpfjzf --use-api --no-verify-jwt
//   （JWT はゲートウェイではなく下の getCaller で確かめる。手順は docs/HASEKOU_PUSH.md）

import { createClient } from 'npm:@supabase/supabase-js@2.47.0';
import { createPushHandler, PUSH_ENTRY_COLUMNS } from './core.generated.mjs';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;

const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
  db: { schema: 'signage' },
});

/** 押した管理者の JWT を付けたクライアント（RLS・トリガーが管理者として扱い、監査ログに管理者が残る） */
function asCaller(jwt: string) {
  return createClient(SUPABASE_URL, ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    db: { schema: 'signage' },
    global: { headers: { Authorization: `Bearer ${jwt}` } },
  });
}

const handler = createPushHandler({
  supabaseUrl: SUPABASE_URL,
  inboundKey: Deno.env.get('SIGNAGE_HASEKOU_INBOUND_KEY') || undefined,
  inboundUrl: Deno.env.get('SIGNAGE_HASEKOU_INBOUND_URL') || undefined,
  now: () => new Date(),
  fetch: (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init),
  async getCaller(jwt: string) {
    const { data: { user } } = await admin.auth.getUser(jwt);
    if (!user) return null;
    const { data: profile } = await admin
      .from('signage_profiles').select('role, status').eq('id', user.id).maybeSingle();
    return { id: user.id, email: user.email ?? null, role: profile?.role ?? null, status: profile?.status ?? null };
  },
  db(jwt: string) {
    const client = asCaller(jwt);
    return {
      // id の続きから読む（offset で読むと、読んでいる途中の承認・差し戻しで重なり・読み飛ばしが起きる）。並べ替えは中身の側でする
      async fetchApprovedPage(afterId: string | null, limit: number) {
        let query = client
          .from('signage_entries')
          .select(PUSH_ENTRY_COLUMNS)
          .in('status', ['ready', 'exported']);
        if (afterId !== null) query = query.gt('id', afterId);
        const { data, error } = await query.order('id', { ascending: true }).limit(limit);
        if (error) throw new Error(error.message);
        return data ?? [];
      },
      async fetchDisplayTimeDefault() {
        const { data, error } = await client
          .from('signage_master_settings').select('setting_value').eq('setting_key', 'display_time_default').maybeSingle();
        if (error) return undefined;
        return (data as { setting_value: string } | null)?.setting_value ?? undefined;
      },
      async markExported(id: string, updatedAt: string | null) {
        const base = client.from('signage_entries').update({ status: 'exported' }).eq('id', id).eq('status', 'ready');
        const query = updatedAt === null ? base.is('updated_at', null) : base.eq('updated_at', updatedAt);
        const { data, error } = await query.select('id');
        if (error) throw new Error(error.message);
        if ((data ?? []).length > 0) return 'marked' as const;
        // 更新しなかった: もう取込済みだったか（同じ結果を2回読んだとき）、送った後に変わったか
        const { data: now, error: readError } = await client
          .from('signage_entries').select('status').eq('id', id).maybeSingle();
        if (readError) throw new Error(readError.message);
        return (now as { status: string } | null)?.status === 'exported' ? ('already' as const) : ('changed' as const);
      },
    };
  },
});

Deno.serve(handler);
