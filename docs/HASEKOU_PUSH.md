# 長谷工のサイネージへ送る（V-8 の送信側）

管理画面の「承認済み」で、管理者が「長谷工のサイネージへ送る」を押すと、承認済み（未取込・取込済みの両方）の全件の CSV と追加の貼紙の画像の一覧を、長谷工のサイネージ（hasekou、https://haseko.baran.jp）の CSV 取込へ送る。押したときだけ送る（定時の送信はしない）。

受け側（baran_signage_delivery の `CsvInboundController`、記録は同じリポジトリの `docs/analysis/request-20261210-decisions.md` の V-8 節）との取り決めに合わせている。

## 流れ

1. 押すと Edge Function `signage-hasekou-push` が承認済みを全件読み（PostgREST の 1000 行の上限を超えても id の続きから読む。offset で読まないので、読んでいる途中に承認・差し戻しがあっても同じ申請を2回読んだり、承認済みのままの申請を読み飛ばしたりしない。読み終えたら作成日時の新しい順・id の順に並べる）、件数を返す。画面は確認の窓に「承認済み N件（CSV M行・追加の貼紙の画像 K枚）」と送り先を出す。
2. 「送る」で Edge Function が CSV を作り直して、署名（HMAC-SHA256、`CSV-INBOUND-V1`）を付けて受け側へ POST する。本文には CSV の行の数（`rowCount`）と、押した管理者の利用者 ID（`requestedBy`。受け側のログに残る。メールアドレスは送らない）を入れる。受け側は読んだ行の数が `rowCount` と違えば 422（`csv_row_count`）で断り、合えばすぐ `importId` を返す。
3. 画面は 3 秒ごとに状態を聞く（Edge Function が署名した GET を受け側へ送る）。押してから終わるまでボタンは押せない。
4. 受け側が反映を確定したら（`finished` かつ `committed`）、Edge Function が「済んだ行」に1つの申請の行が全部入っている未取込の申請だけを取込済み（exported）にする。済んだ行は、反映が確定した行（`appliedRowIndexes`）と、表示終了日が過ぎていたので取り込まなかった行（`endedRowIndexes`）を合わせたもの。受け側の古い版で `endedRowIndexes` が無いときは空とみなす（今までどおり `appliedRowIndexes` だけで決める）。更新は押した管理者の JWT で行うので、監査ログに管理者が残る。送った後に直された申請（版 `updated_at` が違う）は変えない。止めた・失敗した・記録が無いときは何も変えない。
5. 画面に結果（状態、件数: 追加・作り直し・予定だけ変更・変更なし・削除・期間が終わった（取り込まない）・取り込まない（端末なし・読めない行）、止めた理由、取りに行けなかった画像、配信に失敗した端末、取込済みにした件数）を出す。

止まったときに次にすること（画面の結果欄にも理由ごとに出す）:

- CSV に出てこない端末の予定を消す・消す予定がしきい値を超える・「追加」の貼紙の画像を取りに行けない: 長谷工のサイネージの CSV 取込で、取込元「設備点検」を選んで手で取り込む。画面の取込元の既定は「えん」で、「えん」のまま取り込むと、次に送ったときに「設備点検」の行として同じ貼紙がもう1つ出る。
- 取り込める行が0行: 申請の端末ID とテンプレートを確かめる（手で取り込んでも同じ）。
- 長谷工のサイネージで別の取込が進んでいた（busy）: 終わってから押し直す（手で取り込まない）。

## 期間が終わった行（2026-12-19〜）

受け側は、この送信で受けた行を表示終了日の当日まで出し、受けた時点で表示終了日が日本時間の今日より前の行は取り込まない（予定を作らない・作り直さない）。表示終了日が今日の行は取り込み、今日いっぱい出る。2026-12-19 の最初の送信（取込番号 9）で、10/24〜11/19 に終わった4行が取り込まれて3台に配信され、Player が起動し直したため（依頼者の決定「期間が終わった行は取り込まないように直して」）。

- 表示終了日の当日まで出す（依頼者の決定 2026-12-22「サイネージ側で当日まで出す」。受け側のこの版を長谷工に入れてから）: 表示終了日は日付だけで届く。受け側はこの送信の行だけ、予定の終了を表示終了日の翌日 0:00 にするので、端末では表示終了日の 23:59:59 まで出る（表示開始日＝表示終了日の行はその日1日出る）。それより前（2026-12-19〜この版を入れるまで）は予定の終了を表示終了日の 0:00 にしていて、端末では表示終了日の前日 23:59:59 で終わり、表示終了日が今日の行も期間が終わった行にしていた。送信側の CSV（表示終了日）と取り決め（`endedRowIndexes`・`counts.ended`）は変えていない。長谷工のサイネージの画面で手で取り込む CSV は今までどおり（表示終了日の前日まで）。

