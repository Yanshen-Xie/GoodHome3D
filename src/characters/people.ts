// 居民（真人角色模型）：每个角色各自一套写实 GLB 模型，动作统一从 Mixamo 动作库重定向而来
// （站立 / 行走 / 跑步 / 坐下 / 跌倒 / 起身），沿 A* 路径在房间和楼层之间走动（上下楼梯），
// 按各自作息切换活动地点；疏散时改为跑向安全出口。
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { retargetClip } from './retarget.js';
import { LANDMARKS, floorOfY, inRoom, roomAt, type RoomAnchorX, type RoomAnchorZ } from '../scene/layout.js';
import { setInfo, sectionPlane } from '../scene/common.js';
import type { NavPoint, NavWorld } from '../systems/nav.js';
import intruderUrl from '../assets/models/intruder.glb?url';
import momUrl from '../assets/models/mom.glb?url';
import girlUrl from '../assets/models/girl.glb?url';
import grandmaUrl from '../assets/models/grandma.glb?url';
import animIdleUrl from '../assets/models/anim_idle.glb?url';
import animWalkUrl from '../assets/models/anim_walk.glb?url';
import animRunUrl from '../assets/models/anim_run.glb?url';
import animSitUrl from '../assets/models/anim_sit.glb?url';
import animFallUrl from '../assets/models/anim_fall.glb?url';
import animStandUpUrl from '../assets/models/anim_standup.glb?url';

/**
 * 重定向时的朝向修正（绕 Y 轴，弧度）。
 * 四个角色（妈妈 Ch37、女儿 Ch22、奶奶 Ch13、陌生人 Ch31）都来自同一套 Mixamo 导出流程，
 * 模型正面都朝 +z，与源骨架（妈妈）一致，所以全部填 0。
 * 以后换模型如果出现「人物倒着走」，改这一个数字即可（0 或 Math.PI）。
 */
const YAW = { girl: 0, grandma: 0, intruder: 0 };

// 每段动作在 GLB 里的动画名（由 Blender 转换脚本按文件名命名）
const ANIM_URLS = {
  idle: animIdleUrl, walk: animWalkUrl, run: animRunUrl,
  sit: animSitUrl, fall: animFallUrl, standUp: animStandUpUrl,
};

// 各人的日常活动地点：按房间相对坐标与餐椅地标推导（改户型时自动跟随）
const spot = (
  roomId: string,
  ax: RoomAnchorX,
  az: RoomAnchorZ,
  act: string,
  stay: number,
  extra?: Pick<ScheduleItem, 'sit' | 'yaw' | 'mealPrep'>,
): ScheduleItem => {
  const s = inRoom(roomId, ax, az);
  return { f: s.floor, x: s.x, z: s.z, act, stay, ...extra };
};

const MOM: readonly ScheduleItem[] = [
  spot('kitchen', { fromE: 1.3 }, { fromS: 1.45 }, '在厨房备餐', 12, { mealPrep: true }),
  spot('kitchen', { fromCX: 0 }, { fromN: 1.4 }, '在厨房准备食材', 6, { mealPrep: true }),
  { f: 0, x: LANDMARKS.diningChairs[0].x, z: LANDMARKS.diningChairs[0].z, act: '在餐厅吃饭', stay: 14, sit: true, yaw: LANDMARKS.diningChairs[0].yaw },
  spot('living', { fromW: 1.5 }, { fromCZ: -0.05 }, '在客厅看电视', 10),
  spot('utility', { fromW: 1.7 }, { fromS: 0.55 }, '在设备间洗衣服', 6),
  spot('master', { fromW: 2.2 }, { fromS: 1.6 }, '在主卧休息', 8),
  spot('family', { fromCX: 0.4 }, { fromN: 1.5 }, '在起居室看书', 8),
  spot('study', { fromW: 1.9 }, { fromS: 1.9 }, '在书房办公', 10),
  spot('elder', { fromW: 1.5 }, { fromN: 2.1 }, '在老人房陪伴老人', 6),
];
const GIRL: readonly ScheduleItem[] = [
  spot('kid', { fromW: 2.5 }, { fromN: 1.9 }, '在儿童房学习', 12),
  spot('kid', { fromW: 1.7 }, { fromS: 1.8 }, '在儿童房玩耍', 6),
  spot('family', { fromCX: 0.4 }, { fromCZ: 0.05 }, '在起居室看电视', 8),
  spot('balcony', { fromCX: 0 }, { fromN: 0.7 }, '在阳台晒太阳', 6),
  spot('bath2', { fromW: 1.3 }, { fromS: 1.5 }, '在二层卫生间洗漱', 5),
  { f: 0, x: LANDMARKS.diningChairs[1].x, z: LANDMARKS.diningChairs[1].z, act: '在餐厅吃饭', stay: 12, sit: true, yaw: LANDMARKS.diningChairs[1].yaw },
  spot('living', { fromE: 1.6 }, { fromS: 2.1 }, '在客厅玩耍', 6),
];
const GRANDMA: readonly ScheduleItem[] = [
  spot('elder', { fromW: 1.4 }, { fromN: 2.1 }, '在老人房休息', 14),
  spot('living', { fromW: 1.5 }, { fromS: 1.9 }, '在客厅看电视', 12),
  { f: 0, x: LANDMARKS.diningChairs[2].x, z: LANDMARKS.diningChairs[2].z, act: '在餐厅吃饭', stay: 16, sit: true, yaw: LANDMARKS.diningChairs[2].yaw },
  spot('bath1', { fromW: 1.6 }, { fromS: 1.0 }, '在卫生间', 5),
  spot('hall1', { fromW: 1.4 }, { fromN: 2.6 }, '在门厅散步', 4),
];

