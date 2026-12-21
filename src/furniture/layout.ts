// 户型装配：为单件家具模块设置位置，并输出导航占地；程序模型几何由家具工厂创建。
import * as THREE from 'three';
import { setInfo } from '../scene/common.js';
import { FLOORS } from '../scene/layout.js';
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
  const wallArt = (x: number, y: number, z: number, rotDeg: number, floor: number, w: number, h: number, seed: number) => putKind('painting', [w, h, seed], x, z, rotDeg, { floor, y, solid: false, info: { name: '装饰画', category: '家具 / 软装', func: '墙面软装，程序生成的抽象画' } });

  // ================= 一层（按 docs/floor1-plan.png：15.0m × 11.0m） =================
  // ----- 客厅（x∈[-7.5,0.0], z∈[0.8,5.5]） -----
  putKind('sofa', [2.6], -6.85, 3.1, 90, { info: { name: '三人布艺沙发', category: '家具', func: '圆角设计、座高 45cm，便于老人起坐', room: 'living' } });
  putKind('armchair', [], -5.3, 1.7, 30, { info: { name: '单人扶手椅', category: '家具', func: '带扶手，方便起身', room: 'living' } });
  putKind('rug', [2.6, 3.2], -5.1, 3.1, 0, { y: 0.02, solid: false });
  // 茶几与沙发之间留 0.9m 以上通道，东侧留足 ∅1.5m 轮椅回转空间
  putKind('coffeeTable', [], -5.1, 3.1, 90, { info: { name: '圆角茶几', category: '家具 / 适老', func: '四角 R25 圆角，防止磕碰', room: 'living' } });
  putKind('tvPartition', [], -3.2, 3.1, 0, { info: { name: '电视背景墙隔断', category: '家具', func: '木饰面隔断，分隔客厅会客区与玄关过道', room: 'living' } });
  putKind('plant', [1.0], -6.95, 4.9);
  putKind('plant', [0.9], -0.45, 4.95);
  putKind('bookshelf', [1.2, 1.9], -6.7, 1.12, 0, { info: { name: '书架', category: '家具', room: 'living' } });
  wallArt(-2.983, 1.3, 3.1, 90, 0, 1.4, 0.8, 1);

  // ----- 餐厅（x∈[1.0,4.5], z∈[-5.5,-1.0]） -----
  putKind('table', [1.5, 0.9, 0.75], 2.75, -3.1, 0, { info: { name: '实木餐桌', category: '家具', func: '四人餐桌，桌角圆润处理', room: 'dining' } });
  const chair = models().chair;
  for (const [x, z, r] of [[2.35, -3.75, 0], [3.15, -3.75, 0], [2.35, -2.45, 180], [3.15, -2.45, 180]]) putKind('diningChair', [], x, z, r, { solid: false, info: { name: '餐椅（OBJ 模型）', category: '家具', func: '由自写 OBJ/MTL 解析器加载：dining_chair.obj，含顶点、纹理坐标、法线和材质', room: 'dining', data: { 顶点数: chair.userData.stats.vertices, 三角形数: chair.userData.stats.triangles, 材质数: chair.userData.stats.materials } } });
  putKind('cabinet', [1.8, 0.75, 0.42, 'woodDark', 4], 1.35, -3.1, 90, { info: { name: '餐边柜', category: '家具', room: 'dining' } });
  wallArt(4.38, 1.3, -3.8, -90, 0, 1.0, 0.7, 2);

  // ----- 厨房（x∈[4.5,7.5], z∈[-5.5,-1.0]） -----
  putKind('eastKitchenCounter', [], 7.08, -3.35, 270, { info: { name: '橱柜（东侧）', category: '家具', func: '台面高 90cm', room: 'kitchen' } });
  putKind('cabinet', [1.1, 0.86, 0.6, 'woodWhite', 2], 6.05, -5.08, 0, { info: { name: '橱柜（北侧）', category: '家具', func: '洗菜备餐区', room: 'kitchen' } });
  putKind('cooktop', [], 7.08, -4.15, 270, { solid: false, y: 0.9, info: { name: '燃气灶', category: '厨房设备 / 安全', func: '带熄火保护装置，意外熄火自动断气', room: 'kitchen', maintain: '熄火保护测试：2026-07 正常' } });
  putKind('rangeHood', [], 7.13, -4.15, 0, { solid: false, y: 1.7, info: { name: '油烟机', category: '厨房设备', room: 'kitchen' } });
  putKind('refrigerator', [], 5.0, -5.0, 0, { info: { name: '一级能效冰箱', category: '家电 / 节能', func: '变频压缩机，日耗电约 0.8 kWh', room: 'kitchen' } });
  putKind('kitchenUpperCabinet', [], 6.0, -1.32, 180, { solid: false, y: 1.6, info: { name: '吊柜', category: '家具', room: 'kitchen' } });

  // ----- 朝南老人房（x∈[3.0,7.5], z∈[1.4,5.5]） -----
  putKind('bed', [1.2, 2.0, 'fabricBeige'], 6.28, 3.6, 270, { info: { name: '护理床', category: '家具 / 适老', func: '床高 45cm，一侧带起身扶手，可升降床头，南+东双面采光', room: 'elder' } });
  putKind('bedRail', [0.9, 0.75], 6.0, 2.86, 0, { info: { name: '床边起身扶手', category: '适老无障碍', func: '立柱落地、紧贴床侧，扶手高 0.75m，辅助老人起身', room: 'elder' } });
  putKind('cabinet', [0.45, 0.5, 0.4, 'woodLight', 1], 7.12, 2.45, 270, { info: { name: '床头柜', category: '家具', room: 'elder' } });
  putKind('armchair', ['fabricGreen'], 3.68, 4.72, 150, { info: { name: '起身辅助椅', category: '家具 / 适老', func: '高座面 + 扶手，方便老人起坐', room: 'elder' } });
  putKind('cabinet', [1.6, 2.1, 0.55, 'woodWhite', 2], 6.0, 1.82, 0, { info: { name: '衣柜', category: '家具', room: 'elder' } });
  putKind('plant', [0.8], 7.05, 5.0);

  // ----- 无障碍卫生间（x∈[3.0,7.5], z∈[-1.0,1.4]） -----
  const toilet = models().toilet;
  putKind('toilet', [], 7.0, 0.9, 270, { info: { name: '坐便器（OBJ 模型）', category: '卫浴', func: '由自写 OBJ/MTL 解析器加载：toilet.obj，含顶点、纹理坐标、法线和材质', room: 'bath1', data: { 顶点数: toilet.userData.stats.vertices, 三角形数: toilet.userData.stats.triangles, 材质数: toilet.userData.stats.materials } } });
  putKind('grabBar', [0.7], 6.9, 1.24, 0, { y: 0.75, info: { name: '马桶安全抓杆', category: '适老无障碍', func: '承重 ≥ 100kg，辅助如厕起身', room: 'bath1' } });
  putKind('showerZone', [], 6.65, -0.25, 180, { solid: false, info: { name: '无障碍淋浴区', category: '适老无障碍', func: '无挡水条、折叠淋浴座椅、L 形安全抓杆、防滑地砖', room: 'bath1' } });
  navFootprints.push({ moduleId: 'shower-clearance', floor: 0, bounds: { x0: 6.0, x1: 7.35, z0: -0.9, z1: 0.38 } });
  putKind('bathroomVanity', [], 5.2, -0.58, 0, { info: { name: '洗手台', category: '卫浴', func: '台下可容膝，轮椅可接近', room: 'bath1' } });
  putKind('wallMirror', [], 5.2, -0.87, 90, { y: 1.2, solid: false, info: { name: '一层卫生间镜子', category: '家具 / 卫浴', room: 'bath1' } });

  // ----- 一层客房（西北，x∈[-7.5,-3.0], z∈[-5.5,-1.0]） -----
  putKind('bed', [1.5, 2.0, 'fabricBlue'], -6.25, -2.95, 90, { info: { name: '一层客床', category: '家具', func: '陪护与客用卧室', room: 'guest1' } });
  putKind('cabinet', [0.45, 0.5, 0.4, 'woodLight', 1], -7.08, -2.0, 90, { info: { name: '床头柜', category: '家具', room: 'guest1' } });
  putKind('cabinet', [1.6, 2.1, 0.55, 'woodWhite', 2], -3.38, -3.65, 270, { info: { name: '衣柜', category: '家具', room: 'guest1' } });
  putKind('plant', [0.8], -6.95, -4.95);

  // ----- 设备间（西中，x∈[-7.5,-3.0], z∈[-1.0,0.8]） -----
  putKind('washer', [], -6.65, -0.59, 0, { info: { name: '洗衣机', category: '家电', room: 'utility' } });
  putKind('washer', [], -6.65, -0.59, 0, { solid: false, y: 0.87, info: { name: '干衣机（热泵式）', category: '家电 / 节能', room: 'utility' } });
  putKind('laundrySink', [], -5.68, -0.60, 0, { info: { name: '洗衣池', category: '家具', room: 'utility' } });

  // ----- 门厅玄关（x∈[0.0,3.0], z∈[-1.0,5.5]） -----
  putKind('cabinet', [1.2, 1.0, 0.36, 'woodLight', 2], 2.68, 4.1, 270, { info: { name: '鞋柜 + 换鞋凳', category: '家具 / 适老', func: '南主入户门玄关处可坐下换鞋', room: 'hall1' } });
  putKind('continuousHallwayRail', [], 0, 0, 0, { solid: false, id: 'hall1-continuous-rail', info: { name: '走廊连续扶手', category: '适老无障碍', func: '高 85cm，沿玄关与客厅走廊墙面设置，老人行走时可随时扶握', room: 'hall1', maintain: '牢固度检查：2026-08 正常' } });

  // ================= 二层（同步对齐 15.0m × 11.0m） =================
  // ----- 主卧（x∈[-7.5,-3.0], z∈[-5.5,-1.0]） -----
  putKind('bed', [1.8, 2.0, 'fabricBlue'], -5.3, -4.3, 0, { floor: 1, info: { name: '双人床', category: '家具', room: 'master' } });
  putKind('rug', [2.4, 1.2], -5.3, -2.75, 0, { y: 0.02, floor: 1, solid: false });
  for (const x of [-6.55, -4.05]) putKind('cabinet', [0.45, 0.5, 0.4, 'woodLight', 1], x, -5.1, 0, { floor: 1, info: { name: '床头柜', category: '家具', room: 'master' } });
  putKind('deskLamp', [], -6.55, -5.1, 0, { floor: 1, y: 0.5, solid: false });
  putKind('deskLamp', [], -4.05, -5.1, 0, { floor: 1, y: 0.5, solid: false });
  putKind('cabinet', [1.8, 2.2, 0.6, 'woodWhite', 3], -3.45, -3.9, 270, { floor: 1, info: { name: '衣柜', category: '家具', func: '整体收纳', room: 'master' } });
  putKind('vanityWithMirror', [], -7.1, -2.0, 90, { floor: 1, info: { name: '梳妆台', category: '家具', room: 'master' } });
  putKind('plant', [0.8], -7.05, -4.95, 0, { floor: 1 });

  // ----- 二层卫生间（x∈[1.0,3.3], z∈[-5.5,-1.0]） -----
  putKind('bathtub', [], 2.15, -4.95, 0, { floor: 1, info: { name: '浴缸', category: '卫浴', func: '防滑底面，侧边设扶手', room: 'bath2' } });
  putKind('toilet', [], 1.55, -3.7, 90, { floor: 1, info: { name: '坐便器（OBJ 模型）', category: '卫浴', func: '由自写 OBJ/MTL 解析器加载：toilet.obj，含顶点、纹理坐标、法线和材质', room: 'bath2', data: { 顶点数: toilet.userData.stats.vertices, 三角形数: toilet.userData.stats.triangles, 材质数: toilet.userData.stats.materials } } });
  putKind('bathroomVanity', [], 1.45, -2.5, 90, { floor: 1, info: { name: '洗手台', category: '卫浴', room: 'bath2' } });
  putKind('wallMirror', [], 1.12, -2.5, 0, { floor: 1, y: 1.2, solid: false, info: { name: '二层卫生间镜子', category: '家具 / 卫浴', room: 'bath2' } });

  // ----- 儿童房（x∈[3.3,7.5], z∈[-5.5,-1.0]） -----
  putKind('bed', [1.0, 2.0, 'fabricPink'], 4.05, -4.3, 0, { floor: 1, info: { name: '儿童床（带护栏）', category: '家具 / 安全', func: '床侧防护栏，防坠落', room: 'kid' } });
  putKind('bedGuard', [], 4.62, -4.5, 0, { floor: 1, solid: false, y: 0.52 });
  putKind('table', [1.2, 0.6, 0.72, 'woodWhite', 'woodWhite'], 5.8, -5.0, 0, { floor: 1, info: { name: '学习桌', category: '家具', func: '靠窗布置，自然采光充足', room: 'kid' } });
  putKind('deskLamp', [], 6.2, -5.05, 0, { floor: 1, y: 0.72, solid: false });
  putKind('officeChair', [], 5.8, -4.4, 180, { floor: 1, solid: false });
  putKind('bookshelf', [1.2, 1.6], 7.15, -2.3, 270, { floor: 1, info: { name: '儿童书架', category: '家具', room: 'kid' } });
  putKind('toyBox', [], 5.6, -1.7, 0, { floor: 1, info: { name: '软包玩具箱', category: '家具 / 安全', func: '软包圆角，防磕碰', room: 'kid' } });
  putKind('rug', [1.8, 1.4], 5.6, -3.0, 0, { y: 0.02, floor: 1, solid: false });

  // ----- 书房（x∈[-7.5,-3.0], z∈[0.8,5.5]） -----
  putKind('table', [1.4, 0.65, 0.75, 'woodDark', 'darkMetal'], -5.6, 4.95, 0, { floor: 1, info: { name: '书桌', category: '家具', func: '朝南靠窗，白天以自然光为主', room: 'study' } });
  putKind('deskLamp', [], -5.1, 5.0, 0, { floor: 1, y: 0.75, solid: false });
  putKind('officeChair', [], -5.6, 4.3, 0, { floor: 1, solid: false });
  putKind('bookshelf', [1.2, 2.0], -3.35, 2.2, 270, { floor: 1, info: { name: '书柜', category: '家具', room: 'study' } });
  putKind('bookshelf', [1.2, 2.0], -3.35, 3.6, 270, { floor: 1, info: { name: '书柜', category: '家具', room: 'study' } });
  putKind('armchair', ['leather'], -6.75, 1.8, 40, { floor: 1, info: { name: '阅读椅', category: '家具', room: 'study' } });
  wallArt(-7.38, 1.4, 1.55, 90, 1, 0.8, 0.6, 3);

  // ----- 家庭起居室（x∈[-3.0,3.0], z∈[0.8,5.5]） -----
  putKind('sofa', [2.6, 'fabricBeige'], -2.35, 3.15, 90, { floor: 1, info: { name: '起居室沙发', category: '家具', room: 'family' } });
  putKind('rug', [2.4, 3.0], -0.3, 3.15, 0, { y: 0.02, floor: 1, solid: false });
  putKind('coffeeTable', [], -0.7, 3.15, 90, { floor: 1 });
  putKind('familyTvStand', [], 2.6, 3.15, 0, { floor: 1, info: { name: '电视柜', category: '家具', room: 'family' } });
  putKind('plant', [1.0], 2.45, 4.9, 0, { floor: 1 });
  putKind('plant', [0.8], -2.5, 4.9, 0, { floor: 1 });
  wallArt(-2.88, 1.5, 3.15, 90, 1, 1.6, 0.8, 4);

  // ----- 客房（x∈[3.0,7.5], z∈[0.8,5.5]） -----
  putKind('bed', [1.5, 2.0, 'fabricGreen'], 4.35, 3.4, 90, { floor: 1, info: { name: '客床', category: '家具', room: 'guest' } });
  putKind('cabinet', [0.45, 0.5, 0.4, 'woodLight', 1], 3.55, 4.7, 90, { floor: 1 });
  putKind('cabinet', [1.6, 2.1, 0.6, 'woodWhite', 2], 6.4, 1.25, 0, { floor: 1, info: { name: '衣柜', category: '家具', room: 'guest' } });
  wallArt(3.12, 1.4, 3.4, 90, 1, 1.0, 0.6, 5);

  // ----- 二层走廊 -----
  putKind('plant', [0.9], -7.0, -0.1, 0, { floor: 1 });
  wallArt(-5.5, 1.4, -0.89, 0, 1, 1.2, 0.7, 6);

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
