// 对象选择：鼠标点击 → 射线检测（Raycaster）→ 找到带信息的物体 → 高亮包围盒 + 右侧信息卡片。
import * as THREE from 'three';
import { el, toggle, slider, button } from '../ui/ui.js';
import { sectionPlane } from '../scene/common.js';
import { STATUS_TEXT } from '../scene/devices.js';
import type { DeviceRegistry } from '../scene/deviceRegistry.js';
import type { DeviceStatus, ModuleInfoControl } from '../modules/contracts.js';
import { roomById } from '../scene/layout.js';
import { Disposer } from './disposer.js';

export interface SelectionApp {
  scene: THREE.Scene;
  renderer: THREE.WebGLRenderer;
  camera: THREE.Camera;
  pickables: THREE.Object3D[];
  rig: { focus(obj: THREE.Object3D): void; mode?: string };
  devices: { registry: DeviceRegistry };
}

interface PickedInfo {
  deviceId?: string;
  name?: string;
  category?: string;
  room?: string;
  status?: DeviceStatus;
  func?: string;
  maintain?: string;
  data?: Record<string, unknown>;
  controls?: readonly (ModuleInfoControl & { fmt?: (v: number) => string | number })[];
}

export class Selection {
  app: SelectionApp;
  controlsBox: HTMLElement | null = null;
  dataTable: HTMLTableElement | null = null;
  helper: THREE.Box3Helper;
  mouse: THREE.Vector2;
  onSelect: ((obj: THREE.Object3D | null) => void) | null;
  panel: HTMLElement;
  raycaster: THREE.Raycaster;
  selected: THREE.Object3D | null;
  selectedInstanceId: number | null;
  private readonly events = new Disposer();

  constructor(app: SelectionApp) {
    this.app = app;
    this.raycaster = new THREE.Raycaster();
    this.mouse = new THREE.Vector2();
    this.selected = null;
    this.selectedInstanceId = null;
    this.helper = new THREE.Box3Helper(new THREE.Box3(), 0xffb300);
    this.helper.visible = false;
    (this.helper.material as THREE.Material).depthTest = false;
    this.helper.renderOrder = 10;
    app.scene.add(this.helper);
    this.panel = document.getElementById('info')!;
    this.onSelect = null;

    // 区分"点击"和"拖动旋转视角"：按下和抬起位置相差很小才算点击（漫游模式下屏蔽点选与双击）
    const dom = app.renderer.domElement;
    let down: { x: number; y: number; t: number } | null = null;
    this.events.listen(dom, 'pointerdown', (e) => {
      if (app.rig.mode === 'walk') { down = null; return; }
      down = { x: e.clientX, y: e.clientY, t: performance.now() };
    });
    this.events.listen(dom, 'pointerup', (e) => {
      if (app.rig.mode === 'walk' || !down || e.button !== 0) { down = null; return; }
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      if (moved < 5 && performance.now() - down.t < 500) this.pick(e.clientX, e.clientY);
      down = null;
    });
    this.events.listen(dom, 'dblclick', () => {
      if (app.rig.mode === 'walk') return;
      if (this.selected) app.rig.focus(this.selected);
    });
  }

  // 物体及其所有父节点都可见，才算可见
  visible(o: THREE.Object3D | null): boolean {
    for (let p: THREE.Object3D | null = o; p; p = p.parent) if (!p.visible) return false;
    return true;
  }

