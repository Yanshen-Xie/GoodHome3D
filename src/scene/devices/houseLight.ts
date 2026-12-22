import * as THREE from 'three';
import { box, cylinder, sectionPlane, uniqueMat } from '../common.js';
import type { LightPool } from '../../systems/lightPool.js';
import {
  DEVICE_CAPABILITY,
  MODULE_CAPABILITY,
} from '../../modules/contracts';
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

export type HouseLightSide = '-x' | '+x' | '-z' | '+z';

export interface HouseLightCoveBounds {
  readonly x0: number;
  readonly x1: number;
  readonly z0: number;
  readonly z1: number;
  /** 敞开无墙的房间边（不缩进半墙厚，改作空间界定轻薄边吊梁） */
  readonly openSides?: readonly HouseLightSide[];
}

interface HouseLightConfigBase {
  readonly kind: 'light';
  readonly id: string;
  readonly room: string;
  readonly name: string;
  readonly floor: number;
  /** World-space x and z for the ceiling fixture. */
  readonly position: readonly [number, number];
  /** 嵌入式深杯防眩筒灯阵列：[worldX, worldZ, optionalLocalOffsetY]（跟随主灯开关与色温亮度联动，不增 PointLight） */
  readonly downlights?: readonly (readonly [number, number, number?])[];
  readonly initialOn?: boolean;
  readonly initialBrightness?: number;
  readonly initialColorTemperature?: number;
}

export type HouseLightConfig = HouseLightConfigBase & (
  | { readonly fixture: 'ceiling'; readonly radius?: number }
  | { readonly fixture: 'panel'; readonly panelSize?: readonly [number, number] }
  | { readonly fixture: 'pendant'; readonly pendantDrop?: number; readonly pendantStyle?: 'linear' | 'cluster'; readonly canopyOffsetY?: number }
  | { readonly fixture: 'cove'; readonly coveBounds: HouseLightCoveBounds; readonly radius?: number }
);

/** The factory receives only the services needed by a single house light. */
export interface HouseLightFactoryContext {
  readonly lightPool: LightPool;
  readonly ceilingY: (floor: number) => number;
}

function validateConfig(config: HouseLightConfig): void {
  if (config.kind !== 'light') throw new Error('House light factory requires kind "light": ' + config.id);
  if (!config.id.trim()) throw new Error('House light id must not be empty');
  if (!Number.isInteger(config.floor) || config.floor < 0) {
    throw new Error('House light floor must be a non-negative integer: ' + config.id);
  }
  if (!config.name.trim() || !config.room.trim()) {
    throw new Error('House light name and room are required: ' + config.id);
  }
  if (!config.position.every(Number.isFinite)) {
    throw new Error('House light position must contain finite coordinates: ' + config.id);
  }
  if (config.initialBrightness !== undefined
      && (!Number.isFinite(config.initialBrightness) || config.initialBrightness < 0.1 || config.initialBrightness > 1)) {
    throw new Error('House light brightness must be between 0.1 and 1: ' + config.id);
  }
  if (config.initialColorTemperature !== undefined
      && (!Number.isFinite(config.initialColorTemperature) || config.initialColorTemperature < 2700 || config.initialColorTemperature > 6500)) {
    throw new Error('House light color temperature must be between 2700 K and 6500 K: ' + config.id);
  }
  if (config.fixture === 'pendant' && config.pendantDrop !== undefined
      && (!Number.isFinite(config.pendantDrop) || config.pendantDrop <= 0)) {
    throw new Error('Pendant drop must be a positive number: ' + config.id);
  }
  if (config.fixture === 'pendant' && config.canopyOffsetY !== undefined
      && (!Number.isFinite(config.canopyOffsetY) || config.canopyOffsetY > 0)) {
    throw new Error('Pendant canopyOffsetY must be a non-positive finite number: ' + config.id);
  }
  if (config.fixture === 'panel' && config.panelSize !== undefined
      && (!config.panelSize.every(Number.isFinite) || config.panelSize[0] <= 0 || config.panelSize[1] <= 0)) {
    throw new Error('Panel light size must be positive finite numbers: ' + config.id);
  }
  if (config.fixture === 'cove') {
    const { x0, x1, z0, z1 } = config.coveBounds;
    if (![x0, x1, z0, z1].every(Number.isFinite) || x1 <= x0 || z1 <= z0) {
      throw new Error('Cove light requires valid room bounds: ' + config.id);
    }
  }
}

