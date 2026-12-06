import { MANAGEMENT_COMPANY_NONE } from '../lib/entryLogic';

interface ManagementCompanySelectProps {
  companies: { id: string; name: string }[];
  value: string;
  onChange: (companyId: string) => void;
}

/** 物件の選択肢と行を管理会社で絞る（既定は全て） */
export function ManagementCompanySelect({ companies, value, onChange }: ManagementCompanySelectProps) {
  return (
    // 1536〜1699 幅は 12rem まで（106.25rem = 1700px。px で書くと Tailwind が xl・2xl より前に並べて効かない。見出し・メール・版番号が出てヘッダーがいちばん狭くなる幅。本番の長い社名で 16rem だとメニューが 49px 隠れた）
    <select
      aria-label="管理会社"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="max-w-[8rem] xl:max-w-[11rem] 2xl:max-w-[12rem] min-[106.25rem]:max-w-[16rem] rounded border border-sky-400 bg-white px-2 py-1 text-sm text-gray-900"
    >
      <option value="">管理会社: 全て</option>
      {companies.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
      <option value={MANAGEMENT_COMPANY_NONE}>管理会社: 未設定</option>
    </select>
  );
}

/**
 * ヘッダーの『管理会社』フィルター（バッジ＋セレクト。修正依頼1024 B2）。管理者と保守会社のアカウントに出す。
 * 保守会社セレクト（管理者だけ）とは別の枠にする（注記の図のとおり）
 */
export function ManagementCompanyFilter(props: ManagementCompanySelectProps) {
  return (
    <div className="inline-flex items-center gap-2 rounded-md border-2 border-sky-300 bg-sky-50 px-2 py-1">
      {/* 見出しは 1536 幅未満で隠す（選択欄の先頭が「管理会社: 全て」で、読み上げ名も aria-label にある。ヘッダーに入りきらないため） */}
      <span className="whitespace-nowrap rounded bg-sky-500 px-1.5 py-0.5 text-xs font-bold text-white max-2xl:hidden">管理会社</span>
      <ManagementCompanySelect {...props} />
    </div>
  );
}