  pick(cx: number, cy: number) {
    if (this.app.rig.mode === 'walk') return;
    const r = this.app.renderer.domElement.getBoundingClientRect();
    this.mouse.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.mouse, this.app.camera);
    const hits = this.raycaster.intersectObjects(this.app.pickables, true);
    for (const h of hits) {
      if (!this.visible(h.object) || h.object.userData.noPick) continue;
      // 被剖切平面切掉的部分不能点
      const mesh = h.object as THREE.Mesh;
      const m = (Array.isArray(mesh.material) ? mesh.material[h.face?.materialIndex ?? 0] : mesh.material) as THREE.Material | undefined;
      const clipped = m?.clippingPlanes?.length && h.point.y > sectionPlane.constant;
      if (clipped) continue;
      if (m && m.opacity < 0.2 && m.transparent && !h.object.userData.info) continue;
      let o: THREE.Object3D | null = h.object;
      while (o && !o.userData.info) o = o.parent;
      if (o) {
        const instId = (o as THREE.InstancedMesh).isInstancedMesh && typeof h.instanceId === 'number' ? h.instanceId : null;
        this.select(o, instId);
        return;
      }
    }
    this.select(null);
  }

  private updateHelperBox(obj: THREE.Object3D, instanceId: number | null): void {
    const inst = obj as THREE.InstancedMesh;
    if (inst.isInstancedMesh && instanceId !== null && instanceId >= 0 && instanceId < inst.count && inst.geometry) {
      if (!inst.geometry.boundingBox) inst.geometry.computeBoundingBox();
      if (inst.geometry.boundingBox) {
        const m = new THREE.Matrix4();
        inst.getMatrixAt(instanceId, m);
        inst.updateMatrixWorld(true);
        m.premultiply(inst.matrixWorld);
        this.helper.box.copy(inst.geometry.boundingBox).applyMatrix4(m);
        this.helper.box.expandByScalar(0.03);
        return;
      }
    }
    this.helper.box.setFromObject(obj);
    this.helper.box.expandByScalar(0.03);
  }

  select(obj: THREE.Object3D | null, instanceId: number | null = null) {
    this.selected = obj;
    this.selectedInstanceId = obj ? instanceId : null;
    if (!obj) {
      this.helper.visible = false;
      this.panel.classList.remove('show');
      this.onSelect?.(null);
      return;
    }
    this.updateHelperBox(obj, this.selectedInstanceId);
    this.helper.visible = true;
    this.render();
    this.onSelect?.(obj);
  }

  /** 按设备 id 选中并让镜头对准 */
  selectDevice(id: string, focus = true) {
    const root = this.app.devices.registry.getModule(id)?.root;
    if (!root) return;
    this.select(root);
    if (focus) this.app.rig.focus(root);
  }

  /** 取消选中，移除鼠标监听和选中框 */
  dispose() {
    this.select(null);
    this.events.dispose();
    this.helper.removeFromParent();
    this.helper.dispose();
  }

  /** 选中对象的信息或控件变化后，重新绘制信息卡片 */
  refresh() {
    if (this.selected) this.render();
  }

  render() {
    const obj = this.selected;
    if (!obj) return;
    const info = obj.userData.info as PickedInfo;
    const p = this.panel;
    p.innerHTML = '';
    p.append(el('button', { class: 'close', onclick: () => this.select(null) }, '×'));
    p.append(el('h2', {}, info.name));
    const meta = el('div', { class: 'meta' });
    if (info.category) meta.append(el('span', { class: 'tag' }, info.category));
    if (info.room) meta.append(el('span', { class: 'tag' }, '位置：' + (roomById(info.room)?.name ?? info.room)));
    if (info.status) meta.append(el('span', { class: 'badge ' + info.status }, '● ' + STATUS_TEXT[info.status]));
    p.append(meta);
    if (info.func) p.append(el('p', {}, el('b', {}, '功能：'), info.func));
    if (info.maintain) p.append(el('p', {}, el('b', {}, '维护：'), info.maintain));
    const table = el('table', { class: 'kv' });
    p.append(table);
    this.dataTable = table;
    this.controlsBox = null;
    if (info.controls?.length) {
      const c = el('div', { class: 'controls' });
      const notifyManual = () => {
        if (info.deviceId) this.app.devices.registry.notifyManualControl(info.deviceId);
      };
      for (const ctl of info.controls) {
        if (ctl.type === 'toggle') c.append(toggle(ctl.label, ctl.get, (v) => { ctl.set(v); notifyManual(); this.refreshData(); }));
        else if (ctl.type === 'range') c.append(slider(ctl.label, ctl.min, ctl.max, ctl.step, ctl.get, (v) => { ctl.set(v); notifyManual(); this.refreshData(); }, ctl.fmt));
        else if (ctl.type === 'button') c.append(button(ctl.label, ctl.onClick, 'primary'));
      }
      p.append(c);
      this.controlsBox = c;
    }
    this.refreshData();
    p.append(el('p', { class: 'info-tip' }, '提示：双击物体可将镜头对准它'));
    p.classList.add('show');
  }

  refreshData() {
    if (!this.selected || !this.dataTable) return;
    const info = this.selected.userData.info as PickedInfo;
    const rows = Object.entries(info.data ?? {});
    const html = rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('');
    if (this.dataTable.innerHTML !== html) this.dataTable.innerHTML = html;
    info.controls?.forEach((ctl, i) => {
      const element = this.controlsBox?.children[i];
      if (ctl.type === 'toggle') {
        const input = element?.querySelector('input');
        if (input) input.checked = !!ctl.get();
      }
      if (ctl.type === 'button' && ctl.isDisabled && element instanceof HTMLButtonElement) {
        const disabled = ctl.isDisabled();
        if (disabled !== element.disabled) element.disabled = disabled;
      }
    });
    // 状态徽章也可能变化
    const badge = this.panel.querySelector('.badge');
    if (badge && info.status) { badge.className = 'badge ' + info.status; badge.textContent = '● ' + STATUS_TEXT[info.status]; }
  }

  update() {
    if (this.selected) {
      this.updateHelperBox(this.selected, this.selectedInstanceId);
    }
  }
}
