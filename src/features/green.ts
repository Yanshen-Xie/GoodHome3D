// 绿色低碳：
//  1. 屋顶光伏发电：发电功率 = 装机容量 × 辐照强度 × 入射角余弦 × 天气系数 × 系统效率
//  2. 能量流动：光伏 → 逆变器 → 储能电池 / 家庭用电 / 电网，用"流动的发光管线"表示方向和大小
//  3. 普通方案与绿色方案对比：用电量、电费、碳排放
import * as THREE from 'three';
import { sunDirection, WEATHER, type WeatherKind } from '../scene/environment.js';
import { section, subTabs, stats, chart, chartBase, toggle, button, hint, el, toast, type ChartContainer, type Refreshable } from '../ui/ui.js';
import { Emitter } from '../systems/particles.js';
import { RAIN_TANK, EXT, GRID_POLE, LANDMARKS, requireRoom } from '../scene/layout.js';
import type { EnergyReadout, GreenServices } from './services.js';

const PV_KWP = 9.9;               // 装机容量 kWp
const BATTERY_KWH = 10;           // 电池容量
const CO2_FACTOR = 0.5703;        // 全国电网平均排放因子 kgCO₂/kWh（2022 年）
const PRICE = 0.62;               // 电价 元/kWh
const PANEL_NORMAL = new THREE.Vector3(0, Math.cos(THREE.MathUtils.degToRad(25)), Math.sin(THREE.MathUtils.degToRad(25))); // 顺南坡屋面朝南倾斜 25°
const ROOF_AREA = (EXT.x1 - EXT.x0) * (EXT.z1 - EXT.z0); // 屋面水平投影面积 m²（集雨面积）
const TANK_M3 = 8;                // 蓄水池容积
const RAIN_MM_H: Record<WeatherKind, number> = { sunny: 0, cloudy: 0, rainy: 12 }; // 降雨强度 mm/h

/** 光伏功率（kW）：直射部分按入射角余弦，另加少量散射光 */
export function pvPower(hour: number, day: number, weather: WeatherKind) {
  const s = sunDirection(hour, day);
  if (s.elevation <= 0) return 0;
  const cosI = Math.max(0, PANEL_NORMAL.dot(s.dir));
  const airMass = Math.min(1, Math.sin(THREE.MathUtils.degToRad(s.elevation)) * 1.6); // 太阳低时大气衰减大
  const w = WEATHER[weather].pv;
  const direct = cosI * airMass * w;
  const diffuse = 0.12 * Math.min(1, s.elevation / 20) * (w < 1 ? 1.4 : 1);
  return PV_KWP * (direct + diffuse) * 0.85; // 0.85：逆变器、线损、温度等综合效率
}

/** 典型家庭用电曲线（kW）：早晚高峰，夜间低谷 */
function typicalLoad(hour: number, green: boolean) {
  const base = green ? 0.25 : 0.4;
  const peak = (c: number, w: number, a: number) => a * Math.exp(-((hour - c) ** 2) / (2 * w * w));
  let l = base + peak(7.5, 1, 0.9) + peak(12, 1.2, 0.6) + peak(19.5, 1.8, 1.8) + peak(14.5, 2.5, 0.8);
  if (!green) l *= 1.45; // 普通方案：电热水器、普通空调、白炽 / 荧光灯，能耗更高
  return l;
}

let dashTex: THREE.CanvasTexture | null = null;
function flowTexture(): THREE.CanvasTexture {
  if (dashTex) return dashTex;
  const c = document.createElement('canvas'); c.width = 128; c.height = 16;
  const g = c.getContext('2d')!;
  const grd = g.createLinearGradient(0, 0, 128, 0);
  grd.addColorStop(0, 'rgba(255,255,255,0.15)'); grd.addColorStop(0.55, 'rgba(255,255,255,0.35)'); grd.addColorStop(0.8, 'rgba(255,255,255,1)'); grd.addColorStop(1, 'rgba(255,255,255,0.15)');
  g.fillStyle = grd; g.fillRect(0, 0, 128, 16);
  const texture = new THREE.CanvasTexture(c);
  texture.wrapS = THREE.RepeatWrapping;
  dashTex = texture;
  return texture;
}

/** 一条能量流管线：沿折线的管子，纹理沿管子滚动表示能量流动方向 */
class FlowLine {
  mat: THREE.MeshBasicMaterial;
  mesh: THREE.Mesh;
  power: number;
  tex: THREE.CanvasTexture;

