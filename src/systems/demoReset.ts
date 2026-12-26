// 一键恢复初始状态：启动完成时记录一份全屋状态快照，复位时先让各功能页结束自己的演示，再按快照恢复设备、门窗、
// 时间天气、室内环境、人物和视角。汇报时每演示完一类功能按一次，下一类功能就从同样的状态开始。
import type { DeviceRegistry } from '../scene/deviceRegistry.js';
import type { OpeningsService } from '../modules/contracts';
import type { DeviceStatus } from '../modules/contracts';
import type { PersonMode } from '../characters/people.js';
import type { Weather } from '../features/services.js';
import type { RoomEnvState } from './envModel.js';

interface DeviceSnapshot {
  on?: boolean;
  brightness?: number;
  colorTemperature?: number;
  curtain?: number;
  climate?: { on: boolean; setpoint: number };
  ventilation?: { on: boolean; level: number };
  locked?: boolean;
  valveOpen?: boolean;
  armed?: boolean;
  status?: DeviceStatus;
  indicator?: number;
  irrigating?: boolean;
  infoData?: Record<string, unknown>;
  maintain?: string;
}

interface PersonSnapshot { x: number; z: number; floor: number; visible: boolean; mode: PersonMode }

export interface InitialState {
  devices: Map<string, DeviceSnapshot>;
  openings: Map<string, boolean>;
  clock: { hour: number; day: number; weather: Weather; playing: boolean; speed: number };
  rooms: Record<string, RoomEnvState>;
  tankLevel: number;
  people: PersonSnapshot[];
}

/** 复位只用到的应用部分（main.ts 中的 app 满足这个接口） */
export interface ResettableApp {
  devices: { registry: DeviceRegistry };
  openings: OpeningsService;
  clock: { hour: number; day: number; weather: Weather; playing: boolean; speed: number; setTime(h: number): void; setDay(d: number): void; setWeather(w: Weather): void; setPlaying(p: boolean, speed?: number): void };
  envModel: { rooms: Record<string, RoomEnvState>; extra: Record<string, unknown>; haze: number };
  outdoor: { getTankLevel(): number; setTankLevel(level: number): void; showTankSection(visible: boolean): void; setPerimeterAlert(active: boolean): void };
  people: { all: { x: number; z: number; floor: number; mode: PersonMode; object: { visible: boolean }; resetTo(x: number, z: number, floor: number, options: { visible: boolean; mode: PersonMode }): void }[] };
}

export function captureInitialState(app: ResettableApp): InitialState {
  const r = app.devices.registry;
  const devices = new Map<string, DeviceSnapshot>();
  for (const d of r.all()) {
    const s: DeviceSnapshot = {};
    const power = r.getPower(d.id); if (power) s.on = power.isOn();
    const light = r.getLighting(d.id); if (light) { s.brightness = light.getBrightness(); s.colorTemperature = light.getColorTemperature(); }
    const curtain = r.getCurtain(d.id); if (curtain) s.curtain = curtain.getOpenRatio();
    const climate = r.getClimate(d.id); if (climate) s.climate = { on: climate.isOn(), setpoint: climate.getSetpoint() };
    const vent = r.getVentilation(d.id); if (vent) s.ventilation = { on: vent.isOn(), level: vent.getLevel() };
    const lock = r.getLock(d.id); if (lock) s.locked = lock.isLocked();
    const valve = r.getValve(d.id); if (valve) s.valveOpen = valve.isOpen();
    const camera = r.getCamera(d.id); if (camera) s.armed = camera.isArmed();
    const indicator = r.getIndicator(d.id); if (indicator) s.indicator = indicator.getIntensity();
    const irrigation = r.getIrrigation(d.id); if (irrigation?.isRunning) s.irrigating = irrigation.isRunning();
    s.status = r.getStatus(d.id);
    if (d.module) {
      s.infoData = d.module.info.data ? { ...d.module.info.data } : undefined;
      s.maintain = d.module.info.maintain;
    }
    devices.set(d.id, s);
  }
  const openings = new Map<string, boolean>();
  for (const o of app.openings.list()) openings.set(o.id, o.isOpen());
  const c = app.clock;
  return {
    devices, openings,
    clock: { hour: c.hour, day: c.day, weather: c.weather, playing: c.playing, speed: c.speed },
    rooms: JSON.parse(JSON.stringify(app.envModel.rooms)),
    tankLevel: app.outdoor.getTankLevel(),
    people: app.people.all.map((p) => ({ x: p.x, z: p.z, floor: p.floor, visible: p.object.visible, mode: p.mode })),
  };
}

