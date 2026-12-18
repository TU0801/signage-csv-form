// 長谷工のサイネージへ送る Edge Function（supabase/functions/signage-hasekou-push）の中身を1つのファイルにまとめる。
// CSV は管理画面と同じ処理（src/lib/csv.ts など）で作るため、v2 のソースから esbuild で作り、関数のフォルダに置く
// （Deno は v2 の拡張子なしの import や @/ の別名を読めない。関数のフォルダの外を読ませると配備の束ね方に左右される）。
// 使い方: npm run build:edge（src/lib/hasekouPush・csv.ts・posterFiles.ts・extraPosters.ts を変えたら作り直してコミットする。
//   作り直し忘れは src/lib/hasekouPush/__tests__/edgeBundle.test.ts が落ちる）
import * as esbuild from 'esbuild';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const v2Dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const repoDir = path.resolve(v2Dir, '..');
export const outFile = path.join(repoDir, 'supabase/functions/signage-hasekou-push/core.generated.mjs');

const BANNER =
  '// 自動生成（v2/scripts/build-edge-hasekou-push.mjs）。手で直さない。元は v2/src/lib/hasekouPush/edge.ts\n' +
  '// deno-lint-ignore-file';

/** まとめた中身（文字列）。テストからも呼ぶ */
export async function bundleEdgeCore() {
  const result = await esbuild.build({
    absWorkingDir: repoDir,
    entryPoints: ['v2/src/lib/hasekouPush/edge.ts'],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'neutral',
    target: 'es2022',
    charset: 'utf8',
    legalComments: 'none',
    banner: { js: BANNER },
    alias: { '@': path.join(v2Dir, 'src') },
    logLevel: 'silent',
  });
  return result.outputFiles[0].text;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  writeFileSync(outFile, await bundleEdgeCore());
  console.log(`wrote ${path.relative(repoDir, outFile)}`);
}
