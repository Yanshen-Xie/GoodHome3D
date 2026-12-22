// 场景搭建的公共工具：材质库、按世界尺寸设置 UV、快速创建盒子、给物体登记"可点击信息"。
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { getTexture, getNormal, getRoughness } from './textures.js';
import { getPbrSet } from './pbrTextures.js';

// 剖切平面：只保留 y < constant 的部分。分层查看时修改 constant 就能"切掉"房屋上半部分看内部
export const sectionPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 100);

/**
 * 按世界尺寸设置盒子的 UV：BoxGeometry 默认每个面的 UV 都是 0~1，
 * 贴到长 5 米和长 0.5 米的面上纹理大小会差 10 倍（被拉伸）。
 * 这里把每个面的 UV 乘以该面的真实边长 / 贴图代表的边长，使纹理密度处处相同。
 * BoxGeometry 的 6 个面依次是 +x, -x, +y, -y, +z, -z，每个面 4 个顶点。
 */
export function worldBoxUV<T extends THREE.BufferGeometry>(geo: T, w: number, h: number, d: number, tile = 1): T {
  const uv = geo.attributes.uv;
  if (!uv) return geo;
  const faceSize = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  const perFace = uv.count / 6;
  for (let f = 0; f < 6; f++) {
    for (let k = 0; k < perFace; k++) {
      const i = f * perFace + k;
      uv.setXY(i, uv.getX(i) * faceSize[f][0] / tile, uv.getY(i) * faceSize[f][1] / tile);
    }
  }
  uv.needsUpdate = true;
  return geo;
}

/** 平面（PlaneGeometry）的 UV 同样按真实尺寸缩放 */
export function worldPlaneUV<T extends THREE.BufferGeometry>(geo: T, w: number, h: number, tile = 1): T {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w / tile, uv.getY(i) * h / tile);
  uv.needsUpdate = true;
  return geo;
}

// ---------------- 材质库 ----------------
// name -> 参数。map 是 textures.js 里的纹理名，它自带 worldSize，用来算 UV 缩放。
interface MaterialDef extends Omit<THREE.MeshPhysicalMaterialParameters, 'map' | 'normalScale' | 'roughnessMap'> {
  map?: string;
  section?: boolean;
  normal?: number;
  normalScale?: number;
  aoIntensity?: number;
  roughnessMap?: boolean;
  physical?: boolean;
}

