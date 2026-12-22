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
import type { ExternalModelCache } from '../modules/externalModel.js';
import type { ModuleInfo, SceneModuleContract } from '../modules/contracts';
import type { SceneModuleHost } from '../modules/host.js';
import { FLOORS, LANDMARKS, STOVE, inRoom, type RoomAnchorX, type RoomAnchorZ } from './layout.js';
import { sectionPlane, setInfo } from './common.js';
import sofaLivingUrl from '../assets/models/sofa_living.glb?url';
import coffeeTableUrl from '../assets/models/coffee_table.glb?url';
import armchairLivingUrl from '../assets/models/armchair_living.glb?url';
import diningTableUrl from '../assets/models/dining_table.glb?url';
import elderBedUrl from '../assets/models/elder_bed.glb?url';
import studyDeskUrl from '../assets/models/study_desk.glb?url';
import masterBedUrl from '../assets/models/master_bed.glb?url';
import guestBedUrl from '../assets/models/guest_bed.glb?url';
import kidBedUrl from '../assets/models/kid_bed.glb?url';
import bookshelfUrl from '../assets/models/bookshelf.glb?url';
import familyTvUnitUrl from '../assets/models/family_tv_unit.glb?url';
import plant01Url from '../assets/models/plant_01.glb?url';
import plant02Url from '../assets/models/plant_02.glb?url';
import wallArt01Url from '../assets/models/wall_art_01.glb?url';
import wallArt02Url from '../assets/models/wall_art_02.glb?url';
import wallArt03Url from '../assets/models/wall_art_03.glb?url';
import diningChairUrl from '../assets/models/dining_chair.glb?url';
import sideboardUrl from '../assets/models/sideboard.glb?url';
import kitchenPotUrl from '../assets/models/kitchen_pot.glb?url';
import teaSetUrl from '../assets/models/tea_set.glb?url';
import fridgeModernUrl from '../assets/models/fridge_modern.glb?url';
import vanityModernUrl from '../assets/models/vanity_modern.glb?url';
import bathtubModernUrl from '../assets/models/bathtub_modern.glb?url';
import washerModernUrl from '../assets/models/washer_modern.glb?url';
import wardrobeMasterUrl from '../assets/models/wardrobe_master.glb?url';
import wardrobeDoubleUrl from '../assets/models/wardrobe_double.glb?url';
import nightstandModernUrl from '../assets/models/nightstand_modern.glb?url';
import vanityDresserUrl from '../assets/models/vanity_dresser.glb?url';
import tvPartitionLivingUrl from '../assets/models/tv_partition_living.glb?url';
import kitchenCounterEastUrl from '../assets/models/kitchen_counter_east.glb?url';
import kitchenCounterNorthUrl from '../assets/models/kitchen_counter_north.glb?url';
import kitchenFaucetUrl from '../assets/models/kitchen_faucet.glb?url';
import kitchenUpperCabinetUrl from '../assets/models/kitchen_upper_cabinet.glb?url';
import cooktopModernUrl from '../assets/models/cooktop_modern.glb?url';
import rangeHoodModernUrl from '../assets/models/range_hood_modern.glb?url';
import officeChairModernUrl from '../assets/models/office_chair_modern.glb?url';
import shoeCabinetBenchUrl from '../assets/models/shoe_cabinet_bench.glb?url';
import deskLampModernUrl from '../assets/models/desk_lamp_modern.glb?url';
import laundrySinkModernUrl from '../assets/models/laundry_sink_modern.glb?url';
import toyChestModernUrl from '../assets/models/toy_chest_modern.glb?url';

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
  /** 座位沿模型局部 X 轴的偏移，朝向沿用摆放角度。 */
  readonly seats?: readonly number[];
  /** 沙发坐垫比靠背更靠前，局部 Z 轴偏移以米计。 */
  readonly seatForward?: number;
  /** 信息卡片内容，至少写 name；room 写房间 ID（见 layout.ts 的 ROOMS） */
  readonly info: ModuleInfo;
  /** 要被这件模型替换掉的原有家具模块 ID */
  readonly replaces?: readonly string[];
}

const roomPose = (roomId: string, ax: RoomAnchorX, az: RoomAnchorZ) => {
  const s = inRoom(roomId, ax, az);
  return { floor: s.floor, x: s.x, z: s.z };
};

