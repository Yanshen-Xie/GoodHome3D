// 室内全天候顶点色静态 AO（零贴图体积、0 额外 Draw Call，24 小时昼夜 / 开关灯 / 分层剖切天然适用，与 N8AO 互补）。
// 原理：对室内墙体、房间地面、楼板吊顶做轻量网格细分（最长边 ≤ 0.65m），
// 按世界坐标与所在室内房间的墙角、墙脚、顶角距离写入柔和暖灰衰减顶点色（角落/踢脚线/阴角线处柔和压暗 15–22%，面中心保持纯白 1.0）。
import * as THREE from 'three';
import { ROOMS, FLOORS, FLOOR_H, SLAB_T, roomAt } from './layout.js';

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * 将任意三角网格按最长边递归二分细分，直到所有边长不超过 maxEdge（米），
 * 使大跨度地面、带洞口楼梯厅地面与楼板底面拥有足够的过渡顶点来平滑插值墙角 AO。
 */
export function subdivideToMaxEdge(src: THREE.BufferGeometry, maxEdge = 0.68, maxPasses = 5): THREE.BufferGeometry {
  const nonIdx = src.index ? src.toNonIndexed() : src.clone();
  const posAttr = nonIdx.attributes.position;
  const norAttr = nonIdx.attributes.normal;
  const uvAttr = nonIdx.attributes.uv;

  type Vert = [number, number, number, number, number, number, number, number]; // px,py,pz, nx,ny,nz, u,v
  let tris: [Vert, Vert, Vert][] = [];
  for (let i = 0; i < posAttr.count; i += 3) {
    const read = (k: number): Vert => [
      posAttr.getX(k), posAttr.getY(k), posAttr.getZ(k),
      norAttr ? norAttr.getX(k) : 0, norAttr ? norAttr.getY(k) : 1, norAttr ? norAttr.getZ(k) : 0,
      uvAttr ? uvAttr.getX(k) : 0, uvAttr ? uvAttr.getY(k) : 0,
    ];
    tris.push([read(i), read(i + 1), read(i + 2)]);
  }

  const mid = (a: Vert, b: Vert): Vert => {
    let nx = a[3] + b[3], ny = a[4] + b[4], nz = a[5] + b[5];
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl; ny /= nl; nz /= nl;
    return [
      (a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5,
      nx, ny, nz,
      (a[6] + b[6]) * 0.5, (a[7] + b[7]) * 0.5,
    ];
  };
  const distSq = (a: Vert, b: Vert) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  const limitSq = maxEdge * maxEdge;

  for (let pass = 0; pass < maxPasses; pass++) {
    let splitAny = false;
    const next: [Vert, Vert, Vert][] = [];
    for (const [v0, v1, v2] of tris) {
      const d01 = distSq(v0, v1);
      const d12 = distSq(v1, v2);
      const d20 = distSq(v2, v0);
      const longest = Math.max(d01, d12, d20);
      if (longest <= limitSq) {
        next.push([v0, v1, v2]);
        continue;
      }
      splitAny = true;
      if (d01 >= d12 && d01 >= d20) {
        const m = mid(v0, v1);
        next.push([v0, m, v2], [m, v1, v2]);
      } else if (d12 >= d01 && d12 >= d20) {
        const m = mid(v1, v2);
        next.push([v1, m, v0], [m, v2, v0]);
      } else {
        const m = mid(v2, v0);
        next.push([v2, m, v1], [m, v0, v1]);
      }
    }
    tris = next;
    if (!splitAny) break;
  }

  const vertCount = tris.length * 3;
  const posArr = new Float32Array(vertCount * 3);
  const norArr = new Float32Array(vertCount * 3);
  const uvArr = new Float32Array(vertCount * 2);
  let p = 0, u = 0;
  for (const tri of tris) {
    for (const v of tri) {
      posArr[p] = v[0]; posArr[p + 1] = v[1]; posArr[p + 2] = v[2];
      norArr[p] = v[3]; norArr[p + 1] = v[4]; norArr[p + 2] = v[5];
      uvArr[u] = v[6]; uvArr[u + 1] = v[7];
      p += 3; u += 2;
    }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(norArr, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
  nonIdx.dispose();
  return out;
}

/** 计算单个室内顶点（已转世界坐标）的静态环境光遮蔽系数（0.70 ~ 1.00） */
function sampleIndoorAo(
  wx: number,
  wy: number,
  wz: number,
  nx: number,
  ny: number,
  nz: number,
  floor: number,
  fixedRoom?: (typeof ROOMS)[number],
): number {
  const fy = FLOORS[floor]?.y ?? 0;
  const ceilY = fy + FLOOR_H - SLAB_T;

  // 若未指定固定房间，则沿表面法线往室内方向偏移 0.16m 定位所属房间
  const room = fixedRoom ?? roomAt(wx + nx * 0.16, wz + nz * 0.16, floor);
  if (!room || room.outdoor) return 1.0;

  const dX = Math.max(0, Math.min(wx - room.x0, room.x1 - wx));
  const dZ = Math.max(0, Math.min(wz - room.z0, room.z1 - wz));

  if (Math.abs(ny) > 0.65) {
    // 水平面（房间地面或楼板吊顶底面）：沿四面墙边 0.55m 柔和压暗 16%，墙角叠加自然加深
    const fx = smoothstep(0, 0.58, dX);
    const fz = smoothstep(0, 0.58, dZ);
    const base = ny > 0 ? 0.83 : 0.85; // 地面墙脚略深于天花板阴角
    const ao = THREE.MathUtils.lerp(base, 1.0, fx) * THREE.MathUtils.lerp(base, 1.0, fz);
    return THREE.MathUtils.clamp(ao, 0.72, 1.0);
  }

  // 垂直室内墙面：墙脚（踢脚线附近）压暗 18%、顶角（石膏阴角线附近）压暗 16%、竖向两墙阴角压暗 15%
  const dCorner = Math.abs(nx) > 0.5 ? dZ : dX;
  const dFloor = Math.max(0, wy - fy);
  const dCeil = Math.max(0, ceilY - wy);

  const fCorner = smoothstep(0, 0.52, dCorner);
  const fFloor = smoothstep(0, 0.56, dFloor);
  const fCeil = smoothstep(0, 0.48, dCeil);

  const ao =
    THREE.MathUtils.lerp(0.85, 1.0, fCorner) *
    THREE.MathUtils.lerp(0.82, 1.0, fFloor) *
    THREE.MathUtils.lerp(0.84, 1.0, fCeil);
  return THREE.MathUtils.clamp(ao, 0.72, 1.0);
}

/** 为已设置好世界矩阵的室内网格写入柔和暖灰顶点色静态 AO */
export function bakeMeshIndoorAo(
  mesh: THREE.Mesh,
  floor: number,
  fixedRoom?: (typeof ROOMS)[number],
): void {
  mesh.updateMatrixWorld(true);
  const geo = mesh.geometry;
  const pos = geo.attributes.position;
  const nor = geo.attributes.normal;
  if (!pos || !nor) return;

  const colors = new Float32Array(pos.count * 3);
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const nm = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
    n.fromBufferAttribute(nor, i).applyMatrix3(nm).normalize();
    const ao = sampleIndoorAo(v.x, v.y, v.z, n.x, n.y, n.z, floor, fixedRoom);
    // 暗部带极轻暖灰微偏，防止角落显得脏青
    const shade = 1 - ao;
    colors[i * 3] = ao;
    colors[i * 3 + 1] = ao - shade * 0.015;
    colors[i * 3 + 2] = ao - shade * 0.035;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}