const defs: Record<string, MaterialDef> = {
  wallPaint: { map: 'plaster', normalScale: 0.34, aoIntensity: 0.35, color: 0xf4f0e8, roughness: 1.0, metalness: 0, section: true },
  wallHall: { map: 'plaster', normalScale: 0.32, aoIntensity: 0.35, color: 0xf6f1e8, roughness: 1.0, metalness: 0, section: true },
  wallPlaster: { map: 'plaster', normalScale: 0.42, aoIntensity: 0.40, color: 0xf2e9dc, roughness: 1.0, metalness: 0, section: true },
  wallLinenWarm: { map: 'linen', normalScale: 0.48, aoIntensity: 0.48, color: 0xf2e2ce, roughness: 1.0, metalness: 0, section: true },
  wallMaster: { map: 'cashmere', normalScale: 0.44, aoIntensity: 0.42, color: 0xebe0d4, roughness: 1.0, metalness: 0, section: true },
  wallStudy: { map: 'linen', normalScale: 0.46, aoIntensity: 0.48, color: 0xd5e0e6, roughness: 1.0, metalness: 0, section: true },
  wallKid: { map: 'cashmere', normalScale: 0.38, aoIntensity: 0.38, color: 0xe3ecdf, roughness: 1.0, metalness: 0, section: true },
  wallGuest: { map: 'linen', normalScale: 0.44, aoIntensity: 0.45, color: 0xede4d8, roughness: 1.0, metalness: 0, section: true },
  wallExterior: { map: 'exteriorWall', normalScale: 0.92, aoIntensity: 0.74, color: 0xffffff, roughness: 1.0, metalness: 0, section: true },
  wallRender: { map: 'render', normalScale: 0.78, aoIntensity: 0.58, color: 0xfbf8f2, roughness: 1.0, metalness: 0, section: true },
  plinth: { map: 'granite', normalScale: 0.78, aoIntensity: 0.75, color: 0xffffff, roughness: 1.0, metalness: 0, section: true },
  roofTiles: { map: 'roofTiles', normalScale: 1.05, aoIntensity: 0.80, color: 0xffffff, roughness: 1.0, metalness: 0, section: true },
  extTrim: { map: 'facadeTrim', normalScale: 0.68, aoIntensity: 0.46, color: 0xffffff, roughness: 1.0, metalness: 0, section: true },
  fascia: { map: 'facadeTrim', normalScale: 0.50, aoIntensity: 0.36, color: 0xf5f0e7, roughness: 1.0, metalness: 0, section: true },
  trim: { map: 'ceiling', normalScale: 0.18, aoIntensity: 0.22, color: 0xf6f3ec, roughness: 0.78, metalness: 0, section: true },
  skirting: { color: 0x7a5a40, roughness: 0.6, section: true },
  woodPanel: { map: 'woodPanel', normal: 1.5, color: 0xffffff, roughness: 0.6, section: true },
  leather: { map: 'leather', color: 0x6b4630, roughness: 0.5 },
  concrete: { color: 0xb9b5ae, roughness: 0.95, section: true },
  carPaint: {
    physical: true,
    color: 0x8f1a22,
    roughness: 0.18,
    metalness: 0.72,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
    envMapIntensity: 1.5,
  },
  tyre: { color: 0x1a1a1a, roughness: 0.9 },
  wallKitchen: { map: 'kitchenTile', normalScale: 0.58, aoIntensity: 0.52, color: 0xffffff, roughness: 1.0, metalness: 0, section: true },
  woodFloor: { map: 'woodFloor', normalScale: 0.50, aoIntensity: 0.68, color: 0xffffff, roughness: 1.0, metalness: 0 },
  tileFloor: { map: 'tileFloor', normalScale: 0.42, aoIntensity: 0.65, color: 0xffffff, roughness: 1.0, metalness: 0 },
  bathTile: { map: 'bathTile', normalScale: 0.65, aoIntensity: 0.70, color: 0xfafbfb, roughness: 1.0, metalness: 0 },
  grass: { map: 'grass', color: 0xc9d3b4, roughness: 1 },
  paving: { map: 'paving', normalScale: 0.92, aoIntensity: 0.78, color: 0xffffff, roughness: 1.0, metalness: 0 },
  deck: { map: 'deck', normalScale: 0.95, aoIntensity: 0.82, color: 0xffffff, roughness: 1.0, metalness: 0 },
  asphalt: { map: 'asphalt', normal: 1.6, normalScale: 0.55, roughnessMap: true, color: 0xffffff, roughness: 1.0 },
  roof: { map: 'roof', color: 0xffffff, roughness: 0.9, section: true },
  slab: { color: 0xd8d4cc, roughness: 0.9, section: true },
  ceiling: { map: 'ceiling', normalScale: 0.26, aoIntensity: 0.24, color: 0xfdfcf9, roughness: 1.0, metalness: 0, section: true },
  ceilingAlu: { map: 'aluCeiling', normalScale: 0.72, aoIntensity: 0.64, color: 0xffffff, roughness: 1.0, metalness: 1.0, section: true },
  frame: { color: 0x3a3d42, roughness: 0.4, metalness: 0.6, section: true },
  woodLight: { map: 'woodGrain', color: 0xd9b48a, roughness: 0.6 },
  woodDark: { map: 'woodGrain', color: 0x7a5236, roughness: 0.55 },
  woodWhite: { map: 'woodGrain', color: 0xf0ebe3, roughness: 0.5 },
  fabricGrey: { map: 'fabric', color: 0x8d9299, roughness: 0.95 },
  fabricBeige: { map: 'fabric', color: 0xd8c9ad, roughness: 0.95 },
  fabricBlue: { map: 'fabric', color: 0x5d7ea8, roughness: 0.95 },
  fabricWhite: { map: 'fabric', color: 0xf5f3ee, roughness: 0.95 },
  fabricPink: { map: 'fabric', color: 0xe8b7b5, roughness: 0.95 },
  fabricGreen: { map: 'fabric', color: 0x8fae8b, roughness: 0.95 },
  curtain: { map: 'fabric', color: 0xcbbfa6, roughness: 0.95, side: THREE.DoubleSide },
  rug: { map: 'rug', normalScale: 0.82, aoIntensity: 0.62, color: 0xffffff, roughness: 1.0, metalness: 0 },
  marble: { map: 'marble', color: 0xffffff, roughness: 0.25 },
  metal: { color: 0xb8bcc2, roughness: 0.3, metalness: 0.9 },
  darkMetal: { color: 0x2b2e33, roughness: 0.4, metalness: 0.7 },
  champagneMetal: { color: 0xc4b7a3, roughness: 0.46, metalness: 0.62, section: true },
  whiteGloss: { color: 0xf4f4f2, roughness: 0.2 },
  ceramic: { color: 0xfafafa, roughness: 0.12 },
  plastic: { color: 0xeeeeee, roughness: 0.5 },
  blackPlastic: { color: 0x1b1c1e, roughness: 0.35 },
  red: { color: 0xc4231c, roughness: 0.4 },
  leaf: { color: 0x4d7a3a, roughness: 0.8 },
  leafDark: { color: 0x365c2c, roughness: 0.85 },
  bark: { map: 'bark', normal: 3, color: 0xffffff, roughness: 1 },
  soil: { color: 0x4a3526, roughness: 1 },
  solar: {
    physical: true,
    map: 'solarPanel',
    color: 0xffffff,
    roughness: 0.10,
    metalness: 0.14,
    ior: 1.52,
    reflectivity: 0.95,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
    envMapIntensity: 1.55,
  },
  mirror: { color: 0xdfe8ee, roughness: 0.02, metalness: 1 },
  glass: {
    physical: true,
    color: 0xd8eaf2,
    roughness: 0.04,
    metalness: 0.0,
    ior: 1.5,
    reflectivity: 0.92,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    envMapIntensity: 1.65,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
    section: true,
    side: THREE.DoubleSide,
  },
  frostedGlass: {
    physical: true,
    color: 0xe6ecee,
    roughness: 0.78,
    metalness: 0.02,
    ior: 1.48,
    reflectivity: 0.28,
    clearcoat: 0.06,
    clearcoatRoughness: 0.72,
    envMapIntensity: 0.45,
    transparent: true,
    opacity: 0.86,
    depthWrite: true,
    section: true,
    side: THREE.DoubleSide,
  },
  water: { color: 0x3d7ea6, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.8 },
  stone: { map: 'facadeTrim', normalScale: 0.78, aoIntensity: 0.56, color: 0xd7cfc2, roughness: 1.0, metalness: 0 },
};
const mats = new Map<string, THREE.MeshStandardMaterial>();
const aoMats = new Map<string, THREE.MeshStandardMaterial>();
const sectionMaterials = new Set<THREE.MeshStandardMaterial>();
const sharedMaterials = new WeakSet<THREE.Material>();
const sharedGeometries = new WeakSet<THREE.BufferGeometry>();
const sharedTextures = new WeakSet<THREE.Texture>();
let sectionDoubleSided = false;

