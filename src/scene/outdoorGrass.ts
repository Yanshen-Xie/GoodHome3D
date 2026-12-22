// 室外草坪去平铺材质与微风弯曲草叶系统：
// 1. 世界坐标双尺度宏观噪点 + 旋转 UV 混合，彻底消除大面积草坪每 3m 机械重复；
// 2. 四片弧形渐尖草叶簇 InstancedMesh（底深顶浅顶点色 + 向上融合法线 + GPU 顶点着色器微风波浪摆动）。
import * as THREE from 'three';
import { getTexture, getNormal } from './textures.js';

export interface GrassController {
  lawnMaterial: THREE.MeshStandardMaterial;
  update(time: number): void;
  dispose(): void;
}

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** 创建带世界坐标双尺度宏观色斑与去平铺旋转混合的室外草坪材质 */
function createAntiTilingLawnMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    map: getTexture('grass'),
    normalMap: getNormal('grass', 1.15),
    normalScale: new THREE.Vector2(0.55, 0.55),
    color: 0xa6b08a,
    roughness: 0.95,
    metalness: 0.0,
  });

  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vLawnWorldPos;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vLawnWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vLawnWorldPos;
        float lawnHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }
        float lawnNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(lawnHash(i + vec2(0.0, 0.0)), lawnHash(i + vec2(1.0, 0.0)), u.x),
            mix(lawnHash(i + vec2(0.0, 1.0)), lawnHash(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }`,
      )
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
          // 双重不同角度与尺度的世界 UV 采样按平滑噪点混合，彻底打散 3m 瓷砖感重复
          vec2 wp = vLawnWorldPos.xz;
          vec2 uvA = wp / 3.1;
          mat2 rotB = mat2(0.82, -0.57, 0.57, 0.82);
          vec2 uvB = (rotB * wp) / 4.7 + vec2(1.37, 2.91);
          float blendN = lawnNoise(wp * 0.16);
          vec4 texA = texture2D(map, uvA);
          vec4 texB = texture2D(map, uvB);
          vec4 sampledDiffuseColor = mix(texA, texB, smoothstep(0.25, 0.75, blendN));

          // 多尺度世界坐标自然草甸斑块（超大尺度 66m + 大尺度 22m + 中尺度 5.5m）
          float fieldN = lawnNoise(wp * 0.015 + vec2(4.2, 1.9)) * 0.65 + lawnNoise(wp * 0.036 + vec2(11.4, 6.8)) * 0.35;
          float macroN = lawnNoise(wp * 0.045) * 0.65 + lawnNoise(wp * 0.11 + vec2(7.3, 4.1)) * 0.35;
          float mesoN = lawnNoise(wp * 0.24 + vec2(3.1, 9.7));

          // 庭院围栏内为精心养护暖润草坪，围栏外逐渐过渡为自然柔和的郊野草甸
          float inYardX = smoothstep(14.5, 11.5, abs(wp.x));
          float inYardZ = smoothstep(12.5, 9.5, abs(wp.y - 0.75));
          float yardMask = inYardX * inYardZ;
          float outerMask = 1.0 - yardMask;

          vec3 dryPatch = vec3(1.12, 1.02, 0.78);
          vec3 lushPatch = vec3(0.82, 0.94, 0.75);
          vec3 patchTint = mix(lushPatch, dryPatch, smoothstep(0.20, 0.82, macroN));
          float microShade = mix(0.84 + 0.30 * mesoN, 0.90 + 0.20 * mesoN, yardMask);

          // 社区绿地与远景草坪（>45m）去塑料绿：院外即柔和降饱和并带自然枯草/鼠尾草大尺度色斑，远处融向绿丘
          float dist = length(wp);
          float farMask = smoothstep(42.0, 145.0, dist);
          float hillBlend = smoothstep(130.0, 255.0, dist);
          vec3 midMeadowTint = mix(vec3(0.84, 0.90, 0.76), vec3(1.04, 0.97, 0.79), smoothstep(0.26, 0.78, fieldN));
          vec3 wildMeadowTint = mix(vec3(0.74, 0.82, 0.67), vec3(1.08, 0.96, 0.72), smoothstep(0.22, 0.80, fieldN));
          vec3 outerTint = mix(midMeadowTint, wildMeadowTint, farMask);
          vec3 yardBoost = mix(outerTint, vec3(0.95, 0.96, 0.87), yardMask);

          vec3 col = sampledDiffuseColor.rgb * patchTint * microShade * yardBoost;
          float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
          // 全域适度去玩具荧光绿：院内微降饱和（10%），院外降饱和至 26%，远景 48% 自然融向山丘
          float desatAmt = 0.10 + outerMask * 0.16 + farMask * 0.22;
          col = mix(col, vec3(luma), desatAmt);
          col = mix(col, vec3(0.088, 0.132, 0.064) * (0.86 + 0.28 * fieldN), hillBlend * 0.44);

          sampledDiffuseColor.rgb = col;
          diffuseColor *= sampledDiffuseColor;
        #endif`,
      );
  };
  mat.customProgramCacheKey = () => 'outdoor-antitiling-lawn-v2';
  return mat;
}

