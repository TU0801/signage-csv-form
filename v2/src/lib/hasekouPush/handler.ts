import {
  buildPushPayload,
  entriesFullyApplied,
  loadAllPages,
  MAX_BODY_BYTES,
  MAX_IMAGES,
  type EntryRows,
  type PushEntry,
} from './payload';
import { base64UrlDecode, base64UrlEncode, constantTimeEqual, hmacSha256Hex, signedHeaders } from './signature';
import type { PushFailure, PushMarking, PushPreview, PushStarted, PushStatusResult, ReceiverStatus } from './types';

/*
 * Edge Function signage-hasekou-push の中身（Deno に依らない部分。supabase/functions/signage-hasekou-push/index.ts が
 * 依存（DB・時刻・fetch）を渡して呼ぶ。scripts/build-edge-hasekou-push.mjs で1つのファイルにまとめて関数のフォルダに置く）。
 *
 * 操作（POST の JSON の action）:
 *   preview: 承認済みの全件から CSV を作り、件数だけ返す（送る前の確認の窓に出す）
 *   start:   CSV と画像の一覧を署名して受け側へ POST する。受け側の importId と、取込済みにする申請の対応（札）を返す
 *   status:  受け側の状態を署名して GET する。反映が確定したら（finished かつ committed）、行が全部済んだ（反映された・
 *            期間が終わったので取り込まなかった）未取込の申請を取込済みにする（押した管理者の JWT で更新するので、監査ログに管理者が残る）
 * 押せるのは有効な管理者だけ（管理会社・保守会社は 403）。
 */

export const IMPORTS_PATH = '/api/csv-inbound/imports';

/** 札の有効時間（受け側の取込が長くかかっても、この時間を過ぎたら次に押したときに取込済みにする） */
const TICKET_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const TICKET_PREFIX = 'HASEKOU-PUSH-TICKET-V1';

export type MarkOutcome = 'marked' | 'already' | 'changed';

export interface PushCaller {
  id: string;
  email: string | null;
  role: string | null;
  status: string | null;
}

/** 押した管理者の権限で読み書きする口（JWT を付けた supabase クライアント） */
export interface PushDb {
  /** 承認済み（ready / exported）のうち、id が afterId より大きいもの（null なら最初から）を id の昇順で limit 件まで */
  fetchApprovedPage(afterId: string | null, limit: number): Promise<PushEntry[]>;
  /** 設定 display_time_default（読めなければ undefined） */
  fetchDisplayTimeDefault(): Promise<string | undefined>;
  /**
   * 未取込（ready）で版が updatedAt のままなら取込済みにする。marked: 更新した / already: もう取込済みだった
   * （同じ結果を2回読んだときなど）/ changed: 送った後に直された・消された・未取込でなくなった
   */
  markExported(id: string, updatedAt: string | null): Promise<MarkOutcome>;
}

export interface PushDeps {
  supabaseUrl: string;
  /** 受け側と同じ鍵（supabase secrets SIGNAGE_HASEKOU_INBOUND_KEY） */
  inboundKey: string | undefined;
  /** 受け側の URL（supabase secrets SIGNAGE_HASEKOU_INBOUND_URL。例 https://haseko.baran.jp） */
  inboundUrl: string | undefined;
  now(): Date;
  fetch: typeof fetch;
  /** JWT の利用者とプロファイル。確かめられなければ null */
  getCaller(jwt: string): Promise<PushCaller | null>;
  db(jwt: string): PushDb;
}

export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

const fail = (reason: string, message: string): PushFailure => ({ ok: false, reason, message });

