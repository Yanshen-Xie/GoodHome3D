// 室外环境与光照：天空盒、真实 CC0 HDRI 环境反射、太阳（动态视锥软阴影）、环境光、去平铺微风草地、
// 道路、程序化分枝乔木与灌木花坛、视差窗邻里住宅、流线新能源车、露台软装、双层远山与雨。
import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import skyHdriUrl from '../assets/env/kloofendal_partly_cloudy_512.hdr?url';
import evSedanUrl from '../assets/models/ev_sedan.glb?url';
import { mat, box, cylinder, setInfo, isSharedMaterial, sectionPlane } from './common.js';
import { RAIN_TANK, DRIVEWAY, YARD_FENCE, PATIO, ACCESS_PATH, BACK_PATH, EXT, WALL_T, openingById } from './layout.js';
import { buildOutdoorFoliage } from './outdoorFoliage.js';
import type { FoliageController } from './outdoorFoliage.js';
import { buildOutdoorGrass } from './outdoorGrass.js';
import type { GrassController } from './outdoorGrass.js';
import { buildNeighborHouses } from './outdoorNeighbors.js';
import type { NeighborsController } from './outdoorNeighbors.js';
import type { NavWorld } from '../systems/nav.js';

const LATITUDE = 23.1; // 广州纬度

export type WeatherKind = 'sunny' | 'cloudy' | 'rainy';

/**
 * 太阳位置（简化的天文公式）：
 *   赤纬角 δ = 23.44°·sin(360°·(284+n)/365)，n 为一年中的第几天
 *   时角   ω = 15°·(t−12)，t 为当地太阳时
 *   高度角 sin h = sinφ·sinδ + cosφ·cosδ·cosω
 *   方位角 A（从正南起算，向西为正）= atan2(sinω, cosω·sinφ − tanδ·cosφ)
 * 返回指向太阳的单位向量（x 东、y 上、z 南）以及高度角、方位角（度）。
 */
export function sunDirection(hour: number, dayOfYear: number) {
  const rad = THREE.MathUtils.degToRad;
  const phi = rad(LATITUDE);
  const delta = rad(23.44 * Math.sin((2 * Math.PI * (284 + dayOfYear)) / 365));
  const omega = rad(15 * (hour - 12));
  const sinH = Math.sin(phi) * Math.sin(delta) + Math.cos(phi) * Math.cos(delta) * Math.cos(omega);
  const h = Math.asin(sinH);
  const A = Math.atan2(Math.sin(omega), Math.cos(omega) * Math.sin(phi) - Math.tan(delta) * Math.cos(phi));
  const dir = new THREE.Vector3(-Math.cos(h) * Math.sin(A), Math.sin(h), Math.cos(h) * Math.cos(A));
  return { dir, elevation: THREE.MathUtils.radToDeg(h), azimuth: THREE.MathUtils.radToDeg(A) };
}

export const WEATHER: Record<WeatherKind, { name: string; sun: number; turbidity: number; rayleigh: number; pv: number }> = {
  sunny: { name: '晴', sun: 1, turbidity: 2.5, rayleigh: 3.0, pv: 1 },
  cloudy: { name: '多云', sun: 0.35, turbidity: 12, rayleigh: 3.5, pv: 0.45 },
  rainy: { name: '雨', sun: 0.08, turbidity: 20, rayleigh: 4, pv: 0.12 },
};

/** 生成柔和的椭圆形车底接触阴影纹理（无外部文件，随 env.dispose 释放） */
function createCarShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, 128, 64);
  g.save();
  g.translate(64, 32);
  g.scale(1, 0.5);
  const grd = g.createRadialGradient(0, 0, 14, 0, 0, 60);
  grd.addColorStop(0, 'rgba(10,12,16,0.72)');
  grd.addColorStop(0.58, 'rgba(10,12,16,0.44)');
  grd.addColorStop(0.84, 'rgba(10,12,16,0.14)');
  grd.addColorStop(1, 'rgba(10,12,16,0.0)');
  g.fillStyle = grd;
  g.beginPath();
  g.arc(0, 0, 62, 0, Math.PI * 2);
  g.fill();
  g.restore();
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

