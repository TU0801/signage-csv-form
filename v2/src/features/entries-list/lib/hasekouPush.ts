import type { ReceiverCounts, ReceiverStatus } from '@/lib/hasekouPush/types';

/* 長谷工のサイネージへ送った結果の表示名（受け側の状態・止めた理由・画像が欠けた理由） */

const STATE_LABELS: Record<string, string> = {
  preparing: '受付・確認中',
  running: '反映中',
  stopped: '止めた（未反映）',
  applied: '反映済み',
  applied_with_failures: '反映済み・配信失敗あり',
  failed: '反映できなかった',
  unknown: '受け側に記録なし',
};

export function receiverStateLabel(state: string): string {
  return STATE_LABELS[state] ?? state;
}

/** バッジの色: 反映した=緑・配信の失敗あり/止めた=黄・失敗=赤・進行中=青 */
export function receiverStateVariant(state: string): 'success' | 'warning' | 'danger' | 'primary' | 'default' {
  if (state === 'applied') return 'success';
  if (state === 'applied_with_failures' || state === 'stopped') return 'warning';
  if (state === 'failed' || state === 'unknown') return 'danger';
  if (state === 'preparing' || state === 'running') return 'primary';
  return 'default';
}

export function stopReasonLabel(status: Pick<ReceiverStatus, 'stopReason' | 'counts'>): string | null {
  const c = status.counts ?? {};
  switch (status.stopReason) {
    case null:
    case undefined:
      return null;
    case 'no_importable_rows':
      return '取り込める行がありません';
    case 'deletes_outside_csv':
      return `CSV に出てこない端末の予定を消すことになります（${c.deletesOutsideCsv ?? 0}行・${c.deletesOutsideCsvDevices ?? 0}台）`;
    case 'too_many_deletes':
      return `消す予定が多すぎます（${c.deleteTotal ?? 0}行。しきい値 ${c.maxDeletes ?? '-'}行）`;
    case 'images_missing':
      return '「追加」の貼紙の画像がそろいません';
    case 'busy':
      return '長谷工のサイネージで別の取込が進んでいます';
    default:
      return String(status.stopReason);
  }
}

/**
 * 止まったときに次にすること。手で取り込むときは取込元「設備点検」を選ぶ（長谷工のサイネージの画面の既定は「えん」で、
 * 「えん」で取り込むと、次に送ったときに同じ貼紙が二重に出る）。取込が重なっただけなら押し直す
 */
export function stopNextStep(stopReason: string | null | undefined): string | null {
  switch (stopReason) {
    case null:
    case undefined:
      return null;
    case 'busy':
      return '終わってから、もう一度押してください。';
    case 'no_importable_rows':
      return '申請の端末IDとテンプレートを確かめてください。';
    default:
      return '長谷工のサイネージの CSV 取込で、取込元「設備点検」を選んで手で取り込んでください（「えん」のままだと、次に送ったときに同じ貼紙が二重に出ます）。';
  }
}

const MISSING_LABELS: Record<string, string> = {
  no_url: '画像の URL がありません',
  url_not_allowed: '取りに行けない URL です',
  fetch_failed: '取得できませんでした',
  too_large: '大きすぎます（20MB まで）',
  too_many_pixels: '画素数が多すぎます（2500 万画素まで）',
  unsupported_type: 'PNG・JPEG ではありません',
  register_failed: '登録できませんでした',
};

export function missingImageLabel(reason: string): string {
  return MISSING_LABELS[reason] ?? reason;
}

/** 件数の並び（受け側の counts の名前と表示名） */
export const COUNT_ITEMS: { key: keyof ReceiverCounts; label: string }[] = [
  { key: 'add', label: '追加' },
  { key: 'rebuild', label: '作り直し' },
  { key: 'scheduleOnly', label: '予定だけ変更' },
  { key: 'unchanged', label: '変更なし' },
  { key: 'delete', label: '削除' },
  { key: 'ended', label: '期間が終わった（取り込まない）' },
  { key: 'noDevice', label: '取り込まない（端末なし）' },
  { key: 'invalid', label: '取り込まない（読めない行）' },
];
