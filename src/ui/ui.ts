// 界面辅助函数：用少量代码创建按钮、滑块、开关、数值卡片、子页签、折叠日志、图表容器等。
// 按需引入 ECharts 模块并注册，大幅缩减离线单文件体积与冷启动脚本解析耗时。
import * as echarts from 'echarts/core';
import { LineChart, BarChart, PieChart, RadarChart, GaugeChart } from 'echarts/charts';
import {
  TitleComponent,
  TooltipComponent,
  LegendComponent,
  GridComponent,
  RadarComponent,
  MarkLineComponent,
  MarkAreaComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';

echarts.use([
  LineChart, BarChart, PieChart, RadarChart, GaugeChart,
  TitleComponent, TooltipComponent, LegendComponent, GridComponent,
  RadarComponent, MarkLineComponent, MarkAreaComponent,
  CanvasRenderer,
]);

export type Refreshable<T extends HTMLElement = HTMLElement> = T & { refresh(): void };
export type ChartContainer = HTMLDivElement & { getChart(): echarts.ECharts; _chart?: echarts.ECharts };
export type LogContainer = HTMLDivElement & {
  add(time: string, text: string, cls?: string): void;
  clear(): void;
  _onAdd?: (time: string, text: string, cls: string) => void;
  _onClear?: () => void;
};
export interface SubTabItem {
  id: string;
  label: string;
  content: HTMLElement | HTMLElement[];
  onShow?: () => void;
}
export type SubTabsContainer = HTMLDivElement & {
  activate(id: string): void;
  getActive(): string;
};

export type ElChild = Node | string | number | boolean | null | undefined | readonly ElChild[];
export type ElAttrValue = string | number | boolean | null | undefined | ((event: never) => void);
export type ElAttrs = Record<string, ElAttrValue>;

/** 创建 DOM 元素：el('div', {class:'x'}, 子元素或文字...) */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs?: ElAttrs, ...children: ElChild[]): HTMLElementTagNameMap[K];
export function el(tag: string, attrs?: ElAttrs, ...children: ElChild[]): HTMLElement;
export function el(tag: string, attrs: ElAttrs = {}, ...children: ElChild[]): HTMLElement {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = String(v);
    else if (k === 'style') e.style.cssText = String(v);
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v as EventListener);
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  const appendChild = (c: ElChild) => {
    if (c == null || c === false) return;
    if (Array.isArray(c)) { for (const item of c) appendChild(item); return; }
    e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  };
  for (const c of children) appendChild(c);
  return e;
}

/** 分区容器：长说明默认收进标题右侧的“? 说明”折叠按钮，平时只露出核心操作与关键指标 */
export function section(title: string, desc = '') {
  const s = el('div', { class: 'sec' });
  const head = el('div', { class: 'sec-head' }, el('h3', {}, title));
  s.append(head);
  if (desc) {
    const p = el('p', { class: 'desc collapsed' }, desc);
    const infoBtn = el('button', {
      type: 'button',
      class: 'info-toggle',
      title: '展开或收起原理说明',
      'aria-expanded': 'false',
      onclick: () => {
        const open = p.classList.toggle('collapsed') === false;
        infoBtn.classList.toggle('on', open);
        infoBtn.setAttribute('aria-expanded', String(open));
      },
    }, '? 说明');
    head.append(infoBtn);
    s.append(p);
  }
  return s;
}

/** 板块内紧凑子页签：切换子模块时自动触发新展示页签内的 ECharts 尺寸重算 */
export function subTabs(items: SubTabItem[], defaultId?: string): SubTabsContainer {
  const wrap = el('div', { class: 'subtabs-wrap' }) as SubTabsContainer;
  const bar = el('div', { class: 'subtabs', role: 'tablist' });
  const body = el('div', { class: 'subtab-body' });
  const btns = new Map<string, HTMLButtonElement>();
  const panes = new Map<string, HTMLDivElement>();
  const callbacks = new Map<string, (() => void) | undefined>();
  let activeId = '';

  const activate = (id: string) => {
    if (!panes.has(id)) return;
    activeId = id;
    for (const [k, b] of btns) {
      const on = k === id;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
    }
    for (const [k, p] of panes) {
      const on = k === id;
      p.style.display = on ? '' : 'none';
      p.classList.toggle('active', on);
    }
    const pane = panes.get(id)!;
    const cb = callbacks.get(id);
    requestAnimationFrame(() => {
      resizeChartsIn(pane);
      cb?.();
      resizeChartsIn(pane);
    });
  };

  for (const item of items) {
    const b = el('button', {
      type: 'button',
      class: 'subtab',
      role: 'tab',
      'data-subtab': item.id,
      onclick: () => activate(item.id),
    }, item.label) as HTMLButtonElement;
    bar.append(b);
    btns.set(item.id, b);

    const pane = el('div', { class: 'subtab-pane', 'data-subtab': item.id, style: 'display:none' });
    const nodes = Array.isArray(item.content) ? item.content : [item.content];
    for (const n of nodes) pane.append(n);
    body.append(pane);
    panes.set(item.id, pane);
    callbacks.set(item.id, item.onShow);
  }

  wrap.append(bar, body);
  wrap.activate = activate;
  wrap.getActive = () => activeId;
  if (items.length) activate(defaultId ?? items[0].id);
  return wrap;
}

