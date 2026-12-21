// 室外远景室内细部剔除：在整栋未剖切且相机位于室外远距离鸟瞰时，临时隐藏从室外不可见的室内小设备与暗室摆件，
// 降低鸟瞰时的绘制调用与阴影投射负担；拉近、切楼层、拉剖切、进入漫游或开启数字孪生透明视图时立即恢复。
import * as THREE from 'three';
import type { SceneModuleHost } from '../modules/host.js';
import type { DeviceRegistry } from '../scene/deviceRegistry.js';

const HOUSE_CENTER = new THREE.Vector3(0, 2.5, 0);
const HIDE_DIST_SQ = 23 * 23;
const SHOW_DIST_SQ = 21 * 21;

const CULLED_DEVICE_TYPES = new Set([
  'envSensor', 'presence', 'smoke', 'gasDetector', 'valve',
  'extinguisher', 'blanket', 'strobe', 'exitSign', 'emergency',
  'sos', 'leak', 'distribution', 'gateway', 'intercom',
  'ac', 'freshAir', 'nightLight',
]);

const OCCLUDED_ROOMS = new Set(['bath1', 'bath2', 'utility']);
const SMALL_PROP_RE = /teaset|kitchen-pot|坐便器|淋浴|马桶|灶台|吊柜|橱柜/i;

export interface DetailCullState {
  camera: THREE.Camera;
  view: string | number;
  manualCut: number | null;
  twin: boolean;
  walkMode: boolean;
  selected: THREE.Object3D | null;
}

export class IndoorDetailCuller {
  private readonly targets: THREE.Object3D[] = [];
  private readonly enabled: boolean;
  private culled = false;

  constructor(registry: DeviceRegistry, moduleHost: SceneModuleHost, enabled = true) {
    this.enabled = enabled;
    const seen = new Set<THREE.Object3D>();
    const add = (root: THREE.Object3D | undefined) => {
      if (!root || seen.has(root)) return;
      seen.add(root);
      this.targets.push(root);
    };

    for (const d of registry.all()) {
      if (d.room !== null && d.room !== undefined && CULLED_DEVICE_TYPES.has(d.type)) {
        add(d.module?.root);
      }
    }
    for (const m of moduleHost.modules()) {
      if (m.kind !== 'furniture' && m.kind !== 'imported-model') continue;
      const room = m.info.room;
      const name = `${m.id} ${m.info.name ?? ''}`;
      if ((room && OCCLUDED_ROOMS.has(room)) || SMALL_PROP_RE.test(name)) {
        add(m.root);
      }
    }
  }

  get targetCount(): number { return this.targets.length; }
  get isCulled(): boolean { return this.culled; }

  update(state: DetailCullState): void {
    if (!this.enabled) return;
    const overviewMode = state.view === 'all' && state.manualCut === null && !state.twin && !state.walkMode && !state.selected;
    let wantCull = false;
    if (overviewMode) {
      const dSq = state.camera.position.distanceToSquared(HOUSE_CENTER);
      wantCull = this.culled ? dSq > SHOW_DIST_SQ : dSq > HIDE_DIST_SQ;
    }
    if (wantCull === this.culled) return;
    this.culled = wantCull;
    const visible = !wantCull;
    for (const root of this.targets) root.visible = visible;
  }

  restore(): void {
    if (!this.culled) return;
    this.culled = false;
    for (const root of this.targets) root.visible = true;
  }
}
