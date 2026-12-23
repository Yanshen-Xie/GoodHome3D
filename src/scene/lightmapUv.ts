// 确定性室内 Lightmap 第二套 UV（uv1）图集打包器：
// - 全屋 2048×1024 图集，左半 1024×1024 归一层、右半 1024×1024 归二层，零跨层溢色；
// - 收集室内地面、吊顶与所有室内墙面（matAo 材质组），按真实物理尺寸二分求得统一纹素密度并 Shelf 装箱；
// - 每块平面之间预留 6px 安全边距（bleed padding），保证 mipmap 与双线性滤波无接缝黑边；
// - 运行时与导出给 Blender Cycles 烘焙的几何共用完全相同的 uv1，确保 0.000mm 误差严丝合缝。
import * as THREE from 'three';

export interface LightmapPatch {
  readonly floor: number;
  readonly mesh: THREE.Mesh;
  /** 可选材质组索引（用于多材质 BoxGeometry 墙体）；省略时表示整个几何体 */
  readonly groupIndex?: number;
  /** 平面主轴：'xz'（地面/吊顶）、'zy'（±X 墙面）、'xy'（±Z 墙面） */
  readonly axis: 'xz' | 'zy' | 'xy';
  readonly minA: number;
  readonly maxA: number;
  readonly minB: number;
  readonly maxB: number;
}

interface PackedRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const HALF_W = 1024;
const ATLAS_H = 1024;
const ATLAS_W = HALF_W * 2;
const PAD_PX = 6;

function tryPackShelf(items: { idx: number; w: number; h: number }[], scale: number): PackedRect[] | null {
  const placed = new Array<PackedRect>(items.length);
  let curX = PAD_PX;
  let curY = PAD_PX;
  let rowH = 0;

  for (const it of items) {
    const pw = Math.max(4, Math.ceil(it.w * scale));
    const ph = Math.max(4, Math.ceil(it.h * scale));
    if (pw + PAD_PX * 2 > HALF_W || ph + PAD_PX * 2 > ATLAS_H) return null;
    if (curX + pw + PAD_PX > HALF_W) {
      curX = PAD_PX;
      curY += rowH + PAD_PX;
      rowH = 0;
    }
    if (curY + ph + PAD_PX > ATLAS_H) return null;
    placed[it.idx] = { x: curX, y: curY, w: pw, h: ph };
    curX += pw + PAD_PX;
    if (ph > rowH) rowH = ph;
  }
  return placed;
}

export class LightmapAtlasBuilder {
  private readonly patches: LightmapPatch[] = [];
  private readonly extensions = new Map<THREE.Mesh, THREE.Mesh>();

  add(patch: LightmapPatch): void {
    if (patch.maxA - patch.minA < 1e-4 || patch.maxB - patch.minB < 1e-4) return;
    this.patches.push(patch);
  }

  /** 新补墙从既有过梁沿垂直方向延伸光图，保留原图集位置，直至下次重新烘焙。 */
  extendPatch(source: THREE.Mesh, extension: THREE.Mesh): void {
    this.extensions.set(source, extension);
  }

  /** 对全部已登记室内平面执行确定性 2D 装箱并写入 geometry.attributes.uv1 */
  finalize(): { floor0Scale: number; floor1Scale: number; patchCount: number } {
    const scales = [0, 0];
    const v = new THREE.Vector3();

    for (const floor of [0, 1]) {
      const subset = this.patches.filter((p) => p.floor === floor);
      if (!subset.length) continue;

      const items = subset.map((p, idx) => ({
        idx,
        w: p.maxA - p.minA,
        h: p.maxB - p.minB,
      }));
      // 按高度降序（同高按宽度降序）稳定排序以获得极高 Shelf 装箱率
      items.sort((a, b) => (b.h - a.h) || (b.w - a.w) || (a.idx - b.idx));

      // 二分求最大可放下的统一纹素密度（px / m）
      let lo = 4;
      let hi = 96;
      let bestRects: PackedRect[] | null = null;
      let bestScale = lo;
      for (let step = 0; step < 18; step++) {
        const mid = (lo + hi) * 0.5;
        const attempt = tryPackShelf(items, mid);
        if (attempt) {
          bestRects = attempt;
          bestScale = mid;
          lo = mid;
        } else {
          hi = mid;
        }
      }
      if (!bestRects) throw new Error(`Lightmap UV2 装箱失败（floor ${floor}）`);
      scales[floor] = bestScale;

      const xOffset = floor * HALF_W;
      for (let i = 0; i < subset.length; i++) {
        const p = subset[i];
        const r = bestRects[i];
        const spanA = Math.max(1e-5, p.maxA - p.minA);
        const spanB = Math.max(1e-5, p.maxB - p.minB);
        // 内缩半个纹素对齐纹素中心，消除相邻岛边界双线性采样污染
        const u0 = (xOffset + r.x + 0.5) / ATLAS_W;
        const u1 = (xOffset + r.x + r.w - 0.5) / ATLAS_W;
        const v0 = (r.y + 0.5) / ATLAS_H;
        const v1 = (r.y + r.h - 0.5) / ATLAS_H;

        const writePatch = (mesh: THREE.Mesh) => {
          mesh.updateMatrixWorld(true);
          const geo = mesh.geometry;
          const pos = geo.attributes.position;
          let uv1 = geo.attributes.uv1 as THREE.BufferAttribute | undefined;
          if (!uv1) {
            uv1 = new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2);
            geo.setAttribute('uv1', uv1);
          }
          const writeVertex = (vi: number) => {
            v.fromBufferAttribute(pos, vi).applyMatrix4(mesh.matrixWorld);
            const a = p.axis === 'xz' ? v.x : p.axis === 'zy' ? v.z : v.x;
            const b = p.axis === 'xz' ? v.z : v.y;
            const sa = THREE.MathUtils.clamp((a - p.minA) / spanA, 0, 1);
            const sb = THREE.MathUtils.clamp((b - p.minB) / spanB, 0, 1);
            uv1!.setXY(vi, u0 + sa * (u1 - u0), v0 + sb * (v1 - v0));
          };

          if (p.groupIndex !== undefined) {
            const grp = geo.groups[p.groupIndex];
            if (!grp) return;
            const idxAttr = geo.index;
            for (let k = grp.start; k < grp.start + grp.count; k++) {
              writeVertex(idxAttr ? idxAttr.getX(k) : k);
            }
          } else {
            for (let vi = 0; vi < pos.count; vi++) writeVertex(vi);
          }
          uv1.needsUpdate = true;
        };
        writePatch(p.mesh);
        const extension = this.extensions.get(p.mesh);
        if (extension) writePatch(extension);
      }
    }

    return { floor0Scale: scales[0], floor1Scale: scales[1], patchCount: this.patches.length };
  }
}