/** 底部可展开日志条：常态只占一行显示最新事件与未读徽章，点击展开查看完整记录 */
export function collapsibleLog(title: string, box: LogContainer) {
  const drawer = el('div', { class: 'log-drawer' });
  const dot = el('span', { class: 'log-dot' });
  const preview = el('span', { class: 'log-preview' }, '等待事件…');
  const badge = el('span', { class: 'log-badge', style: 'display:none' }, '0');
  const arrow = el('span', { class: 'log-arrow' }, '▾');
  const body = el('div', { class: 'log-drawer-body' }, box);
  let open = false;
  let unread = 0;

  const setOpen = (v: boolean) => {
    open = v;
    drawer.classList.toggle('open', open);
    head.setAttribute('aria-expanded', String(open));
    if (open) {
      unread = 0;
      badge.style.display = 'none';
      dot.classList.remove('alert', 'warn');
      box.scrollTop = box.scrollHeight;
    }
  };

  const head = el('button', {
    type: 'button',
    class: 'log-drawer-head',
    'aria-expanded': 'false',
    onclick: () => setOpen(!open),
  },
    el('span', { class: 'log-drawer-title' }, dot, title),
    preview,
    badge,
    arrow,
  );

  box._onAdd = (time, text, cls) => {
    preview.textContent = text;
    if (!open && time !== '--:--') {
      unread++;
      badge.textContent = unread > 99 ? '99+' : String(unread);
      badge.style.display = '';
      if (cls === 'err') { dot.classList.add('alert'); dot.classList.remove('warn'); }
      else if (cls === 'warn' && !dot.classList.contains('alert')) dot.classList.add('warn');
    }
  };
  box._onClear = () => {
    unread = 0;
    badge.style.display = 'none';
    dot.classList.remove('alert', 'warn');
    preview.textContent = '等待事件…';
  };

  drawer.append(head, body);
  return drawer;
}

export function button(label: string, onClick: (e: MouseEvent) => void, cls = '') {
  return el('button', { class: 'btn ' + cls, onclick: onClick }, label);
}

/** 一组互斥按钮（如场景模式），返回容器，调用 set(value) 可更新高亮 */
export function buttonGroup<T>(options: readonly { label: string; value: T }[], get: () => T, set: (value: T) => void) {
  const box = el('div', { class: 'btns' }) as Refreshable<HTMLDivElement>;
  const refresh = () => [...box.children].forEach((b, i) => b.classList.toggle('on', options[i].value === get()));
  options.forEach((o) => box.append(button(o.label, () => { set(o.value); refresh(); })));
  refresh();
  box.refresh = refresh;
  return box;
}

export function toggle(label: string, get: () => boolean, set: (value: boolean) => void) {
  const input = el('input', { type: 'checkbox' });
  input.checked = !!get();
  input.addEventListener('change', () => set(input.checked));
  const row = el('div', { class: 'row toggle-row' }, el('span', {}, label), el('label', { class: 'switch' }, input, el('span'))) as Refreshable<HTMLDivElement>;
  row.refresh = () => { input.checked = !!get(); };
  return row;
}

export function slider(
  label: string,
  min: number,
  max: number,
  step: number,
  get: () => number,
  set: (value: number) => void,
  fmt: (value: number) => string | number = (v) => v,
) {
  const input = el('input', { type: 'range', min, max, step });
  input.value = String(get());
  const val = el('span', { class: 'val' }, String(fmt(get())));
  input.addEventListener('input', () => { set(+input.value); val.textContent = String(fmt(+input.value)); });
  const row = el('div', { class: 'row' }, el('label', {}, label), input, val) as Refreshable<HTMLDivElement>;
  row.refresh = () => { input.value = String(get()); val.textContent = String(fmt(get())); };
  return row;
}