/** 生成柔和的暖色地面光晕贴图（路灯、庭院灯与门廊壁灯共享 1 个 InstancedMesh，零点光源开销） */
function createWarmLightPoolTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, 128, 128);
  const grd = g.createRadialGradient(64, 64, 2, 64, 64, 62);
  grd.addColorStop(0, 'rgba(255,232,185,0.85)');
  grd.addColorStop(0.32, 'rgba(255,204,128,0.46)');
  grd.addColorStop(0.66, 'rgba(255,176,92,0.14)');
  grd.addColorStop(1, 'rgba(255,160,72,0.0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** 生成建筑外墙上下洗墙壁灯双光锥纹理（单 Draw Call InstancedMesh 覆盖四面外墙，零点光源开销） */
function createWallWashTexture(): THREE.CanvasTexture {
  const w = 128, h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, w, h);
  const img = g.createImageData(w, h);
  const data = img.data;
  for (let py = 0; py < h; py++) {
    const ny = (py / (h - 1)) * 2 - 1; // -1 (top) .. +1 (bottom)
    const ay = Math.abs(ny);
    // 中央灯体遮挡区（|ny| < 0.075）柔和退暗，上下形成经典建筑洗墙双锥光束
    const gap = THREE.MathUtils.smoothstep(ay, 0.055, 0.135);
    const vFade = Math.pow(Math.max(0, 1 - Math.max(0, ay - 0.10) / 0.90), 1.85);
    const coneHalfW = 0.14 + ay * 0.62;
    for (let px = 0; px < w; px++) {
      const nx = Math.abs((px / (w - 1)) * 2 - 1);
      const radial = Math.exp(-Math.pow(nx / coneHalfW, 2.2) * 2.1);
      const edgeSoft = 1 - THREE.MathUtils.smoothstep(nx, 0.62, 1.0);
      const coreBoost = Math.exp(-Math.pow((ay - 0.16) / 0.15, 2) - Math.pow(nx / 0.20, 2)) * 0.38;
      const a = THREE.MathUtils.clamp((gap * vFade * radial * edgeSoft + coreBoost * gap) * 0.92, 0, 1);
      const idx = (py * w + px) * 4;
      data[idx] = 255;
      data[idx + 1] = Math.round(218 + 26 * coreBoost);
      data[idx + 2] = Math.round(148 + 44 * coreBoost);
      data[idx + 3] = Math.round(a * 255);
    }
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

interface WetMaterialEntry {
  mat: THREE.MeshStandardMaterial;
  dryColor: THREE.Color;
  dryRoughness: number;
  dryEnvIntensity: number;
  wetDarken: number;
  wetRoughness: number;
  wetEnvIntensity: number;
}

/** 生成 12 骨拱形微垂遮阳伞蓬布几何体（含伞骨间自然下垂弧度与垂边裙檐） */
function createParasolCanopyGeometry(radius = 1.44, height = 0.52, ribs = 12): THREE.BufferGeometry {
  const segsAround = ribs * 2;
  const radialSteps = 6; // 0=顶心, 1..4=拱形伞面, 5=下垂裙檐
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let r = 0; r <= radialSteps; r++) {
    const isValance = r === radialSteps;
    const t = isValance ? 1.0 : r / (radialSteps - 1);
    for (let s = 0; s <= segsAround; s++) {
      const u = s / segsAround;
      const ang = u * Math.PI * 2;
      const isMidPanel = s % 2 === 1;
      // 伞骨之间布面微凹下垂，呈现自然绷紧织物轮廓
      const sag = isMidPanel && r > 0 ? Math.sin(t * Math.PI * 0.85) * 0.032 : 0;
      const rad = radius * t * (isMidPanel ? 0.986 : 1.0);
      const archY = isValance
        ? -0.105 - (isMidPanel ? 0.014 : 0)
        : height * (1 - Math.pow(t, 1.55)) - sag;
      positions.push(Math.cos(ang) * rad, archY, Math.sin(ang) * rad);
      uvs.push(u * 4, isValance ? 1.0 : t);
    }
  }

  const stride = segsAround + 1;
  for (let r = 0; r < radialSteps; r++) {
    for (let s = 0; s < segsAround; s++) {
      const a = r * stride + s;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export class Environment {
  animTime: number;
  beamPosts: THREE.Mesh<THREE.SphereGeometry, THREE.MeshStandardMaterial>[] = [];
  declare carAnchor: THREE.Group;
  carHeadlights: THREE.MeshStandardMaterial[];
  carTaillights: THREE.MeshStandardMaterial[];
  carShadowTex: THREE.CanvasTexture | null;
  dashMat: THREE.MeshStandardMaterial | null;
  envScene: THREE.Scene | null;
  envSky: Sky | null;
  envTarget: THREE.WebGLRenderTarget | null;
  declare fence: THREE.Group;
  foliageCtrl: FoliageController | null;
  grassCtrl: GrassController | null;
  group: THREE.Group;
  hdriTarget: THREE.WebGLRenderTarget | null;
  hemi: THREE.HemisphereLight;
  info: ReturnType<typeof sunDirection>;
  lampPoolMat: THREE.MeshBasicMaterial | null;
  lampPoolTex: THREE.CanvasTexture | null;
  lampPools: THREE.InstancedMesh | null;
  wallWashMat: THREE.MeshBasicMaterial | null;
  wallWashTex: THREE.CanvasTexture | null;
  wallWashPools: THREE.InstancedMesh | null;
  sconceMaterials: THREE.Material[];
  lastEnvKey: string;
  neighborsCtrl: NeighborsController | null;
  nightTarget: THREE.WebGLRenderTarget | null;
  declare pit: { x0: number; x1: number; z0: number; z1: number };
  declare pitCover: THREE.Mesh;
  pmrem: THREE.PMREMGenerator | null;
  declare rain: THREE.LineSegments;
  declare rainSpeed: Float32Array;
  declare rainTank: { group: THREE.Group; water: THREE.Mesh; lid: THREE.Mesh; level: number };
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  shadowCenter: THREE.Vector3;
  shadowHalf: number;
  shadowDirty = true;
  shadowActive = true;
  sky: Sky;
  state: { hour: number; day: number; weather: WeatherKind };
  streetLamps: THREE.MeshStandardMaterial[] = [];
  sun: THREE.DirectionalLight;
  sunDir: THREE.Vector3;
  wetTargets: WetMaterialEntry[];

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer, nav: NavWorld) {
    this.scene = scene;
    this.renderer = renderer;
    this.animTime = 0;
    this.carHeadlights = [];
    this.carTaillights = [];
    this.carShadowTex = null;
    this.dashMat = null;
    this.foliageCtrl = null;
    this.grassCtrl = null;
    this.lampPoolMat = null;
    this.lampPoolTex = null;
    this.lampPools = null;
    this.wallWashMat = null;
    this.wallWashTex = null;
    this.wallWashPools = null;
    this.sconceMaterials = [];
    this.neighborsCtrl = null;
    this.wetTargets = [];
    this.group = new THREE.Group();
    this.group.name = 'environment';
    scene.add(this.group);

    // ---- 天空盒：基于大气散射的程序化天空，太阳位置与主光源同步 ----
    this.sky = new Sky();
    this.sky.scale.setScalar(4000);
    Environment.dimSky(this.sky, 0.4);
    const u = this.sky.material.uniforms;
    u.mieCoefficient.value = 0.003;
    u.mieDirectionalG.value = 0.85;
    scene.add(this.sky);

    // ---- 主光源：太阳（平行光 + 动态收紧软阴影） ----
    this.sun = new THREE.DirectionalLight(0xfff2e0, 3.2);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = -18; sc.right = 18; sc.top = 18; sc.bottom = -18; sc.near = 1; sc.far = 130;
    this.sun.shadow.bias = -0.00035;
    this.sun.shadow.normalBias = 0.028;
    scene.add(this.sun, this.sun.target);
    this.sunDir = new THREE.Vector3(0.4, 0.8, 0.4).normalize();
    this.shadowCenter = new THREE.Vector3(0, 0, 0);
    this.shadowHalf = 18;

    // ---- 环境光：半球光（冷天光 + 暖地面反弹，避免暗部死灰） ----
    this.hemi = new THREE.HemisphereLight(0xbcd6f8, 0x6e5c47, 0.65);
    scene.add(this.hemi);

    // 环境贴图：优先使用压缩 CC0 HDRI 生成 PMREM，夜间自动切换到深蓝夜空 PMREM
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.pmrem.compileEquirectangularShader();
    this.envScene = new THREE.Scene();
    this.envSky = new Sky();
    this.envSky.scale.setScalar(100);
    Environment.dimSky(this.envSky, 0.35);
    this.envScene.add(this.envSky);
    this.envTarget = null;
    this.hdriTarget = null;
    this.nightTarget = null;
    this.lastEnvKey = '';

    scene.fog = new THREE.Fog(0xb9cde0, 115, 540);

    this.buildGround(nav);
    this.buildGarden(nav);
    this.buildHills();
    this.buildRain();
    this.isolateSharedMaterials();

    this.state = { hour: 10, day: 172, weather: 'sunny' };
    this.info = sunDirection(10, 172);
  }

  /** 异步加载打包内嵌的 CC0 HDRI（PMREM 预滤波）与室外新能源车 GLB（离线 data URL 共 <60ms） */
  async initEnvironment(): Promise<void> {
    if (!this.nightTarget) {
      // 生成与 512×256 白天 HDRI 同尺寸的深蓝夜空等距柱状纹理，使昼夜 PMREM 的 CubeUV 高度同为 512，
      // 彻底避免昼夜切换时因 envMapCubeUVHeight 变化触发全场景着色器重编译
      const w = 512, h = 256;
      const data = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y++) {
        const v = 1 - (y + 0.5) / h; // 0=南极地面, 0.5=地平线, 1=天顶
        let r: number, g: number, b: number;
        if (v >= 0.5) {
          const t = (v - 0.5) * 2; // 0=地平线 -> 1=天顶
          const k = Math.pow(t, 0.65);
          r = Math.round(THREE.MathUtils.lerp(28, 10, k));
          g = Math.round(THREE.MathUtils.lerp(42, 18, k));
          b = Math.round(THREE.MathUtils.lerp(68, 40, k));
        } else {
          const t = v * 2; // 0=地面 -> 1=地平线
          r = Math.round(THREE.MathUtils.lerp(12, 24, t));
          g = Math.round(THREE.MathUtils.lerp(14, 34, t));
          b = Math.round(THREE.MathUtils.lerp(18, 52, t));
        }
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          data[i] = r;
          data[i + 1] = g;
          data[i + 2] = b;
          data[i + 3] = 255;
        }
      }
      const nightTex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
      nightTex.colorSpace = THREE.SRGBColorSpace;
      nightTex.mapping = THREE.EquirectangularReflectionMapping;
      nightTex.needsUpdate = true;
      this.nightTarget = this.pmrem!.fromEquirectangular(nightTex);
      nightTex.dispose();
    }

    const loadHdri = async () => {
      try {
        const loader = new RGBELoader();
        loader.setDataType(THREE.HalfFloatType);
        const hdrTex = await loader.loadAsync(skyHdriUrl);
        hdrTex.mapping = THREE.EquirectangularReflectionMapping;
        const old = this.hdriTarget;
        this.hdriTarget = this.pmrem!.fromEquirectangular(hdrTex);
        hdrTex.dispose();
        old?.dispose();
        this.lastEnvKey = '';
      } catch (err) {
        console.warn('HDRI 加载失败，回退程序化天空环境贴图：', err);
      }
    };

    const loadEvCar = async () => {
      try {
        const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(evSedanUrl);
        const carModel = gltf.scene;
        const clearcoatPaint = new THREE.MeshPhysicalMaterial({
          color: 0xa8222a,
          roughness: 0.17,
          metalness: 0.64,
          clearcoat: 1.0,
          clearcoatRoughness: 0.04,
          envMapIntensity: 1.65,
        });
        const carGlass = new THREE.MeshPhysicalMaterial({
          color: 0x0b131c,
          roughness: 0.04,
          metalness: 0.10,
          ior: 1.52,
          reflectivity: 0.95,
          clearcoat: 1.0,
          clearcoatRoughness: 0.03,
          envMapIntensity: 1.75,
        });
        let paintUsed = false;
        let glassUsed = false;

        carModel.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (!mesh.isMesh) return;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          const m = mesh.material as THREE.MeshStandardMaterial;
          if (!m) return;
          if (m.name === 'EV_BodyPaint') {
            mesh.material = clearcoatPaint;
            paintUsed = true;
            m.dispose();
          } else if (m.name === 'EV_Glass') {
            mesh.material = carGlass;
            glassUsed = true;
            m.dispose();
          } else if (m.name === 'EV_Headlight') {
            m.color.setHex(0xf8fbff);
            m.emissive.setHex(0xf4f8ff);
            m.emissiveIntensity = 0.45;
            this.carHeadlights.push(m);
          } else if (m.name === 'EV_Taillight') {
            m.color.setHex(0xaa1114);
            m.emissive.setHex(0xff1e16);
            m.emissiveIntensity = 0.35;
            this.carTaillights.push(m);
          }
        });
        if (!paintUsed) clearcoatPaint.dispose();
        if (!glassUsed) carGlass.dispose();

        // 稍微收紧至与原车道尺寸完美匹配（约 4.44m × 1.94m）
        carModel.scale.setScalar(0.98);
        this.carAnchor.add(carModel);
      } catch (err) {
        console.warn('新能源车 GLB 加载失败，回退基础车体模型：', err);
        this.carAnchor.add(this.buildFallbackCar());
      }
    };

    await Promise.all([loadHdri(), loadEvCar()]);
    if (this.hdriTarget && this.nightTarget) {
      // 白天 HDRI 与深蓝夜空 PMREM 均已预滤波完成，立即释放兜底用的 PMREMGenerator 与离屏天空盒，
      // 回收常驻在显存里的 10 个内部几何体与编译管线。
      this.pmrem?.dispose();
      this.pmrem = null;
      this.envSky?.geometry?.dispose();
      this.envSky?.material?.dispose();
      this.envSky = null;
      this.envScene = null;
    }
  }

  /** 释放 PMREM、自定义室外子系统及未挂入主场景的环境资源 */
  dispose(): void {
    this.scene.environment = null;
    this.hdriTarget?.dispose();
    this.hdriTarget = null;
    this.nightTarget?.dispose();
    this.nightTarget = null;
    this.envTarget?.dispose();
    this.envTarget = null;
    this.envSky?.geometry?.dispose();
    this.envSky?.material?.dispose();
    this.envSky = null;
    this.envScene = null;
    this.pmrem?.dispose();
    this.pmrem = null;
    this.foliageCtrl?.dispose();
    this.foliageCtrl = null;
    this.grassCtrl?.dispose();
    this.grassCtrl = null;
    this.neighborsCtrl?.dispose();
    this.neighborsCtrl = null;
    this.carShadowTex?.dispose();
    this.carShadowTex = null;
    this.lampPoolTex?.dispose();
    this.lampPoolTex = null;
    this.lampPoolMat?.dispose();
    this.lampPoolMat = null;
    this.lampPools = null;
    this.wallWashTex?.dispose();
    this.wallWashTex = null;
    this.wallWashMat?.dispose();
    this.wallWashMat = null;
    this.wallWashPools = null;
    for (const m of this.sconceMaterials) m.dispose();
    this.sconceMaterials.length = 0;
    this.dashMat = null;
    this.wetTargets.length = 0;
    this.streetLamps.length = 0;
    this.carHeadlights.length = 0;
    this.carTaillights.length = 0;
  }

  /** 为室外引用的共享材质建立独立室外副本（每种材质仅克隆一次），避免与室内剖切及数字孪生透明化互相污染 */
  isolateSharedMaterials() {
    const clones = new Map<THREE.Material, THREE.Material>();
    const mapMat = (m: THREE.Material) => {
      if (!isSharedMaterial(m)) return m;
      let copy = clones.get(m);
      if (!copy) {
        copy = m.clone();
        copy.clippingPlanes = null;
        copy.name = m.name;
        clones.set(m, copy);
      }
      return copy;
    };
    this.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || !mesh.material) return;
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(mapMat) : mapMat(mesh.material);
    });

    // 登记室外可受雨浸湿的路面、铺装、露台、石材与草坪材质，实现零着色器重编译的雨天湿滑反光联动
    const wetSpecs: Record<string, { wetDarken: number; wetRoughness: number; wetEnvIntensity: number }> = {
      asphalt: { wetDarken: 0.58, wetRoughness: 0.20, wetEnvIntensity: 2.15 },
      paving: { wetDarken: 0.66, wetRoughness: 0.25, wetEnvIntensity: 1.95 },
      deck: { wetDarken: 0.64, wetRoughness: 0.28, wetEnvIntensity: 1.85 },
      stone: { wetDarken: 0.70, wetRoughness: 0.30, wetEnvIntensity: 1.65 },
    };
    const registerWet = (m: THREE.MeshStandardMaterial | null | undefined, spec: { wetDarken: number; wetRoughness: number; wetEnvIntensity: number }) => {
      if (!m) return;
      this.wetTargets.push({
        mat: m,
        dryColor: m.color.clone(),
        dryRoughness: m.roughness,
        dryEnvIntensity: m.envMapIntensity,
        ...spec,
      });
    };
    // 室外沥青路面注入世界坐标磨损车辙、微色差修补与路缘尘土暗带，消除平整塑料带感
    for (const cloned of clones.values()) {
      if (cloned.name === 'asphalt' && cloned instanceof THREE.MeshStandardMaterial) {
        cloned.onBeforeCompile = (shader) => {
          shader.vertexShader = shader.vertexShader
            .replace('#include <common>', '#include <common>\nvarying vec3 vRoadWorldPos;')
            .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoadWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
          shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', `#include <common>
              varying vec3 vRoadWorldPos;
              float roadHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
              float roadNoise(vec2 p) {
                vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
                return mix(mix(roadHash(i), roadHash(i + vec2(1.0, 0.0)), u.x), mix(roadHash(i + vec2(0.0, 1.0)), roadHash(i + vec2(1.0, 1.0)), u.x), u.y);
              }`)
            .replace('#include <map_fragment>', `#include <map_fragment>
              vec2 rwp = vRoadWorldPos.xz;
              float wear = roadNoise(rwp * 0.14) * 0.65 + roadNoise(rwp * 0.42 + vec2(3.7, 8.2)) * 0.35;
              // 主干道（x∈[-21.5,-14.5]）与南北支路车轮行驶轨迹轻微抛光变暗 + 路缘接缝微暗尘带
              float mainLane = smoothstep(-21.5, -20.9, rwp.x) * smoothstep(-14.5, -15.1, rwp.x);
              float wheelMain = (exp(-pow((rwp.x + 19.8) * 1.4, 2.0)) + exp(-pow((rwp.x + 16.2) * 1.4, 2.0))) * mainLane;
              float curbShadow = 1.0 - 0.14 * (exp(-pow((rwp.x + 21.45) * 2.8, 2.0)) + exp(-pow((rwp.x + 14.55) * 2.8, 2.0)));
              float roadTone = (0.86 + 0.24 * wear) * (1.0 - 0.09 * wheelMain) * curbShadow;
              diffuseColor.rgb *= roadTone;`);
        };
        cloned.customProgramCacheKey = () => 'outdoor-weathered-asphalt-v1';
      }
      const spec = wetSpecs[cloned.name];
      if (spec && cloned instanceof THREE.MeshStandardMaterial) registerWet(cloned, spec);
    }
    registerWet(this.dashMat, { wetDarken: 0.85, wetRoughness: 0.24, wetEnvIntensity: 1.75 });
    registerWet(this.grassCtrl?.lawnMaterial, { wetDarken: 0.82, wetRoughness: 0.54, wetEnvIntensity: 1.25 });
  }

  /** 根据雨天湿润度（0=干燥，1=暴雨湿透）纯 uniform 调整室外地面反照率、粗糙度与环境反射 */
  applyWetness(wet: number) {
    const t = THREE.MathUtils.clamp(wet, 0, 1);
    for (const w of this.wetTargets) {
      const darken = THREE.MathUtils.lerp(1, w.wetDarken, t);
      w.mat.color.copy(w.dryColor).multiplyScalar(darken);
      w.mat.roughness = THREE.MathUtils.lerp(w.dryRoughness, w.wetRoughness, t);
      w.mat.envMapIntensity = THREE.MathUtils.lerp(w.dryEnvIntensity, w.wetEnvIntensity, t);
    }
    this.neighborsCtrl?.setWetness(t);
  }

  /**
   * 天空着色器输出的亮度很高，经过 ACES 色调映射后会发白。
   * 这里在着色器编译前插入一个亮度系数，只降低天空本身的亮度，使天空保持蓝色。
   */
  static dimSky(sky: Sky, gain: number) {
    sky.material.uniforms.skyGain = { value: gain };
    sky.material.onBeforeCompile = (shader) => {
      shader.uniforms.skyGain = sky.material.uniforms.skyGain;
      shader.fragmentShader = 'uniform float skyGain;\n' + shader.fragmentShader.replace('gl_FragColor = vec4( retColor, 1.0 );', 'gl_FragColor = vec4( retColor * skyGain, 1.0 );');
    };
  }

  buildGround(nav: NavWorld) {
    const g = this.group;
    const T = RAIN_TANK, pit = { x0: T.x - 1.5, x1: T.x + 1.5, z0: T.z - 1.5, z1: T.z + 1.5 };
    this.pit = pit;

    // 去平铺双尺度宏观噪点草坪材质 + 弯曲微风草叶簇
    this.grassCtrl = buildOutdoorGrass(g, pit);
    const lawnMat = this.grassCtrl.lawnMaterial;

    // 扩展草坪至 1100m×1100m（直抵远山山脚之外，彻底消除地平线断层白缝），雨水蓄水池处挖洞
    const size = 1100;
    const shape = new THREE.Shape([
      new THREE.Vector2(-size / 2, -size / 2),
      new THREE.Vector2(size / 2, -size / 2),
      new THREE.Vector2(size / 2, size / 2),
      new THREE.Vector2(-size / 2, size / 2),
    ]);
    shape.holes.push(new THREE.Path([
      new THREE.Vector2(pit.x0, -pit.z0),
      new THREE.Vector2(pit.x0, -pit.z1),
      new THREE.Vector2(pit.x1, -pit.z1),
      new THREE.Vector2(pit.x1, -pit.z0),
    ]));
    const geo = new THREE.ShapeGeometry(shape);
    geo.rotateX(-Math.PI / 2); // 形状 y → 世界 -z
    const uv = geo.attributes.uv, pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / 3, pos.getZ(i) / 3);
    const ground = new THREE.Mesh(geo, lawnMat);
    ground.receiveShadow = true;
    ground.position.y = -0.02;
    setInfo(ground, { name: '庭院草坪', category: '室外环境', func: '透水绿地，雨水就地下渗，降低热岛效应' });
    g.add(ground);

    // 洞口上的"盖板"草皮：共享同一世界坐标去平铺草坪材质，严丝合缝，剖切时隐藏
    this.pitCover = new THREE.Mesh(new THREE.PlaneGeometry(pit.x1 - pit.x0, pit.z1 - pit.z0).rotateX(-Math.PI / 2), lawnMat);
    this.pitCover.position.set(T.x, -0.02, T.z);
    this.pitCover.userData.dynamic = true; // 剖切时单独移除草皮，不能烘入静态草地。
    this.pitCover.receiveShadow = true;
    g.add(this.pitCover);

    const flat = (x0: number, x1: number, z0: number, z1: number, m: string, y = 0) => {
      const w = x1 - x0, d = z1 - z0, x = (x0 + x1) / 2, z = (z0 + z1) / 2;
      const pg = new THREE.PlaneGeometry(w, d);
      pg.rotateX(-Math.PI / 2);
      const mesh = new THREE.Mesh(pg, mat(m));
      const u = pg.attributes.uv, ps = pg.attributes.position, t = mat(m).map?.userData.worldSize ?? 1;
      for (let i = 0; i < ps.count; i++) u.setXY(i, (ps.getX(i) + x) / t, (ps.getZ(i) + z) / t);
      mesh.position.set(x, y, z);
      mesh.receiveShadow = true;
      g.add(mesh);
      return mesh;
    };
    // 道路、路缘石、人行道（主干道延伸至 ±460m，东向南北社区支路延伸至 +320m 顺滑没入远雾）
    flat(-21.5, -14.5, -460, 460, 'asphalt', -0.005);
    // 西侧主路缘石与人行道（通长连续）
    g.add(box(0.2, 0.12, 920, 'stone', -21.6, -0.02, 0, { cast: false }));
    flat(-25.5, -21.7, -460, 460, 'paving', 0.003);

    // 东侧主路缘石与人行道在北支路 [-17.5, -13.0] 与南支路 [13.5, 18.5] T 型路口处自然断开衔接
    const addCurbZ = (x: number, z0: number, z1: number) => {
      g.add(box(0.2, 0.12, z1 - z0, 'stone', x, -0.02, (z0 + z1) / 2, { cast: false }));
    };
    const addCurbX = (x0: number, x1: number, z: number) => {
      g.add(box(x1 - x0, 0.12, 0.18, 'stone', (x0 + x1) / 2, -0.02, z, { cast: false }));
    };
    addCurbZ(-14.4, -460, -17.5);
    addCurbZ(-14.4, -13.0, 13.5);
    addCurbZ(-14.4, 18.5, 460);
    flat(-14.3, -13.1, -460, -17.68, 'paving', 0.003);
    flat(-14.3, -13.1, -12.82, 13.32, 'paving', 0.003);
    flat(-14.3, -13.1, 18.68, 460, 'paving', 0.003);

    // 北支路：z ∈ [-17.5, -13.0]，衔接主屋后门与北侧两栋邻居住宅（y=-0.005 不影响入侵路径）
    flat(-14.5, 320, -17.5, -13.0, 'asphalt', -0.005);
    addCurbX(-14.3, 320, -17.59);
    addCurbX(-14.3, 320, -12.91);
    flat(-13.1, 320, -18.68, -17.68, 'paving', 0.003);
    flat(-13.1, 320, -12.82, -11.82, 'paving', 0.003);

    // 南支路：z ∈ [13.5, 18.5]，衔接东南与东侧邻居住宅
    flat(-14.5, 320, 13.5, 18.5, 'asphalt', -0.005);
    addCurbX(-14.3, 320, 13.41);
    addCurbX(-14.3, 320, 18.59);
    flat(-13.1, 320, 12.22, 13.32, 'paving', 0.003);
    flat(-13.1, 320, 18.68, 19.78, 'paving', 0.003);

    // 主干道与南北支路虚线标线合并进同一个 InstancedMesh（0 额外 Draw Call）
    const dashGeo = new THREE.PlaneGeometry(0.15, 2.5); dashGeo.rotateX(-Math.PI / 2);
    const mainDashCount = 96;
    const branchDashCount = 42;
    this.dashMat = new THREE.MeshStandardMaterial({ color: 0xf2f2e8, roughness: 0.8 });
    const dashes = new THREE.InstancedMesh(
      dashGeo,
      this.dashMat,
      mainDashCount + branchDashCount * 2,
    );
    const m4 = new THREE.Matrix4();
    const rotDashY = new THREE.Matrix4().makeRotationY(Math.PI / 2);
    let dIdx = 0;
    for (let i = 0; i < mainDashCount; i++) {
      dashes.setMatrixAt(dIdx++, m4.makeTranslation(-18, 0.002, -285 + i * 6));
    }
    for (const bz of [-15.25, 16.0]) {
      for (let i = 0; i < branchDashCount; i++) {
        m4.copy(rotDashY).setPosition(-10.5 + i * 6, 0.002, bz);
        dashes.setMatrixAt(dIdx++, m4);
      }
    }
    dashes.instanceMatrix.needsUpdate = true;
    g.add(dashes);

    // 入户无障碍通道、车道、南露台、北后门小路（顺接北支路南侧人行道）
    setInfo(flat(ACCESS_PATH.x0, ACCESS_PATH.x1, ACCESS_PATH.z0, ACCESS_PATH.z1, 'paving', 0.004), { name: '无障碍入户通道', category: '适老无障碍', func: '宽 2.6m，坡度 < 1:20，与南露台及室内地面无高差，轮椅可直接进入南主入户门', maintain: '防滑铺装，状态良好' });
    setInfo(flat(DRIVEWAY.x0, DRIVEWAY.x1, DRIVEWAY.z0, DRIVEWAY.z1, 'paving', 0.005), { name: '车道与停车位', category: '室外环境', func: '透水砖铺装，配家用充电桩' });
    setInfo(flat(PATIO.x0, PATIO.x1, PATIO.z0, PATIO.z1, 'deck', 0.006), { name: '南向露台与门廊', category: '室外环境', func: '客厅与南主入户门延伸空间，也是南向双安全出口的室外集合区域' });
    flat(BACK_PATH.x0, BACK_PATH.x1, BACK_PATH.z0, BACK_PATH.z1, 'paving', 0.004);
    // 露台到蓄水池的汀步
    for (let i = 0; i < 4; i++) { const st = cylinder(0.3, 0.3, 0.03, 'stone', 4.0 + i * 1.6, 0, 7.6 + Math.sin(i) * 0.3, 16); st.receiveShadow = true; g.add(st); }
    this.buildRainTank();
  }

  // 地下雨水蓄水池：剖切显示时可以看到池体、水位和连接管
  buildRainTank() {
    const T = RAIN_TANK, p = this.pit;
    const tank = new THREE.Group();
    const soil = new THREE.MeshStandardMaterial({ color: 0x6b4f36, roughness: 1, side: THREE.DoubleSide });
    const depth = T.depth + 0.6;
    const walls = [
      [p.x1 - p.x0, depth, 0.02, T.x, -depth, p.z0], [p.x1 - p.x0, depth, 0.02, T.x, -depth, p.z1],
      [0.02, depth, p.z1 - p.z0, p.x0, -depth, T.z], [0.02, depth, p.z1 - p.z0, p.x1, -depth, T.z],
    ];
    for (const [w, h, d, x, y, z] of walls) tank.add(box(w, h, d, soil, x, y, z, { cast: false }));
    tank.add(box(p.x1 - p.x0, 0.02, p.z1 - p.z0, soil, T.x, -depth, T.z, { cast: false }));
    const shellMat = new THREE.MeshStandardMaterial({ color: 0xa9a59c, roughness: 0.9, side: THREE.DoubleSide });
    const shell = new THREE.Mesh(new THREE.CylinderGeometry(T.r, T.r, T.depth, 32, 1, true, Math.PI * 0.75, Math.PI * 1.5), shellMat);
    shell.position.set(T.x, -0.3 - T.depth / 2, T.z);
    tank.add(shell);
    tank.add(cylinder(T.r, T.r, 0.08, shellMat, T.x, -0.3 - T.depth - 0.08, T.z, 32));
    const water = new THREE.Mesh(new THREE.CylinderGeometry(T.r - 0.05, T.r - 0.05, 1, 32), new THREE.MeshStandardMaterial({ color: 0x3d8fc6, roughness: 0.1, transparent: true, opacity: 0.75 }));
    water.position.set(T.x, -0.3 - T.depth, T.z);
    water.userData.dynamic = true;
    tank.add(water);
    const lid = cylinder(0.35, 0.35, 0.05, 'darkMetal', T.x, -0.01, T.z, 20);
    this.group.add(lid);
    setInfo(lid, { name: '雨水蓄水池检修口', category: '绿色低碳', func: '地下 8m³ 蓄水池：屋面雨水经过滤后储存，用于庭院灌溉和冲厕' });
    tank.add(box(0.1, 0.1, 1.5, 'darkMetal', T.x - 0.9, -0.45, T.z - 1.4, { cast: false }));
    tank.add(box(0.3, 0.35, 0.3, 'red', T.x + 0.4, -0.3 - T.depth, T.z + 0.4));
    tank.visible = false;
    this.group.add(tank);
    this.rainTank = { group: tank, water, lid, level: 0.35 };
    this.setTankLevel(0.35);
  }

  /** 蓄水池水位 0~1 */
  setTankLevel(v: number) {
    const T = RAIN_TANK, w = this.rainTank.water;
    this.rainTank.level = v;
    const h = Math.max(0.02, v * (T.depth - 0.1));
    w.scale.y = h;
    w.position.y = -0.3 - T.depth + h / 2;
  }

  getTankLevel() { return this.rainTank.level; }

  /** 剖切显示地下蓄水池 */
  showTankSection(on: boolean) {
    this.rainTank.group.visible = on;
    this.pitCover.visible = !on;
    this.rainTank.lid.visible = !on;
  }

  isTankSectionVisible() { return this.rainTank.group.visible; }

  /** 围栏红外对射报警：探测器指示灯变亮 */
  setPerimeterAlert(active: boolean) {
    for (const led of this.beamPosts) led.material.emissiveIntensity = active ? 4 : 1;
  }

  /** 功能页附加的室外小品（如电网接入电杆），随室外图层一起显示和隐藏 */
  addProp(...objects: THREE.Object3D[]) { this.group.add(...objects); }

  buildGarden(nav: NavWorld) {
    const g = this.group;
    const block = (x0: number, x1: number, z0: number, z1: number) => nav?.blockRect(0, x0, x1, z0, z1);

    // ---- 现代建筑院墙（石材矮墙基座 + 石材压顶砖柱 + 深炭黑铝框暖胡桃木横格栅），告别尖刺木棍篱笆 ----
    const baseStoneMat = mat('plinth');
    const capStoneMat = mat('stone');
    const frameMetalMat = mat('darkMetal');
    const slatWoodMat = mat('woodDark');
    const fence = new THREE.Group();
    const addFence = (x0: number, z0: number, x1: number, z1: number) => {
      const len = Math.hypot(x1 - x0, z1 - z0);
      if (len < 0.2) return;
      const alongX = z0 === z1;
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      // 1. 底部 0.34m 实心石材矮墙 + 浅石压顶
      fence.add(box(alongX ? len : 0.16, 0.34, alongX ? 0.16 : len, baseStoneMat, cx, 0, cz));
      fence.add(box(alongX ? len + 0.04 : 0.21, 0.045, alongX ? 0.21 : len + 0.04, capStoneMat, cx, 0.34, cz, { cast: false }));
      // 2. 上部金属框 + 5 道横向暖胡桃木建筑格栅
      for (const gy of [0.44, 0.57, 0.70, 0.83, 0.96]) {
        fence.add(box(alongX ? len : 0.045, 0.078, alongX ? 0.045 : len, slatWoodMat, cx, gy, cz));
      }
      fence.add(box(alongX ? len : 0.055, 0.036, alongX ? 0.055 : len, frameMetalMat, cx, 1.07, cz, { cast: false }));
      // 3. 分段厚实砖柱与柱帽（约每 3.2m 一根，两端必设）
      const spans = Math.max(1, Math.round(len / 3.2));
      for (let i = 0; i <= spans; i++) {
        const t = i / spans;
        const px = x0 + (x1 - x0) * t;
        const pz = z0 + (z1 - z0) * t;
        fence.add(box(0.24, 1.12, 0.24, baseStoneMat, px, 0, pz));
        fence.add(box(0.29, 0.05, 0.29, capStoneMat, px, 1.12, pz, { cast: false }));
      }
      block(Math.min(x0, x1) - 0.1, Math.max(x0, x1) + 0.1, Math.min(z0, z1) - 0.1, Math.max(z0, z1) + 0.1);
    };
    const F = YARD_FENCE;
    addFence(F.x0, F.z0, BACK_PATH.x0 - 0.1, F.z0);
    addFence(BACK_PATH.x1 + 0.1, F.z0, F.x1, F.z0);
    addFence(F.x0, F.z1, F.x1, F.z1);
    addFence(F.x1, F.z0, F.x1, -1.0);
    addFence(F.x1, 0.6, F.x1, F.z1);
    addFence(F.x0, F.z0, F.x0, DRIVEWAY.z0 - 0.2);
    addFence(F.x0, DRIVEWAY.z1 + 0.2, F.x0, ACCESS_PATH.z0 - 0.1);
    addFence(F.x0, ACCESS_PATH.z1 + 0.1, F.x0, F.z1);
    setInfo(fence, { name: '庭院围墙与格栅', category: '安全 / 室外环境', func: '石材矮墙基座配深灰金属框暖木横格栅，高 1.15m；四角设红外对射探测器，离家布防时检测翻越入侵' });
    g.add(fence);
    this.fence = fence;

    // 红外对射探测器（围栏四角的小立柱）
    this.beamPosts = [];
    for (const [x, z] of [[F.x0, F.z0], [F.x1, F.z0], [F.x1, F.z1], [F.x0, F.z1]]) {
      const p = box(0.12, 1.3, 0.12, 'darkMetal', x, 0, z);
      const led = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 6), new THREE.MeshStandardMaterial({ color: 0x220000, emissive: 0xff2020, emissiveIntensity: 1 }));
      led.position.set(x, 1.25, z);
      g.add(p, led);
      this.beamPosts.push(led);
    }

    // ---- 程序化分枝树木（香樟 + 罗汉松）、多层灌木丛与石材压顶自然花坛 ----
    this.foliageCtrl = buildOutdoorFoliage(g, nav);

    // ---- 精细露台休闲桌椅与 12 骨遮阳伞 ----
    this.buildPatioSet(g, block);

    // ---- 新能源汽车锚点（停在车道上，高细节流线 GLB 在 initEnvironment 独立异步加载） ----
    this.carAnchor = new THREE.Group();
    this.carAnchor.position.set((DRIVEWAY.x0 + DRIVEWAY.x1) / 2 - 0.05, 0, (DRIVEWAY.z0 + DRIVEWAY.z1) / 2);
    setInfo(this.carAnchor, {
      name: '新能源汽车',
      category: '绿色低碳',
      func: '纯电动汽车，停在车道上时由家用充电桩充电，可优先使用光伏余电',
      data: { 电池: '60 kWh' },
    });
    // 车底柔和接触影贴片（增强轮胎与车道铺装的贴地重量感）
    this.carShadowTex = createCarShadowTexture();
    const carShadowMat = new THREE.MeshBasicMaterial({
      map: this.carShadowTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    const carShadow = new THREE.Mesh(new THREE.PlaneGeometry(4.85, 2.25).rotateX(-Math.PI / 2), carShadowMat);
    carShadow.position.set(0, 0.012, 0);
    carShadow.userData.noPick = true;
    this.carAnchor.add(carShadow);
    g.add(this.carAnchor);
    block(DRIVEWAY.x0 + 0.7, DRIVEWAY.x1 - 0.8, DRIVEWAY.z0 + 0.3, DRIVEWAY.z1 - 0.3);

    // ---- 路灯、庭院灯、主屋门廊壁灯与单 Draw Call 地面暖光晕 ----
    this.streetLamps = [];
    const poolSpecs: [number, number, number][] = []; // [x, z, diameter]
    for (let z = -40; z <= 40; z += 16) {
      g.add(cylinder(0.06, 0.08, 5, 'darkMetal', -14.0, 0, z, 8), box(0.6, 0.12, 0.25, 'darkMetal', -14.3, 5, z));
      const lampMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffe2a8, emissiveIntensity: 0 });
      g.add(box(0.4, 0.03, 0.18, lampMat, -14.3, 4.98, z));
      this.streetLamps.push(lampMat);
      poolSpecs.push([-15.0, z, 8.6]);
    }
    // 社区南北支路路灯（共享一套发光材质）
    const branchLampMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffe2a8, emissiveIntensity: 0 });
    this.streetLamps.push(branchLampMat);
    for (const [lx, lz, armDir] of [[6, -12.3, -1], [28, -12.3, -1], [4, 12.8, 1], [26, 12.8, 1]] as [number, number, number][]) {
      g.add(cylinder(0.055, 0.075, 4.6, 'darkMetal', lx, 0, lz, 8));
      g.add(box(0.24, 0.11, 0.56, 'darkMetal', lx, 4.6, lz + armDir * 0.28));
      g.add(box(0.18, 0.03, 0.38, branchLampMat, lx, 4.58, lz + armDir * 0.28));
      poolSpecs.push([lx, lz + armDir * 1.1, 7.6]);
    }
    for (const [x, z] of [[-12.2, -1.6], [-10, -1.6], [-12.2, 1.2], [-10, 1.2], [9.8, 0.7], [11.8, 0.7]]) {
      g.add(cylinder(0.05, 0.05, 0.6, 'darkMetal', x, 0, z, 8));
      const m = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffd9a0, emissiveIntensity: 0 });
      g.add(cylinder(0.08, 0.08, 0.1, m, x, 0.6, z, 12));
      this.streetLamps.push(m);
      poolSpecs.push([x, z, 3.5]);
    }
    // 主屋四面外墙极简建筑上下洗墙壁灯（覆盖关键墙垛与主次入口，复用自发光 + 单 Draw Call 洗墙光晕，黄昏/夜间自动渐亮）
    const entryDoor = openingById('door-entry');
    const livingDoor = openingById('door-living');
    const backDoor = openingById('door-back');
    const sconceGlowMat = new THREE.MeshStandardMaterial({
      color: 0xfff3dc,
      emissive: 0xffcb78,
      emissiveIntensity: 0,
      roughness: 0.28,
      clippingPlanes: [sectionPlane],
    });
    const sconceDarkMat = mat('darkMetal').clone();
    sconceDarkMat.clippingPlanes = [sectionPlane];
    const sconceChampagneMat = mat('champagneMetal').clone();
    sconceChampagneMat.clippingPlanes = [sectionPlane];
    this.sconceMaterials.push(sconceGlowMat, sconceDarkMat, sconceChampagneMat);
    this.streetLamps.push(sconceGlowMat);

    type FacadeSide = '+z' | '-z' | '+x' | '-x';
    interface WallSconceSpec {
      x: number;
      y: number;
      z: number;
      side: FacadeSide;
      washW: number;
      washH: number;
    }
    const southFace = EXT.z1 + WALL_T / 2;
    const northFace = EXT.z0 - WALL_T / 2;
    const eastFace = EXT.x1 + WALL_T / 2;
    const westFace = EXT.x0 - WALL_T / 2;

    const wallSconces: WallSconceSpec[] = [
      // 南立面一层关键墙垛（西角垛、落地门与窗间垛、入户门两侧、东角垛）
      { x: -6.92, y: 1.90, z: southFace, side: '+z', washW: 1.05, washH: 2.15 },
      { x: -2.90, y: 1.90, z: southFace, side: '+z', washW: 0.92, washH: 2.10 },
      { x: entryDoor.opening.a - 0.38, y: 1.90, z: southFace, side: '+z', washW: 1.02, washH: 2.15 },
      { x: entryDoor.opening.b + 0.65, y: 1.90, z: southFace, side: '+z', washW: 1.02, washH: 2.15 },
      { x: 6.84, y: 1.90, z: southFace, side: '+z', washW: 1.05, washH: 2.15 },
      // 南立面二层阳台两侧对称墙垛
      { x: -3.55, y: 4.82, z: southFace, side: '+z', washW: 1.10, washH: 2.25 },
      { x: 3.55, y: 4.82, z: southFace, side: '+z', washW: 1.10, washH: 2.25 },
      // 北立面一层与二层关键墙垛（呼应后门与主立面节奏）
      { x: -6.78, y: 1.90, z: northFace, side: '-z', washW: 1.02, washH: 2.10 },
      { x: -3.15, y: 1.90, z: northFace, side: '-z', washW: 1.08, washH: 2.15 },
      { x: backDoor.opening.a - 0.42, y: 1.90, z: northFace, side: '-z', washW: 0.98, washH: 2.10 },
      { x: backDoor.opening.b + 0.48, y: 1.90, z: northFace, side: '-z', washW: 0.98, washH: 2.10 },
      { x: -3.15, y: 4.82, z: northFace, side: '-z', washW: 1.08, washH: 2.20 },
      { x: 3.60, y: 4.82, z: northFace, side: '-z', washW: 1.08, washH: 2.20 },
      // 西立面一层与二层对称窗间垛
      { x: westFace, y: 1.90, z: -1.50, side: '-x', washW: 1.04, washH: 2.10 },
      { x: westFace, y: 1.90, z: 1.15, side: '-x', washW: 1.00, washH: 2.10 },
      { x: westFace, y: 4.82, z: -1.50, side: '-x', washW: 1.04, washH: 2.20 },
      { x: westFace, y: 4.82, z: 1.25, side: '-x', washW: 1.04, washH: 2.20 },
      // 东立面一层与二层对称窗间垛
      { x: eastFace, y: 1.90, z: -1.05, side: '+x', washW: 0.96, washH: 2.10 },
      { x: eastFace, y: 1.90, z: 1.55, side: '+x', washW: 1.00, washH: 2.10 },
      { x: eastFace, y: 4.82, z: -1.50, side: '+x', washW: 1.04, washH: 2.20 },
      { x: eastFace, y: 4.82, z: 1.25, side: '+x', washW: 1.04, washH: 2.20 },
    ];

    const addWallWashSconce = (s: WallSconceSpec) => {
      const sg = new THREE.Group();
      sg.position.set(s.x, s.y, s.z);
      if (s.side === '-z') sg.rotation.y = Math.PI;
      else if (s.side === '+x') sg.rotation.y = Math.PI / 2;
      else if (s.side === '-x') sg.rotation.y = -Math.PI / 2;
      // 极简现代上下洗墙建筑壁灯：暗炭壁挂底座 + 纤细金属棱柱灯体 + 香槟金中腰饰环 + 上下自发光透镜（均随剖切平面隐藏）
      const backplate = box(0.068, 0.18, 0.016, sconceDarkMat, 0, -0.09, 0.008, { cast: false });
      const housing = box(0.074, 0.24, 0.064, sconceDarkMat, 0, -0.12, 0.044, { cast: false });
      const accent = box(0.078, 0.018, 0.068, sconceChampagneMat, 0, -0.009, 0.044, { cast: false });
      const topLens = box(0.060, 0.012, 0.048, sconceGlowMat, 0, 0.118, 0.045, { cast: false });
      const botLens = box(0.060, 0.012, 0.048, sconceGlowMat, 0, -0.130, 0.045, { cast: false });
      const frontSlit = box(0.014, 0.16, 0.006, sconceGlowMat, 0, -0.08, 0.078, { cast: false });
      for (const m of [backplate, housing, accent, topLens, botLens, frontSlit]) m.userData.noPick = true;
      sg.add(backplate, housing, accent, topLens, botLens, frontSlit);
      g.add(sg);
    };
    for (const s of wallSconces) addWallWashSconce(s);

    // 单 Draw Call 外墙上下洗墙双光锥 InstancedMesh（贴外墙前 12mm，黄昏与夜间平滑渐亮）
    this.wallWashTex = createWallWashTexture();
    this.wallWashMat = new THREE.MeshBasicMaterial({
      map: this.wallWashTex,
      color: 0xffd28e,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      clippingPlanes: [sectionPlane],
    });
    const washGeo = new THREE.PlaneGeometry(1, 1);
    const washMesh = new THREE.InstancedMesh(washGeo, this.wallWashMat, wallSconces.length);
    const washMat4 = new THREE.Matrix4();
    const washPos = new THREE.Vector3();
    const washQuat = new THREE.Quaternion();
    const washScale = new THREE.Vector3();
    const yAxis = new THREE.Vector3(0, 1, 0);
    wallSconces.forEach((s, i) => {
      const off = 0.014;
      if (s.side === '+z') {
        washPos.set(s.x, s.y, s.z + off);
        washQuat.setFromAxisAngle(yAxis, 0);
      } else if (s.side === '-z') {
        washPos.set(s.x, s.y, s.z - off);
        washQuat.setFromAxisAngle(yAxis, Math.PI);
      } else if (s.side === '+x') {
        washPos.set(s.x + off, s.y, s.z);
        washQuat.setFromAxisAngle(yAxis, Math.PI / 2);
      } else {
        washPos.set(s.x - off, s.y, s.z);
        washQuat.setFromAxisAngle(yAxis, -Math.PI / 2);
      }
      washScale.set(s.washW, s.washH, 1);
      washMat4.compose(washPos, washQuat, washScale);
      washMesh.setMatrixAt(i, washMat4);
    });
    washMesh.instanceMatrix.needsUpdate = true;
    washMesh.visible = false;
    washMesh.userData.noPick = true;
    washMesh.userData.dynamic = true;
    washMesh.renderOrder = 2;
    g.add(washMesh);
    this.wallWashPools = washMesh;

    poolSpecs.push([entryDoor.mid, EXT.z1 + 1.35, 4.8]);
    poolSpecs.push([livingDoor.mid, EXT.z1 + 1.55, 5.4]);
    poolSpecs.push([backDoor.mid, EXT.z0 - 1.05, 3.8]);

    this.lampPoolTex = createWarmLightPoolTexture();
    this.lampPoolMat = new THREE.MeshBasicMaterial({
      map: this.lampPoolTex,
      color: 0xffd596,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const poolGeo = new THREE.PlaneGeometry(1, 1);
    poolGeo.rotateX(-Math.PI / 2);
    const poolMesh = new THREE.InstancedMesh(poolGeo, this.lampPoolMat, poolSpecs.length);
    const poolMat4 = new THREE.Matrix4();
    const poolPos = new THREE.Vector3();
    const poolQuat = new THREE.Quaternion();
    const poolScale = new THREE.Vector3();
    poolSpecs.forEach(([px, pz, dia], i) => {
      poolPos.set(px, 0.018, pz);
      poolScale.set(dia, 1, dia);
      poolMat4.compose(poolPos, poolQuat, poolScale);
      poolMesh.setMatrixAt(i, poolMat4);
    });
    poolMesh.instanceMatrix.needsUpdate = true;
    poolMesh.visible = false;
    poolMesh.userData.noPick = true;
    poolMesh.userData.dynamic = true;
    poolMesh.renderOrder = 1;
    g.add(poolMesh);
    this.lampPools = poolMesh;

    // ---- 邻居住宅（真实坡屋顶/阳台/外墙轮廓 + Interior Mapping 视差窗） ----
    this.neighborsCtrl = buildNeighborHouses(g);
  }

  /** 露台休闲桌椅与 12 骨拱形遮阳伞（保留原位置与导航占地） */
  buildPatioSet(g: THREE.Group, block: (x0: number, x1: number, z0: number, z1: number) => void) {
    const tx = PATIO.tableX, tz = PATIO.tableZ;
    const patio = new THREE.Group();
    patio.position.set(tx, 0.006, tz);

    const metalMat = mat('darkMetal');
    const woodMat = mat('woodLight');
    const cushionMat = mat('fabricBeige');

    // 1. 铸铁加厚配重底座 + 细金属中柱 + 实木条拼圆形茶桌
    patio.add(cylinder(0.25, 0.28, 0.045, metalMat, 0, 0, 0, 20));
    patio.add(cylinder(0.036, 0.042, 0.71, metalMat, 0, 0.04, 0, 12));
    // 桌底十字支撑臂
    patio.add(box(0.74, 0.028, 0.032, metalMat, 0, 0.69, 0, { cast: false }));
    patio.add(box(0.032, 0.028, 0.74, metalMat, 0, 0.69, 0, { cast: false }));
    // 圆桌外框环 + 9 根带缝隙防腐木条拼接桌面
    patio.add(cylinder(0.52, 0.52, 0.036, woodMat, 0, 0.71, 0, 28));
    for (let i = -3; i <= 3; i++) {
      const zOff = i * 0.132;
      const chord = Math.sqrt(Math.max(0.04, 0.50 * 0.50 - zOff * zOff)) * 1.92;
      patio.add(box(chord, 0.012, 0.112, woodMat, 0, 0.742, zOff, { cast: false }));
    }
    patio.add(cylinder(0.052, 0.052, 0.022, 'metal', 0, 0.746, 0, 14));

    // 2. 两把带扶手、微仰实木靠背与软包的户外休闲椅（朝向圆桌围坐，并略微朝南偏转面向庭院采光）
    for (const side of [-1, 1]) {
      const chair = new THREE.Group();
      chair.position.set(side * 0.92, 0, -0.06);
      // 椅子局部正面为 -Z，左椅 (-1) 绕 Y 转 -106° 朝东偏南面向桌心，右椅 (+1) 转 +106° 朝西偏南面向桌心
      chair.rotation.y = side * (Math.PI * 0.59);
      // 四条细金属腿 + 坐垫下框架
      for (const [lx, lz] of [[-0.24, -0.23], [0.24, -0.23], [-0.24, 0.23], [0.24, 0.23]]) {
        chair.add(cylinder(0.016, 0.014, 0.42, metalMat, lx, 0, lz, 8));
      }
      chair.add(box(0.50, 0.035, 0.48, metalMat, 0, 0.39, 0));
      // 柔和圆角布艺坐垫与微倾斜靠背软包
      chair.add(box(0.48, 0.075, 0.46, cushionMat, 0, 0.42, -0.01, { rounded: 0.032 }));
      const backFrame = new THREE.Group();
      backFrame.position.set(0, 0.42, 0.22);
      backFrame.rotation.x = 0.16;
      for (const sx of [-0.235, 0.235]) backFrame.add(box(0.032, 0.48, 0.032, metalMat, sx, 0, 0));
      for (let sl = 0; sl < 3; sl++) backFrame.add(box(0.46, 0.095, 0.024, woodMat, 0, 0.10 + sl * 0.125, 0.01));
      backFrame.add(box(0.44, 0.32, 0.065, cushionMat, 0, 0.08, -0.045, { rounded: 0.03 }));
      chair.add(backFrame);
      // 两侧实木扶手
      for (const sx of [-0.245, 0.245]) {
        chair.add(cylinder(0.014, 0.014, 0.20, metalMat, sx, 0.41, -0.18, 8));
        chair.add(box(0.052, 0.028, 0.48, woodMat, sx, 0.60, 0.03, { rounded: 0.01 }));
      }
      patio.add(chair);
    }

    // 3. 12 骨拱形微垂遮阳伞（伞杆 + 摇柄盒 + 下滑槽 + 12 根可见伞骨与斜撑 + 顶饰帽）
    const ribs = 12;
    const canopyR = 1.44;
    const canopyH = 0.50;
    const canopyBaseY = 2.48;
    patio.add(cylinder(0.022, 0.024, 2.32, metalMat, 0, 0.72, 0, 10));
    patio.add(box(0.07, 0.11, 0.07, metalMat, 0.03, 1.52, 0, { cast: false }));
    patio.add(cylinder(0.048, 0.048, 0.07, metalMat, 0, 2.26, 0, 12)); // 下滑动伞骨套环
    patio.add(cylinder(0.042, 0.055, 0.08, metalMat, 0, canopyBaseY + canopyH, 0, 12)); // 顶部装饰帽

    // 12 根辐射伞骨 + 斜撑（仰视与平视可见精细骨架）
    const ribGeo = new THREE.BoxGeometry(0.016, 0.018, canopyR);
    const strutGeo = new THREE.BoxGeometry(0.012, 0.014, 0.68);
    for (let i = 0; i < ribs; i++) {
      const ang = (i / ribs) * Math.PI * 2;
      const rib = new THREE.Mesh(ribGeo, metalMat);
      rib.position.set(Math.cos(ang) * canopyR * 0.49, canopyBaseY + canopyH * 0.48, Math.sin(ang) * canopyR * 0.49);
      rib.rotation.set(0, -ang + Math.PI / 2, 0);
      rib.rotateX(Math.atan2(canopyH, canopyR));
      patio.add(rib);

      const strut = new THREE.Mesh(strutGeo, metalMat);
      strut.position.set(Math.cos(ang) * 0.30, 2.47, Math.sin(ang) * 0.30);
      strut.rotation.set(0, -ang + Math.PI / 2, 0);
      strut.rotateX(-0.56);
      patio.add(strut);
    }

    const canopyGeo = createParasolCanopyGeometry(canopyR, canopyH, ribs);
    const canopyMat = new THREE.MeshStandardMaterial({
      color: 0xeee7d7,
      roughness: 0.90,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });
    const canopy = new THREE.Mesh(canopyGeo, canopyMat);
    canopy.position.set(0, canopyBaseY, 0);
    canopy.castShadow = true;
    canopy.receiveShadow = true;
    patio.add(canopy);

    setInfo(patio, { name: '露台休闲桌椅与遮阳伞', category: '室外环境', func: '南向防腐木露台户外休闲区，配实木格栅桌椅与 12 骨防晒遮阳伞' });
    g.add(patio);
    block(tx - 1.2, tx + 1.2, tz - 0.4, tz + 0.5);
  }

  /** GLB 加载异常时的兜底简化车型 */
  buildFallbackCar() {
    const g = new THREE.Group();
    const paint = mat('carPaint');
    g.add(box(4.4, 0.62, 1.8, paint, 0, 0.28, 0, { rounded: 0.18 }));
    g.add(box(2.3, 0.55, 1.6, mat('glass'), -0.2, 0.84, 0, { rounded: 0.2, cast: false }));
    g.add(box(2.2, 0.06, 1.55, paint, -0.2, 1.36, 0, { rounded: 0.03 }));
    for (const [x, z] of [[1.35, 0.82], [-1.35, 0.82], [1.35, -0.82], [-1.35, -0.82]]) {
      const w = cylinder(0.33, 0.33, 0.24, 'tyre', 0, 0, 0, 20);
      w.rotation.x = Math.PI / 2;
      w.position.set(x, 0.33, z);
      g.add(w);
    }
    return g;
  }

  /** 双层渐变起伏山脉：近景林地丘陵 + 远景青灰山脊，带垂直顶点色渐变与空气透视层次 */
  buildHills() {
    const buildMountainRing = (
      segs: number,
      innerR: number,
      outerR: number,
      heightFn: (a: number) => number,
      baseHex: number,
      peakHex: number,
    ) => {
      const baseC = new THREE.Color(baseHex);
      const peakC = new THREE.Color(peakHex);
      const tmpC = new THREE.Color();
      const pos: number[] = [];
      const col: number[] = [];
      const idx: number[] = [];

      // 3 圈顶点：山脚内缘(y=-2.5) → 山脊线(y=h) → 山背外缘(y=-3.0)，保证体积扎实无穿帮
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        const h = heightFn(a);
        const midR = (innerR + outerR) * 0.5;
        const tPeak = THREE.MathUtils.clamp((h - 14) / 68, 0, 1);

        // 内坡脚
        pos.push(ca * innerR, -2.5, sa * innerR);
        col.push(baseC.r, baseC.g, baseC.b);

        // 山脊顶
        pos.push(ca * midR, h, sa * midR);
        tmpC.copy(baseC).lerp(peakC, 0.45 + 0.55 * tPeak);
        col.push(tmpC.r, tmpC.g, tmpC.b);

        // 外坡脚
        pos.push(ca * outerR, -3.0, sa * outerR);
        col.push(peakC.r * 0.9, peakC.g * 0.9, peakC.b * 0.9);

        if (i < segs) {
          const b = i * 3;
          const n = b + 3;
          idx.push(b, n, b + 1, b + 1, n, n + 1);
          idx.push(b + 1, n + 1, b + 2, b + 2, n + 1, n + 2);
        }
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(
        geo,
        new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 1.0,
          metalness: 0.0,
          side: THREE.DoubleSide,
        }),
      );
      // 保留顶点色，避免被 mergeStatic 剥离 color 属性
      mesh.userData.dynamic = true;
      mesh.userData.noPick = true;
      this.group.add(mesh);
    };

    // 第一层：中景起伏绿丘（R=235..310m，柔和草木橄榄绿向苍翠松岭过渡）
    buildMountainRing(
      160,
      235,
      315,
      (a) =>
        16 +
        11 * Math.sin(a * 3.0 + 0.4) +
        7.5 * Math.sin(a * 7.0 + 1.3) +
        4.5 * Math.cos(a * 11.0 - 0.7) +
        2.5 * Math.sin(a * 19.0 + 2.1),
      0x506944,
      0x688068,
    );

    // 第二层：远景连绵青黛山脉（R=385..495m，空气透视偏冷雾蓝灰，自然融入地平线雾效）
    buildMountainRing(
      180,
      385,
      500,
      (a) =>
        38 +
        22 * Math.sin(a * 2.0 + 1.8) +
        14 * Math.sin(a * 5.0 - 0.6) +
        8.5 * Math.cos(a * 9.0 + 2.4) +
        5.0 * Math.sin(a * 15.0 + 0.9),
      0x677e7e,
      0x869db2,
    );
  }

  // 雨：大量短线段组成的粒子，下雨天显示
  buildRain() {
    const n = 4000;
    const pos = new Float32Array(n * 6);
    this.rainSpeed = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (Math.random() - 0.5) * 60, y = Math.random() * 25, z = (Math.random() - 0.5) * 60;
      pos.set([x, y, z, x + 0.03, y - 0.45, z], i * 6);
      this.rainSpeed[i] = 14 + Math.random() * 6;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.rain = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0xaabbcc, transparent: true, opacity: 0.45 }));
    this.rain.visible = false;
    this.rain.frustumCulled = false;
    this.scene.add(this.rain);
  }

  markShadowDirty() { this.shadowDirty = true; }

  /** 设置时间（小时，可带小数）、日期（一年中第几天）、天气 */
  set(hour: number, day: number, weather: WeatherKind) {
    this.state = { hour, day, weather };
    const w = WEATHER[weather];
    const s = sunDirection(hour, day);
    this.info = s;
    this.sunDir.copy(s.dir);
    const elev = s.elevation;
    // 太阳在地平线附近时逐渐变暗、变暖，拉开昼夜与黄金时刻的冷暖对比
    const dayFactor = THREE.MathUtils.smoothstep(elev, -4, 8);
    const warm = THREE.MathUtils.smoothstep(elev, 0, 26);
    const dusk = (1 - warm) * dayFactor;
    const lampGlow = THREE.MathUtils.clamp(1 - THREE.MathUtils.smoothstep(dayFactor, 0.06, 0.52), 0, 1);

    this.sun.position.copy(this.shadowCenter).addScaledVector(s.dir, 60);
    this.sun.target.position.copy(this.shadowCenter);
    this.sun.target.updateMatrixWorld();
    this.sun.intensity = 3.55 * dayFactor * w.sun;
    this.sun.color.setRGB(1.0, 0.60 + 0.36 * warm, 0.32 + 0.57 * warm);
    // 保持 sun.castShadow 恒为 true 避免昼夜切换引起全场景着色器重编译；
    // 改由主循环做智能阴影更新调度（仅脏标记或 12.5Hz 动态节流刷新阴影贴图），大幅降低每帧阴影绘制开销。
    const sunActive = this.sun.intensity > 0.05;
    this.sun.castShadow = true;
    this.shadowActive = sunActive;
    this.renderer.shadowMap.autoUpdate = false;
    if (sunActive) this.shadowDirty = true;

    // 压低夜间均质半球光以突出暖色室内透窗与庭院灯火对比，同时保住夜间入侵与车体轮廓可读性；黄昏补入柔和地面暖反弹
    this.hemi.intensity = 0.40 + 0.34 * dayFactor * (0.55 + 0.45 * w.sun);
    this.hemi.color.setRGB(
      0.34 + 0.44 * dayFactor,
      0.45 + 0.41 * dayFactor,
      0.78 + 0.22 * dayFactor,
    );
    this.hemi.groundColor.setRGB(
      0.15 + 0.29 * dayFactor + 0.12 * dusk,
      0.15 + 0.22 * dayFactor + 0.05 * dusk,
      0.19 + 0.11 * dayFactor,
    );

    const u = this.sky.material.uniforms;
    u.sunPosition.value.copy(s.dir);
    u.turbidity.value = w.turbidity;
    u.rayleigh.value = w.rayleigh;
    u.mieCoefficient.value = 0.003 + 0.0055 * dusk * (weather === 'sunny' ? 1 : 0.35);

    // 随天气与黄金时刻柔化地平线雾色与能见度，使双层远山与天空无硬边界
    const baseFogHex = weather === 'sunny' ? 0xc2d5e7 : weather === 'cloudy' ? 0xb1becb : 0x9aa8b6;
    const duskTint = dusk * (weather === 'sunny' ? 0.34 : 0.10);
    const fogColor = new THREE.Color(baseFogHex)
      .lerp(new THREE.Color(0xe2b086), duskTint)
      .multiplyScalar(0.08 + 0.92 * dayFactor * (weather === 'sunny' ? 1 : weather === 'cloudy' ? 0.85 : 0.76));
    const fog = this.scene.fog as THREE.Fog;
    fog.color.copy(fogColor);
    fog.near = weather === 'rainy' ? 70 : weather === 'cloudy' ? 95 : 115;
    fog.far = weather === 'rainy' ? 350 : weather === 'cloudy' ? 450 : 540;

    const isRainy = weather === 'rainy';
    this.rain.visible = isRainy;
    this.applyWetness(isRainy ? 1 : 0);

    // 黄昏到夜间平滑点亮路灯、庭院灯、门廊壁灯、车灯与地面暖光晕（雨夜湿面光晕更亮）
    const lampIntensity = 3.4 * lampGlow;
    for (const m of this.streetLamps) m.emissiveIntensity = lampIntensity;
    for (const m of this.carHeadlights) m.emissiveIntensity = 0.45 + 2.15 * lampGlow;
    for (const m of this.carTaillights) m.emissiveIntensity = 0.35 + 1.95 * lampGlow;
    if (this.lampPools && this.lampPoolMat) {
      const showPools = lampGlow > 0.01;
      this.lampPools.visible = showPools;
      this.lampPoolMat.opacity = showPools ? lampGlow * (isRainy ? 0.44 : 0.34) : 0;
    }
    if (this.wallWashPools && this.wallWashMat) {
      const showWash = lampGlow > 0.01;
      this.wallWashPools.visible = showWash;
      this.wallWashMat.opacity = showWash ? lampGlow * (isRainy ? 0.60 : 0.50) : 0;
    }

    this.neighborsCtrl?.updateLighting(dayFactor, s.dir, fog.color, fog.near, fog.far);

    // 环境贴图：白天用预滤波 CC0 HDRI 并随太阳方位角旋转对齐反射高光；夜间自动切深蓝夜空 PMREM
    if (this.hdriTarget) {
      const useNight = dayFactor < 0.08 && !!this.nightTarget;
      const desiredTex = useNight ? this.nightTarget!.texture : this.hdriTarget.texture;
      if (this.scene.environment !== desiredTex) {
        this.scene.environment = desiredTex;
      }
      const weatherEnv = weather === 'sunny' ? 1.0 : weather === 'cloudy' ? 0.74 : 0.56;
      this.scene.environmentIntensity = useNight
        ? (isRainy ? 0.28 : 0.24)
        : (0.28 + 0.68 * dayFactor) * weatherEnv;
      if (this.scene.environmentRotation) {
        this.scene.environmentRotation.set(0, -THREE.MathUtils.degToRad(s.azimuth), 0);
      }
    } else if (this.pmrem && this.envSky && this.envScene) {
      // 回退：HDRI 未就绪或加载失败时使用程序化天空生成 PMREM
      const key = `${Math.round(hour * 2)}_${day}_${weather}`;
      if (key !== this.lastEnvKey) {
        this.lastEnvKey = key;
        const eu = this.envSky.material.uniforms;
        eu.sunPosition.value.copy(s.dir); eu.turbidity.value = w.turbidity; eu.rayleigh.value = w.rayleigh;
        eu.mieCoefficient.value = 0.005; eu.mieDirectionalG.value = 0.8;
        const old = this.envTarget;
        this.envTarget = this.pmrem.fromScene(this.envScene);
        this.scene.environment = this.envTarget.texture;
        this.scene.environmentIntensity = 0.25 + 0.35 * dayFactor;
        old?.dispose();
      }
    }
    return s;
  }

  /** 根据相机距离与焦点动态收紧太阳阴影视锥（鸟瞰 ±18m，室内近景/漫游收紧至 ±8.5m，并按阴影纹素量化防抖） */
  updateShadowFrustum(camera: THREE.Camera, focusTarget?: THREE.Vector3) {
    if (!this.shadowActive) return;
    const camPos = camera.position;
    const distToHouse = Math.hypot(camPos.x, camPos.y - 2.5, camPos.z);
    // 鸟瞰 >=24m 时全覆盖 ±18m；近景 <=10m 时收紧到 ±8.5m，同为 2048 阴影贴图下室内锐度翻倍
    const zoom = THREE.MathUtils.clamp((distToHouse - 10) / 14, 0, 1);
    const targetHalf = THREE.MathUtils.lerp(8.5, 18, zoom);
    // 量化半宽至 0.5m 步长，减少投影矩阵高频变动
    const snappedHalf = Math.round(targetHalf * 2) / 2;

    let fx = 0, fy = 0, fz = 0;
    if (focusTarget) {
      const follow = 1 - zoom;
      fx = THREE.MathUtils.clamp(focusTarget.x * follow, -7.5, 7.5);
      fy = THREE.MathUtils.clamp(focusTarget.y * follow, 0, 5.0);
      fz = THREE.MathUtils.clamp(focusTarget.z * follow, -5.5, 5.5);
    }
    // 按 0.5m 量化中心，消除镜头微移带来的阴影边缘游泳闪烁
    const snapStep = 0.5;
    fx = Math.round(fx / snapStep) * snapStep;
    fy = Math.round(fy / snapStep) * snapStep;
    fz = Math.round(fz / snapStep) * snapStep;

    const halfChanged = Math.abs(snappedHalf - this.shadowHalf) > 0.01;
    const centerChanged =
      Math.abs(fx - this.shadowCenter.x) > 0.01 ||
      Math.abs(fy - this.shadowCenter.y) > 0.01 ||
      Math.abs(fz - this.shadowCenter.z) > 0.01;

    if (halfChanged || centerChanged) {
      this.shadowHalf = snappedHalf;
      this.shadowCenter.set(fx, fy, fz);
      const sc = this.sun.shadow.camera;
      sc.left = -snappedHalf;
      sc.right = snappedHalf;
      sc.top = snappedHalf;
      sc.bottom = -snappedHalf;
      sc.updateProjectionMatrix();
      this.sun.position.copy(this.shadowCenter).addScaledVector(this.sunDir, 60);
      this.sun.target.position.copy(this.shadowCenter);
      this.sun.target.updateMatrixWorld();
      this.shadowDirty = true;
    }
  }

  update(dt: number, camera: THREE.Camera, focusTarget?: THREE.Vector3) {
    this.animTime += dt;
    this.foliageCtrl?.update(this.animTime, this.sunDir);
    this.grassCtrl?.update(this.animTime);
    this.updateShadowFrustum(camera, focusTarget);
    if (this.rain.visible) {
      const p = this.rain.geometry.attributes.position;
      const a = p.array as Float32Array;
      for (let i = 0; i < this.rainSpeed.length; i++) {
        const dy = this.rainSpeed[i] * dt;
        a[i * 6 + 1] -= dy; a[i * 6 + 4] -= dy;
        if (a[i * 6 + 4] < 0) { a[i * 6 + 1] += 25; a[i * 6 + 4] += 25; }
      }
      p.needsUpdate = true;
      this.rain.position.set(Math.round(camera.position.x), 0, Math.round(camera.position.z));
    }
  }
}
