import { EXT, INDOOR_ROOMS, LANDMARKS, STAIR, ceilingMountSpot, inRoom, openingById, wallMountSpot } from '../layout.js';
import type { DeviceAssemblyContext, DeviceFacing } from '../deviceAssemblyContext.js';
import type { HouseDeviceType } from '../deviceAssemblies.js';
import type { SceneModuleContract } from '../../modules/contracts.js';
import {
  createHouseCamera,
  createHouseDistributionPanel,
  createHouseEmergencyLight,
  createHouseEnvironmentSensor,
  createHouseExitSign,
  createHouseExtinguisher,
  createHouseFireBlanket,
  createHouseFloodlight,
  createHouseGateway,
  createHouseGasValve,
  createHouseGasDetector,
  createHouseIntercom,
  createHousePresenceSensor,
  createHouseSmartLock,
  createHouseSmokeSensor,
  createHouseSosButton,
  createHouseStrobe,
  createHouseWaterLeakSensor,
  createHouseWaterValve,
} from './houseSafetyDevices.js';
import type {
  HouseCameraConfig,
  HouseExitSignConfig,
  HouseFloodlightConfig,
  HouseGasValveConfig,
  HouseSafetyFactoryContext,
  HouseSmartLockConfig,
  HouseSosButtonConfig,
  HouseStrobeConfig,
  HouseWaterValveConfig,
} from './houseSafetyDevices.js';

