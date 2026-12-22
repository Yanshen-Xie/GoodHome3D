// 户型数据（两层住宅，参考图纸之家 24890 并做一层适老改造）：
// 楼层、房间、墙体和门窗洞口、楼梯、电梯、安全出口。
// 所有几何体都由这些数据生成，改户型只需改这里。
// 坐标系：单位米，y 向上；x 向东，z 向南（-z 为北）。外墙中心线范围 x∈[-7.5,7.5]，z∈[-5.5,5.5]（15.0m × 11.0m）。
//
// 一层（y = 0，总面积 165㎡）                       二层（y = 3.2，与新外框与楼梯井对齐）
// ┌────────┬─────────┬───────┬──────┐            ┌────────┬─────────┬─────┬────────┐
// │ 客房   │ 楼梯+电 │ 餐厅  │ 厨房 │  z=-5.5    │  主卧  │ 楼梯厅  │卫浴2│ 儿童房 │
// │ 20.3㎡ │ 梯18.0㎡│(北门) │(防火)│  z=-1.0    ├──门────┴─(敞开)──┴─门──┴──门────┤
// ├──门────┴─(敞开)──┴─(敞开)┼──────┤            │            二层走廊            │
// │设备间8.1│中厅过道 │门厅   │无障碍│  z=+0.8    ├──门────┬─────────────┬───门────┤
// ├────────┴─(敞开)──┤玄关   │卫浴  │  z=+1.4    │  书房  │  家庭起居室  │  客房  │
// │                  │      ├──门──┤            └────────┴──(推拉门)────┴────────┘
// │    客厅 35.3㎡   │      │老人房│                         └─ 南阳台 ─┘
// └──(落地门)────────┴─(主门)┴──────┘  z=+5.5

export const FLOOR_H = 3.2;     // 层高
export const SLAB_T = 0.2;      // 楼板厚度（一层天花板在 3.0，二层地面在 3.2）
export const WALL_T = 0.2;      // 墙厚
export const EAVE_Y = 6.4;      // 屋檐高度（二层墙顶）
export const ROOF_PITCH = 25;   // 屋面坡度（度）
export const EXT = { x0: -7.5, x1: 7.5, z0: -5.5, z1: 5.5 };
export const FLOORS = [{ id: 0, name: '一层', y: 0 }, { id: 1, name: '二层', y: FLOOR_H }];

// 房间：id、名称、楼层、范围、地面材质。outdoor 表示阳台等室外空间（不参与室内环境模拟）
export interface Room {
  readonly id: string;
  readonly name: string;
  readonly floor: number;
  readonly x0: number;
  readonly x1: number;
  readonly z0: number;
  readonly z1: number;
  readonly fl: string;
  readonly outdoor?: boolean;
}

