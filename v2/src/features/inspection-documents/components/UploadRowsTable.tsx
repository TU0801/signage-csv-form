import { Fragment, useRef, useState } from 'react';
import { Combobox, type ComboboxOption } from '@/components/ui/Combobox';
import { Button } from '@/components/ui/Button';
import { Spinner } from '@/components/ui/Spinner';
import { cn } from '@/lib/utils';
import { formatMonth } from '@/features/inspection-portal/lib/schedule';
import { firstDayOfPreviousMonth } from '../lib/aiOcr';
import type { UploadCategory } from '../lib/fileNameExtract';
import {
  FIELD_SOURCE_LABEL,
  ROW_FIELD_LABEL,
  reasonSummary,
  rowPageLabel,
  type ReviewReason,
  type RowCheck,
  type RowField,
  type RowInput,
  type RowState,
  type UploadRow,
  type UploadSource,
} from '../lib/uploadRows';
import { formatBytes } from '../lib/documents';
import { buildReportFileName } from '../lib/fileName';
import { buildPropertyFileName, propertyFileCategoryLabel } from '../lib/propertyFiles';
import { colorOf } from './UploadPagesPane';

export type RowResult =
  | { state: 'running' }
  | { state: 'ok'; fileName: string }
  /** 同じ点検に同じ内容（SHA-256 が同じ）の報告書が提出済みなので送らなかった。otherMonth はその版が別の対象月のとき */
  | { state: 'skipped'; otherMonth: string | null }
  | { state: 'error'; message: string };

export const isRowFinished = (r: RowResult | undefined) => r?.state === 'ok' || r?.state === 'skipped';

export interface RowOptions {
  properties: ComboboxOption[];
  /** 物件ごとの点検種別（物件が未選択なら全部） */
  inspectionTypesOf: (propertyCode: string) => ComboboxOption[];
  /** 管理会社（表は略称。fullName は詳細に出す正式名。修正依頼1104 E4） */
  managementCompanies: (ComboboxOption & { fullName?: string })[];
  vendors: ComboboxOption[];
  categories: { value: UploadCategory; label: string }[];
}

interface UploadRowsTableProps {
  rows: UploadRow[];
  sources: Record<string, UploadSource>;
  states: Record<string, RowState>;
  checks: Record<string, RowCheck>;
  /** 要確認の理由（ステータスに「要確認: 区分」の形で出す。修正依頼1104 E1） */
  reasons: Record<string, ReviewReason[]>;
  results: Record<string, RowResult>;
  /** 同じ点検・対象月の登録済みの報告書の数（報告書の行。追加になることを知らせる） */
  existingCounts: Record<string, number>;
  /** 決まった点検の保守会社・管理会社の名前（未入力のときに薄く出す） */
  derivedNames: Record<string, { vendor: string | null; management: string | null }>;
  /** 区間の大きさ（切り出したもの。分からなければ無し） */
  sizes: Record<string, number>;
  selected: ReadonlySet<string>;
  activeRowKey: string | null;
  touched: boolean;
  disabled: boolean;
  today: string;
  options: RowOptions;
  /**
   * その他ファイルの行の保守会社を固定して見せる値（管理者以外。DB は保守会社のアカウントを自社に、管理会社を無しに固定するので、
   * 選べても保存されない）。undefined なら選べる（管理者）
   */
  fixedOtherVendorId?: string;
  onToggle: (key: string) => void;
  onToggleAll: (checked: boolean) => void;
  onActivate: (key: string) => void;
  onChange: (key: string, patch: Partial<RowInput>) => void;
  /** 詳細で、自動で読んだ食い違いの値に置き換える */
  onTakeConflict: (key: string, field: RowField) => void;
  /** 詳細で、食い違いを今の値のままにする（修正依頼1104 E1。区分の select は同じ値を選び直しても変わらないため） */
  onKeepConflict: (key: string, field: RowField) => void;
}

const th = 'border-b border-gray-200 px-1 py-0.5 text-left font-medium text-gray-600 whitespace-nowrap';
const td = 'border-b border-gray-100 px-1 py-0.5 align-top';
const fieldCls = 'block w-full rounded border border-gray-300 bg-white px-1 py-0.5 text-[11px]';