export function buildSafetyDevices(context: DeviceAssemblyContext): void {
  const { assembly, registerModule } = context;
  const factoryContext: HouseSafetyFactoryContext = { lightPool: context.lightPool };
  const pose = (position: readonly [number, number, number], facing?: DeviceFacing) => ({
    position,
    ...(facing ? { rotation: [0, context.facing[facing], 0] as const } : {}),
  });
  const register = (module: SceneModuleContract, type: HouseDeviceType, room?: string | null, floor?: number) =>
    registerModule(module, { type, room, floor });

  // 房间坐标只在装配层决定；传感器工厂只负责一只传感器的模型、状态和接口。
  const coveRooms = new Set(['living', 'master', 'family']);
  for (const room of INDOOR_ROOMS) {
    // 挂墙传感器：优先东墙、距北端 0.5 m、离地 1.5 m；该处是门窗洞口或没有墙时，顺延到最近的实墙
    const envSpot = wallMountSpot(room, 1.5);
    if (!envSpot) throw new Error('房间没有可安装环境传感器的实墙：' + room.id);
    // 吸顶传感器：优先西北角；有双眼皮边吊的房间内退 0.62m 避让灯槽，落在楼梯洞/电梯井上方时换到其他角
    const ceilingSpot = ceilingMountSpot(room, { inset: coveRooms.has(room.id) ? 0.62 : 0.4 });
    if (!ceilingSpot) throw new Error('房间没有可安装人体存在传感器的天花板：' + room.id);
    const env = {
      kind: 'environmentSensor' as const,
      id: 'env-' + room.id,
      name: '温湿度 / PM2.5 传感器',
      room: room.id,
      floor: room.floor,
      pose: pose([envSpot.x, context.floorY(room.floor) + 1.5, envSpot.z], envSpot.facing),
      info: { category: '智慧 / 传感器', func: '每 10 秒上报温度、湿度、PM2.5、CO₂', data: {} },
    };
    register(createHouseEnvironmentSensor(env), 'envSensor', env.room, env.floor);

    const presence = {
      kind: 'presenceSensor' as const,
      id: 'presence-' + room.id,
      name: '毫米波人体存在传感器',
      room: room.id,
      floor: room.floor,
      pose: pose([ceilingSpot.x, context.ceilingY(room.floor) - 0.01, ceilingSpot.z]),
      info: {
        category: '智慧 / 传感器',
        func: '检测房间内是否有人、人的位置和姿态，用于灯光联动与跌倒检测（不拍摄图像，保护隐私）',
        data: { 检测结果: '无人' },
      },
    };
    register(createHousePresenceSensor(presence), 'presence', presence.room, presence.floor);
  }

  const smokeSpots = [
    inRoom('guest1', { fromE: 1.6 }, { fromS: 1.5 }),
    inRoom('elder', { fromW: 1.6 }, { fromN: 1.6 }),
    inRoom('living', { fromE: 2.2 }, { fromS: 1.7 }),
    inRoom('kitchen', { fromW: 1.3 }, { fromS: 1.6 }),
    inRoom('hall1', { fromCX: 0 }, { fromCZ: -0.05 }),
    inRoom('dining', { fromCX: -0.05 }, { fromS: 1.2 }),
    inRoom('utility', { fromE: 1.5 }, { fromCZ: 0.1 }),
    inRoom('stair2', { fromE: 0.8 }, { fromS: 1.0 }),
    inRoom('master', { fromE: 1.4 }, { fromS: 1.4 }),
    inRoom('kid', { fromW: 1.5 }, { fromS: 1.4 }),
    inRoom('study', { fromE: 1.6 }, { fromN: 1.4 }),
    inRoom('family', { fromCX: 0.8 }, { fromN: 1.2 }),
    inRoom('guest', { fromW: 1.6 }, { fromN: 1.2 }),
    inRoom('hall2', { fromCX: -1.5 }, { fromCZ: 0 }),
  ] as const;
  for (const { room, floor, x, z } of smokeSpots) {
    const config = {
      kind: 'smokeSensor' as const,
      id: 'smoke-' + room,
      name: '光电感烟火灾探测器',
      room,
      floor,
      pose: pose([x, context.ceilingY(floor) - 0.045, z]),
      info: {
        category: '消防设施',
        func: '检测烟雾浓度，超限时本地声光报警并上报物业消防控制中心',
        maintain: '月度自检：2026-09 正常',
        data: { 烟雾浓度: '0.00 dB/m' },
      },
    };
    register(createHouseSmokeSensor(config), 'smoke', room, floor);
  }

  const kitchenGas = inRoom('kitchen', { fromE: 0.12 }, { fromS: 0.32 });
  const gasDetector = {
    kind: 'gasDetector' as const,
    id: 'gas-detector',
    name: '可燃气体探测器',
    room: 'kitchen',
    floor: 0,
    pose: pose([kitchenGas.x, 2.55, kitchenGas.z], '-x'),
    info: {
      category: '安全 / 智慧',
      func: '安装在燃气灶上方靠近天花板处（天然气比空气轻），浓度超标时联动关阀、开窗、启动排风',
      maintain: '标定：2026-03',
      data: { 甲烷浓度: '0 %LEL' },
    },
  };
  register(createHouseGasDetector(gasDetector), 'gasDetector', gasDetector.room, gasDetector.floor);

  const gasValve: HouseGasValveConfig = {
    kind: 'gasValve', id: 'gas-valve', name: '燃气管道 + 电动切断阀', room: 'kitchen', floor: 0,
    pose: pose([kitchenGas.x, 0, kitchenGas.z], '-x'), initialOpen: true,
    info: {
      category: '安全 / 智慧',
      func: '检测到燃气泄漏或火灾时自动切断气源；可远程控制',
      maintain: '管道气密性检测：2026-04 合格',
      data: { 阀门: '开启', 管道压力: '2.0 kPa' },
    },
  };
  register(createHouseGasValve(gasValve), 'valve', gasValve.room, gasValve.floor);

  const extinguisher = (id: string, spot: { readonly room: string; readonly floor: number; readonly x: number; readonly z: number }, name: string, func: string, maintain: string) => {
    const config = {
      kind: 'extinguisher' as const, id, room: spot.room, floor: spot.floor, name,
      pose: { position: [spot.x, context.floorY(spot.floor) + 0.02, spot.z] as const },
      info: { category: '消防设施', func, maintain, data: { 压力: '1.2 MPa（绿区）' } },
    };
    register(createHouseExtinguisher(config), 'extinguisher', spot.room, spot.floor);
  };
  extinguisher('ext-kitchen', inRoom('kitchen', { fromW: 0.25 }, { fromS: 0.35 }), '干粉灭火器（2kg）', '可扑救初期固体、液体、气体火灾', '压力正常，有效期至 2029-06');
  extinguisher('ext-hall1', inRoom('hall1', { fromE: 0.35 }, { fromS: 0.35 }), '干粉灭火器（4kg）', '南主入户门玄关处配置，疏散时可就近取用', '有效期至 2029-06');
  extinguisher('ext-hall2', inRoom('hall2', { fromW: 0.25 }, { fromS: 0.3 }), '干粉灭火器（4kg）', '二层走廊配置', '有效期至 2029-06');

  const blanketSpot = inRoom('kitchen', { fromW: 0.14 }, { fromS: 2.15 });
  const fireBlanket = {
    kind: 'blanket' as const,
    id: 'fire-blanket',
    name: '灭火毯',
    room: 'kitchen',
    floor: 0,
    pose: pose([blanketSpot.x, 1.3, blanketSpot.z], '+x'),
    info: { category: '消防设施', func: '覆盖油锅起火，隔绝空气灭火' },
  };
  register(createHouseFireBlanket(fireBlanket), 'blanket', fireBlanket.room, fireBlanket.floor);

  const strobes = [
    ['strobe-hall1', inRoom('hall1', { fromE: 0.12 }, { fromS: 0.6 }), 2.4, '-x'],
    ['strobe-kitchen', inRoom('kitchen', { fromW: 0.12 }, { fromS: 2.3 }), 2.4, '+x'],
    ['strobe-elder', inRoom('elder', { fromW: 0.12 }, { fromN: 1.6 }), 2.4, '+x'],
    ['strobe-hall2', inRoom('hall2', { fromW: 0.12 }, { fromS: 0.3 }), 2.4, '+x'],
  ] as const;
  for (const [id, spot, y, facing] of strobes) {
    const config: HouseStrobeConfig = {
      kind: 'alarm', id, name: '壁挂式声光报警器', room: spot.room, floor: spot.floor,
      pose: pose([spot.x, context.floorY(spot.floor) + y, spot.z], facing),
      lightPosition: [0, 0, 0],
      info: {
        category: '消防设施',
        func: '火灾、燃气泄漏、入侵、一键呼叫时发出声光警报',
        maintain: '2026-09 测试正常',
      },
    };
    register(createHouseStrobe(config, factoryContext), 'strobe', spot.room, spot.floor);
  }

  const entryOp = openingById('door-entry');
  const backOp = openingById('door-back');
  const livingOp = openingById('door-living');
  const stair2Op = openingById('op-stair2');
  const exitSigns: readonly HouseExitSignConfig[] = [
    { kind: 'exitSign', id: 'exit-入户门', name: '安全出口标志（南主入户门）', room: 'hall1', floor: 0, pose: pose([entryOp.mid, context.floorY(0) + entryOp.opening.top + 0.15, entryOp.line - 0.12], '-z'), textLines: ['安全出口', 'EXIT'], info: { category: '消防设施', func: '自带蓄电池，断电后持续点亮 ≥ 90 分钟', maintain: '2026-09 巡检正常' } },
    { kind: 'exitSign', id: 'exit-后门', name: '安全出口标志（北餐厅后门）', room: 'dining', floor: 0, pose: pose([backOp.mid, context.floorY(0) + backOp.opening.top + 0.15, backOp.line + 0.12], '+z'), textLines: ['安全出口', 'EXIT'], info: { category: '消防设施', func: '自带蓄电池，断电后持续点亮 ≥ 90 分钟', maintain: '2026-09 巡检正常' } },
    { kind: 'exitSign', id: 'exit-客厅落地门', name: '安全出口标志（客厅落地门）', room: 'living', floor: 0, pose: pose([livingOp.mid, context.floorY(0) + livingOp.opening.top + 0.22, livingOp.line - 0.12], '-z'), textLines: ['安全出口', 'EXIT'], info: { category: '消防设施', func: '自带蓄电池，断电后持续点亮 ≥ 90 分钟', maintain: '2026-09 巡检正常' } },
    { kind: 'exitSign', id: 'exit-二层楼梯', name: '安全出口标志（二层楼梯）', room: 'hall2', floor: 1, pose: pose([(STAIR.hole.x0 + STAIR.hole.x1) / 2, context.floorY(1) + stair2Op.opening.top + 0.15, stair2Op.line + 0.12], '+z'), textLines: ['疏散楼梯 ↓', 'EXIT'], info: { category: '消防设施', func: '自带蓄电池，断电后持续点亮 ≥ 90 分钟', maintain: '2026-09 巡检正常' } },
  ];
  for (const config of exitSigns) register(createHouseExitSign(config), 'exitSign', config.room, config.floor);

  const emergencySpots = [
    inRoom('hall1w', { fromCX: 0 }, { fromN: 0.16 }),
    inRoom('hall1', { fromCX: 0 }, { fromN: 1.2 }),
    inRoom('hall1', { fromCX: 0 }, { fromS: 1.9 }),
    inRoom('hall2', { fromW: 2.3 }, { fromN: 0.16 }),
    inRoom('hall2', { fromCX: 3.0 }, { fromN: 0.16 }),
  ] as const;
  for (const { room, floor, x, z } of emergencySpots) {
    const config = {
      kind: 'emergencyLight' as const,
      id: `emergency-${floor}-${x}-${z}`,
      name: '应急照明灯',
      room,
      floor,
      pose: pose([x, context.ceilingY(floor) - 0.030, z]),
      info: { category: '消防设施', func: '火灾或停电时自动点亮，照亮疏散通道' },
    };
    register(createHouseEmergencyLight(config), 'emergency', room, floor);
  }

  const sosElderSpot = inRoom('elder', { fromE: 0.12 }, { fromN: 1.4 });
  const sosBathSpot = inRoom('bath1', { fromE: 1.3 }, { fromS: 0.12 });
  const sosConfigs: readonly HouseSosButtonConfig[] = [
    { kind: 'sosButton', id: 'sos-elder', name: '一键呼叫按钮（老人房床头）', room: 'elder', floor: 0, pose: pose([sosElderSpot.x, 0.85, sosElderSpot.z], '-x'), info: { category: '安全 / 适老', func: '紧急情况下按下按钮或拉动拉绳（跌倒在地也能够到），立即向家属手机和物业值班终端发送求助信息', data: { 状态: '待机' } } },
    { kind: 'sosButton', id: 'sos-bath', name: '一键呼叫按钮（卫生间）', room: 'bath1', floor: 0, pose: pose([sosBathSpot.x, 0.85, sosBathSpot.z], '-z'), info: { category: '安全 / 适老', func: '紧急情况下按下按钮或拉动拉绳，立即向家属手机和物业值班终端发送求助信息', data: { 状态: '待机' } } },
  ];
  for (const config of sosConfigs) register(createHouseSosButton(config), 'sos', config.room, config.floor);

  const leakSpots = [
    ['leak-bath1', inRoom('bath1', { fromW: 2.6 }, { fromN: 0.5 })],
    ['leak-bath2', inRoom('bath2', { fromW: 1.4 }, { fromN: 1.9 })],
    ['leak-utility', inRoom('utility', { fromW: 1.65 }, { fromS: 0.65 })],
  ] as const;
  for (const [id, spot] of leakSpots) {
    const config = {
      kind: 'waterLeakSensor' as const, id, name: '水浸传感器', room: spot.room, floor: spot.floor,
      pose: pose([spot.x, context.floorY(spot.floor) + 0.015, spot.z]),
      info: { category: '安全 / 智慧', func: '检测地面积水，联动关闭进水总阀并推送提醒' },
    };
    register(createHouseWaterLeakSensor(config), 'leak', spot.room, spot.floor);
  }

  const waterValveSpot = inRoom('utility', { fromW: 0.14 }, { fromS: 0.42 });
  const waterValve: HouseWaterValveConfig = {
    kind: 'waterValve', id: 'water-valve', name: '自来水进水总阀（电动）', room: 'utility', floor: 0,
    pose: pose([waterValveSpot.x, 0, waterValveSpot.z], '+x'), initialOpen: true,
    info: {
      category: '安全 / 智慧',
      func: '水浸传感器报警时自动关闭，防止漏水扩大',
      data: { 阀门: '开启', 今日用水: '0.42 m³' },
    },
  };
  register(createHouseWaterValve(waterValve), 'valve', waterValve.room, waterValve.floor);

  const panelSpot = LANDMARKS.distributionPanel;
  const panel = {
    kind: 'distributionPanel' as const, id: 'distribution', name: '智能配电箱', room: 'hall1', floor: 0,
    pose: pose([panelSpot.x, panelSpot.y, panelSpot.z], '-x'),
    info: { category: '安全 / 绿色', func: '漏电保护、过载保护；分回路计量用电，数据接入能源管理系统', maintain: '绝缘测试：2026-07 合格', data: { 总电流: '—', 漏电流: '2 mA' } },
  };
  register(createHouseDistributionPanel(panel), 'distribution', panel.room, panel.floor);

  const gatewaySpot = inRoom('hall1', { fromE: 0.12 }, { fromN: 4.55 });
  const gateway = {
    kind: 'gateway' as const, id: 'gateway', name: '家庭智能网关', room: 'hall1', floor: 0,
    pose: pose([gatewaySpot.x, 1.5, gatewaySpot.z], '-x'),
    info: { category: '智慧', func: '连接全屋传感器与设备（Zigbee / Wi-Fi），执行场景联动规则，上报物业平台', data: { 在线设备: '—' } },
  };
  register(createHouseGateway(gateway), 'gateway', gateway.room, gateway.floor);

  const intercomSpot = inRoom('hall1', { fromE: 0.65 }, { fromS: 0.12 });
  const intercom = {
    kind: 'intercom' as const, id: 'intercom', name: '可视对讲室内机', room: 'hall1', floor: 0,
    pose: pose([intercomSpot.x, 1.4, intercomSpot.z], '-z'),
    info: { category: '智慧 / 安防', func: '查看门口访客画面，远程开门' },
  };
  register(createHouseIntercom(intercom), 'intercom', intercom.room, intercom.floor);

  const lockConfig: HouseSmartLockConfig = {
    kind: 'smartLock', id: 'smart-lock', name: '智能门锁', room: 'hall1', floor: 0, initiallyLocked: true, doorId: 'door-entry',
    pose: { position: [0.78, 0.95, 0.045] },
    info: { category: '智慧 / 安防', func: '指纹 / 人脸 / 手机开锁；火灾时自动解锁便于疏散', data: { 状态: '已上锁', 电量: '86%' } },
  };
  register(createHouseSmartLock(lockConfig, { openings: assembly.openings }), 'lock', lockConfig.room, lockConfig.floor);

  const cameraConfigs: readonly HouseCameraConfig[] = [
    { kind: 'camera', id: 'camera', name: '门口摄像头', room: null, floor: 0, pose: pose([entryOp.mid + 0.9, 2.5, EXT.z1 + 0.14], '+z'), info: { category: '智慧 / 安防', func: 'AI 摄像头：离家模式下自动布防，识别人形入侵并推送提醒、联动灯光与声光报警', data: { 状态: '在线' } } },
    { kind: 'camera', id: 'camera-back', name: '后院摄像头', room: null, floor: 0, pose: pose([EXT.x1 + 0.14, 2.6, EXT.z0 + 0.9], '+x'), yawOffset: 0.5, info: { category: '智慧 / 安防', func: 'AI 摄像头：离家模式下自动布防，识别人形入侵并推送提醒、联动灯光与声光报警', data: { 状态: '在线' } } },
  ];
  for (const config of cameraConfigs) register(createHouseCamera(config), 'camera', config.room, config.floor);

  const floodlight: HouseFloodlightConfig = {
    kind: 'floodlight', id: 'floodlight', name: '庭院感应投光灯', room: null, floor: 0,
    pose: { position: [0, 0, -3.8] },
    fixtures: [[EXT.x1 + 0.12, 3.0, 0], [EXT.x0 - 0.12, 3.0, 0]],
    lightPosition: [EXT.x1 + 1.5, 3.0, -1.7],
    info: { category: '安防照明', func: '夜间入侵时照亮庭院及建筑外墙', data: { 状态: '关闭' } },
  };
  register(createHouseFloodlight(floodlight, factoryContext), 'flood', floodlight.room, floodlight.floor);
}
