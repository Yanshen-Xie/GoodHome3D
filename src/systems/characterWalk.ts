import * as THREE from 'three';
import { FLOORS, floorOfY, roomAt, stairHeight } from '../scene/layout.js';
import { IMPORTED_ASSETS } from '../scene/importedAssets.js';
import type { DeviceRegistry } from '../scene/deviceRegistry.js';
import type { Person, People } from '../characters/people.js';
import type { NavWorld } from './nav.js';
import { MODULE_CAPABILITY } from '../modules/contracts.js';
import type { BooleanControlCapability, OpeningsService, SceneModuleContract } from '../modules/contracts.js';

interface Seat {
  x: number;
  z: number;
  floor: number;
  yaw: number;
  name: string;
  room: string;
  solid: boolean;
}

export interface WalkWorld {
  people: People;
  registry: DeviceRegistry;
  openings: OpeningsService;
  furniture: SceneModuleContract[];
  obstacles: THREE.Object3D[];
}

const actions = { idle: '站立', walk: '行走', run: '奔跑', sit: '坐姿' };
const stepHeight = 0.45;

export class CharacterWalk {
  readonly keys = new Set<string>();
  readonly player: Person;
  private readonly seats: Seat[] = [];
  private readonly doors;
  private readonly ray = new THREE.Raycaster();
  private readonly anchor = new THREE.Vector3();
  private readonly direction = new THREE.Vector3();
  private readonly rotation = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly standPoint = new THREE.Vector3();
  private distance = 0;
  private sitBlend = 0;
  private savedYaw = 0;
  private originalFov = 50;
  private room = roomAt(1.4, 3.5);
  private tv?: BooleanControlCapability;
  private curtain?: BooleanControlCapability;
  private seat?: Seat;
  nearby?: Seat;
  thirdPerson = true;
  yaw = 0;
  pitch = 0;
  ground = 0;
  dragging = false;
  lastX = 0;
  lastY = 0;
  onChange?: () => void;

  constructor(private camera: THREE.PerspectiveCamera, private nav: NavWorld, private world: WalkWorld) {
    this.player = world.people.player;
    this.doors = world.openings.list(['door', 'slide']).map(door => ({ door, ...door.getFrame() }));
    for (const item of IMPORTED_ASSETS) {
      if (!item.seats || !world.furniture.some(m => m.id === item.id)) continue;
      const yaw = THREE.MathUtils.degToRad(item.rotationDeg ?? 0);
      const forward = item.seatForward ?? 0;
      for (const offset of item.seats) {
        this.seats.push({
          x: item.x + Math.cos(yaw) * offset + Math.sin(yaw) * forward,
          z: item.z - Math.sin(yaw) * offset + Math.cos(yaw) * forward,
          floor: item.floor, yaw, name: item.info.name, room: item.info.room!, solid: item.solid,
        });
      }
    }
  }

  enter() {
    this.originalFov = this.camera.fov;
    this.thirdPerson = true;
    this.updateLens();
    this.player.object.visible = true;
    this.player.current = null;
    this.player.play('idle');
    this.place(1.4, 3.5, 0, 0);
    this.distance = 2.55;
    this.update(0);
  }

  place(x: number, z: number, ground: number, yaw: number) {
    this.setSeat(undefined);
    this.sitBlend = 0;
    this.yaw = yaw;
    this.pitch = this.thirdPerson ? -0.26 : -0.05;
    this.ground = ground;
    this.player.setPosition(x, z, floorOfY(ground), ground);
    this.player.object.rotation.y = yaw + Math.PI;
    this.player.pose = 'idle';
    this.refreshRoom();
  }

  private updateLens() {
    this.camera.fov = this.thirdPerson ? 64 : 62;
    this.camera.updateProjectionMatrix();
  }

  clearInput() {
    this.keys.clear();
    this.dragging = false;
  }

  leave() {
    this.camera.fov = this.originalFov;
    this.camera.updateProjectionMatrix();
    this.clearInput();
    this.setSeat(undefined);
    this.nearby = undefined;
    this.sitBlend = 0;
    this.player.pose = 'idle';
    this.player.running = false;
    this.player.object.visible = false;
    this.player.mixer.stopAllAction();
  }