- 取り決めの変更（受け側 `GET /api/csv-inbound/imports/{id}` の応答）: `endedRowIndexes`（取り込まなかった行の番号。`appliedRowIndexes` と同じ数え方）と `counts.ended`（その件数）を足した。全部の行の期間が終わっているときは `appliedRowIndexes` が空で、`endedRowIndexes` に全部の行が入る。
- 例外: 受け側にまだ期間中の予定があり、今回の CSV で表示終了日が今日より前に直された行は、今までどおり取り込む（作り直し・予定だけ変更。`appliedRowIndexes` に入り、その端末には配信する。飛ばすと古い期間のまま出続けるため）。
- 期間が終わった行を除いて変更が無ければ、受け側は端末へ配信せずに反映済み（`applied`・`committed=true`）で終える。ただし前の配信に失敗した端末があれば、その端末には今までどおり配信し直す。送信側はこのときも、行が全部済んだ申請を取込済みにする。
- 受け側にすでに「設備点検」で取り込まれていて期間が終わった行は、CSV に無くても消さない（消す予定のしきい値・CSV に出てこない端末の関門にも数えない）。
- 長谷工のサイネージの画面の CSV 取込（手で取り込む）は変えていない。手で取り込むと、期間が終わった行も今までどおり取り込まれる。
- 詳しい作りと計画から変えた点は受け側の記録 V-8 節。

受け側が止めるのは、端末が長谷工にある「追加」の行の画像を取りに行けないときだけ。「テンプレート」の行のテンプレートが長谷工に無いとき・端末が長谷工に無い行は、止めずにその行を取り込まない（結果の「取り込まない（読めない行・端末なし）」に数え、その申請は未取込のまま残る）。

## CSV

- 管理画面の「CSV」ボタンと同じ処理（`v2/src/lib/csv.ts` の `buildAdminCsvRows`。`generateAdminCsv` はこれを呼ぶだけ）で作り、BOM 付き UTF-8 にする。2枚目以降の貼紙で、このプロジェクトの poster-images 以外の URL の行は出さない（画面と同じ判定 `posterUrlForProject`）。
- 画面の「CSV」と違い、画面の絞り込み（点検開始日など）には依らず、承認済みの全件を送る（受け側は CSV に出てこない行を消すため）。
- 変更日・変更日時は、日本の画面で出したときと同じ（変更日は UTC の日付、変更日時の時刻は JST）。Edge Function の時計は UTC なので JST に直して入れる。受け側の取込はこの2列を変更の判定に使わない（`CsvImportPlanner` は端末ID・点検CO・frame_No・表示開始日・表示終了日・表示時間・テンプレートと描く文字で判定する）。
- 行の番号は見出しを除いて 0 から数えた CSV のレコードの番号（掲示備考・案内文はクォートの中に改行を含むので、改行の数ではない）。
- 値に CR（`\r`）を含むときもクォートする（v1 の `escapeCSVField` は `,`・`"`・LF だけだった）。単独の CR をクォートしないと、受け側の CsvHelper がそこで行を分け、行の番号がずれて別の申請を取込済みにしうるため。CR を含まない値の出力は v1 と同じ（画面の「CSV」も同じ関数）。
- 追加の貼紙の URL は `posterUrlForProject`（画面の `safePosterUrl` と同じ）で、受け側が取りに行ける形だけ通す: このプロジェクトの origin・`/storage/v1/object/public/poster-images/` の後ろに名前がある・利用者の情報（`user@`）・`#`・`..`・`\`・`%2e`・`%2f`・`%5c`・空白と制御文字を含まない・2048 文字まで。通らない URL の2枚目以降の貼紙は CSV にも画像の一覧にも出さない。1枚目の追加の貼紙は CSV の行に名前だけが残るので、受け側は画像が無いとして止める（依頼者の決定どおり）。

## 中身の置き場所

| もの | 場所 |
|---|---|
| Edge Function（Deno の依存を渡すだけ） | `supabase/functions/signage-hasekou-push/index.ts` |
| Edge Function の中身（自動生成。手で直さない） | `supabase/functions/signage-hasekou-push/core.generated.mjs` |
| 中身の元（署名・本文・取込済みにする判定・操作） | `v2/src/lib/hasekouPush/` |
| 画面 | `v2/src/features/entries-list/components/HasekouPush.tsx`（見出しの行のボタンと結果） |

`core.generated.mjs` は `v2/src/lib/hasekouPush/edge.ts` を入口に esbuild で1つにまとめたもの（Deno は v2 の拡張子なしの import や `@/` の別名を読めないため）。`v2/src/lib/hasekouPush`・`csv.ts`・`posterFiles.ts`・`extraPosters.ts`・`terminal.ts` を変えたら `cd v2 && npm run build:edge` で作り直してコミットする。作り直し忘れは `edgeBundle.test.ts` が落ちる。

## 秘密の値（supabase secrets）

値はリポジトリ・画面・ログに出さない。

| 名前 | 中身 |
|---|---|
| `SIGNAGE_HASEKOU_INBOUND_KEY` | 受け側の SSM `/dsignage/hasekou/csv-inbound/key`（SecureString、32文字以上）と同じ文字列 |
| `SIGNAGE_HASEKOU_INBOUND_URL` | `https://haseko.baran.jp`（u の無い haseko。後ろの `/api/csv-inbound/imports` は付けない） |

