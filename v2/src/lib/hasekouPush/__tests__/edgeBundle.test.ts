// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error 素の .mjs（型宣言なし）
import { bundleEdgeCore, outFile } from '../../../../scripts/build-edge-hasekou-push.mjs';

describe('Edge Function signage-hasekou-push の中身', () => {
  it('core.generated.mjs が今のソースから作ったものと同じ（違えば npm run build:edge で作り直してコミットする）', async () => {
    expect(readFileSync(outFile as string, 'utf8')).toBe(await (bundleEdgeCore as () => Promise<string>)());
  });
});