export function select<T extends string>(label: string, options: readonly { label: string; value: T }[], get: () => T, set: (value: T) => void) {
  const s = el('select', {}, ...options.map((o) => el('option', { value: o.value }, o.label)));
  s.value = get();
  s.addEventListener('change', () => set(s.value as T));
  const row = el('div', { class: 'row' }, el('label', {}, label), s) as Refreshable<HTMLDivElement>;
  row.refresh = () => { s.value = get(); };
  return row;
}

/**
 * 数值卡片组：items = [{k:'标题', v:()=>数值字符串, unit}]
 * 返回的容器有 refresh() 方法，每隔一段时间调用一次刷新数值。
 */
export function stats(items: readonly { k: string; v: () => string | number; unit?: string }[], cols = 2) {
  const box = el('div', { class: 'stats' + (cols === 3 ? ' three' : '') }) as Refreshable<HTMLDivElement>;
  const vals = items.map((it) => {
    const v = el('div', { class: 'v' });
    box.append(el('div', { class: 'stat' }, el('div', { class: 'k' }, it.k), v));
    return v;
  });
  const previous: string[] = [];
  box.refresh = () => items.forEach((it, i) => {
    const html = `${it.v()}${it.unit ? `<small>${it.unit}</small>` : ''}`;
    if (previous[i] !== html) vals[i].innerHTML = previous[i] = html;
  });
  box.refresh();
  return box;
}

/** 图表容器。echarts 需要在元素显示后才能正确计算尺寸，所以延迟初始化 */
// 页面上创建过的全部 ECharts 实例，应用重建时统一释放
const liveCharts = new Set<echarts.ECharts>();

/** 创建 ECharts 实例并登记，便于重建时释放 */
export function initChart(container: HTMLElement): echarts.ECharts {
  const instance = echarts.init(container, null, { renderer: 'canvas' });
  liveCharts.add(instance);
  return instance;
}

/** 重新调整某个容器内已创建且可见的图表尺寸 */
export function resizeChartsIn(root: HTMLElement) {
  for (const node of root.querySelectorAll('.chart')) {
    const c = (node as ChartContainer)._chart;
    if (c && (node as HTMLElement).offsetWidth > 0 && (node as HTMLElement).offsetHeight > 0) c.resize();
  }
}

/** 窗口拉伸时刷新所有可见的 ECharts 图表 */
export function resizeAllCharts() {
  for (const instance of liveCharts) {
    const dom = instance.getDom() as HTMLElement | null;
    if (dom && dom.offsetWidth > 0 && dom.offsetHeight > 0) instance.resize();
  }
}

/** 释放全部 ECharts 实例，返回释放的数量 */
export function disposeAllCharts(): number {
  const count = liveCharts.size;
  for (const instance of liveCharts) instance.dispose();
  liveCharts.clear();
  return count;
}

export function chart(height = 190) {
  const div = el('div', { class: 'chart', style: `height:${height}px` }) as ChartContainer;
  div.getChart = () => {
    if (!div._chart) div._chart = initChart(div);
    return div._chart;
  };
  return div;
}

export function logBox() {
  const box = el('div', { class: 'log' }) as LogContainer;
  box.add = (time, text, cls = '') => {
    box.append(el('div', { class: cls }, el('span', { class: 't' }, time), text));
    box.scrollTop = box.scrollHeight;
    box._onAdd?.(time, text, cls);
  };
  box.clear = () => {
    box.innerHTML = '';
    box._onClear?.();
  };
  return box;
}

export function hint(text: string) {
  const d = el('div', { class: 'hint' });
  d.innerHTML = text;
  return d;
}

/** 顶部弹出提示 */
export function toast(text: string, cls = '', ms = 2600) {
  const t = el('div', { class: cls }, text);
  document.getElementById('toast')?.append(t);
  setTimeout(() => t.remove(), ms);
}

/** 图表通用样式 */
export const chartBase = {
  grid: { left: 40, right: 12, top: 28, bottom: 24 },
  textStyle: { fontFamily: 'PingFang SC, Microsoft YaHei, sans-serif', fontSize: 11, color: '#475569' },
  tooltip: {
    trigger: 'axis',
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
    borderColor: 'rgba(15, 23, 42, 0.1)',
    textStyle: { color: '#0f172a', fontSize: 12 },
  },
  legend: { top: 0, itemWidth: 10, itemHeight: 6, textStyle: { fontSize: 11, color: '#475569' } },
};