/** 取材质（同名共享一个实例）。带 section 标记的建筑材质会被剖切平面裁剪 */
export function mat(name: string): THREE.MeshStandardMaterial {
  if (mats.has(name)) return mats.get(name)!;
  const d = defs[name];
  if (!d) throw new Error('未知材质: ' + name);
  const { map, section, normal, normalScale, aoIntensity, roughnessMap, physical, ...rest } = d;
  const m: THREE.MeshStandardMaterial = physical ? new THREE.MeshPhysicalMaterial(rest) : new THREE.MeshStandardMaterial(rest);
  const pbr = map ? getPbrSet(map) : null;
  if (pbr) {
    // 真实 CC0 PBR+ORM 贴图组：单张线性 ORM 同时驱动 aoMap(channel=0) / roughnessMap / metalnessMap，共享显存实例
    m.map = pbr.map;
    m.normalMap = pbr.normalMap;
    const ns = normalScale ?? 0.85;
    m.normalScale = new THREE.Vector2(ns, ns);
    m.aoMap = pbr.ormMap;
    m.aoMapIntensity = aoIntensity ?? 0.72;
    m.roughnessMap = pbr.ormMap;
    m.metalnessMap = pbr.ormMap;
    sharedTextures.add(pbr.map);
    sharedTextures.add(pbr.normalMap);
    sharedTextures.add(pbr.ormMap);
  } else if (map) {
    m.map = getTexture(map);
    if (m.map) sharedTextures.add(m.map);
    if (normal) {
      m.normalMap = getNormal(map, normal);
      if (m.normalMap) sharedTextures.add(m.normalMap);
      if (normalScale !== undefined) m.normalScale = new THREE.Vector2(normalScale, normalScale);
    }
    if (roughnessMap) {
      const rTex = getRoughness(map);
      if (rTex) {
        m.roughnessMap = rTex;
        sharedTextures.add(rTex);
      }
    }
  }
  if (section) {
    m.clippingPlanes = [sectionPlane];
    // 不透明实体建筑材质平时用 FrontSide 省背面绘制；剖切开启时再动态切 DoubleSide 保证截面实心
    if (!rest.transparent && rest.side === undefined) {
      m.side = sectionDoubleSided ? THREE.DoubleSide : THREE.FrontSide;
      sectionMaterials.add(m);
    }
  }
  m.name = name;
  sharedMaterials.add(m);
  mats.set(name, m);
  return m;
}

