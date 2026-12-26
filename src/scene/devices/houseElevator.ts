import * as THREE from 'three';
import { box, cylinder } from '../common.js';
import { DEVICE_CAPABILITY, MODULE_CAPABILITY } from '../../modules/contracts';
import type {
  DeviceStatus,
  DeviceStatusCapability,
  ElevatorCapability,
  ModuleInfo,
  SceneModuleDefinition,
} from '../../modules/contracts';
import { SceneModule } from '../../modules/runtime.js';

export interface HouseElevatorFloor {
  /** Floor numbers are the values accepted by ElevatorCapability.call(). */
  readonly index: number;
  readonly y: number;
  readonly label: string;
}

export interface HouseElevatorConfig {
  readonly kind: 'elevator';
  readonly id: string;
  readonly room: string;
  readonly name: string;
  /** Horizontal world-space center of the shaft. */
  readonly position: readonly [number, number];
  readonly carWidth: number;
  readonly carDepth: number;
  readonly floors: readonly HouseElevatorFloor[];
  readonly initialFloor?: number;
  readonly travelSpeed?: number;
  readonly doorSpeed?: number;
  readonly floorOffset?: number;
  readonly arrivalDelayMs?: number;
  readonly autoCloseDelayMs?: number;
  readonly info?: Pick<ModuleInfo, 'category' | 'func' | 'maintain' | 'data'>;
}

function validateConfig(config: HouseElevatorConfig): void {
  if (config.kind !== 'elevator') throw new Error('Elevator factory requires kind "elevator"');
  if (!config.id.trim() || !config.name.trim() || !config.room.trim()) {
    throw new Error('Elevator id, name and room are required');
  }
  if (!config.position.every(Number.isFinite)) throw new Error('Elevator position must be finite: ' + config.id);
  if (!Number.isFinite(config.carWidth) || config.carWidth <= 0.12
      || !Number.isFinite(config.carDepth) || config.carDepth <= 0.32) {
    throw new Error('Elevator car dimensions are too small or invalid: ' + config.id);
  }
  if (config.floors.length < 2) throw new Error('Elevator requires at least two floors: ' + config.id);
  const indices = new Set<number>();
  let previousY = Number.NEGATIVE_INFINITY;
  for (const floor of config.floors) {
    if (!Number.isInteger(floor.index) || floor.index < 0 || indices.has(floor.index)
        || !Number.isFinite(floor.y) || floor.y <= previousY || !floor.label.trim()) {
      throw new Error('Elevator floors must have unique indices and ascending, labelled heights: ' + config.id);
    }
    indices.add(floor.index);
    previousY = floor.y;
  }
  const initialFloor = config.initialFloor ?? config.floors[0].index;
  if (!indices.has(initialFloor)) throw new Error('Elevator initial floor is not configured: ' + config.id);
  if (config.travelSpeed !== undefined && (!Number.isFinite(config.travelSpeed) || config.travelSpeed <= 0)) {
    throw new Error('Elevator travel speed must be positive: ' + config.id);
  }
  if (config.doorSpeed !== undefined && (!Number.isFinite(config.doorSpeed) || config.doorSpeed <= 0)) {
    throw new Error('Elevator door speed must be positive: ' + config.id);
  }
  if (config.floorOffset !== undefined && !Number.isFinite(config.floorOffset)) {
    throw new Error('Elevator floor offset must be finite: ' + config.id);
  }
  for (const [name, delay] of [['arrival delay', config.arrivalDelayMs], ['door close delay', config.autoCloseDelayMs]] as const) {
    if (delay !== undefined && (!Number.isFinite(delay) || delay < 0)) {
      throw new Error(`Elevator ${name} must be non-negative: ${config.id}`);
    }
  }
}

