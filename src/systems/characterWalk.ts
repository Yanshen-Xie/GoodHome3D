import * as THREE from 'three';
import { ELEVATOR, FLOORS, LANDMARKS, floorOfY, roomAt, roomById, stairHeight } from '../scene/layout.js';
import { sectionPlane } from '../scene/common.js';
import { IMPORTED_ASSETS } from '../scene/importedAssets.js';
import type { DeviceRegistry } from '../scene/deviceRegistry.js';
import type { Person, People } from '../characters/people.js';
import type { NavWorld } from './nav.js';
import { DEVICE_CAPABILITY, MODULE_CAPABILITY } from '../modules/contracts.js';
import type {
  BooleanControlCapability,
  ElevatorCapability,
  LightingCapability,
  OpeningHandle,
  OpeningsService,
  SceneModuleContract,
} from '../modules/contracts.js';

interface Seat {
  x: number;
  z: number;
  floor: number;
  yaw: number;
  name: string;
  room: string;
  solid: boolean;
}

interface DoorEntry {
  door: OpeningHandle;
  center: THREE.Vector3;
  normal: THREE.Vector3;
  width: number;
  height: number;
  name: string;
}

interface ElevatorRide {
  phase: 'calling' | 'boarding' | 'moving' | 'exiting';
  fromFloor: number;
  toFloor: number;
  t: number;
  startX: number;
  startZ: number;
  startY: number;
}

export interface WalkWorld {
  people: People;
  registry: DeviceRegistry;
  openings: OpeningsService;
  furniture: SceneModuleContract[];
  obstacles: THREE.Object3D[];
  onSosPress?(id: string): void;
}

const actions = { idle: '站立', walk: '行走', run: '奔跑', sit: '坐姿' };
const stepHeight = 0.45;
const ELEVATOR_CAR_X = ELEVATOR.doorX;
const ELEVATOR_CAR_Z = (ELEVATOR.z0 + ELEVATOR.z1) / 2;
const ELEVATOR_LANDING_Z = ELEVATOR.z1 + 0.65;

const SPECIAL_DOOR_NAMES: Record<string, string> = {
  'door-entry': '南主入户门',
  'door-back': '北后门',
  'door-living': '客厅落地门',
  'door-balcony': '南阳台推拉门',
  'door-kitchen': '厨房防火门',
  'door-elder-bath': '套内卫浴门',
};

function friendlyDoorName(door: OpeningHandle): string {
  const exact = SPECIAL_DOOR_NAMES[door.id];
  if (exact) return exact;
  const room = roomById(door.room)?.name;
  return room ? room + '门' : '房门';
}