/** 换色参数：色相范围 fromHue 内的像素换成 toHue，亮度乘 light */
interface Tint { readonly fromHue: readonly [number, number]; readonly toHue: number; readonly light?: number }

/**
 * 作息表的一项：去第 f 层 (x, z) 做 act，停留 stay 秒。
 * sit=true 时到了地方改播坐姿动作（必须把 x/z 放在真实椅子坐标上，否则会坐在空气里）；
 * yaw 指定到达后的朝向（弧度），不写则沿用走路时的朝向。
 */
interface ScheduleItem {
  readonly f: number; readonly x: number; readonly z: number;
  readonly act: string; readonly stay: number;
  readonly sit?: boolean; readonly yaw?: number;
  readonly mealPrep?: boolean;
}

interface PersonOptions {
  scale?: number;
  tint?: Tint | null;
  speed?: number;
  schedule?: readonly ScheduleItem[];
  role?: string;
}

interface GoToOptions {
  floor?: number;
  run?: boolean;
  avoidDanger?: boolean;
  onArrive?: (() => void) | null;
}

/**
 * 贴图换色：把色相在 fromHue 范围内、饱和度较高的像素换成 toHue（HSL 颜色空间中只改色相和亮度）。
 */
function recolorTexture(tex: THREE.Texture, fromHue: readonly [number, number], toHue: number, lightMul = 0.9): THREE.CanvasTexture {
  const img = tex.image as HTMLImageElement | HTMLCanvasElement | ImageBitmap;
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0);
  const data = g.getImageData(0, 0, c.width, c.height);
  const d = data.data;
  const col = new THREE.Color(), hsl = { h: 0, s: 0, l: 0 };
  for (let i = 0; i < d.length; i += 4) {
    col.setRGB(d[i] / 255, d[i + 1] / 255, d[i + 2] / 255);
    col.getHSL(hsl);
    const hue = hsl.h * 360;
    if (hue >= fromHue[0] && hue <= fromHue[1] && hsl.s > 0.10 && hsl.l > 0.15) {
      col.setHSL(toHue / 360, hsl.s * 0.8, hsl.l * lightMul);
      d[i] = col.r * 255; d[i + 1] = col.g * 255; d[i + 2] = col.b * 255;
    }
  }
  g.putImageData(data, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.flipY = tex.flipY;
  t.colorSpace = tex.colorSpace;
  return t;
}

export type PersonPose = 'idle' | 'walk' | 'run' | 'sit';
export type PersonMode = 'routine' | 'evacuate' | 'stop' | 'fallen' | 'player';

export class Person {
  actions: Record<string, THREE.AnimationAction>;
  activity: string;
  private mealPrep = false;
  get preparingMeal() {
    return this.mealPrep && this.mode === 'routine' && this.object.visible && this.room === 'kitchen';
  }
  body: THREE.Object3D;
  current: THREE.AnimationAction | null;
  fallSettled: boolean;
  fallTarget: number;
  fallT: number;
  floor: number;
  idleStop = 0;
  lastIndex: number;
  mixer: THREE.AnimationMixer;
  mode: PersonMode;
  name: string;
  nav: NavWorld;
  object: THREE.Group;
  onArrive: (() => void) | null;
  path: NavPoint[];
  pose: PersonPose;
  room: string | null;
  running = false;
  schedule: readonly ScheduleItem[];
  reservedSeat?: { x: number; z: number; floor: number };
  waitTimer: number;
  walkSpeed: number;
  standTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly ownedMaterials: THREE.Material[] = [];
  private readonly ownedTextures: THREE.Texture[] = [];

