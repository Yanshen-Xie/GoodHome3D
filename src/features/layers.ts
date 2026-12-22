// 分层查看：楼层显示、剖切高度、图层开关、环境参数热力图（每层一张）、活动热力图、地下蓄水池剖切。
import * as THREE from 'three';
import { FLOORS, INDOOR_ROOMS, LANDMARKS, RAIN_TANK, STOVE, floorOfY, inRoom, roomAt, roomCenter, type Room, type RoomAnchorX, type RoomAnchorZ } from '../scene/layout.js';
import { sectionPlane } from '../scene/common.js';
import { METRICS, type EnvMetricKey } from '../systems/envModel.js';
import { colorMap } from '../systems/heatmap.js';
import { section, subTabs, toggle, slider, buttonGroup, button, el, type Refreshable } from '../ui/ui.js';
import type { HeatmapControl, HeatmapMetric, LayersServices } from './services.js';

// “三口之家 + 老人”一天的典型作息：按房间相对坐标推导，睡眠时按较低权重计入活动热力
const daySpot = (
  who: string,
  roomId: string,
  ax: RoomAnchorX,
  az: RoomAnchorZ,
  hours: number,
  sleep?: boolean,
): [string, number, [number, number], number, boolean?] => {
  const s = inRoom(roomId, ax, az);
  return [who, s.floor, [s.x, s.z], hours, sleep];
};

const FAMILY_DAY: [string, number, [number, number], number, boolean?][] = [
  daySpot('爸爸', 'master', { fromW: 2.2 }, { fromN: 1.9 }, 8, true),
  daySpot('爸爸', 'dining', { fromCX: 0 }, { fromS: 0.9 }, 1.5),
  daySpot('爸爸', 'living', { fromW: 1.5 }, { fromCZ: -0.05 }, 2.5),
  daySpot('爸爸', 'study', { fromW: 1.9 }, { fromS: 1.7 }, 2),
  daySpot('爸爸', 'bath2', { fromW: 1.3 }, { fromS: 1.5 }, 0.8),
  daySpot('妈妈', 'master', { fromW: 2.2 }, { fromN: 1.9 }, 8, true),
  daySpot('妈妈', 'kitchen', { fromE: 1.3 }, { fromS: 1.45 }, 2.2),
  daySpot('妈妈', 'kitchen', { fromCX: 0 }, { fromN: 1.4 }, 1.0),
  daySpot('妈妈', 'dining', { fromCX: 0 }, { fromS: 0.9 }, 1.5),
  daySpot('妈妈', 'living', { fromW: 1.5 }, { fromCZ: -0.05 }, 2.0),
  daySpot('妈妈', 'utility', { fromW: 1.7 }, { fromS: 0.55 }, 0.8),
  daySpot('妈妈', 'family', { fromCX: 0.4 }, { fromN: 1.5 }, 1.5),
  daySpot('孩子', 'kid', { fromW: 0.75 }, { fromN: 1.4 }, 9, true),
  daySpot('孩子', 'kid', { fromW: 2.5 }, { fromN: 1.9 }, 3),
  daySpot('孩子', 'dining', { fromW: 1.3 }, { fromS: 0.9 }, 1.5),
  daySpot('孩子', 'family', { fromCX: 0.4 }, { fromCZ: 0.05 }, 2.0),
  daySpot('孩子', 'balcony', { fromCX: 0 }, { fromN: 0.7 }, 0.8),
  daySpot('老人', 'elder', { fromW: 1.8 }, { fromN: 2.2 }, 10, true),
  daySpot('老人', 'elder', { fromW: 0.8 }, { fromS: 1.1 }, 2.5),
  daySpot('老人', 'living', { fromW: 1.5 }, { fromS: 1.9 }, 3),
  daySpot('老人', 'dining', { fromE: 1.3 }, { fromS: 0.9 }, 1.5),
  daySpot('老人', 'bath1', { fromW: 1.6 }, { fromS: 1.0 }, 1.0),
];

/** 热力图的局部差异源：在 (x, z) 半径 r 内把数值拉向 value */
interface HeatSource { x: number; z: number; r: number; value: number; room: string; floor: number }

export class LayersFeature implements HeatmapControl {
  app: LayersServices;
  cutSlider?: Refreshable<HTMLDivElement>;
  groupBtns?: Refreshable<HTMLDivElement>;
  layerToggles: Refreshable<HTMLDivElement>[] = [];
  legend: HTMLElement;
  metric: HeatmapMetric;
  private readonly metricListeners: (() => void)[] = [];
  declare suggest: HTMLDivElement;
  valueLabels: ReturnType<LayersServices['makeLabel']>[];

