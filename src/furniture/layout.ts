// 户型装配：为单件家具模块设置位置，并输出导航占地；程序模型几何由家具工厂创建。
import * as THREE from 'three';
import { setInfo } from '../scene/common.js';
import { FLOORS, LANDMARKS, STOVE, inRoom, requireRoom, type RoomAnchorX, type RoomAnchorZ } from '../scene/layout.js';
import { SceneModule } from '../modules/runtime.js';
import { MODULE_CAPABILITY } from '../modules/contracts';
import type { ModuleFactoryContext, ModuleInfo, SceneModuleContract, SceneModuleDefinition } from '../modules/contracts';
import {
  furnitureFactories, models, createFurnitureGeometry,
} from './catalog.js';
import type { FurnitureKind } from './catalog.js';

export interface FurniturePlacement {
  id?: string;
  kind: FurnitureKind;
  args: unknown[];
  position: readonly [number, number, number];
  rotation: readonly [number, number, number];
  floor: number;
  solid: boolean;
  info: ModuleInfo;
}

export interface FurnitureNavFootprint {
  moduleId: string;
  floor: number;
  bounds: { x0: number; x1: number; z0: number; z1: number };
}

export interface FurnitureModuleConfig {
  id: string;
  kind: FurnitureKind;
  args?: unknown[];
  info?: ModuleInfo;
  pose?: { position?: readonly [number, number, number]; rotation?: readonly [number, number, number]; scale?: number };
}

/** Wrap any furniture object, including a hand-built composite, in the reusable module lifecycle. */
export function createFurnitureModuleFromObject(
  id: string,
  object: THREE.Object3D,
  info: ModuleInfo = { name: id, category: '家具' },
  capabilities?: Iterable<readonly [string, unknown]>,
): SceneModule {
  const moduleInfo = { category: '家具', ...info };
  object.name = id;
  setInfo(object, moduleInfo);
  return new SceneModule({
    id,
    kind: 'furniture',
    root: object,
    info: moduleInfo,
    capabilities: [[MODULE_CAPABILITY.footprint, new THREE.Box3().setFromObject(object)], ...(capabilities ?? [])],
    disposeResources: true,
  });
}

// ---------------- 布置各房间 ----------------

