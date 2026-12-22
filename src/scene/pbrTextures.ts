// 外部 CC0 真实 PBR + ORM 建筑主材贴图组（512×512 WebP，静态 ?url 导入以由 Vite 内联进单文件 HTML，0 联网请求）
// 每套包含：sRGB albedo + 线性 OpenGL 切线法线 normal + 共享线性 ORM（R=AO, G=Roughness, B=Metalness，channel=0 复用世界坐标 uv）。
import * as THREE from 'three';

import exteriorWallAlbedo from '../assets/textures/exteriorWall/albedo.webp?url';
import exteriorWallNormal from '../assets/textures/exteriorWall/normal.webp?url';
import exteriorWallOrm from '../assets/textures/exteriorWall/orm.webp?url';

import renderAlbedo from '../assets/textures/render/albedo.webp?url';
import renderNormal from '../assets/textures/render/normal.webp?url';
import renderOrm from '../assets/textures/render/orm.webp?url';

import graniteAlbedo from '../assets/textures/granite/albedo.webp?url';
import graniteNormal from '../assets/textures/granite/normal.webp?url';
import graniteOrm from '../assets/textures/granite/orm.webp?url';

import roofTilesAlbedo from '../assets/textures/roofTiles/albedo.webp?url';
import roofTilesNormal from '../assets/textures/roofTiles/normal.webp?url';
import roofTilesOrm from '../assets/textures/roofTiles/orm.webp?url';

import pavingAlbedo from '../assets/textures/paving/albedo.webp?url';
import pavingNormal from '../assets/textures/paving/normal.webp?url';
import pavingOrm from '../assets/textures/paving/orm.webp?url';

import deckAlbedo from '../assets/textures/deck/albedo.webp?url';
import deckNormal from '../assets/textures/deck/normal.webp?url';
import deckOrm from '../assets/textures/deck/orm.webp?url';

import tileFloorAlbedo from '../assets/textures/tileFloor/albedo.webp?url';
import tileFloorNormal from '../assets/textures/tileFloor/normal.webp?url';
import tileFloorOrm from '../assets/textures/tileFloor/orm.webp?url';

import woodFloorAlbedo from '../assets/textures/woodFloor/albedo.webp?url';
import woodFloorNormal from '../assets/textures/woodFloor/normal.webp?url';
import woodFloorOrm from '../assets/textures/woodFloor/orm.webp?url';

import bathTileAlbedo from '../assets/textures/bathTile/albedo.webp?url';
import bathTileNormal from '../assets/textures/bathTile/normal.webp?url';
import bathTileOrm from '../assets/textures/bathTile/orm.webp?url';

import plasterAlbedo from '../assets/textures/plaster/albedo.webp?url';
import plasterNormal from '../assets/textures/plaster/normal.webp?url';
import plasterOrm from '../assets/textures/plaster/orm.webp?url';

import linenAlbedo from '../assets/textures/linen/albedo.webp?url';
import linenNormal from '../assets/textures/linen/normal.webp?url';
import linenOrm from '../assets/textures/linen/orm.webp?url';

import cashmereAlbedo from '../assets/textures/cashmere/albedo.webp?url';
import cashmereNormal from '../assets/textures/cashmere/normal.webp?url';
import cashmereOrm from '../assets/textures/cashmere/orm.webp?url';

import rugAlbedo from '../assets/textures/rug/albedo.webp?url';
import rugNormal from '../assets/textures/rug/normal.webp?url';
import rugOrm from '../assets/textures/rug/orm.webp?url';

import kitchenTileAlbedo from '../assets/textures/kitchenTile/albedo.webp?url';
import kitchenTileNormal from '../assets/textures/kitchenTile/normal.webp?url';
import kitchenTileOrm from '../assets/textures/kitchenTile/orm.webp?url';

import facadeTrimAlbedo from '../assets/textures/facadeTrim/albedo.webp?url';
import facadeTrimNormal from '../assets/textures/facadeTrim/normal.webp?url';
import facadeTrimOrm from '../assets/textures/facadeTrim/orm.webp?url';

import ceilingAlbedo from '../assets/textures/ceiling/albedo.webp?url';
import ceilingNormal from '../assets/textures/ceiling/normal.webp?url';
import ceilingOrm from '../assets/textures/ceiling/orm.webp?url';

import aluCeilingAlbedo from '../assets/textures/aluCeiling/albedo.webp?url';
import aluCeilingNormal from '../assets/textures/aluCeiling/normal.webp?url';
import aluCeilingOrm from '../assets/textures/aluCeiling/orm.webp?url';

interface PbrManifestEntry {
  albedo: string;
  normal: string;
  orm: string;
  worldSize: number;
}

export interface PbrTextureSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  ormMap: THREE.Texture;
  worldSize: number;
}

