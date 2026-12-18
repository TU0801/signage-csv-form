import { csvEntries } from '@/lib/__fixtures__/csvEntries';
import type { PushEntry } from '../payload';

/** テスト用の Supabase の URL（合成。本番の URL は使わない） */
export const SB = 'https://example.supabase.co';
export const POSTER = `${SB}/storage/v1/object/public/poster-images`;

/**
 * 送る申請（合成データ。端末IDは demo 系の番号）。管理画面の CSV のゴールデンの行に、
 * 2枚目以降の貼紙（出せる URL と出せない URL）と、改行を含む備考の行を足したもの
 */
export const pushEntries: PushEntry[] = [
  ...csvEntries.map((e, i) => ({
    ...e,
    id: e.id ?? `00000000-0000-4000-8000-00000000000${i}`,
    status: e.status ?? 'ready',
    terminal_id: `demo1A0${i}`,
    updated_at: `2026-12-1${i % 10}T00:00:00+00:00`,
  })),
  {
    id: '99999999-eeee-4fff-8aaa-000000000009',
    status: 'ready',
    inspection_co: 909,
    terminal_id: 'demo2A01',
    property_code: '9090',
    vendor_name: '試験設備',
    emergency_contact: '000-0000-0000',
    inspection_type: '排水管清掃',
    template_no: '5',
    inspection_start: '2026-12-20',
    inspection_end: '2026-12-21',
    display_start_date: null,
    display_end_date: null,
    display_start_time: null,
    display_end_time: null,
    display_duration: null,
    remarks: '1行目\n2行目, "引用"',
    announcement: null,
    poster_type: 'custom',
    poster_position: '0',
    poster_image: `${POSTER}/u1/main.png`,
    extra_posters: [
      { image_url: `${POSTER}/u1/extra1.png`, source: 'upload', position: '1' },
      { image_url: 'https://evil.example.com/x.png', source: 'upload' },
      { image_url: `${POSTER}/lib/extra3.jpg`, source: 'library', library_id: 'l1' },
    ],
    updated_at: '2026-12-18T01:02:03.456789+00:00',
  },
];