/** 正式场景里的导入模型清单（均按房间相对锚点与共用家具地标推导）；空着时整屋和原来完全一样 */
export const IMPORTED_ASSETS: readonly ImportedAssetPlacement[] = [
  {
    id: 'blender-sofa-living', seats: [-0.36, 0.36], seatForward: 0.20, asset: sofaLivingUrl, ...roomPose('living', { fromW: 0.56 }, { fromCZ: -0.05 }), rotationDeg: 90, solid: true,
    info: { name: '三人布艺沙发', category: '家具', room: 'living', func: 'Blender 规范导出，圆角坐垫、座高 45cm，便于老人起坐' },
    replaces: ['三人布艺沙发-1'],
  },
  {
    id: 'blender-coffee-table-living', asset: coffeeTableUrl, ...roomPose('living', { fromW: 2.4 }, { fromCZ: -0.05 }), rotationDeg: 0, solid: true,
    info: { name: '圆角大理石茶几', category: '家具 / 适老', room: 'living', func: '圆形无锐角防磕碰，留足通道与 ∅1.5m 轮椅回转空间' },
    replaces: ['圆角茶几-1'],
  },
  {
    id: 'blender-armchair-living', seats: [0], asset: armchairLivingUrl, ...roomPose('living', { fromW: 2.2 }, { fromN: 0.9 }), rotationDeg: 30, solid: true,
    info: { name: '单人扶手椅', category: '家具', room: 'living', func: '橡木实木扶手，辅助老人起坐' },
    replaces: ['单人扶手椅-1'],
  },
  {
    id: 'blender-dining-table', asset: diningTableUrl, floor: 0, x: LANDMARKS.diningTable.x, z: LANDMARKS.diningTable.z, rotationDeg: 0, solid: true,
    info: { name: '实木餐桌', category: '家具', room: 'dining', func: '1.5m 四人实木餐桌，适配餐厨区动线' },
    replaces: ['实木餐桌-1'],
  },
  {
    id: 'blender-elder-bed', asset: elderBedUrl, ...roomPose('elder', { fromE: 1.08 }, { fromN: 2.2 }), rotationDeg: 270, solid: true,
    info: { name: '适老单人床', category: '家具 / 适老', room: 'elder', func: '床高适中、配侧边起身扶手，朝南双面采光' },
    replaces: ['护理床-1'],
  },
  {
    id: 'blender-armchair-elder', seats: [0], asset: armchairLivingUrl, ...roomPose('elder', { fromW: 0.68 }, { fromS: 0.78 }), rotationDeg: 150, solid: true,
    info: { name: '起身辅助椅', category: '家具 / 适老', room: 'elder', func: '高座面配实木扶手，方便老人起坐休息' },
    replaces: ['起身辅助椅-1'],
  },
  {
    id: 'blender-sofa-family', seats: [-0.36, 0.36], seatForward: 0.20, asset: sofaLivingUrl, ...roomPose('family', { fromW: 0.56 }, { fromCZ: 0 }), rotationDeg: 90, solid: true,
    info: { name: '起居室沙发', category: '家具', room: 'family', func: '二层家庭起居区三人沙发' },
    replaces: ['起居室沙发-1'],
  },
  {
    id: 'blender-coffee-table-family', asset: coffeeTableUrl, ...roomPose('family', { fromCX: -0.7 }, { fromCZ: 0 }), rotationDeg: 0, solid: true,
    info: { name: '起居室圆角茶几', category: '家具', room: 'family', func: '二层起居区大理石圆面茶几' },
    replaces: ['furniture-17'],
  },
  {
    id: 'blender-study-desk', asset: studyDeskUrl, ...roomPose('study', { fromW: 1.9 }, { fromS: 0.55 }), rotationDeg: 0, solid: true,
    info: { name: '实木书桌', category: '家具', room: 'study', func: '朝南靠窗书桌，自然采光充足' },
    replaces: ['书桌-1'],
  },
  {
    id: 'blender-armchair-study', seats: [0], asset: armchairLivingUrl, ...roomPose('study', { fromW: 0.75 }, { fromN: 1.0 }), rotationDeg: 40, solid: true,
    info: { name: '阅读椅', category: '家具', room: 'study', func: '二层书房实木阅读扶手椅' },
    replaces: ['阅读椅-1'],
  },
  // ===== 第二批：全屋卧室床、书架、二层电视柜+电视、双品种写实绿植 =====
  {
    id: 'blender-master-bed', asset: masterBedUrl, ...roomPose('master', { fromW: 2.2 }, { fromN: 1.12 }), rotationDeg: 0, solid: true,
    info: { name: '主卧双人床', category: '家具', room: 'master', func: '现代软包双人床（1.84×2.02m，低靠背不挡窗）' },
    replaces: ['双人床-1'],
  },
  {
    id: 'blender-guest1-bed', asset: guestBedUrl, ...roomPose('guest1', { fromW: 1.11 }, { fromN: 2.2 }), rotationDeg: 90, solid: true,
    info: { name: '一层客床', category: '家具', room: 'guest1', func: '带储物现代双人床（1.8×2.0m，低靠背居中对齐西窗），陪护与客用卧室' },
    replaces: ['一层客床-1'],
  },
  {
    id: 'blender-guest2-bed', asset: guestBedUrl, ...roomPose('guest', { fromW: 1.11 }, { fromN: 2.5 }), rotationDeg: 90, solid: true,
    info: { name: '二层客床', category: '家具', room: 'guest', func: '带储物现代双人床（1.8×2.0m）' },
    replaces: ['客床-1'],
  },
  {
    id: 'blender-kid-bed', asset: kidBedUrl, ...roomPose('kid', { fromW: 0.88 }, { fromN: 1.11 }), rotationDeg: 0, solid: true,
    info: { name: '儿童床', category: '家具 / 安全', room: 'kid', func: '饱满舒适单人床，圆润床头栏杆不挡采光窗' },
    replaces: ['儿童床-带护栏-1', 'furniture-10'],
  },
  {
    id: 'blender-kid-desk', asset: studyDeskUrl, ...roomPose('kid', { fromW: 2.5 }, { fromN: 0.5 }), rotationDeg: 0, scale: 0.96, solid: true,
    info: { name: '儿童学习桌', category: '家具', room: 'kid', func: '靠窗实木学习桌，自然采光充足' },
    replaces: ['学习桌-1'],
  },
  {
    id: 'blender-bookshelf-living', asset: bookshelfUrl, ...roomPose('living', { fromW: 0.8 }, { fromN: 0.3 }), rotationDeg: 0, solid: true,
    info: { name: '客厅原木书架', category: '家具', room: 'living', func: '现代原木展示书架' },
    replaces: ['书架-1'],
  },
  {
    id: 'blender-bookshelf-study-1', asset: bookshelfUrl, ...roomPose('study', { fromE: 0.3 }, { fromN: 1.4 }), rotationDeg: 270, solid: true,
    info: { name: '书房书柜（北）', category: '家具', room: 'study', func: '现代原木定制书柜' },
    replaces: ['书柜-1'],
  },
  {
    id: 'blender-bookshelf-study-2', asset: bookshelfUrl, ...roomPose('study', { fromE: 0.3 }, { fromN: 2.8 }), rotationDeg: 270, solid: true,
    info: { name: '书房书柜（南）', category: '家具', room: 'study', func: '现代原木定制书柜' },
    replaces: ['书柜-2'],
  },
  {
    id: 'blender-bookshelf-kid', asset: bookshelfUrl, ...roomPose('kid', { fromE: 0.29 }, { fromS: 0.68 }), rotationDeg: 270, scale: 0.92, solid: true,
    info: { name: '儿童书架', category: '家具', room: 'kid', func: '低矮易取放的原木儿童书架' },
    replaces: ['儿童书架-1'],
  },
  {
    id: 'blender-family-tv-unit', asset: familyTvUnitUrl, ...roomPose('family', { fromE: 0.35 }, { fromCZ: 0 }), rotationDeg: 270, solid: true,
    info: { name: '起居室实木电视柜', category: '家具', room: 'family', func: '现代 2.4m 低矮实木储物电视柜，上方配墙挂起居室智能电视' },
    replaces: ['电视柜-1'],
  },
  {
    id: 'blender-plant-living-sw', asset: plant01Url, ...roomPose('living', { fromW: 0.55 }, { fromS: 0.6 }), rotationDeg: 25, scale: 1.0, solid: true,
    info: { name: '室内绿植（客厅西南）', category: '家具 / 软装', room: 'living', func: '写实盆栽绿植，改善室内观感与微环境' },
    replaces: ['furniture-2'],
  },
  {
    id: 'blender-plant-living-se', asset: plant02Url, ...roomPose('living', { fromE: 0.45 }, { fromS: 0.55 }), rotationDeg: 110, scale: 1.05, solid: true,
    info: { name: '室内绿植（客厅南）', category: '家具 / 软装', room: 'living', func: '写实观叶盆栽' },
    replaces: ['furniture-3'],
  },
  {
    id: 'blender-plant-elder', asset: plant02Url, ...roomPose('elder', { fromE: 0.45 }, { fromS: 0.5 }), rotationDeg: 210, scale: 0.95, solid: true,
    info: { name: '室内绿植（老人房）', category: '家具 / 软装', room: 'elder', func: '写实观叶盆栽' },
    replaces: ['furniture-4'],
  },
  {
    id: 'blender-plant-guest1', asset: plant01Url, ...roomPose('guest1', { fromW: 0.55 }, { fromN: 0.55 }), rotationDeg: 150, scale: 0.85, solid: true,
    info: { name: '室内绿植（一层客房）', category: '家具 / 软装', room: 'guest1', func: '写实盆栽绿植' },
    replaces: ['furniture-5'],
  },
  {
    id: 'blender-plant-master', asset: plant02Url, ...roomPose('master', { fromW: 0.42 }, { fromN: 1.3 }), rotationDeg: 60, scale: 0.85, solid: true,
    info: { name: '室内绿植（主卧）', category: '家具 / 软装', room: 'master', func: '写实观叶盆栽' },
    replaces: ['furniture-9'],
  },
  {
    id: 'blender-plant-family-e', asset: plant01Url, ...roomPose('family', { fromE: 0.55 }, { fromS: 0.6 }), rotationDeg: 290, scale: 1.0, solid: true,
    info: { name: '室内绿植（起居室东）', category: '家具 / 软装', room: 'family', func: '写实盆栽绿植' },
    replaces: ['furniture-18'],
  },
  {
    id: 'blender-plant-family-w', asset: plant02Url, ...roomPose('family', { fromW: 0.46 }, { fromS: 0.6 }), rotationDeg: 35, scale: 0.8, solid: true,
    info: { name: '室内绿植（起居室西）', category: '家具 / 软装', room: 'family', func: '写实观叶盆栽' },
    replaces: ['furniture-19'],
  },
  {
    id: 'blender-plant-hall2', asset: plant01Url, ...roomPose('hall2', { fromW: 0.5 }, { fromCZ: 0 }), rotationDeg: 185, scale: 0.9, solid: true,
    info: { name: '室内绿植（二层走廊）', category: '家具 / 软装', room: 'hall2', func: '写实盆栽绿植' },
    replaces: ['furniture-21'],
  },
  // ===== 第三批：全屋 6 处立体装裱写实挂画（替换全部程序色块贴图画） =====
  {
    id: 'blender-art-living', asset: wallArt02Url, floor: 0, x: Math.round((LANDMARKS.tvLiving.x + 0.164) * 1e6) / 1e6, y: 1.15, z: LANDMARKS.tvLiving.z, rotationDeg: 90, scale: 1.05, solid: false,
    info: { name: '玄关现代木框风景画', category: '家具 / 软装', room: 'hall1', func: '实木装裱加白卡纸内衬水彩风景画，点缀入户门厅视线焦点' },
    replaces: ['装饰画-1'],
  },
  {
    id: 'blender-art-dining', asset: wallArt01Url, ...roomPose('dining', { fromE: 0.104 }, { fromN: 1.55 }), y: 1.28, rotationDeg: 270, scale: 1.05, solid: false,
    info: { name: '餐厅田园风景油画', category: '家具 / 软装', room: 'dining', func: '雕花木框古典田园油画，营造温馨就餐氛围' },
    replaces: ['装饰画-2'],
  },
  {
    id: 'blender-art-study', asset: wallArt03Url, ...roomPose('study', { fromW: 0.104 }, { fromN: 0.72 }), y: 1.32, rotationDeg: 90, scale: 0.95, solid: false,
    info: { name: '书房古典建筑油画', category: '家具 / 软装', room: 'study', func: '竖幅立体雕花画框油画，搭配阅读角皮质扶手椅' },
    replaces: ['装饰画-3'],
  },
  {
    id: 'blender-art-family', asset: wallArt02Url, ...roomPose('family', { fromW: 0.104 }, { fromCZ: 0 }), y: 1.22, rotationDeg: 90, scale: 1.22, solid: false,
    info: { name: '起居室沙发背景装饰画', category: '家具 / 软装', room: 'family', func: '大幅实木框装裱印象派建筑风景画，居中呼应三人沙发' },
    replaces: ['装饰画-4'],
  },
  {
    id: 'blender-art-guest2', asset: wallArt01Url, ...roomPose('guest', { fromW: 0.104 }, { fromN: 2.5 }), y: 1.22, rotationDeg: 90, scale: 1.05, solid: false,
    info: { name: '二层客房床头油画', category: '家具 / 软装', room: 'guest', func: '床头中轴对称布置的古典田园风景油画' },
    replaces: ['装饰画-5'],
  },
  {
    id: 'blender-art-hall2', asset: wallArt02Url, ...roomPose('hall2', { fromW: 1.85 }, { fromN: 0.104 }), y: 1.28, rotationDeg: 0, scale: 0.95, solid: false,
    info: { name: '二层走廊装饰画', category: '家具 / 软装', room: 'hall2', func: '走廊墙面实木装裱风景挂画，丰富过渡空间层次' },
    replaces: ['装饰画-6'],
  },
  // ===== 第四批：餐厅写实餐椅/餐边柜/茶具，以及厨房、卫浴、设备间核心写实资产（保留坐便器 OBJ） =====
  {
    id: 'blender-dining-chair-1', seats: [0], asset: diningChairUrl, floor: 0, x: LANDMARKS.diningChairs[0].x, z: LANDMARKS.diningChairs[0].z, rotationDeg: LANDMARKS.diningChairs[0].rotDeg, solid: false,
    info: { name: '实木餐椅（西北）', category: '家具', room: 'dining', func: '写实原木餐椅，搭配实木餐桌与餐边柜' },
    replaces: ['餐椅-obj-模型-1'],
  },
  {
    id: 'blender-dining-chair-2', seats: [0], asset: diningChairUrl, floor: 0, x: LANDMARKS.diningChairs[1].x, z: LANDMARKS.diningChairs[1].z, rotationDeg: LANDMARKS.diningChairs[1].rotDeg, solid: false,
    info: { name: '实木餐椅（东北）', category: '家具', room: 'dining', func: '写实原木餐椅，搭配实木餐桌与餐边柜' },
    replaces: ['餐椅-obj-模型-2'],
  },
  {
    id: 'blender-dining-chair-3', seats: [0], asset: diningChairUrl, floor: 0, x: LANDMARKS.diningChairs[2].x, z: LANDMARKS.diningChairs[2].z, rotationDeg: LANDMARKS.diningChairs[2].rotDeg, solid: false,
    info: { name: '实木餐椅（西南）', category: '家具', room: 'dining', func: '写实原木餐椅，搭配实木餐桌与餐边柜' },
    replaces: ['餐椅-obj-模型-3'],
  },
  {
    id: 'blender-dining-chair-4', seats: [0], asset: diningChairUrl, floor: 0, x: LANDMARKS.diningChairs[3].x, z: LANDMARKS.diningChairs[3].z, rotationDeg: LANDMARKS.diningChairs[3].rotDeg, solid: false,
    info: { name: '实木餐椅（东南）', category: '家具', room: 'dining', func: '写实原木餐椅，搭配实木餐桌与餐边柜' },
    replaces: ['餐椅-obj-模型-4'],
  },
  {
    id: 'blender-dining-sideboard', asset: sideboardUrl, ...roomPose('dining', { fromW: 0.35 }, { fromN: 2.4 }), rotationDeg: 90, solid: true,
    info: { name: '现代木质餐边柜', category: '家具', room: 'dining', func: '餐具收纳与备餐台，统一客餐厅实木质感' },
    replaces: ['餐边柜-1'],
  },
  {
    id: 'blender-dining-teaset', asset: teaSetUrl, floor: 0, x: LANDMARKS.diningTable.x, y: 0.75, z: LANDMARKS.diningTable.z, rotationDeg: 0, solid: false,
    info: { name: '陶瓷茶具', category: '家具 / 软装', room: 'dining', func: '餐桌生活陈设，提升就餐区真实居住氛围' },
  },
  {
    id: 'blender-kitchen-fridge', asset: fridgeModernUrl, ...roomPose('kitchen', { fromW: 0.52 }, { fromN: 0.48 }), rotationDeg: 0, solid: true,
    info: { name: '一级能效冰箱', category: '家电 / 节能', room: 'kitchen', func: '法式双开门变频冰箱，带温显面板，日耗电约 0.8 kWh' },
    replaces: ['一级能效冰箱-1'],
  },
  {
    id: 'blender-kitchen-pot', asset: kitchenPotUrl, ...roomPose('kitchen', { fromCX: 0.12 }, { fromN: 0.45 }), y: 0.86, rotationDeg: 25, solid: false,
    info: { name: '搪瓷汤锅', category: '厨房用品', room: 'kitchen', func: '厨房北侧备餐台炊具细节' },
  },
  {
    id: 'blender-bath1-vanity', asset: vanityModernUrl, ...roomPose('bath1', { fromW: 2.2 }, { fromN: 0.38 }), rotationDeg: 0, solid: true,
    info: { name: '适老悬空洗手台', category: '卫浴 / 适老', room: 'bath1', func: '半悬空容膝设计，轮椅可直接接近；暖木栅格柜配圆润陶瓷台上盆' },
    replaces: ['洗手台-1'],
  },
  {
    id: 'blender-bath2-vanity', asset: vanityModernUrl, ...roomPose('bath2', { fromW: 0.38 }, { fromS: 1.5 }), rotationDeg: 90, solid: true,
    info: { name: '现代浴室洗手台', category: '卫浴', room: 'bath2', func: '暖木栅格悬空柜配岩板台面、陶瓷台上盆与镀铬鹅颈龙头' },
    replaces: ['洗手台-2'],
  },
  {
    id: 'blender-bath2-bathtub', asset: bathtubModernUrl, ...roomPose('bath2', { fromCX: 0 }, { fromN: 0.52 }), rotationDeg: 0, solid: true,
    info: { name: '现代防滑浴缸', category: '卫浴', room: 'bath2', func: '圆润弧形独立式亚克力浴缸，配侧边防滑扶手与镀铬龙头' },
    replaces: ['浴缸-1'],
  },
  {
    id: 'blender-utility-washer', asset: washerModernUrl, ...roomPose('utility', { fromW: 0.85 }, { fromN: 0.43 }), rotationDeg: 0, solid: true,
    info: { name: '滚筒洗衣机', category: '家电', room: 'utility', func: '一级能效变频滚筒洗衣机，配深色透视门窗与旋钮控制条' },
    replaces: ['洗衣机-1'],
  },
  {
    id: 'blender-utility-dryer', asset: washerModernUrl, ...roomPose('utility', { fromW: 0.85 }, { fromN: 0.43 }), y: 0.85, rotationDeg: 0, solid: false,
    info: { name: '热泵干衣机', category: '家电 / 节能', room: 'utility', func: '洗烘叠放热泵式干衣机，低温护衣且能耗更低' },
    replaces: ['干衣机-热泵式-1'],
  },
  // ===== 第五批：全屋硬装柜体、厨房整套橱柜/灶具/油烟机、电视隔断、梳妆台、床头柜、玄关鞋柜与办公椅（彻底清零残余方块件） =====
  {
    id: 'blender-tv-partition-living', asset: tvPartitionLivingUrl, floor: 0, x: Math.round((LANDMARKS.tvLiving.x - 0.04) * 1e6) / 1e6, z: LANDMARKS.tvLiving.z, rotationDeg: 0, solid: true,
    info: { name: '电视背景墙隔断', category: '家具', room: 'living', func: '岩板主面配胡桃木立体竖格栅与悬浮地柜，分隔客厅会客区与门厅玄关' },
    replaces: ['电视背景墙隔断-1'],
  },
  {
    id: 'blender-kitchen-counter-east', asset: kitchenCounterEastUrl, ...roomPose('kitchen', { fromE: 0.42 }, { fromN: 2.15 }), rotationDeg: 270, solid: true,
    info: { name: '橱柜（东侧）', category: '家具', room: 'kitchen', func: '3.1m 无拉手哑光烤漆定制橱柜，配浅灰岩板台面与后挡水条，台面高 90cm' },
    replaces: ['橱柜-东侧-1'],
  },
  {
    id: 'blender-kitchen-counter-north', asset: kitchenCounterNorthUrl, ...roomPose('kitchen', { fromCX: 0.05 }, { fromN: 0.42 }), rotationDeg: 0, solid: true,
    info: { name: '橱柜（北侧）', category: '家具', room: 'kitchen', func: '洗菜备餐区定制柜，嵌不锈钢大单槽' },
    replaces: ['橱柜-北侧-1'],
  },
  {
    id: 'blender-kitchen-faucet', asset: kitchenFaucetUrl, ...roomPose('kitchen', { fromCX: -0.20 }, { fromN: 0.21 }), y: 0.86, rotationDeg: 0, solid: false,
    info: { name: '厨房高弯鹅颈龙头', category: '厨房设备', room: 'kitchen', func: '拉丝镀铬 360° 抽拉鹅颈水龙头' },
  },
  {
    id: 'blender-kitchen-cooktop', asset: cooktopModernUrl, floor: 0, x: STOVE.x, y: 0.9, z: STOVE.z, rotationDeg: 270, solid: false,
    info: { name: '燃气灶', category: '厨房设备 / 安全', room: 'kitchen', func: '黑晶钢化玻璃嵌入式双头燃气灶，带熄火保护装置，意外熄火自动断气', maintain: '熄火保护测试：2026-07 正常' },
    replaces: ['燃气灶-1'],
  },
  {
    id: 'blender-kitchen-range-hood', asset: rangeHoodModernUrl, floor: 0, x: Math.round((STOVE.x + 0.05) * 1e6) / 1e6, y: 1.7, z: STOVE.z, rotationDeg: 0, solid: false,
    info: { name: '油烟机', category: '厨房设备', room: 'kitchen', func: '现代 T 型拉丝不锈钢欧式吸油烟机，配黑晶玻璃触控面板与暖光照明' },
    replaces: ['油烟机-1'],
  },
  {
    id: 'blender-kitchen-upper-cabinet', asset: kitchenUpperCabinetUrl, ...roomPose('kitchen', { fromCX: 0 }, { fromS: 0.32 }), y: 1.6, rotationDeg: 180, solid: false,
    info: { name: '吊柜', category: '家具', room: 'kitchen', func: '2.6m 无拉手哑光吊柜，配两侧胡桃木开放格与底部暖白操作灯带' },
    replaces: ['吊柜-1'],
  },
  {
    id: 'blender-wardrobe-master', asset: wardrobeMasterUrl, ...roomPose('master', { fromE: 0.45 }, { fromN: 1.6 }), rotationDeg: 270, solid: true,
    info: { name: '主卧三门定制衣柜', category: '家具', room: 'master', func: '1.8m 现代定制整体衣柜，含茶色玻璃展示格、内嵌层板灯带与通高香槟金拉手' },
    replaces: ['衣柜-3'],
  },
  {
    id: 'blender-wardrobe-elder', asset: wardrobeDoubleUrl, ...roomPose('elder', { fromE: 1.5 }, { fromN: 0.42 }), rotationDeg: 0, solid: true,
    info: { name: '老人房定制衣柜', category: '家具', room: 'elder', func: '1.6m 现代暖橡木框双门定制衣柜，配哑光奶油白门板与通高细金属拉手' },
    replaces: ['衣柜-1'],
  },
  {
    id: 'blender-wardrobe-guest1', asset: wardrobeDoubleUrl, ...roomPose('guest1', { fromE: 0.38 }, { fromN: 1.85 }), rotationDeg: 270, solid: true,
    info: { name: '一层客房定制衣柜', category: '家具', room: 'guest1', func: '1.6m 现代暖橡木框双门定制衣柜' },
    replaces: ['衣柜-2'],
  },
  {
    id: 'blender-wardrobe-guest2', asset: wardrobeDoubleUrl, ...roomPose('guest', { fromE: 1.1 }, { fromN: 0.45 }), rotationDeg: 0, solid: true,
    info: { name: '二层客房定制衣柜', category: '家具', room: 'guest', func: '1.6m 现代暖橡木框双门定制衣柜' },
    replaces: ['衣柜-4'],
  },
  {
    id: 'blender-nightstand-master-w', asset: nightstandModernUrl, ...roomPose('master', { fromW: 0.95 }, { fromN: 0.4 }), rotationDeg: 0, solid: true,
    info: { name: '主卧床头柜（西）', category: '家具', room: 'master', func: '圆角橡木双抽床头柜，配浅灰岩板台面与香槟金拉手' },
    replaces: ['床头柜-3'],
  },
  {
    id: 'blender-nightstand-master-e', asset: nightstandModernUrl, ...roomPose('master', { fromW: 3.45 }, { fromN: 0.4 }), rotationDeg: 0, solid: true,
    info: { name: '主卧床头柜（东）', category: '家具', room: 'master', func: '圆角橡木双抽床头柜，配浅灰岩板台面与香槟金拉手' },
    replaces: ['床头柜-4'],
  },
  {
    id: 'blender-nightstand-elder', asset: nightstandModernUrl, ...roomPose('elder', { fromE: 0.38 }, { fromN: 1.05 }), rotationDeg: 270, solid: true,
    info: { name: '老人房床头柜', category: '家具', room: 'elder', func: '圆角橡木双抽床头柜，方便夜间随手取物' },
    replaces: ['床头柜-1'],
  },
  {
    id: 'blender-nightstand-guest1', asset: nightstandModernUrl, ...roomPose('guest1', { fromW: 0.42 }, { fromS: 1.0 }), rotationDeg: 90, solid: true,
    info: { name: '一层客房床头柜', category: '家具', room: 'guest1', func: '圆角橡木双抽床头柜' },
    replaces: ['床头柜-2'],
  },
  {
    id: 'blender-nightstand-guest2', asset: nightstandModernUrl, ...roomPose('guest', { fromW: 0.55 }, { fromS: 0.8 }), rotationDeg: 90, solid: true,
    info: { name: '二层客房床头柜', category: '家具', room: 'guest', func: '圆角橡木双抽床头柜' },
    replaces: ['furniture-20'],
  },
  {
    id: 'blender-vanity-master', asset: vanityDresserUrl, ...roomPose('master', { fromW: 0.4 }, { fromS: 1.0 }), rotationDeg: 90, solid: true,
    info: { name: '主卧梳妆台', category: '家具', room: 'master', func: '岩板台面实木双抽梳妆台，配一体落地香槟金框背光梳妆镜' },
    replaces: ['梳妆台-1'],
  },
  {
    id: 'blender-shoe-cabinet-hall1', asset: shoeCabinetBenchUrl, ...roomPose('hall1', { fromE: 0.32 }, { fromS: 1.4 }), rotationDeg: 270, solid: true,
    info: { name: '鞋柜 + 换鞋凳', category: '家具 / 适老', room: 'hall1', func: '底部悬空常换鞋区配 45cm 高皮质软包换鞋凳，方便老人坐下换鞋' },
    replaces: ['鞋柜-换鞋凳-1'],
  },
  {
    id: 'blender-laundry-sink', asset: laundrySinkModernUrl, ...roomPose('utility', { fromW: 1.82 }, { fromN: 0.4 }), rotationDeg: 0, solid: true,
    info: { name: '陶瓷洗衣池柜', category: '家具', room: 'utility', func: '一体带搓衣板陶瓷洗衣池配悬空防水柜体与高弯龙头' },
    replaces: ['洗衣池-1'],
  },
  {
    id: 'blender-chair-study', asset: officeChairModernUrl, ...roomPose('study', { fromW: 1.9 }, { fromS: 1.2 }), rotationDeg: 0, solid: false,
    info: { name: '书房人体工学椅', category: '家具', room: 'study', func: '弧面透气网布靠背配独立腰托与金属五星脚' },
    replaces: ['furniture-15'],
  },
  {
    id: 'blender-chair-kid', asset: officeChairModernUrl, ...roomPose('kid', { fromW: 2.5 }, { fromN: 1.1 }), rotationDeg: 180, solid: false,
    info: { name: '儿童学习椅', category: '家具', room: 'kid', func: '弧面人体工学学习椅，护脊坐姿支撑' },
    replaces: ['furniture-12'],
  },
  {
    id: 'blender-lamp-master-w', asset: deskLampModernUrl, ...roomPose('master', { fromW: 0.95 }, { fromN: 0.4 }), y: 0.5, rotationDeg: 0, solid: false,
    info: { name: '主卧床头台灯（西）', category: '家具 / 软装', room: 'master', func: '陶瓷底座拉丝黄铜杆亚麻罩床头阅读台灯' },
    replaces: ['furniture-7'],
  },
  {
    id: 'blender-lamp-master-e', asset: deskLampModernUrl, ...roomPose('master', { fromW: 3.45 }, { fromN: 0.4 }), y: 0.5, rotationDeg: 0, solid: false,
    info: { name: '主卧床头台灯（东）', category: '家具 / 软装', room: 'master', func: '陶瓷底座拉丝黄铜杆亚麻罩床头阅读台灯' },
    replaces: ['furniture-8'],
  },
  {
    id: 'blender-lamp-kid', asset: deskLampModernUrl, ...roomPose('kid', { fromW: 2.9 }, { fromN: 0.45 }), y: 0.72, rotationDeg: 0, solid: false,
    info: { name: '儿童房护眼台灯', category: '家具 / 软装', room: 'kid', func: '柔和亚麻漫射罩学习台灯' },
    replaces: ['furniture-11'],
  },
  {
    id: 'blender-lamp-study', asset: deskLampModernUrl, ...roomPose('study', { fromW: 2.4 }, { fromS: 0.5 }), y: 0.75, rotationDeg: 0, solid: false,
    info: { name: '书房阅读台灯', category: '家具 / 软装', room: 'study', func: '陶瓷底座拉丝黄铜阅读台灯' },
    replaces: ['furniture-14'],
  },
  {
    id: 'blender-kid-toy-chest', asset: toyChestModernUrl, ...roomPose('kid', { fromCX: 0.2 }, { fromS: 0.7 }), rotationDeg: 180, solid: true,
    info: { name: '儿童软包玩具收纳箱', category: '家具 / 安全', room: 'kid', func: '暖橡木圆角收纳箱配防磕碰软包坐垫盖与防夹手凹槽，兼顾玩具收纳与儿童坐凳' },
    replaces: ['软包玩具箱-1'],
  },
];

