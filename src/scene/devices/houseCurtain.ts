import * as THREE from 'three';
import { box, mat } from '../common.js';
import { DEVICE_CAPABILITY, MODULE_CAPABILITY } from '../../modules/contracts';
import type {
  BooleanControlCapability,
  CurtainCapability,
  DeviceStatus,
  DeviceStatusCapability,
  ModuleInfo,
  SceneModuleDefinition,
} from '../../modules/contracts';
import { SceneModule } from '../../modules/runtime.js';

export interface HouseCurtainConfig {
  readonly kind: 'curtain';
  readonly id: string;
  readonly room: string;
  readonly name: string;
  readonly floor: number;
  readonly wallZ: number;
  readonly span: readonly [number, number];
  readonly wallRotationY?: number;
  readonly initialOpenRatio?: number;
}

export interface HouseCurtainFactoryContext {
  readonly floorY: (floor: number) => number;
}

export function createHouseCurtain(
  context: HouseCurtainFactoryContext,
  config: HouseCurtainConfig,
): SceneModule {
  if (config.kind !== 'curtain') throw new Error('Curtain factory requires kind "curtain": ' + config.id);
  if (!config.id.trim() || !config.name.trim() || !config.room.trim()) {
    throw new Error('Curtain id, name and room are required');
  }
  const wallZ = config.wallZ;
  const [spanStart, spanEnd] = config.span;
  if (![wallZ, spanStart, spanEnd].every(Number.isFinite) || spanEnd <= spanStart) {
    throw new Error('Curtain position and span are invalid: ' + config.id);
  }
  const ceilingY = context.floorY(config.floor);
  if (!Number.isFinite(ceilingY)) throw new Error('Curtain floor height is invalid: ' + config.id);

  const width = spanEnd - spanStart + 0.4;
  const height = 2.65;
  const root = new THREE.Group();
  root.name = config.id;
  root.position.set((spanStart + spanEnd) / 2, ceilingY + 0.02, wallZ);
  root.rotation.y = config.wallRotationY ?? (wallZ > 0 ? Math.PI : 0);
  const holders: THREE.Group[] = [];
  const fabric = mat('curtain');
  for (const side of [-1, 1]) {
    // 柔和多频正弦波垂坠褶皱（36×6 细分：顶部沿滑轨收紧成规整打褶，中下部微垂顺滑展开）
    const panelW = width / 2;
    const geometry = new THREE.PlaneGeometry(panelW, height, 36, 6);
    const positions = geometry.attributes.position;
    for (let i = 0; i < positions.count; i++) {
      const px = positions.getX(i);
      const py = positions.getY(i); // -height/2（底边）到 +height/2（顶边）
      const vNorm = (py + height / 2) / height; // 0=下摆, 1=顶部滑轨
      const drapeAmp = THREE.MathUtils.lerp(0.044, 0.024, vNorm * vNorm);
      const primary = Math.sin(px * 22 + side * 0.6) * drapeAmp;
      const harmonic = Math.sin(px * 44 + 1.1) * drapeAmp * 0.22;
      // 垂向柔和下坠鼓弧（底边略外展，避免纸片直板感）
      const billow = Math.sin((1 - vNorm) * Math.PI * 0.85) * 0.012;
      positions.setZ(i, primary + harmonic + billow);
    }
    geometry.computeVertexNormals();
    geometry.translate(-side * panelW / 2, height / 2, 0);
    const pivot = new THREE.Group();
    pivot.position.x = side * width / 2;
    pivot.userData.dynamic = true;
    const holder = new THREE.Group();
    const panel = new THREE.Mesh(geometry, fabric);
    panel.castShadow = true;
    panel.receiveShadow = true;
    holder.add(panel);
    pivot.add(holder);
    root.add(pivot);
    holders.push(holder);
  }
  // 窗帘滑轨、两端装饰端盖与托架
  root.add(box(width + 0.14, 0.036, 0.055, 'darkMetal', 0, height + 0.018, 0));
  for (const endSide of [-1, 1]) {
    root.add(box(0.035, 0.055, 0.072, 'metal', endSide * (width / 2 + 0.085), height + 0.008, 0, { cast: false }));
  }

  const info: ModuleInfo = {
    name: config.name,
    category: '智能家居',
    room: config.room,
    floor: config.floor,
    status: 'normal',
    func: '电动窗帘，可按场景自动开合；遮光面料，隔热降噪',
    data: { 开合度: '100%' },
  };
  info.deviceId = config.id;
  root.userData.deviceId = config.id;
  root.userData.info = info;
  let openRatio = config.initialOpenRatio ?? 1;
  let targetRatio = openRatio;
  let status: DeviceStatus = 'normal';
  let module: SceneModule;
  const setOpenRatio = (ratio: number) => {
    targetRatio = THREE.MathUtils.clamp(ratio, 0, 1);
  };
  const update = (dt: number) => {
    openRatio += Math.sign(targetRatio - openRatio)
      * Math.min(Math.abs(targetRatio - openRatio), dt * 0.8);
    for (const holder of holders) holder.scale.x = 1 - 0.8 * openRatio;
    module.mergeInfoData({ 开合度: Math.round(openRatio * 100) + '%' });
  };
  const curtain: CurtainCapability = {
    getOpenRatio: () => openRatio,
    setOpenRatio,
  };
  const control: BooleanControlCapability = {
    getState: () => targetRatio > 0.5,
    setState: (isOpen) => setOpenRatio(isOpen ? 1 : 0),
  };
  const deviceStatus: DeviceStatusCapability = {
    getStatus: () => status,
    setStatus(value) { status = value; info.status = value; },
  };
  info.controls = [
    { type: 'toggle', label: '打开', get: () => targetRatio > 0.5, set: (value: boolean) => setOpenRatio(value ? 1 : 0) },
  ];
  module = new SceneModule({
    id: config.id,
    kind: 'device',
    root,
    info,
    update,
    disposeResources: true,
    capabilities: [
      [MODULE_CAPABILITY.control, control],
      [MODULE_CAPABILITY.deviceKind, config.kind],
      [MODULE_CAPABILITY.deviceStatus, deviceStatus],
      [DEVICE_CAPABILITY.curtain, curtain],
    ],
  });
  update(10);
  return module;
}

export function houseCurtainDefinition(
  factoryContext: HouseCurtainFactoryContext,
): SceneModuleDefinition<HouseCurtainConfig> {
  return {
    id: 'house-curtain',
    kind: 'device',
    create: (_context, config) => createHouseCurtain(factoryContext, config),
  };
}