  constructor(
    name: string,
    model: THREE.Object3D,
    clips: Record<string, THREE.AnimationClip>,
    nav: NavWorld,
    { scale = 1, tint = null, speed = 1.1, schedule = [], role = '' }: PersonOptions = {},
  ) {
    this.name = name;
    this.nav = nav;
    this.schedule = schedule;
    this.walkSpeed = speed;
    // object：负责位置和朝向；body：模型本体
    this.object = new THREE.Group();
    this.body = SkeletonUtils.clone(model);
    this.body.scale.setScalar(scale);
    this.object.add(this.body);
    this.body.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        const srcMat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial;
        const m = srcMat.clone();
        if (tint && m.map) {
          m.map = recolorTexture(m.map, tint.fromHue, tint.toHue, tint.light);
          this.ownedTextures.push(m.map);
        }
        // 收敛 Mixamo 角色皮肤/头发/衣物的粗糙度与环境反射强度，消除强光与逆光下的塑料油光感
        if ('roughness' in m) {
          m.roughness = m.roughnessMap ? Math.max(m.roughness ?? 1, 0.9) : Math.max(m.roughness ?? 0.75, 0.78);
        }
        if ('metalness' in m) {
          m.metalness = Math.min(m.metalness ?? 0, 0.06);
        }
        if ('envMapIntensity' in m) {
          m.envMapIntensity = 0.42;
        }
        m.clippingPlanes = [sectionPlane]; // 分层查看时，上层的人物也会被剖切隐藏
        this.ownedMaterials.push(m);
        mesh.material = m;
      }
    });
    this.mixer = new THREE.AnimationMixer(this.body);
    // 按可用动作动态建表：缺哪段就跳过，不会因为动画缺失整页崩掉
    this.actions = {};
    for (const key of Object.keys(clips)) {
      const c = clips[key];
      if (c) this.actions[key] = this.mixer.clipAction(c);
    }
    this.current = null;
    this.pose = 'idle';
    this.play('idle');
    this.path = [];
    this.mode = 'routine'; // routine 日常 | evacuate 疏散 | stop 停止 | fallen 跌倒
    this.waitTimer = 2 + Math.random() * 3;
    this.activity = '休息';
    this.floor = 0;
    this.room = null;
    this.lastIndex = -1;
    this.onArrive = null;
    this.fallT = 0; this.fallTarget = 0; this.fallSettled = false;
    setInfo(this.object, {
      name: '居民：' + name, category: '人物（真人角色模型）',
      func: (role ? role + '。' : '') + '真人角色骨骼动画（站立、行走、跑步、坐下、跌倒、起身均由 Mixamo 动作重定向生成），按日常作息在房间和楼层间移动；位置用于人体感应灯光、活动热力图、跌倒检测与疏散模拟',
      data: { 当前位置: '—', 当前活动: '—' },
    });
  }

  play(name: string, fade = 0.3) {
    const next = this.actions[name];
    if (!next || this.current === next) return;
    next.reset().play();
    if (this.current) next.crossFadeFrom(this.current, fade, false);
    this.current = next;
  }

  setPosition(x: number, z: number, floor = this.floor, y?: number) {
    this.floor = floor;
    this.object.position.set(x, (y ?? floor * 3.2) + 0.02, z);
  }
  get x() { return this.object.position.x; }
  get z() { return this.object.position.z; }

  /** 规划路线并走过去；floor 为目标楼层 */
  goTo(x: number, z: number, { floor = this.floor, run = false, avoidDanger = false, onArrive = null }: GoToOptions = {}) {
    const p = this.nav.findPath({ x: this.x, z: this.z, floor: this.floor }, { x, z, floor }, { avoidDanger });
    if (!p) return false;
    this.mealPrep = false;
    // 同一网格也要执行一次到达逻辑，避免在原地换活动时丢失回调。
    this.path = p.length === 1 ? p : p.slice(1);
    this.running = run;
    this.onArrive = onArrive;
    this.pose = 'idle';
    return true;
  }

  /** 跌倒：播放真实跌倒动画（播完停在最后一帧），没有该动作时退回绕脚旋转的旧表现 */
  fall() {
    clearTimeout(this.standTimer);
    this.pose = 'idle';
    this.mealPrep = false;
    this.mode = 'fallen';
    this.path = [];
    this.activity = '跌倒！';
    this.fallSettled = false;
    const a = this.actions.fall;
    if (a) {
      a.reset();
      a.setLoop(THREE.LoopOnce, 1);
      a.clampWhenFinished = true;
      a.play();
      if (this.current && this.current !== a) this.current.crossFadeTo(a, 0.2, false);
      this.current = a;
    } else {
      this.fallTarget = 1;
    }
  }

  /** 起身：播放起身动画，播完后回到日常 */
  standUp() {
    this.activity = '已被扶起';
    clearTimeout(this.standTimer);
    const a = this.actions.standUp;
    if (a) {
      a.reset();
      a.setLoop(THREE.LoopOnce, 1);
      a.clampWhenFinished = true;
      a.play();
      if (this.current && this.current !== a) this.current.crossFadeTo(a, 0.2, false);
      this.current = a;
      const dur = a.getClip().duration;
      this.standTimer = setTimeout(() => this.finishStandUp(), Math.max(1200, dur * 1000));
    } else {
      this.fallTarget = 0;
      this.standTimer = setTimeout(() => this.finishStandUp(), 1500);
    }
  }

  finishStandUp() {
    if (this.mode !== 'fallen') return;
    this.mode = 'routine';
    this.waitTimer = 3;
    this.fallSettled = false;
    this.play('idle');
  }

  /** 一键复位用：立即回到指定位置，取消跌倒、路线和待执行的回调，恢复为给定的状态 */
  resetTo(x: number, z: number, floor: number, { visible = true, mode = 'routine' }: { visible?: boolean; mode?: PersonMode } = {}) {
    clearTimeout(this.standTimer);
    this.fallT = 0; this.fallTarget = 0; this.fallSettled = false;
    this.body.rotation.x = 0; this.body.position.y = 0;
    this.path = []; this.onArrive = null; this.running = false; this.waitTimer = 0;
    this.mode = mode;
    this.mealPrep = false;
    this.idleStop = 0;
    this.pose = 'idle';
    this.activity = '待命';
    this.object.visible = visible;
    this.setPosition(x, z, floor, undefined);
    this.mixer.stopAllAction();
    this.current = null;
    this.play('idle');
    this.mixer.update(0);
    this.updateInfo();
  }

  /** 停止动画和待执行的起身计时，释放克隆材质与换色贴图，从场景移除 */
  dispose() {
    clearTimeout(this.standTimer);
    this.mixer?.stopAllAction();
    this.object.removeFromParent();
    for (const tex of this.ownedTextures) tex.dispose();
    this.ownedTextures.length = 0;
    for (const mat of this.ownedMaterials) mat.dispose();
    this.ownedMaterials.length = 0;
    this.path = [];
    this.onArrive = null;
  }

  update(dt: number) {
    // 跌倒：真实跌倒动画自然播到躺倒姿势；没有动画时退回绕 x 轴倒下
    if (this.fallTarget !== this.fallT) {
      this.fallT += Math.sign(this.fallTarget - this.fallT) * Math.min(Math.abs(this.fallTarget - this.fallT), dt * 2.2);
      this.body.rotation.x = -Math.PI / 2 * this.fallT * 0.95;
      this.body.position.y = 0.12 * this.fallT;
    }
    if (this.mode === 'fallen') {
      this.mixer.update(dt);
      this.updateInfo();
      return;
    }
    this.mixer.update(dt);
    this.updateInfo();
    if (this.path.length) {
      const target = this.path[0];
      const p = this.object.position;
      const dx = target.x - p.x, dy = target.y + 0.02 - p.y, dz = target.z - p.z;
      const d = Math.hypot(dx, dy, dz);
      const onStairs = Math.abs(dy) > 0.01;
      const speed = (this.running ? 2.4 : this.walkSpeed) * (onStairs ? 0.6 : 1);
      const step = speed * dt;
      if (d <= step) {
        p.set(target.x, target.y + 0.02, target.z);
        this.path.shift();
      } else {
        p.x += (dx / d) * step; p.y += (dy / d) * step; p.z += (dz / d) * step;
      }
      this.floor = floorOfY(p.y);
      const hd = Math.hypot(dx, dz);
      if (hd > 0.01) {
        const want = Math.atan2(dx, dz);
        let diff = want - this.object.rotation.y;
        diff = Math.atan2(Math.sin(diff), Math.cos(diff));
        this.object.rotation.y += diff * Math.min(1, dt * 8);
      }
      this.play(this.running ? 'run' : 'walk');
      if (!this.path.length) {
        this.play(this.pose === 'sit' ? 'sit' : 'idle');
        const cb = this.onArrive; this.onArrive = null;
        cb?.();
      }
      return;
    }
    this.play(this.pose);
    if (this.mode === 'routine') {
      this.waitTimer -= dt;
      if (this.waitTimer <= 0) this.nextActivity();
    }
    // 兜底：人停着没事做（"停止"状态、没有路线）超过 30 秒，自动恢复日常活动，避免一直站着不动
    if (this.mode === 'stop' && this.object.visible && this.schedule.length) {
      this.idleStop = (this.idleStop ?? 0) + dt;
      if (this.idleStop > 30) { this.idleStop = 0; this.mode = 'routine'; this.waitTimer = 0; }
    } else this.idleStop = 0;
  }

  updateInfo() {
    const r = roomAt(this.x, this.z, this.floor);
    this.room = r ? r.id : null;
    const info = this.object.userData.info;
    info.data.当前位置 = (this.object.visible ? (r ? `${this.floor + 1} 层 ${r.name}` : '室外') : '不在家');
    info.data.当前活动 = this.activity;
  }

  nextActivity() {
    if (!this.schedule.length) return;
    let i;
    do i = Math.floor(Math.random() * this.schedule.length); while (i === this.lastIndex && this.schedule.length > 1);
    this.lastIndex = i;
    this.mealPrep = false;
    const a = this.schedule[i];
    // 例："在阳台晒太阳" → "前往二楼阳台（晒太阳）"
    const m = a.act.match(/^在(.+?(房|厅|间|室|台|廊|卫生间))(.*)$/);
    const place = m ? m[1] : a.act.replace(/^在/, ''), what = m && m[3] ? `（${m[3]}）` : '';
    this.activity = '前往' + (a.f !== this.floor ? (a.f ? '二楼' : '一楼') : '') + place + what;
    this.pose = 'idle';
    const reserved = this.reservedSeat;
    if (a.sit && reserved && reserved.floor === a.f && reserved.x === a.x && reserved.z === a.z) {
      this.waitTimer = 1;
      return;
    }
    const ok = this.goTo(a.x, a.z, { floor: a.f, onArrive: () => {
      this.activity = a.act;
      this.mealPrep = !!a.mealPrep;
      if (a.yaw !== undefined) this.object.rotation.y = a.yaw;
      this.pose = a.sit && this.actions.sit ? 'sit' : 'idle';
      this.play(this.pose);
      this.waitTimer = a.stay * (0.7 + Math.random() * 0.6);
    } });
    if (!ok) this.waitTimer = 1;
  }
}

