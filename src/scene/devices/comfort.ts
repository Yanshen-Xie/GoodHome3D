import { LANDMARKS, inRoom, openingById, requireRoom, roomCenter } from '../layout.js';
import type { DeviceAssemblyContext } from '../deviceAssemblyContext.js';
import { createHouseLight } from './houseLight.js';
import type { HouseLightConfig, HouseLightCoveBounds, HouseLightSide } from './houseLight.js';
import { createHouseTelevision } from './houseTelevision.js';
import type { HouseTelevisionConfig } from './houseTelevision.js';
import { createHouseCurtain } from './houseCurtain.js';
import type { HouseCurtainConfig } from './houseCurtain.js';
import { createHouseAirConditioner } from './houseAirConditioner.js';
import type { HouseAirConditionerConfig } from './houseAirConditioner.js';
import { createHouseFloorLamp } from './houseFloorLamp.js';
import type { HouseFloorLampConfig } from './houseFloorLamp.js';
import { createHouseNightLight } from './houseNightLight.js';
import type { HouseNightLightConfig } from './houseNightLight.js';
import { createHouseFreshAir } from './houseFreshAir.js';
import type { HouseFreshAirConfig } from './houseFreshAir.js';

function houseLightBounds(roomId: string, openSides?: readonly HouseLightSide[]): HouseLightCoveBounds {
  const room = requireRoom(roomId);
  return { x0: room.x0, x1: room.x1, z0: room.z0, z1: room.z1, ...(openSides ? { openSides } : {}) };
}

const roomCenterXZ = (id: string): readonly [number, number] => {
  const c = roomCenter(requireRoom(id));
  return [c.x, c.z];
};

const spotXZ = (spot: { readonly x: number; readonly z: number }): readonly [number, number] => [spot.x, spot.z];

function curtainFor(id: string, openingId: string, name: string): HouseCurtainConfig {
  const op = openingById(openingId);
  const inset = op.wall.exterior === '+z' ? -0.16 : 0.16;
  return {
    kind: 'curtain',
    id,
    room: op.opening.room,
    name,
    floor: op.floor,
    wallZ: Math.round((op.line + inset) * 1e6) / 1e6,
    span: [op.opening.a, op.opening.b],
  };
}

const HOUSE_LIGHTS: readonly HouseLightConfig[] = [
  { kind: 'light', id: 'light-guest1', room: 'guest1', name: '一层客房灯', floor: 0, position: roomCenterXZ('guest1'), fixture: 'ceiling' },
  { kind: 'light', id: 'light-elder', room: 'elder', name: '老人房吸顶灯', floor: 0, position: roomCenterXZ('elder'), fixture: 'ceiling' },
  { kind: 'light', id: 'light-bath1', room: 'bath1', name: '卫生间灯', floor: 0, position: spotXZ(inRoom('bath1', { fromCX: -0.25 }, { fromCZ: 0 })), fixture: 'panel', panelSize: [0.58, 0.30] },
  { kind: 'light', id: 'light-utility', room: 'utility', name: '设备间灯', floor: 0, position: roomCenterXZ('utility'), fixture: 'ceiling' },
  {
    kind: 'light', id: 'light-hall1-w', room: 'hall1w', name: '中厅过道灯', floor: 0, position: roomCenterXZ('hall1w'), fixture: 'ceiling',
    downlights: [[-2.35, -0.10], [-0.65, -0.10]],
  },
  {
    kind: 'light', id: 'light-hall1-e', room: 'hall1', name: '门厅玄关灯', floor: 0, position: spotXZ(inRoom('hall1', { fromCX: 0 }, { fromCZ: 0.15 })), fixture: 'ceiling',
    downlights: [[1.50, -0.35], [1.50, 1.15], [1.50, 4.55, -0.044]],
  },
  {
    kind: 'light', id: 'light-living', room: 'living', name: '客厅主灯 + 灯槽', floor: 0, position: spotXZ(inRoom('living', { fromCX: -0.85 }, { fromCZ: -0.05 })),
    fixture: 'cove', coveBounds: houseLightBounds('living', ['+x']),
    downlights: [
      [-7.26, 2.00], [-7.26, 3.15], [-7.26, 4.30],
      [-0.14, 2.00], [-0.14, 3.15], [-0.14, 4.30],
      [-5.50, 1.04], [-3.75, 1.04], [-2.00, 1.04],
      [-5.50, 5.26], [-3.75, 5.26], [-2.00, 5.26],
    ],
  },
  {
    kind: 'light', id: 'light-dining', room: 'dining', name: '餐厅吊灯', floor: 0, position: spotXZ(LANDMARKS.diningTable),
    fixture: 'pendant', pendantStyle: 'linear', pendantDrop: 0.86, canopyOffsetY: -0.045,
    downlights: [[1.42, -3.10], [4.08, -3.10]],
  },
  { kind: 'light', id: 'light-kitchen', room: 'kitchen', name: '厨房灯', floor: 0, position: roomCenterXZ('kitchen'), fixture: 'panel', panelSize: [0.58, 0.58] },
  { kind: 'light', id: 'light-stair', room: 'stair2', name: '楼梯间吊灯', floor: 1, position: spotXZ(inRoom('stair2', { fromE: 0.7 }, { fromS: 1.6 })), fixture: 'pendant', pendantStyle: 'cluster', pendantDrop: 1.0 },
  {
    kind: 'light', id: 'light-master', room: 'master', name: '主卧吸顶灯 + 灯槽', floor: 1, position: roomCenterXZ('master'),
    fixture: 'cove', coveBounds: houseLightBounds('master'),
    downlights: [
      [-6.10, -5.26], [-4.40, -5.26],
      [-6.10, -1.24], [-4.40, -1.24],
      [-7.26, -3.25], [-3.24, -3.25],
    ],
  },
  { kind: 'light', id: 'light-bath2', room: 'bath2', name: '二层卫生间灯', floor: 1, position: spotXZ(inRoom('bath2', { fromCX: 0 }, { fromCZ: 0.25 })), fixture: 'panel', panelSize: [0.58, 0.30] },
  { kind: 'light', id: 'light-kid', room: 'kid', name: '儿童房吸顶灯', floor: 1, position: roomCenterXZ('kid'), fixture: 'ceiling' },
  {
    kind: 'light', id: 'light-hall2-w', room: 'hall2', name: '二层走廊灯（西）', floor: 1, position: spotXZ(inRoom('hall2', { fromCX: -4.2 }, { fromCZ: 0 })), fixture: 'ceiling',
    downlights: [[-6.15, -0.10], [-2.35, -0.10]],
  },
  {
    kind: 'light', id: 'light-hall2-e', room: 'hall2', name: '二层走廊灯（东）', floor: 1, position: spotXZ(inRoom('hall2', { fromCX: 4.2 }, { fromCZ: 0 })), fixture: 'ceiling',
    downlights: [[0.45, -0.10], [2.35, -0.10], [6.15, -0.10]],
  },
  { kind: 'light', id: 'light-study', room: 'study', name: '书房灯', floor: 1, position: roomCenterXZ('study'), fixture: 'ceiling' },
  {
    kind: 'light', id: 'light-family', room: 'family', name: '起居室主灯 + 灯槽', floor: 1, position: roomCenterXZ('family'),
    fixture: 'cove', coveBounds: houseLightBounds('family', ['-z']),
    downlights: [
      [-1.55, 0.94], [0.00, 0.94], [1.55, 0.94],
      [-1.55, 5.26], [0.00, 5.26], [1.55, 5.26],
      [-2.76, 2.35], [-2.76, 3.85],
      [2.76, 2.35], [2.76, 3.85],
    ],
  },
  { kind: 'light', id: 'light-guest', room: 'guest', name: '客房灯', floor: 1, position: roomCenterXZ('guest'), fixture: 'ceiling' },
];

