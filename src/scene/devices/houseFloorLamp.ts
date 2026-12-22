import * as THREE from 'three';
import { cylinder } from '../common.js';
import { DEVICE_CAPABILITY, MODULE_CAPABILITY } from '../../modules/contracts';
import type {
  BooleanControlCapability,
  DeviceStatus,
  DeviceStatusCapability,
  LightingCapability,
  ModuleInfo,
  PowerCapability,
  SceneModuleDefinition,
} from '../../modules/contracts';
import { SceneModule } from '../../modules/runtime.js';
import { kelvinToColor } from './deviceVisuals.js';

export interface HouseFloorLampConfig {
  readonly kind: 'light';
  readonly id: string;
  readonly room: string;
  readonly floor: number;
  readonly name: string;
  readonly position: readonly [number, number, number];
  readonly initialOn?: boolean;
  readonly initialBrightness?: number;
  readonly initialColorTemperature?: number;
}

export function createHouseFloorLamp(config: HouseFloorLampConfig): SceneModule {
  if (config.kind !== 'light') throw new Error('Floor lamp factory requires kind "light": ' + config.id);
  if (!config.id.trim() || !config.name.trim() || !config.room.trim()) {
    throw new Error('Floor lamp id, name and room are required');
  }
  if (!config.position.every(Number.isFinite)) throw new Error('Floor lamp position must be finite: ' + config.id);
  const initialBrightness = config.initialBrightness ?? 1;
  const initialColorTemperature = config.initialColorTemperature ?? 3000;
  if (initialBrightness < 0.1 || initialBrightness > 1 || !Number.isFinite(initialBrightness)) {
    throw new Error('Floor lamp brightness must be between 0.1 and 1: ' + config.id);
  }
  if (initialColorTemperature < 2700 || initialColorTemperature > 6500 || !Number.isFinite(initialColorTemperature)) {
    throw new Error('Floor lamp color temperature must be between 2700 K and 6500 K: ' + config.id);
  }

  const root = new THREE.Group();
  root.name = config.id;
  root.position.set(...config.position);
  const marbleBase = new THREE.MeshStandardMaterial({ color: 0x262524, roughness: 0.24, metalness: 0.1 });
  const brassStem = new THREE.MeshStandardMaterial({ color: 0xc29c59, roughness: 0.28, metalness: 0.9 });
  const shade = new THREE.MeshStandardMaterial({
    color: 0xf4ecdd,
    emissive: kelvinToColor(initialColorTemperature),
    emissiveIntensity: 0,
    roughness: 0.9,
    side: THREE.DoubleSide,
  });
  const bulbMat = new THREE.MeshStandardMaterial({
    color: 0xfffaf0,
    emissive: kelvinToColor(initialColorTemperature),
    emissiveIntensity: 0,
    roughness: 0.2,
  });
  // 厚实圆润黑金大理石底座 + 拉丝黄铜立柱 + 轻微悬挑弧形吊臂 + 柔和百褶鼓形亚麻灯罩 + 内部可见暖灯泡
  const armCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 1.28, 0),
    new THREE.Vector3(0.03, 1.56, 0.04),
    new THREE.Vector3(0.14, 1.66, 0.14),
    new THREE.Vector3(0.22, 1.60, 0.22),
  ]);
  const armMesh = new THREE.Mesh(new THREE.TubeGeometry(armCurve, 16, 0.011, 10, false), brassStem);
  armMesh.castShadow = true;
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.036, 14, 10), bulbMat);
  bulb.position.set(0.22, 1.48, 0.22);
  const topTrim = new THREE.Mesh(new THREE.TorusGeometry(0.165, 0.006, 8, 28), brassStem);
  topTrim.rotation.x = Math.PI / 2;
  topTrim.position.set(0.22, 1.58, 0.22);
  const botTrim = new THREE.Mesh(new THREE.TorusGeometry(0.215, 0.006, 8, 28), brassStem);
  botTrim.rotation.x = Math.PI / 2;
  botTrim.position.set(0.22, 1.35, 0.22);
  root.add(
    cylinder(0.175, 0.185, 0.048, marbleBase, 0, 0, 0, 24),
    cylinder(0.036, 0.042, 0.032, brassStem, 0, 0.048, 0, 16),
    cylinder(0.013, 0.015, 1.24, brassStem, 0, 0.075, 0, 14),
    armMesh,
    cylinder(0.022, 0.026, 0.055, brassStem, 0.22, 1.545, 0.22, 14),
    bulb,
    cylinder(0.165, 0.215, 0.23, shade, 0.22, 1.35, 0.22, 28),
    topTrim,
    botTrim,
  );

  const info: ModuleInfo = {
    name: config.name,
    category: '照明',
    room: config.room,
    floor: config.floor,
    status: 'normal',
    func: '独立阅读灯模块；可由观影 / 阅读场景控制',
    data: { 状态: config.initialOn ? '开' : '关', 亮度: Math.round(initialBrightness * 100) + '%', 色温: initialColorTemperature + ' K' },
  };
  info.deviceId = config.id;
  root.userData.deviceId = config.id;
  root.userData.info = info;
  let on = config.initialOn ?? false;
  let brightness = initialBrightness;
  let colorTemperature = initialColorTemperature;
  let status: DeviceStatus = 'normal';
  let module: SceneModule;
  const apply = () => {
    const col = kelvinToColor(colorTemperature);
    shade.emissive.copy(col);
    shade.emissiveIntensity = on ? brightness * 1.45 : 0;
    bulbMat.emissive.copy(col);
    bulbMat.emissiveIntensity = on ? brightness * 3.2 : 0;
    module.mergeInfoData({
      状态: on ? '开' : '关',
      亮度: Math.round(brightness * 100) + '%',
      色温: colorTemperature + ' K',
    });
  };
  const setOn = (value: boolean) => { on = value; apply(); };
  const setBrightness = (value: number) => {
    brightness = THREE.MathUtils.clamp(value, 0.1, 1);
    apply();
  };
  const setColorTemperature = (value: number) => {
    colorTemperature = THREE.MathUtils.clamp(value, 2700, 6500);
    apply();
  };
  const power: PowerCapability = { isOn: () => on, setOn };
  const lighting: LightingCapability = {
    ...power,
    getBrightness: () => brightness,
    setBrightness,
    getColorTemperature: () => colorTemperature,
    setColorTemperature,
    getSourcePosition: () => root.localToWorld(new THREE.Vector3(0, 1.45, 0)),
    getSourceColor: () => shade.emissive.clone(),
  };
  const control: BooleanControlCapability = { getState: () => on, setState: setOn };
  const deviceStatus: DeviceStatusCapability = {
    getStatus: () => status,
    setStatus(value) { status = value; info.status = value; },
  };
  info.controls = [
    { type: 'toggle', label: '开关', get: () => on, set: (value: boolean) => setOn(value) },
    { type: 'range', label: '亮度', min: 0.1, max: 1, step: 0.05, get: () => brightness, set: (value: number) => setBrightness(value) },
    { type: 'range', label: '色温 (K)', min: 2700, max: 6500, step: 100, get: () => colorTemperature, set: (value: number) => setColorTemperature(value) },
  ];
  module = new SceneModule({
    id: config.id,
    kind: 'device',
    root,
    info,
    disposeResources: true,
    capabilities: [
      [MODULE_CAPABILITY.control, control],
      [MODULE_CAPABILITY.deviceKind, config.kind],
      [MODULE_CAPABILITY.deviceStatus, deviceStatus],
      [DEVICE_CAPABILITY.power, power],
      [DEVICE_CAPABILITY.lighting, lighting],
    ],
  });
  apply();
  return module;
}

export function houseFloorLampDefinition(): SceneModuleDefinition<HouseFloorLampConfig> {
  return {
    id: 'house-floor-lamp',
    kind: 'device',
    create: (_context, config) => createHouseFloorLamp(config),
  };
}
