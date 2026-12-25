// 室外写实植被系统：参考 ez-tree 思路的程序化分枝树干 + Color-Bleed Alpha 叶片卡模板 + InstancedMesh 实例化摆放
// 覆盖庭院与行道全部香樟（阔叶）、罗汉松（层状针叶）、多层灌木丛与石材压顶自然花坛。
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { box, mat, setInfo } from './common.js';
import { getTexture, getNormal } from './textures.js';

export interface FoliageController {
  update(time: number, sunDir: THREE.Vector3): void;
  dispose(): void;
}

interface TreePlacement {
  x: number;
  z: number;
  scale: number;
  type: 'broad' | 'conifer';
  yaw: number;
  tint: THREE.Color;
  yard: boolean;
}

interface NavBlocker {
  blockRect(floor: number, x0: number, x1: number, z0: number, z1: number): void;
}

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Color-Bleed 辅助：把透明像素的 RGB 填成周边叶片平均色，彻底消除 mipmap 与双线性过滤时的黑边晕圈。
 */
function buildAlphaBleedTexture(
  size: number,
  bgRgb: readonly [number, number, number],
  draw: (ctx: CanvasRenderingContext2D, maskCtx: CanvasRenderingContext2D, size: number) => void,
): THREE.CanvasTexture {
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = colorCanvas.height = size;
  const ctx = colorCanvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = `rgb(${bgRgb[0]},${bgRgb[1]},${bgRgb[2]})`;
  ctx.fillRect(0, 0, size, size);

  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = maskCanvas.height = size;
  const maskCtx = maskCanvas.getContext('2d', { willReadFrequently: true })!;
  maskCtx.clearRect(0, 0, size, size);

  draw(ctx, maskCtx, size);

  const colorImg = ctx.getImageData(0, 0, size, size);
  const maskImg = maskCtx.getImageData(0, 0, size, size);
  for (let i = 0; i < colorImg.data.length; i += 4) {
    colorImg.data[i + 3] = maskImg.data[i + 3];
  }
  ctx.putImageData(colorImg, 0, 0);

  const tex = new THREE.CanvasTexture(colorCanvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** 香樟（阔叶乔木）256px Alpha 枝叶卡：自然分支细枝 + 15 片带叶脉与色差的光泽卵尖叶 */
function createBroadleafTexture(): THREE.CanvasTexture {
  return buildAlphaBleedTexture(256, [66, 98, 46], (ctx, mask, S) => {
    const r = makeRng(401);
    const drawLeaf = (
      target: CanvasRenderingContext2D,
      cx: number,
      cy: number,
      len: number,
      wid: number,
      ang: number,
      fill: string,
      veinColor?: string,
    ) => {
      target.save();
      target.translate(cx, cy);
      target.rotate(ang);
      target.beginPath();
      target.moveTo(0, 0);
      target.bezierCurveTo(-wid, -len * 0.28, -wid * 0.92, -len * 0.72, 0, -len);
      target.bezierCurveTo(wid * 0.92, -len * 0.72, wid, -len * 0.28, 0, 0);
      target.closePath();
      target.fillStyle = fill;
      target.fill();
      if (veinColor) {
        target.strokeStyle = veinColor;
        target.lineWidth = 1.4;
        target.beginPath();
        target.moveTo(0, -3);
        target.lineTo(0, -len * 0.88);
        target.stroke();
        target.lineWidth = 0.8;
        for (let k = 1; k <= 3; k++) {
          const vy = -len * (0.22 * k);
          target.beginPath();
          target.moveTo(0, vy);
          target.lineTo(-wid * 0.55, vy - len * 0.12);
          target.moveTo(0, vy);
          target.lineTo(wid * 0.55, vy - len * 0.12);
          target.stroke();
        }
      }
      target.restore();
    };

    // 主枝与侧枝
    for (const target of [ctx, mask]) {
      target.strokeStyle = target === mask ? '#ffffff' : '#4f3b28';
      target.lineCap = 'round';
      target.lineWidth = 4.5;
      target.beginPath();
      target.moveTo(S * 0.5, S * 0.96);
      target.quadraticCurveTo(S * 0.48, S * 0.58, S * 0.51, S * 0.22);
      target.stroke();
      target.lineWidth = 2.6;
      const twigs: [number, number, number, number][] = [
        [0.49, 0.72, 0.22, 0.54],
        [0.50, 0.68, 0.79, 0.52],
        [0.49, 0.48, 0.20, 0.30],
        [0.51, 0.45, 0.82, 0.28],
      ];
      for (const [x0, y0, x1, y1] of twigs) {
        target.beginPath();
        target.moveTo(S * x0, S * y0);
        target.lineTo(S * x1, S * y1);
        target.stroke();
      }
    }

    // 18 片茂密错落的香樟叶片（保持高填充度，避免远处 mipmap 变秃）
    const leaves: [number, number, number, number, number][] = [
      // 底层偏深叶（增加立体层次）
      [0.34, 0.78, 56, 22, -1.15],
      [0.66, 0.78, 56, 22, 1.15],
      [0.24, 0.58, 58, 24, -1.30],
      [0.76, 0.56, 58, 24, 1.28],
      [0.50, 0.76, 54, 24, -0.15],
      [0.42, 0.60, 62, 26, -0.58],
      [0.58, 0.58, 62, 26, 0.55],
      [0.22, 0.40, 56, 22, -1.02],
      [0.78, 0.38, 56, 22, 1.00],
      // 中上层受光叶（偏鲜嫩翠绿）
      [0.36, 0.46, 62, 25, -0.78],
      [0.64, 0.45, 62, 25, 0.76],
      [0.48, 0.50, 64, 26, 0.08],
      [0.32, 0.30, 54, 22, -0.55],
      [0.68, 0.29, 54, 22, 0.56],
      [0.46, 0.32, 58, 24, -0.22],
      [0.55, 0.31, 58, 24, 0.24],
      [0.50, 0.22, 54, 22, 0.02],
      [0.50, 0.65, 52, 22, 0.32],
    ];
    for (let i = 0; i < leaves.length; i++) {
      const [lx, ly, len, wid, ang] = leaves[i];
      const upper = i >= 9 ? 1 : 0;
      const shade = 0.78 + upper * 0.16 + (r() - 0.5) * 0.18;
      const cr = Math.round(Math.min(255, (64 + upper * 18) * shade));
      const cg = Math.round(Math.min(255, (108 + upper * 22) * shade));
      const cb = Math.round(Math.min(255, (44 + upper * 8) * shade));
      const grd = ctx.createLinearGradient(0, 0, 0, -len);
      grd.addColorStop(0, `rgb(${Math.round(cr * 0.78)},${Math.round(cg * 0.82)},${Math.round(cb * 0.78)})`);
      grd.addColorStop(0.55, `rgb(${cr},${cg},${cb})`);
      grd.addColorStop(1, `rgb(${Math.min(255, Math.round(cr * 1.18))},${Math.min(255, Math.round(cg * 1.15))},${Math.min(255, Math.round(cb * 1.05))})`);
      drawLeaf(ctx, S * lx, S * ly, len, wid, ang + (r() - 0.5) * 0.14, grd as unknown as string, 'rgba(155,192,102,0.34)');
      drawLeaf(mask, S * lx, S * ly, len, wid, ang + (r() - 0.5) * 0.14, '#ffffff');
    }
  });
}

/** 罗汉松（针叶/条形叶乔木）256px Alpha 羽状针叶枝簇 */
function createConiferTexture(): THREE.CanvasTexture {
  return buildAlphaBleedTexture(256, [48, 82, 44], (ctx, mask, S) => {
    const r = makeRng(409);
    // 中心木质小枝
    for (const target of [ctx, mask]) {
      target.strokeStyle = target === mask ? '#ffffff' : '#4a3625';
      target.lineCap = 'round';
      target.lineWidth = 4;
      target.beginPath();
      target.moveTo(S * 0.5, S * 0.96);
      target.lineTo(S * 0.5, S * 0.16);
      target.stroke();
      target.lineWidth = 2.5;
      for (const [y0, dx, y1] of [[0.78, -0.34, 0.52], [0.76, 0.34, 0.50], [0.56, -0.32, 0.30], [0.54, 0.32, 0.28], [0.34, -0.22, 0.14], [0.34, 0.22, 0.14]]) {
        target.beginPath();
        target.moveTo(S * 0.5, S * y0);
        target.lineTo(S * (0.5 + dx), S * y1);
        target.stroke();
      }
    }

    // 放射状罗汉松扁平披针叶（多层深翠 + 梢端嫩芽青绿）
    const drawNeedleFan = (bx: number, by: number, baseAng: number, count: number, lenScale: number, fresh: number) => {
      for (let i = 0; i < count; i++) {
        const t = count > 1 ? i / (count - 1) - 0.5 : 0;
        const ang = baseAng + t * 2.15 + (r() - 0.5) * 0.18;
        const len = (36 + r() * 22) * lenScale;
        const wid = 4.6 + r() * 2.0;
        const s = 0.78 + fresh * 0.24 + (r() - 0.5) * 0.18;
        const cr = Math.round(Math.min(255, (42 + fresh * 24) * s));
        const cg = Math.round(Math.min(255, (86 + fresh * 32) * s));
        const cb = Math.round(Math.min(255, (42 + fresh * 10) * s));
        for (const target of [ctx, mask]) {
          target.save();
          target.translate(bx, by);
          target.rotate(ang);
          target.beginPath();
          target.moveTo(0, 0);
          target.quadraticCurveTo(-wid, -len * 0.5, 0, -len);
          target.quadraticCurveTo(wid, -len * 0.5, 0, 0);
          target.closePath();
          target.fillStyle = target === mask ? '#ffffff' : `rgb(${cr},${cg},${cb})`;
          target.fill();
          target.restore();
        }
      }
    };

    const fans: [number, number, number, number, number, number][] = [
      [0.50, 0.80, 0.0, 14, 1.05, 0.1],
      [0.34, 0.66, -0.75, 13, 1.0, 0.2],
      [0.66, 0.64, 0.75, 13, 1.0, 0.2],
      [0.24, 0.52, -0.95, 12, 0.92, 0.45],
      [0.76, 0.50, 0.95, 12, 0.92, 0.45],
      [0.50, 0.56, 0.0, 15, 1.08, 0.4],
      [0.32, 0.40, -0.70, 13, 0.96, 0.6],
      [0.68, 0.38, 0.70, 13, 0.96, 0.6],
      [0.22, 0.30, -0.85, 10, 0.84, 0.75],
      [0.78, 0.28, 0.85, 10, 0.84, 0.75],
      [0.50, 0.34, 0.0, 14, 1.0, 0.75],
      [0.40, 0.20, -0.35, 11, 0.82, 0.95],
      [0.60, 0.20, 0.35, 11, 0.82, 0.95],
      [0.50, 0.16, 0.0, 11, 0.80, 1.0],
    ];
    for (const [fx, fy, ang, cnt, ls, fresh] of fans) {
      drawNeedleFan(S * fx, S * fy, ang, cnt, ls, fresh);
    }
  });
}

/** 灌木细叶 Alpha 贴图（黄杨/海桐小叶簇） */
function createShrubTexture(): THREE.CanvasTexture {
  return buildAlphaBleedTexture(256, [64, 96, 46], (ctx, mask, S) => {
    const r = makeRng(419);
    // 细密分支
    for (const target of [ctx, mask]) {
      target.strokeStyle = target === mask ? '#ffffff' : '#4a3d2a';
      target.lineWidth = 3;
      for (let i = 0; i < 6; i++) {
        const a = -0.95 + (i / 5) * 1.9;
        target.beginPath();
        target.moveTo(S * 0.5, S * 0.95);
        target.quadraticCurveTo(S * (0.5 + a * 0.16), S * 0.6, S * (0.5 + a * 0.38), S * (0.2 + Math.abs(a) * 0.18));
        target.stroke();
      }
    }
    // 55 片细密小叶
    for (let i = 0; i < 56; i++) {
      const a = r() * Math.PI * 2;
      const rad = Math.sqrt(r()) * S * 0.38;
      const cx = S * 0.5 + Math.cos(a) * rad;
      const cy = S * 0.54 + Math.sin(a) * rad * 0.86;
      const len = 24 + r() * 16;
      const wid = 10 + r() * 6;
      const ang = Math.atan2(cy - S * 0.85, cx - S * 0.5) + Math.PI / 2 + (r() - 0.5) * 0.9;
      const hi = 1 - (cy / S) * 0.45;
      const s = 0.72 + hi * 0.35 + (r() - 0.5) * 0.2;
      const fill = `rgb(${Math.round(Math.min(255, 62 * s))},${Math.round(Math.min(255, 110 * s))},${Math.round(Math.min(255, 44 * s))})`;
      for (const target of [ctx, mask]) {
        target.save();
        target.translate(cx, cy);
        target.rotate(ang);
        target.beginPath();
        target.ellipse(0, -len * 0.45, wid * 0.55, len * 0.52, 0, 0, Math.PI * 2);
        target.fillStyle = target === mask ? '#ffffff' : fill;
        target.fill();
        target.restore();
      }
    }
  });
}

/** 庭院花簇 Alpha 贴图（中性白底多瓣花团，配合 InstancedMesh instanceColor 呈现丰富自然花色） */
function createFlowerTexture(): THREE.CanvasTexture {
  return buildAlphaBleedTexture(128, [235, 228, 220], (ctx, mask, S) => {
    const r = makeRng(433);
    // 3 朵高低错落的小花簇（花瓣偏白带中心柔和暖蕊，便于逐实例着色）
    const blooms: [number, number, number][] = [
      [0.50, 0.42, 26],
      [0.29, 0.58, 20],
      [0.72, 0.56, 21],
      [0.48, 0.72, 18],
    ];
    for (const [bx, by, rad] of blooms) {
      const cx = S * bx, cy = S * by;
      const petals = 5 + Math.floor(r() * 2);
      const baseA = r() * Math.PI * 2;
      for (let p = 0; p < petals; p++) {
        const ang = baseA + (p / petals) * Math.PI * 2;
        const px = cx + Math.cos(ang) * rad * 0.52;
        const py = cy + Math.sin(ang) * rad * 0.52;
        const shade = Math.round(228 + r() * 27);
        for (const target of [ctx, mask]) {
          target.save();
          target.translate(px, py);
          target.rotate(ang);
          target.beginPath();
          target.ellipse(0, 0, rad * 0.52, rad * 0.36, 0, 0, Math.PI * 2);
          target.fillStyle = target === mask ? '#ffffff' : `rgb(${shade},${shade - 3},${shade - 6})`;
          target.fill();
          target.restore();
        }
      }
      // 柔和鹅黄花蕊
      for (const target of [ctx, mask]) {
        target.beginPath();
        target.arc(cx, cy, rad * 0.24, 0, Math.PI * 2);
        target.fillStyle = target === mask ? '#ffffff' : '#f2c95c';
        target.fill();
      }
    }
  });
}

/** 构造一根平滑弯曲渐变粗细的枝干管道几何体（带连续树皮 UV 与平滑法线） */
function buildBranchTube(
  points: readonly THREE.Vector3[],
  rStart: number,
  rEnd: number,
  radialSegs: number,
  uvVOffset = 0,
): THREE.BufferGeometry {
  const rings = points.length;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const up = new THREE.Vector3(0, 1, 0);
  const alt = new THREE.Vector3(1, 0, 0);
  const tangent = new THREE.Vector3();
  const side = new THREE.Vector3();
  const bitangent = new THREE.Vector3();
  const prevSide = new THREE.Vector3();

  let cumLen = uvVOffset;
  for (let i = 0; i < rings; i++) {
    const t = rings > 1 ? i / (rings - 1) : 0;
    const p = points[i];
    if (i > 0) cumLen += p.distanceTo(points[i - 1]);

    if (i === 0) tangent.subVectors(points[1], points[0]).normalize();
    else if (i === rings - 1) tangent.subVectors(points[i], points[i - 1]).normalize();
    else tangent.subVectors(points[i + 1], points[i - 1]).normalize();

    if (i === 0) {
      const ref = Math.abs(tangent.dot(up)) > 0.92 ? alt : up;
      side.crossVectors(tangent, ref).normalize();
    } else {
      // 平行传输减少扭转
      side.copy(prevSide).addScaledVector(tangent, -prevSide.dot(tangent));
      if (side.lengthSq() < 1e-6) side.crossVectors(tangent, alt);
      side.normalize();
    }
    prevSide.copy(side);
    bitangent.crossVectors(tangent, side).normalize();

    // 树基部根部微扩（root flare）
    const flare = uvVOffset === 0 && i === 0 ? 1.32 : 1.0;
    const rad = THREE.MathUtils.lerp(rStart, rEnd, Math.pow(t, 0.85)) * flare;
    const uScale = Math.max(0.5, rad * Math.PI * 2);

    for (let j = 0; j <= radialSegs; j++) {
      const u = j / radialSegs;
      const a = u * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const nx = side.x * ca + bitangent.x * sa;
      const ny = side.y * ca + bitangent.y * sa;
      const nz = side.z * ca + bitangent.z * sa;
      positions.push(p.x + nx * rad, p.y + ny * rad, p.z + nz * rad);
      normals.push(nx, ny, nz);
      uvs.push(u * uScale, cumLen * 0.9);
    }
  }

  const stride = radialSegs + 1;
  for (let i = 0; i < rings - 1; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * stride + j;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * 向叶片簇缓冲追加一组“立体三片交叉微弯叶片卡”，并用球面树冠法线混合 + 内部 AO 顶点色消除卡片硬接缝。
 */
interface LeafAccumulator {
  pos: number[];
  norm: number[];
  uv: number[];
  col: number[];
  idx: number[];
}

function appendLeafCluster(
  acc: LeafAccumulator,
  center: THREE.Vector3,
  size: number,
  crownCenter: THREE.Vector3,
  crownRadius: number,
  rnd: () => number,
  planes = 3,
  flatConifer = false,
): void {
  const baseEuler = new THREE.Euler(
    (rnd() - 0.5) * (flatConifer ? 0.55 : 1.15),
    rnd() * Math.PI * 2,
    (rnd() - 0.5) * (flatConifer ? 0.55 : 1.15),
  );
  const qBase = new THREE.Quaternion().setFromEuler(baseEuler);
  const v = new THREE.Vector3();
  const nCard = new THREE.Vector3();
  const nSphere = new THREE.Vector3();
  const qPlane = new THREE.Quaternion();

  // 2×2 略微拱起的曲面卡片（4+1? 仅用 4 顶微弯双三角即可，控制总面数轻量）
  const hw = size * 0.5;
  const hh = size * 0.52;
  const cup = size * 0.10;
  const quadPts: [number, number, number, number, number][] = [
    [-hw, -hh, -cup, 0, 0],
    [hw, -hh, -cup, 1, 0],
    [hw, hh, cup, 1, 1],
    [-hw, hh, cup, 0, 1],
  ];

  for (let p = 0; p < planes; p++) {
    if (flatConifer) {
      // 罗汉松枝盘偏水平延展，兼顾顶视与侧视饱满度
      const tilt = p === 0 ? 1.18 : p === 1 ? 0.48 : -0.48;
      qPlane.setFromEuler(new THREE.Euler(tilt, (p * Math.PI * 2) / planes, (rnd() - 0.5) * 0.25));
    } else {
      qPlane.setFromEuler(new THREE.Euler((p === 2 ? 0.72 : 0.18), (p * Math.PI) / planes, (p === 1 ? 0.35 : -0.2)));
    }
    const q = qBase.clone().multiply(qPlane);
    nCard.set(0, 0, 1).applyQuaternion(q).normalize();

    const vBase = acc.pos.length / 3;
    const toneJitter = 0.90 + rnd() * 0.20;

    for (const [qx, qy, qz, qu, qv] of quadPts) {
      v.set(qx, qy, qz).applyQuaternion(q).add(center);
      acc.pos.push(v.x, v.y, v.z);
      acc.uv.push(qu, qv);

      // 球面树冠法线混合：让树冠作为一个柔和整体受光，消除十字卡片暗缝
      nSphere.subVectors(v, crownCenter);
      const dist = nSphere.length();
      if (dist > 1e-4) nSphere.divideScalar(dist);
      else nSphere.set(0, 1, 0);
      // 略微向上偏置，增强日光顶部受光体积感
      nSphere.y += 0.28;
      nSphere.normalize();

      const nx = nSphere.x * 0.76 + nCard.x * 0.24;
      const ny = nSphere.y * 0.76 + nCard.y * 0.24;
      const nz = nSphere.z * 0.76 + nCard.z * 0.24;
      const nl = Math.hypot(nx, ny, nz) || 1;
      acc.norm.push(nx / nl, ny / nl, nz / nl);

      // 树冠径向 + 上下 AO 顶点色（内膛保留透气绿意、梢端微暖透亮，避免逆光面发黑死沉）
      const radial = THREE.MathUtils.clamp(dist / Math.max(crownRadius, 0.3), 0, 1);
      const heightBias = THREE.MathUtils.clamp((v.y - (crownCenter.y - crownRadius * 0.85)) / (crownRadius * 1.75), 0, 1);
      const ao = (0.58 + 0.46 * Math.pow(radial, 0.68)) * (0.82 + 0.28 * heightBias) * toneJitter;
      const warmTip = heightBias * radial * 0.10;
      acc.col.push(
        Math.min(1.20, ao * (1.02 + warmTip)),
        Math.min(1.22, ao * (1.06 + warmTip * 0.65)),
        Math.min(1.12, ao * (0.94 - warmTip * 0.25)),
      );
    }

    acc.idx.push(vBase, vBase + 1, vBase + 2, vBase, vBase + 2, vBase + 3);
  }
}

function finalizeLeafGeometry(acc: LeafAccumulator): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(acc.pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(acc.norm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(acc.uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(acc.col, 3));
  geo.setIndex(acc.idx);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

/** 构建一棵 ez-tree 风格香樟阔叶树模板（自然弯曲主干 + 2 级分枝 + 饱满立体冠层叶片簇） */
function buildBroadleafTemplate(seed: number): { trunkGeo: THREE.BufferGeometry; leafGeo: THREE.BufferGeometry } {
  const r = makeRng(seed);
  const tubes: THREE.BufferGeometry[] = [];
  const leaves: LeafAccumulator = { pos: [], norm: [], uv: [], col: [], idx: [] };

  // 1. 弯曲主干（从地面 -0.04m 向上到 ~2.05m，自然微斜）
  const trunkH = 1.95 + r() * 0.25;
  const leanX = (r() - 0.5) * 0.22;
  const leanZ = (r() - 0.5) * 0.22;
  const trunkPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 5; i++) {
    const t = i / 5;
    const sway = Math.sin(t * Math.PI) * 0.07;
    trunkPts.push(new THREE.Vector3(leanX * t + sway * (r() - 0.5), -0.04 + t * (trunkH + 0.04), leanZ * t + sway * (r() - 0.5)));
  }
  tubes.push(buildBranchTube(trunkPts, 0.19, 0.115, 7, 0));

  const crownCenter = new THREE.Vector3(leanX * 0.9, trunkH + 1.45, leanZ * 0.9);
  const crownRadius = 1.95;

  // 2. 5 根一级主枝（围绕树冠均匀错落分布 + 1 根中央延续顶枝）
  const mainCount = 5;
  for (let m = 0; m < mainCount; m++) {
    const baseAngle = (m / mainCount) * Math.PI * 2 + (r() - 0.5) * 0.45;
    const startT = 0.72 + (m % 2) * 0.14 + r() * 0.10;
    const p0 = trunkPts[Math.min(trunkPts.length - 1, Math.round(startT * (trunkPts.length - 1)))].clone();
    const len = 1.45 + r() * 0.45;
    const elev = 0.52 + r() * 0.34;
    const dir = new THREE.Vector3(Math.cos(baseAngle) * Math.cos(elev), Math.sin(elev), Math.sin(baseAngle) * Math.cos(elev));

    const bPts: THREE.Vector3[] = [p0.clone()];
    const cur = p0.clone();
    const stepDir = dir.clone();
    for (let s = 1; s <= 4; s++) {
      stepDir.y += 0.08;
      stepDir.x += (r() - 0.5) * 0.14;
      stepDir.z += (r() - 0.5) * 0.14;
      stepDir.normalize();
      cur.addScaledVector(stepDir, len / 4);
      bPts.push(cur.clone());
    }
    tubes.push(buildBranchTube(bPts, 0.085, 0.032, 5, trunkH));

    // 主枝末梢放核心叶片团（精致尺度叶片，近看自然不显粗大）
    appendLeafCluster(leaves, bPts[3], 0.98 + r() * 0.22, crownCenter, crownRadius, r, 3);
    appendLeafCluster(leaves, bPts[4], 1.06 + r() * 0.22, crownCenter, crownRadius, r, 3);

    // 3. 每根主枝再分 3 根二级小枝，撑起自然起伏的云团状香樟冠层
    for (let sub = 0; sub < 3; sub++) {
      const origin = bPts[sub === 0 ? 2 : sub === 1 ? 3 : 4].clone();
      const subAng = baseAngle + (sub - 1) * 0.85 + (r() - 0.5) * 0.45;
      const subElev = 0.18 + r() * 0.55;
      const subLen = 0.72 + r() * 0.42;
      const sDir = new THREE.Vector3(Math.cos(subAng) * Math.cos(subElev), Math.sin(subElev), Math.sin(subAng) * Math.cos(subElev));
      const mid = origin.clone().addScaledVector(sDir, subLen * 0.52);
      mid.y += 0.08;
      const tip = origin.clone().addScaledVector(sDir, subLen);
      tubes.push(buildBranchTube([origin, mid, tip], 0.036, 0.014, 4, trunkH + 1.2));

      appendLeafCluster(leaves, mid, 0.86 + r() * 0.20, crownCenter, crownRadius, r, 3);
      appendLeafCluster(leaves, tip, 0.94 + r() * 0.22, crownCenter, crownRadius, r, 3);
      // 梢端外延再补一簇碎叶打破几何球感
      const puff = tip.clone().add(new THREE.Vector3((r() - 0.5) * 0.52, (r() - 0.2) * 0.38, (r() - 0.5) * 0.52));
      appendLeafCluster(leaves, puff, 0.80 + r() * 0.20, crownCenter, crownRadius, r, 2);
    }
  }

  // 4. 中央顶枝 + 顶部蓬松云团叶片
  const topOrigin = trunkPts[trunkPts.length - 1].clone();
  const topMid = topOrigin.clone().add(new THREE.Vector3((r() - 0.5) * 0.22, 0.95, (r() - 0.5) * 0.22));
  const topTip = topMid.clone().add(new THREE.Vector3((r() - 0.5) * 0.28, 0.92, (r() - 0.5) * 0.28));
  tubes.push(buildBranchTube([topOrigin, topMid, topTip], 0.09, 0.028, 5, trunkH));
  appendLeafCluster(leaves, topMid, 1.06, crownCenter, crownRadius, r, 3);
  appendLeafCluster(leaves, topTip, 1.12, crownCenter, crownRadius, r, 3);
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2 + r() * 0.5;
    const rad = 0.55 + r() * 0.55;
    const pos = new THREE.Vector3(topMid.x + Math.cos(a) * rad, topMid.y + 0.45 + r() * 0.65, topMid.z + Math.sin(a) * rad);
    appendLeafCluster(leaves, pos, 0.92 + r() * 0.22, crownCenter, crownRadius, r, 3);
  }

  const trunkGeo = mergeGeometries(tubes, false)!;
  tubes.forEach((g) => g.dispose());
  trunkGeo.computeBoundingBox();
  trunkGeo.computeBoundingSphere();
  return { trunkGeo, leafGeo: finalizeLeafGeometry(leaves) };
}

/** 构建一棵庭院罗汉松/造型松模板（微弯暗褐主干 + 6 层错落水平延展枝盘 + 羽状针叶卡） */
function buildConiferTemplate(seed: number): { trunkGeo: THREE.BufferGeometry; leafGeo: THREE.BufferGeometry } {
  const r = makeRng(seed);
  const tubes: THREE.BufferGeometry[] = [];
  const leaves: LeafAccumulator = { pos: [], norm: [], uv: [], col: [], idx: [] };

  // 1. 优雅微曲的通直主干（高约 4.45m）
  const totalH = 4.35 + r() * 0.35;
  const trunkPts: THREE.Vector3[] = [];
  const bendA = r() * Math.PI * 2;
  for (let i = 0; i <= 7; i++) {
    const t = i / 7;
    const sCurve = Math.sin(t * Math.PI * 1.4) * 0.12;
    trunkPts.push(new THREE.Vector3(Math.cos(bendA) * sCurve, -0.04 + t * (totalH + 0.04), Math.sin(bendA) * sCurve));
  }
  tubes.push(buildBranchTube(trunkPts, 0.145, 0.025, 7, 0));

  const crownCenter = new THREE.Vector3(0, totalH * 0.58, 0);
  const crownRadius = 1.65;

  // 2. 6 层自然错落枝轮（底层约 y=1.35m 留出清晰树干与庭院视野，向上递减收尖）
  const tiers = 6;
  for (let tier = 0; tier < tiers; tier++) {
    const tf = tier / (tiers - 1);
    const y = THREE.MathUtils.lerp(1.38, totalH - 0.55, tf);
    const maxLen = THREE.MathUtils.lerp(1.32, 0.44, Math.pow(tf, 0.9));
    const branchCount = tier < 2 ? 5 : tier < 4 ? 5 : 4;
    const tierPhase = tier * 1.18 + r() * 0.4;

    // 从主干插值取分支起点
    const idxF = THREE.MathUtils.clamp((y / totalH) * (trunkPts.length - 1), 0, trunkPts.length - 1.001);
    const i0 = Math.floor(idxF);
    const originBase = trunkPts[i0].clone().lerp(trunkPts[i0 + 1], idxF - i0);

    for (let b = 0; b < branchCount; b++) {
      const ang = tierPhase + (b / branchCount) * Math.PI * 2 + (r() - 0.5) * 0.32;
      const bLen = maxLen * (0.82 + r() * 0.34);
      const yOff = (r() - 0.5) * 0.14;
      const p0 = originBase.clone();
      p0.y += yOff;

      // 罗汉松特征：枝条略平展微垂、梢端微微上翘托起云片状针叶盘
      const droop = THREE.MathUtils.lerp(-0.14, 0.12, tf);
      const p1 = p0.clone().add(new THREE.Vector3(Math.cos(ang) * bLen * 0.55, droop * bLen * 0.45, Math.sin(ang) * bLen * 0.55));
      const p2 = p0.clone().add(new THREE.Vector3(Math.cos(ang) * bLen, droop * bLen * 0.35 + 0.09, Math.sin(ang) * bLen));
      tubes.push(buildBranchTube([p0, p1, p2], THREE.MathUtils.lerp(0.048, 0.022, tf), 0.012, 4, y));

      const cardScale = THREE.MathUtils.lerp(0.92, 0.60, tf) * (0.9 + r() * 0.22);
      appendLeafCluster(leaves, p1, cardScale * 0.88, crownCenter, crownRadius, r, 2, true);
      appendLeafCluster(leaves, p2, cardScale * 1.05, crownCenter, crownRadius, r, 3, true);
      // 沿侧翼再补一片针叶簇让每个枝盘丰满自然
      const sideOff = new THREE.Vector3(-Math.sin(ang) * bLen * 0.24, 0.05, Math.cos(ang) * bLen * 0.24);
      appendLeafCluster(leaves, p2.clone().add(sideOff), cardScale * 0.78, crownCenter, crownRadius, r, 2, true);
    }
  }

  // 3. 树顶嫩梢簇
  const apex = trunkPts[trunkPts.length - 1].clone();
  appendLeafCluster(leaves, apex.clone().add(new THREE.Vector3(0, -0.05, 0)), 0.78, crownCenter, crownRadius, r, 3, true);
  appendLeafCluster(leaves, apex.clone().add(new THREE.Vector3(0, 0.22, 0)), 0.62, crownCenter, crownRadius, r, 2, true);

  const trunkGeo = mergeGeometries(tubes, false)!;
  tubes.forEach((g) => g.dispose());
  trunkGeo.computeBoundingBox();
  trunkGeo.computeBoundingSphere();
  return { trunkGeo, leafGeo: finalizeLeafGeometry(leaves) };
}

/** 构建多层自然灌木丛模板（22 组微弯立体叶片卡，替代二十面体圆球） */
function buildShrubTemplate(seed: number): THREE.BufferGeometry {
  const r = makeRng(seed);
  const leaves: LeafAccumulator = { pos: [], norm: [], uv: [], col: [], idx: [] };
  const center = new THREE.Vector3(0, 0.30, 0);
  const radius = 0.56;

  // 外围一圈略低、顶心微拱的不规则自然灌木轮廓
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + (r() - 0.5) * 0.28;
    const rad = 0.24 + r() * 0.24;
    const y = 0.18 + r() * 0.26;
    appendLeafCluster(leaves, new THREE.Vector3(Math.cos(a) * rad, y, Math.sin(a) * rad), 0.42 + r() * 0.14, center, radius, r, 2);
  }
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + r() * 0.5;
    const rad = r() * 0.20;
    const y = 0.36 + r() * 0.20;
    appendLeafCluster(leaves, new THREE.Vector3(Math.cos(a) * rad, y, Math.sin(a) * rad), 0.40 + r() * 0.12, center, radius, r, 2);
  }
  return finalizeLeafGeometry(leaves);
}

/** 构建单簇花坛绿叶基座或自然花朵交叉卡片 */
function buildPlanterTuftGeometry(size: number, planes: number, flatTop = false): THREE.BufferGeometry {
  const acc: LeafAccumulator = { pos: [], norm: [], uv: [], col: [], idx: [] };
  const r = makeRng(flatTop ? 907 : 911);
  appendLeafCluster(acc, new THREE.Vector3(0, size * 0.42, 0), size, new THREE.Vector3(0, size * 0.25, 0), size * 0.7, r, planes, flatTop);
  return finalizeLeafGeometry(acc);
}

/** 创建带暗部柔光包裹（wrap lighting）、高度通透渐变、逆光透射（SSS）与微风拂动效果的植被 Alpha Cutout 材质 */
function createFoliageMaterial(
  map: THREE.CanvasTexture,
  timeUniform: { value: number },
  sunDirUniform: { value: THREE.Vector3 },
  options: {
    alphaTest: number;
    windAmp: number;
    roughness: number;
    sssStrength: number;
    crownRange: [number, number];
    tint?: number;
  },
): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    map,
    color: options.tint ?? 0xffffff,
    vertexColors: true,
    alphaTest: options.alphaTest,
    side: THREE.DoubleSide,
    roughness: options.roughness,
    metalness: 0.0,
  });

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = timeUniform;
    shader.uniforms.uSunDir = sunDirUniform;
    shader.uniforms.uWindAmp = { value: options.windAmp };
    shader.uniforms.uSssStrength = { value: options.sssStrength };
    shader.uniforms.uCrownRange = { value: new THREE.Vector2(options.crownRange[0], options.crownRange[1]) };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uWindAmp;
        uniform vec2 uCrownRange;
        varying vec3 vFoliageWorldPos;
        varying vec3 vFoliageWorldNormal;
        varying float vFoliageLocalH;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec4 instWorldPos = vec4(transformed, 1.0);
        mat3 foliageRotMat = mat3(modelMatrix);
        #ifdef USE_INSTANCING
          instWorldPos = instanceMatrix * instWorldPos;
          foliageRotMat = mat3(modelMatrix * instanceMatrix);
        #endif
        vec4 fWorld = modelMatrix * instWorldPos;
        float swayH = clamp(position.y * 0.28, 0.0, 1.4);
        float phase = fWorld.x * 0.55 + fWorld.z * 0.42 + position.x * 1.7 + position.z * 1.5;
        float gust = sin(uTime * 1.45 + phase) + 0.45 * sin(uTime * 2.9 + phase * 1.7);
        transformed.x += gust * uWindAmp * swayH;
        transformed.z += cos(uTime * 1.2 + phase * 0.9) * uWindAmp * 0.7 * swayH;
        vFoliageWorldPos = fWorld.xyz;
        vFoliageWorldNormal = normalize(foliageRotMat * objectNormal);
        vFoliageLocalH = clamp((position.y - uCrownRange.x) / max(uCrownRange.y, 0.1), 0.0, 1.0);`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uSunDir;
        uniform float uSssStrength;
        varying vec3 vFoliageWorldPos;
        varying vec3 vFoliageWorldNormal;
        varying float vFoliageLocalH;`,
      )
      .replace(
        '#include <tonemapping_fragment>',
        `vec3 fL = normalize(uSunDir);
        vec3 fN = normalize(vFoliageWorldNormal);
        vec3 fV = normalize(cameraPosition - vFoliageWorldPos);
        float sunElev = clamp(uSunDir.y * 2.6, 0.0, 1.0);
        float ndl = dot(fN, fL);
        // 柔光包裹：在受光-背光交界带与阴影腹地补充叶片漫透射，彻底消除树冠背光面死黑
        float wrapNL = clamp((ndl + 0.62) / 1.62, 0.0, 1.0);
        float wrapFill = max(0.0, wrapNL - max(ndl, 0.0));
        // 高度通透渐变：上层与外梢透光更明快，内膛仍保持柔和立体层次
        float heightTrans = 0.42 + 0.58 * vFoliageLocalH;
        float backLit = pow(clamp(dot(fV, -fL), 0.0, 1.0), 2.3);
        float skyBounce = (0.38 + 0.62 * clamp(fN.y * 0.5 + 0.5, 0.0, 1.0)) * heightTrans;
        vec3 foliageLift = (
          vec3(0.46, 0.58, 0.20) * wrapFill * 0.58 +
          vec3(0.56, 0.72, 0.20) * backLit * heightTrans * 0.70 +
          vec3(0.22, 0.30, 0.18) * skyBounce * 0.36
        ) * uSssStrength * sunElev;
        gl_FragColor.rgb += diffuseColor.rgb * foliageLift;
        #include <tonemapping_fragment>`,
      );
  };
  material.customProgramCacheKey = () => `outdoor-foliage-v2-${options.windAmp}-${options.sssStrength}`;
  return material;
}