  constructor(scene: THREE.Object3D, pts: readonly (readonly [number, number, number])[], color: number) {
    const curve = new THREE.CurvePath<THREE.Vector3>();
    for (let i = 0; i < pts.length - 1; i++) curve.add(new THREE.LineCurve3(new THREE.Vector3(...pts[i]), new THREE.Vector3(...pts[i + 1])));
    const len = curve.getLength();
    this.tex = flowTexture().clone();
    this.tex.needsUpdate = true;
    this.tex.repeat.x = len / 0.8;
    const geo = new THREE.TubeGeometry(curve, Math.max(8, Math.round(len * 6)), 0.08, 8, false);
    this.mat = new THREE.MeshBasicMaterial({ color, map: this.tex, transparent: true, depthTest: false, opacity: 0.95 });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.renderOrder = 8;
    this.mesh.userData.noPick = true;
    scene.add(this.mesh);
    this.power = 0;
  }
  // power > 0 顺着折线方向流动，< 0 反向；功率越大流得越快、越粗
  set(power: number, visible: boolean) {
    this.power = power;
    this.mesh.visible = visible && Math.abs(power) > 0.02;
    this.mat.opacity = 0.5 + Math.min(0.5, Math.abs(power) / 4);
  }
  update(dt: number) { this.tex.offset.x -= dt * Math.sign(this.power) * (0.8 + Math.min(3, Math.abs(this.power))); }
}

export class GreenFeature implements EnergyReadout {
  app: GreenServices;
  declare cmpChart: ChartContainer;
  declare cmpText: HTMLDivElement;
  compare?: { yearPV: number; normalUse: number; greenUse: number; greenBuy: number; greenSell: number };
  declare dayChart: ChartContainer;
  daySum?: { pv: number; green: number; normal: number };
  ecoMode: boolean;
  ecoToggle?: Refreshable<HTMLDivElement>;
  flowToggle?: Refreshable<HTMLDivElement>;
  flows: { pv: FlowLine; battery: FlowLine; home: FlowLine; ev: FlowLine; grid: FlowLine };
  flowsOn = false;
  gridInfo: { name: string; category: string; func: string; status: string; data: Record<string, string> };
  irrigateToggle?: Refreshable<HTMLDivElement>;
  lastDraw?: number;
  lastHour: number;
  lbl: Record<'pv' | 'inv' | 'bat' | 'home' | 'grid' | 'ev' | 'rain', ReturnType<GreenServices['makeLabel']>>;
  rain: { level: number; collected: number; reused: number; irrigating: boolean; inflow: number; outflow: number };
  rainFlows: { gutter: FlowLine; irrigate: FlowLine; flush: FlowLine };
  rainStats?: Refreshable<HTMLDivElement>;
  showFlows: boolean;
  spray: Emitter;
  state: { pv: number; load: number; soc: number; battery: number; grid: number };
  declare stats: Refreshable<HTMLDivElement>;
  tankToggle?: Refreshable<HTMLDivElement>;

