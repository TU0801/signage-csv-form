// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  EMPTY_SHA256,
  base64Encode,
  base64UrlDecode,
  base64UrlEncode,
  canonicalString,
  newNonce,
  sha256Hex,
  signRequest,
  signedHeaders,
} from '../signature';

describe('受け側との署名（CSV-INBOUND-V1）', () => {
  it('受け側（CsvInboundTests）と同じ試験値で同じ署名になる', async () => {
    // 受け側の記録 V-8 節と CsvInboundTests に固定してある値（openssl dgst -sha256 -hmac で出したもの）
    expect(
      await signRequest('example-key-not-real-0123456789abcdef', 'POST', '/api/csv-inbound/imports', '1766040000', 'nonce-0123456789abcdef', EMPTY_SHA256),
    ).toBe('12073873cff1232ca8f9774c1beffc4df5f39d2323eddf7884114ceab0fb1714');
  });

  it('署名する文は6行を LF でつなぎ、末尾に LF を付けない。メソッドは大文字', () => {
    expect(canonicalString('get', '/api/csv-inbound/imports/12', '1', 'n', 'h')).toBe(
      'CSV-INBOUND-V1\nGET\n/api/csv-inbound/imports/12\n1\nn\nh',
    );
  });

  it('空の本文の SHA-256 と、見出し4つ（GET は空の本文の値・時刻は UNIX 秒）', async () => {
    expect(await sha256Hex(new Uint8Array())).toBe(EMPTY_SHA256);
    const h = await signedHeaders({
      key: 'example-key-not-real-0123456789abcdef',
      method: 'POST',
      pathAndQuery: '/api/csv-inbound/imports',
      body: null,
      now: new Date(1766040000 * 1000),
      nonce: 'nonce-0123456789abcdef',
    });
    expect(h).toEqual({
      'X-Csv-Inbound-Timestamp': '1766040000',
      'X-Csv-Inbound-Nonce': 'nonce-0123456789abcdef',
      'X-Csv-Inbound-Content-Sha256': EMPTY_SHA256,
      'X-Csv-Inbound-Signature': '12073873cff1232ca8f9774c1beffc4df5f39d2323eddf7884114ceab0fb1714',
    });
  });

  it('使い捨て番号は受け側の形（[A-Za-z0-9_-] の16〜128文字）で毎回変わる', () => {
    const a = newNonce();
    expect(a).toMatch(/^[A-Za-z0-9_-]{16,128}$/);
    expect(newNonce()).not.toBe(a);
  });

  it('Base64 は大きなバイト列でも Buffer と同じ', () => {
    const bytes = new Uint8Array(200_000).map((_, i) => (i * 31) % 256);
    expect(base64Encode(bytes)).toBe(Buffer.from(bytes).toString('base64'));
    expect(Array.from(base64UrlDecode(base64UrlEncode(bytes.subarray(0, 1000))))).toEqual(Array.from(bytes.subarray(0, 1000)));
  });
});