/** ファイルのアップロード（修正依頼1029(1)）の右側: 1区間1行の表 */
export function UploadRowsTable(props: UploadRowsTableProps) {
  const { rows, selected, disabled } = props;
  const [openDetail, setOpenDetail] = useState<string | null>(null);
  const allChecked = rows.length > 0 && rows.every((r) => selected.has(r.key));
  return (
    // 修正依頼1104 E4: 1行を上下2段にした（客先の手書きの並び）。上段＝管理会社・実施日・保守会社、下段＝物件・対象月・点検種別。
    // ☑・ステータス・メモ・詳細は2段の高さの1つの欄。2段は同じ <td> の中に積む（選択・詳細・アクティブ行の扱いを変えない）。
    // 修正依頼1107 I1: 区間とページは列にせず、区分のセルの下段に「区間n p.x-y」で出す（「その他」の行は 区分・内容・区間とページ の3段）。
    // 修正依頼1107 I3: 消した区間（w-11）とページ（w-12、2xl は w-20）の幅を、管理会社/物件と保守会社/点検種別の列に回した（合計は変えない）。
    // 列は 8、合計 49.5rem（1029 の1段 13列は 58.75rem）。table-fixed + w-full なので、広い画面では余った幅を列幅の比で配る。
    // 右の枠が 49.5rem より狭い（バーで左を広げた）ときは、入れ物の横スクロールで見る（修正依頼1104 E9）
    <table className="w-full min-w-[49.5rem] table-fixed border-collapse text-[11px]" data-testid="upload-rows">
      <thead className="sticky top-0 z-10 bg-gray-50">
        <tr>
          <th className={cn(th, 'w-6')}>
            <input
              type="checkbox"
              aria-label="すべての行を選ぶ"
              checked={allChecked}
              disabled={disabled || rows.length === 0}
              onChange={(e) => props.onToggleAll(e.target.checked)}
            />
          </th>
          <th className={cn(th, 'w-20')}>ステータス</th>
          <th className={cn(th, 'w-20')}>
            区分
            <span className="block font-normal text-gray-500">区間・ページ</span>
          </th>
          <th className={cn(th, 'w-[12.5rem] 2xl:w-[16.5rem]')}>
            管理会社
            <span className="block whitespace-normal font-normal leading-tight text-gray-500">
              物件<span className="text-red-600">*</span>
              <span className="ml-1 text-[10px] text-gray-400">※リストに無い建物は建物追加申請を</span>
            </span>
          </th>
          <th className={cn(th, 'w-28')}>
            実施日<span className="text-[10px] font-normal text-gray-400">（点検開始日）</span>
            <span className="block font-normal text-gray-500">対象月</span>
          </th>
          <th className={cn(th, 'w-[11.25rem] 2xl:w-[13.25rem]')}>
            保守会社
            <span className="block font-normal text-gray-500">点検種別</span>
          </th>
          <th className={cn(th, 'w-14')}>メモ</th>
          <th className={cn(th, 'w-11')}>詳細</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <Fragment key={row.key}>
            <RowLine
              {...props}
              row={row}
              detailOpen={openDetail === row.key}
              onDetail={() => setOpenDetail((cur) => (cur === row.key ? null : row.key))}
            />
            {openDetail === row.key && <DetailLine {...props} row={row} />}
          </Fragment>
        ))}
        {rows.length === 0 && (
          <tr>
            <td colSpan={8} className="px-2 py-4 text-center text-xs text-gray-400">
              ファイルを追加すると、ここに1区間1行で並びます。
            </td>
          </tr>
        )}
      </tbody>
    </table>
  );
}

