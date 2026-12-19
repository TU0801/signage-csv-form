import { useCallback, useEffect, useRef, useState } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/Toast';
import { fetchHasekouPushStatus, previewHasekouPush, startHasekouPush } from '@/lib/api/hasekou-push';
import type { PushMarking, PushPreview, ReceiverStatus } from '@/lib/hasekouPush/types';
import {
  COUNT_ITEMS,
  missingImageLabel,
  receiverStateLabel,
  receiverStateVariant,
  stopNextStep,
  stopReasonLabel,
} from '../lib/hasekouPush';

/** 状態を聞く間隔と、続けて失敗してもよい回数 */
const POLL_MS = 3000;
const MAX_POLL_ERRORS = 5;

type Phase = 'idle' | 'checking' | 'confirm' | 'sending' | 'polling' | 'done';

interface PushRun {
  importId: number | null;
  status: ReceiverStatus | null;
  marking: PushMarking | null;
  /** 送れなかった・状態を読めなかったときの文 */
  error: string | null;
}

/**
 * 「長谷工のサイネージへ送る」（管理者だけ。押したときだけ送る）。承認済みの全件の CSV と追加の貼紙の画像を、長谷工のサイネージの
 * CSV 取込（取込元「設備点検」）へ送り、反映が確定した申請を取込済みにする。押してから終わるまで押せない。
 * ボタン（HasekouPushButton）は一覧の見出しの行に、結果（HasekouPushResult）と確認の窓は操作の下に置く
 * @param onMarked 取込済みにした申請があったとき（一覧を読み直す）
 */
export function useHasekouPush(onMarked: () => void) {
  const { addToast } = useToast();
  const [phase, setPhase] = useState<Phase>('idle');
  const [preview, setPreview] = useState<PushPreview | null>(null);
  const [run, setRun] = useState<PushRun | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);
  const busy = phase === 'checking' || phase === 'sending' || phase === 'polling';

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  const poll = useCallback(
    (importId: number, ticket: string, errors: number) => {
      timer.current = setTimeout(async () => {
        if (!alive.current) return;
        try {
          const res = await fetchHasekouPushStatus(importId, ticket);
          if (!alive.current) return;
          if (!res.ok) {
            if (errors + 1 >= MAX_POLL_ERRORS) {
              setRun((r) => ({ ...(r ?? { importId, status: null, marking: null }), error: res.message }));
              setPhase('done');
            } else poll(importId, ticket, errors + 1);
            return;
          }
          setRun({ importId, status: res.status, marking: res.marking, error: null });
          if (res.status.finished) {
            setPhase('done');
            // 反映が確定したら一覧を読み直す（取込済みになった申請の表示を変える）
            if (res.marking) onMarked();
          } else poll(importId, ticket, 0);
        } catch (e) {
          if (!alive.current) return;
          if (errors + 1 >= MAX_POLL_ERRORS) {
            setRun((r) => ({
              ...(r ?? { importId, status: null, marking: null }),
              error: `状態を読めませんでした: ${e instanceof Error ? e.message : String(e)}`,
            }));
            setPhase('done');
          } else poll(importId, ticket, errors + 1);
        }
      }, POLL_MS);
    },
    [onMarked],
  );

  const handleClick = useCallback(async () => {
    setPhase('checking');
    try {
      const res = await previewHasekouPush();
      if (!res.ok) throw new Error(res.message);
      if (!res.configured) {
        addToast('送り先が設定されていません（管理者がサーバーの設定をします）', 'error');
        setPhase(run ? 'done' : 'idle');
        return;
      }
      if (res.entryCount === 0) {
        addToast('承認済みの申請がありません', 'info');
        setPhase(run ? 'done' : 'idle');
        return;
      }
      setPreview(res);
      setPhase('confirm');
    } catch (e) {
      addToast(`件数を数えられませんでした: ${e instanceof Error ? e.message : String(e)}`, 'error');
      setPhase(run ? 'done' : 'idle');
    }
  }, [addToast, run]);

  const handleSend = useCallback(async () => {
    setPhase('sending');
    setRun(null);
    try {
      const res = await startHasekouPush();
      if (!res.ok) {
        setRun({ importId: null, status: null, marking: null, error: res.message });
        setPhase('done');
        return;
      }
      setRun({ importId: res.importId, status: null, marking: null, error: null });
      setPhase('polling');
      poll(res.importId, res.ticket, 0);
    } catch (e) {
      setRun({ importId: null, status: null, marking: null, error: e instanceof Error ? e.message : String(e) });
      setPhase('done');
    }
  }, [poll]);

  return { phase, busy, preview, run, start: handleClick, send: handleSend, setPhase };
}

export type HasekouPush = ReturnType<typeof useHasekouPush>;

const BUTTON_LABELS: Partial<Record<Phase, string>> = {
  checking: '件数を確認中...',
  sending: '送信中...',
  polling: '反映中...',
};

