// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createPushHandler, type PushCaller, type PushDeps } from '../handler';
import type { PushEntry } from '../payload';
import { EMPTY_SHA256, sha256Hex, signRequest } from '../signature';
import type { PushStarted, PushStatusResult } from '../types';
import { SB, pushEntries } from './fixtures';

const KEY = 'test-key-not-real-0123456789abcdefghij';
const RECEIVER = 'https://haseko.example.test';
const NOW = new Date('2026-12-18T06:30:00Z');

interface Sent {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: Uint8Array | null;
}

function setup(opts: {
  caller?: PushCaller | null;
  entries?: PushEntry[];
  receiver?: (sent: Sent) => Response;
  inboundKey?: string;
  changedIds?: string[];
} = {}) {
  const entries = opts.entries ?? pushEntries;
  const sent: Sent[] = [];
  const marked: string[] = [];
  const pages: [string | null, number][] = [];
  const deps: PushDeps = {
    supabaseUrl: SB,
    inboundKey: 'inboundKey' in opts ? opts.inboundKey : KEY,
    inboundUrl: RECEIVER,
    now: () => NOW,
    getCaller: async () =>
      opts.caller === undefined ? { id: 'u1', email: 'admin@example.com', role: 'admin', status: 'active' } : opts.caller,
    fetch: (async (input: string, init: RequestInit) => {
      const s: Sent = {
        method: init.method ?? 'GET',
        url: String(input),
        headers: init.headers as Record<string, string>,
        body: (init.body as Uint8Array | undefined) ?? null,
      };
      sent.push(s);
      return (opts.receiver ?? (() => new Response(JSON.stringify({ importId: 7, state: 'preparing' }), { status: 202 })))(s);
    }) as unknown as typeof fetch,
    db: () => ({
      fetchApprovedPage: async (afterId, limit) => {
        pages.push([afterId, limit]);
        return [...entries]
          .filter((e) => afterId === null || e.id > afterId)
          .sort((a, b) => (a.id < b.id ? -1 : 1))
          .slice(0, Math.min(limit, 1000));
      },
      fetchDisplayTimeDefault: async () => '10',
      markExported: async (id) => {
        if (opts.changedIds?.includes(id)) return 'changed';
        if (marked.includes(id)) return 'already';
        marked.push(id);
        return 'marked';
      },
    }),
  };
  const handler = createPushHandler(deps);
  const call = (body: unknown, jwt: string | null = 'jwt') =>
    handler(
      new Request('https://fn.example.test/signage-hasekou-push', {
        method: 'POST',
        headers: jwt ? { Authorization: `Bearer ${jwt}` } : {},
        body: JSON.stringify(body),
      }),
    );
  return { call, sent, marked, pages };
}

async function verify(s: Sent, path: string) {
  const sha = s.body ? await sha256Hex(s.body) : EMPTY_SHA256;
  expect(s.headers['X-Csv-Inbound-Content-Sha256']).toBe(sha);
  expect(s.headers['X-Csv-Inbound-Timestamp']).toBe(String(NOW.getTime() / 1000));
  expect(s.headers['X-Csv-Inbound-Signature']).toBe(
    await signRequest(KEY, s.method, path, s.headers['X-Csv-Inbound-Timestamp']!, s.headers['X-Csv-Inbound-Nonce']!, sha),
  );
}

describe('signage-hasekou-push: 押せる人', () => {
  it('ログインしていなければ 401', async () => {
    const { call, sent } = setup();
    expect((await call({ action: 'start' }, null)).status).toBe(401);
    expect(sent).toHaveLength(0);
  });

  it.each([
    ['管理会社', { id: 'm', email: null, role: 'management', status: 'active' }],
    ['保守会社', { id: 'v', email: null, role: 'user', status: 'active' }],
    ['無効にした管理者', { id: 'a', email: null, role: 'admin', status: 'inactive' }],
    ['プロファイルの無い人', null],
  ])('%s は 403 で、送らない・読まない', async (_label, caller) => {
    const { call, sent, pages } = setup({ caller: caller as PushCaller | null });
    const res = await call({ action: 'start' });
    expect(res.status).toBe(caller ? 403 : 401);
    expect(sent).toHaveLength(0);
    expect(pages).toHaveLength(0);
  });
});

