/*
 * 長谷工のサイネージ（hasekou）の CSV の受け口へ送る要求の署名（受け側との取り決め CSV-INBOUND-V1）。
 * 受け側の実装と記録: baran_signage_delivery の CsvInboundSignature.cs・docs/analysis/request-20261210-decisions.md の V-8 節。
 * WebCrypto だけを使う（ブラウザ・Node・Deno（Edge Function）で同じに動く）
 */

export const SIGNATURE_VERSION = 'CSV-INBOUND-V1';
export const TIMESTAMP_HEADER = 'X-Csv-Inbound-Timestamp';
export const NONCE_HEADER = 'X-Csv-Inbound-Nonce';
export const CONTENT_SHA256_HEADER = 'X-Csv-Inbound-Content-Sha256';
export const SIGNATURE_HEADER = 'X-Csv-Inbound-Signature';

/** 空の本文の SHA-256（GET で使う） */
export const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

const encoder = new TextEncoder();

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(body: Uint8Array): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', body as BufferSource));
}

export async function hmacSha256Hex(key: string, message: string): Promise<string> {
  const cryptoKey = await crypto.subtle.importKey('raw', encoder.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toHex(await crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(message)));
}

/** 署名する文（6行を LF でつなぐ。末尾に LF は付けない） */
export function canonicalString(
  method: string,
  pathAndQuery: string,
  timestamp: string,
  nonce: string,
  contentSha256: string,
): string {
  return [SIGNATURE_VERSION, method.toUpperCase(), pathAndQuery, timestamp, nonce, contentSha256].join('\n');
}

export function signRequest(
  key: string,
  method: string,
  pathAndQuery: string,
  timestamp: string,
  nonce: string,
  contentSha256: string,
): Promise<string> {
  return hmacSha256Hex(key, canonicalString(method, pathAndQuery, timestamp, nonce, contentSha256));
}

/** 使い捨て番号（[A-Za-z0-9_-] の 32 文字。受け側は 16〜128 文字を受ける） */
export function newNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return base64UrlEncode(bytes);
}

/** 署名の見出し4つ */
export async function signedHeaders(params: {
  key: string;
  method: 'GET' | 'POST';
  pathAndQuery: string;
  body: Uint8Array | null;
  now: Date;
  nonce?: string;
}): Promise<Record<string, string>> {
  const timestamp = String(Math.floor(params.now.getTime() / 1000));
  const nonce = params.nonce ?? newNonce();
  const contentSha256 = params.body ? await sha256Hex(params.body) : EMPTY_SHA256;
  const signature = await signRequest(params.key, params.method, params.pathAndQuery, timestamp, nonce, contentSha256);
  return {
    [TIMESTAMP_HEADER]: timestamp,
    [NONCE_HEADER]: nonce,
    [CONTENT_SHA256_HEADER]: contentSha256,
    [SIGNATURE_HEADER]: signature,
  };
}

/** バイト列の Base64（大きな配列を String.fromCharCode に展開しない） */
export function base64Encode(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64UrlEncode(bytes: Uint8Array): string {
  return base64Encode(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlDecode(text: string): Uint8Array {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/** 長さに依らない時間で比べる（署名の照合） */
export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