const HOUSE_TELEVISIONS: readonly HouseTelevisionConfig[] = [
  { kind: 'television', id: 'tv', room: 'living', floor: 0, name: '客厅智能电视', position: [LANDMARKS.tvLiving.x, LANDMARKS.tvLiving.y, LANDMARKS.tvLiving.z] },
  { kind: 'television', id: 'tv-family', room: 'family', floor: 1, name: '起居室智能电视', position: [LANDMARKS.tvFamily.x, LANDMARKS.tvFamily.y, LANDMARKS.tvFamily.z], width: 1.92, height: 1.08 },
];

const HOUSE_CURTAINS: readonly HouseCurtainConfig[] = [
  curtainFor('curtain-elder', 'w-elder-s', '老人房窗帘'),
  curtainFor('curtain-living', 'door-living', '客厅电动窗帘'),
  curtainFor('curtain-dining', 'w-guest1-n', '一层客房窗帘'),
  curtainFor('curtain-master', 'w-master-n', '主卧窗帘'),
  curtainFor('curtain-kid', 'w-kid-n', '儿童房窗帘'),
  curtainFor('curtain-study', 'w-study-s', '书房窗帘'),
  curtainFor('curtain-family', 'door-balcony', '起居室电动窗帘'),
  curtainFor('curtain-guest', 'w-guest-s', '客房窗帘'),
];

const HOUSE_AIR_CONDITIONERS: readonly HouseAirConditionerConfig[] = [
  { kind: 'airConditioner', id: 'ac-living', room: 'living', name: '客厅空调', floor: 0, position: spotXZ(inRoom('living', { fromW: 0.14 }, { fromCZ: -0.05 })), facing: '+x' },
  { kind: 'airConditioner', id: 'ac-elder', room: 'elder', name: '老人房空调', floor: 0, position: spotXZ(inRoom('elder', { fromW: 0.14 }, { fromN: 2.2 })), facing: '+x' },
  { kind: 'airConditioner', id: 'ac-master', room: 'master', name: '主卧空调', floor: 1, position: spotXZ(inRoom('master', { fromE: 0.14 }, { fromS: 1.3 })), facing: '-x' },
  { kind: 'airConditioner', id: 'ac-kid', room: 'kid', name: '儿童房空调', floor: 1, position: spotXZ(inRoom('kid', { fromW: 0.14 }, { fromS: 1.4 })), facing: '+x' },
  { kind: 'airConditioner', id: 'ac-study', room: 'study', name: '书房空调', floor: 1, position: spotXZ(inRoom('study', { fromE: 0.14 }, { fromN: 0.6 })), facing: '-x' },
  { kind: 'airConditioner', id: 'ac-family', room: 'family', name: '起居室空调', floor: 1, position: spotXZ(inRoom('family', { fromW: 0.14 }, { fromS: 1.0 })), facing: '+x' },
  { kind: 'airConditioner', id: 'ac-guest', room: 'guest', name: '客房空调', floor: 1, position: spotXZ(inRoom('guest', { fromE: 0.14 }, { fromN: 1.2 })), facing: '-x' },
];