/** 取开启顶点色静态 AO 的室内共享材质（与 mat() 共享全部贴图，零额外显存，隔离室外/无顶点色网格） */
export function matAo(name: string): THREE.MeshStandardMaterial {
  const existing = aoMats.get(name);
  if (existing) return existing;
  const base = mat(name) as THREE.MeshStandardMaterial;
  const clone = base.clone();
  // Material.clone() 会深拷贝 clippingPlanes 内的 Plane 副本，必须重新绑定共享 sectionPlane 引用以保持分层剖切联动
  if (base.clippingPlanes) clone.clippingPlanes = [...base.clippingPlanes];
  clone.vertexColors = true;
  clone.name = name + '__ao';
  if (sectionMaterials.has(base)) sectionMaterials.add(clone);
  sharedMaterials.add(clone);
  aoMats.set(name, clone);
  return clone;
}

/** 返回全部室内架构共享材质（matAo 实例，已配备确定性 uv1 供 Cycles Lightmap 采样） */
export function getAoMaterials(): THREE.MeshStandardMaterial[] {
  return [...aoMats.values()];
}

/** 判断材质是否为 common.ts 共享基础材质库实例（可能同时被室外建筑/窗框/光伏共用） */
export function isCatalogMaterial(material: THREE.Material): boolean {
  for (const m of mats.values()) if (m === material) return true;
  return false;
}

/** 切换不透明建筑剖切材质的单/双面渲染（不剖切时 FrontSide，剖切时 DoubleSide） */
export function setSectionDoubleSide(active: boolean) {
  sectionDoubleSided = active;
  const side = active ? THREE.DoubleSide : THREE.FrontSide;
  for (const m of sectionMaterials) {
    if (m.side !== side) m.side = side;
  }
}

export function markSharedMaterial(material: THREE.Material | null | undefined) {
  if (material) sharedMaterials.add(material);
  return material;
}

/** Mark cached model resources as shared so disposing one clone cannot break other instances. */
export function markSharedResources<T extends THREE.Object3D>(root: T): T {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.geometry) sharedGeometries.add(mesh.geometry);
    const matList = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    for (const material of matList) {
      sharedMaterials.add(material);
      for (const value of Object.values(material as unknown as Record<string, unknown>)) {
        if (value && typeof value === 'object' && 'isTexture' in value && (value as THREE.Texture).isTexture) {
          sharedTextures.add(value as THREE.Texture);
        }
      }
    }
  });
  return root;
}