describe('signage-hasekou-push: 送る', () => {
  it('preview は 1000 件を超える承認済みをページ送りで全部読み、件数を返す（送らない）', async () => {
    const id = (i: number) => `id-${String(i).padStart(5, '0')}`;
    const many = Array.from({ length: 2345 }, (_, i) => ({ ...pushEntries[0]!, id: id(i), inspection_co: i + 1 }));
    const { call, sent, pages } = setup({ entries: many });
    const res = (await (await call({ action: 'preview' })).json()) as Record<string, unknown>;
    expect(res).toMatchObject({ ok: true, entryCount: 2345, rowCount: 2345, configured: true, destination: 'haseko.example.test' });
    expect(pages).toEqual([
      [null, 1000],
      [id(999), 1000],
      [id(1999), 1000],
      [id(2344), 1000],
    ]);
    expect(sent).toHaveLength(0);
  });

  it('start は署名して POST し、importId と札を返す', async () => {
    const { call, sent } = setup();
    const res = (await (await call({ action: 'start' })).json()) as PushStarted;
    expect(res.ok).toBe(true);
    expect(res.importId).toBe(7);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.method).toBe('POST');
    expect(sent[0]!.url).toBe(`${RECEIVER}/api/csv-inbound/imports`);
    await verify(sent[0]!, '/api/csv-inbound/imports');
    // 受け側のログに残るのは利用者 ID（メールアドレスは送らない）
    const body = JSON.parse(new TextDecoder().decode(sent[0]!.body!)) as { requestedBy: string };
    expect(body.requestedBy).toBe('u1');
    expect(new TextDecoder().decode(sent[0]!.body!)).not.toContain('admin@example.com');
  });

  it('受け側が断ったら理由を返す（409 は取込中）', async () => {
    const { call } = setup({
      receiver: () => new Response(JSON.stringify({ error: 'busy', message: '取込中です' }), { status: 409 }),
    });
    expect(await (await call({ action: 'start' })).json()).toEqual({ ok: false, reason: 'busy', message: '取込中です' });
  });

  it('送り先の鍵が無ければ 503 で送らない', async () => {
    const { call, sent } = setup({ inboundKey: undefined });
    expect((await call({ action: 'start' })).status).toBe(503);
    expect(sent).toHaveLength(0);
  });

  it('承認済みが0件なら送らない', async () => {
    const { call, sent } = setup({ entries: [] });
    expect(await (await call({ action: 'start' })).json()).toMatchObject({ ok: false, reason: 'no_entries' });
    expect(sent).toHaveLength(0);
  });
});