const floorLampSpot = inRoom('living', { fromW: 0.34 }, { fromN: 0.82 });
const HOUSE_FLOOR_LAMP: HouseFloorLampConfig = {
  kind: 'light', id: 'lamp-floor', room: 'living', floor: 0, name: '落地灯', position: [floorLampSpot.x, 0, floorLampSpot.z],
};

const elderRoom = requireRoom('elder');
const HOUSE_NIGHT_LIGHT: HouseNightLightConfig = {
  kind: 'nightLight',
  id: 'night-light',
  room: 'elder',
  floor: 0,
  name: '夜间感应地脚灯',
  segments: [
    [elderRoom.x0 + 0.15, elderRoom.x0 + 1.9, elderRoom.z0 + 0.14],
    [elderRoom.x0 + 0.15, elderRoom.x0 + 1.9, elderRoom.z0 - 0.14],
    [elderRoom.x0 + 1.9, elderRoom.x1 - 0.7, elderRoom.z0 + 0.14],
  ],
};

const freshHostSpot = inRoom('utility', { fromE: 0.9 }, { fromN: 0.48 });
const HOUSE_FRESH_AIR: HouseFreshAirConfig = {
  kind: 'freshAir',
  id: 'fresh-air',
  room: 'utility',
  floor: 0,
  name: '全热交换新风系统',
  outlets: [
    inRoom('elder', { fromCX: -0.05 }, { fromCZ: -0.05 }),
    inRoom('living', { fromCX: -0.85 }, { fromN: 1.2 }),
    inRoom('dining', { fromCX: 0 }, { fromS: 1.0 }),
    inRoom('bath1', { fromW: 1.5 }, { fromCZ: 0 }),
    inRoom('guest1', { fromCX: 0.05 }, { fromS: 1.6 }),
    inRoom('master', { fromCX: -0.55 }, { fromS: 1.6 }),
    inRoom('kid', { fromE: 1.3 }, { fromS: 1.6 }),
    inRoom('study', { fromW: 1.5 }, { fromN: 1.2 }),
    inRoom('family', { fromCX: 0 }, { fromN: 1.2 }),
    inRoom('guest', { fromE: 1.5 }, { fromS: 1.5 }),
  ],
  hostPosition: [freshHostSpot.x, 0, freshHostSpot.z],
};

export function buildComfortDevices(context: DeviceAssemblyContext): void {
  const { registerModule, lightPool, facing, floorY, ceilingY } = context;
  const lightContext = { lightPool, ceilingY };
  for (const config of HOUSE_LIGHTS) {
    registerModule(createHouseLight(lightContext, config), {
      type: config.kind, room: config.room, floor: config.floor,
    });
  }
  for (const config of HOUSE_TELEVISIONS) {
    registerModule(createHouseTelevision(config), {
      type: 'tv', kind: config.kind, room: config.room, floor: config.floor,
    });
  }
  const curtainContext = { floorY };
  for (const config of HOUSE_CURTAINS) {
    registerModule(createHouseCurtain(curtainContext, config), {
      type: config.kind, room: config.room, floor: config.floor,
    });
  }
  const airConditionerContext = { floorY, facing };
  for (const config of HOUSE_AIR_CONDITIONERS) {
    registerModule(createHouseAirConditioner(airConditionerContext, config), {
      type: 'ac', kind: config.kind, room: config.room, floor: config.floor,
    });
  }
  registerModule(createHouseFloorLamp(HOUSE_FLOOR_LAMP), {
    type: 'lamp', kind: HOUSE_FLOOR_LAMP.kind, room: HOUSE_FLOOR_LAMP.room, floor: HOUSE_FLOOR_LAMP.floor,
  });
  registerModule(createHouseNightLight(HOUSE_NIGHT_LIGHT), {
    type: HOUSE_NIGHT_LIGHT.kind, room: HOUSE_NIGHT_LIGHT.room, floor: HOUSE_NIGHT_LIGHT.floor,
  });
  registerModule(createHouseFreshAir({ ceilingY }, HOUSE_FRESH_AIR), {
    type: HOUSE_FRESH_AIR.kind, room: HOUSE_FRESH_AIR.room, floor: HOUSE_FRESH_AIR.floor,
  });
}
