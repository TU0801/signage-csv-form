import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { makeEntry } from './fixtures';

const refetch = vi.hoisted(() => vi.fn(async () => {}));
const api = vi.hoisted(() => ({
  deleteEntry: vi.fn(),
  entryErrorReason: vi.fn(() => '理由'),
  updateEntriesStatusBulk: vi.fn(),
}));
vi.mock('@/lib/api/admin-entries', () => api);
const auth = vi.hoisted(() => ({ state: { profile: null as { role: string } | null } }));
vi.mock('@/stores/authStore', () => ({
  useAuthStore: (sel: (s: typeof auth.state) => unknown) => sel(auth.state),
}));
vi.mock('../hooks/useEntriesTable', () => ({
  useEntriesTable: () => ({ entries: [makeEntry({ id: 'a' })], loading: false, error: null, refetch }),
}));
vi.mock('../hooks/useEntryLookups', () => ({
  useEntryLookups: () => ({
    properties: [],
    vendors: [],
    propertyNames: new Map(),
    emailOf: () => '-',
    displayTimeDefault: undefined,
    displayDefault: undefined,
  }),
}));
vi.mock('@/components/ui/Toast', () => ({ useToast: () => ({ addToast: vi.fn() }) }));
// jsdom には <dialog> の showModal/close が無いので、確認ダイアログは描画しない
vi.mock('@/components/ui/ConfirmDialog', () => ({ ConfirmDialog: () => null }));
// 一括削除の呼び出しだけを見たいので、操作バーは onBulkDelete を直接呼ぶボタンに置き換える
vi.mock('../components/EntryActions', () => ({
  EntryActions: ({ onBulkDelete }: { onBulkDelete: (ids: string[]) => Promise<void> }) => (
    <button type="button" onClick={() => void onBulkDelete(['a', 'b'])}>
      一括削除
    </button>
  ),
}));
vi.mock('@/features/approval/components/EntryDetailModal', () => ({ EntryDetailModal: () => null }));
vi.mock('@/features/inspection-portal/components/SendBackDialog', () => ({ SendBackDialog: () => null }));
vi.mock('@/lib/api/portal', () => ({ reviewEntry: vi.fn() }));
vi.mock('../components/EntryEditModal', () => ({ EntryEditModal: () => null }));
vi.mock('@/lib/api/hasekou-push', () => ({
  previewHasekouPush: vi.fn(),
  startHasekouPush: vi.fn(),
  fetchHasekouPushStatus: vi.fn(),
}));

import { EntriesTable } from '../components/EntriesTable';

describe('EntriesTable bulk delete (v1 admin-entries.js bulkDeleteEntries)', () => {
  it('reloads the list even when a delete fails', async () => {
    api.deleteEntry.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('denied'));
    render(<EntriesTable />);
    fireEvent.click(screen.getByRole('button', { name: '一括削除' }));
    await waitFor(() => expect(refetch).toHaveBeenCalledTimes(1));
    expect(api.deleteEntry).toHaveBeenCalledTimes(2);
  });
});

describe('EntriesTable（管理会社: 修正依頼1024 C2）', () => {
  it('管理会社には行の「編集」「削除」を出さない（閲覧と出力だけ）', () => {
    auth.state.profile = { role: 'management' };
    render(<EntriesTable />);
    expect(screen.getByRole('button', { name: '詳細' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '編集' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '削除' })).not.toBeInTheDocument();
    auth.state.profile = null;
  });
});

describe('EntriesTable（承認の取り消し: 修正依頼1024 F1）', () => {
  it('管理者と管理会社（自社物件の承認済み。修正依頼1115 (2)）には未取込の行に承認を取り消す「差戻し」を出す', () => {
    auth.state.profile = { role: 'admin' };
    const { unmount } = render(<EntriesTable />);
    expect(screen.getByRole('button', { name: '差戻し' })).toHaveAttribute('title', expect.stringContaining('承認を取り消し'));
    unmount();
    auth.state.profile = { role: 'management' };
    render(<EntriesTable />);
    expect(screen.getByRole('button', { name: '差戻し' })).toBeInTheDocument();
    auth.state.profile = null;
  });
});

describe('EntriesTable（長谷工のサイネージへ送る）', () => {
  it.each([
    ['管理者', 'admin', true],
    ['管理会社', 'management', false],
  ])('%s のときボタンを出すか: %s → %s', (_label, role, shown) => {
    auth.state.profile = { role };
    render(<EntriesTable />);
    expect(screen.queryByRole('button', { name: '長谷工のサイネージへ送る' }) !== null).toBe(shown);
  });
});