export class CharacterWalk {
  readonly keys = new Set<string>();
  readonly player: Person;
  private readonly seats: Seat[] = [];
  private readonly doors: DoorEntry[];
  private readonly elevator?: ElevatorCapability;
  private readonly ray = new THREE.Raycaster();
  private readonly anchor = new THREE.Vector3();
  private readonly direction = new THREE.Vector3();
  private readonly rotation = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly standPoint = new THREE.Vector3();
  private readonly tmpVec = new THREE.Vector3();
  private readonly lastCamPos = new THREE.Vector3(NaN, NaN, NaN);
  private lastCamYaw = NaN;
  private lastCamPitch = NaN;
  private lastCamSit = NaN;
  private lastCamCut = NaN;
  private lastCamDoor = NaN;
  private lastCamTime = 0;
  private lastCamLimit = 2.55;
  private distance = 0;
  private sitBlend = 0;
  private savedYaw = 0;
  private originalFov = 50;
  private room = roomAt(LANDMARKS.walkStart.x, LANDMARKS.walkStart.z);
  private tv?: BooleanControlCapability;
  private curtain?: BooleanControlCapability;
  private lights: { id: string; lighting: LightingCapability }[] = [];
  private seat?: Seat;
  private elevatorRide?: ElevatorRide;
  nearby?: Seat;
  nearbyDoor?: DoorEntry;
  nearElevator = false;
  nearbySosId?: string;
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
    this.elevator = world.registry.getElevator('elevator');
    this.doors = world.openings.list(['door', 'slide']).map(door => ({
      door,
      ...door.getFrame(),
      name: friendlyDoorName(door),
    }));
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
    this.place(LANDMARKS.walkStart.x, LANDMARKS.walkStart.z, 0, 0);
    this.distance = 2.55;
    this.update(0);
  }

  place(x: number, z: number, ground: number, yaw: number) {
    this.setSeat(undefined);
    this.elevatorRide = undefined;
    this.sitBlend = 0;
    this.yaw = yaw;
    this.pitch = this.thirdPerson ? -0.26 : -0.05;
    this.ground = ground;
    this.player.setPosition(x, z, floorOfY(ground), ground);
    this.player.object.rotation.y = yaw + Math.PI;
    this.player.pose = 'idle';
    this.player.updateInfo();
    this.refreshRoom();
    this.refreshProximity();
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
    if (this.elevatorRide) {
      const f = this.player.floor;
      this.player.setPosition(ELEVATOR_CAR_X, ELEVATOR_LANDING_Z, f, FLOORS[f].y);
      this.ground = FLOORS[f].y;
      this.elevatorRide = undefined;
    }
    this.nearby = undefined;
    this.nearbyDoor = undefined;
    this.nearElevator = false;
    this.nearbySosId = undefined;
    this.sitBlend = 0;
    this.player.pose = 'idle';
    this.player.running = false;
    this.player.object.visible = false;
    this.player.mixer.stopAllAction();
  }

  get rising() { return !!this.seat && !this.seated; }
  get seated() { return this.player.pose === 'sit'; }
  get ridingElevator() { return !!this.elevatorRide; }
  get location() { return this.room ? FLOORS[this.room.floor].name + ' · ' + this.room.name : '室外'; }
  get tvLabel() { return this.tv ? (this.tv.getState() ? '关闭电视' : '打开电视') : ''; }
  get curtainLabel() { return this.curtain ? (this.curtain.getState() ? '合上窗帘' : '拉开窗帘') : ''; }
  get doorLabel() {
    if (this.elevatorRide || !this.nearbyDoor) return '';
    return (this.nearbyDoor.door.isOpen() ? '关闭' : '打开') + this.nearbyDoor.name;
  }
  get lightLabel() {
    if (!this.lights.length) return '';
    return this.lights.some((l) => l.lighting.isOn()) ? '关闭房间灯' : '打开房间灯';
  }
  get elevatorDisabled() { return !!this.elevatorRide || this.isElevatorUnavailable(); }
  get elevatorLabel() {
    if (this.elevatorRide) {
      if (this.elevatorRide.phase === 'calling') return '候梯中…';
      return this.elevatorRide.toFloor > this.elevatorRide.fromFloor ? '乘梯上行中…' : '乘梯下行中…';
    }
    if (!this.nearElevator || !this.elevator) return '';
    if (this.isElevatorUnavailable()) return this.world.registry.getStatus('elevator') === 'fault'
      ? '电梯停用（设备故障）' : '电梯停用（消防联动）';
    return this.player.floor === 0 ? '乘电梯上二层' : '乘电梯下一层';
  }

  get sosLabel() {
    if (!this.nearbySosId) return '';
    const name = this.world.registry.get(this.nearbySosId)?.module.info.name ?? '求助按钮';
    const active = this.world.registry.getSos(this.nearbySosId)?.isActive() ?? false;
    return (active ? '取消求助 · ' : '按下求助 · ') + name;
  }

  private isElevatorUnavailable() {
    return this.world.registry.getStatus('elevator') !== 'normal';
  }

  private refreshRoom() {
    this.room = roomAt(this.player.x, this.player.z, this.player.floor);
    const devices = this.room ? this.world.registry.byRoom(this.room.id) : [];
    const control = (type: 'tv' | 'curtain') => devices.find(d => d.type === type)
      ?.module.getCapability<BooleanControlCapability>(MODULE_CAPABILITY.control);
    this.tv = control('tv');
    this.curtain = control('curtain');
    const lights: { id: string; lighting: LightingCapability }[] = [];
    for (const d of devices) {
      if (d.type !== 'light' && d.type !== 'lamp') continue;
      const lighting = d.module.getCapability<LightingCapability>(DEVICE_CAPABILITY.lighting);
      if (lighting) lights.push({ id: d.id, lighting });
    }
    // 一层楼梯间共享二层挑空楼梯间吊灯
    if (!lights.length && this.room?.id === 'stair1') {
      const stairLight = this.world.registry.getLighting('light-stair');
      if (stairLight) lights.push({ id: 'light-stair', lighting: stairLight });
    }
    this.lights = lights;
  }

  private nearestDoor(): DoorEntry | undefined {
    const p = this.player;
    let closest: DoorEntry | undefined;
    let limit = 1.55;
    for (const entry of this.doors) {
      if (entry.door.floor !== p.floor) continue;
      const dx = p.x - entry.center.x, dz = p.z - entry.center.z;
      const perp = Math.abs(dx * entry.normal.x + dz * entry.normal.z);
      const along = Math.abs(dx * entry.normal.z - dz * entry.normal.x);
      const dist = Math.hypot(perp, Math.max(0, along - entry.width * 0.45));
      if (dist < limit) {
        limit = dist;
        closest = entry;
      }
    }
    return closest;
  }

  private isNearElevator(): boolean {
    if (!this.elevator || this.seat) return false;
    const p = this.player;
    const onLandingY = Math.abs(this.ground - FLOORS[p.floor].y) < 0.25;
    if (!onLandingY) return false;
    return Math.hypot(p.x - ELEVATOR_CAR_X, p.z - ELEVATOR_LANDING_Z) < 1.55;
  }

  private refreshProximity() {
    this.nearby = this.seat ?? this.nearestSeat();
    this.nearbyDoor = this.nearestDoor();
    this.nearElevator = this.isNearElevator();
    this.nearbySosId = this.nearestSos();
  }

  private nearestSos(): string | undefined {
    if (this.seat || this.elevatorRide) return undefined;
    let closest: string | undefined;
    let limit = 1.5;
    for (const device of this.world.registry.byType('sos')) {
      if (device.floor !== this.player.floor) continue;
      // 仅匹配当前所在房间的求助按钮，避免隔墙误触相邻房间的按钮
      if (device.room && device.room !== this.room?.id) continue;
      const position = device.module.root.getWorldPosition(this.tmpVec);
      const distance = Math.hypot(this.player.x - position.x, this.player.z - position.z);
      if (distance < limit) {
        closest = device.id;
        limit = distance;
      }
    }
    return closest;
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
      return;
    }
    if (this.elevatorRide) return;
    if (code === 'KeyF') {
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
    } else if (code === 'KeyG') {
      const target = this.nearbyDoor ?? this.nearestDoor();
      if (target) target.door.setOpen(!target.door.isOpen());
    } else if (code === 'KeyL') {
      if (!this.lights.length) return;
      const nextOn = !this.lights.some((l) => l.lighting.isOn());
      for (const { id, lighting } of this.lights) {
        lighting.setOn(nextOn);
        this.world.registry.notifyManualControl(id);
      }
    } else if (code === 'KeyT') {
      if (this.seat || !this.elevator || this.isElevatorUnavailable() || !this.isNearElevator()) return;
      const fromFloor = this.player.floor;
      const toFloor = fromFloor === 0 ? 1 : 0;
      const alreadyHereOpen = !this.elevator.isMoving()
        && this.elevator.getCurrentFloor() === fromFloor
        && (this.elevator.getDoorOpen?.() ?? 0) > 0.7;
      if (!alreadyHereOpen) {
        if (!this.elevator.call(fromFloor)) return;
      }
      this.elevatorRide = {
        phase: alreadyHereOpen ? 'boarding' : 'calling',
        fromFloor,
        toFloor,
        t: 0,
        startX: this.player.x,
        startZ: this.player.z,
        startY: FLOORS[fromFloor].y,
      };
      this.yaw = 0;
      this.pitch = this.thirdPerson ? -0.18 : -0.04;
    } else if (code === 'KeyH') {
      if (this.nearbySosId) {
        this.world.onSosPress?.(this.nearbySosId);
        this.onChange?.();
      }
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
      if (door.floor !== floorOfY(y)) continue;
      const dx = x - center.x, dz = z - center.z;
      const nextPerp = Math.abs(dx * normal.x + dz * normal.z);
      const signedAlong = dx * normal.z - dz * normal.x;
      const curPerp = Math.abs((this.player.x - center.x) * normal.x + (this.player.z - center.z) * normal.z);
      if (door.kind === 'slide') {
        if (nextPerp >= r + 0.06) continue;
        // 推拉门左半固定玻璃扇始终阻挡，仅放行右侧滑动扇拉开后的净开口
        const frameT = 0.06;
        const pw = (width - 2 * frameT) / 2 + 0.03;
        const closedX = pw / 2 - 0.03 - frameT / 2;
        const openX = closedX - pw + 0.08;
        const t = door.getOpenRatio();
        const curX = THREE.MathUtils.lerp(closedX, openX, t);
        const blockedMin = -width / 2;
        const blockedMax = t < 0.05 ? width / 2 : Math.max(0.06, curX + pw / 2);
        const hitsGlassOrLeft = signedAlong > blockedMin - r && signedAlong < blockedMax + r;
        const hitsRightFrame = signedAlong > width / 2 - frameT - r && signedAlong < width / 2 + r;
        if (hitsGlassOrLeft || hitsRightFrame) {
          if (curPerp < r + 0.06 && nextPerp > curPerp + 1e-4) continue;
          return null;
        }
        continue;
      }
      if (door.getOpenRatio() > 0.75) continue;
      const nextAlong = Math.abs(signedAlong);
      if (nextPerp < r + 0.06 && nextAlong < width / 2 + r) {
        // 若角色随手关门时恰好踩在门缝内，允许向远离门面的方向脱身，避免卡死
        if (curPerp < r + 0.06 && nextPerp > curPerp + 1e-4) continue;
        return null;
      }
    }
    return y;
  }

  private updateElevatorRide(dt: number) {
    const ride = this.elevatorRide!;
    const p = this.player;
    const elevator = this.elevator!;
    // 消防迫降或设备故障时立即退回当前楼层厅口。
    if (this.isElevatorUnavailable()) {
      const safeFloor = p.floor;
      this.ground = FLOORS[safeFloor].y;
      p.setPosition(ELEVATOR_CAR_X, ELEVATOR_LANDING_Z, safeFloor, this.ground);
      p.pose = 'idle';
      this.elevatorRide = undefined;
      this.refreshRoom();
      return;
    }

    const carY = elevator.getCarY ? elevator.getCarY() : FLOORS[elevator.getCurrentFloor()].y;
    const doorOpen = elevator.getDoorOpen ? elevator.getDoorOpen() : (elevator.isMoving() ? 0 : 1);

    if (ride.phase === 'calling') {
      p.pose = 'idle';
      p.object.rotation.y = Math.PI;
      p.activity = '候梯中';
      if (!elevator.isMoving() && elevator.getCurrentFloor() === ride.fromFloor && doorOpen >= 0.75) {
        ride.phase = 'boarding';
        ride.t = 0;
        ride.startX = p.x;
        ride.startZ = p.z;
        ride.startY = FLOORS[ride.fromFloor].y;
      }
    } else if (ride.phase === 'boarding') {
      ride.t = Math.min(1, ride.t + dt / 0.65);
      const k = THREE.MathUtils.smoothstep(ride.t, 0, 1);
      const nx = THREE.MathUtils.lerp(ride.startX, ELEVATOR_CAR_X, k);
      const nz = THREE.MathUtils.lerp(ride.startZ, ELEVATOR_CAR_Z, k);
      const ny = THREE.MathUtils.lerp(ride.startY + 0.02, carY + 0.08, k);
      p.object.position.set(nx, ny, nz);
      p.object.rotation.y = Math.PI;
      p.pose = 'walk';
      p.activity = '进入电梯';
      if (ride.t >= 1) {
        ride.phase = 'moving';
        ride.t = 0;
        p.object.rotation.y = 0;
        this.yaw = Math.PI;
        this.pitch = this.thirdPerson ? -0.14 : -0.04;
        elevator.call(ride.toFloor);
      }
    } else if (ride.phase === 'moving') {
      p.object.position.set(ELEVATOR_CAR_X, carY + 0.08, ELEVATOR_CAR_Z);
      p.object.rotation.y = 0;
      this.ground = carY;
      p.floor = floorOfY(carY);
      p.pose = 'idle';
      p.activity = ride.toFloor > ride.fromFloor ? '乘梯上行' : '乘梯下行';
      if (!elevator.isMoving() && elevator.getCurrentFloor() === ride.toFloor && doorOpen >= 0.75) {
        ride.phase = 'exiting';
        ride.t = 0;
        ride.startY = FLOORS[ride.toFloor].y;
      }
    } else if (ride.phase === 'exiting') {
      ride.t = Math.min(1, ride.t + dt / 0.65);
      const k = THREE.MathUtils.smoothstep(ride.t, 0, 1);
      const nz = THREE.MathUtils.lerp(ELEVATOR_CAR_Z, ELEVATOR_LANDING_Z, k);
      const ny = THREE.MathUtils.lerp(ride.startY + 0.08, ride.startY + 0.02, k);
      p.object.position.set(ELEVATOR_CAR_X, ny, nz);
      p.object.rotation.y = 0;
      p.pose = 'walk';
      p.activity = '走出电梯';
      if (ride.t >= 1) {
        this.ground = ride.startY;
        p.setPosition(ELEVATOR_CAR_X, ELEVATOR_LANDING_Z, ride.toFloor, this.ground);
        p.object.rotation.y = 0;
        p.pose = 'idle';
        this.elevatorRide = undefined;
        this.refreshRoom();
      }
    }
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
    if (this.elevatorRide) {
      this.updateElevatorRide(dt);
      p.running = false;
      p.play(p.pose, 0.16);
      p.mixer.update(dt);
      p.updateInfo();
      this.refreshProximity();
      this.updateCamera(dt);
      this.onChange?.();
      return;
    }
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
    this.refreshProximity();
    this.updateCamera(dt);
    this.onChange?.();
  }

  private isCameraBlocker(hit: THREE.Intersection): boolean {
    for (let o: THREE.Object3D | null = hit.object; o; o = o.parent) {
      if (!o.visible || o.userData.noPick || o.name.startsWith('curtain-')) return false;
    }
    const mesh = hit.object as THREE.Mesh;
    const rawMat = mesh.material;
    const m = (Array.isArray(rawMat) ? rawMat[hit.face?.materialIndex ?? 0] : rawMat) as THREE.Material | undefined;
    if (m) {
      if (m.clippingPlanes?.length && hit.point.y > sectionPlane.constant) return false;
      if (m.name === 'glass' || m.name === 'curtain' || m.name === 'curtain__ao') return false;
      if (m.transparent && m.opacity < 0.6) return false;
    }
    return true;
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
    // 从人物向后检测墙壁、家具和楼板（忽略透明玻璃、窗帘、不可见对象和 noPick 辅助面）。遇遮挡立即收近，离开障碍后缓慢拉远。
    // 静止且环境未变化时复用上次碰撞距离，避免每帧重复遍历场景做射线检测。
    this.anchor.y -= 0.49 - this.sitBlend * 0.09;
    this.direction.set(0.14, 0, 1).normalize().applyQuaternion(this.camera.quaternion);
    const now = performance.now();
    const doorRatio = this.nearbyDoor?.door.getOpenRatio() ?? -1;
    const camDirty =
      this.anchor.distanceToSquared(this.lastCamPos) > 1e-6 ||
      Math.abs(this.yaw - this.lastCamYaw) > 1e-4 ||
      Math.abs(this.pitch - this.lastCamPitch) > 1e-4 ||
      Math.abs(this.sitBlend - this.lastCamSit) > 1e-4 ||
      Math.abs(sectionPlane.constant - this.lastCamCut) > 1e-3 ||
      Math.abs(doorRatio - this.lastCamDoor) > 1e-3 ||
      now - this.lastCamTime > 250;
    let limit = this.lastCamLimit;
    if (camDirty) {
      this.ray.set(this.anchor, this.direction);
      this.ray.far = 2.8;
      const hit = this.ray.intersectObjects(this.world.obstacles, true).find((h) => this.isCameraBlocker(h));
      limit = hit ? Math.max(0, hit.distance - 0.24) : 2.55;
      this.lastCamPos.copy(this.anchor);
      this.lastCamYaw = this.yaw;
      this.lastCamPitch = this.pitch;
      this.lastCamSit = this.sitBlend;
      this.lastCamCut = sectionPlane.constant;
      this.lastCamDoor = doorRatio;
      this.lastCamTime = now;
      this.lastCamLimit = limit;
    }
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