export const ROOMS: readonly Room[] = [
  // 一层（严格对应 docs/floor1-plan.png：15.0m × 11.0m = 165.0㎡）
  { id: 'guest1', name: '一层客房', floor: 0, x0: -7.5, x1: -3.0, z0: -5.5, z1: -1.0, fl: 'woodFloor' },
  { id: 'stair1', name: '楼梯间', floor: 0, x0: -3.0, x1: 1.0, z0: -5.5, z1: -1.0, fl: 'tileFloor' },
  { id: 'dining', name: '餐厅', floor: 0, x0: 1.0, x1: 4.5, z0: -5.5, z1: -1.0, fl: 'tileFloor' },
  { id: 'kitchen', name: '厨房', floor: 0, x0: 4.5, x1: 7.5, z0: -5.5, z1: -1.0, fl: 'bathTile' },
  { id: 'utility', name: '设备间', floor: 0, x0: -7.5, x1: -3.0, z0: -1.0, z1: 0.8, fl: 'bathTile' },
  { id: 'hall1w', name: '中厅过道', floor: 0, x0: -3.0, x1: 0.0, z0: -1.0, z1: 0.8, fl: 'tileFloor' },
  { id: 'hall1', name: '门厅玄关', floor: 0, x0: 0.0, x1: 3.0, z0: -1.0, z1: 5.5, fl: 'tileFloor' },
  { id: 'living', name: '客厅', floor: 0, x0: -7.5, x1: 0.0, z0: 0.8, z1: 5.5, fl: 'tileFloor' },
  { id: 'bath1', name: '无障碍卫生间', floor: 0, x0: 3.0, x1: 7.5, z0: -1.0, z1: 1.4, fl: 'bathTile' },
  { id: 'elder', name: '老人房', floor: 0, x0: 3.0, x1: 7.5, z0: 1.4, z1: 5.5, fl: 'woodFloor' },
  // 二层（外轮廓与楼梯/电梯井同步对齐 15.0m × 11.0m）
  { id: 'master', name: '主卧', floor: 1, x0: -7.5, x1: -3.0, z0: -5.5, z1: -1.0, fl: 'woodFloor' },
  { id: 'stair2', name: '楼梯厅', floor: 1, x0: -3.0, x1: 1.0, z0: -5.5, z1: -1.0, fl: 'woodFloor' },
  { id: 'bath2', name: '二层卫生间', floor: 1, x0: 1.0, x1: 3.3, z0: -5.5, z1: -1.0, fl: 'bathTile' },
  { id: 'kid', name: '儿童房', floor: 1, x0: 3.3, x1: 7.5, z0: -5.5, z1: -1.0, fl: 'woodFloor' },
  { id: 'hall2', name: '二层走廊', floor: 1, x0: -7.5, x1: 7.5, z0: -1.0, z1: 0.8, fl: 'woodFloor' },
  { id: 'study', name: '书房', floor: 1, x0: -7.5, x1: -3.0, z0: 0.8, z1: 5.5, fl: 'woodFloor' },
  { id: 'family', name: '家庭起居室', floor: 1, x0: -3.0, x1: 3.0, z0: 0.8, z1: 5.5, fl: 'woodFloor' },
  { id: 'guest', name: '客房', floor: 1, x0: 3.0, x1: 7.5, z0: 0.8, z1: 5.5, fl: 'woodFloor' },
  { id: 'balcony', name: '南阳台', floor: 1, x0: -3.0, x1: 3.0, z0: 5.5, z1: 7.1, fl: 'deck', outdoor: true },
];
export const INDOOR_ROOMS = ROOMS.filter((r) => !r.outdoor);

export function roomById(id: string | null | undefined): Room | undefined {
  return ROOMS.find((r) => r.id === id);
}

/** 必查房间：找不到时立刻抛错，供家具、设备和功能页按房间相对定位 */
export function requireRoom(id: string): Room {
  const room = ROOMS.find((r) => r.id === id);
  if (!room) throw new Error('未知房间 ID：' + id);
  return room;
}

/** 房间内平面锚点：按距西/东墙（fromW / fromE）或中心偏移（fromCX），及距北/南墙（fromN / fromS）或中心偏移（fromCZ）定位 */
export type RoomAnchorX = { readonly fromW: number } | { readonly fromE: number } | { readonly fromCX: number };
export type RoomAnchorZ = { readonly fromN: number } | { readonly fromS: number } | { readonly fromCZ: number };