export class People {
  all: Person[] = [];
  declare girl: Person;
  declare grandma: Person;
  declare intruder: Person;
  list: Person[];
  declare mom: Person;
  declare player: Person;
  nav: NavWorld;
  paused: boolean;
  scene: THREE.Object3D;

  constructor(scene: THREE.Object3D, nav: NavWorld) {
    this.scene = scene;
    this.nav = nav;
    this.list = [];
    this.paused = false;
  }

  async load() {
    const tLoad = performance.now();
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    const clipOf = (g: GLTF, name: string) => g.animations.find((a) => a.name === name);

    // 角色模型 + 6 段动作 GLB 一次性并发解码（合并原两段串行 await 缩短冷启动）
    const allUrls = [momUrl, girlUrl, grandmaUrl, intruderUrl, ...Object.values(ANIM_URLS)];
    const [momG, girlG, grandmaG, intruderG, ...animGlbs] = await Promise.all(
      allUrls.map((u) => loader.loadAsync(u)),
    );
    const tDecoded = performance.now();
    console.debug('[people] 模型与动作解码耗时', Math.round(tDecoded - tLoad), 'ms');

    // 动作名 → 动画片段
    const srcClips: Record<string, THREE.AnimationClip> = {};
    for (const g of animGlbs) {
      for (const c of g.animations) srcClips[c.name] = c;
    }
    if (!srcClips.Walk) throw new Error('动作 GLB 未按预期命名（需要 Idle/Walk/Run/Sit/Fall/StandUp）');

    /**
     * 重定向的源骨架必须和动作「同一套骨架坐标」。
     * Mixamo 导出的 FBX 里髋部平移是「厘米 + 特定轴向」的局部坐标（例如 hips 的 z ≈ -93.8）。
     * 这批动作是从「妈妈」这个角色上下的，所以用妈妈模型当源骨架最准确；
     * 妈妈自己也就不必再重定向，直接绑原始动作。
     * （曾经用 three.js 示例的 Soldier.glb 当源，它的轴向正好相反 z ≈ +106.1，
     *   髋部会被算到地下 0.8 m，整个人沉进地板——所以源骨架和动作必须是同一次导出。）
     */
    const srcRoot = momG.scene;
    const srcT = clipOf(momG, 'TPose');
    if (!srcT) throw new Error('妈妈的模型缺少 TPose 动画，重定向无法进行');

    const animKeyToName = (key: string) => (key === 'standUp' ? 'StandUp' : key.charAt(0).toUpperCase() + key.slice(1));

    // 妈妈：动作原始就属于这套骨架，直接绑定，精度最高
    const momClips: Record<string, THREE.AnimationClip> = {};
    for (const key of Object.keys(ANIM_URLS)) {
      const src = srcClips[animKeyToName(key)];
      if (src) momClips[key] = src;
    }

    /** 把 6 段动作重定向到其他角色模型上，得到该角色自己的一套动作 */
    const retargetFor = (gltf: GLTF, yaw: number): Record<string, THREE.AnimationClip> => {
      const tgtT = clipOf(gltf, 'TPose');
      if (!tgtT) throw new Error('角色模型缺少 TPose 动画，重定向无法进行');
      const out: Record<string, THREE.AnimationClip> = {};
      for (const key of Object.keys(ANIM_URLS)) {
        const src = srcClips[animKeyToName(key)];
        if (src) out[key] = retargetClip(srcRoot, src, srcT, gltf.scene, tgtT, yaw);
      }
      return out;
    };

    // 妈妈与源骨架一致、直接绑原始动作；其余三个角色按 YAW 表重定向
    const girlClips = retargetFor(girlG, YAW.girl);
    const grandmaClips = retargetFor(grandmaG, YAW.grandma);
    const intruderClips = retargetFor(intruderG, YAW.intruder);
    const tRetarget = performance.now();
    console.debug('[people] 动作重定向耗时', Math.round(tRetarget - tDecoded), 'ms（共 18 段）');

    // 漫游者单独驱动，复用已加载的骨架与动作，不计入家庭作息、救助或疏散人数。
    this.player = new Person('访客', momG.scene, momClips, this.nav, {
      tint: { fromHue: [295, 337], toHue: 188, light: 0.79 },
    });
    this.player.object.visible = false;
    this.player.mode = 'player';
    this.scene.add(this.player.object);
    this.mom = new Person('妈妈', momG.scene, momClips, this.nav, { schedule: MOM, role: '家庭主要成员，活动范围覆盖两层' });
    this.girl = new Person('女儿', girlG.scene, girlClips, this.nav, { scale: 0.72, schedule: GIRL, role: '主要在二层儿童房、起居室活动' });
    this.grandma = new Person('奶奶', grandmaG.scene, grandmaClips, this.nav, { scale: 0.92, speed: 0.7, schedule: GRANDMA, role: '行动较慢，只在一层活动（适老设计的主要服务对象）' });
    this.intruder = new Person('陌生人', intruderG.scene, intruderClips, this.nav, { scale: 1.02, schedule: [], role: '入侵检测演示用的陌生人' });
    const homes = LANDMARKS.peopleHomes;
    this.mom.setPosition(homes.mom.x, homes.mom.z, homes.mom.floor);
    this.girl.setPosition(homes.girl.x, homes.girl.z, homes.girl.floor);
    this.grandma.setPosition(homes.grandma.x, homes.grandma.z, homes.grandma.floor);
    this.intruder.setPosition(homes.intruder.x, homes.intruder.z, homes.intruder.floor);
    this.intruder.mode = 'stop';
    this.intruder.object.visible = false;
    this.list.push(this.mom, this.girl, this.grandma);
    this.all = [...this.list, this.intruder];
    for (const p of this.all) this.scene.add(p.object);
    return this;
  }

  update(dt: number) {
    if (this.paused) return;
    for (const p of this.all) p.update(dt);
  }

  dispose() {
    this.player?.dispose();
    for (const p of this.all ?? []) p.dispose();
    this.list = [];
    this.all = [];
  }
}
