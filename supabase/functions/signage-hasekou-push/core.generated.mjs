// 自動生成（v2/scripts/build-edge-hasekou-push.mjs）。手で直さない。元は v2/src/lib/hasekouPush/edge.ts
// deno-lint-ignore-file

// v2/src/lib/terminal.ts
function normalizeTerminalId(terminalId) {
  if (!terminalId) return "";
  if (typeof terminalId === "string") {
    if (terminalId.startsWith("{")) {
      try {
        const parsed = JSON.parse(terminalId);
        return String(parsed.terminalId || parsed.terminal_id || parsed.id || terminalId);
      } catch {
        return terminalId;
      }
    }
    return terminalId;
  }
  if (typeof terminalId === "object") {
    const t = terminalId;
    return String(t.terminalId || t.terminal_id || t.id || "");
  }
  return String(terminalId);
}

// v2/src/lib/extraPosters.ts
function parseExtraPosters(value) {
  if (!Array.isArray(value)) return [];
  return value.flatMap((v) => {
    if (!v || typeof v !== "object") return [];
    const o = v;
    if (typeof o.image_url !== "string" || !o.image_url) return [];
    const source = o.source === "library" ? "library" : "upload";
    const position = typeof o.position === "string" && /^[0-4]$/.test(o.position) ? o.position : null;
    const libraryId = typeof o.library_id === "string" && o.library_id ? o.library_id : null;
    return [
      {
        image_url: o.image_url,
        source,
        ...libraryId ? { library_id: libraryId } : {},
        ...position ? { position } : {}
      }
    ];
  });
}
function extraPosterPosition(extra, entryPosition) {
  return extra.position || entryPosition || "2";
}

