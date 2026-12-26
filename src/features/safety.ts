// 安全耐久：
//  1. 火灾报警与疏散：厨房起火 → 切断燃气、电梯迫降 → 烟感及声光报警 → 开门解锁、应急照明 → 防火门关闭
//     → A* 为每位居民（包括二楼的人）计算绕开火源的最短路线（二楼经楼梯下楼）→ 跑到室外，统计用时
//  2. 一键呼叫：老人按下按钮 → 按钮变红、房间高亮、通知家属与物业 → 家属前往（可能要从二楼下来）
//  3. 跌倒检测：毫米波雷达发现老人跌倒且长时间不动 → 报警 → 家属前往扶起
//  4. 入侵检测：离家布防时，陌生人翻越围栏 → 红外对射、摄像头识别 → 投光灯、声光报警、推送
//  5. 安全巡检与状态视图（绿 / 黄 / 红）
import * as THREE from 'three';
import type { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import type { Person } from '../characters/people.js';
import { disposeObjectResources } from '../modules/runtime.js';
import { EXITS, EXT, FLOORS, LANDMARKS, STOVE, YARD_FENCE, openingById, requireRoom, roomById, roomCenter, type Room } from '../scene/layout.js';
import type { VirtualLamp } from '../systems/lightPool.js';
import { Emitter } from '../systems/particles.js';
import { FloorPath } from '../systems/pathViz.js';
import { StatusPins } from '../systems/statusPins.js';
import { section, subTabs, collapsibleLog, button, stats, logBox, toggle, el, toast, type LogContainer, type Refreshable } from '../ui/ui.js';
import type { FloorView, LogLevel, SafetyServices } from './services.js';
import type { NavPoint } from '../systems/nav.js';

const KITCHEN = requireRoom('kitchen');
const KITCHEN_DOOR = openingById('door-kitchen').opening;
const KITCHEN_CENTER = roomCenter(KITCHEN);
const ESCAPE_DOORS = ['door-entry', 'door-back', 'door-living'] as const;

export class SafetyFeature {
  app: SafetyServices;
  dangerRing: THREE.Mesh | null = null;
  detectBox: THREE.Box3Helper;
  detectLabel: CSS2DObject | null = null;
  evacDone = 0;
  evacTotal: number | undefined;
  evacStart: number | undefined;
  evacTime: number | null = null;
  fall: { t: number; room: Room; detected: boolean } | null = null;
  fallActive = false;
  fallLabel: CSS2DObject | null = null;
  private fallViewSnapshot: { view: FloorView; manualCut: number | null } | null = null;
  fireActive = false;
  fireLamp: VirtualLamp;
  declare fireStats: Refreshable<HTMLDivElement>;
  flame: Emitter;
  intrusion: { t: number; stage: number } | null = null;
  labels: CSS2DObject[] = [];
  declare logBox: LogContainer;
  declare pinToggle: Refreshable<HTMLDivElement>;
  pins: StatusPins;
  roomGlow: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  routes: FloorPath[] = [];
  smoke: Emitter;
  sos: { id: string; t: number; room: Room } | null = null;
  sosLabel: CSS2DObject | null = null;
  private sosHelper: Person | null = null;
  private fallHelper: Person | null = null;
  steps: Set<number | string> = new Set();
  t = 0;
  time = 0;

  constructor(app: SafetyServices) {
    this.app = app;
    const kitchenDoor = app.openings.require('door-kitchen');
    this.fireActive = false;
    this.t = 0;
    this.routes = [];
    this.labels = [];
    // 火焰：加法混合，黄 → 红，向上窜
    this.flame = new Emitter(app.scene, {
      count: 360, rate: 210, life: [0.42, 0.82], size: [0.48, 0.16], alpha: [0.78, 0], additive: true, renderOrder: 7,
      colors: [new THREE.Color(1.0, 0.69, 0.22), new THREE.Color(0.82, 0.16, 0.035)],
      spawn: (p) => {
        p.x = STOVE.x + (Math.random() - 0.5) * 0.5; p.y = STOVE.y + 0.02; p.z = STOVE.z + (Math.random() - 0.5) * 0.35;
        p.vx = (Math.random() - 0.5) * 0.4; p.vy = 1.0 + Math.random() * 1.4; p.vz = (Math.random() - 0.5) * 0.4;
      },
    });
    // 烟雾：上升到天花板后沿天花板扩散；受厨房墙体约束，防火门关闭前可从门洞漫出
    this.smoke = new Emitter(app.scene, {
      count: 760, rate: 76, life: [5.5, 8.5], size: [0.32, 1.08], alpha: [0.32, 0],
      colors: [new THREE.Color(0.26, 0.28, 0.29), new THREE.Color(0.50, 0.51, 0.50)],
      spawn: (p) => {
        p.x = STOVE.x + (Math.random() - 0.5) * 0.4; p.y = STOVE.y + 0.5; p.z = STOVE.z + (Math.random() - 0.5) * 0.4;
        p.vx = (Math.random() - 0.5) * 0.2; p.vy = 1.0 + Math.random() * 0.5; p.vz = (Math.random() - 0.5) * 0.2;
      },
      force: (p, dt) => {
        if (p.y > 2.6) {
          p.vy *= 0.5; p.y = Math.min(p.y, 2.85);
          const dx = p.x - STOVE.x, dz = p.z - STOVE.z, d = Math.hypot(dx, dz) || 1;
          p.vx += (dx / d) * dt * 0.8 + (Math.random() - 0.5) * dt; p.vz += (dz / d) * dt * 0.8 + (Math.random() - 0.5) * dt;
        }
        const doorOpen = kitchenDoor.getOpenRatio() > 0.2;
        const inDoor = p.z > KITCHEN_DOOR.a + 0.05 && p.z < KITCHEN_DOOR.b - 0.05 && p.y < KITCHEN_DOOR.top && doorOpen;
        if (p.x < KITCHEN.x0 + 0.15 && p.x > KITCHEN.x0 - 0.2 && !inDoor) { p.x = KITCHEN.x0 + 0.15; p.vx = Math.abs(p.vx) * 0.3; }
        if (p.z > KITCHEN.z1 - 0.15 && p.x > KITCHEN.x0) { p.z = KITCHEN.z1 - 0.15; p.vz = -Math.abs(p.vz) * 0.3; }
        if (p.x > KITCHEN.x1 - 0.15) { p.x = KITCHEN.x1 - 0.15; p.vx = -Math.abs(p.vx) * 0.3; }
        if (p.z < KITCHEN.z0 + 0.15) { p.z = KITCHEN.z0 + 0.15; p.vz = Math.abs(p.vz) * 0.3; }
        p.vx *= 1 - dt * 0.3; p.vz *= 1 - dt * 0.3;
      },
    });
    this.fireLamp = app.devices.lightPool.add({ position: new THREE.Vector3(STOVE.x - 0.3, 1.5, STOVE.z), color: new THREE.Color(0xff7a20), distance: 8, priority: 6 });
    this.roomGlow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0xff3030, transparent: true, opacity: 0.3, depthWrite: false }));
    this.roomGlow.rotation.x = -Math.PI / 2;
    this.roomGlow.visible = false;
    this.roomGlow.userData.noPick = true;
    app.scene.add(this.roomGlow);
    this.sos = null;
    for (const button of app.devices.registry.byType('sos')) this.syncSosControls(button.id);
    this.fall = null;
    this.intrusion = null;
    this.pins = new StatusPins(app.scene, app.devices, (d) => /消防|安全/.test(d.module.info?.category ?? ''));
    // 入侵检测：陌生人周围的红色识别框
    this.detectBox = new THREE.Box3Helper(new THREE.Box3(), 0xff3030);
    this.detectBox.visible = false;
    (this.detectBox.material as THREE.Material).depthTest = false;
    app.scene.add(this.detectBox);
    this.time = 0;
  }

  now() {
    const h = this.app.clock.hour;
    return `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.floor((h % 1) * 60)).padStart(2, '0')}+${(this.fireActive ? this.t : this.fall?.t ?? this.sos?.t ?? this.intrusion?.t ?? 0).toFixed(1)}s`;
  }

  log(text: string, cls: LogLevel) {
    this.logBox.add(this.now(), text, cls);
    this.app.log(cls === 'ok' ? 'ok' : cls === 'err' ? 'err' : 'warn', text);
  }

  setFireAlarms(source: 'fire' | 'intrusion' | 'fall' | 'sos', active: boolean, ids?: readonly string[]): void {
    const registry = this.app.devices.registry;
    const devices = ids
      ? ids.flatMap((id) => {
        const device = registry.get(id);
        return device?.type === 'strobe' ? [device] : [];
      })
      : registry.byType('strobe');
    for (const device of devices) {
      const alarm = registry.getFireAlarm(device.id);
      if (active) alarm?.activate(source);
      else alarm?.deactivate(source);
    }
  }

  highlightRoom(room: Room) {
    this.roomGlow.scale.set(room.x1 - room.x0 - 0.2, room.z1 - room.z0 - 0.2, 1);
    this.roomGlow.position.set((room.x0 + room.x1) / 2, FLOORS[room.floor].y + 0.045, (room.z0 + room.z1) / 2);
    this.roomGlow.visible = true;
  }

  // 让离得最近的家属跑去某个位置（可能需要上下楼）
  sendHelper(target: { x: number; z: number }, floor: number, onArrive: (helper: Person) => void) {
    const app = this.app;
    // 不抢占疏散、离家或其他救援任务。
    if (this.fireActive) return null;
    const helpers = [app.people.mom, app.people.girl].filter((p) =>
      p.object.visible && p.mode === 'routine' && p !== this.sosHelper && p !== this.fallHelper);
    let best: { p: (typeof helpers)[number]; len: number } | null = null;
    for (const p of helpers) {
      const path = app.nav.findPath({ x: p.x, z: p.z, floor: p.floor }, { x: target.x, z: target.z, floor });
      if (!path) continue;
      let len = 0;
      for (let i = 1; i < path.length; i++) len += Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y, path[i].z - path[i - 1].z);
      if (!best || len < best.len) best = { p, len };
    }
    if (!best) return null;
    const h = best.p;
    if (!h.goTo(target.x, target.z, { floor, run: true, onArrive: () => onArrive(h) })) return null;
    h.mode = 'stop';
    return h;
  }

  private releaseHelper(p: Person | null) {
    if (!p || p.mode !== 'stop') return;
    p.path = [];
    p.onArrive = null;
    p.running = false;
    p.mode = 'routine';
    p.waitTimer = 1;
    p.activity = '休息';
  }

  // ================= 火灾 =================
  startFire() {
    if (this.fireActive) return;
    const app = this.app;
    // 疏散优先，不允许之前的到达回调把居民隐藏或改回日常作息。
    if (this.fall) this.resolveFall();
    this.sosHelper = null;
    this.fireActive = true;
    app.devices.registry.getElevator('elevator')?.setFireRecall(true);
    app.devices.registry.getValve('gas-valve')?.setInterlock('fire', true);
    this.t = 0;
    this.steps = new Set();
    this.evacDone = 0;
    this.evacTotal = undefined;
    this.evacTime = null;
    this.evacStart = undefined;
    this.logBox.clear();
    this.flame.start();
    this.smoke.start();
    app.envModel.extra.kitchen = { temp: 65, pm: 600 };
    this.labels.push(app.makeLabel('🔥 起火点：厨房灶台', 'alarm', STOVE.x, 2.2, STOVE.z));
    this.log('厨房灶台油锅起火（模拟）', 'err');
    this.log('联动：切断厨房燃气阀门', 'warn');
    this.log(app.devices.registry.getStatus('elevator') === 'fault' ? '电梯故障停用，请走楼梯'
      : '联动：电梯开始迫降至一层，暂停乘梯', 'warn');
    app.setCut(null);
    app.viewFloor(0);
    app.flyTo([KITCHEN_CENTER.x - 1.45, 5.4, KITCHEN_CENTER.z + 2.55], [KITCHEN_CENTER.x + 0.2, 1.1, KITCHEN_CENTER.z - 0.25], 0.8);
    for (const p of this.athome()) {
      p.path = [];
      p.onArrive = null;
      p.running = false;
      if (p.mode !== 'fallen') p.mode = 'stop';
      p.activity = '等待疏散';
    }
  }

  /** 当前在家的居民（「离家」模式下外出的人不参与疏散和统计） */
  athome() { return this.app.people.list.filter((p) => p.object.visible); }

  fireTimeline() {
    const app = this.app, registry = app.devices.registry, t = this.t, once = (k: number, fn: () => void) => { if (t >= k && !this.steps.has(k)) { this.steps.add(k); fn(); } };
    once(1.5, () => {
      const smokeSensor = registry.getSmokeSensor('smoke-kitchen');
      if (smokeSensor) smokeSensor.setValue(smokeSensor.getAlarmThreshold());
      this.setFireAlarms('fire', true);
      this.log('厨房感烟探测器报警（烟雾浓度超限）', 'err');
      toast('⚠ 火灾报警：一层厨房', 'alarm', 4000);
    });
    once(2.2, () => {
      registry.getLock('smart-lock')?.setFireRelease(true);
      for (const id of ESCAPE_DOORS) app.openings.require(id).setFireOverride(true);
      this.log('联动：门锁解锁，入户门、后门、客厅落地门打开', 'warn');
      for (const light of registry.byType('emergency')) registry.getIndicator(light.id)?.setIntensity(3);
      for (const sign of registry.byType('exitSign')) registry.getIndicator(sign.id)?.setIntensity(1.6);
      for (const l of registry.byType('light')) if (l.room !== 'kitchen') {
        const light = registry.getLighting(l.id);
        light?.setBrightness(1); light?.setColorTemperature(5000); light?.setOn(true);
      }
      this.log('联动：点亮应急照明与疏散指示标志', 'warn');
      this.log('推送报警：家属手机、物业消防控制室；自动拨打 119（模拟）', 'warn');
    });
    once(3.0, () => this.planEvacuation());
    if (t > 3 && !this.steps.has('door') && !app.people.list.some((p) => p.room === 'kitchen')) {
      this.steps.add('door');
      app.openings.require('door-kitchen').setFireOverride(false);
      this.log('防火门自动关闭，阻止烟气蔓延到餐厅和走廊', 'warn');
    }
  }

  /** 分别计算 p 到每个安全出口的 A* 路线（avoidDanger 表示绕开火源危险区），返回最短的 { ex, path, len } */
  nearestExit(p: Person, avoidDanger: boolean) {
    let best: { ex: (typeof EXITS)[number]; path: NavPoint[]; len: number } | null = null;
    for (const ex of EXITS) {
      const path = this.app.nav.findPath({ x: p.x, z: p.z, floor: p.floor }, { x: ex.x, z: ex.z, floor: 0 }, { avoidDanger });
      if (!path) continue;
      let len = 0;
      for (let k = 1; k < path.length; k++) len += Math.hypot(path[k].x - path[k - 1].x, path[k].y - path[k - 1].y, path[k].z - path[k - 1].z);
      if (!best || len < best.len) best = { ex, path, len };
    }
    return best;
  }

  planEvacuation() {
    const app = this.app;
    app.nav.setDanger(STOVE.x, STOVE.z, 1.8, 0); // 一层火源周围 1.8 米为危险区
    this.dangerRing = new THREE.Mesh(new THREE.CircleGeometry(1.8, 48), new THREE.MeshBasicMaterial({ color: 0xff3b1f, transparent: true, opacity: 0.25, depthWrite: false }));
    this.dangerRing.rotation.x = -Math.PI / 2; this.dangerRing.position.set(STOVE.x, 0.05, STOVE.z);
    app.scene.add(this.dangerRing);
    const evacStart = this.t;
    app.setCut(null);
    app.viewFloor(0);
    app.flyTo([3.5, 13.5, 13.5], [0.8, 0.6, -0.4], 1.0);
    const colors = [0x2ecc71, 0x27c3e6, 0xb07cff];
    const present = this.athome();
    this.evacTotal = present.length;
    this.evacStart = present.length ? evacStart : undefined;
    if (!present.length) this.log('家中无人，无需疏散；报警已推送给业主和物业', 'ok');
    present.forEach((p, i) => {
      if (p.mode === 'fallen') p.standUp();
      let best = this.nearestExit(p, true);
      if (!best) {
        // 兜底：完全避开危险区的路线不存在时（例如人就站在火源旁），改走最短路线尽快离开
        best = this.nearestExit(p, false);
        if (best) this.log(`${p.name}：被火源阻挡，只能冒险快速穿过危险区撤离`, 'warn');
      }
      if (!best) { this.log(`${p.name}：未找到安全路线！`, 'err'); return; }
      const route = new FloorPath([{ x: p.x, y: p.floor * FLOORS[1].y, z: p.z }, ...best.path], colors[i % 3], 0.45);
      app.scene.add(route.mesh);
      this.routes.push(route);
      this.log(`${p.name}（${p.floor + 1} 层 ${roomById(p.room)?.name ?? '室外'}）→ ${best.ex.name}，路线长 ${best.len.toFixed(1)} m${p.floor ? '，经楼梯下楼' : ''}`, 'ok');
      p.mode = 'evacuate';
      p.activity = '紧急疏散中';
      // 直接使用上面算好的路线（它可能是穿过危险区的兜底路线），到达后统计用时
      // 若居民刚好在出口所在的网格内，保留终点，让到达事件仍能结算。
      p.path = best.path.length === 1 ? best.path.slice() : best.path.slice(1);
      p.running = true;
      p.onArrive = () => {
        p.activity = '已疏散至室外';
        this.evacDone++;
        this.log(`${p.name} 已到达安全区域（${best.ex.name}外），用时 ${(this.t - evacStart).toFixed(1)} s`, 'ok');
        if (this.evacDone === this.evacTotal) {
          this.evacTime = this.t - evacStart;
          this.log(`全员疏散完毕，总用时 ${this.evacTime.toFixed(1)} s`, 'ok');
          toast(`全员疏散完毕，用时 ${this.evacTime.toFixed(1)} 秒`, '', 4000);
        }
      };
    });
    for (const ex of EXITS) this.labels.push(app.makeLabel('安全出口：' + ex.name, 'dark', ex.x, 1.2, ex.z));
  }

  resetFire(silent = false) {
    const app = this.app, dev = app.devices;
    if (!this.fireActive) return;
    this.fireActive = false;
    this.evacTotal = this.evacStart = undefined;
    this.evacDone = this.t = 0;
    this.evacTime = null;
    this.steps.clear();
    this.flame.clear(); this.smoke.clear();
    this.fireLamp.intensity = 0;
    delete app.envModel.extra.kitchen;
    Object.assign(app.envModel.rooms.kitchen, { temp: app.envModel.rooms.dining.temp + 0.5, pm: 20 });
    app.nav.setDanger(0, 0, 0, 0);
    for (const r of this.routes) r.dispose();
    this.routes = [];
    for (const l of this.labels) l.parent?.remove(l);
    this.labels = [];
    if (this.dangerRing) { app.scene.remove(this.dangerRing); disposeObjectResources(this.dangerRing); this.dangerRing = null; }
    dev.registry.getSmokeSensor('smoke-kitchen')?.setValue(0);
    this.setFireAlarms('fire', false);
    dev.registry.getElevator('elevator')?.setFireRecall(false);
    dev.registry.getValve('gas-valve')?.setInterlock('fire', false);
    dev.registry.getLock('smart-lock')?.setFireRelease(false);
    for (const id of ESCAPE_DOORS) app.openings.require(id).setFireOverride(null);
    app.openings.require('door-kitchen').setFireOverride(null);
    for (const light of dev.registry.byType('emergency')) dev.registry.getIndicator(light.id)?.setIntensity(0);
    for (const sign of dev.registry.byType('exitSign')) dev.registry.getIndicator(sign.id)?.setIntensity(0.4);
    for (const l of dev.registry.byType('light')) dev.registry.setPower(l.id, false);
    if (!silent) {
      if (!app.resumeDepartureAfterFire()) {
        const homes = [LANDMARKS.peopleHomes.mom, LANDMARKS.peopleHomes.girl, LANDMARKS.peopleHomes.grandma];
        app.people.list.forEach((p, i) => {
          if (!p.object.visible) return;
          p.mode = 'routine';
          p.activity = '返回室内';
          p.path = [];
          p.onArrive = null;
          p.running = false;
          p.goTo(homes[i].x, homes[i].z, { floor: homes[i].floor, onArrive: () => { p.waitTimer = 2; } });
        });
      }
      app.setCut(null);
      this.log('火情处置完毕，系统复位', 'ok');
    }
  }

  private syncSosControls(id: string) {
    const info = this.app.devices.registry.getModule(id)?.info;
    if (!info) return;
    info.controls = [
      { type: 'button', label: this.sos?.id === id ? '取消呼叫' : '按下呼叫按钮', onClick: () => this.toggleSOS(id) },
    ];
  }

  // ================= 一键呼叫 =================
  toggleSOS(id = 'sos-elder', options: { focusCamera?: boolean } = {}): boolean {
    if (this.sos?.id === id) {
      this.cancelSOS();
      return false;
    }
    this.triggerSOS(id, options);
    return true;
  }

  triggerSOS(id = 'sos-elder', options: { focusCamera?: boolean } = {}) {
    const app = this.app;
    this.cancelSOS(true);
    const registry = app.devices.registry;
    const device = registry.require(id);
    const module = device.module;
    const sos = registry.getSos(id);
    if (!module || !sos) return;
    const room = roomById(module.info.room);
    if (!room) return;
    this.sos = { id, t: 0, room };
    sos.activate();
    this.syncSosControls(id);
    this.setFireAlarms('sos', true, ['strobe-elder']);
    registry.setStatus(id, 'fault');
    this.highlightRoom(room);
    const p = module.root.getWorldPosition(new THREE.Vector3());
    this.sosLabel = app.makeLabel(`🆘 一键呼叫：${room.name}`, 'alarm', p.x, 1.9, p.z);
    if (!this.fireActive) this.logBox.clear();
    this.log(`${room.name}一键呼叫按钮被按下`, 'err');
    this.log('网关定位求助位置：' + module.info.name.replace(/.*（|）/g, ''), 'warn');
    this.log('已推送：家属手机 App、物业值班终端（弹窗 + 声音）', 'warn');
    toast(`🆘 ${room.name} 一键呼叫`, 'alarm', 4000);
    if (!this.fireActive && options.focusCamera !== false) {
      const cx = (room.x0 + room.x1) / 2, cz = (room.z0 + room.z1) / 2;
      app.setCut(null);
      app.viewFloor(0);
      app.flyTo([cx - 3.6, 6.2, cz + 4.8], [cx, 0.8, cz], 0.8);
    }
    const target = room.id === 'elder' ? LANDMARKS.elderCareSpot : room.id === 'bath1' ? LANDMARKS.bath1CareSpot : { x: (room.x0 + room.x1) / 2, z: (room.z0 + room.z1) / 2 };
    const h = this.sendHelper(target, 0, (helper) => {
      if (!this.sos) return;
      helper.activity = '正在' + room.name + '照看老人';
      this.log(`${helper.name}已到达${room.name}，响应用时 ${this.sos.t.toFixed(1)} s`, 'ok');
    });
    this.sosHelper = h;
    if (!h) this.log(this.fireActive ? '正在疏散，已转发求助，家属继续撤离' : '家属正在执行其他任务，求助已转发', 'warn');
    if (h) { h.activity = '前往' + room.name + '救助'; this.log(`${h.name}${h.floor ? '（在二楼，经楼梯下楼）' : ''}正在赶往${room.name}`, 'warn'); }
    app.selection.refresh();
  }

  cancelSOS(silent = false) {
    if (!this.sos) return;
    const app = this.app, { id } = this.sos;
    app.devices.registry.getSos(id)?.deactivate();
    app.devices.registry.setStatus(id, 'normal');
    if (this.fall?.detected) this.highlightRoom(this.fall.room);
    else this.roomGlow.visible = false;
    this.sosLabel?.parent?.remove(this.sosLabel);
    this.sosLabel = null;
    this.setFireAlarms('sos', false, ['strobe-elder']);
    this.releaseHelper(this.sosHelper);
    this.sosHelper = null;
    this.sos = null;
    this.syncSosControls(id);
    app.selection.refresh();
    if (!silent) {
      this.log('呼叫已取消 / 处理完毕', 'ok');
      toast('一键呼叫已取消');
    }
  }

  // ================= 跌倒检测 =================
  triggerFall() {
    const app = this.app, g = app.people.grandma;
    if (this.fall) return;
    if (this.fireActive || !g.object.visible || g.mode === 'stop') {
      toast('请在奶奶回家且未疏散时演示跌倒');
      return;
    }
    this.fallViewSnapshot = { view: app.view, manualCut: app.manualCut };
    this.logBox.clear();
    g.fall();
    const room = roomById(g.room) ?? roomById('hall1')!;
    this.fall = { t: 0, room, detected: false };
    this.fallActive = true;
    this.log(`奶奶在${room.name}摔倒（模拟）`, 'err');
    app.viewFloor(g.floor === 1 ? 1 : 0);
    const gy = g.floor * FLOORS[1].y;
    app.setCut(gy + 1.55);
    app.flyTo([g.x + 0.45, gy + 4.1, g.z + 1.45], [g.x, gy + 0.3, g.z], 0.8);
  }

  private fallAlarm(room: Room) {
    const id = 'strobe-' + room.id;
    return this.app.devices.registry.getFireAlarm(id) ? id : 'strobe-hall' + (room.floor + 1);
  }

  fallTimeline(dt: number) {
    const f = this.fall, app = this.app, g = app.people.grandma;
    if (!f) return;
    f.t += dt;
    const sensorId = 'presence-' + f.room.id;
    if (app.devices.registry.get(sensorId)) app.devices.registry.setInfoData(sensorId, '检测结果', f.t < 3 ? '有人（姿态：倒地）' : '有人倒地，静止 ' + f.t.toFixed(0) + ' s');
    if (!f.detected && f.t > 3) {
      f.detected = true;
      if (app.devices.registry.get(sensorId)) app.devices.registry.setStatus(sensorId, 'fault');
      this.setFireAlarms('fall', true, [this.fallAlarm(f.room)]);
      this.highlightRoom(f.room);
      this.fallLabel = app.makeLabel(`⚠ 跌倒报警：${f.room.name}`, 'alarm', g.x, 1.4, g.z);
      this.log('毫米波雷达检测到人体倒地且 3 秒无起身动作 → 判定跌倒', 'err');
      this.log('已推送：家属手机（语音电话）、物业值班终端；就近声光报警', 'warn');
      toast(`⚠ 跌倒报警：${f.room.name}`, 'alarm', 4000);
      const h = this.sendHelper({ x: g.x + 0.7, z: g.z + 0.3 }, g.floor, (helper) => {
        if (this.fall !== f) return;
        helper.activity = '扶起老人';
        this.log(`${helper.name}已赶到，响应用时 ${f.t.toFixed(1)} s，正在扶起老人`, 'ok');
        this.app.later(() => { if (this.fall === f) this.resolveFall(); }, 2500);
      });
      this.fallHelper = h;
      if (h) this.log(`${h.name}${h.floor ? '（在二楼，经楼梯下楼）' : ''}正在赶来`, 'warn');
    }
  }

  resolveFall() {
    if (!this.fall) return;
    const app = this.app;
    app.people.grandma.standUp();
    const sensorId = 'presence-' + this.fall.room.id;
    if (app.devices.registry.get(sensorId)) app.devices.registry.setStatus(sensorId, 'normal');
    if (this.sos) this.highlightRoom(this.sos.room);
    else this.roomGlow.visible = false;
    this.fallLabel?.parent?.remove(this.fallLabel);
    this.fallLabel = null;
    this.setFireAlarms('fall', false, [this.fallAlarm(this.fall.room)]);
    this.releaseHelper(this.fallHelper);
    this.fallHelper = null;
    this.log('老人已被扶起，报警解除', 'ok');
    this.fall = null;
    this.fallActive = false;
    const previousView = this.fallViewSnapshot;
    this.fallViewSnapshot = null;
    if (previousView) {
      app.setCut(null);
      app.viewFloor(previousView.view);
      if (previousView.manualCut !== null) app.setCut(previousView.manualCut);
    } else {
      app.setCut(null);
      app.viewFloor('all');
    }
  }

  // ================= 入侵检测 =================
  triggerIntrusion() {
    const app = this.app, dev = app.devices, it = app.people.intruder;
    if (this.intrusion) return;
    if (!this.fireActive) this.logBox.clear();
    for (const camera of dev.registry.byType('camera')) dev.registry.getCamera(camera.id)?.setArmed(true);
    this.log('离家布防：摄像头、围栏红外对射、门窗磁已布防', 'warn');
    const F = YARD_FENCE;
    it.object.visible = true;
    it.setPosition(F.x1 + 2.2, F.z0 - 1.5, 0);
    it.activity = '在围栏外徘徊';
    // 陌生人：从东北角走到围栏边 → 翻越围栏 → 走向北墙外窗
    it.path = [
      { x: F.x1 + 1.2, y: 0, z: F.z0 - 0.4 },
      { x: F.x1, y: 0.9, z: F.z0 + 0.3 },
      { x: F.x1 - 1.1, y: 0, z: F.z0 + 1.0 },
      { x: EXT.x1 + 0.9, y: 0, z: EXT.z0 - 0.9 },
      { x: EXT.x1 - 1.7, y: 0, z: EXT.z0 - 0.2 },
    ];
    it.running = false;
    this.intrusion = { t: 0, stage: 0 };
    app.setCut(null);
    app.viewFloor('all');
    app.flyTo([F.x1 + 4.5, 7.2, F.z0 - 6.0], [F.x1 - 2.5, 0.8, F.z0 + 1.3], 0.8);
  }

  intrusionTimeline(dt: number) {
    const I = this.intrusion, app = this.app, dev = app.devices, it = app.people.intruder;
    if (!I) return;
    const F = YARD_FENCE;
    I.t += dt;
    if (I.stage === 0 && it.x < F.x1 + 0.1) {
      I.stage = 1;
      this.log('围栏红外对射被遮断（东北角）→ 入侵预警', 'warn');
      app.outdoor.setPerimeterAlert(true);
    }
    if (I.stage === 1 && it.x < F.x1 - 2) {
      I.stage = 2;
      this.detectBox.visible = true;
      this.detectLabel = app.makeLabel('⚠ 识别到陌生人', 'alarm', it.x, 2.2, it.z);
      dev.registry.getCamera('camera-back')?.setAlert(true);
      this.log('后院 AI 摄像头识别到人形目标（非家庭成员）→ 入侵报警', 'err');
      dev.registry.setPower('floodlight', true);
      this.setFireAlarms('intrusion', true);
      this.log('联动：庭院投光灯全亮、声光报警器鸣响', 'warn');
      this.log('已推送：业主手机（附抓拍画面）、物业安保中心', 'warn');
      toast('⚠ 入侵报警：后院', 'alarm', 4000);
      dev.registry.setStatus('camera-back', 'fault');
    }
    if (I.stage === 2 && I.t > 7 && !it.path.length) {
      I.stage = 3;
      it.activity = '被发现后逃离';
      it.running = true;
      it.path = [
        { x: EXT.x1 + 0.9, y: 0, z: EXT.z0 - 0.9 },
        { x: F.x1 - 1.1, y: 0, z: F.z0 + 1.0 },
        { x: F.x1, y: 0.9, z: F.z0 + 0.3 },
        { x: F.x1 + 3, y: 0, z: F.z0 - 3.5 },
        { x: F.x1 + 9, y: 0, z: F.z0 - 10.5 },
      ];
      this.log('陌生人受到灯光与警报威慑后逃离', 'ok');
    }
    if (this.detectBox.visible) {
      this.detectBox.box.setFromObject(it.object);
      this.detectLabel?.position.set(it.x, 2.2, it.z);
    }
    if (I.stage === 3 && !it.path.length) this.resetIntrusion(true);
  }

  resetIntrusion(done = false) {
    const app = this.app, dev = app.devices, it = app.people.intruder;
    if (!this.intrusion) return;
    this.intrusion = null;
    it.object.visible = false;
    it.path = [];
    this.detectBox.visible = false;
    this.detectLabel?.parent?.remove(this.detectLabel);
    for (const camera of dev.registry.byType('camera')) { dev.registry.getCamera(camera.id)?.setArmed(false); dev.registry.getCamera(camera.id)?.setAlert(false); }
    app.outdoor.setPerimeterAlert(false);
    dev.registry.setStatus('camera-back', 'normal');
    dev.registry.setPower('floodlight', false);
    this.setFireAlarms('intrusion', false);
    this.log(done ? '目标已离开监控范围，报警解除，录像已保存' : '入侵演示已结束', 'ok');
  }

  // ================= 安全巡检 =================
  inspect() {
    const app = this.app;
    if (!this.fireActive) this.logBox.clear();
    const registry = app.devices.registry;
    const list = registry.all().filter((d) => d.module && /消防|安全/.test(d.module.info.category ?? ''));
    registry.setStatus('ext-kitchen', 'warning');
    registry.setInfoData('ext-kitchen', '压力', '0.9 MPa（黄区，偏低）');
    let ok = 0;
    for (const d of list) {
      const st = registry.getStatus(d.id) ?? 'normal';
      if (st === 'normal') ok++;
      this.logBox.add(this.now(), `${d.module.info.name}：${st === 'normal' ? '正常' : st === 'warning' ? '预警' : '故障'}`, st === 'normal' ? 'ok' : 'warn');
    }
    this.log(`巡检完成：共 ${list.length} 项，正常 ${ok} 项，需关注 ${list.length - ok} 项（厨房灭火器压力偏低）`, ok === list.length ? 'ok' : 'warn');
    this.pins.visible = true;
    this.pinToggle.refresh();
    app.setCut(null);
    app.viewFloor(0);
    app.flyTo([0, 15.5, 9.5], [0, 0.4, 0], 0.9);
  }

  buildPanel(root: HTMLElement) {
    const app = this.app;
    const s1 = section('火灾报警与疏散', '模拟一层厨房油锅起火：烟雾沿天花板扩散，感烟探测器报警，系统自动切断燃气、打开疏散门、点亮应急照明、电梯迫降停用，并用 A* 算法为每位居民计算绕开火源的最短疏散路线（二楼的人经楼梯下楼）。');
    s1.append(el('div', { class: 'btns' },
      button('🔥 模拟厨房起火', () => this.startFire(), 'danger'),
      button('扑灭 / 复位', () => this.resetFire()),
      button('查看厨房', () => { app.setCut(null); app.viewFloor(0); app.flyTo([KITCHEN_CENTER.x - 1.45, 5.4, KITCHEN_CENTER.z + 2.55], [KITCHEN_CENTER.x + 0.2, 1.0, KITCHEN_CENTER.z - 0.25], 0.8); }),
    ));
    this.fireStats = stats([
      { k: '报警响应', v: () => (this.fireActive && this.t >= 1.5 ? '1.5' : '—'), unit: 's' },
      { k: '疏散人数', v: () => `${this.evacDone ?? 0}/${this.evacTotal ?? this.athome().length}` },
      { k: '疏散用时', v: () => (this.evacTime ? this.evacTime.toFixed(1) : this.fireActive && this.evacStart !== undefined ? (this.t - this.evacStart).toFixed(1) : '—'), unit: 's' },
      { k: '厨房温度', v: () => app.envModel.rooms.kitchen.temp.toFixed(0), unit: '℃' },
    ]);
    s1.append(this.fireStats);

    const s2 = section('一键呼叫与跌倒检测', '老人按下床头或卫生间的呼叫按钮（或拉绳），系统立即报警并通知家属；毫米波雷达检测到老人倒地且长时间不动，也会自动报警。家属会从所在位置（可能在二楼）赶来。');
    s2.append(el('div', { class: 'btns' },
      button('🆘 老人房床头呼叫', () => this.triggerSOS('sos-elder'), 'danger'),
      button('🆘 卫生间呼叫', () => this.triggerSOS('sos-bath'), 'danger'),
      button('取消呼叫', () => this.cancelSOS()),
    ));
    s2.append(el('div', { class: 'btns', style: 'margin-top:6px' },
      button('⚠ 模拟老人跌倒', () => this.triggerFall(), 'danger'),
      button('扶起 / 解除', () => this.resolveFall()),
    ));

    const s3 = section('离家入侵布防', '离家后系统自动布防：围栏红外对射、AI 摄像头、门窗磁。陌生人翻越围栏时，摄像头识别人形并联动投光灯、声光报警，推送业主和物业。');
    s3.append(el('div', { class: 'btns' },
      button('🚨 模拟夜间入侵', () => { app.setTime(22); this.triggerIntrusion(); }, 'danger'),
      button('结束演示', () => this.resetIntrusion()),
    ));

    const s5 = section('安全设施巡检', '房屋主体、门窗、楼梯护栏、阳台栏杆、电梯、燃气、电气与消防设施均设置安全状态与维护信息；状态视图中：绿色 = 正常，黄色 = 预警，红色 = 故障。');
    this.pinToggle = toggle('显示安全状态视图', () => this.pins.visible, (v) => { this.pins.visible = v; });
    s5.append(this.pinToggle);
    s5.append(el('div', { class: 'btns' },
      button('一键安全巡检', () => this.inspect(), 'primary'),
      button('燃气阀门', () => app.selection.selectDevice('gas-valve')),
      button('电梯', () => app.selection.selectDevice('elevator')),
      button('配电箱', () => app.selection.selectDevice('distribution')),
    ));

    root.append(subTabs([
      { id: 'fire', label: '火灾疏散', content: s1 },
      { id: 'elder', label: '适老安全', content: s2 },
      { id: 'intrusion', label: '入侵布防', content: s3 },
      { id: 'inspect', label: '设施巡检', content: s5 },
    ], 'fire'));

    this.logBox = logBox();
    const drawer = collapsibleLog('处置过程记录', this.logBox);
    this.logBox.add('--:--', '等待事件…');
    root.append(drawer);
  }

  onSelect(obj: THREE.Object3D | null) {
    const id = obj?.userData.deviceId;
    if (id === 'sos-elder' || id === 'sos-bath') {
      this.syncSosControls(id);
      this.app.selection.refresh();
    }
  }

  /** 一键复位：立即结束火灾、呼叫、跌倒、入侵演示，清空记录（设备、门窗、人物由主程序统一恢复） */
  reset() {
    this.resetFire(true);
    this.cancelSOS(true);
    this.sosHelper = null;
    this.sosLabel = null;
    if (this.fall) {
      this.fallLabel?.parent?.remove(this.fallLabel);
      this.roomGlow.visible = false;
      this.fall = null;
    }
    this.fallActive = false;
    this.fallHelper = null;
    this.fallLabel = null;
    this.fallViewSnapshot = null;
    this.resetIntrusion();
    this.setFireAlarms('fall', false);
    this.logBox.clear();
    this.t = 0;
    this.pins.visible = false; this.pinToggle.refresh();
  }

  enter() {}
  leave() { this.pins.visible = false; this.pinToggle.refresh(); }

  update(dt: number) {
    this.time += dt;
    this.flame.update(dt);
    this.smoke.update(dt);
    this.pins.update(this.time);
    for (const r of this.routes) r.update(dt, 2);
    if (this.fireActive) {
      this.t += dt;
      this.fireTimeline();
      this.fireLamp.intensity = 25 + Math.random() * 15;
    }
    if (this.fall) this.fallTimeline(dt);
    if (this.intrusion) this.intrusionTimeline(dt);
    const blinkOn = Math.floor(this.time * 3) % 2 === 0;
    if (this.sos || this.fall?.detected) {
      if (this.sos) { this.sos.t += dt; this.app.devices.registry.getSos(this.sos.id)?.setIndicator(blinkOn ? 3 : 0.3); }
      this.roomGlow.material.opacity = 0.18 + 0.15 * Math.abs(Math.sin(this.time * 4));
    }
  }

  slowUpdate(_dt: number, active: boolean) { if (active) this.fireStats.refresh(); }
}
