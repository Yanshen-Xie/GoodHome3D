// 周边邻居住宅：真实建筑体块（石材勒脚、分层涂料外墙、出挑瓦片坡屋顶、檐口封檐板、二层阳台与入户雨棚）
// + 自定义 Interior Mapping 视差窗着色器（单面网格模拟 3D 室内进深、吊顶灯、窗帘、日光反射与夜间随机暖色亮灯）。
import * as THREE from 'three';
import { box, mat, setInfo } from './common.js';
import { getTexture } from './textures.js';
import { getPbrSet } from './pbrTextures.js';

export interface NeighborsController {
  updateLighting(
    dayFactor: number,
    sunDir: THREE.Vector3,
    fogColor: THREE.Color,
    fogNear: number,
    fogFar: number,
  ): void;
  dispose(): void;
}

interface NeighborSpec {
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  color: number;
  rot: number;
  roofColor: number;
  seed: number;
}

const NEIGHBOR_SPECS: readonly NeighborSpec[] = [
  { x: -33, z: -14, w: 12, d: 9, h: 6.4, color: 0xe6dac7, rot: Math.PI / 2, roofColor: 0x5c473e, seed: 11 },
  { x: -33, z: 8, w: 11, d: 9, h: 6.4, color: 0xd9dfe4, rot: Math.PI / 2, roofColor: 0x454b54, seed: 23 },
  { x: -33, z: 30, w: 12, d: 9, h: 3.4, color: 0xede4d5, rot: Math.PI / 2, roofColor: 0x6e4b3c, seed: 37 },
  { x: 0, z: -26, w: 14, d: 9, h: 6.4, color: 0xe5dfd3, rot: 0, roofColor: 0x494f57, seed: 51 },
  { x: 22, z: -24, w: 10, d: 9, h: 3.4, color: 0xdcd5c8, rot: 0, roofColor: 0x5a6353, seed: 67 },
  { x: 28, z: 4, w: 12, d: 9, h: 6.4, color: 0xe4d9c6, rot: -Math.PI / 2, roofColor: 0x66493d, seed: 83 },
  { x: 26, z: 26, w: 11, d: 9, h: 6.4, color: 0xd9e0e4, rot: Math.PI, roofColor: 0x48505a, seed: 97 },
];