function StatusCell({ check, result, reasons }: { check: RowCheck | undefined; result: RowResult | undefined; reasons: ReviewReason[] }) {
  if (result?.state === 'running')
    return (
      <span className="inline-flex items-center gap-0.5 text-gray-600">
        <Spinner size="sm" />
        送信中
      </span>
    );
  if (result?.state === 'ok') return <span className="rounded bg-green-100 px-1 text-green-800">登録済</span>;
  if (result?.state === 'skipped') return <span className="rounded bg-gray-100 px-1 text-gray-700">提出済</span>;
  if (result?.state === 'error') return <span className="rounded bg-red-100 px-1 text-red-800">失敗</span>;
  if (check?.skip) return <span className="rounded bg-gray-100 px-1 text-gray-500">送らない</span>;
  if (check?.needsReview) {
    // 理由を出す（修正依頼1104 E1）。入力漏れが無ければ、確認のうえそのまま登録できる
    const blocking = reasons.some((r) => r.kind === 'error');
    return (
      <span
        className="inline-block rounded bg-amber-100 px-1 font-medium text-red-700 ring-1 ring-amber-300"
        title={reasons.map((r) => r.message).join('\n')}
        data-testid="upload-row-status-review"
      >
        要確認{reasons.length > 0 && `: ${reasonSummary(reasons)}`}
        {!blocking && reasons.length > 0 && <span className="block text-[10px] font-normal text-gray-600">確認のうえ登録できます</span>}
      </span>
    );
  }
  return <span className="rounded bg-blue-50 px-1 text-blue-800">入力済</span>;
}