/** Create one self-contained elevator car, motion controller, and typed capability. */
export function createHouseElevator(config: HouseElevatorConfig): SceneModule {
  validateConfig(config);
  const [x, z] = config.position;
  const width = config.carWidth - 0.12;
  const depth = config.carDepth - 0.12;
  const floorByIndex = new Map(config.floors.map((floor) => [floor.index, floor]));
  const initialFloor = config.initialFloor ?? config.floors[0].index;
  const travelSpeed = config.travelSpeed ?? 0.6;
  const doorSpeed = config.doorSpeed ?? 1.2;
  const floorOffset = config.floorOffset ?? 0.02;
  const arrivalDelayMs = config.arrivalDelayMs ?? 1200;
  const autoCloseDelayMs = config.autoCloseDelayMs ?? 6000;

  const root = new THREE.Group();
  root.name = config.id;
  root.position.set(x, floorByIndex.get(initialFloor)!.y + floorOffset, z);

  // 1. 轿厢底盘 + 深灰石材地坪 + 拉丝香槟金门槛压条
  root.add(box(width, 0.075, depth, 'darkMetal', 0, 0, 0));
  root.add(box(width - 0.08, 0.008, depth - 0.08, 'stone', 0, 0.076, 0, { cast: false }));
  root.add(box(width - 0.06, 0.006, 0.04, 'champagneMetal', 0, 0.078, depth / 2 - 0.03, { cast: false }));

  // 2. 轿厢三面内壁：底部不锈钢踢脚 + 下半 0.96m 暖胡桃木竖格栅护墙 + 上半哑光暖米白饰面（零共面）
  const wallT = 0.026;
  const innerW = width - wallT * 2;
  const innerD = depth - wallT;
  const kickH = 0.09;
  const wainscotH = 0.88;
  const upperY = 0.08 + kickH + wainscotH;
  const upperH = 2.20 - kickH - wainscotH;
  // 后墙（-Z）
  root.add(box(width, kickH, wallT, 'metal', 0, 0.08, -depth / 2 + wallT / 2));
  root.add(box(width, wainscotH, wallT, 'woodPanel', 0, 0.08 + kickH, -depth / 2 + wallT / 2));
  root.add(box(width, upperH, wallT, 'wallHall', 0, upperY, -depth / 2 + wallT / 2));
  // 后墙水平香槟金腰线 + 竖向护墙木格栅节奏 + 上半半高梳妆镜
  root.add(box(innerW - 0.02, 0.018, 0.012, 'champagneMetal', 0, upperY - 0.009, -depth / 2 + wallT + 0.007, { cast: false }));
  for (let i = -3; i <= 3; i++) {
    root.add(box(0.024, wainscotH - 0.04, 0.010, 'woodDark', i * (innerW / 8), 0.08 + kickH + 0.02, -depth / 2 + wallT + 0.006, { cast: false }));
  }
  root.add(box(innerW * 0.64, 0.78, 0.014, 'champagneMetal', 0, upperY + 0.42, -depth / 2 + wallT + 0.008, { cast: false }));
  root.add(box(innerW * 0.58, 0.72, 0.008, 'mirror', 0, upperY + 0.45, -depth / 2 + wallT + 0.017, { cast: false }));

  // 左/右两侧内壁（严格避开后墙 thickness 避免角部共面）
  const sideZ = wallT / 2;
  for (const sx of [-1, 1]) {
    const px = sx * (width / 2 - wallT / 2);
    root.add(box(wallT, kickH, innerD, 'metal', px, 0.08, sideZ));
    root.add(box(wallT, wainscotH, innerD, 'woodPanel', px, 0.08 + kickH, sideZ));
    root.add(box(wallT, upperH, innerD, 'wallHall', px, upperY, sideZ));
    root.add(box(0.012, 0.018, innerD - 0.06, 'champagneMetal', sx * (width / 2 - wallT - 0.007), upperY - 0.009, sideZ, { cast: false }));
  }

  // 3. 嵌入式间接暖光灯槽吊顶（哑光白外框 + 微凹柔光漫射亚克力灯盘）
  root.add(box(width, 0.06, depth, 'whiteGloss', 0, 2.282, 0));
  root.add(box(innerW - 0.10, 0.022, innerD - 0.12, 'champagneMetal', 0, 2.258, 0.01, { cast: false }));
  root.add(box(innerW - 0.18, 0.014, innerD - 0.20, new THREE.MeshStandardMaterial({
    color: 0xfffaf0,
    emissive: 0xffefd2,
    emissiveIntensity: 1.05,
    roughness: 0.75,
  }), 0, 2.250, 0.01, { cast: false }));

  // 4. 适老环绕式拉丝不锈钢扶手（左壁 + 后壁，配金属支座离墙安装）
  const railH = 0.90;
  const leftHandrail = cylinder(0.018, 0.018, innerD - 0.28, 'metal', 0, 0, 0, 10);
  leftHandrail.rotation.x = Math.PI / 2;
  leftHandrail.position.set(-width / 2 + wallT + 0.055, railH, sideZ);
  root.add(leftHandrail);
  for (const bz of [-0.36, 0.36]) {
    root.add(box(0.052, 0.016, 0.016, 'darkMetal', -width / 2 + wallT + 0.027, railH - 0.008, sideZ + bz, { cast: false }));
  }
  const rearHandrail = cylinder(0.018, 0.018, innerW - 0.22, 'metal', 0, 0, 0, 10);
  rearHandrail.rotation.z = Math.PI / 2;
  rearHandrail.position.set(0, railH, -depth / 2 + wallT + 0.055);
  root.add(rearHandrail);
  for (const bx of [-0.26, 0.26]) {
    root.add(box(0.016, 0.016, 0.052, 'darkMetal', bx, railH - 0.008, -depth / 2 + wallT + 0.027, { cast: false }));
  }

  // 5. 右壁内嵌轿厢操纵箱（COP：拉丝不锈钢面板 + 暗色楼层屏 + 暖白背光按钮）
  const copX = width / 2 - wallT - 0.010;
  root.add(box(0.016, 0.52, 0.14, 'metal', copX, 0.98, 0.16, { cast: false }));
  root.add(box(0.006, 0.11, 0.10, 'blackPlastic', copX - 0.010, 1.36, 0.16, { cast: false }));
  const copBtnMat = new THREE.MeshStandardMaterial({
    color: 0xfff4dd,
    emissive: 0xffd599,
    emissiveIntensity: 0.75,
    roughness: 0.35,
  });
  for (const by of [1.26, 1.19, 1.10, 1.04]) {
    root.add(box(0.006, 0.026, 0.026, copBtnMat, copX - 0.010, by, 0.16, { cast: false }));
  }

  // 6. 家用别墅折叠中分式轿门（香槟金哑光主门扇 + 细窄磨砂视窗条；开门时沿门框内折收纳，100% 留在井道内部不穿墙露边）
  const doorClearW = width - 0.06;
  const halfDoorW = doorClearW / 2;
  const makeFoldWing = (side: -1 | 1) => {
    const outerPivot = new THREE.Group();
    outerPivot.position.set(side * (doorClearW / 2), 0.09, depth / 2 - 0.020);
    outerPivot.userData.dynamic = true;
    const panelW = halfDoorW / 2;
    const doorH = 2.16;
    const doorT = 0.026;
    const slitBottom = 0.44;
    const slitTop = 1.92;
    const slitH = slitTop - slitBottom;
    // 外折页（靠近门框铰链侧）：纯哑光香槟金实板 + 底部防撞踢脚（与内折页在铰链线严密对接，零虚线缝）
    const outerPanel = new THREE.Group();
    const ox = -side * (panelW / 2);
    outerPanel.add(box(panelW, doorH, doorT, 'champagneMetal', ox, 0, 0));
    outerPanel.add(box(panelW - 0.006, 0.14, 0.005, 'darkMetal', ox, 0.004, doorT / 2 + 0.003, { cast: false }));
    outerPivot.add(outerPanel);

    // 内折页（靠近中缝侧，含细窄缎面磨砂视窗、隐形暗铰遮光轴与中缝防夹胶条）：挂在外折页内缘铰链上，开门时向内对折
    const innerPivot = new THREE.Group();
    innerPivot.position.set(-side * panelW, 0, 0);
    innerPivot.userData.dynamic = true;
    // 铰链轴暗色遮光圆柱（直径 25mm 严格藏在 26mm 门厚内，折叠开门全程封住折缝、关门零闪烁）
    const hingePin = cylinder(0.0125, 0.0125, doorH - 0.004, 'darkMetal', 0, 0.002, 0, 12);
    hingePin.castShadow = false;
    innerPivot.add(hingePin);
    const innerStart = 0;
    const innerEnd = panelW - 0.0015;
    const innerW = innerEnd - innerStart;
    const ix = -side * ((innerStart + innerEnd) / 2);
    const stileW = 0.050;
    const slitW = Math.max(0.06, innerW - stileW * 2);
    innerPivot.add(box(innerW, slitBottom, doorT, 'champagneMetal', ix, 0, 0));
    innerPivot.add(box(innerW, doorH - slitTop, doorT, 'champagneMetal', ix, slitTop, 0));
    innerPivot.add(box(stileW, slitH, doorT, 'champagneMetal', -side * (innerStart + stileW / 2), slitBottom, 0));
    innerPivot.add(box(stileW, slitH, doorT, 'champagneMetal', -side * (innerEnd - stileW / 2), slitBottom, 0));
    // 磨砂玻璃条向四边门框内部嵌入 4mm（厚 12mm < 门厚 26mm），彻底消除视窗边缘细光缝且零共面
    innerPivot.add(box(slitW + 0.008, slitH + 0.008, 0.012, 'frostedGlass', ix, slitBottom - 0.004, 0, { cast: false }));
    // 底部防撞踢脚退止于中缝防夹胶条外侧 0.5mm，零重叠
    const kickStart = innerStart + 0.003;
    const kickEnd = panelW - 0.007;
    innerPivot.add(box(kickEnd - kickStart, 0.14, 0.005, 'darkMetal', -side * ((kickStart + kickEnd) / 2), 0.004, doorT / 2 + 0.003, { cast: false }));
    // 中缝 6mm 纤细防夹胶条（外沿停在距中线 0.5mm 处，零共面闪烁）
    innerPivot.add(box(0.006, doorH, doorT + 0.002, 'darkMetal', -side * (panelW - 0.0035), 0, 0, { cast: false }));
    // 左门背侧加设 18mm 宽中缝遮光搭边（严格位于轿厢内侧 z=-0.018m，距右门背面留 1mm 净距，关门 100% 不漏光、开门随左门内折无干涉）
    if (side === -1) {
      innerPivot.add(box(0.018, doorH, 0.006, 'darkMetal', -side * panelW, 0, -doorT / 2 - 0.005, { cast: false }));
    }
    outerPivot.add(innerPivot);

    return { outerPivot, innerPivot };
  };
  const doorLeft = makeFoldWing(-1);
  const doorRight = makeFoldWing(1);
  root.add(doorLeft.outerPivot, doorRight.outerPivot);

  const info: ModuleInfo = {
    name: config.name,
    category: config.info?.category ?? '适老无障碍 / 安全',
    room: config.room,
    status: 'normal',
    func: config.info?.func ?? '可容纳轮椅；配紧急呼叫、断电自动平层；火灾时停止使用，疏散走楼梯',
    maintain: config.info?.maintain ?? '年检：2026-04 合格；下次维保 2026-10',
    data: {
      所在楼层: floorByIndex.get(initialFloor)!.label,
      运行状态: '待机',
      年检: '合格',
      ...config.info?.data,
    },
  };
  info.deviceId = config.id;
  root.userData.deviceId = config.id;
  root.userData.info = info;

  let currentY = floorByIndex.get(initialFloor)!.y;
  let targetFloor = initialFloor;
  let doorOpen = 0;
  let doorTarget = 0;
  let moving = false;
  let status: DeviceStatus = 'normal';
  let fireRecall = false;
  let onArrive: (() => void) | undefined;
  let arrivalTimer: ReturnType<typeof setTimeout> | undefined;
  let doorCloseTimer: ReturnType<typeof setTimeout> | undefined;
  let module: SceneModule;

  const clearTimers = () => {
    if (arrivalTimer !== undefined) clearTimeout(arrivalTimer);
    if (doorCloseTimer !== undefined) clearTimeout(doorCloseTimer);
    arrivalTimer = undefined;
    doorCloseTimer = undefined;
  };
  const travel = (floor: number, callback?: () => void) => {
    clearTimers();
    targetFloor = floor;
    onArrive = callback;
    doorTarget = 0;
    moving = true;
  };
  const call = (floor: number, callback?: () => void): boolean => {
    if (module.disposed || fireRecall || status !== 'normal' || !floorByIndex.has(floor)) return false;
    travel(floor, callback);
    return true;
  };
  const getCurrentFloor = () => config.floors.reduce((closest, floor) =>
    Math.abs(floor.y - currentY) < Math.abs(closest.y - currentY) ? floor : closest,
  config.floors[0]).index;

  // 故障就近平层。复位必须同时撤销原行程、门控定时器及到站回调。
  const park = (floor: number) => {
    clearTimers();
    onArrive = undefined;
    moving = false;
    targetFloor = floor;
    currentY = floorByIndex.get(floor)!.y;
    doorOpen = doorTarget = 0;
    update(0);
  };
  const effectiveStatus = (): DeviceStatus => fireRecall && status === 'normal' ? 'warning' : status;
  const elevatorCapability: ElevatorCapability = {
    call,
    setFireRecall(active) {
      if (active === fireRecall || module.disposed) return;
      fireRecall = active;
      info.status = effectiveStatus();
      if (active && status === 'normal') travel(initialFloor);
    },
    reset() {
      fireRecall = false;
      info.status = status = 'normal';
      park(initialFloor);
    },
    getCurrentFloor,
    isMoving: () => moving,
    getFloors: () => config.floors.map(({ index, label }) => ({ index, label })),
    getCarY: () => currentY,
    getDoorOpen: () => doorOpen,
  };
  const deviceStatus: DeviceStatusCapability = {
    getStatus: effectiveStatus,
    setStatus(value) {
      status = value;
      info.status = effectiveStatus();
      if (status !== 'normal') park(getCurrentFloor());
      else if (fireRecall) travel(initialFloor);
    },
  };
  info.controls = config.floors.map((floor) => ({
    type: 'button',
    label: `呼叫到${floor.label}`,
    isDisabled: () => effectiveStatus() !== 'normal',
    onClick: () => call(floor.index),
  }));

  const update = (dt: number) => {
    if (moving && doorOpen <= 0.01) {
      const targetY = floorByIndex.get(targetFloor)!.y;
      const distance = targetY - currentY;
      currentY += Math.sign(distance) * Math.min(Math.abs(distance), dt * travelSpeed);
      if (Math.abs(targetY - currentY) < 1e-3) {
        currentY = targetY;
        moving = false;
        doorTarget = 1;
        const callback = onArrive;
        onArrive = undefined;
        if (callback) arrivalTimer = setTimeout(callback, arrivalDelayMs);
        doorCloseTimer = setTimeout(() => {
          if (!module.disposed && !moving) doorTarget = 0;
        }, autoCloseDelayMs);
      }
    }
    doorOpen += Math.sign(doorTarget - doorOpen)
      * Math.min(Math.abs(doorTarget - doorOpen), dt * doorSpeed);
    // 中分内折轿门：外折页向轿厢内侧旋折 84°，内折页反向折回 168° 贴合侧壁，零越界露边
    const foldAngle = doorOpen * (Math.PI * 0.465);
    doorLeft.outerPivot.rotation.y = foldAngle;
    doorLeft.innerPivot.rotation.y = -foldAngle * 2;
    doorRight.outerPivot.rotation.y = -foldAngle;
    doorRight.innerPivot.rotation.y = foldAngle * 2;
    root.position.y = currentY + floorOffset;
    const floor = floorByIndex.get(getCurrentFloor())!;
    const motion = status === 'fault' ? '故障停梯' : fireRecall ? (moving ? '消防迫降' : '消防停用') : moving
      ? (floorByIndex.get(targetFloor)!.y > currentY ? '上行' : '下行')
      : '待机';
    module.mergeInfoData({ 所在楼层: floor.label, 运行状态: motion });
  };

  module = new SceneModule({
    id: config.id,
    kind: 'device',
    root,
    info,
    update,
    dispose: clearTimers,
    disposeResources: true,
    capabilities: [
      [MODULE_CAPABILITY.deviceKind, config.kind],
      [MODULE_CAPABILITY.deviceStatus, deviceStatus],
      [DEVICE_CAPABILITY.elevator, elevatorCapability],
    ],
  });
  return module;
}

export function houseElevatorDefinition(): SceneModuleDefinition<HouseElevatorConfig> {
  return {
    id: 'house-elevator',
    kind: 'device',
    create: (_context, config) => createHouseElevator(config),
  };
}