/** 按快照恢复设备、门窗、时间天气、室内环境和人物（功能页的演示要先各自结束） */
export function restoreInitialState(app: ResettableApp, state: InitialState): void {
  const r = app.devices.registry;
  for (const [id, s] of state.devices) {
    const mod = r.getModule(id);
    if (mod) {
      mod.info.data = s.infoData ? { ...s.infoData } : undefined;
      mod.info.maintain = s.maintain;
      mod.root.userData.info = mod.info;
    }
    // 报警类设备先关掉
    r.getElevator(id)?.reset();
    r.getSos(id)?.deactivate();
    r.getFireAlarm(id)?.deactivate();
    r.getCamera(id)?.setAlert(false);
    const extinguisher = r.getFireExtinguisher(id); if (extinguisher?.isDischarging()) extinguisher.stopDischarge();
    const blanket = r.getFireBlanket(id); if (blanket?.isDeployed()) blanket.reset();
    r.getSmokeSensor(id)?.setValue(0);
    r.getGasSensor(id)?.setValue(0);
    r.getWaterLeakSensor(id)?.setLeaking(false);
    if (s.on !== undefined) r.getPower(id)?.setOn(s.on);
    const light = r.getLighting(id);
    if (light && s.brightness !== undefined) { light.setBrightness(s.brightness); light.setColorTemperature(s.colorTemperature!); }
    if (s.curtain !== undefined) r.getCurtain(id)?.setOpenRatio(s.curtain);
    const climate = r.getClimate(id);
    if (climate && s.climate) { climate.setSetpoint(s.climate.setpoint); climate.setOn(s.climate.on); }
    const vent = r.getVentilation(id);
    if (vent && s.ventilation) { vent.setLevel(s.ventilation.level); vent.setOn(s.ventilation.on); }
    if (s.locked !== undefined) r.getLock(id)?.setLocked(s.locked);
    if (s.valveOpen !== undefined) r.getValve(id)?.setOpen(s.valveOpen);
    if (s.armed !== undefined) r.getCamera(id)?.setArmed(s.armed);
    if (s.indicator !== undefined) r.getIndicator(id)?.setIntensity(s.indicator);
    if (s.irrigating !== undefined) r.getIrrigation(id)?.setRunning?.(s.irrigating);
    if (s.status) r.setStatus(id, s.status);
  }
  for (const [id, open] of state.openings) app.openings.get(id)?.setOpen(open);
  app.envModel.haze = 0;
  for (const key of Object.keys(app.envModel.extra)) delete app.envModel.extra[key];
  for (const [room, values] of Object.entries(state.rooms)) Object.assign(app.envModel.rooms[room], values);
  app.outdoor.setPerimeterAlert(false);
  app.outdoor.showTankSection(false);
  app.outdoor.setTankLevel(state.tankLevel);
  const c = state.clock;
  app.clock.setPlaying(c.playing, c.speed);
  app.clock.setDay(c.day);
  app.clock.setWeather(c.weather);
  app.clock.setTime(c.hour);
  app.people.all.forEach((p, i) => {
    const s = state.people[i];
    if (s) p.resetTo(s.x, s.z, s.floor, { visible: s.visible, mode: s.mode });
  });
}
