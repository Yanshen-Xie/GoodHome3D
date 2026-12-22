// 数据大屏：覆盖在三维场景左右两侧的现代暗色磨砂玻璃指挥舱，中间留出宽阔三维建筑展示窗。
// 图表用 ECharts：雷达图（六维特征指数）、仪表盘（实时能源）、饼图（用电分项）、柱状图（各房间温度）、
// 折线图（能源趋势）、环形图（设备状态），以及告警事件列表。数据每 0.5 秒刷新。
import type { ECharts } from 'echarts/core';
import { INDOOR_ROOMS } from '../scene/layout.js';
import type { FeatureServices, LogLevel } from '../features/services.js';
import { el, initChart } from './ui.js';

export interface AppEvent {
  readonly time: string;
  readonly level: LogLevel;
  readonly text: string;
}

export type DashboardServices = Pick<FeatureServices, 'flyTo' | 'viewFloor' | 'clock' | 'devices' | 'envModel' | 'outdoor' | 'home'>
  & { readonly events: readonly AppEvent[] };

const FONT = 'PingFang SC, Microsoft YaHei, sans-serif';
const txt = { color: '#cbd5e1', fontFamily: FONT, fontSize: 11 };
const mutedAxis = { color: '#94a3b8', fontFamily: FONT, fontSize: 10 };

type DashboardChartKey = 'radar' | 'gauge' | 'pie' | 'temp' | 'trend' | 'devs';

export class Dashboard {
  alarmBox: HTMLDivElement;
  app: DashboardServices;
  charts: Record<DashboardChartKey, ECharts> | null;
  els: Record<DashboardChartKey, HTMLDivElement>;
  kpi: HTMLDivElement;
  root: HTMLDivElement;
  trend: { t: string[]; pv: number[]; load: number[] };
  visible: boolean;

  constructor(app: DashboardServices) {
    this.app = app;
    this.visible = false;
    this.root = el('div', { id: 'dash' });
    const mk = (title: string, h: number, subtitle = '') => {
      const body = el('div', { class: 'dash-chart', style: `height:${h}px` });
      const head = el('div', { class: 'dash-title' }, el('span', {}, title), subtitle ? el('small', {}, subtitle) : null);
      return { card: el('div', { class: 'dash-card' }, head, body), body };
    };
    this.kpi = el('div', { class: 'dash-kpi' });
    const radar = mk('“好房子”综合评价', 196, '实时六维指数');
    const gauge = mk('实时能源监控', 138, '光伏 / 负荷 / 储能');
    const pie = mk('今日用电分项', 176, '实时功率分布');
    const temp = mk('各房间温度', 228, '℃ · 绿色舒适带');
    const trend = mk('能源趋势', 150, 'kW');
    const devs = mk('设备健康状态', 132, '在线监控');
    this.alarmBox = el('div', { class: 'dash-alarms' });
    const alarms = el('div', { class: 'dash-card' }, el('div', { class: 'dash-title' }, el('span', {}, '实时告警与事件'), el('small', {}, '最新动态')), this.alarmBox);
    this.root.append(
      el('div', { class: 'dash-col left' }, radar.card, gauge.card, pie.card),
      el('div', { class: 'dash-col right' }, temp.card, trend.card, devs.card, alarms),
      this.kpi,
    );
    document.body.append(this.root);
    this.els = { radar: radar.body, gauge: gauge.body, pie: pie.body, temp: temp.body, trend: trend.body, devs: devs.body };
    this.charts = null;
    this.trend = { t: [], pv: [], load: [] };
  }

  /** 移除大屏页面元素（图表实例由 disposeAllCharts 统一释放） */
  dispose() {
    this.root.remove();
    this.charts = null;
  }

  toggle() {
    this.visible = !this.visible;
    this.root.classList.toggle('show', this.visible);
    document.body.classList.toggle('dash-on', this.visible);
    if (this.visible) {
      if (!this.charts) {
        this.charts = {
          radar: initChart(this.els.radar),
          gauge: initChart(this.els.gauge),
          pie: initChart(this.els.pie),
          temp: initChart(this.els.temp),
          trend: initChart(this.els.trend),
          devs: initChart(this.els.devs),
        };
      }
      requestAnimationFrame(() => {
        this.resize();
        this.slowUpdate(true);
      });
      this.app.flyTo([24, 16, 28], [0, 3, 0]);
      this.app.viewFloor('all');
    }
  }

  resize() { if (this.charts) Object.values(this.charts).forEach((c) => c.resize()); }