どちらかが無いと、ボタンを押したときに「送り先が設定されていません」と出て送らない（Edge Function は 503）。

`SUPABASE_URL`・`SUPABASE_ANON_KEY`・`SUPABASE_SERVICE_ROLE_KEY` は Supabase が Edge Function に自動で入れる。受け側は画像を `https://pdouwmjyswswfmzpfjzf.supabase.co/storage/v1/object/public/poster-images/…` からだけ取りに行く。本番の申請の画像の URL はこの origin だった（2026-12-18 に signage_entries の poster_image・extra_posters を読んで確認。poster_image 1件、extra_posters 0件）。

## デプロイの手順（依頼者が行う）

順番が大事。受け側の口と鍵 → 送信側の秘密の値 → Edge Function → 画面。

1. 受け側: 鍵を作って SSM に置き、受け側の版（ブランチ req1210-v8）を入れる（または `deploy-v2.sh --refresh-config`）。手順は受け側の記録 V-8 節。
2. 送信側の秘密の値。鍵は SSM から直接渡す（画面に出さない）:
   ```bash
   supabase secrets set --project-ref pdouwmjyswswfmzpfjzf SIGNAGE_HASEKOU_INBOUND_KEY="$(AWS_PROFILE=baran3-ops aws ssm get-parameter --name /dsignage/hasekou/csv-inbound/key --with-decryption --query Parameter.Value --output text)"
   supabase secrets set --project-ref pdouwmjyswswfmzpfjzf SIGNAGE_HASEKOU_INBOUND_URL=https://haseko.baran.jp
   ```
3. Edge Function（JWT は中で確かめるので `--no-verify-jwt`）:
   ```bash
   supabase functions deploy signage-hasekou-push --project-ref pdouwmjyswswfmzpfjzf --use-api --no-verify-jwt
   ```
4. PR をマージして Vercel に画面を入れる（ボタンが出るのはここから。Edge Function より先に入れると、押しても関数が無い）。
5. 確かめる: 管理者でログインし、「承認済み」の見出しの行の「長谷工のサイネージへ送る」→ 確認の窓の件数を見て「送る」。結果に「反映済み」と件数が出て、反映した申請が「取込済み」になること。hasekou の CSV 取込の画面に取込元「設備点検」の取込が出ること。最初の1回からすぐ反映される（夜間に限らない）ので、送る時刻に注意する。

戻すとき: 画面は前の版へ戻す（Vercel）。Edge Function は `supabase functions delete signage-hasekou-push --project-ref pdouwmjyswswfmzpfjzf` か、秘密の値を消す（`supabase secrets unset --project-ref pdouwmjyswswfmzpfjzf SIGNAGE_HASEKOU_INBOUND_KEY`。押しても送らなくなる）。DB の変更（DDL）は無い。

## 決めた値

| 値 | 既定 | 場所 |
|---|---|---|
| 消す予定のしきい値 | 20 行 | 受け側の設定 `CsvInbound:MaxDeletes` |
| 状態を聞く間隔 | 3 秒 | `HasekouPush.tsx` の `POLL_MS` |
| 状態を読めなくても続ける回数 | 続けて 5 回まで | `HasekouPush.tsx` の `MAX_POLL_ERRORS` |
| 取込済みにする対応（札）の有効時間 | 24 時間 | `handler.ts` の `TICKET_MAX_AGE_MS` |
| 本文の上限・画像の数の上限 | 10MB・1000 枚（受け側と同じ） | `payload.ts` |
| 画像1枚の大きさ・画素数の上限 | 20MB・2500 万画素（受け側の設定。超えると「大きすぎます」「画素数が多すぎます」で止まる） | 受け側の設定 `CsvInbound:MaxImageBytes`・`MaxImagePixels` |

## 押せる人

- 有効な管理者（`signage_profiles.role = 'admin'` かつ `status = 'active'`）だけ。Edge Function の中で JWT の利用者とプロファイルを確かめる。管理会社・保守会社・無効な管理者は 403。画面のボタンも管理者にだけ出す。

## 知っておくこと

- 取込済みにする対応（どの行がどの申請か）は送信側の表に持たず、Edge Function が署名した札として画面に持たせる（DB に表を足さないため）。状態を聞いている途中で画面を閉じると、その回は取込済みにならない。受け側で反映されていれば、次に押したときに「変更なし」として反映が確定した行に入るので、そこで取込済みになる。
- 同じ申請を「設備点検」（このボタン）と「えん」（手で取り込む admin-export）の両方で取り込むと、同じ端末・枠・期間に同じ貼紙が2つ出る（受け側の記録 V-8 節）。しばらくは手の取込と併用されるので注意する。
- 送り先は今は hasekou だけ。en は後続課題。
