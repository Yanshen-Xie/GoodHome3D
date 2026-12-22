#!/usr/bin/env node
// 基于 glTF-Transform + Meshopt + Sharp 的离线资产批量优化脚本：
//  - 自动去重（dedup）与裁剪冗余（prune）
//  - 贴图统一转 WebP 并按上限缩放（默认 512px，可通过 --max-tex 指定）
//  - 静态模型启用量化 + Meshopt 压缩（自动跳过带骨骼动画的 GLB 以保护重定向骨架）
// 用法：
//   node scripts/optimize-assets.mjs                          # 压缩 src/assets/models/ 下全部静态家具/道具 GLB
//   node scripts/optimize-assets.mjs --only a.glb b.glb       # 仅压缩指定文件（相对 src/assets/models/ 或绝对路径）
//   node scripts/optimize-assets.mjs --max-tex 512 --quality 82
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, reorder, textureCompress } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';

const args = process.argv.slice(2);
const readArg = (flag, fallback) => {
  const idx = args.indexOf(flag);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
};
const maxTex = Number(readArg('--max-tex', '512'));
const quality = Number(readArg('--quality', '82'));
const dryRun = args.includes('--dry-run');
const force = args.includes('--force');

const onlyIdx = args.indexOf('--only');
let targets = [];
const defaultDir = path.resolve('src/assets/models');
if (onlyIdx >= 0) {
  for (let i = onlyIdx + 1; i < args.length && !args[i].startsWith('--'); i++) {
    const raw = args[i];
    targets.push(path.isAbsolute(raw) ? raw : fs.existsSync(raw) ? path.resolve(raw) : path.join(defaultDir, raw));
  }
} else {
  targets = fs.readdirSync(defaultDir)
    .filter((f) => f.endsWith('.glb'))
    .map((f) => path.join(defaultDir, f));
}

await MeshoptDecoder.ready;
await MeshoptEncoder.ready;

const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({
    'meshopt.decoder': MeshoptDecoder,
    'meshopt.encoder': MeshoptEncoder,
  });

let totalBefore = 0;
let totalAfter = 0;

for (const file of targets) {
  const beforeSize = fs.statSync(file).size;
  totalBefore += beforeSize;
  const doc = await io.read(file);
  const root = doc.getRoot();
  const hasSkinOrAnim = root.listSkins().length > 0 || root.listAnimations().length > 0;

  if (hasSkinOrAnim) {
    console.log(`SKIP (animated/skinned) ${path.basename(file)} (${(beforeSize / 1024).toFixed(1)} KB)`);
    totalAfter += beforeSize;
    continue;
  }

  await doc.transform(
    dedup(),
    prune(),
    textureCompress({
      encoder: sharp,
      targetFormat: 'webp',
      resize: [maxTex, maxTex],
      quality,
    }),
    reorder({ encoder: MeshoptEncoder }),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
  );

  const outBytes = await io.writeBinary(doc);
  const afterSize = outBytes.byteLength;
  const kept = !dryRun && (force || afterSize < beforeSize);
  if (kept) fs.writeFileSync(file, outBytes);
  totalAfter += kept ? afterSize : beforeSize;

  const pct = (((afterSize - beforeSize) / beforeSize) * 100).toFixed(1);
  console.log(
    `${kept ? 'OPT ' : 'KEEP'} ${path.basename(file)}: ${(beforeSize / 1024).toFixed(1)} KB -> ${(afterSize / 1024).toFixed(1)} KB (${pct}%)`,
  );
}

console.log(
  `\n汇总：${(totalBefore / 1024 / 1024).toFixed(2)} MB -> ${(totalAfter / 1024 / 1024).toFixed(2)} MB (节省 ${((totalBefore - totalAfter) / 1024).toFixed(1)} KB)`,
);