export function buildFurniture() {
  const root = new THREE.Group();
  root.name = 'furniture';
  const modules: SceneModuleContract[] = [];
  const modulesById = new Map<string, SceneModuleContract>();
  const navFootprints: FurnitureNavFootprint[] = [];
  const idCounts = new Map<string, number>();

  /** Layout supplies a factory config and a pose; geometry stays inside the furniture catalog. */
  const putKind = (kind: FurnitureKind, args: unknown[], x: number, z: number, rotDeg = 0, { floor = 0, solid = true, y = 0, info, id, rotation }: { floor?: number; solid?: boolean; y?: number; info?: Record<string, unknown>; id?: string; rotation?: readonly [number, number, number] } = {}) => {
    const label = String(info?.name ?? 'furniture');
    const slug = label.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, '-').replace(/^-|-$/g, '') || 'furniture';
    const ordinal = (idCounts.get(slug) ?? 0) + 1; idCounts.set(slug, ordinal);
    const moduleId = id ?? `${slug}-${ordinal}`;
    const placement: FurniturePlacement = {
      id: moduleId,
      kind,
      args,
      position: [x, FLOORS[floor].y + y, z],
      rotation: rotation ?? [0, THREE.MathUtils.degToRad(rotDeg), 0],
      floor,
      solid,
      info: { name: label, category: '家具', ...info },
    };
    const module = createFurnitureFromConfig({}, {
      id: placement.id!, kind: placement.kind, args: placement.args, info: placement.info,
      pose: { position: placement.position, rotation: placement.rotation },
    });
    module.mount(root);
    const bounds = new THREE.Box3().setFromObject(module.root);
    module.setCapability(MODULE_CAPABILITY.footprint, bounds);
    if (placement.solid) navFootprints.push({
      moduleId,
      floor,
      bounds: { x0: bounds.min.x, x1: bounds.max.x, z0: bounds.min.z, z1: bounds.max.z },
    });
    modules.push(module); modulesById.set(moduleId, module);
    return module.root;
  };
  const putIn = (
    roomId: string,
    kind: FurnitureKind,
    args: unknown[],
    ax: RoomAnchorX,
    az: RoomAnchorZ,
    rotDeg = 0,
    opts: { solid?: boolean; y?: number; info?: Record<string, unknown>; id?: string; rotation?: readonly [number, number, number] } = {},
  ) => {
    const s = inRoom(roomId, ax, az);
    return putKind(kind, args, s.x, s.z, rotDeg, { floor: s.floor, ...opts });
  };
  const wallArt = (x: number, y: number, z: number, rotDeg: number, floor: number, w: number, h: number, seed: number) => putKind('painting', [w, h, seed], x, z, rotDeg, { floor, y, solid: false, info: { name: '装饰画', category: '家具 / 软装', func: '墙面软装，程序生成的抽象画' } });
  const wallArtIn = (roomId: string, ax: RoomAnchorX, y: number, az: RoomAnchorZ, rotDeg: number, w: number, h: number, seed: number) => {
    const s = inRoom(roomId, ax, az);
    return wallArt(s.x, y, s.z, rotDeg, s.floor, w, h, seed);
  };

  // ================= 一层（按各房间四壁/中心相对定位，与 layout.ts 同步联动） =================
  // ----- 客厅 -----
  putIn('living', 'sofa', [2.6], { fromW: 0.65 }, { fromCZ: -0.05 }, 90, { info: { name: '三人布艺沙发', category: '家具', func: '圆角设计、座高 45cm，便于老人起坐', room: 'living' } });
  putIn('living', 'armchair', [], { fromW: 2.2 }, { fromN: 0.9 }, 30, { info: { name: '单人扶手椅', category: '家具', func: '带扶手，方便起身', room: 'living' } });
  putIn('living', 'rug', [2.6, 3.2], { fromW: 2.4 }, { fromCZ: -0.05 }, 0, { y: 0.02, solid: false });
  // 茶几与沙发之间留 0.9m 以上通道，东侧留足 ∅1.5m 轮椅回转空间
  putIn('living', 'coffeeTable', [], { fromW: 2.4 }, { fromCZ: -0.05 }, 90, { info: { name: '圆角茶几', category: '家具 / 适老', func: '四角 R25 圆角，防止磕碰', room: 'living' } });
  putKind('tvPartition', [], LANDMARKS.tvLiving.x - 0.04, LANDMARKS.tvLiving.z, 0, { info: { name: '电视背景墙隔断', category: '家具', func: '木饰面隔断，分隔客厅会客区与玄关过道', room: 'living' } });
  putIn('living', 'plant', [1.0], { fromW: 0.55 }, { fromS: 0.6 });
  putIn('living', 'plant', [0.9], { fromE: 0.45 }, { fromS: 0.55 });
  putIn('living', 'bookshelf', [1.2, 1.9], { fromW: 0.8 }, { fromN: 0.32 }, 0, { info: { name: '书架', category: '家具', room: 'living' } });
  wallArt(LANDMARKS.tvLiving.x + 0.177, 1.3, LANDMARKS.tvLiving.z, 90, 0, 1.4, 0.8, 1);

  // ----- 餐厅 -----
  const dt = LANDMARKS.diningTable;
  putKind('table', [1.5, 0.9, 0.75], dt.x, dt.z, 0, { info: { name: '实木餐桌', category: '家具', func: '四人餐桌，桌角圆润处理', room: 'dining' } });
  const chair = models().chair;
  for (const [dx, dz, r] of [[-0.4, -0.65, 0], [0.4, -0.65, 0], [-0.4, 0.65, 180], [0.4, 0.65, 180]]) putKind('diningChair', [], dt.x + dx, dt.z + dz, r, { solid: false, info: { name: '餐椅（OBJ 模型）', category: '家具', func: '由自写 OBJ/MTL 解析器加载：dining_chair.obj，含顶点、纹理坐标、法线和材质', room: 'dining', data: { 顶点数: chair.userData.stats.vertices, 三角形数: chair.userData.stats.triangles, 材质数: chair.userData.stats.materials } } });
  putIn('dining', 'cabinet', [1.8, 0.75, 0.42, 'woodDark', 4], { fromW: 0.35 }, { fromN: 2.4 }, 90, { info: { name: '餐边柜', category: '家具', room: 'dining' } });
  wallArtIn('dining', { fromE: 0.12 }, 1.3, { fromN: 1.7 }, -90, 1.0, 0.7, 2);

  // ----- 厨房 -----
  putIn('kitchen', 'eastKitchenCounter', [], { fromE: 0.42 }, { fromN: 2.15 }, 270, { info: { name: '橱柜（东侧）', category: '家具', func: '台面高 90cm', room: 'kitchen' } });
  putIn('kitchen', 'cabinet', [1.1, 0.86, 0.6, 'woodWhite', 2], { fromCX: 0.05 }, { fromN: 0.42 }, 0, { info: { name: '橱柜（北侧）', category: '家具', func: '洗菜备餐区', room: 'kitchen' } });
  putKind('cooktop', [], STOVE.x, STOVE.z, 270, { solid: false, y: 0.9, info: { name: '燃气灶', category: '厨房设备 / 安全', func: '带熄火保护装置，意外熄火自动断气', room: 'kitchen', maintain: '熄火保护测试：2026-07 正常' } });
  putKind('rangeHood', [], STOVE.x + 0.05, STOVE.z, 0, { solid: false, y: 1.7, info: { name: '油烟机', category: '厨房设备', room: 'kitchen' } });
  putIn('kitchen', 'refrigerator', [], { fromW: 0.5 }, { fromN: 0.5 }, 0, { info: { name: '一级能效冰箱', category: '家电 / 节能', func: '变频压缩机，日耗电约 0.8 kWh', room: 'kitchen' } });
  putIn('kitchen', 'kitchenUpperCabinet', [], { fromCX: 0 }, { fromS: 0.32 }, 180, { solid: false, y: 1.6, info: { name: '吊柜', category: '家具', room: 'kitchen' } });

  // ----- 朝南老人房 -----
  putIn('elder', 'bed', [1.2, 2.0, 'fabricBeige'], { fromE: 1.22 }, { fromN: 2.2 }, 270, { info: { name: '护理床', category: '家具 / 适老', func: '床高 45cm，一侧带起身扶手，可升降床头，南+东双面采光', room: 'elder' } });
  putIn('elder', 'bedRail', [0.9, 0.75], { fromE: 1.5 }, { fromN: 1.46 }, 0, { info: { name: '床边起身扶手', category: '适老无障碍', func: '立柱落地、紧贴床侧，扶手高 0.75m，辅助老人起身', room: 'elder' } });
  putIn('elder', 'cabinet', [0.45, 0.5, 0.4, 'woodLight', 1], { fromE: 0.38 }, { fromN: 1.05 }, 270, { info: { name: '床头柜', category: '家具', room: 'elder' } });
  putIn('elder', 'armchair', ['fabricGreen'], { fromW: 0.68 }, { fromS: 0.78 }, 150, { info: { name: '起身辅助椅', category: '家具 / 适老', func: '高座面 + 扶手，方便老人起坐', room: 'elder' } });
  putIn('elder', 'cabinet', [1.6, 2.1, 0.55, 'woodWhite', 2], { fromE: 1.5 }, { fromN: 0.42 }, 0, { info: { name: '衣柜', category: '家具', room: 'elder' } });
  putIn('elder', 'plant', [0.8], { fromE: 0.45 }, { fromS: 0.5 });

  // ----- 无障碍卫生间 -----
  const toilet = models().toilet;
  putIn('bath1', 'toilet', [], { fromE: 0.5 }, { fromS: 0.5 }, 270, { info: { name: '坐便器（OBJ 模型）', category: '卫浴', func: '由自写 OBJ/MTL 解析器加载：toilet.obj，含顶点、纹理坐标、法线和材质', room: 'bath1', data: { 顶点数: toilet.userData.stats.vertices, 三角形数: toilet.userData.stats.triangles, 材质数: toilet.userData.stats.materials } } });
  putIn('bath1', 'grabBar', [0.7], { fromE: 0.6 }, { fromS: 0.16 }, 0, { y: 0.75, info: { name: '马桶安全抓杆', category: '适老无障碍', func: '承重 ≥ 100kg，辅助如厕起身', room: 'bath1' } });
  putIn('bath1', 'showerZone', [], { fromE: 0.85 }, { fromN: 0.75 }, 180, { solid: false, info: { name: '无障碍淋浴区', category: '适老无障碍', func: '无挡水条、折叠淋浴座椅、L 形安全抓杆、防滑地砖', room: 'bath1' } });
  const bath1 = requireRoom('bath1');
  navFootprints.push({ moduleId: 'shower-clearance', floor: 0, bounds: { x0: bath1.x1 - 1.5, x1: bath1.x1 - 0.15, z0: bath1.z0 + 0.1, z1: bath1.z0 + 1.38 } });
  putIn('bath1', 'bathroomVanity', [], { fromW: 2.2 }, { fromN: 0.42 }, 0, { info: { name: '洗手台', category: '卫浴', func: '台下可容膝，轮椅可接近', room: 'bath1' } });
  putIn('bath1', 'wallMirror', [], { fromW: 2.2 }, { fromN: 0.13 }, 90, { y: 1.2, solid: false, info: { name: '一层卫生间镜子', category: '家具 / 卫浴', room: 'bath1' } });

  // ----- 一层客房（西北） -----
  putIn('guest1', 'bed', [1.5, 2.0, 'fabricBlue'], { fromW: 1.25 }, { fromS: 1.95 }, 90, { info: { name: '一层客床', category: '家具', func: '陪护与客用卧室', room: 'guest1' } });
  putIn('guest1', 'cabinet', [0.45, 0.5, 0.4, 'woodLight', 1], { fromW: 0.42 }, { fromS: 1.0 }, 90, { info: { name: '床头柜', category: '家具', room: 'guest1' } });
  putIn('guest1', 'cabinet', [1.6, 2.1, 0.55, 'woodWhite', 2], { fromE: 0.38 }, { fromN: 1.85 }, 270, { info: { name: '衣柜', category: '家具', room: 'guest1' } });
  putIn('guest1', 'plant', [0.8], { fromW: 0.55 }, { fromN: 0.55 });

  // ----- 设备间（西中） -----
  putIn('utility', 'washer', [], { fromW: 0.85 }, { fromN: 0.41 }, 0, { info: { name: '洗衣机', category: '家电', room: 'utility' } });
  putIn('utility', 'washer', [], { fromW: 0.85 }, { fromN: 0.41 }, 0, { solid: false, y: 0.87, info: { name: '干衣机（热泵式）', category: '家电 / 节能', room: 'utility' } });
  putIn('utility', 'laundrySink', [], { fromW: 1.82 }, { fromN: 0.4 }, 0, { info: { name: '洗衣池', category: '家具', room: 'utility' } });

  // ----- 门厅玄关 -----
  putIn('hall1', 'cabinet', [1.2, 1.0, 0.36, 'woodLight', 2], { fromE: 0.32 }, { fromS: 1.4 }, 270, { info: { name: '鞋柜 + 换鞋凳', category: '家具 / 适老', func: '南主入户门玄关处可坐下换鞋', room: 'hall1' } });
  putKind('continuousHallwayRail', [], 0, 0, 0, { solid: false, id: 'hall1-continuous-rail', info: { name: '走廊连续扶手', category: '适老无障碍', func: '高 85cm，沿玄关与客厅走廊墙面设置，老人行走时可随时扶握', room: 'hall1', maintain: '牢固度检查：2026-08 正常' } });

  // ================= 二层 =================
  // ----- 主卧 -----
  putIn('master', 'bed', [1.8, 2.0, 'fabricBlue'], { fromW: 2.2 }, { fromN: 1.2 }, 0, { info: { name: '双人床', category: '家具', room: 'master' } });
  putIn('master', 'rug', [2.4, 1.2], { fromW: 2.2 }, { fromS: 1.75 }, 0, { y: 0.02, solid: false });
  for (const fromW of [0.95, 3.45]) {
    putIn('master', 'cabinet', [0.45, 0.5, 0.4, 'woodLight', 1], { fromW }, { fromN: 0.4 }, 0, { info: { name: '床头柜', category: '家具', room: 'master' } });
  }
  putIn('master', 'deskLamp', [], { fromW: 0.95 }, { fromN: 0.4 }, 0, { y: 0.5, solid: false });
  putIn('master', 'deskLamp', [], { fromW: 3.45 }, { fromN: 0.4 }, 0, { y: 0.5, solid: false });
  putIn('master', 'cabinet', [1.8, 2.2, 0.6, 'woodWhite', 3], { fromE: 0.45 }, { fromN: 1.6 }, 270, { info: { name: '衣柜', category: '家具', func: '整体收纳', room: 'master' } });
  putIn('master', 'vanityWithMirror', [], { fromW: 0.4 }, { fromS: 1.0 }, 90, { info: { name: '梳妆台', category: '家具', room: 'master' } });
  putIn('master', 'plant', [0.8], { fromW: 0.45 }, { fromN: 0.55 }, 0);

  // ----- 二层卫生间 -----
  putIn('bath2', 'bathtub', [], { fromCX: 0 }, { fromN: 0.55 }, 0, { info: { name: '浴缸', category: '卫浴', func: '防滑底面，侧边设扶手', room: 'bath2' } });
  putIn('bath2', 'toilet', [], { fromW: 0.55 }, { fromN: 1.8 }, 90, { info: { name: '坐便器（OBJ 模型）', category: '卫浴', func: '由自写 OBJ/MTL 解析器加载：toilet.obj，含顶点、纹理坐标、法线和材质', room: 'bath2', data: { 顶点数: toilet.userData.stats.vertices, 三角形数: toilet.userData.stats.triangles, 材质数: toilet.userData.stats.materials } } });
  putIn('bath2', 'bathroomVanity', [], { fromW: 0.45 }, { fromS: 1.5 }, 90, { info: { name: '洗手台', category: '卫浴', room: 'bath2' } });
  putIn('bath2', 'wallMirror', [], { fromW: 0.12 }, { fromS: 1.5 }, 0, { y: 1.2, solid: false, info: { name: '二层卫生间镜子', category: '家具 / 卫浴', room: 'bath2' } });

  // ----- 儿童房 -----
  putIn('kid', 'bed', [1.0, 2.0, 'fabricPink'], { fromW: 0.75 }, { fromN: 1.2 }, 0, { info: { name: '儿童床（带护栏）', category: '家具 / 安全', func: '床侧防护栏，防坠落', room: 'kid' } });
  putIn('kid', 'bedGuard', [], { fromW: 1.32 }, { fromN: 1.0 }, 0, { solid: false, y: 0.52 });
  putIn('kid', 'table', [1.2, 0.6, 0.72, 'woodWhite', 'woodWhite'], { fromW: 2.5 }, { fromN: 0.5 }, 0, { info: { name: '学习桌', category: '家具', func: '靠窗布置，自然采光充足', room: 'kid' } });
  putIn('kid', 'deskLamp', [], { fromW: 2.9 }, { fromN: 0.45 }, 0, { y: 0.72, solid: false });
  putIn('kid', 'officeChair', [], { fromW: 2.5 }, { fromN: 1.1 }, 180, { solid: false });
  putIn('kid', 'bookshelf', [1.2, 1.6], { fromE: 0.35 }, { fromS: 1.3 }, 270, { info: { name: '儿童书架', category: '家具', room: 'kid' } });
  putIn('kid', 'toyBox', [], { fromCX: 0.2 }, { fromS: 0.7 }, 0, { info: { name: '软包玩具箱', category: '家具 / 安全', func: '软包圆角，防磕碰', room: 'kid' } });
  putIn('kid', 'rug', [1.8, 1.4], { fromCX: 0.2 }, { fromS: 2.0 }, 0, { y: 0.02, solid: false });

  // ----- 书房 -----
  putIn('study', 'table', [1.4, 0.65, 0.75, 'woodDark', 'darkMetal'], { fromW: 1.9 }, { fromS: 0.55 }, 0, { info: { name: '书桌', category: '家具', func: '朝南靠窗，白天以自然光为主', room: 'study' } });
  putIn('study', 'deskLamp', [], { fromW: 2.4 }, { fromS: 0.5 }, 0, { y: 0.75, solid: false });
  putIn('study', 'officeChair', [], { fromW: 1.9 }, { fromS: 1.2 }, 0, { solid: false });
  putIn('study', 'bookshelf', [1.2, 2.0], { fromE: 0.35 }, { fromN: 1.4 }, 270, { info: { name: '书柜', category: '家具', room: 'study' } });
  putIn('study', 'bookshelf', [1.2, 2.0], { fromE: 0.35 }, { fromN: 2.8 }, 270, { info: { name: '书柜', category: '家具', room: 'study' } });
  putIn('study', 'armchair', ['leather'], { fromW: 0.75 }, { fromN: 1.0 }, 40, { info: { name: '阅读椅', category: '家具', room: 'study' } });
  wallArtIn('study', { fromW: 0.12 }, 1.4, { fromN: 0.75 }, 90, 0.8, 0.6, 3);

  // ----- 家庭起居室 -----
  putIn('family', 'sofa', [2.6, 'fabricBeige'], { fromW: 0.65 }, { fromCZ: 0 }, 90, { info: { name: '起居室沙发', category: '家具', room: 'family' } });
  putIn('family', 'rug', [2.4, 3.0], { fromCX: -0.3 }, { fromCZ: 0 }, 0, { y: 0.02, solid: false });
  putIn('family', 'coffeeTable', [], { fromCX: -0.7 }, { fromCZ: 0 }, 90);
  putIn('family', 'familyTvStand', [], { fromE: 0.4 }, { fromCZ: 0 }, 0, { info: { name: '电视柜', category: '家具', room: 'family' } });
  putIn('family', 'plant', [1.0], { fromE: 0.55 }, { fromS: 0.6 }, 0);
  putIn('family', 'plant', [0.8], { fromW: 0.5 }, { fromS: 0.6 }, 0);
  wallArtIn('family', { fromW: 0.12 }, 1.5, { fromCZ: 0 }, 90, 1.6, 0.8, 4);

  // ----- 客房 -----
  putIn('guest', 'bed', [1.5, 2.0, 'fabricGreen'], { fromW: 1.35 }, { fromN: 2.6 }, 90, { info: { name: '客床', category: '家具', room: 'guest' } });
  putIn('guest', 'cabinet', [0.45, 0.5, 0.4, 'woodLight', 1], { fromW: 0.55 }, { fromS: 0.8 }, 90);
  putIn('guest', 'cabinet', [1.6, 2.1, 0.6, 'woodWhite', 2], { fromE: 1.1 }, { fromN: 0.45 }, 0, { info: { name: '衣柜', category: '家具', room: 'guest' } });
  wallArtIn('guest', { fromW: 0.12 }, 1.4, { fromN: 2.6 }, 90, 1.0, 0.6, 5);

  // ----- 二层走廊 -----
  putIn('hall2', 'plant', [0.9], { fromW: 0.5 }, { fromCZ: 0 }, 0);
  wallArtIn('hall2', { fromW: 2.0 }, 1.4, { fromN: 0.11 }, 0, 1.2, 0.7, 6);

  return { root, modules, modulesById, navFootprints };
}

