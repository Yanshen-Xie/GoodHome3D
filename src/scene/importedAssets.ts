// 正式场景中的外部模型（Blender 导出的 GLB）：在 IMPORTED_ASSETS 里登记一条，启动时就会放进整屋。
// 每件导入模型都是普通场景模块：可以点选、显示信息卡片、随剖切隐藏、投射阴影，solid 为 true 时人物寻路会绕开它。
//
// 接入一件新模型的步骤（详见 docs/接手教程.md）：
//  1. 把 GLB 放到 src/assets/models/（单位米、原点在底面中心、正面朝 +z）。
//  2. 在本文件顶部 import 它的地址：import sofaUrl from '../assets/models/sofa.glb?url';
//     必须用 ?url 导入，单文件打包时模型才会被内嵌进 HTML，离线也能打开。
//  3. 在 IMPORTED_ASSETS 里加一条；要替换原有的程序生成家具，把旧家具的模块 ID 写进 replaces。
//     旧家具的模块 ID 可以在「原子模块预览 → 整屋实时模块」里查到，如 '三人布艺沙发-1'。
import * as THREE from 'three';
import { createExternalModelModule } from '../modules/externalModel.js';
import type { ModuleInfo, SceneModuleContract } from '../modules/contracts';
import type { SceneModuleHost } from '../modules/host.js';
import { FLOORS } from './layout.js';
import { sectionPlane, setInfo } from './common.js';

export interface ImportedAssetPlacement {
  /** 模块 ID，整屋内唯一，建议用英文小写和连字符，如 'blender-sofa-living' */
  readonly id: string;
  /** 用 ?url 导入得到的模型地址 */
  readonly asset: string;
  /** 楼层：0 为一层，1 为二层 */
  readonly floor: number;
  /** 底面中心在平面上的位置（米），坐标系见 src/scene/layout.ts 开头 */
  readonly x: number;
  readonly z: number;
  /** 离本层地面的高度，挂墙或放在台面上的物件才需要 */
  readonly y?: number;
  /** 绕竖直轴转多少度 */
  readonly rotationDeg?: number;
  readonly scale?: number;
  /** true：按包围盒登记导航占地，人物和漫游会绕开；地毯、挂画等设为 false */
  readonly solid: boolean;
  /** 信息卡片内容，至少写 name；room 写房间 ID（见 layout.ts 的 ROOMS） */
  readonly info: ModuleInfo;
  /** 要被这件模型替换掉的原有家具模块 ID */
  readonly replaces?: readonly string[];
}

/** 正式场景里的导入模型清单；空着时整屋和原来完全一样 */
export const IMPORTED_ASSETS: readonly ImportedAssetPlacement[] = [
  // 示例（模型文件放好后去掉注释）：
  // {
  //   id: 'blender-sofa-living', asset: sofaUrl, floor: 0, x: -7.35, z: 2.8, rotationDeg: 90, solid: true,
  //   info: { name: '三人布艺沙发', category: '家具', room: 'living', func: 'Blender 建模，座高 45cm' },
  //   replaces: ['三人布艺沙发-1'],
  // },
];

/** 把一件导入模型装进整屋；parent 必须是可点选的图层（家具层） */
export async function placeImportedAsset(
  placement: ImportedAssetPlacement,
  host: SceneModuleHost,
  parent: THREE.Object3D,
  signal?: AbortSignal,
): Promise<SceneModuleContract> {
  if (placement.floor !== 0 && placement.floor !== 1) throw new Error(`导入模型 ${placement.id} 的楼层只能是 0 或 1`);
  if (host.has(placement.id)) throw new Error(`导入模型 ID 重复：${placement.id}`);
  for (const id of placement.replaces ?? []) {
    if (!host.has(id)) throw new Error(`导入模型 ${placement.id} 要替换的家具不存在：${id}`);
  }
  const info: ModuleInfo = { category: 'Blender 导入模型', floor: placement.floor, ...placement.info };
  const module = await createExternalModelModule({ signal }, {
    id: placement.id,
    asset: placement.asset,
    info,
    position: [placement.x, FLOORS[placement.floor].y + (placement.y ?? 0), placement.z],
    rotation: [0, THREE.MathUtils.degToRad(placement.rotationDeg ?? 0), 0],
    scale: placement.scale ?? 1,
  });
  const root = module.root;
  setInfo(root, info); // 点选时沿父节点找 userData.info
  // 带动画的模型不做静态合并，否则动画驱动的部件会被合并掉
  if (module.getCapability<{ clips: readonly unknown[] }>('animation')?.clips.length) root.userData.dynamic = true;
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // 和整屋其他材质一样响应剖切平面（分层查看时隐藏上层）
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) if (!m.clippingPlanes) m.clippingPlanes = [sectionPlane];
  });
  for (const id of placement.replaces ?? []) host.remove(id, { dispose: true });
  module.mount(parent);
  host.add(module, { mount: false, floor: placement.floor, footprint: placement.solid });
  return module;
}

/** 启动时装入清单里的全部模型；某一件失败只记录错误，不影响其他模型和整屋运行 */
export async function placeImportedAssets(
  host: SceneModuleHost,
  parent: THREE.Object3D,
  placements: readonly ImportedAssetPlacement[] = IMPORTED_ASSETS,
): Promise<{ placed: SceneModuleContract[]; failed: { id: string; error: string }[] }> {
  const placed: SceneModuleContract[] = [];
  const failed: { id: string; error: string }[] = [];
  for (const placement of placements) {
    try {
      placed.push(await placeImportedAsset(placement, host, parent));
    } catch (error) {
      console.error('导入模型加载失败：' + placement.id, error);
      failed.push({ id: placement.id, error: String((error as Error)?.message ?? error) });
    }
  }
  return { placed, failed };
}