  // 六维特征指数（0~100）：由当前实时状态连续计算（避免阈值处一刀切跳变）
  scores() {
    const app = this.app, env = app.envModel, registry = app.devices.registry;
    const rooms = INDOOR_ROOMS;
    // 落在舒适区间 [lo, hi] 内得 1 分，超出后在 span 跨度内线性衰减至 0
    const avgScore = (k: 'temp' | 'rh' | 'pm' | 'co2' | 'noise', lo: number, hi: number, span: number) => {
      let sum = 0;
      for (const r of rooms) {
        const v = env.rooms[r.id][k];
        const dist = v < lo ? lo - v : v > hi ? v - hi : 0;
        sum += Math.max(0, 1 - dist / span);
      }
      return sum / rooms.length;
    };
    const devices = registry.all();
    const faults = devices.filter((d) => registry.getStatus(d.id) === 'fault').length, warns = devices.filter((d) => registry.getStatus(d.id) === 'warning').length;
    const safety = Math.max(0, 100 - faults * 15 - warns * 6 - (app.home.fireActive ? 40 : 0) - (app.home.sosActive ? 15 : 0));
    const comfort = Math.round(55 * avgScore('temp', 20, 26, 6) + 45 * avgScore('rh', 40, 65, 25));
    const health = Math.round(50 * avgScore('pm', 0, 35, 65) + 50 * avgScore('co2', 0, 1000, 1000));
    const g = app.home.energy.state;
    const green = Math.round(Math.min(100, 50 + 50 * Math.min(1, (g.pv + Math.max(0, -g.battery)) / Math.max(0.1, g.load))));
    const smart = Math.round(100 * devices.filter((d) => registry.getStatus(d.id) !== 'fault').length / devices.length);
    const aging = 92 - (app.home.sosActive ? 20 : 0) - (app.home.fallActive ? 20 : 0);
    return { 安全: safety, 舒适: comfort, 健康: health, 绿色: green, 智慧: smart, 适老: aging };
  }