/** 把一件导入模型装进整屋；parent 必须是可点选的图层（家具层） */
export async function placeImportedAsset(
  placement: ImportedAssetPlacement,
  host: SceneModuleHost,
  parent: THREE.Object3D,
  signal?: AbortSignal,
  cache?: ExternalModelCache,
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
    cache,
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
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      if (!m.clippingPlanes) m.clippingPlanes = [sectionPlane];
      // 修正部分 V-Ray 导入软包床模型过低的粗糙度与误标金属度，消除布艺表面塑料反光
      if (m instanceof THREE.MeshStandardMaterial && !m.roughnessMap) {
        if (placement.id === 'blender-master-bed') {
          if (m.name === '12_-_Defaultsff') {
            m.metalness = 0.14;
            m.roughness = 0.56;
          } else if (m.name === '14_-_Defaultdfgg') {
            m.metalness = 0;
            m.roughness = 0.88;
          } else if (m.roughness < 0.82) {
            m.metalness = 0;
            m.roughness = 0.86;
          }
        } else if (placement.id.startsWith('blender-guest-bed') && m.name === 'Chelsea_C_190_006') {
          m.roughness = 0.78;
        }
      }
    }
  });
  for (const id of placement.replaces ?? []) host.remove(id, { dispose: true });
  module.mount(parent);
  host.add(module, { mount: false, floor: placement.floor, footprint: placement.solid });
  return module;
}

/** 启动时装入清单里的全部模型；同款模型共享几何体与贴图模板，某一件失败只记录错误不影响整屋运行 */
export async function placeImportedAssets(
  host: SceneModuleHost,
  parent: THREE.Object3D,
  placements: readonly ImportedAssetPlacement[] = IMPORTED_ASSETS,
): Promise<{ placed: SceneModuleContract[]; failed: { id: string; error: string }[] }> {
  const placed: SceneModuleContract[] = [];
  const failed: { id: string; error: string }[] = [];
  const cache: ExternalModelCache = new Map();
  for (const placement of placements) {
    try {
      placed.push(await placeImportedAsset(placement, host, parent, undefined, cache));
    } catch (error) {
      console.error('导入模型加载失败：' + placement.id, error);
      failed.push({ id: placement.id, error: String((error as Error)?.message ?? error) });
    }
  }
  return { placed, failed };
}