/** Create one independently mountable furniture module without needing a house scene. */
export function createFurnitureModule(
  id: string,
  kind: FurnitureKind | string,
  args: unknown[] = [],
  info: Partial<ModuleInfo> = { name: id, category: '家具' },
) {
  const object = createFurnitureGeometry(kind, { args });
  return createFurnitureModuleFromObject(id, object, { name: id, category: '家具', ...info });
}

/** Create one furniture unit through the same definition contract used for imported models. */
export function createFurnitureFromConfig(_context: ModuleFactoryContext, config: FurnitureModuleConfig): SceneModule {
  const module = createFurnitureModule(config.id, config.kind, config.args, config.info ?? { name: config.id, category: '家具' });
  if (config.pose) module.place(config.pose);
  module.setCapability(MODULE_CAPABILITY.footprint, new THREE.Box3().setFromObject(module.root));
  return module;
}

export function furnitureDefinition(kind?: FurnitureKind): SceneModuleDefinition<FurnitureModuleConfig> {
  return {
    id: kind ? `furniture-${kind}` : 'furniture-item',
    kind: 'furniture',
    create: (context, config) => createFurnitureFromConfig(context, { ...config, kind: kind ?? config.kind }),
  };
}

export function furnitureDefinitions(): SceneModuleDefinition<FurnitureModuleConfig>[] {
  return [furnitureDefinition(), ...Object.keys(furnitureFactories).map((kind) => furnitureDefinition(kind as FurnitureKind))];
}