// v2/src/lib/csv.ts
var CSV_HEADERS = [
  "点検CO",
  "端末ID",
  "物件コード",
  "受注先名",
  "緊急連絡先番号",
  "点検工事案内",
  "掲示板に表示する",
  "点検案内TPLNo",
  "点検開始日",
  "点検完了日",
  "掲示備考",
  "掲示板用案内文",
  "frame_No",
  "表示開始日",
  "表示終了日",
  "表示開始時刻",
  "表示終了時刻",
  "表示時間",
  "統合ポリシー",
  "制御",
  "変更日",
  "変更時刻",
  "最終エクスポート日時",
  "ID",
  "変更日時",
  "点検日時",
  "表示日時",
  "貼紙区分"
];
var APPROVED_STATUSES = ["ready", "exported"];
function filterApprovedEntries(entries) {
  const approved = APPROVED_STATUSES;
  return entries.filter((e) => approved.includes(e.status));
}
function customImageBaseName(entry) {
  const safe = (v) => (v || "unknown").replace(/[/\\:*?"<>|]/g, "_");
  return `${safe(entry.property_code)}_${safe(entry.inspection_type)}_${String(entry.id || "").slice(0, 8)}`;
}
function extraPosterBaseName(entry, index) {
  return `${customImageBaseName(entry)}_${index + 2}`;
}
function escapeCsvField(v) {
  if (v == null) return "";
  const s = String(v);
  return s.includes(",") || s.includes('"') || s.includes("\n") || s.includes("\r") ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function jstAdminCsvClock(now) {
  return {
    dateStr: now.toISOString().split("T")[0].replace(/-/g, "/"),
    timeStr: new Date(now.getTime() + 9 * 60 * 60 * 1e3).toISOString().substring(11, 19)
  };
}
function buildAdminCsvRows(data, displayTimeDefault, extraPosterUrlOk, clock) {
  const { dateStr, timeStr } = clock;
  const rows = [];
  const formatDate = (d) => d ? d.replace(/-/g, "/") : "";
  const defaultTime = displayTimeDefault || 6;
  data.forEach((entry, entryIndex) => {
    const displayTime = entry.display_duration || defaultTime;
    const displayTimeFormatted = `0:00:${String(displayTime).padStart(2, "0")}`;
    const sd = formatDate(entry.inspection_start);
    const ed = formatDate(entry.inspection_end) || sd;
    const dsd = formatDate(entry.display_start_date || entry.inspection_start);
    const ded = formatDate(entry.display_end_date || entry.inspection_end) || ed;
    const displayStartTime = entry.display_start_time || "";
    const displayEndTime = entry.display_end_time || "";
    const remarksText = (entry.remarks || "").replace(/\n/g, "\r\n");
    const noticeText = (entry.announcement || "").replace(/\n/g, "\r\n");
    const isCustom = entry.poster_type === "custom";
    const posterTypeText = entry.poster_type === "template" ? "テンプレート" : "追加";
    const frameNo = entry.poster_position || "2";
    const values = [
      entry.inspection_co || "",
      // 点検CO
      normalizeTerminalId(entry.terminal_id),
      // 端末ID
      entry.property_code || "",
      // 物件コード
      entry.vendor_name || "",
      // 受注先名
      entry.emergency_contact || "",
      // 緊急連絡先番号
      isCustom ? "" : entry.inspection_type || "",
      // 点検工事案内
      "TRUE",
      // 掲示板に表示する
      isCustom ? customImageBaseName(entry) : entry.template_no || "",
      // 点検案内TPLNo
      isCustom ? "" : sd,
      // 点検開始日
      isCustom ? "" : ed,
      // 点検完了日
      isCustom ? "" : remarksText,
      // 掲示備考
      isCustom ? "" : noticeText,
      // 掲示板用案内文
      frameNo,
      // frame_No
      dsd,
      // 表示開始日
      ded,
      // 表示終了日
      displayStartTime,
      // 表示開始時刻
      displayEndTime,
      // 表示終了時刻
      displayTimeFormatted,
      // 表示時間
      "",
      // 統合ポリシー
      "",
      // 制御
      dateStr,
      // 変更日
      "",
      // 変更時刻
      "",
      // 最終エクスポート日時
      "",
      // ID
      `${dateStr} [${timeStr}]`,
      // 変更日時
      `${sd} [00:00:00]`,
      // 点検日時
      `${dsd} [00:00:00]`,
      // 表示日時
      posterTypeText
      // 貼紙区分
    ];
    rows.push({ entryIndex, line: values.map(escapeCsvField).join(",") });
    parseExtraPosters(entry.extra_posters).forEach((extra, i) => {
      if (extraPosterUrlOk && !extraPosterUrlOk(extra.image_url)) return;
      const extraValues = [...values];
      extraValues[5] = "";
      extraValues[7] = extraPosterBaseName(entry, i);
      extraValues[8] = "";
      extraValues[9] = "";
      extraValues[10] = "";
      extraValues[11] = "";
      extraValues[12] = extraPosterPosition(extra, frameNo);
      extraValues[27] = "追加";
      rows.push({ entryIndex, line: extraValues.map(escapeCsvField).join(",") });
    });
  });
  return { header: CSV_HEADERS.join(","), rows };
}

// v2/src/lib/posterFiles.ts
var POSTER_PATH_PREFIX = "/storage/v1/object/public/poster-images/";
var MAX_POSTER_URL_LENGTH = 2048;
function posterUrlForProject(url, supabaseUrl) {
  if (!url) return null;
  try {
    const u = new URL(url);
    const base = new URL(supabaseUrl);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    if (u.origin !== base.origin || u.username !== "" || u.password !== "") return null;
    if (!u.pathname.startsWith(POSTER_PATH_PREFIX) || u.pathname.length <= POSTER_PATH_PREFIX.length) return null;
    const href = u.href;
    if (href.length > MAX_POSTER_URL_LENGTH || href.includes("#") || href.includes("..") || href.includes("\\")) return null;
    if (/%2e|%2f|%5c/i.test(href) || /\s/.test(href) || [...href].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) {
      return null;
    }
    return href;
  } catch {
    return null;
  }
}
function customImageFilesWith(entry, safeUrl) {
  const files = [];
  const main = entry.poster_type === "custom" ? safeUrl(entry.poster_image) : null;
  if (main) files.push({ url: main, baseName: customImageBaseName(entry) });
  parseExtraPosters(entry.extra_posters).forEach((extra, i) => {
    const url = safeUrl(extra.image_url);
    if (url) files.push({ url, baseName: extraPosterBaseName(entry, i) });
  });
  return files;
}

// v2/src/lib/hasekouPush/signature.ts
var SIGNATURE_VERSION = "CSV-INBOUND-V1";
var TIMESTAMP_HEADER = "X-Csv-Inbound-Timestamp";
var NONCE_HEADER = "X-Csv-Inbound-Nonce";
var CONTENT_SHA256_HEADER = "X-Csv-Inbound-Content-Sha256";
var SIGNATURE_HEADER = "X-Csv-Inbound-Signature";
var EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
var encoder = new TextEncoder();
function toHex(buf) {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}
async function sha256Hex(body) {
  return toHex(await crypto.subtle.digest("SHA-256", body));
}
async function hmacSha256Hex(key, message) {
  const cryptoKey = await crypto.subtle.importKey("raw", encoder.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return toHex(await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(message)));
}
function canonicalString(method, pathAndQuery, timestamp, nonce, contentSha256) {
  return [SIGNATURE_VERSION, method.toUpperCase(), pathAndQuery, timestamp, nonce, contentSha256].join("\n");
}
function signRequest(key, method, pathAndQuery, timestamp, nonce, contentSha256) {
  return hmacSha256Hex(key, canonicalString(method, pathAndQuery, timestamp, nonce, contentSha256));
}
function newNonce() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return base64UrlEncode(bytes);
}
async function signedHeaders(params) {
  const timestamp = String(Math.floor(params.now.getTime() / 1e3));
  const nonce = params.nonce ?? newNonce();
  const contentSha256 = params.body ? await sha256Hex(params.body) : EMPTY_SHA256;
  const signature = await signRequest(params.key, params.method, params.pathAndQuery, timestamp, nonce, contentSha256);
  return {
    [TIMESTAMP_HEADER]: timestamp,
    [NONCE_HEADER]: nonce,
    [CONTENT_SHA256_HEADER]: contentSha256,
    [SIGNATURE_HEADER]: signature
  };
}
function base64Encode(bytes) {
  let binary = "";
  const chunk = 32768;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}
function base64UrlEncode(bytes) {
  return base64Encode(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function base64UrlDecode(text) {
  const b64 = text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - text.length % 4) % 4);
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}
function constantTimeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// v2/src/lib/hasekouPush/payload.ts
var PUSH_ENTRY_COLUMNS = [
  "id",
  "status",
  "inspection_co",
  "terminal_id",
  "property_code",
  "vendor_name",
  "emergency_contact",
  "inspection_type",
  "template_no",
  "inspection_start",
  "inspection_end",
  "display_start_date",
  "display_end_date",
  "display_start_time",
  "display_end_time",
  "display_duration",
  "remarks",
  "announcement",
  "poster_type",
  "poster_position",
  "poster_image",
  "extra_posters",
  "created_at",
  "updated_at"
].join(",");
var MAX_BODY_BYTES = 10 * 1024 * 1024;
var MAX_IMAGES = 1e3;
var pad = (n) => String(n).padStart(2, "0");
function pushFileName(now) {
  const j = new Date(now.getTime() + 9 * 60 * 60 * 1e3);
  return `設備点検_${j.getUTCFullYear()}${pad(j.getUTCMonth() + 1)}${pad(j.getUTCDate())}_${pad(j.getUTCHours())}${pad(
    j.getUTCMinutes()
  )}${pad(j.getUTCSeconds())}.csv`;
}
function buildPushPayload(params) {
  const approved = filterApprovedEntries(params.entries);
  const safeUrl = (url) => posterUrlForProject(url, params.supabaseUrl);
  const { header, rows } = buildAdminCsvRows(
    approved,
    params.displayTimeDefault,
    (url) => safeUrl(url) !== null,
    jstAdminCsvClock(params.now)
  );
  const entryRows = approved.map((e) => ({
    id: e.id,
    status: e.status,
    updatedAt: e.updated_at,
    firstRow: -1,
    rowCount: 0
  }));
  rows.forEach((row, index) => {
    const er = entryRows[row.entryIndex];
    if (er.firstRow < 0) er.firstRow = index;
    er.rowCount++;
  });
  const csvText = approved.length === 0 ? "" : [header, ...rows.map((r) => r.line)].join("\n");
  const csvUtf8 = new TextEncoder().encode(csvText);
  const csvBytes = new Uint8Array(3 + csvUtf8.length);
  csvBytes.set([239, 187, 191], 0);
  csvBytes.set(csvUtf8, 3);
  const images = approved.flatMap((e) => customImageFilesWith(e, safeUrl));
  const fileName = pushFileName(params.now);
  const json2 = {
    fileName,
    csvBase64: base64Encode(csvBytes),
    images: images.map((f) => ({ templateNo: f.baseName, url: f.url })),
    // 受け側は読んだ行の数と比べ、違えば受けない（行の番号で取込済みにするため）
    rowCount: rows.length
  };
  const requestedBy = (params.requestedBy ?? "").slice(0, 200);
  if (requestedBy) json2.requestedBy = requestedBy;
  return {
    body: new TextEncoder().encode(JSON.stringify(json2)),
    fileName,
    entryCount: approved.length,
    rowCount: rows.length,
    readyCount: approved.filter((e) => e.status === "ready").length,
    images,
    entryRows,
    csvBytes
  };
}
function entriesFullyApplied(entryRows, doneRowIndexes) {
  const applied = new Set(doneRowIndexes);
  const toMark = [];
  let partial = 0;
  for (const er of entryRows) {
    if (er.status !== "ready" || er.rowCount === 0) continue;
    let all = true;
    for (let r = er.firstRow; r < er.firstRow + er.rowCount; r++) {
      if (!applied.has(r)) {
        all = false;
        break;
      }
    }
    if (all) toMark.push(er);
    else partial++;
  }
  return { toMark, partial };
}
async function loadAllPages(fetchPage, pageSize = 1e3) {
  const all = [];
  let after = null;
  for (; ; ) {
    const page = await fetchPage(after, pageSize);
    if (page.length === 0) break;
    for (const row of page) {
      if (after !== null && !(row.id > after)) throw new Error("承認済みの申請を id の順に読めませんでした");
      after = row.id;
      all.push(row);
    }
  }
  return all.sort(compareCreatedDescIdAsc);
}
function compareCreatedDescIdAsc(a, b) {
  const ca = a.created_at ?? null;
  const cb = b.created_at ?? null;
  if (ca !== cb) {
    if (ca === null) return -1;
    if (cb === null) return 1;
    const ta = Date.parse(ca);
    const tb = Date.parse(cb);
    if (ta !== tb) return tb - ta;
    if (ca !== cb) return ca < cb ? 1 : -1;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

// v2/src/lib/hasekouPush/handler.ts
var IMPORTS_PATH = "/api/csv-inbound/imports";
var TICKET_MAX_AGE_MS = 24 * 60 * 60 * 1e3;
var TICKET_PREFIX = "HASEKOU-PUSH-TICKET-V1";
var corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" }
  });
}
var fail = (reason, message) => ({ ok: false, reason, message });
function receiverUrl(base, suffix) {
  try {
    const u = new URL(base);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    u.pathname = u.pathname.replace(/\/+$/, "") + suffix;
    u.search = "";
    u.hash = "";
    return u;
  } catch {
    return null;
  }
}
async function makeTicket(key, body) {
  const payload = base64UrlEncode(new TextEncoder().encode(JSON.stringify(body)));
  const mac = await hmacSha256Hex(key, `${TICKET_PREFIX}
${payload}`);
  return `${payload}.${mac}`;
}
async function readTicket(key, ticket) {
  const [payload, mac, extra] = ticket.split(".");
  if (!payload || !mac || extra !== void 0) return null;
  const expected = await hmacSha256Hex(key, `${TICKET_PREFIX}
${payload}`);
  if (!constantTimeEqual(mac, expected)) return null;
  try {
    const body = JSON.parse(new TextDecoder().decode(base64UrlDecode(payload)));
    return body.v === 1 && Number.isInteger(body.importId) && Array.isArray(body.rows) ? body : null;
  } catch {
    return null;
  }
}
async function readJson(res) {
  try {
    const v = await res.json();
    return v && typeof v === "object" ? v : null;
  } catch {
    return null;
  }
}
async function receiverFailure(res) {
  const body = await readJson(res);
  const theirs = typeof body?.message === "string" && body.message ? body.message : "";
  const code = typeof body?.error === "string" ? body.error : "";
  switch (res.status) {
    case 401:
      return fail("unauthorized", "長谷工のサイネージが署名を受け付けませんでした。送信側と受け側の鍵が同じか確かめてください。");
    case 404:
      return fail("not_open", "長谷工のサイネージの受け口が開いていません（受け側に鍵が置かれていないか、受け側の版が古い）。");
    case 409:
      return fail("busy", theirs || "長谷工のサイネージで取込が進んでいます。終わってからもう一度押してください。");
    case 413:
      return fail("too_large", "送る内容が大きすぎます（10MB まで）。");
    case 422:
      return fail(code || "rejected", theirs || "長谷工のサイネージが CSV を受け付けませんでした。");
    default:
      return fail("receiver_error", `長谷工のサイネージが応答しませんでした（HTTP ${res.status}）。${theirs}`);
  }
}
function createPushHandler(deps) {
  return async (req) => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
    if (req.method !== "POST") return json({ error: "POST のみ対応しています" }, 405);
    const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const caller = jwt ? await deps.getCaller(jwt) : null;
    if (!caller) return json({ error: "ログインが必要です" }, 401);
    if (caller.role !== "admin" || caller.status !== "active") {
      return json({ error: "長谷工のサイネージへ送れるのは管理者だけです" }, 403);
    }
    let body;
    try {
      body = await req.json();
    } catch {
      return json({ error: "リクエストが不正です" }, 400);
    }
    const db = deps.db(jwt);
    const key = deps.inboundKey ?? "";
    const importsUrl = deps.inboundUrl ? receiverUrl(deps.inboundUrl, IMPORTS_PATH) : null;
    const configured = key.length > 0 && importsUrl !== null;
    const build = async () => {
      const [entries, displayTimeDefault] = await Promise.all([
        loadAllPages((afterId, limit) => db.fetchApprovedPage(afterId, limit)),
        db.fetchDisplayTimeDefault()
      ]);
      return buildPushPayload({
        entries,
        displayTimeDefault,
        supabaseUrl: deps.supabaseUrl,
        now: deps.now(),
        // 受け側のログに残るので、メールアドレスではなく利用者 ID を送る
        requestedBy: caller.id
      });
    };
    if (body.action === "preview") {
      let payload;
      try {
        payload = await build();
      } catch (e) {
        return json({ error: `承認済みの申請を読めませんでした: ${errorMessage(e)}` }, 500);
      }
      const result2 = {
        ok: true,
        entryCount: payload.entryCount,
        rowCount: payload.rowCount,
        readyCount: payload.readyCount,
        imageCount: payload.images.length,
        configured,
        destination: importsUrl ? importsUrl.host : null
      };
      return json(result2);
    }
    if (body.action !== "start" && body.action !== "status") return json({ error: "不明な操作です" }, 400);
    if (!configured || !importsUrl) {
      return json({ error: "送り先が設定されていません（SIGNAGE_HASEKOU_INBOUND_KEY・SIGNAGE_HASEKOU_INBOUND_URL）" }, 503);
    }
    if (body.action === "start") {
      let payload;
      try {
        payload = await build();
      } catch (e) {
        return json({ error: `承認済みの申請を読めませんでした: ${errorMessage(e)}` }, 500);
      }
      if (payload.entryCount === 0) return json(fail("no_entries", "承認済みの申請がありません。"));
      if (payload.images.length > MAX_IMAGES) {
        return json(fail("too_many_images", `追加の貼紙の画像が ${payload.images.length} 枚あり、一度に送れる ${MAX_IMAGES} 枚を超えています。`));
      }
      if (payload.body.length > MAX_BODY_BYTES) {
        return json(fail("too_large", "送る内容が大きすぎます（10MB まで）。"));
      }
      const headers2 = await signedHeaders({
        key,
        method: "POST",
        pathAndQuery: importsUrl.pathname,
        body: payload.body,
        now: deps.now()
      });
      let res2;
      try {
        res2 = await deps.fetch(importsUrl.href, {
          method: "POST",
          headers: { ...headers2, "Content-Type": "application/json" },
          body: payload.body,
          redirect: "manual",
          signal: AbortSignal.timeout(3e4)
        });
      } catch (e) {
        return json(fail("unreachable", `長谷工のサイネージに届きませんでした（${errorMessage(e)}）。`));
      }
      if (res2.status !== 202) return json(await receiverFailure(res2));
      const accepted = await readJson(res2);
      const importId = accepted?.importId;
      if (typeof importId !== "number" || !Number.isInteger(importId)) {
        return json(fail("receiver_error", "長谷工のサイネージの応答に取込の番号がありませんでした。"));
      }
      const ticket2 = await makeTicket(key, {
        v: 1,
        importId,
        host: importsUrl.host,
        iat: deps.now().getTime(),
        rows: payload.entryRows.filter((er) => er.status === "ready" && er.rowCount > 0).map((er) => [er.id, er.firstRow, er.rowCount, er.updatedAt])
      });
      const result2 = {
        ok: true,
        importId,
        ticket: ticket2,
        entryCount: payload.entryCount,
        rowCount: payload.rowCount,
        imageCount: payload.images.length
      };
      return json(result2);
    }
    const ticket = typeof body.ticket === "string" ? await readTicket(key, body.ticket) : null;
    if (!ticket || ticket.importId !== body.importId || ticket.host !== importsUrl.host) {
      return json({ error: "取込の番号を確かめられませんでした。もう一度押してください" }, 400);
    }
    const statusUrl = receiverUrl(deps.inboundUrl, `${IMPORTS_PATH}/${ticket.importId}`);
    const headers = await signedHeaders({ key, method: "GET", pathAndQuery: statusUrl.pathname, body: null, now: deps.now() });
    let res;
    try {
      res = await deps.fetch(statusUrl.href, { method: "GET", headers, redirect: "manual", signal: AbortSignal.timeout(2e4) });
    } catch (e) {
      return json(fail("unreachable", `長谷工のサイネージに届きませんでした（${errorMessage(e)}）。`));
    }
    if (res.status !== 200) return json(await receiverFailure(res));
    const status = await readJson(res);
    if (!status || typeof status.finished !== "boolean") {
      return json(fail("receiver_error", "長谷工のサイネージの状態を読めませんでした。"));
    }
    let marking = null;
    if (status.finished && status.committed === true) {
      if (deps.now().getTime() - ticket.iat > TICKET_MAX_AGE_MS) {
        marking = { marked: 0, already: 0, changed: 0, partial: 0 };
      } else {
        const entryRows = ticket.rows.map(([id, firstRow, rowCount, updatedAt]) => ({
          id,
          status: "ready",
          updatedAt,
          firstRow,
          rowCount
        }));
        const applied = Array.isArray(status.appliedRowIndexes) ? status.appliedRowIndexes : [];
        const ended = Array.isArray(status.endedRowIndexes) ? status.endedRowIndexes : [];
        const { toMark, partial } = entriesFullyApplied(entryRows, [...applied, ...ended]);
        const counts = { marked: 0, already: 0, changed: 0 };
        try {
          for (let i = 0; i < toMark.length; i += 10) {
            const results = await Promise.all(toMark.slice(i, i + 10).map((er) => db.markExported(er.id, er.updatedAt)));
            for (const outcome of results) counts[outcome]++;
          }
        } catch (e) {
          return json({ error: `取込済みにできませんでした: ${errorMessage(e)}`, status }, 500);
        }
        marking = { ...counts, partial };
      }
    }
    const result = { ok: true, status, marking };
    return json(result);
  };
}
function errorMessage(e) {
  return e instanceof Error ? e.message : String(e);
}
export {
  IMPORTS_PATH,
  PUSH_ENTRY_COLUMNS,
  corsHeaders,
  createPushHandler
};