function RowLine({
  row,
  sources,
  states,
  checks,
  reasons,
  results,
  existingCounts,
  derivedNames,
  selected,
  activeRowKey,
  touched,
  disabled,
  today,
  options,
  fixedOtherVendorId,
  onToggle,
  onActivate,
  onChange,
  detailOpen,
  onDetail,
}: UploadRowsTableProps & { row: UploadRow; detailOpen: boolean; onDetail: () => void }) {
  const state = states[row.key];
  const input = state?.input;
  const check = checks[row.key];
  const result = results[row.key];
  const locked = disabled || isRowFinished(result);
  // メモはフォーカスの間だけ、上に重ねた textarea で入れる（修正依頼1107 I4）
  const [memoOpen, setMemoOpen] = useState(false);
  const memoBoxRef = useRef<HTMLInputElement>(null);
  // Esc で閉じたあと表示枠へフォーカスを戻すとき、onFocus で開き直さないための印
  const memoReturningRef = useRef(false);
  if (!input) return null;
  // 送れない理由は「登録する」を押してから赤くする（開いた直後から赤だらけにしない。ステータスの「要確認」は先に出る）
  const err = (f: string) => (touched ? (check?.errors as Record<string, string | undefined> | undefined)?.[f] : undefined);
  const conflict = (f: RowField) => !!state?.conflicts[f];
  const isReport = input.category === 'report';
  const source = sources[row.sourceId];
  const set = (patch: Partial<RowInput>) => onChange(row.key, patch);
  const derived = derivedNames[row.key];
  const cellErr = (f: string, extra?: boolean) => cn((err(f) || extra) && 'border-red-500 bg-red-50');
  return (
    <tr
      className={cn('hover:bg-blue-50/40', activeRowKey === row.key && 'bg-blue-50', check?.skip && 'text-gray-400')}
      data-testid={`upload-row-${row.no}`}
      onFocusCapture={() => onActivate(row.key)}
      onClick={() => onActivate(row.key)}
    >
      <td className={td}>
        <input type="checkbox" aria-label={`行${row.no}を選ぶ`} checked={selected.has(row.key)} disabled={disabled} onChange={() => onToggle(row.key)} />
        <span className="block text-[10px] text-gray-500">{row.no}</span>
      </td>
      <td className={td}>
        <StatusCell check={check} result={result} reasons={reasons[row.key] ?? []} />
      </td>
      <td className={td}>
        <select
          aria-label={`行${row.no}の区分`}
          className={cn(fieldCls, 'field-required', cellErr('category', conflict('category')))}
          value={input.category}
          disabled={locked}
          onChange={(e) => set({ category: e.target.value as UploadCategory })}
        >
          <option value="">選ぶ</option>
          {options.categories.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
        {input.category === 'other' && (
          <input
            aria-label={`行${row.no}のその他の内容`}
            placeholder="内容"
            className={cn(fieldCls, 'mt-0.5', cellErr('categoryNote'))}
            value={input.categoryNote}
            maxLength={100}
            disabled={locked}
            onChange={(e) => set({ categoryNote: e.target.value })}
          />
        )}
        {/* 下段: 区間の印（左のプレビューと同じ色）とページ（修正依頼1107 I1） */}
        <span className="mt-0.5 flex flex-wrap items-baseline gap-x-1 break-all text-gray-700" data-testid={`upload-row-${row.no}-segment`}>
          <span className={cn('inline-block whitespace-nowrap rounded border px-1', colorOf(row.no))}>
            {source?.kind === 'pdf' ? `区間${row.segment?.no ?? 1}` : 'ファイル'}
          </span>
          {rowPageLabel(row)}
        </span>
      </td>
      {/* 上段: 管理会社 ／ 下段: 物件 */}
      <td className={td}>
        <Combobox
          aria-label={`行${row.no}の管理会社`}
          className={cn('py-0.5 text-[11px]', cellErr('managementCompanyId', conflict('managementCompanyId')))}
          value={input.managementCompanyId}
          options={options.managementCompanies}
          placeholder={derived?.management ?? '🔍 管理会社'}
          disabled={locked}
          onChange={(v) => set({ managementCompanyId: v })}
        />
        <div className="mt-0.5">
          <Combobox
            aria-label={`行${row.no}の物件`}
            className={cn('field-required py-0.5 text-[11px]', cellErr('propertyCode', conflict('propertyCode')))}
            value={input.propertyCode}
            options={options.properties}
            placeholder="🔍 物件名・コード"
            disabled={locked}
            onChange={(v) => set({ propertyCode: v })}
          />
        </div>
      </td>
      {/* 上段: 実施日 ／ 下段: 対象月 */}
      <td className={td}>
        <input
          type="date"
          aria-label={`行${row.no}の実施日`}
          className={cn(fieldCls, isReport && 'field-required', cellErr('performedOn', conflict('performedOn')))}
          value={input.performedOn}
          max="9999-12-31"
          disabled={locked}
          onChange={(e) => set({ performedOn: e.target.value })}
        />
        <span className="flex flex-wrap gap-x-1 text-[10px]">
          <button type="button" className="text-blue-700 hover:underline disabled:opacity-40" disabled={locked} onClick={() => set({ performedOn: today })}>
            今日
          </button>
          <button
            type="button"
            className="text-blue-700 hover:underline disabled:opacity-40"
            disabled={locked}
            onClick={() => set({ performedOn: firstDayOfPreviousMonth(today) })}
          >
            先月頭
          </button>
          {input.performedOn > today && <span className="text-amber-700">未来の日付</span>}
        </span>
        <input
          type="month"
          aria-label={`行${row.no}の対象月`}
          title="報告書の対象月（空なら実施日の月）"
          className={cn(fieldCls, cellErr('targetMonth', conflict('targetMonth')))}
          value={input.targetMonth}
          disabled={locked || !isReport}
          onChange={(e) => set({ targetMonth: e.target.value })}
        />
        {isReport && !input.targetMonth && input.performedOn && (
          <span className="text-[10px] text-gray-400">{formatMonth(`${input.performedOn.slice(0, 7)}-01`)}</span>
        )}
      </td>
      {/* 上段: 保守会社 ／ 下段: 点検種別 */}
      <td className={td}>
        {!isReport && fixedOtherVendorId !== undefined ? (
          <Combobox
            aria-label={`行${row.no}の保守会社`}
            className="py-0.5 text-[11px]"
            // 選択肢に無い値は Combobox が値（ID）のまま出すので、名前の一覧を読み終えるまでは空にして「自社」と出す（修正依頼1104 本番確認）
            value={options.vendors.some((o) => o.value === fixedOtherVendorId) ? fixedOtherVendorId : ''}
            options={options.vendors}
            placeholder={fixedOtherVendorId ? '自社' : '（なし）'}
            disabled
            onChange={() => {}}
          />
        ) : (
          <Combobox
            aria-label={`行${row.no}の保守会社`}
            className={cn('py-0.5 text-[11px]', cellErr('vendorId', conflict('vendorId')))}
            value={input.vendorId}
            options={options.vendors}
            placeholder={derived?.vendor ?? '🔍 保守会社'}
            disabled={locked}
            onChange={(v) => set({ vendorId: v })}
          />
        )}
        <div className="mt-0.5">
          <Combobox
            aria-label={`行${row.no}の点検種別`}
            className={cn(isReport && 'field-required', 'py-0.5 text-[11px]', cellErr('inspectionType', conflict('inspectionType') || (touched && !!check?.errors.inspection)))}
            value={input.inspectionType}
            options={options.inspectionTypesOf(input.propertyCode)}
            placeholder={isReport ? '🔍 点検種別' : '（報告書のとき）'}
            disabled={locked || !isReport}
            onChange={(v) => set({ inspectionType: v })}
          />
        </div>
        {isReport && (existingCounts[row.key] ?? 0) > 0 && !result && (
          <span className="block text-[10px] text-amber-700">登録済み{existingCounts[row.key]}件（追加します）</span>
        )}
      </td>
      <td className={cn(td, 'relative')}>
        {/* ふだんは1行の表示枠（改行は空白で見せる）。フォーカスしたら右寄せで左へ広がる textarea を重ねる。重ねるので行の高さと列幅は変えない（修正依頼1107 I4） */}
        <input
          aria-label={`行${row.no}のメモ`}
          placeholder="メモ"
          className={fieldCls}
          value={input.note.replace(/\r?\n/g, ' ')}
          title={input.note || undefined}
          readOnly
          // 開いている間は Shift+Tab で戻ってきて開き直さないよう、タブの順から外す
          tabIndex={memoOpen ? -1 : undefined}
          disabled={locked}
          ref={memoBoxRef}
          onFocus={() => {
            if (!memoReturningRef.current) setMemoOpen(true);
          }}
        />
        {memoOpen && !locked && (
          <textarea
            aria-label={`行${row.no}のメモ（入力）`}
            placeholder="メモ（改行できます）"
            className="absolute right-1 top-0.5 z-20 w-72 rounded border border-blue-400 bg-white px-1 py-0.5 text-[11px] shadow-lg"
            rows={4}
            autoFocus
            value={input.note}
            maxLength={500}
            onFocus={(e) => e.currentTarget.setSelectionRange(e.currentTarget.value.length, e.currentTarget.value.length)}
            onChange={(e) => set({ note: e.target.value })}
            onBlur={() => setMemoOpen(false)}
            onKeyDown={(e) => {
              // IME の変換中・変換確定のキーでは何もしない（変換の取り消しの Esc で閉じない。Safari は isComposing=false・keyCode 229 で来る。Combobox と同じ）
              if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
              // Esc はメモだけ閉じる。囲んでいる <dialog> の Esc（UA の既定動作）と親のキー処理の両方を止める（Combobox と同じ）。
              // フォーカスは表示枠へ戻す（body へ落とさない）
              if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                setMemoOpen(false);
                memoReturningRef.current = true;
                memoBoxRef.current?.focus(); // focus イベントは同期で走る
                memoReturningRef.current = false;
              }
            }}
          />
        )}
      </td>
      <td className={td}>
        <Button
          variant="secondary"
          size="sm"
          className="h-6 px-1 text-[11px]"
          aria-expanded={detailOpen}
          aria-label={`行${row.no}の詳細`}
          onClick={(e) => {
            e.stopPropagation();
            onDetail();
          }}
        >
          詳細
        </Button>
      </td>
    </tr>
  );
}