/**
 * 构建一簇 4 片自然弯曲渐尖的交叉草叶（每片 2 段 = 3 个三角形，整簇仅 12 面）：
 * - 根部深橄榄影色 → 中段自然草绿 → 梢端温暖受光浅黄绿；
 * - 法线向 +Y 方向融合 75%，避免与地表草坪产生割裂暗影。
 */
function createCurvedGrassClumpGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const rootCol = new THREE.Color(0x283d1b);
  const midCol = new THREE.Color(0x4e7030);
  const tipCol = new THREE.Color(0x7c9d49);

  const bladeSpecs: [number, number, number, number, number, number][] = [
    // yaw, offsetR, height, halfWidth, bendAmt, tiltOut（修剪自然庭院草坪尺度 11–16cm）
    [0.15, 0.026, 0.132, 0.015, 0.056, 0.022],
    [1.72, 0.030, 0.158, 0.016, 0.068, 0.026],
    [3.35, 0.024, 0.118, 0.014, 0.052, 0.020],
    [4.90, 0.031, 0.146, 0.015, 0.062, 0.024],
  ];

  const col = new THREE.Color();
  for (let b = 0; b < bladeSpecs.length; b++) {
    const [yaw, offR, h, hw, bend, tilt] = bladeSpecs[b];
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    // 叶面朝向与切向
    const dirX = cy, dirZ = sy;
    const latX = -sy, latZ = cy;
    const ox = dirX * offR, oz = dirZ * offR;

    const vBase = positions.length / 3;
    // 3 行：根部 (2 顶)、中段 (2 顶)、梢尖 (1 顶)
    const rows: [number, number, number, THREE.Color][] = [
      [0.0, hw, 0.0, rootCol],
      [0.52, hw * 0.62, tilt + bend * 0.34, midCol],
    ];

    for (const [t, w, lean, baseC] of rows) {
      const y = h * t;
      const cx = ox + dirX * lean;
      const cz = oz + dirZ * lean;
      // 略微混合竖直法线与叶面法线，呈现顺滑草皮过渡
      const nx = dirX * 0.28, ny = 0.94, nz = dirZ * 0.28;
      const nl = Math.hypot(nx, ny, nz);
      col.copy(baseC).offsetHSL((b - 1.5) * 0.008, 0, (b % 2) * 0.02);

      positions.push(cx - latX * w, y, cz - latZ * w);
      normals.push(nx / nl, ny / nl, nz / nl);
      colors.push(col.r, col.g, col.b);

      positions.push(cx + latX * w, y, cz + latZ * w);
      normals.push(nx / nl, ny / nl, nz / nl);
      colors.push(col.r, col.g, col.b);
    }

    // 梢尖顶点
    const tipLean = tilt + bend;
    positions.push(ox + dirX * tipLean, h, oz + dirZ * tipLean);
    normals.push(dirX * 0.18, 0.98, dirZ * 0.18);
    col.copy(tipCol).offsetHSL((b - 1.5) * 0.01, 0, (b % 2) * 0.03);
    colors.push(col.r, col.g, col.b);

    // 3 个三角形：底部四边形 + 顶部尖三角
    indices.push(vBase, vBase + 1, vBase + 3, vBase, vBase + 3, vBase + 2);
    indices.push(vBase + 2, vBase + 3, vBase + 4);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

/** 创建室外草坪去平铺材质与微风摆动草叶 InstancedMesh */
export function buildOutdoorGrass(
  group: THREE.Group,
  pit: { x0: number; x1: number; z0: number; z1: number },
): GrassController {
  const timeUniform = { value: 0 };
  const lawnMaterial = createAntiTilingLawnMaterial();
  const clumpGeo = createCurvedGrassClumpGeometry();

  const bladeMaterial = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });

  bladeMaterial.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = timeUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec4 gInst = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          gInst = instanceMatrix * gInst;
        #endif
        vec4 gWorld = modelMatrix * gInst;
        // 仅梢部随风摆动（根部 y=0 严丝合缝贴地），模拟微风掠过草坪的波浪起伏
        float flex = clamp(position.y / 0.20, 0.0, 1.2);
        float bendFactor = flex * flex;
        float wave1 = sin(uTime * 1.9 + gWorld.x * 0.42 + gWorld.z * 0.31);
        float wave2 = sin(uTime * 3.3 + gWorld.x * 1.15 - gWorld.z * 0.85) * 0.35;
        float wind = (wave1 + wave2) * 0.042 * bendFactor;
        transformed.x += wind;
        transformed.z += wind * 0.55;
        transformed.y -= abs(wind) * 0.28;`,
      );
  };
  bladeMaterial.customProgramCacheKey = () => 'outdoor-wind-grass-v1';

  const count = 4200;
  const grassMesh = new THREE.InstancedMesh(clumpGeo, bladeMaterial, count);
  grassMesh.castShadow = false;
  grassMesh.receiveShadow = true;
  grassMesh.userData.noPick = true; // 点击草坪直接选中「庭院草坪」而非单簇草叶

  const rnd = makeRng(24681);
  const m4 = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const scl = new THREE.Vector3();
  const col = new THREE.Color();

  const isBlocked = (x: number, z: number): boolean => {
    // 房屋主体与基础周围留 0.15m 缝隙
    if (x > -7.85 && x < 7.85 && z > -5.85 && z < 5.85) return true;
    // 北门小路、车道+入户通道、南露台
    if (x > 1.8 && x < 3.6 && z < -5.45) return true;
    if (x < -8.0 && z > 2.05 && z < 8.35) return true;
    if (x > -8.25 && x < 3.15 && z > 5.45 && z < 8.75) return true;
    // 地下雨水蓄水池剖切洞口（避免剖切显示蓄水池时草叶浮在空中）
    if (x > pit.x0 - 0.12 && x < pit.x1 + 0.12 && z > pit.z0 - 0.12 && z < pit.z1 + 0.12) return true;
    // 两座石材花坛
    if (x > 5.9 && x < 9.1 && z > 7.7 && z < 8.9) return true;
    if (x > -5.1 && x < -1.9 && z > -7.8 && z < -6.6) return true;
    // 4 块汀步石
    for (let i = 0; i < 4; i++) {
      const sx = 4.0 + i * 1.6, sz = 7.6 + Math.sin(i) * 0.3;
      if (Math.hypot(x - sx, z - sz) < 0.38) return true;
    }
    return false;
  };

  let placed = 0;
  let guard = 0;
  while (placed < count && guard < count * 8) {
    guard++;
    // 约 25% 略集中于围栏/树根/建筑周边形成柔和自然边缘，75% 疏密有致铺满草坪
    let x: number, z: number;
    if (placed < count * 0.22) {
      const edge = placed % 4;
      if (edge === 0) { x = -12.7 + rnd() * 25.4; z = 9.2 + rnd() * 1.6; }
      else if (edge === 1) { x = -12.7 + rnd() * 25.4; z = -9.3 + rnd() * 1.9; }
      else if (edge === 2) { x = 8.0 + rnd() * 4.7; z = -9.2 + rnd() * 19.8; }
      else { x = -12.7 + rnd() * 4.6; z = -9.2 + rnd() * 19.8; }
    } else {
      x = -12.75 + rnd() * 25.5;
      z = -9.3 + rnd() * 20.1;
    }
    if (isBlocked(x, z)) continue;

    // 轻微成团分布 + 高度差异，模拟自然草皮质感
    const hScale = 0.62 + rnd() * 0.72;
    const wScale = 0.85 + rnd() * 0.55;
    pos.set(x, -0.025, z);
    euler.set((rnd() - 0.5) * 0.18, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.18);
    quat.setFromEuler(euler);
    scl.set(wScale, hScale, wScale);
    m4.compose(pos, quat, scl);
    grassMesh.setMatrixAt(placed, m4);

    // 与草坪底色呼应的柔和微变（避免过亮荧光绿或枯刺感）
    const patch = Math.sin(x * 0.25) * Math.cos(z * 0.22) * 0.04;
    col.setHSL(0.24 + patch + (rnd() - 0.5) * 0.035, 0.36 + rnd() * 0.14, 0.78 + rnd() * 0.26);
    grassMesh.setColorAt(placed, col);
    placed++;
  }
  grassMesh.count = placed;
  grassMesh.instanceMatrix.needsUpdate = true;
  if (grassMesh.instanceColor) grassMesh.instanceColor.needsUpdate = true;
  group.add(grassMesh);

  return {
    lawnMaterial,
    update(time: number) {
      timeUniform.value = time;
    },
    dispose() {
      lawnMaterial.dispose();
      bladeMaterial.dispose();
      clumpGeo.dispose();
    },
  };
}