/** 受け側の URL（設定の値の後ろに口のパスを付ける）。設定が URL でなければ null */
export function receiverUrl(base: string, suffix: string): URL | null {
  try {
    const u = new URL(base);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    u.pathname = u.pathname.replace(/\/+$/, '') + suffix;
    u.search = '';
    u.hash = '';
    return u;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// 札（取込済みにする申請の対応）。画面に持たせ、状態を聞くときに返してもらう（送信側に表を足さないため）
// ---------------------------------------------------------------------------

interface TicketBody {
  v: 1;
  importId: number;
  host: string;
  iat: number;
  /** 未取込（ready）の申請だけ: [id, 最初の行, 行の数, 版] */
  rows: [string, number, number, string | null][];
}

export async function makeTicket(key: string, body: TicketBody): Promise<string> {
  const payload = base64UrlEncode(new TextEncoder().encode(JSON.stringify(body)));
  const mac = await hmacSha256Hex(key, `${TICKET_PREFIX}\n${payload}`);
  return `${payload}.${mac}`;
}

export async function readTicket(key: string, ticket: string): Promise<TicketBody | null> {
  const [payload, mac, extra] = ticket.split('.');
  if (!payload || !mac || extra !== undefined) return null;
  const expected = await hmacSha256Hex(key, `${TICKET_PREFIX}\n${payload}`);
  if (!constantTimeEqual(mac, expected)) return null;
  try {
    const body = JSON.parse(new TextDecoder().decode(base64UrlDecode(payload))) as TicketBody;
    return body.v === 1 && Number.isInteger(body.importId) && Array.isArray(body.rows) ? body : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// 受け側の応答
// ---------------------------------------------------------------------------

async function readJson(res: Response): Promise<Record<string, unknown> | null> {
  try {
    const v = (await res.json()) as unknown;
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** 受け側が 202 以外を返したときの理由と画面の文 */
async function receiverFailure(res: Response): Promise<PushFailure> {
  const body = await readJson(res);
  const theirs = typeof body?.message === 'string' && body.message ? body.message : '';
  const code = typeof body?.error === 'string' ? body.error : '';
  switch (res.status) {
    case 401:
      return fail('unauthorized', '長谷工のサイネージが署名を受け付けませんでした。送信側と受け側の鍵が同じか確かめてください。');
    case 404:
      return fail('not_open', '長谷工のサイネージの受け口が開いていません（受け側に鍵が置かれていないか、受け側の版が古い）。');
    case 409:
      return fail('busy', theirs || '長谷工のサイネージで取込が進んでいます。終わってからもう一度押してください。');
    case 413:
      return fail('too_large', '送る内容が大きすぎます（10MB まで）。');
    case 422:
      return fail(code || 'rejected', theirs || '長谷工のサイネージが CSV を受け付けませんでした。');
    default:
      return fail('receiver_error', `長谷工のサイネージが応答しませんでした（HTTP ${res.status}）。${theirs}`);
  }
}

// ---------------------------------------------------------------------------
// 本体
// ---------------------------------------------------------------------------

export function createPushHandler(deps: PushDeps): (req: Request) => Promise<Response> {
  return async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
    if (req.method !== 'POST') return json({ error: 'POST のみ対応しています' }, 405);

    const jwt = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const caller = jwt ? await deps.getCaller(jwt) : null;
    if (!caller) return json({ error: 'ログインが必要です' }, 401);
    if (caller.role !== 'admin' || caller.status !== 'active') {
      return json({ error: '長谷工のサイネージへ送れるのは管理者だけです' }, 403);
    }

    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return json({ error: 'リクエストが不正です' }, 400);
    }

    const db = deps.db(jwt);
    const key = deps.inboundKey ?? '';
    const importsUrl = deps.inboundUrl ? receiverUrl(deps.inboundUrl, IMPORTS_PATH) : null;
    const configured = key.length > 0 && importsUrl !== null;

    const build = async () => {
      const [entries, displayTimeDefault] = await Promise.all([
        loadAllPages((afterId, limit) => db.fetchApprovedPage(afterId, limit)),
        db.fetchDisplayTimeDefault(),
      ]);
      return buildPushPayload({
        entries,
        displayTimeDefault,
        supabaseUrl: deps.supabaseUrl,
        now: deps.now(),
        // 受け側のログに残るので、メールアドレスではなく利用者 ID を送る
        requestedBy: caller.id,
      });
    };

    if (body.action === 'preview') {
      let payload;
      try {
        payload = await build();
      } catch (e) {
        return json({ error: `承認済みの申請を読めませんでした: ${errorMessage(e)}` }, 500);
      }
      const result: PushPreview = {
        ok: true,
        entryCount: payload.entryCount,
        rowCount: payload.rowCount,
        readyCount: payload.readyCount,
        imageCount: payload.images.length,
        configured,
        destination: importsUrl ? importsUrl.host : null,
      };
      return json(result);
    }

    if (body.action !== 'start' && body.action !== 'status') return json({ error: '不明な操作です' }, 400);
    if (!configured || !importsUrl) {
      return json({ error: '送り先が設定されていません（SIGNAGE_HASEKOU_INBOUND_KEY・SIGNAGE_HASEKOU_INBOUND_URL）' }, 503);
    }

    if (body.action === 'start') {
      let payload;
      try {
        payload = await build();
      } catch (e) {
        return json({ error: `承認済みの申請を読めませんでした: ${errorMessage(e)}` }, 500);
      }
      if (payload.entryCount === 0) return json(fail('no_entries', '承認済みの申請がありません。'));
      if (payload.images.length > MAX_IMAGES) {
        return json(fail('too_many_images', `追加の貼紙の画像が ${payload.images.length} 枚あり、一度に送れる ${MAX_IMAGES} 枚を超えています。`));
      }
      if (payload.body.length > MAX_BODY_BYTES) {
        return json(fail('too_large', '送る内容が大きすぎます（10MB まで）。'));
      }

      const headers = await signedHeaders({
        key,
        method: 'POST',
        pathAndQuery: importsUrl.pathname,
        body: payload.body,
        now: deps.now(),
      });
      let res: Response;
      try {
        res = await deps.fetch(importsUrl.href, {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: payload.body as BodyInit,
          redirect: 'manual',
          signal: AbortSignal.timeout(30_000),
        });
      } catch (e) {
        return json(fail('unreachable', `長谷工のサイネージに届きませんでした（${errorMessage(e)}）。`));
      }
      if (res.status !== 202) return json(await receiverFailure(res));
      const accepted = await readJson(res);
      const importId = accepted?.importId;
      if (typeof importId !== 'number' || !Number.isInteger(importId)) {
        return json(fail('receiver_error', '長谷工のサイネージの応答に取込の番号がありませんでした。'));
      }
      const ticket = await makeTicket(key, {
        v: 1,
        importId,
        host: importsUrl.host,
        iat: deps.now().getTime(),
        rows: payload.entryRows
          .filter((er) => er.status === 'ready' && er.rowCount > 0)
          .map((er) => [er.id, er.firstRow, er.rowCount, er.updatedAt]),
      });
      const result: PushStarted = {
        ok: true,
        importId,
        ticket,
        entryCount: payload.entryCount,
        rowCount: payload.rowCount,
        imageCount: payload.images.length,
      };
      return json(result);
    }

    // status
    const ticket = typeof body.ticket === 'string' ? await readTicket(key, body.ticket) : null;
    if (!ticket || ticket.importId !== body.importId || ticket.host !== importsUrl.host) {
      return json({ error: '取込の番号を確かめられませんでした。もう一度押してください' }, 400);
    }
    const statusUrl = receiverUrl(deps.inboundUrl!, `${IMPORTS_PATH}/${ticket.importId}`)!;
    const headers = await signedHeaders({ key, method: 'GET', pathAndQuery: statusUrl.pathname, body: null, now: deps.now() });
    let res: Response;
    try {
      res = await deps.fetch(statusUrl.href, { method: 'GET', headers, redirect: 'manual', signal: AbortSignal.timeout(20_000) });
    } catch (e) {
      return json(fail('unreachable', `長谷工のサイネージに届きませんでした（${errorMessage(e)}）。`));
    }
    if (res.status !== 200) return json(await receiverFailure(res));
    const status = (await readJson(res)) as ReceiverStatus | null;
    if (!status || typeof status.finished !== 'boolean') {
      return json(fail('receiver_error', '長谷工のサイネージの状態を読めませんでした。'));
    }

    let marking: PushMarking | null = null;
    if (status.finished && status.committed === true) {
      if (deps.now().getTime() - ticket.iat > TICKET_MAX_AGE_MS) {
        marking = { marked: 0, already: 0, changed: 0, partial: 0 };
      } else {
        const entryRows: EntryRows[] = ticket.rows.map(([id, firstRow, rowCount, updatedAt]) => ({
          id,
          status: 'ready',
          updatedAt,
          firstRow,
          rowCount,
        }));
        // 済んだ行 = 反映が確定した行と、期間が終わったので取り込まなかった行（受け側の古い版には endedRowIndexes が無い）
        const applied = Array.isArray(status.appliedRowIndexes) ? status.appliedRowIndexes : [];
        const ended = Array.isArray(status.endedRowIndexes) ? status.endedRowIndexes : [];
        const { toMark, partial } = entriesFullyApplied(entryRows, [...applied, ...ended]);
        const counts = { marked: 0, already: 0, changed: 0 };
        try {
          for (let i = 0; i < toMark.length; i += 10) {
            const results = await Promise.all(toMark.slice(i, i + 10).map((er) => db.markExported(er.id, er.updatedAt)));
            for (const outcome of results) counts[outcome]++;
          }
        } catch (e) {
          return json({ error: `取込済みにできませんでした: ${errorMessage(e)}`, status }, 500);
        }
        marking = { ...counts, partial };
      }
    }
    const result: PushStatusResult = { ok: true, status, marking };
    return json(result);
  };
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