/** 保存するファイル名（報告書は「実施日_建物名_点検種別.pdf」、その他ファイルは「作業実施日_建物名_区分.拡張子」。前の画面と同じ規則） */
function savedNameOf(input: RowInput, check: RowCheck | undefined, source: UploadSource | undefined, options: RowOptions): string {
  if (!source || !input.category || !input.performedOn) return '';
  if (input.category === 'report') {
    if (!check?.inspection) return '';
    return buildReportFileName({
      performedOn: input.performedOn,
      propertyName: check.inspection.property_name,
      inspectionTypeLabel: check.inspection.inspection_type_label ?? '',
    });
  }
  const propertyName = options.properties.find((o) => o.value === input.propertyCode)?.label ?? '';
  if (!propertyName) return '';
  return buildPropertyFileName({
    docDate: input.performedOn,
    propertyName,
    categoryLabel: propertyFileCategoryLabel({ category: input.category, category_note: input.category === 'other' ? input.categoryNote.trim() : null }),
    originalName: source.file.name,
    index: 0,
    total: 1,
  });
}

const FIELD_LABEL = ROW_FIELD_LABEL;

/** 詳細は管理会社を正式名で出す（表は略称。options の fullName。修正依頼1104 E4） */
const fullNameOf = (o: (ComboboxOption & { fullName?: string }) | undefined) => (o ? (o.fullName ?? o.label) : undefined);

