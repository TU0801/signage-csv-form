/*
 * 長谷工のサイネージへ送る Edge Function（signage-hasekou-push）と画面の間の型、受け側（hasekou）の状態の型。
 * 受け側の GET の応答は取り決め V-8 のとおり（baran_signage_delivery の docs/analysis/request-20261210-decisions.md）
 */

export type ReceiverState =
  | 'preparing'
  | 'running'
  | 'stopped'
  | 'applied'
  | 'applied_with_failures'
  | 'failed'
  | 'unknown';

export type ReceiverStopReason =
  | 'no_importable_rows'
  | 'deletes_outside_csv'
  | 'too_many_deletes'
  | 'images_missing'
  | 'busy';

export interface ReceiverCounts {
  add: number;
  rebuild: number;
  scheduleOnly: number;
  unchanged: number;
  delete: number;
  noDevice: number;
  invalid: number;
  /** 表示終了日が日本時間の今日より前なので取り込まなかった行の数（受け側は表示終了日の当日まで出す。受け側の古い版には無い） */
  ended: number;
  deleteTotal: number;
  maxDeletes: number;
  deletesOutsideCsv: number;
  deletesOutsideCsvDevices: number;
  legacyReplaced: number;
  devices: number;
}

export interface ReceiverMissingImage {
  templateNo: string;
  reason: string;
}

export interface ReceiverStatus {
  importId: number;
  state: ReceiverState | string;
  phase?: string | null;
  done?: number;
  total?: number;
  stopReason: ReceiverStopReason | string | null;
  message?: string | null;
  counts?: Partial<ReceiverCounts> | null;
  images?: { registered?: number; alreadyRegistered?: number; missing?: ReceiverMissingImage[] } | null;
  appliedRowIndexes?: number[] | null;
  /**
   * 表示終了日が日本時間の今日より前なので取り込まなかった行の番号（appliedRowIndexes と同じ数え方。見出しを除いて 0 から）。
   * 受け側は表示終了日の当日まで出すので、表示終了日が今日の行はここに入らず取り込まれる（受け側のこの版を入れてから。それより前の受け側は表示終了日が今日以前の行を入れていた）。
   * 受け側の古い版には無い（無ければ空とみなす）
   */
  endedRowIndexes?: number[] | null;
  notAppliedRows?: { index: number; action: string; note?: string | null }[] | null;
  failedDevices?: { deviceNumber: string; message?: string | null }[] | null;
  summary?: string | null;
  committed: boolean;
  finished: boolean;
}

/** 送信側の結果（受け側まで届かなかった・受け側が断った）。ok:false は HTTP 200 で返す */
export interface PushFailure {
  ok: false;
  reason: string;
  message: string;
}

export interface PushPreview {
  ok: true;
  entryCount: number;
  rowCount: number;
  readyCount: number;
  imageCount: number;
  /** 送り先（鍵と URL）が設定されているか */
  configured: boolean;
  /** 送り先のホスト名（設定されていれば） */
  destination: string | null;
}

export interface PushStarted {
  ok: true;
  importId: number;
  /** 取込済みにする申請の対応（Edge Function が署名した札。状態を聞くときにそのまま渡す） */
  ticket: string;
  entryCount: number;
  rowCount: number;
  imageCount: number;
}

export interface PushMarking {
  /** 取込済みにした申請の数 */
  marked: number;
  /** もう取込済みだった申請の数（同じ結果をもう一度読んだときなど） */
  already: number;
  /** 送った後に直された・状態が変わったので変えなかった申請の数 */
  changed: number;
  /** 行の一部だけ反映された（端末が無いなど）ので変えなかった申請の数 */
  partial: number;
}

export interface PushStatusResult {
  ok: true;
  status: ReceiverStatus;
  /** 反映が確定して取込済みにしたとき（finished かつ committed）。それ以外は null */
  marking: PushMarking | null;
}