  constructor(app: LayersServices) {
    this.app = app;
    this.metric = 'none';
    app.onViewChange(() => this.cutSlider?.refresh());
    this.valueLabels = INDOOR_ROOMS.map((r) => {
      const c = roomCenter(r);
      const l = app.makeLabel('', 'room', c.x, c.y + 0.4, c.z);
      l.visible = false;
      l.userData.room = r;
      return l;
    });
    this.legend = document.getElementById('legend')!;
    this.buildFamilyActivity();
  }

  get heatmaps() { return this.app.heatmaps; }

  // 典型作息 → 活动密度：停留地点按时长累加；相邻地点之间沿 A* 路线（含楼梯）累加"走动"
  buildFamilyActivity() {
    for (const h of this.heatmaps) h.clearDensity();
    const nav = this.app.nav;
    const prev: Record<string, [number, number, number]> = {};
    for (const [who, floor, [x, z], hours, sleep] of FAMILY_DAY) {
      this.heatmaps[floor].addActivity(x, z, hours * (sleep ? 0.5 : 3), sleep ? 0.45 : 0.7);
      const p = prev[who];
      if (p) {
        const path = nav.findPath({ x: p[1], z: p[2], floor: p[0] }, { x, z, floor });
        if (path) for (let i = 0; i < path.length - 1; i++) {
          const a = path[i], b = path[i + 1];
          const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.3));
          for (let k = 0; k <= n; k++) {
            const y = a.y + (b.y - a.y) * k / n;
            this.heatmaps[floorOfY(y)].addActivity(a.x + (b.x - a.x) * k / n, a.z + (b.z - a.z) * k / n, 0.5, 0.35);
          }
        }
      }
      prev[who] = [floor, x, z];
    }
  }

  onChange(listener: () => void) { this.metricListeners.push(listener); }

  /** 选择热力图：none | temp | rh | pm | co2 | noise | activity；floor 指定显示哪一层 */
  setHeatmap(metric: HeatmapMetric, floor?: number) {
    this.metric = metric;
    for (const h of this.heatmaps) h.mesh.visible = metric !== 'none';
    for (const l of this.valueLabels) l.visible = metric !== 'none' && metric !== 'activity';
    if (metric !== 'none') {
      this.app.setCut(null);
      const f = floor ?? (this.app.view === 1 ? 1 : 0);
      this.app.viewFloor(f as 0 | 1);
      this.app.flyTo(f ? [0, 20.5, 7.5] : [0, 17.5, 7.5], [0, FLOORS[f].y, 0.3], 0.9);
    }
    this.drawLegend();
    this.redraw();
    this.groupBtns?.refresh();
    for (const listener of this.metricListeners) listener();
  }

  drawLegend() {
    const lg = this.legend;
    if (this.metric === 'none') { lg.classList.remove('show'); return; }
    const stops = [0, 0.25, 0.5, 0.75, 1].map((t) => `rgb(${colorMap(t).join(',')}) ${t * 100}%`).join(',');
    let title, lo, hi, mid;
    if (this.metric === 'activity') { title = '活动热力（停留与走动频率）'; lo = '低频'; hi = '高频'; mid = ''; }
    else { const m = METRICS[this.metric]; title = `${m.name}（${m.unit}）  舒适范围 ${m.good[0]}~${m.good[1]}`; lo = m.min; hi = m.max; mid = (m.min + m.max) / 2; }
    lg.innerHTML = `<div>${title}</div><div class="bar" style="background:linear-gradient(90deg,${stops})"></div><div class="ticks"><span>${lo}</span><span>${mid}</span><span>${hi}</span></div>`;
    lg.classList.add('show');
  }

  // 局部差异源：空调出风口、开着的窗户、灶台、人……（每个源带楼层）
  sources(metric: EnvMetricKey) {
    const app = this.app, env = app.envModel, out: HeatSource[] = [];
    const add = (x: number, z: number, floor: number, r: number, value: number) => { const rm = roomAt(x, z, floor); if (rm && !rm.outdoor) out.push({ x, z, r, value, room: rm.id, floor }); };
    const registry = app.devices.registry;
    for (const d of registry.byType('ac')) {
      const climate = registry.getClimate(d.id);
      if (climate?.isOn() && metric === 'temp') {
        const outlet = climate.getOutlet?.();
        const p = outlet?.position, n = outlet?.direction;
        if (p && n) add(p.x + n.x * 1.2, p.z + n.z * 1.2, d.floor ?? 0, 2.4, climate.getSetpoint() - 1);
      }
    }
    for (const w of app.openings.list(['window', 'slide'])) {
      if (!w.isOpen()) continue;
      const { center: p, normal: n } = w.getFrame();
      const v = { temp: env.outdoor.temp, rh: env.outdoor.rh, pm: env.outdoor.pm, co2: 430, noise: env.outdoor.noise - 5 }[metric];
      for (const s of [1, -1]) add(p.x + n.x * s * 0.7, p.z + n.z * s * 0.7, w.floor, 2.0, v);
    }
    const fire = app.home.fireActive;
    if (fire || app.people.list.some((p) => p.activity.includes('做饭'))) {
      const v = { temp: fire ? 60 : env.rooms.kitchen.temp + 4, rh: env.rooms.kitchen.rh + 10, pm: fire ? 500 : env.rooms.kitchen.pm + 60, co2: 1400, noise: 55 }[metric];
      add(STOVE.x, STOVE.z, STOVE.floor, fire ? 3.5 : 1.6, v);
    }
    if (metric === 'co2' || metric === 'noise') for (const p of app.people.list) if (p.room && p.object.visible && env.rooms[p.room]) add(p.x, p.z, p.floor, 1.4, metric === 'co2' ? env.rooms[p.room].co2 + 350 : env.rooms[p.room].noise + 8);
    const ventilation = registry.getVentilation('fresh-air');
    if (metric === 'pm' && ventilation?.isOn()) for (const v of ventilation.getOutlets?.() ?? []) add(v.x, v.z, v.floor, 1.3, 3);
    if (metric === 'temp' && app.sun.elevation > 5 && app.clock.weather !== 'rainy' && !app.home.shadingOn) {
      for (const s of LANDMARKS.sunSpots) add(s.x, s.z, s.floor, 1.6, env.rooms[s.room].temp + 2.5 * app.sunFactor);
    }
    return out;
  }

  redraw() {
    const m = this.metric, app = this.app;
    if (m === 'none') return;
    if (m === 'activity') { for (const h of this.heatmaps) h.drawDensity(); return; }
    const metric = METRICS[m];
    const values: Record<string, number> = {};
    for (const r of INDOOR_ROOMS) values[r.id] = app.envModel.rooms[r.id][m];
    const src = this.sources(m);
    this.heatmaps.forEach((h, f) => h.drawField(metric, values, src.filter((s) => s.floor === f)));
    for (const l of this.valueLabels) {
      const r = l.userData.room as Room, v = values[r.id];
      const ok = v >= metric.good[0] && v <= metric.good[1];
      l.element.innerHTML = `${r.name} <b style="color:${ok ? '#2e9d57' : '#d64541'}">${v.toFixed(metric.digits)}</b>${metric.unit}`;
    }
  }

  buildPanel(root: HTMLElement) {
    const app = this.app;
    const s1 = section('楼层与剖切', '选择只看一层或二层，或拖动剖切高度从上往下"切开"房屋，查看各层空间关系与内部布置。剖切使用裁剪平面实现：高于该高度的构件不绘制。');
    s1.append(el('div', { class: 'btns' },
      button('整栋', () => { app.setCut(null); app.viewFloor('all'); app.flyTo([24, 16, 28], [0, 3, 0]); }),
      button('一层平面', () => { app.setCut(null); app.viewFloor(0); app.flyTo([0, 17.5, 7.5], [0, 0, 0.3], 0.9); }, 'primary'),
      button('二层平面', () => { app.setCut(null); app.viewFloor(1); app.flyTo([0, 20.5, 7.5], [0, 3.2, 0.3], 0.9); }, 'primary'),
      button('剖面透视', () => { app.setCut(4.6); app.flyTo([16, 14, 16], [0, 2, 0]); }),
    ));
    this.cutSlider = slider('剖切高度', 0.6, 9.0, 0.05, () => Math.min(9, app.manualCut ?? sectionPlane.constant), (v) => app.setCut(v), (v) => (v >= 8.9 ? '不剖切' : v.toFixed(2) + ' m'));
    s1.append(this.cutSlider);
    const layer = (label: string, obj: THREE.Object3D) => toggle(label, () => obj.visible, (v) => { obj.visible = v; });
    const layers = app.sceneLayers;
    this.layerToggles = [
      layer('墙体', layers.walls),
      layer('门窗', layers.openings),
      layer('家具', layers.furniture),
      layer('智能设备与设施', layers.devices),
      layer('室外环境', layers.outdoor),
      toggle('地下雨水蓄水池剖切', () => app.outdoor.isTankSectionVisible(), (v) => { app.outdoor.showTankSection(v); if (v) app.flyTo([RAIN_TANK.x + 2.7, 6.3, RAIN_TANK.z - 3.0], [RAIN_TANK.x, -0.7, RAIN_TANK.z]); }),
    ];
    s1.append(...this.layerToggles);

    const s2 = section('环境参数分布', '各房间温度、湿度、PM2.5 等来自室内环境模拟（与门窗、空调、新风、日照、人员联动），按“红→黄→蓝”由高到低着色。先选参数，再选择查看一层 / 二层。');
    this.groupBtns = buttonGroup<HeatmapMetric>([
      { label: '关闭', value: 'none' }, { label: '温度', value: 'temp' }, { label: '湿度', value: 'rh' },
      { label: 'PM2.5', value: 'pm' }, { label: 'CO₂', value: 'co2' }, { label: '噪声', value: 'noise' }, { label: '活动热力', value: 'activity' },
    ], () => this.metric, (v) => this.setHeatmap(v));
    s2.append(this.groupBtns);
    s2.append(el('div', { class: 'btns', style: 'margin-top:6px' },
      button('查看一层', () => this.setHeatmap(this.metric === 'none' ? 'temp' : this.metric, 0)),
      button('查看二层', () => this.setHeatmap(this.metric === 'none' ? 'temp' : this.metric, 1)),
    ));

    const s3 = section('活动热力图（三口之家 + 老人）', '按一家四口一天的典型作息（停留地点与时长、房间和楼层之间的走动路线）累积生成，并实时叠加三位居民的走动轨迹。');
    this.suggest = el('div', { class: 'hint' });
    s3.append(this.suggest);
    s3.append(el('div', { class: 'btns', style: 'margin-top:6px' },
      button('一层活动热力', () => this.setHeatmap('activity', 0), 'primary'),
      button('二层活动热力', () => this.setHeatmap('activity', 1), 'primary'),
      button('重新生成', () => { this.buildFamilyActivity(); this.redraw(); this.updateSuggest(); }),
    ));
    this.updateSuggest();

    root.append(subTabs([
      { id: 'cut', label: '楼层剖切', content: s1 },
      { id: 'heatmap', label: '环境热力', content: s2 },
      { id: 'activity', label: '活动轨迹', content: s3 },
    ], 'cut'));
  }

  // 两层合计的活动占比 → 布局建议
  updateSuggest() {
    const sums: Record<string, number> = {};
    let total = 0;
    for (const h of this.heatmaps) for (const [k, v] of Object.entries(h.roomShares(true)) as [string, number][]) { sums[k] = v; total += v; }
    const sorted = INDOOR_ROOMS.map((r) => ({ r, s: (sums[r.id] ?? 0) / (total || 1) })).sort((a, b) => b.s - a.s);
    const pct = (x: { r: Room; s: number }) => (x.s * 100).toFixed(0) + '%';
    const name = (r: Room) => (r.floor ? '二层' : '一层') + r.name;
    this.suggest.innerHTML =
      `<b>高频活动区：</b>${sorted.slice(0, 4).map((x) => `${name(x.r)}（${pct(x)}）`).join('、')}<br>` +
      `建议：高频区增加收纳和插座，加强照明与通风；厨房—餐厅—客厅动线保持通畅。<br>` +
      `<b>低频活动区：</b>${sorted.slice(-3).map((x) => `${name(x.r)}（${pct(x)}）`).join('、')}<br>` +
      `建议：低频空间可兼作储藏、健身或多功能房。`;
  }

  enter() {
    this.cutSlider?.refresh();
    this.layerToggles?.forEach((t) => t.refresh());
  }

  /** 一键复位：恢复全部建筑与场景图层可见性、关闭地下蓄水池剖切并同步面板开关 */
  reset() {
    const layers = this.app.sceneLayers;
    for (const obj of [layers.house, layers.walls, layers.openings, layers.furniture, layers.devices, layers.outdoor]) {
      obj.visible = true;
    }
    this.app.outdoor.showTankSection(false);
    this.cutSlider?.refresh();
    this.layerToggles?.forEach((t) => t.refresh());
  }

  slowUpdate() {
    for (const p of this.app.people.list) if (p.room && p.object.visible) this.heatmaps[p.floor].addActivity(p.x, p.z, 0.02, 0.4);
    if (this.metric !== 'none') this.redraw();
  }
}