/** 詳細の行: 元のファイル・区間の大きさ・値の出どころ・食い違い（置き換えボタン）・送れない理由・結果 */
function DetailLine({
  row,
  sources,
  states,
  checks,
  results,
  sizes,
  options,
  onTakeConflict,
  onKeepConflict,
  disabled,
}: UploadRowsTableProps & { row: UploadRow }) {
  const state = states[row.key];
  const check = checks[row.key];
  const result = results[row.key];
  const source = sources[row.sourceId];
  if (!state) return null;
  const labelOf = (f: RowField, v: string) => {
    if (f === 'category') return options.categories.find((c) => c.value === v)?.label ?? v;
    if (f === 'propertyCode') return options.properties.find((o) => o.value === v)?.label ?? v;
    if (f === 'vendorId') return options.vendors.find((o) => o.value === v)?.label ?? v;
    if (f === 'managementCompanyId') return fullNameOf(options.managementCompanies.find((o) => o.value === v)) ?? v;
    return v;
  };
  const sourced = (Object.entries(state.sources) as [RowField, keyof typeof FIELD_SOURCE_LABEL][]).filter(([f]) => state.input[f]);
  return (
    <tr className="bg-gray-50" data-testid={`upload-row-detail-${row.no}`}>
      <td />
      <td colSpan={7} className="space-y-0.5 px-1 py-1 text-[11px] text-gray-700">
        <p>
          元のファイル: <span className="break-all">{source?.file.name}</span>
          {source && `（${formatBytes(source.file.size)}）`}
          {sizes[row.key] !== undefined && `・送る大きさ ${formatBytes(sizes[row.key]!)}`}
        </p>
        {sourced.length > 0 && (
          <p>
            自動で入れた値:{' '}
            {sourced.map(([f, s]) => `${FIELD_LABEL[f]}=${labelOf(f, state.input[f])}（${FIELD_SOURCE_LABEL[s]}）`).join('・')}
          </p>
        )}
        {(Object.entries(state.conflicts) as [RowField, { value: string; source: keyof typeof FIELD_SOURCE_LABEL }][]).map(([f, c]) => (
          <p key={f} className="text-amber-800">
            食い違い: {FIELD_LABEL[f]}は「{labelOf(f, state.input[f])}」ですが、{FIELD_SOURCE_LABEL[c.source]}では「{labelOf(f, c.value)}」
            <button
              type="button"
              className="ml-1 rounded border border-amber-400 bg-white px-1 hover:bg-amber-50 disabled:opacity-40"
              disabled={disabled || isRowFinished(result)}
              onClick={() => onTakeConflict(row.key, f)}
            >
              「{labelOf(f, c.value)}」にする
            </button>
            <button
              type="button"
              className="ml-1 rounded border border-gray-400 bg-white px-1 hover:bg-gray-50 disabled:opacity-40"
              disabled={disabled || isRowFinished(result)}
              onClick={() => onKeepConflict(row.key, f)}
            >
              今の値のままにする
            </button>
            <span className="ml-1 text-gray-500">（どちらかを押すと解消します。このままでも、確認のうえ登録できます）</span>
          </p>
        ))}
        {check &&
          Object.values(check.errors)
            .filter(Boolean)
            .map((e) => (
              <p key={e} className="text-red-700">
                {e}
              </p>
            ))}
        {check?.inspection && (
          <p>
            登録する点検: {check.inspection.property_name}・{check.inspection.inspection_type_label}・{check.inspection.vendor_name ?? '保守会社未設定'}
          </p>
        )}
        {savedNameOf(state.input, check, source, options) && (
          <p>
            保存するファイル名: <span className="break-all font-mono">{savedNameOf(state.input, check, source, options)}</span>
            <span className="ml-1 text-gray-400">（同じ名前があるときは末尾に _2 などが付きます）</span>
          </p>
        )}
        {result?.state === 'ok' && <p className="text-green-700">登録しました（{result.fileName}）</p>}
        {result?.state === 'skipped' && (
          <p>同じ内容の報告書が提出済みです（{result.otherMonth ? `${formatMonth(result.otherMonth)}分・` : ''}送っていません）</p>
        )}
        {result?.state === 'error' && <p className="break-all text-red-700">失敗: {result.message}</p>}
      </td>
    </tr>
  );
}