export function HasekouPushButton({ push }: { push: HasekouPush }) {
  const busyLabel = BUTTON_LABELS[push.phase];
  return (
    <Button
      size="sm"
      variant="primary"
      onClick={() => void push.start()}
      disabled={push.busy}
      aria-label={busyLabel ?? '長谷工のサイネージへ送る'}
      title="承認済みの全件（絞り込みは関係なし）を長谷工のサイネージの CSV 取込へ送ります"
    >
      {busyLabel ?? (
        <>
          {/* 狭い幅（サイドバーが出たままの 390 幅など）では短くする */}
          <span className="sm:hidden">長谷工へ送る</span>
          <span className="hidden sm:inline">長谷工のサイネージへ送る</span>
        </>
      )}
    </Button>
  );
}

/** 送った結果と、送る前の確認の窓 */
export function HasekouPushResult({ push }: { push: HasekouPush }) {
  const { run, preview, phase, setPhase } = push;
  const status = run?.status ?? null;
  const stopLabel = status ? stopReasonLabel(status) : null;
  const missing = status?.images?.missing ?? [];
  const failedDevices = status?.failedDevices ?? [];

  return (
    <>
      {run && (
        <div role="status" aria-live="polite" className="mt-2 border-t border-gray-200 pt-2 text-sm">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="whitespace-nowrap font-medium text-gray-900">長谷工のサイネージへの送信</span>
            {run.importId !== null && <span className="whitespace-nowrap text-xs text-gray-600">取込番号 {run.importId}</span>}
            {status ? (
              <Badge variant={receiverStateVariant(status.state)} className="whitespace-nowrap">
                {receiverStateLabel(status.state)}
              </Badge>
            ) : (
              !run.error && (
                <Badge variant="primary" className="whitespace-nowrap">
                  受付・確認中
                </Badge>
              )
            )}
            {status && !status.finished && (status.total ?? 0) > 0 && (
              <span className="whitespace-nowrap text-xs tabular-nums text-gray-600">
                {status.phase ? `${status.phase} ` : ''}
                {status.done ?? 0}/{status.total}
              </span>
            )}
          </div>

          {run.error && <p className="mt-1 text-red-700">{run.error}</p>}

          {status?.counts && (
            <dl className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs">
              {COUNT_ITEMS.map(({ key, label }) => (
                <div key={key} className="flex min-w-0 max-w-full items-baseline gap-1">
                  {/* 狭い幅では見出しだけ折り返し、件数は切らさない */}
                  <dt className="min-w-0 text-gray-600">{label}</dt>
                  <dd className="shrink-0 whitespace-nowrap tabular-nums text-right font-medium text-gray-900">{status.counts?.[key] ?? 0}</dd>
                </div>
              ))}
            </dl>
          )}

          {stopLabel && (
            <p className="mt-1 text-amber-800">
              止めた理由: {stopLabel}。{stopNextStep(status?.stopReason)}
            </p>
          )}
          {status?.message && <p className="mt-0.5 text-xs text-gray-700">{status.message}</p>}

          {missing.length > 0 && (
            <ul className="mt-1 space-y-0.5 text-xs text-gray-700">
              {missing.map((m) => (
                <li key={m.templateNo}>
                  画像 <span className="font-mono">{m.templateNo}</span>: {missingImageLabel(m.reason)}
                </li>
              ))}
            </ul>
          )}

          {failedDevices.length > 0 && (
            <div className="mt-1 text-xs">
              <p className="text-amber-800">
                配信に失敗した端末 {failedDevices.length}台（長谷工のサイネージの画面の「配信をやり直す」でやり直せます）
              </p>
              <ul className="mt-0.5 space-y-0.5 text-gray-700">
                {failedDevices.map((d) => (
                  <li key={d.deviceNumber}>
                    <span className="font-mono">{d.deviceNumber}</span>
                    {d.message ? `: ${d.message}` : ''}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {run.marking && (
            <p className="mt-1 text-xs text-gray-700">
              取込済みにした申請 <span className="tabular-nums font-medium text-gray-900">{run.marking.marked}</span>件
              {run.marking.partial > 0 && `・一部の行が反映されなかったので未取込のまま ${run.marking.partial}件`}
              {run.marking.changed > 0 && `・送った後に変わったので未取込のまま ${run.marking.changed}件`}
            </p>
          )}
        </div>
      )}

      <ConfirmDialog
        open={phase === 'confirm'}
        onClose={() => setPhase((p) => (p === 'confirm' ? (run ? 'done' : 'idle') : p))}
        onConfirm={() => void push.send()}
        title="長谷工のサイネージへ送る"
        message={
          preview
            ? `承認済み ${preview.entryCount}件（CSV ${preview.rowCount}行・追加の貼紙の画像 ${preview.imageCount}枚）を` +
              `長谷工のサイネージ（${preview.destination ?? '-'}）へ送り、すぐに反映します。\n` +
              '反映が確定した申請は「取込済み」になります。CSV に出てこない端末の予定を消すときや、消す予定が多いとき、' +
              '画像を取りに行けないときは、反映せずに止めます。'
            : ''
        }
        confirmLabel="送る"
      />
    </>
  );
}