export interface RoomSpot {
  readonly room: string;
  readonly floor: number;
  readonly x: number;
  readonly z: number;
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/** 在指定房间内按相对四面墙或中心计算平面世界坐标 (x, z) 与所在楼层 */
export function inRoom(id: string, ax: RoomAnchorX, az: RoomAnchorZ): RoomSpot {
  const r = requireRoom(id);
  const rawX = 'fromW' in ax ? r.x0 + ax.fromW : 'fromE' in ax ? r.x1 - ax.fromE : (r.x0 + r.x1) / 2 + ax.fromCX;
  const rawZ = 'fromN' in az ? r.z0 + az.fromN : 'fromS' in az ? r.z1 - az.fromS : (r.z0 + r.z1) / 2 + az.fromCZ;
  return { room: r.id, floor: r.floor, x: round6(rawX), z: round6(rawZ) };
}

/** 点 (x,z) 在第 floor 层所在的房间；不在室内返回 null */
export function roomAt(x: number, z: number, floor = 0): Room | null {
  return ROOMS.find((r) => r.floor === floor && x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1) ?? null;
}

export function roomCenter(r: Room) {
  return { x: (r.x0 + r.x1) / 2, z: (r.z0 + r.z1) / 2, y: FLOORS[r.floor].y };
}

/** 由高度判断楼层 */
export function floorOfY(y: number): number {
  return y > FLOOR_H - 0.8 ? 1 : 0;
}

// 墙：第 floor 层从 (x1,z1) 到 (x2,z2) 的轴对齐线段（中心线）。
// openings: 洞口，a/b 为沿墙方向的起止坐标，bottom/top 为洞口底部 / 顶部相对本层地面的高度，
//   kind: 'window' | 'door' | 'slide'（推拉门）| 'opening'（敞开的门洞）
// exterior: 外墙朝外的一侧
export type OpeningKind = 'window' | 'door' | 'slide' | 'opening';

export interface WallOpening {
  readonly a: number;
  readonly b: number;
  readonly bottom: number;
  readonly top: number;
  readonly kind: OpeningKind;
  readonly id: string;
  readonly room: string;
  readonly hinge?: 'a' | 'b';
  readonly swing?: 1 | -1;
  readonly exit?: boolean;
  readonly fireDoor?: boolean;
}

export interface WallDef {
  readonly id: string;
  readonly floor: number;
  readonly x1: number;
  readonly z1: number;
  readonly x2: number;
  readonly z2: number;
  readonly exterior?: WallSide;
  readonly extendStart?: boolean;
  readonly openings: readonly WallOpening[];
}

const win = (a: number, b: number, id: string, room: string, bottom = 0.9, top = 2.3): WallOpening => ({ a, b, bottom, top, kind: 'window', id, room });
const door = (
  a: number,
  b: number,
  id: string,
  room: string,
  hinge: 'a' | 'b',
  swing: 1 | -1,
  extra: Partial<WallOpening> = {},
): WallOpening => ({ a, b, bottom: 0, top: 2.2, kind: 'door', id, room, hinge, swing, ...extra });

export const WALLS: readonly WallDef[] = [
  // ===== 一层外墙（x∈[-7.5,7.5], z∈[-5.5,5.5]） =====
  { id: 'n1', floor: 0, x1: -7.5, z1: -5.5, x2: 7.5, z2: -5.5, exterior: '-z', openings: [
    win(-6.1, -4.3, 'w-guest1-n', 'guest1'),
    win(-2.0, -0.6, 'w-stair1', 'stair1', 1.85, 2.8),
    door(2.2, 3.2, 'door-back', 'dining', 'a', 1, { top: 2.3, exit: true }),
    win(5.5, 6.8, 'w-kitchen-n', 'kitchen', 1.0),
  ] },
  { id: 's1', floor: 0, x1: -7.5, z1: 5.5, x2: 7.5, z2: 5.5, exterior: '+z', openings: [
    { a: -6.5, b: -3.3, bottom: 0, top: 2.5, kind: 'slide', id: 'door-living', room: 'living', exit: true },
    win(-2.5, -0.9, 'w-living-s', 'living'),
    door(0.9, 1.9, 'door-entry', 'hall1', 'a', -1, { top: 2.3, exit: true }),
    win(4.2, 6.3, 'w-elder-s', 'elder'),
  ] },
  { id: 'w1', floor: 0, x1: -7.5, z1: -5.5, x2: -7.5, z2: 5.5, exterior: '-x', openings: [
    win(-4.1, -2.5, 'w-guest1-w', 'guest1'),
    win(-0.5, 0.3, 'w-utility-w', 'utility', 1.5),
    win(2.0, 4.0, 'w-living-w', 'living'),
  ] },
  { id: 'e1', floor: 0, x1: 7.5, z1: -5.5, x2: 7.5, z2: 5.5, exterior: '+x', openings: [
    win(-3.3, -1.8, 'w-kitchen-e', 'kitchen', 1.0),
    win(-0.3, 0.7, 'w-bath1-e', 'bath1', 1.5),
    win(2.4, 4.3, 'w-elder-e', 'elder'),
  ] },

  // ===== 一层内墙 =====
  // 北排南墙（z=-1.0）：客房段、餐厅/厨房隔断（楼梯间与餐厅南向敞开）
  { id: 'f1-n-west', floor: 0, x1: -7.5, z1: -1.0, x2: -3.0, z2: -1.0, openings: [] },
  { id: 'f1-n-east', floor: 0, x1: 3.0, z1: -1.0, x2: 7.5, z2: -1.0, openings: [] },
  // 客房东墙（x=-3.0，z∈[-5.5,-1.0]），南端开 0.94m 内开门通楼梯前厅
  { id: 'f1-guest1-e', floor: 0, x1: -3.0, z1: -5.5, x2: -3.0, z2: -1.0, openings: [
    door(-2.02, -1.08, 'door-guest1', 'guest1', 'b', -1),
  ] },
  // 楼梯间东墙（x=1.0，z∈[-5.5,-1.0]），分隔楼梯/电梯与餐厅
  { id: 'f1-stair-e', floor: 0, x1: 1.0, z1: -5.5, x2: 1.0, z2: -1.0, openings: [] },
  // 餐厅与厨房隔墙（x=4.5，z∈[-5.5,-1.0]），设 1.0m 常开乙级防火门
  { id: 'f1-kitchen-w', floor: 0, x1: 4.5, z1: -5.5, x2: 4.5, z2: -1.0, openings: [
    door(-2.7, -1.7, 'door-kitchen', 'kitchen', 'a', 1, { fireDoor: true }),
  ] },
  // 设备间东墙与南墙（x=-3.0, z∈[-1.0,0.8]；z=0.8, x∈[-7.5,-3.0]）
  { id: 'f1-utility-e', floor: 0, x1: -3.0, z1: -1.0, x2: -3.0, z2: 0.8, openings: [
    door(-0.2, 0.75, 'door-utility', 'utility', 'b', -1),
  ] },
  { id: 'f1-utility-s', floor: 0, x1: -7.5, z1: 0.8, x2: -3.0, z2: 0.8, extendStart: false, openings: [] },
  // 东南套房西墙（x=3.0，z∈[-1.0,5.5]）：北段开 1.0m 门进无障碍卫生间，南段开 1.0m 门进老人房
  { id: 'f1-suite-w', floor: 0, x1: 3.0, z1: -1.0, x2: 3.0, z2: 5.5, extendStart: true, openings: [
    door(0.05, 1.05, 'door-bath1', 'bath1', 'a', 1),
    door(1.65, 2.65, 'door-elder', 'elder', 'a', 1),
  ] },
  // 无障碍卫生间与老人房隔墙（z=1.4，x∈[3.0,7.5]），开 1.0m 套内无障碍直通门
  { id: 'f1-bath1-s', floor: 0, x1: 3.0, z1: 1.4, x2: 7.5, z2: 1.4, openings: [
    door(3.75, 4.75, 'door-elder-bath', 'bath1', 'a', 1),
  ] },

  // ===== 二层外墙（x∈[-7.5,7.5], z∈[-5.5,5.5]） =====
  { id: 'n2', floor: 1, x1: -7.5, z1: -5.5, x2: 7.5, z2: -5.5, exterior: '-z', openings: [
    win(-6.1, -4.3, 'w-master-n', 'master'),
    win(-2.0, -0.6, 'w-stair2', 'stair2', 1.2, 2.4),
    win(1.6, 2.6, 'w-bath2', 'bath2', 1.5),
    win(4.6, 6.4, 'w-kid-n', 'kid'),
  ] },
  { id: 's2', floor: 1, x1: -7.5, z1: 5.5, x2: 7.5, z2: 5.5, exterior: '+z', openings: [
    win(-6.3, -4.3, 'w-study-s', 'study'),
    { a: -2.2, b: 1.8, bottom: 0, top: 2.4, kind: 'slide', id: 'door-balcony', room: 'family' },
    win(4.3, 6.3, 'w-guest-s', 'guest'),
  ] },
  { id: 'w2', floor: 1, x1: -7.5, z1: -5.5, x2: -7.5, z2: 5.5, exterior: '-x', openings: [
    win(-4.1, -2.5, 'w-master-w', 'master'),
    win(-0.5, 0.3, 'w-hall2-w', 'hall2', 1.0),
    win(2.2, 4.0, 'w-study-w', 'study'),
  ] },
  { id: 'e2', floor: 1, x1: 7.5, z1: -5.5, x2: 7.5, z2: 5.5, exterior: '+x', openings: [
    win(-4.1, -2.5, 'w-kid-e', 'kid'),
    win(-0.5, 0.3, 'w-hall2-e', 'hall2', 1.0),
    win(2.2, 4.0, 'w-guest-e', 'guest'),
  ] },

  // ===== 二层内墙 =====
  { id: 'h2', floor: 1, x1: -7.5, z1: -1.0, x2: 7.5, z2: -1.0, openings: [
    door(-4.2, -3.2, 'door-master', 'master', 'b', 1),
    { a: -2.85, b: 0.9, bottom: 0, top: 2.4, kind: 'opening', id: 'op-stair2', room: 'stair2' },
    door(1.6, 2.55, 'door-bath2', 'bath2', 'a', 1),
    door(4.0, 4.95, 'door-kid', 'kid', 'a', 1),
  ] },
  { id: 'i2a', floor: 1, x1: -3.0, z1: -5.5, x2: -3.0, z2: -1.0, openings: [] },
  { id: 'i2b', floor: 1, x1: 1.0, z1: -5.5, x2: 1.0, z2: -1.0, openings: [] },
  { id: 'i2c', floor: 1, x1: 3.3, z1: -5.5, x2: 3.3, z2: -1.0, openings: [] },
  { id: 'st', floor: 1, x1: -7.5, z1: 0.8, x2: -3.0, z2: 0.8, openings: [door(-4.8, -3.85, 'door-study', 'study', 'b', -1)] },
  { id: 'st2', floor: 1, x1: -3.0, z1: 0.8, x2: -3.0, z2: 5.5, extendStart: true, openings: [] },
  { id: 'gu', floor: 1, x1: 3.0, z1: 0.8, x2: 7.5, z2: 0.8, openings: [door(3.7, 4.65, 'door-guest', 'guest', 'a', -1)] },
  { id: 'gu2', floor: 1, x1: 3.0, z1: 0.8, x2: 3.0, z2: 5.5, extendStart: true, openings: [] },
];

// U 形楼梯：位于中北楼梯间（x∈[-3.0,1.0], z∈[-5.5,-1.0]）西侧
// 第一跑从 (x=-2.30, z=-2.06) 向北上到休息平台（高 1.6），第二跑从平台向南上到二层（z=-2.06）
export const STAIR = {
  flight1: { x0: -2.85, x1: -1.75 },
  flight2: { x0: -1.65, x1: -0.55 },
  zLow: -2.06, zHigh: -4.4,          // 梯段两端（踏步深 0.26m × 9 级 = 2.34m，南端留出客房门口平地）
  landing: { z0: -5.4, z1: -4.4 },   // 休息平台（净深 1.0m）
  steps: 9,                          // 每跑 9 级台阶
  hole: { x0: -2.9, x1: -0.5, z0: -5.4, z1: -2.06 }, // 二层楼板开洞
  // 人物上楼时依次经过的三维路点（下楼反过来）
  path: [
    { x: -2.3, y: 0, z: -1.55 }, { x: -2.3, y: 0, z: -2.06 }, { x: -2.3, y: 1.6, z: -4.4 }, { x: -2.3, y: 1.6, z: -4.9 },
    { x: -1.1, y: 1.6, z: -4.9 }, { x: -1.1, y: 1.6, z: -4.4 }, { x: -1.1, y: 3.2, z: -2.06 }, { x: -1.1, y: 3.2, z: -1.55 },
  ],
};

/**
 * 楼梯表面高度：(x,z) 在梯段或休息平台上时返回该处台阶面的高度，否则返回 null。
 * 用于漫游时上下楼和人物沿楼梯行走。
 */
export function stairHeight(x: number, z: number): number | null {
  const { flight1: f1, flight2: f2, zLow, zHigh, landing } = STAIR;
  // 梯段南端向外多留 0.25m（与导航网格的格子边界衔接，避免出现走不上去的缝）
  if (z < landing.z0 || z > zLow + 0.25 || x < f1.x0 || x > f2.x1) return null;
  if (z <= landing.z1) return 1.6;
  const t = Math.max(0, (zLow - z) / (zLow - zHigh)); // 0 = 梯段南端，1 = 北端
  if (x <= f1.x1) return 1.6 * t;
  if (x >= f2.x0) return 1.6 + 1.6 * (1 - t);
  return null; // 两跑之间的栏杆
}

// 家用电梯（适老）：井道位于楼梯间东侧，门朝南
export const ELEVATOR = { x0: -0.2, x1: 0.9, z0: -5.4, z1: -3.9, doorX: 0.35 };

// ---------------- 设备安装位置 ----------------
export type WallSide = '+x' | '-x' | '+z' | '-z';

/** 墙面安装点：设备中心离墙中心线 inset 米，facing 为设备朝向（指向房间内） */
export interface WallSpot { x: number; z: number; facing: WallSide }

const INWARD: Record<WallSide, WallSide> = { '+x': '-x', '-x': '+x', '+z': '-z', '-z': '+z' };

/**
 * 在房间某一侧的墙上找一处实墙安装点：该处有墙体，且高度 height 不落在任何门窗洞口内（洞口两侧各留 margin）。
 * 按 sides 的顺序逐面尝试；每面墙从 start（距该面墙起点的距离）开始，向墙的另一端每 0.1 m 试一次。
 */
export function wallMountSpot(room: Room, height: number, sides: readonly WallSide[] = ['+x', '-x', '-z', '+z'],
  { start = 0.5, margin = 0.2, inset = 0.12 } = {}): WallSpot | null {
  for (const side of sides) {
    const alongZ = side === '+x' || side === '-x';
    const line = side === '+x' ? room.x1 : side === '-x' ? room.x0 : side === '+z' ? room.z1 : room.z0;
    const [lo, hi] = alongZ ? [room.z0, room.z1] : [room.x0, room.x1];
    const walls = WALLS.filter((w) => w.floor === room.floor && (alongZ
      ? w.x1 === w.x2 && Math.abs(w.x1 - line) < 0.01
      : w.z1 === w.z2 && Math.abs(w.z1 - line) < 0.01));
    for (let t = lo + start; t <= hi - start + 1e-6; t += 0.1) {
      const solid = walls.some((w) => {
        const [a0, a1] = alongZ ? [Math.min(w.z1, w.z2), Math.max(w.z1, w.z2)] : [Math.min(w.x1, w.x2), Math.max(w.x1, w.x2)];
        if (t < a0 + margin || t > a1 - margin) return false;
        return !w.openings.some((op) => t > op.a - margin && t < op.b + margin && height > op.bottom - margin && height < op.top + margin);
      });
      if (!solid) continue;
      const offset = side === '+x' || side === '+z' ? -inset : inset;
      return alongZ ? { x: line + offset, z: t, facing: INWARD[side] } : { x: t, z: line + offset, facing: INWARD[side] };
    }
  }
  return null;
}

/** 第 floor 层天花板上的楼板开洞（一层天花板有楼梯洞和电梯井，二层只有电梯井） */
function ceilingHoles(floor: number) {
  return floor === 0 ? [STAIR.hole, ELEVATOR] : [ELEVATOR];
}

/** 房间天花板上不落在楼板开洞里的安装点：依次尝试四个角（离两侧墙 inset 米） */
export function ceilingMountSpot(room: Room, { inset = 0.4, margin = 0.15 } = {}): { x: number; z: number } | null {
  const corners = [[room.x0 + inset, room.z0 + inset], [room.x1 - inset, room.z0 + inset], [room.x0 + inset, room.z1 - inset], [room.x1 - inset, room.z1 - inset]];
  for (const [x, z] of corners) {
    const inHole = ceilingHoles(room.floor).some((h) => x > h.x0 - margin && x < h.x1 + margin && z > h.z0 - margin && z < h.z1 + margin);
    if (!inHole) return { x, z };
  }
  return null;
}

export interface WallOpeningPlacement {
  readonly wall: WallDef;
  readonly opening: WallOpening;
  readonly alongX: boolean;
  readonly line: number;
  readonly mid: number;
  readonly x: number;
  readonly z: number;
  readonly floor: number;
}

/** 按洞口 ID 查墙体与中心坐标，供窗帘、遮阳板、出口标志、门洞边界等直接对齐墙洞 */
export function openingById(id: string): WallOpeningPlacement {
  for (const wall of WALLS) {
    const opening = wall.openings.find((o) => o.id === id);
    if (!opening) continue;
    const alongX = wall.z1 === wall.z2;
    const line = alongX ? wall.z1 : wall.x1;
    const mid = (opening.a + opening.b) / 2;
    return {
      wall,
      opening,
      alongX,
      line,
      mid,
      x: alongX ? mid : line,
      z: alongX ? line : mid,
      floor: wall.floor,
    };
  }
  throw new Error('未知门窗洞口 ID：' + id);
}

// 安全出口（室外一侧的集合点），由对应门洞中点与外墙线推导（都在一层）
const entryDoor = openingById('door-entry');
const livingDoor = openingById('door-living');
const backDoor = openingById('door-back');

export const EXITS = [
  { id: 'door-entry', name: '南主入户门', x: entryDoor.mid, z: EXT.z1 + 1.9 },
  { id: 'door-living', name: '客厅落地门', x: livingDoor.mid, z: EXT.z1 + 1.9 },
  { id: 'door-back', name: '北餐厅后门', x: backDoor.mid, z: EXT.z0 - 1.7 },
];

// 室外与导航范围：导航网格、庭院围栏、车道、露台、通道、雨水蓄水池、电网电杆
export const NAV_BOUNDS = { x0: -13, x1: 13, z0: -10, z1: 10, cell: 0.2 } as const;
export const YARD_FENCE = { x0: -13, x1: 13, z0: -9.5, z1: 11 } as const;
export const DRIVEWAY = { x0: -14.4, x1: -8.3, z0: 2.2, z1: 4.8 } as const;
export const RAIN_TANK = { x: 10.5, z: 7.4, r: 1.1, depth: 2.2 } as const;
export const PATIO = {
  x0: EXT.x0 - 0.65,
  x1: requireRoom('hall1').x1,
  z0: EXT.z1 + 0.1,
  z1: EXT.z1 + 3.1,
  tableX: EXT.x0 + 0.8,
  tableZ: EXT.z1 + 1.9,
} as const;
export const ACCESS_PATH = {
  x0: -13.1,
  x1: PATIO.x0,
  z0: PATIO.z0,
  z1: EXT.z1 + 2.7,
} as const;
export const BACK_PATH = {
  x0: backDoor.mid - 0.8,
  x1: backDoor.mid + 0.8,
  z0: -11.85,
  z1: EXT.z0 - 0.1,
} as const;
export const GRID_POLE = { x: -13.6, y: 6.1, z: -4.5 } as const;

// 跨模块共用的关键室内外点位（改房间尺寸时家具、设备、人物作息、消防与节能演示同步跟随）
export const STOVE = { ...inRoom('kitchen', { fromE: 0.42 }, { fromN: 1.35 }), y: 0.95 } as const;

const diningTable = inRoom('dining', { fromCX: 0 }, { fromN: 2.4 });
const livingRoom = requireRoom('living');
const hall1Room = requireRoom('hall1');
const doorBath1 = openingById('door-bath1');
const doorElder = openingById('door-elder');

export const LANDMARKS = {
  diningTable,
  diningChairs: [
    { x: diningTable.x - 0.4, z: diningTable.z - 0.76, rotDeg: 0, yaw: 0 },
    { x: diningTable.x + 0.4, z: diningTable.z - 0.76, rotDeg: 0, yaw: 0 },
    { x: diningTable.x - 0.4, z: diningTable.z + 0.76, rotDeg: 180, yaw: Math.PI },
    { x: diningTable.x + 0.4, z: diningTable.z + 0.76, rotDeg: 180, yaw: Math.PI },
  ] as const,
  tvLiving: { ...inRoom('living', { fromE: 3.16 }, { fromCZ: -0.05 }), y: 0.95 },
  tvFamily: { ...inRoom('family', { fromE: 0.14 }, { fromCZ: 0 }), y: FLOORS[1].y + 0.72 },
  distributionPanel: { ...inRoom('hall1', { fromE: 0.12 }, { fromN: 4.05 }), y: 1.35 },
  evCharger: { x: EXT.x0 - 0.14, y: 1.0, z: 4.3 },
  inverter: { x: EXT.x1 + 0.1, y: 1.3, z: -2.0 },
  battery: { x: EXT.x1 + 0.55, y: 0, z: -2.9 },
  heatPump: { x: EXT.x1 + 1.3, y: 0, z: -4.2 },
  rainFilter: { x: EXT.x1 + 0.35, y: 0, z: EXT.z1 + 0.95 },
  sprinklers: [
    { x: 5.5, z: 8.0 },
    { x: -10.0, z: -6.0 },
    { x: 9.8, z: -7.0 },
  ] as const,
  walkStart: inRoom('hall1', { fromW: entryDoor.mid - hall1Room.x0 }, { fromS: 2.0 }),
  entryApproach: { x: entryDoor.mid, z: EXT.z1 + 2.1 },
  elderCareSpot: inRoom('elder', { fromW: 1.5 }, { fromN: 2.0 }),
  bath1CareSpot: inRoom('bath1', { fromW: 1.5 }, { fromS: 1.0 }),
  livingAccessStop: inRoom('living', { fromE: 1.8 }, { fromCZ: -0.05 }),
  bath2LeakSpot: inRoom('bath2', { fromW: 1.3 }, { fromN: 2.0 }),
  peopleHomes: {
    mom: inRoom('living', { fromW: 1.5 }, { fromCZ: -0.05 }),
    girl: inRoom('kid', { fromW: 2.5 }, { fromN: 1.9 }),
    grandma: inRoom('elder', { fromW: 1.4 }, { fromN: 2.1 }),
    intruder: { room: 'outdoor', floor: 0, x: YARD_FENCE.x1 + 3.0, z: YARD_FENCE.z0 - 2.5 },
  },
  hallwayRailRuns: [
    [[livingRoom.x0 + 1.3, livingRoom.z0 + 0.14], [livingRoom.x1 - 3.2, livingRoom.z0 + 0.14]],
    [[hall1Room.x1 - 0.14, hall1Room.z0 + 0.15], [hall1Room.x1 - 0.14, doorBath1.opening.a - 0.15]],
    [[hall1Room.x1 - 0.14, doorBath1.opening.b + 0.1], [hall1Room.x1 - 0.14, doorElder.opening.a - 0.1]],
    [[hall1Room.x1 - 0.14, doorElder.opening.b + 0.1], [hall1Room.x1 - 0.14, doorElder.opening.b + 0.7]],
  ] as ReadonlyArray<ReadonlyArray<readonly [number, number]>>,
  sunSpots: [
    inRoom('living', { fromW: 2.9 }, { fromS: 1.2 }),
    inRoom('hall1', { fromW: 1.4 }, { fromS: 1.2 }),
    inRoom('elder', { fromCX: 0 }, { fromS: 1.2 }),
    inRoom('study', { fromW: 2.2 }, { fromS: 1.2 }),
    inRoom('family', { fromCX: -0.2 }, { fromS: 1.2 }),
    inRoom('guest', { fromW: 2.3 }, { fromS: 1.2 }),
  ] as const,
} as const;