/** 在室外环境组内搭建全部树木、灌木与花坛（全部 InstancedMesh 实例化，保留导航占地与 setInfo） */
export function buildOutdoorFoliage(
  group: THREE.Group,
  nav: NavBlocker | null | undefined,
): FoliageController {
  const timeUniform = { value: 0 };
  const sunDirUniform = { value: new THREE.Vector3(0.4, 0.8, 0.4).normalize() };

  const ownedTextures: THREE.Texture[] = [];
  const ownedMaterials: THREE.Material[] = [];
  const ownedGeometries: THREE.BufferGeometry[] = [];

  const broadTex = createBroadleafTexture();
  const coniferTex = createConiferTexture();
  const shrubTex = createShrubTexture();
  const flowerTex = createFlowerTexture();
  ownedTextures.push(broadTex, coniferTex, shrubTex, flowerTex);

  // 独立树皮材质（避免污染共享材质与室内剖切）
  const barkMat = new THREE.MeshStandardMaterial({
    map: getTexture('bark'),
    normalMap: getNormal('bark', 2.8),
    color: 0xd8cec2,
    roughness: 0.94,
    metalness: 0.0,
  });
  const broadLeafMat = createFoliageMaterial(broadTex, timeUniform, sunDirUniform, {
    alphaTest: 0.36,
    windAmp: 0.036,
    roughness: 0.72,
    sssStrength: 0.72,
    crownRange: [1.4, 3.8],
  });
  const coniferLeafMat = createFoliageMaterial(coniferTex, timeUniform, sunDirUniform, {
    alphaTest: 0.36,
    windAmp: 0.022,
    roughness: 0.78,
    sssStrength: 0.58,
    crownRange: [1.2, 3.4],
  });
  const shrubLeafMat = createFoliageMaterial(shrubTex, timeUniform, sunDirUniform, {
    alphaTest: 0.35,
    windAmp: 0.016,
    roughness: 0.78,
    sssStrength: 0.56,
    crownRange: [0.04, 0.58],
  });
  const flowerMat = createFoliageMaterial(flowerTex, timeUniform, sunDirUniform, {
    alphaTest: 0.35,
    windAmp: 0.014,
    roughness: 0.65,
    sssStrength: 0.38,
    crownRange: [0.0, 0.35],
  });
  ownedMaterials.push(barkMat, broadLeafMat, coniferLeafMat, shrubLeafMat, flowerMat);

  // 2 种香樟变体 + 2 种罗汉松变体，打破相邻乔木的克隆感
  const broadTemplates = [buildBroadleafTemplate(101), buildBroadleafTemplate(207)];
  const coniferTemplates = [buildConiferTemplate(307), buildConiferTemplate(413)];
  for (const t of [...broadTemplates, ...coniferTemplates]) {
    ownedGeometries.push(t.trunkGeo, t.leafGeo);
  }

  // 收集全部庭院树（10 棵）与行道树（28 棵），严格保留原坐标、缩放、树种与导航占地
  const placements: TreePlacement[] = [];
  const colRng = makeRng(701);
  const addPlacement = (x: number, z: number, scale: number, type: 'broad' | 'conifer', yard: boolean) => {
    const tint = new THREE.Color();
    if (type === 'broad') {
      tint.setHSL(0.24 + (colRng() - 0.5) * 0.04, 0.34 + colRng() * 0.12, 0.94 + (colRng() - 0.5) * 0.14);
    } else {
      tint.setHSL(0.29 + (colRng() - 0.5) * 0.03, 0.30 + colRng() * 0.12, 0.92 + (colRng() - 0.5) * 0.14);
    }
    placements.push({
      x,
      z,
      scale,
      type,
      yaw: ((x * 13 + z * 7) % 6.283) + (colRng() - 0.5) * 0.6,
      tint,
      yard,
    });
    if (yard) nav?.blockRect(0, x - 0.3, x + 0.3, z - 0.3, z + 0.3);
  };

  const yardTrees: [number, number, number, 'broad' | 'conifer'][] = [
    [-11, -7.5, 1.1, 'broad'],
    [11, -7.8, 1.0, 'conifer'],
    [11.5, 9.5, 1.2, 'broad'],
    [4.5, 9.6, 0.9, 'broad'],
    [-11.3, 9, 1.0, 'conifer'],
    [0.5, -8, 0.8, 'broad'],
    [-6, -8.3, 0.9, 'conifer'],
    [6.5, -8.2, 0.85, 'conifer'],
    [-11.8, -4.5, 0.8, 'broad'],
    [7.2, 9.8, 0.7, 'conifer'],
  ];
  for (const [x, z, s, type] of yardTrees) addPlacement(x, z, s, type, true);

  for (let z = -80; z <= 80; z += 11) {
    // 西侧行道树略微避开西侧 3 栋邻居家正门入口小径（z ≈ -11.36 / 10.42 / 32.64）
    let westZ = z + 3;
    for (const gateZ of [-11.36, 10.42, 32.64]) {
      if (Math.abs(westZ - gateZ) < 1.9) westZ += 2.6;
    }
    addPlacement(-23.6, westZ, 1.1, 'broad', false);
    // 东侧行道树避开主屋围栏以及新增南北社区支路路口
    const inMainYard = z > -10 && z < 12;
    const inNorthBranch = z >= -19.5 && z <= -11.2;
    const inSouthBranch = z >= 11.6 && z <= 20.5;
    if (!inMainYard && !inNorthBranch && !inSouthBranch) {
      addPlacement(-12.5, z, 0.9, z % 2 ? 'broad' : 'conifer', false);
    }
  }

  // ---- 邻里绿带与中远景社区林带（~75 棵乔木，复用现有 4 个 InstancedMesh，0 额外 Draw Call、不占院内导航） ----
  const neighborBoxes: [number, number, number, number][] = [
    [-37.5, -28.5, -20.0, -8.0],  // N1
    [-37.5, -28.5, 2.5, 13.5],    // N2
    [-37.5, -28.5, 24.0, 36.0],   // N3
    [-7.0, 7.0, -30.5, -21.5],    // N4
    [17.0, 27.0, -28.5, -19.5],   // N5
    [23.5, 32.5, -2.0, 10.0],     // N6
    [20.5, 31.5, 21.5, 30.5],     // N7
  ];
  const isClearCommunitySpot = (x: number, z: number, housePad: number, roadPad: number): boolean => {
    // 主屋庭院及四周缓冲
    if (x > -14.5 - roadPad * 0.3 && x < 14.2 + roadPad * 0.4 && z > -10.8 - roadPad * 0.3 && z < 12.2 + roadPad * 0.3) return false;
    // 西侧主干道及双侧人行道
    if (x > -25.8 - roadPad && x < -12.8 + roadPad) return false;
    // 北支路与南支路（含人行道）
    if (x > -15.0 && z > -19.0 - roadPad && z < -11.5 + roadPad) return false;
    if (x > -15.0 && z > 11.9 - roadPad && z < 20.1 + roadPad) return false;
    // 东北角入侵路径与入侵特写镜头走廊
    if (x > 12.2 && x < 24.0 && z > -20.5 && z < -8.0) return false;
    // 东南主鸟瞰与雨景镜头前景走廊（保持建筑主立面视线开阔）
    if (x > 14.5 && x < 23.0 && z > 18.5 && z < 26.5) return false;
    // 7 栋邻居家本体与入户通道缓冲
    for (const [x0, x1, z0, z1] of neighborBoxes) {
      if (x > x0 - housePad && x < x1 + housePad && z > z0 - housePad && z < z1 + housePad) return false;
    }
    // 东侧邻居 N6 L 型小径
    if (x > 19.6 && x < 23.8 && z > -0.2 && z < 12.6) return false;
    return true;
  };

  const addCommunityTree = (x: number, z: number, scale: number, type: 'broad' | 'conifer', minSpacing = 5.4): boolean => {
    if (!isClearCommunitySpot(x, z, 2.8, 1.3)) return false;
    for (const p of placements) {
      if (Math.hypot(p.x - x, p.z - z) < minSpacing) return false;
    }
    const tint = new THREE.Color();
    const farMix = THREE.MathUtils.clamp((Math.hypot(x, z) - 34) / 70, 0, 1);
    if (type === 'broad') {
      tint.setHSL(
        0.235 + (colRng() - 0.5) * 0.045,
        THREE.MathUtils.lerp(0.32, 0.24, farMix) + colRng() * 0.10,
        THREE.MathUtils.lerp(0.92, 0.84, farMix) + (colRng() - 0.5) * 0.12,
      );
    } else {
      tint.setHSL(
        0.285 + (colRng() - 0.5) * 0.035,
        THREE.MathUtils.lerp(0.28, 0.22, farMix) + colRng() * 0.10,
        THREE.MathUtils.lerp(0.90, 0.82, farMix) + (colRng() - 0.5) * 0.12,
      );
    }
    placements.push({
      x,
      z,
      scale,
      type,
      yaw: ((x * 13 + z * 7) % 6.283) + (colRng() - 0.5) * 0.7,
      tint,
      yard: false,
    });
    return true;
  };

  // 1) 邻里院落周边与社区支路沿线精选配景树（~28 棵，柔化建筑群与远伸道路走廊）
  const curatedCommunityTrees: [number, number, number, 'broad' | 'conifer'][] = [
    [-32.5, -2.6, 1.05, 'broad'], [-41.8, -14.5, 1.25, 'broad'], [-41.5, -4.5, 1.15, 'conifer'],
    [-32.5, 18.8, 1.10, 'conifer'], [-42.2, 8.5, 1.28, 'broad'], [-41.6, 21.5, 1.18, 'broad'],
    [-42.0, 32.0, 1.22, 'conifer'], [-32.0, -24.5, 1.15, 'broad'], [-31.5, 41.2, 1.16, 'broad'],
    [-9.5, -34.8, 1.22, 'broad'], [2.5, -35.2, 1.28, 'conifer'], [12.0, -26.2, 1.12, 'broad'],
    [22.5, -33.5, 1.24, 'broad'], [32.8, -24.0, 1.18, 'conifer'], [17.2, -4.2, 0.96, 'conifer'],
    [17.4, 3.8, 1.02, 'broad'], [17.0, 9.2, 0.94, 'conifer'], [36.8, 4.2, 1.24, 'broad'],
    [36.2, -5.2, 1.15, 'conifer'], [36.5, 26.8, 1.26, 'broad'], [26.2, 35.4, 1.20, 'broad'],
    [6.5, 22.8, 1.12, 'broad'], [-5.5, 23.0, 1.08, 'conifer'], [39.0, 10.2, 1.18, 'broad'],
    // 远伸主干道与支路旁绿带收边（弱化直线道路直插远山的生硬感）
    [-29.5, -46.0, 1.26, 'broad'], [-28.5, -66.0, 1.32, 'conifer'], [-9.5, -52.0, 1.22, 'broad'],
    [48.0, -22.5, 1.24, 'broad'], [64.0, -23.0, 1.30, 'conifer'], [52.0, 22.8, 1.26, 'broad'],
  ];
  for (const [tx, tz, sc, tp] of curatedCommunityTrees) addCommunityTree(tx, tz, sc, tp, 4.8);

  // 2) 全向自然社区林带（按 12 个方位扇区成组布置 2–4 棵树丛，杜绝大草坪孤立单树与西北角空洞）
  const beltRng = makeRng(8297);
  const groveCenters: [number, number, number][] = [
    // 西北与正北主视角背景林带（紧扣整体鸟瞰主镜头背后的层次天际线）
    [-58, -42, 4], [-78, -24, 3], [-64, -74, 4], [-42, -62, 3],
    [-92, -60, 4], [-18, -58, 3], [8, -56, 3], [36, -54, 3],
    // 正西与西南林带
    [-56, 2, 3], [-68, 28, 3], [-52, 50, 3], [-86, -4, 3],
    // 正东与东北/东南远景树丛
    [54, -4, 3], [68, -44, 3], [78, 8, 3], [52, 44, 3],
    [8, 48, 3], [-24, 58, 3], [88, -28, 3], [92, 30, 3],
  ];
  for (const [gx, gz, count] of groveCenters) {
    let placedInGrove = 0;
    for (let t = 0; t < count * 4 && placedInGrove < count; t++) {
      const a = (placedInGrove / Math.max(count, 1)) * Math.PI * 2 + (beltRng() - 0.5) * 1.1;
      const r = placedInGrove === 0 ? beltRng() * 2.5 : 5.5 + beltRng() * 8.5;
      const ox = gx + Math.cos(a) * r;
      const oz = gz + Math.sin(a) * r;
      const dist = Math.hypot(ox, oz);
      if (dist < 30 || dist > 118) continue;
      const scale = 1.08 + beltRng() * 0.50;
      const type: 'broad' | 'conifer' = beltRng() < 0.65 ? 'broad' : 'conifer';
      if (addCommunityTree(ox, oz, scale, type, 5.8)) placedInGrove++;
    }
  }

  // 按树种与变体分桶生成 InstancedMesh（全部 38 棵树仅需 8 个 Draw Call）
  const broadBuckets: [TreePlacement[], TreePlacement[]] = [[], []];
  const coniferBuckets: [TreePlacement[], TreePlacement[]] = [[], []];
  placements.forEach((p, idx) => {
    const variant = idx % 2;
    if (p.type === 'broad') broadBuckets[variant].push(p);
    else coniferBuckets[variant].push(p);
  });

  const m4 = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();

  const mountTreeInstanced = (
    items: TreePlacement[],
    template: { trunkGeo: THREE.BufferGeometry; leafGeo: THREE.BufferGeometry },
    leafMat: THREE.MeshStandardMaterial,
    treeInfo: { name: string; category: string; func: string },
    castShadow: boolean,
  ) => {
    if (!items.length) return;
    const trunks = new THREE.InstancedMesh(template.trunkGeo, barkMat, items.length);
    const canopies = new THREE.InstancedMesh(template.leafGeo, leafMat, items.length);
    trunks.castShadow = castShadow;
    trunks.receiveShadow = true;
    canopies.castShadow = castShadow;
    canopies.receiveShadow = true;

    items.forEach((it, i) => {
      pos.set(it.x, 0, it.z);
      euler.set(0, it.yaw, 0);
      quat.setFromEuler(euler);
      scl.set(it.scale, it.scale * (0.94 + (i % 3) * 0.05), it.scale);
      m4.compose(pos, quat, scl);
      trunks.setMatrixAt(i, m4);
      canopies.setMatrixAt(i, m4);
      canopies.setColorAt(i, it.tint);
    });
    trunks.instanceMatrix.needsUpdate = true;
    canopies.instanceMatrix.needsUpdate = true;
    if (canopies.instanceColor) canopies.instanceColor.needsUpdate = true;

    setInfo(trunks, treeInfo);
    setInfo(canopies, treeInfo);
    group.add(trunks, canopies);
  };

  // 仅庭院与近景（<=26m，位于太阳阴影视锥内）乔木投射阴影；远景背景林带关闭无效阴影绘制，节省十余万阴影面
  const mountTreeSplit = (
    items: TreePlacement[],
    template: { trunkGeo: THREE.BufferGeometry; leafGeo: THREE.BufferGeometry },
    leafMat: THREE.MeshStandardMaterial,
    treeInfo: { name: string; category: string; func: string },
  ) => {
    const near: TreePlacement[] = [];
    const far: TreePlacement[] = [];
    for (const it of items) {
      if (it.yard || Math.hypot(it.x, it.z) <= 26) near.push(it);
      else far.push(it);
    }
    mountTreeInstanced(near, template, leafMat, treeInfo, true);
    mountTreeInstanced(far, template, leafMat, treeInfo, false);
  };

  const broadInfo = { name: '庭院乔木（香樟）', category: '室外环境', func: '夏季遮阳降温；吸收噪声与粉尘，改善微气候' };
  const coniferInfo = { name: '庭院乔木（罗汉松）', category: '室外环境', func: '常绿景观乔木，夏季遮阳降噪，四季保持庭院绿意' };
  mountTreeSplit(broadBuckets[0], broadTemplates[0], broadLeafMat, broadInfo);
  mountTreeSplit(broadBuckets[1], broadTemplates[1], broadLeafMat, broadInfo);
  mountTreeSplit(coniferBuckets[0], coniferTemplates[0], coniferLeafMat, coniferInfo);
  mountTreeSplit(coniferBuckets[1], coniferTemplates[1], coniferLeafMat, coniferInfo);

  // ---- 多层自然灌木（InstancedMesh：11 处院内灌木保留导航占地 + ~35 处邻里与路缘社区灌木，0 额外 Draw Call） ----
  const shrubGeo = buildShrubTemplate(521);
  ownedGeometries.push(shrubGeo);
  const yardShrubPositions: [number, number][] = [
    [4.4, 6.4], [5.6, 6.4], [6.8, 6.4],
    [-6.2, -6.5], [-4.2, -6.5], [0.2, -6.5], [5.8, -6.5],
    [8.5, 3.2], [8.5, -3.5], [-8.5, -3.2], [-8.5, 0.8],
  ];
  const communityShrubCandidates: [number, number][] = [
    // 西侧 3 栋邻居家门前与院角绿篱点缀
    [-26.8, -16.2], [-26.8, -9.2], [-27.2, -21.2], [-27.2, -6.4],
    [-26.8, 5.2], [-26.8, 12.6], [-27.2, 1.4], [-27.2, 14.8],
    [-26.8, 27.4], [-26.8, 34.8], [-27.2, 22.8], [-27.2, 37.2],
    // 北侧两栋邻居家门前与侧院点缀
    [-6.8, -19.8], [3.6, -19.8], [-8.4, -23.5], [8.4, -23.5],
    [15.4, -22.2], [28.6, -22.2], [11.0, -19.6], [13.5, -19.6],
    // 东侧与东南邻居家及支路转角绿化点缀
    [22.4, -0.8], [22.4, 7.6], [19.4, 11.2], [15.4, 11.2],
    [23.2, 20.6], [30.8, 20.6], [19.2, 24.5], [32.8, 24.5],
    // 社区南北支路沿线缓冲绿带
    [-8.8, 21.0], [-2.5, 21.2], [3.8, 21.0], [11.2, 21.2],
    [-9.2, -19.8], [35.5, -19.8], [36.0, 21.0],
  ];
  const shrubEntries: { x: number; z: number; yard: boolean }[] = [
    ...yardShrubPositions.map(([x, z]) => ({ x, z, yard: true })),
    ...communityShrubCandidates.map(([x, z]) => ({ x, z, yard: false })),
  ];
  const shrubsMesh = new THREE.InstancedMesh(shrubGeo, shrubLeafMat, shrubEntries.length);
  shrubsMesh.castShadow = true;
  shrubsMesh.receiveShadow = true;
  const sRng = makeRng(533);
  const sCol = new THREE.Color();
  shrubEntries.forEach(({ x, z, yard }, i) => {
    pos.set(x, -0.02, z);
    euler.set(0, sRng() * Math.PI * 2, 0);
    quat.setFromEuler(euler);
    const scaleBoost = yard ? 1.0 : 1.15;
    scl.set(
      (1.08 + (sRng() - 0.5) * 0.22) * scaleBoost,
      (0.85 + (i % 3) * 0.14) * scaleBoost,
      (0.96 + (sRng() - 0.5) * 0.20) * scaleBoost,
    );
    m4.compose(pos, quat, scl);
    shrubsMesh.setMatrixAt(i, m4);
    sCol.setHSL(0.25 + (sRng() - 0.5) * 0.05, (yard ? 0.34 : 0.30) + sRng() * 0.14, 0.78 + (i % 2) * 0.16);
    shrubsMesh.setColorAt(i, sCol);
    if (yard) nav?.blockRect(0, x - 0.5, x + 0.5, z - 0.45, z + 0.45);
  });
  shrubsMesh.instanceMatrix.needsUpdate = true;
  if (shrubsMesh.instanceColor) shrubsMesh.instanceColor.needsUpdate = true;
  setInfo(shrubsMesh, { name: '庭院灌木丛', category: '室外环境', func: '常绿低矮灌木，柔化建筑墙脚边界并滞留地表径流' });
  group.add(shrubsMesh);

  // ---- 石材压顶花坛 + 自然有机绿叶/花簇（废除 4×10 规整彩球阵列） ----
  const planterBeds: [number, number][] = [[7.5, 8.3], [-3.5, -7.2]];
  const leafTuftGeo = buildPlanterTuftGeometry(0.32, 2, false);
  const blossomGeo = buildPlanterTuftGeometry(0.19, 2, true);
  ownedGeometries.push(leafTuftGeo, blossomGeo);

  const foliagePerBed = 78;
  const bloomsPerBed = 76;
  const bedFoliage = new THREE.InstancedMesh(leafTuftGeo, shrubLeafMat, planterBeds.length * foliagePerBed);
  const bedBlossoms = new THREE.InstancedMesh(blossomGeo, flowerMat, planterBeds.length * bloomsPerBed);
  bedFoliage.castShadow = true;
  bedFoliage.receiveShadow = true;
  bedBlossoms.receiveShadow = true;

  // 和谐耐看的庭院花卉色板（珊瑚红、奶油白、浅薰衣草紫、鹅黄、玫瑰粉）
  const palette = [0xdc5a5a, 0xf6efe2, 0xb884d6, 0xf2bf5e, 0xe87fa0];
  const fRng = makeRng(613);
  const fCol = new THREE.Color();
  let lIdx = 0;
  let bIdx = 0;

  for (const [bx, bz] of planterBeds) {
    const planter = new THREE.Group();
    // 砌筑石材池壁 + 顶部压顶石檐口（四周出挑 4cm）
    planter.add(box(2.96, 0.32, 0.96, 'stone', bx, 0, bz));
    planter.add(box(3.06, 0.055, 0.11, 'plinth', bx, 0.31, bz - 0.46));
    planter.add(box(3.06, 0.055, 0.11, 'plinth', bx, 0.31, bz + 0.46));
    planter.add(box(0.11, 0.055, 0.82, 'plinth', bx - 1.475, 0.31, bz));
    planter.add(box(0.11, 0.055, 0.82, 'plinth', bx + 1.475, 0.31, bz));
    planter.add(box(2.82, 0.05, 0.80, 'soil', bx, 0.29, bz, { cast: false }));
    setInfo(planter, { name: '庭院花卉种植池', category: '室外环境', func: '石材砌筑花坛，种植多年生观赏花卉与低矮地被，由雨水回用系统喷灌' });
    group.add(planter);

    // 底层错落茂密绿叶地被
    for (let i = 0; i < foliagePerBed; i++) {
      const lx = bx + (fRng() - 0.5) * 2.58;
      const lz = bz + (fRng() - 0.5) * 0.66;
      const sc = 0.72 + fRng() * 0.55;
      pos.set(lx, 0.32 + fRng() * 0.05, lz);
      euler.set((fRng() - 0.5) * 0.35, fRng() * Math.PI * 2, (fRng() - 0.5) * 0.35);
      quat.setFromEuler(euler);
      scl.set(sc, sc * (0.8 + fRng() * 0.45), sc);
      m4.compose(pos, quat, scl);
      bedFoliage.setMatrixAt(lIdx, m4);
      fCol.setHSL(0.26 + (fRng() - 0.5) * 0.05, 0.36 + fRng() * 0.16, 0.72 + fRng() * 0.24);
      bedFoliage.setColorAt(lIdx, fCol);
      lIdx++;
    }

    // 自然成团分布的花簇（按 4–5 个花丛中心微聚，高低起伏，告别排队糖豆感）
    const clumps = 5;
    for (let i = 0; i < bloomsPerBed; i++) {
      const cIdx = i % clumps;
      const cx = bx - 1.05 + (cIdx / (clumps - 1)) * 2.1 + (fRng() - 0.5) * 0.42;
      const cz = bz + (fRng() - 0.5) * 0.56;
      const sc = 0.75 + fRng() * 0.62;
      pos.set(
        THREE.MathUtils.clamp(cx, bx - 1.28, bx + 1.28),
        0.42 + fRng() * 0.15,
        THREE.MathUtils.clamp(cz, bz - 0.32, bz + 0.32),
      );
      euler.set((fRng() - 0.5) * 0.5, fRng() * Math.PI * 2, (fRng() - 0.5) * 0.5);
      quat.setFromEuler(euler);
      scl.set(sc, sc * (0.85 + fRng() * 0.3), sc);
      m4.compose(pos, quat, scl);
      bedBlossoms.setMatrixAt(bIdx, m4);
      fCol.setHex(palette[(cIdx + (fRng() < 0.28 ? Math.floor(fRng() * palette.length) : 0)) % palette.length]);
      fCol.offsetHSL((fRng() - 0.5) * 0.03, (fRng() - 0.5) * 0.08, (fRng() - 0.5) * 0.08);
      bedBlossoms.setColorAt(bIdx, fCol);
      bIdx++;
    }

    nav?.blockRect(0, bx - 1.5, bx + 1.5, bz - 0.5, bz + 0.5);
  }
  bedFoliage.instanceMatrix.needsUpdate = true;
  bedBlossoms.instanceMatrix.needsUpdate = true;
  if (bedFoliage.instanceColor) bedFoliage.instanceColor.needsUpdate = true;
  if (bedBlossoms.instanceColor) bedBlossoms.instanceColor.needsUpdate = true;
  bedFoliage.userData.noPick = true;
  bedBlossoms.userData.noPick = true;
  group.add(bedFoliage, bedBlossoms);

  return {
    update(time: number, sunDir: THREE.Vector3) {
      timeUniform.value = time;
      sunDirUniform.value.copy(sunDir);
    },
    dispose() {
      for (const t of ownedTextures) t.dispose();
      for (const m of ownedMaterials) m.dispose();
      for (const g of ownedGeometries) g.dispose();
      ownedTextures.length = 0;
      ownedMaterials.length = 0;
      ownedGeometries.length = 0;
    },
  };
}