// 9 套核心建筑表皮主材：worldSize 依据贴图实际砖/板/瓦格数精确标定，保证世界坐标 UV 无拉伸、比例写实
const PBR_MANIFEST: Record<string, PbrManifestEntry> = {
  exteriorWall: { albedo: exteriorWallAlbedo, normal: exteriorWallNormal, orm: exteriorWallOrm, worldSize: 2.4 },
  render: { albedo: renderAlbedo, normal: renderNormal, orm: renderOrm, worldSize: 1.6 },
  granite: { albedo: graniteAlbedo, normal: graniteNormal, orm: graniteOrm, worldSize: 1.8 },
  roofTiles: { albedo: roofTilesAlbedo, normal: roofTilesNormal, orm: roofTilesOrm, worldSize: 6.4 },
  paving: { albedo: pavingAlbedo, normal: pavingNormal, orm: pavingOrm, worldSize: 2.0 },
  deck: { albedo: deckAlbedo, normal: deckNormal, orm: deckOrm, worldSize: 1.8 },
  tileFloor: { albedo: tileFloorAlbedo, normal: tileFloorNormal, orm: tileFloorOrm, worldSize: 2.2 },
  woodFloor: { albedo: woodFloorAlbedo, normal: woodFloorNormal, orm: woodFloorOrm, worldSize: 1.8 },
  bathTile: { albedo: bathTileAlbedo, normal: bathTileNormal, orm: bathTileOrm, worldSize: 1.6 },
  plaster: { albedo: plasterAlbedo, normal: plasterNormal, orm: plasterOrm, worldSize: 2.0 },
  linen: { albedo: linenAlbedo, normal: linenNormal, orm: linenOrm, worldSize: 1.4 },
  cashmere: { albedo: cashmereAlbedo, normal: cashmereNormal, orm: cashmereOrm, worldSize: 1.3 },
  rug: { albedo: rugAlbedo, normal: rugNormal, orm: rugOrm, worldSize: 1.0 },
  kitchenTile: { albedo: kitchenTileAlbedo, normal: kitchenTileNormal, orm: kitchenTileOrm, worldSize: 1.8 },
  facadeTrim: { albedo: facadeTrimAlbedo, normal: facadeTrimNormal, orm: facadeTrimOrm, worldSize: 1.2 },
  ceiling: { albedo: ceilingAlbedo, normal: ceilingNormal, orm: ceilingOrm, worldSize: 1.6 },
  aluCeiling: { albedo: aluCeilingAlbedo, normal: aluCeilingNormal, orm: aluCeilingOrm, worldSize: 1.2 },
};

const pbrCache = new Map<string, PbrTextureSet>();
let preloadPromise: Promise<void> | null = null;

function configureTexture(tex: THREE.Texture, worldSize: number, srgb: boolean): THREE.Texture {
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.channel = 0; // 直接复用世界坐标 uv，实现墙面与地面微尺度 AO 而不必复制 uv1
  tex.userData.worldSize = worldSize;
  tex.needsUpdate = true;
  return tex;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (typeof img.decode === 'function') {
        img.decode().catch(() => {}).finally(() => resolve(img));
      } else {
        resolve(img);
      }
    };
    img.onerror = () => reject(new Error('PBR 贴图加载失败'));
    img.src = url;
  });
}

function ensureSet(name: string): PbrTextureSet {
  const cached = pbrCache.get(name);
  if (cached) return cached;
  const entry = PBR_MANIFEST[name];
  if (!entry) throw new Error('未知 PBR 贴图组: ' + name);
  const set: PbrTextureSet = {
    map: configureTexture(new THREE.Texture(), entry.worldSize, true),
    normalMap: configureTexture(new THREE.Texture(), entry.worldSize, false),
    ormMap: configureTexture(new THREE.Texture(), entry.worldSize, false),
    worldSize: entry.worldSize,
  };
  pbrCache.set(name, set);
  return set;
}

export function hasPbrSet(name: string): boolean {
  return Object.prototype.hasOwnProperty.call(PBR_MANIFEST, name);
}

/** 并发预加载全部 9 套 WebP PBR+ORM 贴图组（幂等；离线内联 data URL 全量解码约 40–90ms） */
export function preloadPbrTextures(): Promise<void> {
  if (preloadPromise) return preloadPromise;
  const jobs = Object.entries(PBR_MANIFEST).map(async ([name, entry]) => {
    const set = ensureSet(name);
    const [albedoImg, normalImg, ormImg] = await Promise.all([
      loadImage(entry.albedo),
      loadImage(entry.normal),
      loadImage(entry.orm),
    ]);
    set.map.image = albedoImg;
    set.map.needsUpdate = true;
    set.normalMap.image = normalImg;
    set.normalMap.needsUpdate = true;
    set.ormMap.image = ormImg;
    set.ormMap.needsUpdate = true;
  });
  preloadPromise = Promise.all(jobs).then(() => {});
  return preloadPromise;
}

/** 同步取得已缓存（或按需触发异步加载）的 PBR 贴图组；未命中返回 null */
export function getPbrSet(name: string): PbrTextureSet | null {
  if (!hasPbrSet(name)) return null;
  const set = ensureSet(name);
  if (!preloadPromise) {
    // 防御分支：独立预览页等未提前 await preloadPbrTextures() 的调用方也能自动补齐加载
    preloadPbrTextures().catch((err) => console.error(err));
  }
  return set;
}