  constructor(app: GreenServices) {
    this.app = app;
    this.state = { pv: 0, load: 0, soc: 55, battery: 0, grid: 0 };
    this.showFlows = true;
    this.ecoMode = false;
    this.lastHour = app.clock.hour;
    const s = app.scene;
    // 能量流管线（按设备锚点与外墙线推导）
    const { inverter: inv, battery: bat, distributionPanel: panel, evCharger: ev, rainFilter, sprinklers: sprinklerSpots } = LANDMARKS;
    const sp0 = sprinklerSpots[0];
    const toiletZ = requireRoom('bath1').z1 - 0.5;
    this.flows = {
      pv: new FlowLine(s, [[0, 7.8, 2.8], [EXT.x1 + 0.45, 7.8, 2.8], [EXT.x1 + 0.45, 1.9, 2.8], [EXT.x1 + 0.45, 1.9, inv.z + 0.3], [inv.x + 0.1, 1.7, inv.z]], 0xffc53d),     // 光伏 → 逆变器
      battery: new FlowLine(s, [[inv.x + 0.15, 1.1, inv.z - 0.2], [EXT.x1 + 0.45, 1.1, bat.z + 0.3], [bat.x, 1.0, bat.z]], 0x36d399),                                              // 逆变器 → 电池（负值为放电）
      home: new FlowLine(s, [[inv.x + 0.1, 1.4, inv.z + 0.2], [inv.x + 0.1, 2.7, -1.2], [panel.x, 2.7, -1.2], [panel.x, 2.7, panel.z], [panel.x, 1.9, panel.z]], 0xff8a3d),      // 逆变器 → 配电箱
      ev: new FlowLine(s, [[panel.x, 1.9, panel.z + 0.2], [panel.x, 2.7, panel.z + 0.2], [EXT.x0 + 0.3, 2.7, panel.z + 0.2], [EXT.x0 + 0.3, 2.7, ev.z], [ev.x - 0.06, 1.3, ev.z]], 0x9b8cff), // 配电箱 → 充电桩
      grid: new FlowLine(s, [[panel.x, 1.9, panel.z - 0.2], [panel.x, 2.6, 0.2], [EXT.x0 - 0.3, 2.6, 0.2], [GRID_POLE.x, GRID_POLE.y, GRID_POLE.z]], 0x6c8cff),                  // 配电箱 → 电网（负值为从电网取电）
    };
    // 雨水流线：南檐沟 → 东南角落水管 → 弃流过滤器 → 地下蓄水池 → 提升泵 → 喷灌 / 冲厕
    const gy = app.house.gutterY, gz = app.house.roofHalfDepth + 0.05;
    const T = RAIN_TANK;
    this.rainFlows = {
      gutter: new FlowLine(s, [[EXT.x0 - 0.35, gy, gz], [rainFilter.x, gy, gz], [rainFilter.x, 0.5, gz], [rainFilter.x, 0.5, rainFilter.z], [T.x - 0.9, -0.45, T.z - 1.4], [T.x - 0.5, -0.6, T.z - 0.4]], 0x3fa9f5),
      irrigate: new FlowLine(s, [[T.x + 0.4, -2.2, T.z + 0.4], [T.x + 0.4, -0.3, T.z + 0.4], [sp0.x, -0.3, sp0.z], [sp0.x, 0.1, sp0.z]], 0x5ad1ff),
      flush: new FlowLine(s, [[T.x + 0.4, -0.3, T.z + 0.4], [EXT.x1 + 0.6, -0.3, toiletZ], [EXT.x1 + 0.3, 0.4, toiletZ], [EXT.x1 - 0.3, 0.4, toiletZ]], 0x5ad1ff),
    };
    this.rain = { level: 0.35, collected: 0, reused: 0, irrigating: false, inflow: 0, outflow: 0 };
    // 喷灌水雾：从喷头喷出的水滴，受重力下落
    const sprinklers = app.devices.registry.getIrrigation('rain-system')?.getSprinklers() ?? [];
    this.spray = new Emitter(s, {
      count: 460, rate: 165, life: [0.55, 0.95], size: [0.075, 0.025], alpha: [0.52, 0], colors: [new THREE.Color(0.84, 0.91, 0.94), new THREE.Color(0.58, 0.76, 0.84)],
      spawn: (p) => { const k = sprinklers[Math.floor(Math.random() * sprinklers.length)], a = Math.random() * Math.PI * 2, v = 2 + Math.random() * 1.5; p.x = k.x; p.y = 0.15; p.z = k.z; p.vx = Math.cos(a) * v; p.vy = 3 + Math.random(); p.vz = Math.sin(a) * v; },
      force: (p, dt) => { p.vy -= 9.8 * dt; if (p.y < 0) { p.y = 0; p.vx = p.vz = p.vy = 0; } },
    });
    // 电网接入点：路边电线杆
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 7, 10), new THREE.MeshStandardMaterial({ color: 0x8a8a80, roughness: 0.9 }));
    pole.position.set(GRID_POLE.x, 3.5, GRID_POLE.z);
    pole.castShadow = true;
    const arm = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.1, 0.1), new THREE.MeshStandardMaterial({ color: 0x555555 }));
    arm.position.set(GRID_POLE.x, 6.6, GRID_POLE.z);
    app.outdoor.addProp(pole, arm);
    pole.userData.info = { name: '电网接入点（低压电杆）', category: '绿色低碳', func: '光伏余电上网 / 夜间从电网购电，双向计量电表', status: 'normal', data: {} };
    this.gridInfo = pole.userData.info;
    // 能量数值标签
    this.lbl = {
      pv: app.makeLabel('', 'energy', 0, 8.8, 2.4),
      inv: app.makeLabel('', 'energy', inv.x + 1.3, 2.3, inv.z),
      bat: app.makeLabel('', 'energy', bat.x + 0.85, 1.4, bat.z - 0.3),
      home: app.makeLabel('', 'energy', panel.x, 2.4, panel.z),
      grid: app.makeLabel('', 'energy', GRID_POLE.x, 7.3, GRID_POLE.z),
      ev: app.makeLabel('', 'energy', ev.x - 1.06, 2.2, ev.z),
      rain: app.makeLabel('', 'energy', RAIN_TANK.x, 1.4, RAIN_TANK.z),
    };
    this.setFlowsVisible(false);
  }

  setFlowsVisible(v: boolean) {
    this.flowsOn = v;
    for (const f of Object.values(this.flows) as FlowLine[]) f.mesh.visible = v;
    for (const f of Object.values(this.rainFlows) as FlowLine[]) f.mesh.visible = v;
    for (const l of Object.values(this.lbl) as THREE.Object3D[]) l.visible = v;
  }

  // 当前家庭实际用电：由各设备状态累加（与智慧、舒适模块联动）
  /** 用电分项（kW）：由各设备的实际状态累加，数据大屏的饼图也用它 */
  loadBreakdown() {
    const registry = this.app.devices.registry, h = this.app.clock.hour;
    const b = { 空调: 0, 照明: 0, 热水: 0, 厨房: 0, 新风: 0, 充电桩: 0, 其他: 0.18 }; // 其他：冰箱、网关、待机设备
    for (const l of registry.byType('light')) {
      const light = registry.getLighting(l.id);
      if (light?.isOn()) b.照明 += 0.012 + 0.02 * light.getBrightness();
    }
    for (const x of registry.byType('ac')) if (registry.getClimate(x.id)?.isOn()) b.空调 += this.ecoMode ? 0.55 : 0.8;
    const ventilation = registry.getVentilation('fresh-air');
    if (ventilation?.isOn()) b.新风 += 0.04 * ventilation.getLevel();
    if (this.app.home.tvOn) b.其他 += 0.12;
    if (h > 17 && h < 19.5) b.热水 += 1.0; // 热泵制热水时段
    if (this.app.people.list.some((p) => p.activity.includes('做饭'))) b.厨房 += 0.6;
    if (registry.getPower('ev-charger')?.isOn()) b.充电桩 += 7;
    if (this.rain?.irrigating) b.其他 += 0.4; // 提升泵
    return b;
  }

  currentLoad() { return Object.values(this.loadBreakdown()).reduce((a, v) => a + v, 0); }

  // 雨水：集水量 = 屋面面积 × 降雨强度 × 径流系数 0.8；用水：喷灌 0.8 m³/h、冲厕按人数
  stepRain(dtHours: number) {
    const r = this.rain, app = this.app;
    const inflow = ROOF_AREA * RAIN_MM_H[app.clock.weather as WeatherKind] / 1000 * 0.8;         // m³/h
    const people = app.people.list.filter((p) => p.object.visible).length;
    const outflow = (r.irrigating ? 0.8 : 0) + people * 0.01;                     // m³/h
    const before = r.level * TANK_M3;
    let vol = Math.min(TANK_M3, Math.max(0, before + (inflow - outflow) * dtHours));
    r.collected += Math.max(0, inflow * dtHours);
    r.reused += Math.min(before, outflow * dtHours);
    if (vol <= 0.05 && r.irrigating) { this.setIrrigation(false); this.irrigateToggle?.refresh(); toast('蓄水池水量不足，喷灌已自动停止'); }
    r.level = vol / TANK_M3;
    r.inflow = inflow; r.outflow = outflow;
    app.outdoor.setTankLevel(r.level);
    app.devices.registry.mergeInfoData('rain-filter', { 蓄水量: vol.toFixed(2) + ' m³', 进水: inflow.toFixed(2) + ' m³/h', 今日收集: r.collected.toFixed(2) + ' m³', 今日回用: r.reused.toFixed(2) + ' m³' });
  }

  setIrrigation(on: boolean) {
    this.rain.irrigating = on && this.rain.level > 0.02;
    if (this.rain.irrigating) this.spray.start(); else this.spray.stop();
  }

  // 按模拟时间推进电池电量：光伏先供家用，多余充电，再多余上网；不足时先用电池，再从电网买
  step(dtHours: number) {
    const st = this.state, app = this.app;
    st.pv = pvPower(app.clock.hour, app.clock.day, app.clock.weather as WeatherKind);
    st.load = this.currentLoad();
    const net = st.pv - st.load;
    let bat = 0;
    if (net > 0) bat = Math.min(net, 5, ((100 - st.soc) / 100) * BATTERY_KWH / Math.max(dtHours, 1e-3));
    else bat = -Math.min(-net, 5, ((st.soc - 10) / 100) * BATTERY_KWH / Math.max(dtHours, 1e-3));
    bat = Math.max(-5, Math.min(5, bat));
    st.battery = bat;                 // >0 充电，<0 放电
    st.grid = net - bat;              // >0 上网，<0 购电
    st.soc = Math.min(100, Math.max(10, st.soc + (bat * dtHours / BATTERY_KWH) * 100));
  }

  refreshScene() {
    const st = this.state, f = this.flows, on = this.flowsOn;
    f.pv.set(st.pv, on);
    f.battery.set(st.battery, on);
    f.home.set(st.load, on);
    f.grid.set(st.grid, on);
    const ev = this.app.devices.registry.getPower('ev-charger')?.isOn() ? 7 : 0;
    f.ev.set(ev, on);
    const r = this.rain;
    this.rainFlows.gutter.set((r.inflow ?? 0) * 3, on);
    this.rainFlows.irrigate.set(r.irrigating ? 2 : 0, on);
    this.rainFlows.flush.set((r.outflow ?? 0) > 0.001 ? 0.5 : 0, on && (r.outflow ?? 0) > 0.001);
    this.lbl.ev.element.innerHTML = ev ? `🚗 充电桩 <b>7.00 kW</b>` : '🚗 充电桩 空闲';
    this.lbl.rain.element.innerHTML = `💧 雨水蓄水池 <b>${(r.level * TANK_M3).toFixed(1)} m³</b>${r.inflow > 0 ? ' 进水中' : ''}${r.irrigating ? ' 喷灌中' : ''}`;
    const kw = (v: number) => Math.abs(v).toFixed(2) + ' kW';
    this.lbl.pv.element.innerHTML = `☀ 光伏发电 <b>${kw(st.pv)}</b>`;
    this.lbl.inv.element.innerHTML = `逆变器 效率 97.6%`;
    this.lbl.bat.element.innerHTML = `🔋 储能 <b>${st.soc.toFixed(0)}%</b> ${st.battery > 0.02 ? '充电 ' + kw(st.battery) : st.battery < -0.02 ? '放电 ' + kw(st.battery) : '待机'}`;
    this.lbl.home.element.innerHTML = `🏠 家庭用电 <b>${kw(st.load)}</b>`;
    this.lbl.grid.element.innerHTML = `⚡ 电网 <b>${st.grid > 0.02 ? '上网 ' + kw(st.grid) : st.grid < -0.02 ? '购电 ' + kw(st.grid) : '无交换'}</b>`;
    const registry = this.app.devices.registry;
    registry.setInfoData('pv', '当前功率', kw(st.pv));
    registry.mergeInfoData('inverter', { 输入功率: kw(st.pv), 输出功率: kw(st.pv * 0.976), 今日发电: this.todayPV().toFixed(1) + ' kWh' });
    registry.mergeInfoData('battery', { 容量: BATTERY_KWH + ' kWh', 剩余电量: st.soc.toFixed(0) + '%', 状态: st.battery > 0.02 ? '充电' : st.battery < -0.02 ? '放电' : '待机', 功率: kw(st.battery) });
    registry.getBattery('battery')?.setChargePercent(st.soc);
    registry.setInfoData('distribution', '总电流', (st.load * 1000 / 220).toFixed(1) + ' A');
    this.gridInfo.data = { 当前: st.grid > 0.02 ? '余电上网 ' + kw(st.grid) : st.grid < -0.02 ? '从电网购电 ' + kw(st.grid) : '无交换' };
  }

  todayPV() {
    let e = 0;
    for (let h = 0; h < this.app.clock.hour; h += 0.25) e += pvPower(h, this.app.clock.day, this.app.clock.weather as WeatherKind) * 0.25;
    return e;
  }

  // 24 小时曲线：光伏发电与家庭用电（绿色方案 / 普通方案）
  drawDayChart() {
    if (!this.dayChart || this.dayChart.offsetWidth === 0) return;
    const { day, weather, hour } = this.app.clock;
    const w = weather as WeatherKind;
    const hs: number[] = [], pv: number[] = [], lg: number[] = [], ln: number[] = [];
    for (let h = 0; h <= 24; h += 0.5) { hs.push(h); pv.push(+pvPower(h, day, w).toFixed(2)); lg.push(+typicalLoad(h, true).toFixed(2)); ln.push(+typicalLoad(h, false).toFixed(2)); }
    const sum = (a: number[]) => a.reduce((s, v) => s + v * 0.5, 0);
    this.daySum = { pv: sum(pv), green: sum(lg), normal: sum(ln) };
    this.dayChart.getChart().setOption({
      ...chartBase,
      title: { text: `24 小时发电与用电（${WEATHER[w].name}）`, textStyle: { fontSize: 12 }, left: 0, top: 0 },
      legend: { ...chartBase.legend, top: 18, left: 0 },
      grid: { left: 36, right: 12, top: 44, bottom: 24 },
      xAxis: { type: 'value', min: 0, max: 24, interval: 4, axisLabel: { formatter: '{value}时' } },
      yAxis: { type: 'value', name: 'kW', nameTextStyle: { fontSize: 10 } },
      series: [
        { name: '光伏发电', type: 'line', data: hs.map((h, i) => [h, pv[i]]), showSymbol: false, smooth: true, areaStyle: { color: 'rgba(255,197,61,0.35)' }, lineStyle: { color: '#f0b429' }, itemStyle: { color: '#f0b429' },
          markLine: { symbol: 'none', data: [{ xAxis: hour }], lineStyle: { color: '#d64541' }, label: { formatter: '当前' } } },
        { name: '用电（绿色方案）', type: 'line', data: hs.map((h, i) => [h, lg[i]]), showSymbol: false, smooth: true, lineStyle: { color: '#2e9d57' }, itemStyle: { color: '#2e9d57' } },
        { name: '用电（普通方案）', type: 'line', data: hs.map((h, i) => [h, ln[i]]), showSymbol: false, smooth: true, lineStyle: { color: '#8a96a6', type: 'dashed' }, itemStyle: { color: '#8a96a6' } },
      ],
    }, true);
  }

  // 全年对比（估算）：普通方案无光伏、普通电器；绿色方案有保温、热泵、LED、光伏 + 储能
  drawCompare() {
    if (!this.cmpChart || this.cmpChart.offsetWidth === 0) return;
    // 全年光伏发电量：用春分、夏至、秋分、冬至四天的晴天发电量近似，再乘阴雨天气折减系数 0.45（广州年日照约 1600 小时）
    let yearPV = 0;
    for (const d of [80, 172, 266, 355]) for (let h = 0; h < 24; h += 0.25) yearPV += pvPower(h, d, 'sunny') * 0.25 * 91.25 * 0.45;
    const normalUse = 7600, greenUse = 4700;
    const selfUse = Math.min(greenUse * 0.62, yearPV); // 白天自发自用 + 电池夜间放电覆盖的部分
    const greenBuy = greenUse - selfUse;
    const greenSell = Math.max(0, yearPV - selfUse);
    const r = (x: number) => Math.round(x);
    this.compare = { yearPV, normalUse, greenUse, greenBuy, greenSell };
    this.cmpChart.getChart().setOption({
      ...chartBase,
      title: { text: '全年对比（估算）', textStyle: { fontSize: 12 }, left: 0, top: 0 },
      legend: { ...chartBase.legend, top: 18, left: 0 },
      grid: { left: 46, right: 12, top: 46, bottom: 24 },
      tooltip: { trigger: 'axis' },
      xAxis: { type: 'category', data: ['用电量 kWh', '电网购电 kWh', '碳排放 kg', '净电费 元'] },
      yAxis: { type: 'value' },
      series: [
        { name: '普通方案', type: 'bar', data: [normalUse, normalUse, r(normalUse * CO2_FACTOR), r(normalUse * PRICE)], itemStyle: { color: '#9aa5b1' } },
        { name: '绿色方案', type: 'bar', data: [greenUse, r(greenBuy), r(greenBuy * CO2_FACTOR), r(greenBuy * PRICE - greenSell * 0.45)], itemStyle: { color: '#2e9d57' } },
      ],
    }, true);
    this.cmpText.innerHTML =
      `光伏年发电约 <b>${r(yearPV)}</b> kWh；绿色方案年用电 ${greenUse} kWh（比普通方案少 ${r((1 - greenUse / normalUse) * 100)}%），` +
      `从电网购电约 ${r(greenBuy)} kWh，余电上网约 ${r(greenSell)} kWh。<br>` +
      `年减少碳排放约 <b>${r((normalUse - greenBuy) * CO2_FACTOR)}</b> kg（排放因子 ${CO2_FACTOR} kg/kWh），净电费由 ${r(normalUse * PRICE)} 元变为 ${r(greenBuy * PRICE - greenSell * 0.45)} 元（上网电价按 0.45 元/kWh 计，负数表示卖电收入大于购电支出）。<br>` +
      `<span style="color:#8a96a6">说明：普通方案与绿色方案的年用电量为典型三口之家估算值。</span>`;
  }

  buildPanel(root: HTMLElement) {
    const app = this.app;
    const s1 = section('屋顶光伏与能量流动', '光伏板顺南坡屋面朝南倾斜 25°，发电功率由太阳高度角、入射角和天气实时计算。发光管线表示能量流向：黄色 = 光伏发电，绿色 = 储能充放电，橙色 = 家庭用电，蓝色 = 与电网交换；流动越快表示功率越大。');
    this.flowToggle = toggle('显示能量流动', () => this.flowsOn, (v) => this.setFlowsVisible(v));
    s1.append(this.flowToggle);
    this.stats = stats([
      { k: '光伏发电', v: () => this.state.pv.toFixed(2), unit: 'kW' },
      { k: '家庭用电', v: () => this.state.load.toFixed(2), unit: 'kW' },
      { k: '储能电量', v: () => this.state.soc.toFixed(0), unit: '%' },
      { k: '储能', v: () => (this.state.battery > 0.02 ? '充电 ' : this.state.battery < -0.02 ? '放电 ' : '待机 ') + Math.abs(this.state.battery).toFixed(2), unit: 'kW' },
      { k: '电网', v: () => (this.state.grid > 0.02 ? '上网 ' : this.state.grid < -0.02 ? '购电 ' : '— ') + Math.abs(this.state.grid).toFixed(2), unit: 'kW' },
      { k: '今日累计发电', v: () => this.todayPV().toFixed(1), unit: 'kWh' },
    ]);
    s1.append(this.stats);
    s1.append(el('div', { class: 'btns', style: 'margin-top:6px' },
      button('晴天正午', () => { app.setWeather('sunny'); app.setTime(12); }),
      button('多云下午', () => { app.setWeather('cloudy'); app.setTime(15); }),
      button('雨天', () => { app.setWeather('rainy'); app.setTime(11); }),
      button('夜晚（电池放电）', () => { app.setWeather('sunny'); app.setTime(21); }),
      button('播放一天', () => { app.setPlaying(true); app.setTime(5); }, 'primary'),
    ));
    s1.append(el('div', { class: 'btns', style: 'margin-top:6px' },
      button('查看屋顶光伏', () => { app.viewFloor('all'); app.flyTo([14.5, 11.5, 15.0], [0, 5.5, 0], 0.8); }),
      button('查看逆变器与储能', () => { app.viewFloor('all'); app.flyTo([12.8, 2.8, -0.2], [8.0, 1.1, -2.6], 0.8); }),
      button('充电桩', () => app.selection.selectDevice('ev-charger')),
      button('光伏板', () => app.selection.selectDevice('pv', false)),
    ));
    this.dayChart = chart(190);
    s1.append(this.dayChart);

    const s2 = section('节能控制', '开启节能模式后：空调设定温度自动提高 1℃并以节能档运行，无人房间自动关灯。');
    this.ecoToggle = toggle('节能模式', () => this.ecoMode, (v) => {
      this.ecoMode = v;
      for (const d of app.devices.registry.byType('ac')) {
        const climate = app.devices.registry.getClimate(d.id);
        if (climate?.isOn()) climate.setSetpoint(climate.getSetpoint() + (v ? 1 : -1));
      }
      toast(v ? '节能模式已开启' : '节能模式已关闭');
    });
    s2.append(this.ecoToggle);
    s2.append(hint('空气源热泵热水机（COP≈4）比电热水器节电约 75%；外墙保温、Low-E 玻璃减少空调负荷；全屋 LED 照明与人体感应控制。点击场景中的设备可查看工作原理。'));
    s2.append(el('div', { class: 'btns', style: 'margin-top:6px' }, button('空气源热泵', () => app.selection.selectDevice('heatpump')), button('储能电池', () => app.selection.selectDevice('battery')), button('智能配电箱', () => app.selection.selectDevice('distribution'))));

    const sr = section('雨水收集回用', '屋面雨水 → 檐沟 → 落水管 → 初期弃流过滤器 → 地下蓄水池（8 m³）→ 提升泵 → 庭院喷灌、冲厕。下雨时蓝色流线显示雨水流向，剖切地面可看到蓄水池水位变化。');
    this.rainStats = stats([
      { k: '蓄水量', v: () => (this.rain.level * TANK_M3).toFixed(2), unit: 'm³' },
      { k: '当前进水', v: () => (this.rain.inflow ?? 0).toFixed(2), unit: 'm³/h' },
      { k: '累计收集', v: () => this.rain.collected.toFixed(2), unit: 'm³' },
      { k: '累计回用（节约自来水）', v: () => this.rain.reused.toFixed(2), unit: 'm³' },
    ]);
    sr.append(this.rainStats);
    sr.append(el('div', { class: 'btns', style: 'margin-top:6px' },
      button('🌧 下雨集水演示', () => {
        app.setPlaying(true, 1200); app.setWeather('rainy');
        app.outdoor.showTankSection(true);
        this.tankToggle?.refresh();
        app.viewFloor('all');
        app.flyTo([13.2, 6.3, 4.4], [10.5, -0.7, 7.4], 0.8);
      }, 'primary'),
      button('雨停', () => { app.setPlaying(false); app.setWeather('sunny'); }),
    ));
    this.tankToggle = toggle('地下蓄水池剖切显示', () => app.outdoor.isTankSectionVisible(), (v) => { app.outdoor.showTankSection(v); if (v) app.flyTo([13.2, 6.3, 4.4], [10.5, -0.7, 7.4], 0.8); });
    this.irrigateToggle = toggle('庭院喷灌（使用雨水）', () => this.rain.irrigating, (v) => { this.setIrrigation(v); if (v) app.flyTo([12.5, 4.8, 13.8], [6.5, 0.4, 6.5], 0.8); });
    sr.append(this.tankToggle, this.irrigateToggle);

    const s3 = section('普通方案 vs 绿色方案');
    this.cmpChart = chart(200);
    s3.append(this.cmpChart);
    this.cmpText = hint('');
    s3.append(this.cmpText);

    root.append(subTabs([
      { id: 'pv', label: '屋顶光伏', content: s1, onShow: () => this.drawDayChart() },
      { id: 'eco', label: '节能控制', content: s2 },
      { id: 'rain', label: '雨水回用', content: sr },
      { id: 'compare', label: '方案对比', content: s3, onShow: () => this.drawCompare() },
    ], 'pv'));

    app.onTimeChanged(() => { if (app.activeTab === 'green' && this.dayChart.offsetWidth > 0) { const n = performance.now(); if (n - (this.lastDraw ?? 0) > 500) { this.lastDraw = n; this.drawDayChart(); } } });
  }

  enter() {
    this.setFlowsVisible(true);
    this.flowToggle?.refresh();
    this.ecoToggle?.refresh();
    this.tankToggle?.refresh();
    this.irrigateToggle?.refresh();
    this.app.viewFloor('all');
    this.app.flyTo([14.5, 9.5, 13.5], [2.5, 2.4, 0.5], 0.9);
    if (this.dayChart.offsetWidth > 0) this.drawDayChart();
    if (this.cmpChart.offsetWidth > 0) this.drawCompare();
  }

  leave() { this.setFlowsVisible(false); }

  /** 一键复位：停止喷灌，还原节能模式、储能电量与雨水回用累计统计 */
  reset() {
    if (this.rain.irrigating) this.setIrrigation(false);
    this.ecoMode = false;
    this.state.soc = 55;
    this.state.battery = 0;
    this.rain.level = 0.35;
    this.rain.collected = 0;
    this.rain.reused = 0;
    this.rain.inflow = 0;
    this.rain.outflow = 0;
    this.lastHour = this.app.clock.hour;
    this.ecoToggle?.refresh();
    this.tankToggle?.refresh();
    this.irrigateToggle?.refresh();
  }

  update(dt: number) {
    for (const f of Object.values(this.flows) as FlowLine[]) f.update(dt);
    for (const f of Object.values(this.rainFlows) as FlowLine[]) f.update(dt);
    this.spray.update(dt);
    // 热泵风扇转动
    const h = this.app.clock.hour;
    this.app.devices.registry.getRotating('heatpump')?.setRunning(h > 17 && h < 19.5);
  }

  slowUpdate(dt: number, active: boolean) {
    // 模拟时间前进了多少小时（播放时按倍速，暂停时按真实时间）
    let dh = this.app.clock.hour - this.lastHour;
    if (dh < 0) dh += 24;
    if (dh > 2) dh = 0; // 手动拖动时间条时不累计
    this.lastHour = this.app.clock.hour;
    this.step(Math.max(dh, dt / 3600));
    this.stepRain(Math.max(dh, dt / 3600));
    this.refreshScene();
    if (active) this.rainStats?.refresh();
    if (active) this.stats.refresh();
  }
}