  get rising() { return !!this.seat && !this.seated; }
  get seated() { return this.player.pose === 'sit'; }
  get location() { return this.room ? FLOORS[this.room.floor].name + ' · ' + this.room.name : '室外'; }
  get tvLabel() { return this.tv ? (this.tv.getState() ? '关闭电视' : '打开电视') : ''; }
  get curtainLabel() { return this.curtain ? (this.curtain.getState() ? '合上窗帘' : '拉开窗帘') : ''; }

  private refreshRoom() {
    this.room = roomAt(this.player.x, this.player.z, this.player.floor);
    const devices = this.room ? this.world.registry.byRoom(this.room.id) : [];
    const control = (type: 'tv' | 'curtain') => devices.find(d => d.type === type)
      ?.module.getCapability<BooleanControlCapability>(MODULE_CAPABILITY.control);
    this.tv = control('tv');
    this.curtain = control('curtain');
  }

  private nearestSeat() {
    const p = this.player;
    let closest: Seat | undefined;
    let limit = 1.28;
    for (const seat of this.seats) {
      if (seat.room !== this.room?.id || seat.floor !== p.floor) continue;
      const dx = p.x - seat.x, dz = p.z - seat.z;
      const d = Math.hypot(dx, dz);
      if (d > limit || (seat.solid && dx * Math.sin(seat.yaw) + dz * Math.cos(seat.yaw) < 0.1)) continue;
      const occupied = this.world.people.list.some((person: Person) => {
        if (!person.object.visible) return false;
        const goal = person.path.at(-1);
        return (person.floor === seat.floor && Math.hypot(person.x - seat.x, person.z - seat.z) < 0.51)
          || (goal && Math.abs(goal.y - this.ground) < 0.2 && Math.hypot(goal.x - seat.x, goal.z - seat.z) < 0.38);
      });
      if (occupied) continue;
      closest = seat;
      limit = d;
    }
    return closest;
  }

  action(code: string) {
    if (code === 'KeyV') {
      this.thirdPerson = !this.thirdPerson;
      this.updateLens();
      this.pitch = this.thirdPerson ? -0.26 : -0.05;
      if (this.seated) this.frameSeat();
    } else if (code === 'KeyF') {
      if (this.seated) this.rise();
      else if (!this.seat) {
        const seat = this.nearestSeat();
        if (!seat) return;
        this.setSeat(seat);
        this.standPoint.copy(this.player.object.position);
        this.savedYaw = this.yaw;
        this.player.pose = 'sit';
        this.frameSeat();
      }
    } else if (code === 'KeyR' || code === 'KeyC') {
      const control = code === 'KeyR' ? this.tv : this.curtain;
      control?.setState(!control.getState());
    }
  }

  private setSeat(seat?: Seat) {
    this.seat = seat;
    for (const resident of this.world.people.list) resident.reservedSeat = seat;
  }

  private frameSeat() {
    // 靠墙的沙发从前侧观察坐姿，切回人眼视角时看向座位正前方。
    this.yaw = this.seat!.yaw + (this.thirdPerson ? 0.52 : Math.PI);
    this.pitch = this.thirdPerson ? -0.23 : -0.05;
    this.distance = 2.55;
  }

  private rise() {
    this.player.pose = 'idle';
    this.yaw = this.savedYaw;
    this.pitch = this.thirdPerson ? -0.26 : -0.05;
  }

  private surfaceAt(x: number, z: number, current: number) {
    const stair = stairHeight(x, z);
    let best = stair !== null && Math.abs(stair - current) <= stepHeight ? stair : null;
    for (const floor of FLOORS) {
      if (Math.abs(floor.y - current) > stepHeight || !this.nav.isFree(x, z, floor.id)) continue;
      if (best === null || Math.abs(floor.y - current) < Math.abs(best - current)) best = floor.y;
    }
    return best;
  }

  private canStand(x: number, z: number) {
    const y = this.surfaceAt(x, z, this.ground);
    if (y === null) return null;
    const r = 0.18;
    for (const [dx, dz] of [[r, 0], [-r, 0], [0, r], [0, -r]]) {
      if (this.surfaceAt(x + dx, z + dz, y) === null) return null;
    }
    // 餐椅允许居民寻路到座位中心，但手动行走时只能从旁边落座。
    for (const seat of this.seats) {
      if (!seat.solid && seat.floor === floorOfY(y) && Math.hypot(x - seat.x, z - seat.z) < 0.38) return null;
    }
    for (const { door, center, normal, width } of this.doors) {
      if (door.floor !== floorOfY(y) || door.getOpenRatio() > 0.75) continue;
      const dx = x - center.x, dz = z - center.z;
      if (Math.abs(dx * normal.x + dz * normal.z) < r + 0.06 &&
          Math.abs(dx * normal.z - dz * normal.x) < width / 2 + r) return null;
    }
    return y;
  }