/** Create one independently mountable and controllable light module from typed config. */
export function createHouseLight(
  context: HouseLightFactoryContext,
  config: HouseLightConfig,
): SceneModule {
  validateConfig(config);
  const [x, z] = config.position;
  const ceilingY = context.ceilingY(config.floor);
  if (!Number.isFinite(ceilingY)) throw new Error('Invalid ceiling height for light: ' + config.id);

  const root = new THREE.Group();
  root.name = config.id;
  root.position.set(x, ceilingY, z);

  const shade = uniqueMat({ color: 0xf9f7f2, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.42 });

  /** 双层超薄精装吸顶灯（顶部暗缝悬浮颈 + 香槟金与深炭双环金属细框 + 柔光双阶面罩，总厚约 5.2cm） */
  const addSlimCeilingFixture = (outerR: number) => {
    const neck = cylinder(outerR * 0.84, outerR * 0.84, 0.012, 'darkMetal', 0, -0.018, 0, 32);
    const upperRim = cylinder(outerR, outerR, 0.022, 'champagneMetal', 0, -0.040, 0, 36);
    const upperGlow = cylinder(outerR * 0.94, outerR * 0.94, 0.008, shade, 0, -0.044, 0, 36);
    const stepGroove = cylinder(outerR * 0.78, outerR * 0.78, 0.008, 'darkMetal', 0, -0.048, 0, 32);
    const lowerRim = cylinder(outerR * 0.74, outerR * 0.74, 0.014, 'champagneMetal', 0, -0.056, 0, 32);
    const lowerDiff = cylinder(outerR * 0.69, outerR * 0.69, 0.010, shade, 0, -0.059, 0, 32);
    for (const m of [neck, upperRim, upperGlow, stepGroove, lowerRim, lowerDiff]) m.castShadow = false;
    root.add(neck, upperRim, upperGlow, stepGroove, lowerRim, lowerDiff);
  };

  /** 嵌入式深杯防眩筒灯（超窄哑光面环 + 内缩黑色防眩深杯 + 内陷发光 COB 透镜） */
  const addRecessedDownlight = (target: THREE.Group, lx: number, lz: number, baseY: number) => {
    const bezel = cylinder(0.054, 0.054, 0.005, 'trim', lx, baseY - 0.005, lz, 20);
    const darkRing = cylinder(0.042, 0.046, 0.010, 'blackPlastic', lx, baseY - 0.011, lz, 20);
    const cobLens = cylinder(0.028, 0.028, 0.004, shade, lx, baseY - 0.008, lz, 16);
    bezel.castShadow = darkRing.castShadow = cobLens.castShadow = false;
    target.add(bezel, darkRing, cobLens);
  };

  let sourceLocalY: number;
  if (config.fixture === 'panel') {
    // 厨卫铝扣板集成吊顶嵌入式哑光平板灯（紧贴 600mm 模数大板，总突出仅 1.6cm）
    const [pw, pd] = config.panelSize ?? [0.58, 0.30];
    root.add(
      box(pw, 0.012, pd, 'champagneMetal', 0, -0.018, 0, { cast: false }),
      box(pw - 0.022, 0.006, pd - 0.022, 'darkMetal', 0, -0.020, 0, { cast: false }),
      box(pw - 0.036, 0.008, pd - 0.036, shade, 0, -0.023, 0, { cast: false }),
    );
    sourceLocalY = -0.32;
  } else if (config.fixture === 'pendant') {
    const style = config.pendantStyle ?? (config.room === 'stair2' ? 'cluster' : 'linear');
    if (style === 'cluster') {
      // 楼梯间错落五球磨砂玻璃长吊灯（圆形深炭/香槟吸顶盘 + 5 根错落高度吊线 + 香槟金灯颈 + 奶白柔光球）
      const canopy = cylinder(0.21, 0.21, 0.024, 'darkMetal', 0, -0.030, 0, 28);
      const canopyTrim = cylinder(0.218, 0.218, 0.008, 'champagneMetal', 0, -0.034, 0, 28);
      canopy.castShadow = canopyTrim.castShadow = false;
      root.add(canopy, canopyTrim);
      const globes: readonly [number, number, number, number][] = [
        [0.00, 0.00, 0.96, 0.088],
        [0.12, -0.08, 0.62, 0.072],
        [-0.13, -0.06, 0.78, 0.076],
        [-0.08, 0.12, 0.54, 0.068],
        [0.11, 0.11, 0.86, 0.080],
      ];
      for (const [gx, gz, drop, r] of globes) {
        const wire = cylinder(0.003, 0.003, drop - r, 'darkMetal', gx, -(drop - r) - 0.024, gz, 6);
        const cap = cylinder(0.018, 0.024, 0.036, 'champagneMetal', gx, -drop + r - 0.010, gz, 12);
        const sphere = new THREE.Mesh(new THREE.SphereGeometry(r, 20, 16), shade);
        sphere.position.set(gx, -drop, gz);
        wire.castShadow = cap.castShadow = sphere.castShadow = false;
        root.add(wire, cap, sphere);
      }
      sourceLocalY = -0.92;
    } else {
      // 餐厅现代线性三头玻璃球吊灯（匹配餐桌长轴 X，拉丝深炭横梁 + 香槟金端帽 + 线性柔光底条 + 3 颗磨砂玻璃球）
      const drop = config.pendantDrop ?? 0.86;
      const barLen = 1.08;
      const canopyTopY = config.canopyOffsetY ?? -0.006;
      const canopyBarY = canopyTopY - 0.022;
      const canopyTrimY = canopyBarY - 0.006;
      root.add(
        box(0.76, 0.022, 0.064, 'darkMetal', 0, canopyBarY, 0, { cast: false }),
        box(0.77, 0.006, 0.068, 'champagneMetal', 0, canopyTrimY, 0, { cast: false }),
      );
      const wireLen = Math.max(0.08, drop + canopyTrimY);
      for (const sx of [-0.30, 0.30]) {
        const wire = cylinder(0.003, 0.003, wireLen, 'darkMetal', sx, -drop, 0, 6);
        wire.castShadow = false;
        root.add(wire);
      }
      root.add(
        box(barLen, 0.026, 0.030, 'darkMetal', 0, -drop - 0.026, 0, { cast: false }),
        box(barLen - 0.06, 0.008, 0.016, shade, 0, -drop - 0.031, 0, { cast: false }),
        box(0.016, 0.030, 0.034, 'champagneMetal', -barLen / 2 - 0.008, -drop - 0.028, 0, { cast: false }),
        box(0.016, 0.030, 0.034, 'champagneMetal', barLen / 2 + 0.008, -drop - 0.028, 0, { cast: false }),
      );
      for (const gx of [-0.34, 0, 0.34]) {
        const stem = cylinder(0.014, 0.018, 0.040, 'champagneMetal', gx, -drop - 0.066, 0, 12);
        const globe = new THREE.Mesh(new THREE.SphereGeometry(0.068, 20, 16), shade);
        globe.position.set(gx, -drop - 0.122, 0);
        stem.castShadow = globe.castShadow = false;
        root.add(stem, globe);
      }
      sourceLocalY = -drop - 0.22;
    }
  } else {
    const defaultR = config.fixture === 'cove'
      ? 0.34
      : (config.room.startsWith('hall') || config.room === 'utility' ? 0.16 : 0.24);
    addSlimCeilingFixture(config.radius ?? defaultR);
    sourceLocalY = -0.32;
  }

  let strip: THREE.MeshStandardMaterial | undefined;
  let coveGroup: THREE.Group | undefined;
  if (config.fixture === 'cove') {
    // 边吊与嵌入式筒灯整体成组（rigidDynamic 允许 mergeStatic 合批，同时在分层剖切切到本层吊顶以下时随天花板干净隐去，保留完整 8cm 造型深度）
    coveGroup = new THREE.Group();
    coveGroup.name = config.id + '-cove';
    coveGroup.userData.dynamic = true;
    coveGroup.userData.rigidDynamic = true;
    root.add(coveGroup);

    strip = uniqueMat({ color: 0xfff4e0, emissive: 0xffd596, emissiveIntensity: 0, roughness: 0.35 });
    const { x0, x1, z0, z1, openSides } = config.coveBounds;
    const open = new Set(openSides ?? []);
    // 有墙边严格退至墙体内皮（+0.098m，微嵌 2mm 防缝），敞开边对齐房间分界作轻薄界定梁
    const ix0 = x0 + (open.has('-x') ? 0.0 : 0.098);
    const ix1 = x1 - (open.has('+x') ? 0.0 : 0.098);
    const iz0 = z0 + (open.has('-z') ? 0.0 : 0.098);
    const iz1 = z1 - (open.has('+z') ? 0.0 : 0.098);
    // 浅薄现代双眼皮错层边吊（总下吊严格 8.0cm，不压层高；二层底面 6.12m > CUT[1] 6.05m 零剖切闪烁）
    const totalDrop = 0.080;
    const soffitH = totalDrop - 0.008; // 0.072m，顶在 -0.008m，底在 -0.080m
    const soffitW = 0.28;              // 主边吊宽（供嵌入式防眩筒灯居中排布）
    const troughW = 0.064;             // 内退回光槽宽
    const lipT = 0.018;                // 内沿垂直遮光挡板厚（彻底遮住 LED 灯带不直露）
    const stepT = 0.014;               // 双眼皮外沿二阶错层石膏板厚

    const addBoxRel = (w: number, h: number, d: number, m: string | THREE.Material, cx: number, yBot: number, cz: number) => {
      if (w < 0.005 || h < 0.005 || d < 0.005) return;
      coveGroup!.add(box(w, h, d, m, cx - x, yBot, cz - z, { cast: false }));
    };

    const spanX = ix1 - ix0;
    const spanZ = iz1 - iz0;
    const midX = (ix0 + ix1) / 2;
    const midZ = (iz0 + iz1) / 2;

    // 1. 主边吊外环（南北通长、东西退止于内侧，四角零共面）
    addBoxRel(spanX, soffitH, soffitW, 'ceiling', midX, -totalDrop, iz0 + soffitW / 2);
    addBoxRel(spanX, soffitH, soffitW, 'ceiling', midX, -totalDrop, iz1 - soffitW / 2);
    addBoxRel(soffitW, soffitH, spanZ - soffitW * 2, 'ceiling', ix0 + soffitW / 2, -totalDrop, midZ);
    addBoxRel(soffitW, soffitH, spanZ - soffitW * 2, 'ceiling', ix1 - soffitW / 2, -totalDrop, midZ);

    // 2. 回光槽底托板（自边吊内缘再向内挑出 troughW=6.4cm，底面与边吊齐平 -0.080m）
    const tx0 = ix0 + soffitW, tx1 = ix1 - soffitW;
    const tz0 = iz0 + soffitW, tz1 = iz1 - soffitW;
    const trayH = 0.014;
    addBoxRel(tx1 - tx0, trayH, troughW, 'ceiling', midX, -totalDrop, tz0 + troughW / 2);
    addBoxRel(tx1 - tx0, trayH, troughW, 'ceiling', midX, -totalDrop, tz1 - troughW / 2);
    addBoxRel(troughW, trayH, tz1 - tz0 - troughW * 2, 'ceiling', tx0 + troughW / 2, -totalDrop, midZ);
    addBoxRel(troughW, trayH, tz1 - tz0 - troughW * 2, 'ceiling', tx1 - troughW / 2, -totalDrop, midZ);

    // 3. 遮光挡板（位于回光槽最内沿向上竖立 3.0cm，平视与斜视完全遮挡 LED 灯带）
    const lx0 = tx0 + troughW - lipT, lx1 = tx1 - troughW + lipT;
    const lz0 = tz0 + troughW - lipT, lz1 = tz1 - troughW + lipT;
    const lipBot = -totalDrop + trayH; // -0.066m
    const lipH = 0.030;                // 顶在 -0.036m，与顶面留 3.0cm 均匀出光口
    addBoxRel(lx1 - lx0, lipH, lipT, 'ceiling', midX, lipBot, lz0 + lipT / 2);
    addBoxRel(lx1 - lx0, lipH, lipT, 'ceiling', midX, lipBot, lz1 - lipT / 2);
    addBoxRel(lipT, lipH, lz1 - lz0 - lipT * 2, 'ceiling', lx0 + lipT / 2, lipBot, midZ);
    addBoxRel(lipT, lipH, lz1 - lz0 - lipT * 2, 'ceiling', lx1 - lipT / 2, lipBot, midZ);

    // 4. 双眼皮错层二阶装饰叠级 + 极细 6mm 深灰阴影缝（立于遮光挡板外侧，层次干净克制）
    const gx0 = lx0 + lipT, gx1 = lx1 - lipT;
    const gz0 = lz0 + lipT, gz1 = lz1 - lipT;
    const grooveH = 0.007;
    addBoxRel(gx1 - gx0, grooveH, 0.008, 'darkMetal', midX, -0.064, gz0 + 0.004);
    addBoxRel(gx1 - gx0, grooveH, 0.008, 'darkMetal', midX, -0.064, gz1 - 0.004);
    addBoxRel(0.008, grooveH, gz1 - gz0 - 0.016, 'darkMetal', gx0 + 0.004, -0.064, midZ);
    addBoxRel(0.008, grooveH, gz1 - gz0 - 0.016, 'darkMetal', gx1 - 0.004, -0.064, midZ);

    const sx0 = gx0, sx1 = gx1, sz0 = gz0, sz1 = gz1;
    addBoxRel(sx1 - sx0, 0.022, stepT, 'ceiling', midX, -0.056, sz0 + stepT / 2);
    addBoxRel(sx1 - sx0, 0.022, stepT, 'ceiling', midX, -0.056, sz1 - stepT / 2);
    addBoxRel(stepT, 0.022, sz1 - sz0 - stepT * 2, 'ceiling', sx0 + stepT / 2, -0.056, midZ);
    addBoxRel(stepT, 0.022, sz1 - sz0 - stepT * 2, 'ceiling', sx1 - stepT / 2, -0.056, midZ);

    // 5. 内藏 LED 回光灯带（严格藏在回光槽底托板之上、遮光挡板之后，只向上洗亮顶面不直接外露）
    const ledW = 0.018;
    const ledOff = 0.022;
    const ledX0 = tx0 + ledOff, ledX1 = tx1 - ledOff;
    const ledZ0 = tz0 + ledOff, ledZ1 = tz1 - ledOff;
    addBoxRel(ledX1 - ledX0, 0.008, ledW, strip, midX, lipBot + 0.002, ledZ0 + ledW / 2);
    addBoxRel(ledX1 - ledX0, 0.008, ledW, strip, midX, lipBot + 0.002, ledZ1 - ledW / 2);
    addBoxRel(ledW, 0.008, ledZ1 - ledZ0 - ledW * 2, strip, ledX0 + ledW / 2, lipBot + 0.002, midZ);
    addBoxRel(ledW, 0.008, ledZ1 - ledZ0 - ledW * 2, strip, ledX1 - ledW / 2, lipBot + 0.002, midZ);
  }

  // 嵌入式深杯防眩筒灯阵列（自动随主灯开关/亮度/色温联动，零新增点光源）
  if (config.downlights?.length) {
    const downlightTarget = coveGroup ?? root;
    const defaultBaseY = config.fixture === 'cove' ? -0.080 : -0.006;
    for (const [dx, dz, customY] of config.downlights) {
      addRecessedDownlight(downlightTarget, dx - x, dz - z, customY ?? defaultBaseY);
    }
  }

  const lamp = context.lightPool.add({
    position: new THREE.Vector3(x, ceilingY + sourceLocalY, z),
    distance: config.room.startsWith('hall') ? 7 : 9,
  });
  const info: ModuleInfo = {
    name: config.name,
    category: '智能照明',
    room: config.room,
    floor: config.floor,
    status: 'normal',
    func: '可调亮度与色温（2700K 暖光 ~ 6500K 冷光），支持人体感应自动开关和场景联动'
      + (config.fixture === 'cove' ? '；吊顶灯槽内嵌 LED 灯带，提供柔和的间接照明' : ''),
    data: {
      状态: config.initialOn ? '开' : '关',
      亮度: Math.round((config.initialBrightness ?? 0.8) * 100) + '%',
      色温: (config.initialColorTemperature ?? 4000) + ' K',
    },
  };
  info.deviceId = config.id;
  root.userData.info = info;
  root.userData.deviceId = config.id;

  let on = config.initialOn ?? false;
  let brightness = config.initialBrightness ?? 0.8;
  let colorTemperature = config.initialColorTemperature ?? 4000;
  let status: DeviceStatus = 'normal';
  let module: SceneModule;
  const applyVisualState = () => {
    const color = kelvinToColor(colorTemperature);
    lamp.color.copy(color);
    lamp.intensity = on
      ? brightness * (config.room === 'living' || config.room === 'family' ? 26 : config.room.startsWith('hall') ? 10 : 16)
      : 0;
    shade.emissive.copy(color);
    shade.emissiveIntensity = on ? 0.6 + brightness * 2 : 0;
    if (strip) {
      strip.emissive.copy(color);
      strip.emissiveIntensity = on ? 0.45 + brightness * 2.1 : 0;
    }
    module.mergeInfoData({
      状态: on ? '开' : '关',
      亮度: Math.round(brightness * 100) + '%',
      色温: colorTemperature + ' K',
    });
  };
  const setOn = (value: boolean) => {
    on = value;
    applyVisualState();
  };
  const setBrightness = (value: number) => {
    brightness = THREE.MathUtils.clamp(value, 0.1, 1);
    applyVisualState();
  };
  const setColorTemperature = (value: number) => {
    colorTemperature = THREE.MathUtils.clamp(value, 2700, 6500);
    applyVisualState();
  };
  const control: BooleanControlCapability = {
    getState: () => on,
    setState: setOn,
  };
  const power: PowerCapability = {
    isOn: () => on,
    setOn,
  };
  const lighting: LightingCapability = {
    ...power,
    getBrightness: () => brightness,
    setBrightness,
    getColorTemperature: () => colorTemperature,
    setColorTemperature,
    getSourcePosition: () => lamp.position.clone(),
    getSourceColor: () => lamp.color.clone(),
  };
  const deviceStatus: DeviceStatusCapability = {
    getStatus: () => status,
    setStatus(value) {
      status = value;
      info.status = value;
    },
  };
  info.controls = [
    { type: 'toggle', label: '开关', get: () => on, set: (value: boolean) => setOn(value) },
    { type: 'range', label: '亮度', min: 0.1, max: 1, step: 0.05, get: () => brightness, set: (value: number) => setBrightness(value) },
    { type: 'range', label: '色温 (K)', min: 2700, max: 6500, step: 100, get: () => colorTemperature, set: (value: number) => setColorTemperature(value) },
  ];

  const localSourcePosition = new THREE.Vector3(0, sourceLocalY, 0);
  const worldSourcePosition = new THREE.Vector3();
  const updateSourcePosition = () => {
    root.updateWorldMatrix(true, false);
    worldSourcePosition.copy(localSourcePosition);
    root.localToWorld(worldSourcePosition);
    lamp.position.copy(worldSourcePosition);
    if (coveGroup) {
      coveGroup.visible = sectionPlane.constant > ceilingY - 0.01;
    }
  };
  module = new SceneModule({
    id: config.id,
    kind: 'device',
    root,
    info,
    update: updateSourcePosition,
    dispose: () => { context.lightPool.remove(lamp); },
    disposeResources: true,
    capabilities: [
      [MODULE_CAPABILITY.control, control],
      [MODULE_CAPABILITY.deviceKind, config.kind],
      [MODULE_CAPABILITY.deviceStatus, deviceStatus],
      [DEVICE_CAPABILITY.power, power],
      [DEVICE_CAPABILITY.lighting, lighting],
    ],
  });
  applyVisualState();
  updateSourcePosition();
  return module;
}

/** Adapter for the shared module catalog, with the light-pool service bound at registration time. */
export function houseLightDefinition(
  factoryContext: HouseLightFactoryContext,
): SceneModuleDefinition<HouseLightConfig> {
  return {
    id: 'house-light',
    kind: 'device',
    create: (_context, config) => createHouseLight(factoryContext, config),
  };
}