describe('signage-hasekou-push: 状態と取込済み', () => {
  async function started(receiver: (s: Sent) => Response, changedIds?: string[]) {
    let first = true;
    const ctx = setup({
      changedIds,
      receiver: (s) => {
        if (first) {
          first = false;
          return new Response(JSON.stringify({ importId: 7, state: 'preparing' }), { status: 202 });
        }
        return receiver(s);
      },
    });
    const start = (await (await ctx.call({ action: 'start' })).json()) as PushStarted;
    return { ...ctx, start };
  }

  const status = (over: Record<string, unknown>) =>
    new Response(JSON.stringify({ importId: 7, state: 'applied', stopReason: null, committed: true, finished: true, ...over }), {
      status: 200,
    });

  it('反映が確定したら、行が全部反映された未取込の申請だけを取込済みにする', async () => {
    // 承認済み: pushEntries[0..3]（1行ずつ。[1] は取込済み）と最後の申請（1枚目＋出せる2枚の3行 = 4〜6 行目）。
    // [4]（未申請）・[5]（申請済み）は送らない。6 行目（最後の申請の3枚目）が反映されなかった場合
    const { call, sent, marked, start } = await started(() => status({ appliedRowIndexes: [0, 1, 2, 3, 4, 5] }));
    const res = (await (await call({ action: 'status', importId: 7, ticket: start.ticket })).json()) as PushStatusResult;
    await verify(sent[1]!, '/api/csv-inbound/imports/7');
    expect(sent[1]!.method).toBe('GET');
    expect(sent[1]!.url).toBe(`${RECEIVER}/api/csv-inbound/imports/7`);
    expect(marked).toEqual([pushEntries[0]!.id, pushEntries[2]!.id, pushEntries[3]!.id]);
    // 3枚目が欠けた最後の申請は変えない
    expect(res.marking).toEqual({ marked: 3, already: 0, changed: 0, partial: 1 });
    // 同じ結果をもう一度読んでも（応答が届かず画面が聞き直したとき）、変わったとは数えない
    const again = (await (await call({ action: 'status', importId: 7, ticket: start.ticket })).json()) as PushStatusResult;
    expect(again.marking).toEqual({ marked: 0, already: 3, changed: 0, partial: 1 });
  });

  it('期間が終わったので取り込まなかった行（endedRowIndexes）も済んだ行に数え、反映された行と合わせて全部済んだ申請を取込済みにする', async () => {
    // [0] は全部期間が終わった・最後の申請は 4・5 行目が反映され 6 行目は期間が終わった。[3] は反映も期間切れも無い
    const { call, marked, start } = await started(() =>
      status({ appliedRowIndexes: [1, 2, 4, 5], endedRowIndexes: [0, 6], counts: { ended: 2 } }),
    );
    const res = (await (await call({ action: 'status', importId: 7, ticket: start.ticket })).json()) as PushStatusResult;
    expect(marked).toEqual([pushEntries[0]!.id, pushEntries[2]!.id, pushEntries[pushEntries.length - 1]!.id]);
    expect(res.marking).toEqual({ marked: 3, already: 0, changed: 0, partial: 1 });
  });

  it('全部の行の期間が終わって配信なしで反映済みになったときも、取込済みにする', async () => {
    const { call, marked, start } = await started(() =>
      status({ appliedRowIndexes: [], endedRowIndexes: [0, 1, 2, 3, 4, 5, 6], counts: { ended: 7 } }),
    );
    const res = (await (await call({ action: 'status', importId: 7, ticket: start.ticket })).json()) as PushStatusResult;
    expect(marked).toEqual([pushEntries[0]!.id, pushEntries[2]!.id, pushEntries[3]!.id, pushEntries[pushEntries.length - 1]!.id]);
    expect(res.marking).toEqual({ marked: 4, already: 0, changed: 0, partial: 0 });
  });

  it('受け側の古い版（endedRowIndexes が無い・null）でも今までどおり反映された行だけで決める', async () => {
    for (const over of [{}, { endedRowIndexes: null }]) {
      const { call, marked, start } = await started(() => status({ appliedRowIndexes: [0, 1, 2, 3, 4, 5], ...over }));
      const res = (await (await call({ action: 'status', importId: 7, ticket: start.ticket })).json()) as PushStatusResult;
      expect(marked).toEqual([pushEntries[0]!.id, pushEntries[2]!.id, pushEntries[3]!.id]);
      expect(res.marking).toEqual({ marked: 3, already: 0, changed: 0, partial: 1 });
    }
  });

  it('止めたときは期間が終わった行があっても何も変えない', async () => {
    const { call, marked, start } = await started(() =>
      status({ state: 'stopped', stopReason: 'too_many_deletes', committed: false, appliedRowIndexes: [], endedRowIndexes: [0, 1, 2, 3, 4, 5, 6] }),
    );
    const res = (await (await call({ action: 'status', importId: 7, ticket: start.ticket })).json()) as PushStatusResult;
    expect(res.marking).toBeNull();
    expect(marked).toEqual([]);
  });

  it('送った後に直された申請（版が違う）は取込済みにしない', async () => {
    const { call, marked, start } = await started(
      () => status({ appliedRowIndexes: [0, 1, 2, 3, 4, 5, 6] }),
      [pushEntries[0]!.id],
    );
    const res = (await (await call({ action: 'status', importId: 7, ticket: start.ticket })).json()) as PushStatusResult;
    expect(marked).toEqual([pushEntries[2]!.id, pushEntries[3]!.id, pushEntries[pushEntries.length - 1]!.id]);
    expect(res.marking).toEqual({ marked: 3, already: 0, changed: 1, partial: 0 });
  });

  it.each([
    ['止めた', { state: 'stopped', stopReason: 'too_many_deletes', committed: false, finished: true }],
    ['失敗', { state: 'failed', committed: false, finished: true }],
    ['反映中', { state: 'running', committed: false, finished: false }],
    ['記録が無い', { state: 'unknown', committed: false, finished: true }],
  ])('%s のときは何も変えない', async (_label, over) => {
    const { call, marked, start } = await started(() => status({ appliedRowIndexes: [0, 1, 2, 3, 4, 5, 6, 7, 8], ...over }));
    const res = (await (await call({ action: 'status', importId: 7, ticket: start.ticket })).json()) as PushStatusResult;
    expect(res.marking).toBeNull();
    expect(marked).toEqual([]);
  });

  it('札を書き換えたり、別の取込の番号で聞いたりしたら断る', async () => {
    const { call, start, marked } = await started(() => status({ appliedRowIndexes: [0] }));
    const [payload, mac] = start.ticket.split('.');
    const forged = `${payload!.slice(0, -2)}AA.${mac}`;
    expect((await call({ action: 'status', importId: 7, ticket: forged })).status).toBe(400);
    expect((await call({ action: 'status', importId: 8, ticket: start.ticket })).status).toBe(400);
    expect(marked).toEqual([]);
  });

  it('状態を聞くのも管理者だけ', async () => {
    const { start } = await started(() => status({ appliedRowIndexes: [0] }));
    const other = setup({ caller: { id: 'm', email: null, role: 'management', status: 'active' } });
    expect((await other.call({ action: 'status', importId: 7, ticket: start.ticket })).status).toBe(403);
    expect(other.marked).toEqual([]);
  });
});