  slowUpdate(force = false) {
    const app = this.app;
    const g = app.home.energy;
    // 趋势数据一直记录，打开大屏时就有历史曲线
    this.trend.t.push(app.clock.hour.toFixed(2)); this.trend.pv.push(+g.state.pv.toFixed(2)); this.trend.load.push(+g.state.load.toFixed(2));
    if (this.trend.t.length > 120) {
      this.trend.t.shift();
      this.trend.pv.shift();
      this.trend.load.shift();
    }
    if (!this.visible && !force) return;
    const c = this.charts;
    if (!c) return;
    const sc = this.scores();
    c.radar.setOption({
      textStyle: txt,
      radar: {
        indicator: Object.keys(sc).map((k) => ({ name: k, max: 100 })),
        radius: '64%',
        splitNumber: 5,
        axisName: { color: '#cbd5e1', fontSize: 11 },
        splitLine: { lineStyle: { color: 'rgba(148, 163, 184, 0.18)' } },
        splitArea: { areaStyle: { color: ['rgba(56, 189, 248, 0.06)', 'rgba(15, 23, 42, 0.02)'] } },
        axisLine: { lineStyle: { color: 'rgba(148, 163, 184, 0.22)' } },
      },
      series: [{
        type: 'radar',
        symbolSize: 5,
        data: [{
          value: Object.values(sc),
          name: '当前',
          areaStyle: { color: 'rgba(56, 189, 248, 0.24)' },
          lineStyle: { color: '#38bdf8', width: 2 },
          itemStyle: { color: '#7dd3fc' },
          label: { show: true, color: '#f8fafc', fontSize: 10, distance: 3 },
        }],
      }],
      animation: false,
    });
    const gauge = (name: string, value: number, max: number, center: [string, string], color: string, unit: string) => ({
      type: 'gauge', center, radius: '62%', min: 0, max, startAngle: 215, endAngle: -35, splitNumber: 4,
      progress: { show: true, width: 6, roundCap: true, itemStyle: { color } },
      axisLine: { roundCap: true, lineStyle: { width: 6, color: [[1, 'rgba(148, 163, 184, 0.16)']] } },
      axisTick: { show: false }, splitLine: { show: false }, axisLabel: { show: false }, pointer: { show: false },
      title: { offsetCenter: [0, '72%'], color: '#94a3b8', fontSize: 10.5 },
      detail: { offsetCenter: [0, '6%'], color: '#f8fafc', fontSize: 13, fontWeight: 600, formatter: `{value}${unit}` },
      data: [{ value: +value.toFixed(value < 10 ? 2 : 0), name }],
    });
    c.gauge.setOption({
      textStyle: txt,
      series: [
        gauge('光伏发电', g.state.pv, 10, ['18%', '52%'], '#fbbf24', 'kW'),
        gauge('家庭用电', g.state.load, 6, ['50%', '52%'], '#fb923c', 'kW'),
        gauge('储能电量', g.state.soc, 100, ['82%', '52%'], '#34d399', '%'),
      ],
      animation: false,
    });
    const bd = g.loadBreakdown();
    c.pie.setOption({
      textStyle: txt,
      tooltip: { trigger: 'item', backgroundColor: 'rgba(15,23,42,0.92)', borderColor: 'rgba(148,163,184,0.2)', textStyle: { color: '#f8fafc', fontSize: 11 }, formatter: '{b}：{c} kW（{d}%）' },
      legend: { orient: 'vertical', right: 0, top: 'middle', textStyle: mutedAxis, itemWidth: 8, itemHeight: 8, itemGap: 6 },
      series: [{
        type: 'pie', radius: ['46%', '72%'], center: ['33%', '50%'],
        itemStyle: { borderRadius: 4, borderColor: 'rgba(15, 23, 42, 0.65)', borderWidth: 1.5 },
        label: { show: false },
        data: Object.entries(bd as Record<string, number>).map(([name, value]) => ({ name, value: +value.toFixed(2) })),
        color: ['#38bdf8', '#fbbf24', '#fb923c', '#f87171', '#34d399', '#a78bfa', '#94a3b8'],
      }],
      animation: false,
    });
    const env = app.envModel;
    const rooms = INDOOR_ROOMS;
    c.temp.setOption({
      textStyle: txt,
      grid: { left: 68, right: 14, top: 6, bottom: 20 },
      xAxis: { type: 'value', min: 16, max: 36, axisLabel: mutedAxis, splitLine: { lineStyle: { color: 'rgba(148, 163, 184, 0.1)' } } },
      yAxis: {
        type: 'category',
        data: rooms.map((r) => (r.floor ? '二·' : '一·') + r.name.replace('无障碍', '').replace(/^[一二]层/, '').replace('家庭起居室', '起居室').replace('门厅/玄关', '门厅')),
        axisLabel: mutedAxis,
        axisLine: { show: false },
        axisTick: { show: false },
      },
      series: [{
        type: 'bar', barWidth: 7,
        itemStyle: { borderRadius: [0, 4, 4, 0] },
        data: rooms.map((r) => {
          const v = +env.rooms[r.id].temp.toFixed(1);
          return { value: v, itemStyle: { color: v > 28 ? '#f87171' : v > 26 ? '#fbbf24' : v < 20 ? '#38bdf8' : '#34d399' } };
        }),
        markArea: { silent: true, itemStyle: { color: 'rgba(52, 211, 153, 0.08)' }, data: [[{ xAxis: 20 }, { xAxis: 26 }]] },
      }],
      animation: false,
    });
    c.trend.setOption({
      textStyle: txt,
      grid: { left: 32, right: 8, top: 24, bottom: 16 },
      legend: { top: 0, textStyle: mutedAxis, itemWidth: 10, itemHeight: 4 },
      xAxis: { type: 'category', data: this.trend.t, show: false },
      yAxis: { type: 'value', axisLabel: mutedAxis, splitLine: { lineStyle: { color: 'rgba(148, 163, 184, 0.1)' } } },
      series: [
        { name: '光伏发电', type: 'line', data: this.trend.pv, showSymbol: false, smooth: true, lineStyle: { color: '#fbbf24', width: 2 }, itemStyle: { color: '#fbbf24' }, areaStyle: { color: 'rgba(251, 191, 36, 0.16)' } },
        { name: '家庭用电', type: 'line', data: this.trend.load, showSymbol: false, smooth: true, lineStyle: { color: '#fb923c', width: 2 }, itemStyle: { color: '#fb923c' } },
      ],
      animation: false,
    });
    const cnt = { 正常: 0, 预警: 0, 故障: 0 };
    const deviceRegistry = app.devices.registry;
    const devices = deviceRegistry.all().filter((d) => d.module);
    for (const d of devices) {
      const status = deviceRegistry.getStatus(d.id);
      cnt[status === 'fault' ? '故障' : status === 'warning' ? '预警' : '正常']++;
    }
    c.devs.setOption({
      textStyle: txt,
      legend: { orient: 'vertical', right: 8, top: 'middle', textStyle: mutedAxis, itemWidth: 8, itemHeight: 8 },
      series: [{
        type: 'pie', radius: ['52%', '76%'], center: ['33%', '50%'],
        itemStyle: { borderRadius: 4, borderColor: 'rgba(15, 23, 42, 0.65)', borderWidth: 1.5 },
        label: { show: true, position: 'center', formatter: () => `${devices.length}\n台在线`, color: '#f8fafc', fontSize: 12, lineHeight: 16 },
        data: Object.entries(cnt).map(([name, value]) => ({ name, value })),
        color: ['#34d399', '#fbbf24', '#f87171'],
      }],
      animation: false,
    });
    const html = app.events.slice(0, 14).map((e) => `<div class="${e.level}"><span>${e.time}</span>${e.text}</div>`).join('') || '<div>暂无事件</div>';
    if (this.alarmBox.innerHTML !== html) this.alarmBox.innerHTML = html;
    const kpi = [
      ['室外温度', app.envModel.outdoor.temp.toFixed(1), '℃'],
      ['今日发电', g.todayPV().toFixed(1), 'kWh'],
      ['今日减碳', (g.todayPV() * 0.5703).toFixed(1), 'kg'],
      ['雨水蓄水', (app.outdoor.getTankLevel() * 8).toFixed(1), 'm³'],
      ['在线设备', devices.length, '台'],
      ['待处理告警', devices.filter((d) => ['fault', 'warning'].includes(deviceRegistry.getStatus(d.id) ?? 'normal')).length, '项'],
    ];
    this.kpi.innerHTML = kpi.map(([k, v, u]) => `<div class="dash-kpi-item"><div class="k">${k}</div><div class="v">${v}<small>${u}</small></div></div>`).join('');
  }
}
