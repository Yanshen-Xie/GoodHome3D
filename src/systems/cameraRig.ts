// 摄像机控制：
//  1. 轨道模式（默认）：左键拖动旋转、滚轮缩放、右键拖动平移（OrbitControls）
//  2. 预设视点：点击按钮后摄像机平滑飞到指定位置，同时切换显示的楼层
//  3. 角色漫游：控制真人角色，切换人眼视角和第三人称跟随镜头。
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EAVE_Y, EXT, FLOORS, openingById, requireRoom, roomCenter } from '../scene/layout.js';
import { CharacterWalk, type WalkWorld } from './characterWalk.js';
import { Disposer } from './disposer.js';
import type { NavWorld } from './nav.js';

export type CameraMode = 'orbit' | 'walk';
export type Vec3Like = readonly [number, number, number] | number[];

interface CameraTween {
  t: number;
  duration: number;
  fromPos: THREE.Vector3;
  toPos: THREE.Vector3;
  fromTarget: THREE.Vector3;
  toTarget: THREE.Vector3;
}

// view：显示哪一层（'all' 全部，0 只看一层，1 只看到二层）；各视角相对外墙、门洞与房间中心推导
const houseCx = (EXT.x0 + EXT.x1) / 2;
const houseCz = (EXT.z0 + EXT.z1) / 2;
const entryDoor = openingById('door-entry');
const livC = roomCenter(requireRoom('living'));
const kitC = roomCenter(requireRoom('kitchen'));
const eldC = roomCenter(requireRoom('elder'));
const stairC = roomCenter(requireRoom('stair1'));
const masC = roomCenter(requireRoom('master'));
const famC = roomCenter(requireRoom('family'));

export const VIEWPOINTS = [
  { id: 'overview', name: '整体鸟瞰', pos: [houseCx + 24, 16, houseCz + 28], target: [houseCx, 3, houseCz], view: 'all' },
  { id: 'f1', name: '一层俯视', pos: [houseCx, 17.5, houseCz + 7.5], target: [houseCx, FLOORS[0].y, houseCz + 0.3], view: 0 },
  { id: 'f2', name: '二层俯视', pos: [houseCx, FLOORS[1].y + 17.3, houseCz + 7.5], target: [houseCx, FLOORS[1].y, houseCz + 0.3], view: 1 },
  { id: 'entry', name: '入户视角', pos: [entryDoor.x + 4.1, 2.4, entryDoor.z + 9.0], target: [entryDoor.x, 1.6, entryDoor.z], view: 'all' },
  { id: 'living', name: '客厅', pos: [livC.x - 0.05, livC.y + 2.3, livC.z + 1.95], target: [livC.x - 2.85, livC.y + 0.8, livC.z - 0.55], view: 'all' },
  { id: 'kitchen', name: '厨房', pos: [kitC.x - 1.45, kitC.y + 5.4, kitC.z + 2.55], target: [kitC.x + 0.2, kitC.y + 1.0, kitC.z - 0.25], view: 0 },
  { id: 'elder', name: '老人房', pos: [eldC.x - 3.25, eldC.y + 4.8, eldC.z + 3.75], target: [eldC.x + 0.05, eldC.y + 0.7, eldC.z - 0.05], view: 0 },
  { id: 'stair', name: '楼梯电梯', pos: [stairC.x + 0.8, 2.0, stairC.z + 4.75], target: [stairC.x + 0.2, 1.8, stairC.z - 0.55], view: 'all' },
  { id: 'master', name: '主卧', pos: [masC.x + 2.15, masC.y + 4.4, masC.z + 2.05], target: [masC.x - 0.35, masC.y + 0.6, masC.z - 0.45], view: 1 },
  { id: 'family', name: '起居室', pos: [famC.x + 2.2, famC.y + 1.8, famC.z + 1.65], target: [famC.x - 2.0, famC.y + 0.7, famC.z - 0.35], view: 'all' },
  { id: 'roof', name: '屋顶光伏', pos: [houseCx + 16, EAVE_Y + 7.6, houseCz + 17], target: [houseCx, EAVE_Y - 0.4, houseCz], view: 'all' },
] as const;

export class CameraRig {
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  dom: HTMLElement;
  mode: CameraMode;
  nav: NavWorld;
  onModeChange: ((mode: CameraMode) => void) | null;
  tween: CameraTween | null;
  readonly walk: CharacterWalk;
  private readonly events = new Disposer();

