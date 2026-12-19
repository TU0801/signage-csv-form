import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';

const api = vi.hoisted(() => ({
  previewHasekouPush: vi.fn(),
  startHasekouPush: vi.fn(),
  fetchHasekouPushStatus: vi.fn(),
}));
vi.mock('@/lib/api/hasekou-push', () => api);
vi.mock('@/lib/supabase', () => ({ SUPABASE_URL: 'https://example.test', supabase: {}, TABLES: {}, RPC: {} }));
vi.mock('@/components/ui/Toast', () => ({ useToast: () => ({ addToast: vi.fn() }) }));
// jsdom には <dialog> の showModal が無いので、確認の窓は文と「送る」だけを描く
vi.mock('@/components/ui/ConfirmDialog', () => ({
  ConfirmDialog: (p: { open: boolean; message: string; onConfirm: () => void; onClose: () => void }) =>
    p.open ? (
      <div>
        <p>{p.message}</p>
        <button
          onClick={() => {
            p.onConfirm();
            p.onClose();
          }}
        >
          送る
        </button>
      </div>
    ) : null,
}));

import { HasekouPushButton, HasekouPushResult, useHasekouPush } from '../components/HasekouPush';
import { stopNextStep } from '../lib/hasekouPush';

function HasekouPushPanel({ onMarked }: { onMarked: () => void }) {
  const push = useHasekouPush(onMarked);
  return (
    <>
      <HasekouPushButton push={push} />
      <HasekouPushResult push={push} />
    </>
  );
}

const finished = {
  importId: 12,
  state: 'applied',
  stopReason: null,
  counts: { add: 3, rebuild: 1, scheduleOnly: 0, unchanged: 5, delete: 2, noDevice: 1, invalid: 0 },
  failedDevices: [{ deviceNumber: 'demo1A01', message: '時間切れ' }],
  committed: true,
  finished: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  api.previewHasekouPush.mockResolvedValue({
    ok: true, entryCount: 9, rowCount: 11, readyCount: 4, imageCount: 2, configured: true, destination: 'haseko.example.test',
  });
  api.startHasekouPush.mockResolvedValue({ ok: true, importId: 12, ticket: 't', entryCount: 9, rowCount: 11, imageCount: 2 });
});

describe('長谷工のサイネージへ送る', () => {
  it('件数を確かめてから送り、終わるまで押せず、結果の件数・配信に失敗した端末・取込済みにした数を出す', async () => {
    vi.useFakeTimers();
    api.fetchHasekouPushStatus
      .mockResolvedValueOnce({ ok: true, status: { importId: 12, state: 'running', stopReason: null, committed: false, finished: false, done: 1, total: 3 }, marking: null })
      .mockResolvedValueOnce({ ok: true, status: finished, marking: { marked: 4, changed: 0, partial: 1 } });
    const onMarked = vi.fn();
    render(<HasekouPushPanel onMarked={onMarked} />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '長谷工のサイネージへ送る' }));
    });
    expect(screen.getByText(/承認済み 9件（CSV 11行・追加の貼紙の画像 2枚）/)).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '送る' }));
    });
    expect(api.startHasekouPush).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: '反映中...' })).toBeDisabled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(screen.getByText('反映中', { selector: 'span' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '反映中...' })).toBeDisabled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    vi.useRealTimers();
    expect(api.fetchHasekouPushStatus).toHaveBeenLastCalledWith(12, 't');
    expect(screen.getByText('反映済み')).toBeInTheDocument();
    expect(screen.getByText('作り直し').nextSibling).toHaveTextContent('1');
    expect(screen.getByText('demo1A01')).toBeInTheDocument();
    expect(screen.getByText(/取込済みにした申請/)).toHaveTextContent('取込済みにした申請 4件・一部の行が反映されなかったので未取込のまま 1件');
    expect(onMarked).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: '長谷工のサイネージへ送る' })).toBeEnabled();
  });

  it('期間が終わった（取り込まない）行の件数を出す。受け側の古い版（ended が無い）では 0 と出す', async () => {
    vi.useFakeTimers();
    api.fetchHasekouPushStatus.mockResolvedValueOnce({
      ok: true,
      status: { ...finished, counts: { add: 0, rebuild: 0, scheduleOnly: 0, unchanged: 3, delete: 0, ended: 4 }, failedDevices: [] },
      marking: { marked: 2, already: 0, changed: 0, partial: 0 },
    });
    const { unmount } = render(<HasekouPushPanel onMarked={vi.fn()} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '長谷工のサイネージへ送る' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '送る' }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(screen.getByText('反映済み')).toBeInTheDocument();
    expect(screen.getByText('期間が終わった（取り込まない）').nextSibling).toHaveTextContent('4');
    unmount();

    api.fetchHasekouPushStatus.mockResolvedValueOnce({ ok: true, status: finished, marking: { marked: 4, changed: 0, partial: 1 } });
    render(<HasekouPushPanel onMarked={vi.fn()} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '長谷工のサイネージへ送る' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '送る' }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    vi.useRealTimers();
    expect(screen.getByText('期間が終わった（取り込まない）').nextSibling).toHaveTextContent('0');
  });

  it('止めたときは理由を出し、取込済みにしない', async () => {
    vi.useFakeTimers();
    api.fetchHasekouPushStatus.mockResolvedValueOnce({
      ok: true,
      status: { ...finished, state: 'stopped', stopReason: 'too_many_deletes', counts: { deleteTotal: 25, maxDeletes: 20 }, committed: false, failedDevices: [] },
      marking: null,
    });
    const onMarked = vi.fn();
    render(<HasekouPushPanel onMarked={onMarked} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '長谷工のサイネージへ送る' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '送る' }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    vi.useRealTimers();
    // 手で取り込むときの取込元は「設備点検」（画面の既定の「えん」だと次の送信と二重になる）
    expect(screen.getByText(/止めた理由: 消す予定が多すぎます（25行。しきい値 20行）/)).toHaveTextContent('取込元「設備点検」を選んで手で取り込んでください');
    expect(onMarked).not.toHaveBeenCalled();
  });

  it('止めた理由ごとに次にすることを出す（取込が重なっただけなら押し直す）', () => {
    expect(stopNextStep('busy')).toBe('終わってから、もう一度押してください。');
    expect(stopNextStep('busy')).not.toContain('手で取り込');
    expect(stopNextStep('no_importable_rows')).toContain('端末ID');
    for (const reason of ['images_missing', 'deletes_outside_csv', 'too_many_deletes']) {
      expect(stopNextStep(reason)).toContain('取込元「設備点検」');
    }
    expect(stopNextStep(null)).toBeNull();
  });

  it('受け側が断ったら（取込中など）その文を出す', async () => {
    api.startHasekouPush.mockResolvedValue({ ok: false, reason: 'busy', message: '取込中です' });
    render(<HasekouPushPanel onMarked={vi.fn()} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '長谷工のサイネージへ送る' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '送る' }));
    });
    await waitFor(() => expect(screen.getByText('取込中です')).toBeInTheDocument());
    expect(api.fetchHasekouPushStatus).not.toHaveBeenCalled();
  });

});