export function markSharedTexture<T extends THREE.Texture | null | undefined>(texture: T): T {
  if (texture) sharedTextures.add(texture);
  return texture;
}

export function isSharedMaterial(material: THREE.Material): boolean { return sharedMaterials.has(material); }
export function isSharedGeometry(geometry: THREE.BufferGeometry): boolean { return sharedGeometries.has(geometry); }
export function isSharedTexture(texture: THREE.Texture): boolean { return sharedTextures.has(texture); }

/** 该材质贴图对应的世界尺寸（米），没有贴图时返回 1 */
export function tileOf(material: THREE.Material): number {
  const m = material as THREE.MeshStandardMaterial;
  return (m.map?.userData.worldSize as number | undefined) ?? 1;
}

/** 新建一个不共享的材质（需要单独改颜色/亮度的物体，如灯、状态灯） */
export function uniqueMat(params?: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial(params);
}

export type MaterialInput = string | THREE.Material;

/**
 * 创建盒子。x,y,z 是盒子"底面中心"的位置（摆家具时更直观），材质可以是名字或材质对象，
 * 也可以是 6 个面的材质数组。
 */
export function box(
  w: number,
  h: number,
  d: number,
  material: MaterialInput | readonly MaterialInput[],
  x = 0,
  y = 0,
  z = 0,
  { rounded = 0, cast = true, receive = true } = {},
): THREE.Mesh {
  const m: THREE.Material | THREE.Material[] = Array.isArray(material)
    ? material.map((k) => (typeof k === 'string' ? mat(k) : k))
    : typeof material === 'string' ? mat(material) : material as THREE.Material;
  const first = Array.isArray(m) ? m[0] : m;
  const geo = rounded > 0 ? new RoundedBoxGeometry(w, h, d, 2, Math.min(rounded, w / 2, h / 2, d / 2)) : new THREE.BoxGeometry(w, h, d);
  if (!rounded) worldBoxUV(geo, w, h, d, tileOf(first));
  else scaleAllUV(geo, Math.max(w, d) / tileOf(first), h / tileOf(first));
  const mesh = new THREE.Mesh(geo, m);
  mesh.position.set(x, y + h / 2, z);
  mesh.castShadow = cast;
  mesh.receiveShadow = receive;
  return mesh;
}

function scaleAllUV(geo: THREE.BufferGeometry, su: number, sv: number) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
}

/** 圆柱。x,y,z 为底面中心 */
export function cylinder(
  rTop: number,
  rBottom: number,
  h: number,
  material: MaterialInput,
  x = 0,
  y = 0,
  z = 0,
  seg = 24,
): THREE.Mesh {
  const m = typeof material === 'string' ? mat(material) : material;
  const geo = new THREE.CylinderGeometry(rTop, rBottom, h, seg);
  scaleAllUV(geo, (Math.PI * 2 * Math.max(rTop, rBottom)) / tileOf(m), h / tileOf(m));
  const mesh = new THREE.Mesh(geo, m);
  mesh.position.set(x, y + h / 2, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export interface SceneObjectInfo {
  name?: string;
  category?: string | null;
  func?: string | null;
  status?: string | null;
  maintain?: string | null;
  room?: string | null;
  data?: unknown;
  controls?: unknown;
}

/**
 * 给物体登记"可点击信息"。点击场景中的物体时，会沿父节点向上找到第一个带 info 的对象并显示。
 * info: { name, category, func, status: 'normal'|'warning'|'fault', maintain, room, data, controls }
 */
export function setInfo<T extends THREE.Object3D>(obj: T, info: SceneObjectInfo): T {
  obj.userData.info = { status: 'normal', ...info };
  return obj;
}

/** 物体的包围盒底面投影（用于导航网格标记障碍） */
export function footprint(obj: THREE.Object3D, pad = 0) {
  obj.updateMatrixWorld(true);
  const b = new THREE.Box3().setFromObject(obj);
  return { x0: b.min.x - pad, x1: b.max.x + pad, z0: b.min.z - pad, z1: b.max.z + pad, y0: b.min.y, y1: b.max.y };
}