  constructor(camera: THREE.PerspectiveCamera, dom: HTMLElement, nav: NavWorld, world: WalkWorld) {
    this.camera = camera;
    this.dom = dom;
    this.nav = nav;
    this.controls = new OrbitControls(camera, dom);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.minDistance = 1.5;
    this.controls.maxDistance = 140;
    this.controls.screenSpacePanning = false;
    this.tween = null;
    this.mode = 'orbit';
    this.walk = new CharacterWalk(camera, nav, world);
    this.onModeChange = null;
    this.bindWalkEvents();
  }

  flyTo(pos: Vec3Like, target: Vec3Like, duration = 1.2) {
    if (this.mode === 'walk') this.setMode('orbit');
    this.tween = {
      t: 0, duration,
      fromPos: this.camera.position.clone(), toPos: new THREE.Vector3(pos[0], pos[1], pos[2]),
      fromTarget: this.controls.target.clone(), toTarget: new THREE.Vector3(target[0], target[1], target[2]),
    };
  }

  focus(obj: THREE.Object3D) {
    const box = new THREE.Box3().setFromObject(obj);
    const c = box.getCenter(new THREE.Vector3());
    const r = Math.max(0.6, box.getSize(new THREE.Vector3()).length());
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    const pos = c.clone().add(dir.multiplyScalar(Math.max(4, r * 1.6 + 1.5)));
    pos.y = Math.max(pos.y, c.y + 0.5);
    this.flyTo(pos.toArray(), c.toArray(), 0.9);
  }

  setMode(mode: CameraMode) {
    if (mode === this.mode) return;
    this.mode = mode;
    if (mode === 'walk') {
      this.tween = null;
      this.controls.enabled = false;
      this.walk.enter();
    } else {
      this.walk.leave();
      this.controls.enabled = true;
      const dir = new THREE.Vector3();
      this.camera.getWorldDirection(dir);
      this.controls.target.copy(this.camera.position).add(dir.multiplyScalar(4));
    }
    this.onModeChange?.(mode);
  }

  /** 移除键盘、鼠标监听和轨道控制器 */
  dispose() {
    this.events.dispose();
    this.controls.dispose();
    this.walk.leave();
  }

  bindWalkEvents() {
    const w = this.walk;
    this.events.listen(window, 'keydown', (e) => {
      if (this.mode !== 'walk') return;
      if (e.code === 'Escape') { this.setMode('orbit'); return; }
      if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement)?.matches?.('input, textarea, select, [contenteditable]')) return;
      if (e.code.startsWith('Arrow')) e.preventDefault();
      if (!e.repeat) w.action(e.code);
      w.keys.add(e.code);
    });
    this.events.listen(window, 'keyup', (e) => w.keys.delete(e.code));
    this.events.listen(window, 'blur', () => w.clearInput());
    this.events.listen(window, 'pointercancel', () => { w.dragging = false; });
    this.events.listen(this.dom, 'pointerdown', (e) => { if (this.mode === 'walk') { w.dragging = true; w.lastX = e.clientX; w.lastY = e.clientY; } });
    this.events.listen(window, 'pointerup', () => { w.dragging = false; });
    this.events.listen(window, 'pointermove', (e) => {
      if (this.mode !== 'walk' || !w.dragging) return;
      w.yaw -= (e.clientX - w.lastX) * 0.004;
      w.pitch = THREE.MathUtils.clamp(w.pitch - (e.clientY - w.lastY) * 0.004, -1.2, 1.2);
      w.lastX = e.clientX; w.lastY = e.clientY;
    });
  }

  update(dt: number) {
    if (this.tween) {
      const tw = this.tween;
      tw.t = Math.min(1, tw.t + dt / tw.duration);
      const k = tw.t < 0.5 ? 4 * tw.t ** 3 : 1 - (-2 * tw.t + 2) ** 3 / 2;
      this.camera.position.lerpVectors(tw.fromPos, tw.toPos, k);
      this.controls.target.lerpVectors(tw.fromTarget, tw.toTarget, k);
      if (tw.t >= 1) this.tween = null;
    }
    if (this.mode === 'walk') {
      this.walk.update(dt);
    } else {
      this.controls.update();
    }
  }
}