/** 创建共享的 Interior Mapping 视差窗着色器（借鉴 three-fenestra 思路，纯数学光线-房间盒求交，0 外部贴图体积） */
function createInteriorWindowMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uNight: { value: 0.0 },
      uDay: { value: 1.0 },
      uSunDir: { value: new THREE.Vector3(0.4, 0.8, 0.4).normalize() },
      uFogColor: { value: new THREE.Color(0xb9cde0) },
      uFogNear: { value: 110.0 },
      uFogFar: { value: 520.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vRoomUv;
      varying vec3 vViewTS;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vec3 N = normalize(mat3(modelMatrix) * normal);
        vec3 B = vec3(0.0, 1.0, 0.0);
        vec3 T = normalize(cross(B, N));
        vec3 viewIn = wp.xyz - cameraPosition;
        vViewTS = vec3(dot(viewIn, T), dot(viewIn, B), dot(viewIn, N));
        vWorldNormal = N;
        vRoomUv = uv;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uNight;
      uniform float uDay;
      uniform vec3 uSunDir;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;

      varying vec2 vRoomUv;
      varying vec3 vViewTS;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      float hash21(vec2 p) {
        p = fract(p * vec2(234.34, 435.345));
        p += dot(p, p + 34.23);
        return fract(p.x * p.y);
      }

      void main() {
        // uv 整数部分编码每个独立房间种子，小数部分为窗面局部 [0, 1]
        vec2 roomId = floor(vRoomUv);
        vec2 localUv = fract(vRoomUv);

        float seedA = hash21(roomId + vec2(1.7, 3.1));
        float seedB = hash21(roomId + vec2(9.2, 5.4));
        float seedC = hash21(roomId + vec2(4.6, 8.9));

        // 窗户中梃与横档（深铝细框）
        float mullionV = 1.0 - smoothstep(0.016, 0.028, abs(localUv.x - 0.5));
        float mullionH = 1.0 - smoothstep(0.016, 0.028, abs(localUv.y - 0.66));
        float frameEdge = 1.0 - smoothstep(0.018, 0.032, min(min(localUv.x, 1.0 - localUv.x), min(localUv.y, 1.0 - localUv.y)));
        float frameMask = clamp(max(max(mullionV, mullionH), frameEdge), 0.0, 1.0);

        // 房间内侧盒空间：x,y ∈ [-1, 1], z ∈ [-depth, 1]，窗位于 z = +1
        float depth = 1.45 + seedA * 0.75;
        vec3 ro = vec3(localUv * 2.0 - 1.0, 1.0);
        vec3 rd = normalize(vViewTS);
        // 避免平行于房间平面时除零
        vec3 invD = 1.0 / (abs(rd) + vec3(1e-4)) * sign(rd + vec3(1e-6));

        float tX = ((rd.x > 0.0 ? 1.0 : -1.0) - ro.x) * invD.x;
        float tY = ((rd.y > 0.0 ? 1.0 : -1.0) - ro.y) * invD.y;
        float tZ = (-depth - ro.z) * invD.z;

        float tHit = min(min(max(tX, 0.0), max(tY, 0.0)), max(tZ, 0.0));
        vec3 hitP = ro + rd * tHit;

        // 判断命中哪一面：0=侧墙, 1=顶棚, 2=地板, 3=后墙
        vec3 wallTone = mix(vec3(0.84, 0.80, 0.74), vec3(0.78, 0.82, 0.84), seedB);
        vec3 floorTone = mix(vec3(0.42, 0.31, 0.22), vec3(0.56, 0.45, 0.34), seedC);
        vec3 ceilTone = vec3(0.92, 0.90, 0.87);

        vec3 surfColor = wallTone;
        float lampGlow = 0.0;

        if (tZ <= tX && tZ <= tY) {
          // 后墙：增加一幅简约装饰画或衣柜/书架剪影增强纵深真实感
          surfColor = wallTone * 0.94;
          vec2 bp = hitP.xy;
          if (seedA > 0.35 && abs(bp.x) < 0.42 && bp.y > -0.10 && bp.y < 0.56) {
            float border = step(0.36, abs(bp.x)) + step(0.50, bp.y) + step(bp.y, -0.04);
            vec3 artCol = mix(vec3(0.36, 0.46, 0.54), vec3(0.58, 0.46, 0.34), seedC);
            surfColor = border > 0.5 ? vec3(0.24, 0.20, 0.17) : artCol;
          }
          // 踢脚线
          if (bp.y < -0.84) surfColor *= 0.62;
        } else if (tY <= tX) {
          if (rd.y > 0.0) {
            // 天花板 + 柔和嵌入式主吸顶灯
            surfColor = ceilTone;
            float r2 = length(vec2(hitP.x, (hitP.z + depth * 0.42) * 0.75));
            lampGlow = smoothstep(0.48, 0.14, r2);
          } else {
            // 木地板带微弱木板条纹
            float plank = 0.92 + 0.08 * sin(hitP.x * 16.0);
            surfColor = floorTone * plank;
          }
        } else {
          // 左右侧墙略带明暗变化
          surfColor = wallTone * (rd.x > 0.0 ? 0.88 : 0.80);
          if (hitP.y < -0.84) surfColor *= 0.62;
        }

        // 房间内角自然环境光遮蔽（角落柔和压暗）
        float depthNorm = clamp((1.0 - hitP.z) / (1.0 + depth), 0.0, 1.0);
        float cornerAo = smoothstep(1.02, 0.76, abs(hitP.x)) * smoothstep(1.02, 0.76, abs(hitP.y));
        float roomAo = mix(0.52, 1.0, cornerAo) * mix(1.0, 0.58, depthNorm);

        // 每间房独立的夜间亮灯概率（约 58% 房间亮灯）与色温差异（2700K–3600K 暖白）
        float roomLit = step(0.40, seedA) * uNight;
        vec3 warmLight = mix(vec3(1.00, 0.72, 0.38), vec3(1.00, 0.86, 0.62), seedB);
        float nightBright = 0.92 + seedC * 0.55;

        // 白天室内偏暗深邃（真实建筑外窗观感），夜晚亮灯房间散发柔和 HDR 暖光触发克制 Bloom
        vec3 dayInterior = surfColor * roomAo * (0.10 + 0.16 * uDay);
        vec3 nightInterior = surfColor * roomAo * warmLight * (1.32 * nightBright * roomLit)
          + warmLight * (lampGlow * 1.55 * roomLit)
          + surfColor * 0.025 * (1.0 - roomLit) * uNight;
        vec3 interiorCol = mix(dayInterior, nightInterior, uNight);

        // 两侧半透明窗帘（各房间开合比例不同）
        float drapeWidth = 0.09 + seedB * 0.20;
        float inDrape = smoothstep(drapeWidth + 0.04, drapeWidth - 0.03, min(localUv.x, 1.0 - localUv.x));
        float folds = 0.86 + 0.14 * sin(localUv.x * 95.0 + seedC * 6.0);
        vec3 drapeDay = vec3(0.56, 0.54, 0.50) * (0.24 + 0.42 * uDay) * folds;
        vec3 drapeNight = warmLight * (0.64 * roomLit + 0.025) * folds;
        vec3 drapeCol = mix(drapeDay, drapeNight, uNight);
        interiorCol = mix(interiorCol, drapeCol, inDrape * 0.72);

        // 玻璃外表面菲涅耳天空与日光反射（白昼建筑玻璃核心质感）
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 N = normalize(vWorldNormal);
        float ndv = clamp(dot(N, V), 0.0, 1.0);
        float fresnel = 0.12 + 0.62 * pow(1.0 - ndv, 3.0);
        vec3 R = reflect(-V, N);
        vec3 skyTop = mix(vec3(0.05, 0.08, 0.14), vec3(0.36, 0.54, 0.78), uDay);
        vec3 skyHor = mix(vec3(0.08, 0.10, 0.16), vec3(0.76, 0.83, 0.89), uDay);
        vec3 groundRefl = mix(vec3(0.04, 0.05, 0.05), vec3(0.24, 0.30, 0.20), uDay);
        vec3 envRefl = R.y >= 0.0
          ? mix(skyHor, skyTop, clamp(R.y * 1.6, 0.0, 1.0))
          : mix(skyHor, groundRefl, clamp(-R.y * 2.5, 0.0, 1.0));
        float sunSpec = pow(max(dot(R, normalize(uSunDir)), 0.0), 48.0) * 1.15 * uDay;
        vec3 glassCol = mix(interiorCol, envRefl, fresnel * (1.0 - roomLit * 0.45)) + vec3(1.0, 0.95, 0.86) * sunSpec;

        // 深灰铝合金窗框中梃
        vec3 frameCol = vec3(0.10, 0.11, 0.13) * (0.28 + 0.72 * uDay);
        vec3 finalCol = mix(glassCol, frameCol, frameMask);

        // 匹配主场景线性雾效
        float camDist = length(cameraPosition - vWorldPos);
        float fogFactor = smoothstep(uFogNear, uFogFar, camDist);
        finalCol = mix(finalCol, uFogColor, fogFactor);

        gl_FragColor = vec4(finalCol, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

/** 创建带独立房间 ID 编码的视差窗户矩形平面（居中于 x,y,z，朝向 rotY） */
function makeParallaxWindow(
  w: number,
  h: number,
  x: number,
  y: number,
  z: number,
  rotY: number,
  roomCol: number,
  roomRow: number,
  winMat: THREE.ShaderMaterial,
): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(w, h);
  const uv = geo.attributes.uv;
  // 整数部分为独立房间 ID，小数部分在 [0.002, 0.998] 避免边缘跨格取整跳变
  for (let i = 0; i < uv.count; i++) {
    const u = 0.002 + uv.getX(i) * 0.996;
    const v = 0.002 + uv.getY(i) * 0.996;
    uv.setXY(i, roomCol + u, roomRow + v);
  }
  const mesh = new THREE.Mesh(geo, winMat);
  mesh.position.set(x, y, z);
  mesh.rotation.y = rotY;
  return mesh;
}

/** 在墙面加一扇带立体铝合金外框、窗台石与 Interior Mapping 玻璃的真实窗户 */
function addArchitecturalWindow(
  parent: THREE.Group,
  winMat: THREE.ShaderMaterial,
  frameMat: THREE.Material,
  sillMat: THREE.Material,
  w: number,
  h: number,
  cx: number,
  cy: number,
  wallPos: number,
  side: '+z' | '-z' | '+x' | '-x',
  roomCol: number,
  roomRow: number,
): void {
  const fThick = 0.065;
  const fDepth = 0.11;
  const alongX = side === '+z' || side === '-z';
  const sign = side === '+z' || side === '+x' ? 1 : -1;
  const rotY = side === '+z' ? 0 : side === '-z' ? Math.PI : side === '+x' ? Math.PI / 2 : -Math.PI / 2;

  const paneOffset = wallPos + sign * 0.032;
  const frameOffset = wallPos + sign * 0.025;
  const sillOffset = wallPos + sign * 0.055;

  if (alongX) {
    parent.add(makeParallaxWindow(w, h, cx, cy, paneOffset, rotY, roomCol, roomRow, winMat));
    // 上下左右立体窗框
    parent.add(box(w + fThick * 2, fThick, fDepth, frameMat, cx, cy + h / 2, frameOffset, { cast: false }));
    parent.add(box(w + fThick * 2, fThick, fDepth, frameMat, cx, cy - h / 2 - fThick, frameOffset, { cast: false }));
    parent.add(box(fThick, h, fDepth, frameMat, cx - w / 2 - fThick / 2, cy - h / 2, frameOffset, { cast: false }));
    parent.add(box(fThick, h, fDepth, frameMat, cx + w / 2 + fThick / 2, cy - h / 2, frameOffset, { cast: false }));
    // 外挑窗台板
    parent.add(box(w + 0.24, 0.07, 0.18, sillMat, cx, cy - h / 2 - fThick - 0.04, sillOffset, { cast: false }));
  } else {
    parent.add(makeParallaxWindow(w, h, paneOffset, cy, cx, rotY, roomCol, roomRow, winMat));
    parent.add(box(fDepth, fThick, w + fThick * 2, frameMat, frameOffset, cy + h / 2, cx, { cast: false }));
    parent.add(box(fDepth, fThick, w + fThick * 2, frameMat, frameOffset, cy - h / 2 - fThick, cx, { cast: false }));
    parent.add(box(fDepth, h, fThick, frameMat, frameOffset, cy - h / 2, cx - w / 2 - fThick / 2, { cast: false }));
    parent.add(box(fDepth, h, fThick, frameMat, frameOffset, cy - h / 2, cx + w / 2 + fThick / 2, { cast: false }));
    parent.add(box(0.18, 0.07, w + 0.24, sillMat, sillOffset, cy - h / 2 - fThick - 0.04, cx, { cast: false }));
  }
}

/** 搭建 7 栋写实周边邻居住宅，返回昼夜光照与雾效联动控制器 */
export function buildNeighborHouses(group: THREE.Group): NeighborsController {
  const ownedMaterials: THREE.Material[] = [];
  const ownedGeometries: THREE.BufferGeometry[] = [];
  const porchLights: THREE.MeshStandardMaterial[] = [];

  const winMat = createInteriorWindowMaterial();
  ownedMaterials.push(winMat);

  const frameMat = new THREE.MeshStandardMaterial({ color: 0x333840, roughness: 0.42, metalness: 0.55 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0xf0ece3, roughness: 0.62 });
  const granitePbr = getPbrSet('granite');
  const renderPbr = getPbrSet('render');
  const stoneWallPbr = getPbrSet('exteriorWall');
  const roofPbr = getPbrSet('roofTiles');

  const plinthMat = new THREE.MeshStandardMaterial({
    map: granitePbr ? granitePbr.map : getTexture('granite'),
    normalMap: granitePbr?.normalMap ?? null,
    normalScale: new THREE.Vector2(0.7, 0.7),
    aoMap: granitePbr?.ormMap ?? null,
    aoMapIntensity: 0.7,
    roughnessMap: granitePbr?.ormMap ?? null,
    color: 0xb0b2b5,
    roughness: 1.0,
    metalness: 0,
  });
  const doorMat = new THREE.MeshStandardMaterial({
    map: getTexture('woodGrain'),
    color: 0x6b4730,
    roughness: 0.55,
  });
  const railGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0xd0e2ec,
    roughness: 0.06,
    metalness: 0.0,
    ior: 1.5,
    reflectivity: 0.85,
    clearcoat: 1.0,
    transparent: true,
    opacity: 0.32,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const soffitMat = new THREE.MeshStandardMaterial({ color: 0xdad5cc, roughness: 0.85 });
  ownedMaterials.push(frameMat, trimMat, plinthMat, doorMat, railGlassMat, soffitMat);

  for (const spec of NEIGHBOR_SPECS) {
    const { x, z, w, d, h, color, rot, roofColor, seed } = spec;
    const floors = Math.max(1, Math.round(h / 3.2));
    const house = new THREE.Group();

    const baseColor = new THREE.Color(color);
    const upperWallMat = new THREE.MeshStandardMaterial({
      map: renderPbr ? renderPbr.map : getTexture('render'),
      normalMap: renderPbr?.normalMap ?? null,
      normalScale: new THREE.Vector2(0.5, 0.5),
      aoMap: renderPbr?.ormMap ?? null,
      aoMapIntensity: 0.5,
      roughnessMap: renderPbr?.ormMap ?? null,
      color: baseColor,
      roughness: 1.0,
      metalness: 0,
    });
    const lowerWallMat = new THREE.MeshStandardMaterial({
      map: stoneWallPbr ? stoneWallPbr.map : getTexture('exteriorWall'),
      normalMap: stoneWallPbr?.normalMap ?? null,
      normalScale: new THREE.Vector2(0.8, 0.8),
      aoMap: stoneWallPbr?.ormMap ?? null,
      aoMapIntensity: 0.68,
      roughnessMap: stoneWallPbr?.ormMap ?? null,
      color: baseColor.clone().multiplyScalar(0.92),
      roughness: 1.0,
      metalness: 0,
    });
    const roofMat = new THREE.MeshStandardMaterial({
      map: roofPbr ? roofPbr.map : getTexture('roofTiles'),
      normalMap: roofPbr?.normalMap ?? null,
      normalScale: new THREE.Vector2(0.95, 0.95),
      aoMap: roofPbr?.ormMap ?? null,
      aoMapIntensity: 0.75,
      roughnessMap: roofPbr?.ormMap ?? null,
      color: new THREE.Color(roofColor).multiplyScalar(1.42),
      roughness: 1.0,
      metalness: 0,
    });
    const porchGlowMat = new THREE.MeshStandardMaterial({
      color: 0xfff3dc,
      emissive: 0xffd088,
      emissiveIntensity: 0,
      roughness: 0.3,
    });
    ownedMaterials.push(upperWallMat, lowerWallMat, roofMat, porchGlowMat);
    porchLights.push(porchGlowMat);

    // 1. 深灰花岗岩勒脚基座 + 分层外墙体块
    const plinthH = 0.52;
    house.add(box(w + 0.10, plinthH, d + 0.10, plinthMat, 0, 0, 0));
    if (floors >= 2) {
      house.add(box(w, 3.2 - plinthH, d, lowerWallMat, 0, plinthH, 0));
      // 1-2 层腰线装饰挑檐
      house.add(box(w + 0.18, 0.14, d + 0.18, trimMat, 0, 3.14, 0, { cast: false }));
      house.add(box(w, h - 3.2, d, upperWallMat, 0, 3.2, 0));
    } else {
      house.add(box(w, h - plinthH, d, upperWallMat, 0, plinthH, 0));
    }

    // 2. 出挑坡屋顶（前后出檐 +0.68m、山墙出檐 +0.55m）+ 山墙填实三角 + 白色封檐板 + 屋脊盖瓦
    const pitch = THREE.MathUtils.degToRad(26);
    const eaveOver = 0.68;
    const gableOver = 0.55;
    const roofHalfD = d / 2 + eaveOver;
    const ridgeH = (d / 2) * Math.tan(pitch);
    const eaveDrop = eaveOver * Math.tan(pitch);
    const slopeLen = Math.hypot(roofHalfD, ridgeH + eaveDrop);

    // 山墙三角填充
    const gableShape = new THREE.Shape([
      new THREE.Vector2(-d / 2, 0),
      new THREE.Vector2(d / 2, 0),
      new THREE.Vector2(0, ridgeH),
    ]);
    const gableGeo = new THREE.ExtrudeGeometry(gableShape, { depth: w, bevelEnabled: false });
    gableGeo.translate(0, 0, -w / 2);
    gableGeo.rotateY(Math.PI / 2);
    ownedGeometries.push(gableGeo);
    const gableMesh = new THREE.Mesh(gableGeo, upperWallMat);
    gableMesh.position.y = h;
    gableMesh.castShadow = gableMesh.receiveShadow = true;
    house.add(gableMesh);

    // 双坡屋面板（带真实瓦片纹理与厚度）
    const roofW = w + gableOver * 2;
    const roofT = 0.16;
    for (const dir of [-1, 1]) {
      const slope = box(roofW, roofT, slopeLen, roofMat, 0, 0, 0);
      const midZ = dir * (roofHalfD / 2);
      const midY = h + (ridgeH - eaveDrop) / 2 + roofT * 0.45;
      slope.position.set(0, midY, midZ);
      slope.rotation.x = dir * pitch;
      house.add(slope);

      // 檐口白色封檐板
      house.add(box(roofW + 0.04, 0.22, 0.06, trimMat, 0, h - eaveDrop - 0.06, dir * (roofHalfD + 0.02), { cast: false }));
      // 挑檐底板（遮住檐下空隙）
      house.add(box(roofW - 0.04, 0.04, eaveOver + 0.04, soffitMat, 0, h - eaveDrop - 0.04, dir * (d / 2 + eaveOver / 2), { cast: false }));
    }
    // 屋脊盖瓦 + 东西山墙封檐斜板（bargeboard）
    house.add(box(roofW + 0.08, 0.16, 0.24, frameMat, 0, h + ridgeH + 0.02, 0));
    for (const gx of [-1, 1]) {
      for (const dir of [-1, 1]) {
        const rake = box(0.06, 0.22, slopeLen + 0.05, trimMat, 0, 0, 0, { cast: false });
        rake.position.set(gx * (roofW / 2 + 0.01), h + (ridgeH - eaveDrop) / 2 + 0.04, dir * (roofHalfD / 2));
        rake.rotation.x = dir * pitch;
        house.add(rake);
      }
    }

    // 3. 正立面（+z）入户门、门头雨棚、门廊壁灯 + 二层出挑玻璃阳台
    const doorX = -w * 0.22;
    house.add(box(1.18, 2.28, 0.12, frameMat, doorX, 0.12, d / 2 + 0.02, { cast: false }));
    house.add(box(1.02, 2.18, 0.08, doorMat, doorX, 0.14, d / 2 + 0.04, { cast: false }));
    house.add(box(1.55, 0.16, 0.52, plinthMat, doorX, 0, d / 2 + 0.26, { cast: false }));
    // 入户挑檐雨棚与暖色壁灯
    house.add(box(2.1, 0.10, 0.95, trimMat, doorX, 2.48, d / 2 + 0.47));
    house.add(box(0.14, 0.24, 0.10, porchGlowMat, doorX + 0.78, 2.05, d / 2 + 0.06, { cast: false }));

    if (floors >= 2) {
      const balW = Math.min(4.2, w * 0.38);
      const balD = 1.18;
      const balX = w * 0.18;
      // 阳台底板、侧面立柱、不锈钢扶手与通透玻璃护栏
      house.add(box(balW, 0.16, balD, trimMat, balX, 3.16, d / 2 + balD / 2));
      house.add(box(balW + 0.04, 0.05, 0.06, frameMat, balX, 4.28, d / 2 + balD - 0.04, { cast: false }));
      for (const px of [balX - balW / 2 + 0.04, balX, balX + balW / 2 - 0.04]) {
        house.add(box(0.05, 1.0, 0.05, frameMat, px, 3.30, d / 2 + balD - 0.04, { cast: false }));
      }
      house.add(box(balW - 0.08, 0.92, 0.03, railGlassMat, balX, 3.34, d / 2 + balD - 0.04, { cast: false }));
      for (const sx of [-1, 1]) {
        house.add(box(0.05, 0.05, balD, frameMat, balX + sx * (balW / 2 - 0.03), 4.28, d / 2 + balD / 2, { cast: false }));
        house.add(box(0.03, 0.92, balD - 0.08, railGlassMat, balX + sx * (balW / 2 - 0.03), 3.34, d / 2 + balD / 2, { cast: false }));
      }
      // 阳台落地大窗
      addArchitecturalWindow(house, winMat, frameMat, trimMat, balW * 0.72, 2.18, balX, 4.44, d / 2, '+z', seed * 10 + 1, 2);
    }

    // 4. 四周立面布置立体窗框 + Interior Mapping 视差窗
    for (let fl = 0; fl < floors; fl++) {
      const wy = fl * 3.2 + 1.62;
      const rowKey = seed * 3 + fl;
      // 正立面（+z）：避开一楼入户门与二楼阳台落地门
      const frontCols = Math.max(2, Math.round(w / 3.4));
      for (let c = 0; c < frontCols; c++) {
        const wx = -w / 2 + ((c + 0.5) / frontCols) * w;
        if (fl === 0 && Math.abs(wx - doorX) < 1.35) continue;
        if (fl === 1 && Math.abs(wx - w * 0.18) < Math.min(4.2, w * 0.38) * 0.55) continue;
        addArchitecturalWindow(house, winMat, frameMat, trimMat, 1.55, 1.42, wx, wy, d / 2, '+z', seed * 10 + c + 2, rowKey);
      }
      // 背立面（-z）
      const backCols = Math.max(2, Math.round(w / 3.6));
      for (let c = 0; c < backCols; c++) {
        const wx = -w / 2 + ((c + 0.5) / backCols) * w;
        addArchitecturalWindow(house, winMat, frameMat, trimMat, 1.48, 1.36, wx, wy, -d / 2, '-z', seed * 10 + c + 12, rowKey);
      }
      // 左右山墙面（+x / -x）
      const sideCols = Math.max(2, Math.round(d / 4.2));
      for (let c = 0; c < sideCols; c++) {
        const wz = -d / 2 + ((c + 0.5) / sideCols) * d;
        addArchitecturalWindow(house, winMat, frameMat, trimMat, 1.32, 1.32, wz, wy, w / 2, '+x', seed * 10 + c + 22, rowKey);
        addArchitecturalWindow(house, winMat, frameMat, trimMat, 1.32, 1.32, wz, wy, -w / 2, '-x', seed * 10 + c + 32, rowKey);
      }
    }

    house.position.set(x, 0, z);
    house.rotation.y = rot;
    setInfo(house, { name: '邻居住宅', category: '室外环境', func: '周边现代独栋住宅建筑群（带视差室内窗与昼夜灯光联动）' });
    group.add(house);
  }

  return {
    updateLighting(dayFactor, sunDir, fogColor, fogNear, fogFar) {
      const night = THREE.MathUtils.clamp(1 - THREE.MathUtils.smoothstep(dayFactor, 0.05, 0.42), 0, 1);
      winMat.uniforms.uNight.value = night;
      winMat.uniforms.uDay.value = dayFactor;
      winMat.uniforms.uSunDir.value.copy(sunDir);
      winMat.uniforms.uFogColor.value.copy(fogColor);
      winMat.uniforms.uFogNear.value = fogNear;
      winMat.uniforms.uFogFar.value = fogFar;
      const porchIntensity = night > 0.25 ? 2.6 * night : 0;
      for (const p of porchLights) p.emissiveIntensity = porchIntensity;
    },
    dispose() {
      for (const m of ownedMaterials) m.dispose();
      for (const g of ownedGeometries) g.dispose();
      ownedMaterials.length = 0;
      ownedGeometries.length = 0;
      porchLights.length = 0;
    },
  };
}