  private move(dt: number, forward: number, right: number) {
    const p = this.player;
    const run = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const step = (run ? 3.2 : 1.6) * dt / Math.hypot(forward, right);
    const dx = (-Math.sin(this.yaw) * forward + Math.cos(this.yaw) * right) * step;
    const dz = (-Math.cos(this.yaw) * forward - Math.sin(this.yaw) * right) * step;
    const x = p.x, z = p.z;
    let y = this.canStand(x + dx, z);
    if (y !== null) { p.object.position.x += dx; this.ground = y; }
    y = this.canStand(p.x, z + dz);
    if (y !== null) { p.object.position.z += dz; this.ground = y; }
    if (Math.hypot(p.x - x, p.z - z) < 0.00001) return;
    p.floor = floorOfY(this.ground);
    p.object.position.y = this.ground + 0.02;
    p.pose = run ? 'run' : 'walk';
    const yaw = Math.atan2(p.x - x, p.z - z);
    const delta = yaw - p.object.rotation.y;
    p.object.rotation.y += Math.atan2(Math.sin(delta), Math.cos(delta)) * Math.min(1, dt * 15);
    if (roomAt(p.x, p.z, p.floor) !== this.room) this.refreshRoom();
  }

  update(dt: number) {
    const k = this.keys, p = this.player;
    const axis = (key: string, arrow: string) => Number(k.has(key) || k.has(arrow));
    const f = axis('KeyW', 'ArrowUp') - axis('KeyS', 'ArrowDown');
    const s = axis('KeyD', 'ArrowRight') - axis('KeyA', 'ArrowLeft');
    this.yaw += (Number(k.has('KeyQ')) - Number(k.has('KeyE'))) * dt * 1.5;
    if (this.seat) {
      if (this.seated && (f || s)) this.rise();
      this.sitBlend = THREE.MathUtils.clamp(this.sitBlend + (this.seated ? 1 : -1) * dt / 0.42, 0, 1);
      const t = THREE.MathUtils.smoothstep(this.sitBlend, 0, 1);
      p.object.position.set(this.seat.x, this.standPoint.y, this.seat.z).lerp(this.standPoint, 1 - t);
      p.object.rotation.y = this.seat.yaw;
      if (!this.seated && !this.sitBlend) this.setSeat(undefined);
    } else {
      p.pose = 'idle';
      if (f || s) this.move(dt, f, s);
      else if (!this.thirdPerson || k.has('KeyQ') || k.has('KeyE')) p.object.rotation.y = this.yaw + Math.PI;
    }
    p.running = p.pose === 'run';
    p.activity = this.rising ? '起身中' : actions[p.pose];
    p.play(p.pose, this.seat ? 0.42 : 0.16);
    p.mixer.update(dt);
    p.updateInfo();
    this.nearby = this.seat ?? this.nearestSeat();
    this.updateCamera(dt);
    this.onChange?.();
  }

  private updateCamera(dt: number) {
    const p = this.player;
    this.camera.quaternion.setFromEuler(this.rotation.set(this.pitch, this.yaw, 0));
    this.anchor.copy(p.object.position);
    this.anchor.y += 1.58 - this.sitBlend * 0.43;
    if (!this.thirdPerson) {
      this.camera.position.copy(this.anchor);
      p.body.visible = false;
      return;
    }
    // 从人物向后检测墙壁、家具和楼板。遇遮挡立即收近，离开障碍后缓慢拉远。
    this.anchor.y -= 0.49 - this.sitBlend * 0.09;
    this.direction.set(0.14, 0, 1).normalize().applyQuaternion(this.camera.quaternion);
    this.ray.set(this.anchor, this.direction);
    this.ray.far = 2.8;
    const hit = this.ray.intersectObjects(this.world.obstacles, true)[0];
    const limit = hit ? Math.max(0, hit.distance - 0.24) : 2.55;
    this.distance = Math.min(limit, this.distance + dt * 4);
    p.body.visible = this.distance > 0.55;
    if (!p.body.visible) {
      this.anchor.y += 0.49 - this.sitBlend * 0.09;
      this.camera.position.copy(this.anchor);
      return;
    }
    this.camera.position.copy(this.anchor).addScaledVector(this.direction, this.distance);
  }
}
