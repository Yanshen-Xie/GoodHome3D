// “好房子”三维可视化系统 —— 程序入口
// 负责：创建渲染器 / 场景 / 摄像机，搭建房屋与环境，加载人物，初始化各功能模块，运行每帧的更新循环。
import * as THREE from 'three';
import { CSS2DRenderer, CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import './ui/style.css';
import { NavWorld } from './systems/nav.js';
import { Environment, WEATHER } from './scene/environment.js';
import { buildHouse } from './scene/house.js';
import { buildFurniture } from './scene/furniture.js';
import { placeImportedAsset, placeImportedAssets } from './scene/importedAssets.js';
import type { ImportedAssetPlacement } from './scene/importedAssets.js';
import { buildDevices } from './scene/devices.js';
import { SceneModuleCatalog } from './modules/runtime.js';
import { registerBuiltInSceneModules } from './modules/registerBuiltins.js';
import { sectionPlane, setSectionDoubleSide } from './scene/common.js';
import { preloadPbrTextures } from './scene/pbrTextures.js';
import { STAIR, FLOORS } from './scene/layout.js';
import { People } from './characters/people.js';
import { CameraRig, VIEWPOINTS, type Vec3Like } from './systems/cameraRig.js';
import type { ClimateCapability, OpeningsService } from './modules/contracts.js';
import type { DeviceRegistry } from './scene/deviceRegistry.js';
import { Selection } from './systems/selection.js';
import { EnvModel } from './systems/envModel.js';
import { Heatmap } from './systems/heatmap.js';
import { SimulationClock } from './systems/clock.js';
import { FrameScheduler } from './systems/scheduler.js';
import { FootprintService } from './systems/nav.js';
import { SceneModuleHost } from './modules/host.js';
import { mergeStatic } from './systems/optimize.js';
import { buildSceneBVH, disposeSceneBVH } from './systems/bvh.js';
import { IndoorDetailCuller } from './systems/detailCull.js';
import { PostFXPipeline } from './systems/postfx.js';
import { MirrorReflections } from './systems/mirrorReflections.js';
import { IndoorLighting } from './systems/indoorLighting.js';
import { buildFurnitureContactShadows } from './systems/contactShadows.js';
import { el, toast, disposeAllCharts, resizeAllCharts, resizeChartsIn } from './ui/ui.js';
import { Disposer } from './systems/disposer.js';
import { captureInitialState, restoreInitialState } from './systems/demoReset.js';
import type { InitialState } from './systems/demoReset.js';
import { Dashboard } from './ui/dashboard.js';
import type { AppEvent } from './ui/dashboard.js';
import { OverviewFeature } from './features/overview.js';
import { SafetyFeature } from './features/safety.js';
import { ComfortFeature } from './features/comfort.js';
import { GreenFeature } from './features/green.js';
import { SmartFeature } from './features/smart.js';
import { LayersFeature } from './features/layers.js';
import type { FeatureServices, FloorView, HomeStatus, LogLevel, Weather } from './features/services.js';

/** 取页面上必须存在的元素；缺了说明 index.html 和代码不一致，直接报清楚 */
function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error('页面缺少元素 #' + id);
  return element as T;
}

const loadingBar = document.querySelector<HTMLElement>('#loading .bar div')!;
const loadingText = document.querySelector<HTMLElement>('#loading p')!;
const progress = (p: number, text: string) => { loadingBar.style.width = p + '%'; loadingText.textContent = text; };
// 切后台/遮挡窗口时 requestAnimationFrame 会被浏览器暂停，用 80ms 超时兜底避免加载页永久挂起
const nextFrame = () => new Promise<void>((resolve) => {
  let done = false;
  const finish = () => { if (!done) { done = true; resolve(); } };
  requestAnimationFrame(finish);
  setTimeout(finish, 80);
});

// 各楼层显示方式对应的剖切高度：整栋不剖切；只看一层切在一层天花板下；看二层切掉屋顶
const CUT: Record<string, number> = { all: 100, 0: FLOORS[1].y - 0.25, 1: FLOORS[1].y * 2 - 0.35 };

interface Feature {
  buildPanel(root: HTMLElement): void;
  enter?(): void;
  leave?(): void;
  /** 一键复位时调用：立即结束本页所有进行中的演示 */
  reset?(): void;
  dispose?(): void;
  update?(dt: number, active: boolean): void;
  slowUpdate?(dt: number, active: boolean): void;
  onSelect?(object: THREE.Object3D | null): void;
}

/** 创建并启动整套系统；返回的 app.dispose() 会完整释放，之后可以再次调用 startApp() 重建 */
export async function startApp() {
  const container = byId('app');
  const lifetime = new Disposer(); // 本次运行的定时器和窗口监听
  let demoTimers = new Disposer(); // 演示级延时回调：恢复初始状态或销毁应用时统一取消
  setSectionDoubleSide(false);
  // ---------- 渲染器 ----------
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;  // 软阴影
  renderer.localClippingEnabled = true;                // 材质级剖切（分层查看）
  renderer.toneMapping = THREE.ACESFilmicToneMapping;   // 电影级色调映射
  renderer.toneMappingExposure = 0.78;
  container.append(renderer.domElement);
  const labelRenderer = new CSS2DRenderer();
  labelRenderer.setSize(window.innerWidth, window.innerHeight);
  labelRenderer.domElement.className = 'label-layer';
  container.append(labelRenderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.15, 6000);
  camera.position.set(...VIEWPOINTS[0].pos);

  // ---------- 场景搭建（异步贴图/HDRI/GLB 与同步建筑几何并行推进，压低离线冷启动耗时） ----------
  progress(10, '并行加载 PBR 贴图、环境光照与角色模型…'); await nextFrame();
  const pbrReady = preloadPbrTextures();
  const nav = new NavWorld(STAIR, FLOORS.map((f) => f.y));
  const env = new Environment(scene, renderer, nav);
  const envReady = env.initEnvironment();
  const indoorLighting = new IndoorLighting(renderer);
  const indoorLightingReady = indoorLighting.init();
  const peopleReady = new People(scene, nav).load();

  const house = buildHouse(nav);
  scene.add(house.root);
  const furniture = buildFurniture();
  // 场景模块统一交给宿主：负责逐帧更新、导航占地的登记 / 移动 / 撤销（家具已由布局挂到 furniture.root 下）
  const footprints = new FootprintService(nav);
  const moduleHost = new SceneModuleHost(scene, footprints);
  const solidFurniture = new Map(furniture.navFootprints.map((f) => [f.moduleId, f]));
  for (const module of furniture.modules) {
    const solid = solidFurniture.get(module.id);
    moduleHost.add(module, { mount: false, floor: solid?.floor ?? 0, footprint: !!solid });
    solidFurniture.delete(module.id);
  }
  // 不对应模块的占地（如淋浴区留空）直接登记
  for (const f of solidFurniture.values()) footprints.register(f.moduleId, f.floor, f.bounds);
  scene.add(furniture.root);
  // Blender 导出的 GLB（清单见 scene/importedAssets.ts）与智能设备装配并发完成
  const importedReady = placeImportedAssets(moduleHost, furniture.root);
  const moduleCatalog = new SceneModuleCatalog();
  registerBuiltInSceneModules(moduleCatalog);
  const devices = buildDevices({
    openings: house.openings,
    pvRoof: house.roofParts,
  });
  scene.add(devices.root);
  for (const module of devices.modules) moduleHost.add(module, { mount: false });

  progress(52, '等待模型解码与几何优化…'); await nextFrame();
  const [, , , imported, people] = await Promise.all([pbrReady, envReady, indoorLightingReady, importedReady, peopleReady]);
  // 房屋、家具、设备的所有材质都响应剖切平面（默认不裁剪，分层查看时生效）
  for (const root of [house.root, furniture.root, devices.root]) root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) if (!m.clippingPlanes) m.clippingPlanes = [sectionPlane];
  });
  nav.buildClearance();
  // 为主要落地家具生成单 Draw Call 底部软接触影（挂在 house.details，不干扰家具遍历与射线检测）
  const contactShadows = buildFurnitureContactShadows(moduleHost, house.details);
  // 静态几何合并：同一件物体里同材质的网格合并为一个，大幅减少绘制调用
  // （调试用：网址后加 ?nomerge 可跳过合并，便于逐件检查模型）
  const merged = location.search.includes('nomerge') ? 0 : [house.root, furniture.root, devices.root, env.group].reduce((s, r) => s + mergeStatic(r), 0);
  console.log('合并静态网格：减少', merged, '个绘制对象');
  indoorLighting.bind({ furnitureRoot: furniture.root, registry: devices.registry, indoorDetailsRoot: house.indoorDetails });
  indoorLighting.updateRoomLights(devices.registry);
  lifetime.add(devices.registry.onManualControl(() => indoorLighting.updateRoomLights(devices.registry)));
  const bvhCount = buildSceneBVH([house.root, furniture.root, devices.root, env.group], {
    forceRoots: [house.walls, house.floors, house.roof, house.details, house.indoorDetails],
  });
  console.log('构建网格 BVH 加速结构：', bvhCount, '个几何体');
  const detailCull = new IndoorDetailCuller(devices.registry, moduleHost, !location.search.includes('nomerge'));

  const envModel = new EnvModel();
  const clock = new SimulationClock(env, envModel);
  let safety: SafetyFeature;
  clock.onTimeChanged(() => indoorLighting.updateSun(clock.sun.elevation, clock.weather));
  clock.setTime(clock.hour); // 先算好太阳位置，功能页初始化时就能读到
  const rig = new CameraRig(camera, renderer.domElement, nav, {
    people, registry: devices.registry, openings: house.openings,
    furniture: imported.placed, obstacles: [house.root, furniture.root, devices.root],
    onSosPress: (id) => safety.toggleSOS(id, { focusCamera: false }),
  });
  rig.controls.target.set(...VIEWPOINTS[0].target);
  const postfx = new PostFXPipeline(renderer, scene, camera);
  const integratedGpu = postfx.integratedGpu;
  let renderScale = 1.0;
  const applyResolution = (high: boolean) => {
    const maxDpr = integratedGpu ? 1.0 : 1.5;
    const baseDpr = high ? Math.min(window.devicePixelRatio, maxDpr) : 1;
    const nextRatio = high ? baseDpr * renderScale : 1;
    if (Math.abs(renderer.getPixelRatio() - nextRatio) > 0.005) {
      renderer.setPixelRatio(nextRatio);
      postfx.setSize(window.innerWidth, window.innerHeight);
    }
  };
  if (integratedGpu) {
    applyResolution(true);
    env.sun.shadow.mapSize.set(1024, 1024);
    env.sun.shadow.map?.dispose();
    env.sun.shadow.map = null;
    env.markShadowDirty();
  }
  const mirrorReflections = new MirrorReflections(moduleHost, scene, camera, [house.walls, house.floors, house.roof, house.openingsGroup], postfx.supported, people.player.body, integratedGpu);
  lifetime.add(() => mirrorReflections.dispose());

  // 楼层显示与剖切：手动剖切高度优先，否则按当前显示的楼层
  let view: FloorView = 'all';
  let manualCut: number | null = null;
  const viewListeners: (() => void)[] = [];
  const applySection = () => {
    sectionPlane.constant = manualCut ?? CUT[view];
    setSectionDoubleSide(sectionPlane.constant < 99);
    env.markShadowDirty();
    for (const listener of viewListeners) listener();
  };

  // 各功能页在下面创建；跨功能页的共享状态只通过 home 读取
  let comfort: ComfortFeature, green: GreenFeature, smart: SmartFeature, layers: LayersFeature;
  let activateTab: (id: string) => void = () => {};
  const home: HomeStatus = {
    get shadingOn() { return comfort.shadingOn; },
    get tvOn() { return smart.tvOn; },
    get fireActive() { return safety.fireActive; },
    get sosActive() { return !!safety.sos; },
    get fallActive() { return !!safety.fallActive; },
    get energy() { return green; },
  };

  let selection: Selection;
  let dashboard: Dashboard;
  const app = {
    renderer, scene, camera, nav, env, indoorLighting, rig, envModel, clock, people, moduleCatalog, CUT,
    devices,
    openings: house.openings,
    moduleHost, footprints,
    heatmaps: [new Heatmap(scene, 0), new Heatmap(scene, 1)],
    labels: [] as CSS2DObject[],
    events: [] as AppEvent[],
    pickables: [house.root, furniture.root, devices.root, env.group, ...people.all.map((p) => p.object)],
    outdoor: env,
    sceneLayers: {
      house: house.root, walls: house.walls, openings: house.openingsGroup,
      furniture: furniture.root, devices: devices.root, outdoor: env.group,
    },
    house: {
      sunBlockers: [house.walls, house.floors, house.roof, house.details],
      gutterY: house.roofParts.gutterY,
      roofHalfDepth: house.roofParts.halfD,
      addFixture: (object: THREE.Object3D) => { house.root.add(object); },
    },
    home,
    get selection() { return selection; },
    get dashboard() { return dashboard; },
    features: {} as Record<string, Feature>,
    activeTab: undefined as string | undefined,
    scheduler: null as FrameScheduler | null,
    fps: 60,
    /** 累计帧率统计（真实时间）：整段平均帧率 = frames / seconds；longFrames 为超过 100 ms 的卡顿帧数 */
    perf: { frames: 0, seconds: 0, longFrames: 0, worstMs: 0 },
    resetPerf() { Object.assign(app.perf, { frames: 0, seconds: 0, longFrames: 0, worstMs: 0 }); },
    /** 在三维场景中放一个 HTML 标签 */
    makeLabel(html: string, cls: string, x: number, y: number, z: number, parent: THREE.Object3D = scene) {
      const div = el('div', { class: 'lbl ' + (cls || '') });
      div.innerHTML = html;
      const obj = new CSS2DObject(div);
      obj.position.set(x, y, z);
      parent.add(obj);
      app.labels.push(obj);
      return obj;
    },
    /** 显示哪一层：'all' 整栋（含屋顶）、0 只看一层、1 看到二层（去掉屋顶） */
    get view() { return view; },
    viewFloor(v: FloorView) { view = v; applySection(); },
    get manualCut() { return manualCut; },
    /** 手动剖切高度；≥ 8.9 或 null 表示不剖切，回到按楼层显示 */
    setCut(height: number | null) { manualCut = height === null || height >= 8.9 ? null : height; applySection(); },
    onViewChange(listener: () => void) { viewListeners.push(listener); },
    flyTo: (pos: Vec3Like, target: Vec3Like, duration?: number) => rig.flyTo(pos, target, duration),
    get sun() { return clock.sun; },
    get sunFactor() { return clock.sunFactor; },
    setTime: (hour: number) => clock.setTime(hour),
    setWeather: (weather: Weather) => clock.setWeather(weather),
    setPlaying: (playing: boolean, speed?: number) => clock.setPlaying(playing, speed),
    onTimeChanged: (listener: (hour: number) => void) => clock.onTimeChanged(listener),
    /** 演示级延时操作（恢复初始状态或销毁应用时自动取消，防止旧回调篡改复位后状态） */
    later: (fn: () => void, ms: number) => { if (!lifetime.isDisposed) demoTimers.later(fn, ms); },
    resumeDepartureAfterFire: () => smart.resumeDepartureAfterFire(),
    dispose: () => {},
    log(level: LogLevel, text: string) {
      app.events.unshift({ time: clock.format(), level, text });
      if (app.events.length > 60) app.events.pop();
    },
    get heatmap() { return layers; },
    activateTab: (id: string) => activateTab(id),
    /** 运行中再放一件导入模型（调试和测试用；正式场景请登记在 IMPORTED_ASSETS） */
    placeImportedAsset: (placement: ImportedAssetPlacement) => placeImportedAsset(placement, moduleHost, furniture.root),
    toggleDashboard: () => app.dashboard.toggle(),
    /** 恢复初始状态：结束所有演示，设备、门窗、时间天气、人物和视角回到启动时的样子 */
    resetDemo() {
      demoTimers.dispose();
      demoTimers = new Disposer();
      detailCull.restore();
      for (const t of tabs) t.feature.reset?.();
      restoreInitialState(app, initialState);
      green.slowUpdate(0, false);
      layers.setHeatmap('none');
      rig.setMode('orbit');
      app.setCut(null);
      app.viewFloor('all');
      selection.select(null);
      if (dashboard.visible) dashboard.toggle();
      rig.flyTo(VIEWPOINTS[0].pos, VIEWPOINTS[0].target);
      activateTab('overview');
      app.log('ok', '已恢复初始状态');
      toast('已恢复初始状态');
    },
    highQuality: true,
    setQuality(high: boolean) {
      app.highQuality = high;
      renderScale = 1.0;
      applyResolution(high);
      postfx.setEnabled(high);
      const targetShadowSize = high ? (integratedGpu ? 1024 : 2048) : 1024;
      if (env.sun.shadow.mapSize.x !== targetShadowSize || env.sun.shadow.mapSize.y !== targetShadowSize) {
        env.sun.shadow.mapSize.set(targetShadowSize, targetShadowSize);
        env.sun.shadow.map?.dispose();
        env.sun.shadow.map = null;
      }
      env.markShadowDirty();
    },
  };
  selection = new Selection(app);
  // 编译期检查：主程序实现了功能页需要的全部窄接口
  const services: FeatureServices = app;
  let initialState: InitialState;

  progress(72, '初始化功能模块…'); await nextFrame();
  // 分层查看最先创建：舒适、智慧功能页通过 heatmap 接口使用它的热力图
  layers = new LayersFeature(services);
  safety = new SafetyFeature(services);
  comfort = new ComfortFeature(services);
  green = new GreenFeature(services);
  smart = new SmartFeature(services);
  const tabs: { id: string; name: string; color: string; feature: Feature }[] = [
    { id: 'overview', name: '总览', color: '#2563eb', feature: new OverviewFeature(services) },
    { id: 'safety', name: '安全耐久', color: '#dc2626', feature: safety },
    { id: 'comfort', name: '健康舒适', color: '#d97706', feature: comfort },
    { id: 'green', name: '绿色低碳', color: '#16a34a', feature: green },
    { id: 'smart', name: '智慧便捷', color: '#7c3aed', feature: smart },
    { id: 'layers', name: '分层查看', color: '#0284c7', feature: layers },
  ];
  app.features = Object.fromEntries(tabs.map((t) => [t.id, t.feature]));
  dashboard = new Dashboard(app);
  const ui = buildUI(app, tabs, lifetime);
  activateTab = ui.activate;
  clock.setTime(clock.hour);
  app.log('ok', '系统启动，全屋设备在线');
  initialState = captureInitialState(app);
  for (const f of imported.failed) app.log('err', `导入模型 ${f.id} 加载失败：${f.error}`);

  progress(90, '编译着色器与预热首帧…'); await nextFrame();
  // 昼夜环境贴图已统一为同尺寸 512 CubeUV 且 sun.castShadow 恒为 true（由主循环按脏标记/节流更新阴影贴图）；
  // 同时预热运行期首次出现的角色、雨粒、洗墙壁灯、夜间窗光以及 DoubleSide 剖切材质，消除首次切楼层/起火/切夜编译卡顿。
  const intruderWasVisible = people.intruder.object.visible;
  const playerWasVisible = people.player.object.visible;
  const rainWasVisible = env.rain.visible;
  const lampPoolsWasVisible = env.lampPools?.visible ?? false;
  const wallWashWasVisible = env.wallWashPools?.visible ?? false;
  people.intruder.object.visible = true;
  people.player.object.visible = true;
  env.rain.visible = true;
  if (env.lampPools) env.lampPools.visible = true;
  if (env.wallWashPools) env.wallWashPools.visible = true;
  smart.windowGlow();
  setSectionDoubleSide(true);
  postfx.precompile();
  setSectionDoubleSide(false);
  postfx.precompile();
  await nextFrame();

  people.intruder.object.visible = intruderWasVisible;
  people.player.object.visible = playerWasVisible;
  env.rain.visible = rainWasVisible;
  if (env.lampPools) env.lampPools.visible = lampPoolsWasVisible;
  if (env.wallWashPools) env.wallWashPools.visible = wallWashWasVisible;
  env.markShadowDirty();
  progress(96, '预热后处理与首帧渲染…'); await nextFrame();
  if (env.shadowActive) {
    renderer.shadowMap.needsUpdate = true;
    env.shadowDirty = false;
  }
  if (postfx.active) {
    postfx.setTwinMode(false);
    postfx.render(0);
  } else {
    renderer.render(scene, camera);
  }
  document.getElementById('loading')?.remove();

  // ---------- 主循环 ----------
  // 统一更新调度：逐帧任务按下面的顺序执行，慢任务每 0.5 秒一次
  const scheduler = new FrameScheduler(0.5);
  scheduler.every('时钟', (dt) => clock.advance(dt));
  scheduler.every('门窗', (dt) => house.openings.update(dt));
  scheduler.every('场景模块', (dt) => moduleHost.update(dt));
  scheduler.every('人物', (dt) => people.update(dt));
  scheduler.every('摄像机', (dt) => rig.update(dt));
  const shadowFocus = new THREE.Vector3();
  const walkForward = new THREE.Vector3();
  scheduler.every('室外环境', (dt) => {
    if (rig.mode === 'walk') {
      if (rig.walk.thirdPerson) {
        shadowFocus.copy(rig.walk.player.object.position);
      } else {
        camera.getWorldDirection(walkForward);
        shadowFocus.copy(camera.position).addScaledVector(walkForward, 3);
      }
    } else {
      shadowFocus.copy(rig.controls.target);
    }
    env.update(dt, camera, shadowFocus);
  });
  for (const t of tabs) scheduler.every('功能页 ' + t.id, (dt) => t.feature.update?.(dt, t.id === app.activeTab));
  scheduler.every('选中框', () => app.selection.update());
  scheduler.every('室内细部剔除', () => detailCull.update({
    camera,
    view,
    manualCut,
    twin: !!smart.twin,
    walkMode: rig.mode === 'walk',
    selected: selection.selected,
  }));
  scheduler.every('灯光池', () => devices.lightPool.update(camera, sectionPlane.constant));
  scheduler.slow('室内光照联动', () => indoorLighting.updateRoomLights(devices.registry));
  scheduler.slow('室内环境模拟', (dt) => stepEnvironment(app, dt));
  for (const t of tabs) scheduler.slow('功能页 ' + t.id, (dt) => t.feature.slowUpdate?.(dt, t.id === app.activeTab));
  scheduler.slow('数据大屏', () => app.dashboard.slowUpdate());
  scheduler.slow('信息卡片', () => app.selection.refreshData());
  app.scheduler = scheduler;

  const timer = new THREE.Clock();
  let frames = 0, fpsTime = 0;
  let shadowElapsed = 0;
  let hadVisibleLabels = false;
  let adaptAccumTime = 0, adaptFrames = 0;
  const fpsEl = byId('fps');
  const fpsHistory: number[] = [];
  let rafId = 0;
  function loop() {
    if (lifetime.isDisposed) return;
    rafId = requestAnimationFrame(loop);
    try { frame(); } catch (e) { console.error(e); } // 某个功能出错时不影响整个画面继续运行
  }
  function frame() {
    const raw = timer.getDelta();
    // 有界子步积分：低帧率时避免模拟时间慢于真实时间，同时每步仍 ≤0.05s 保证碰撞和寻路稳定
    const simDelta = Math.min(raw, 0.2);
    let remaining = simDelta;
    while (remaining > 1e-6) {
      const step = Math.min(remaining, 0.05);
      scheduler.tick(step);
      remaining -= step;
    }
    const renderDt = Math.min(raw, 0.05);
    // 被剖切掉的楼层标签（以及只看二层时的一层标签）隐藏；已移出场景的标签顺手从列表里清理
    const cut = sectionPlane.constant;
    const hideLower = app.view === 1 && app.manualCut === null;
    let kept = 0;
    let visibleLabelCount = 0;
    for (const l of app.labels) {
      if (!l.parent) continue;
      const hidden = l.position.y > cut + 0.3 || (hideLower && l.position.y < FLOORS[1].y - 0.1);
      const nextOpacity = hidden ? '0' : '';
      if (l.element.style.opacity !== nextOpacity) l.element.style.opacity = nextOpacity;
      if (l.visible && !hidden) visibleLabelCount++;
      app.labels[kept++] = l;
    }
    app.labels.length = kept;
    const isTwin = !!smart.twin;
    // 智能阴影调度：仅当太阳/视锥/剖切/画质脏标记置位，或距上次更新 ≥80ms（约 12.5Hz）时重绘阴影贴图
    shadowElapsed += raw;
    if (env.shadowActive && !isTwin && (env.shadowDirty || shadowElapsed >= 0.08)) {
      renderer.shadowMap.needsUpdate = true;
      env.shadowDirty = false;
      shadowElapsed = 0;
    }
    mirrorReflections.update(app.highQuality && !isTwin);
    if (contactShadows) contactShadows.visible = !isTwin;
    postfx.setTwinMode(isTwin);
    postfx.updateForCamera(Math.hypot(camera.position.x, camera.position.y - 2.5, camera.position.z));
    postfx.render(renderDt);
    // 无可见标签且上一帧也无可见标签时跳过 CSS2DRenderer 全场景遍历
    if (visibleLabelCount > 0 || hadVisibleLabels) {
      labelRenderer.render(scene, camera);
      hadVisibleLabels = visibleLabelCount > 0;
    }
    // 帧率按真实时间统计；用限制后的 dt 会在低于 20 FPS 时把帧率算高，也会抹掉卡顿
    const perf = app.perf;
    perf.frames++; perf.seconds += raw;
    if (raw > 0.1) perf.longFrames++;
    perf.worstMs = Math.max(perf.worstMs, raw * 1000);
    // 集显自适应分辨率：连续 2s 平均帧率偏低时小幅降缩放，流畅后自动恢复
    if (integratedGpu && app.highQuality) {
      adaptAccumTime += raw;
      adaptFrames++;
      if (adaptAccumTime >= 2.0) {
        const recentFps = adaptFrames / adaptAccumTime;
        if (recentFps < 28 && renderScale > 0.75) {
          renderScale = Math.max(0.75, +(renderScale - 0.1).toFixed(2));
          applyResolution(true);
        } else if (recentFps > 44 && renderScale < 1.0) {
          renderScale = Math.min(1.0, +(renderScale + 0.1).toFixed(2));
          applyResolution(true);
        }
        adaptAccumTime = 0;
        adaptFrames = 0;
      }
    }
    frames++; fpsTime += raw;
    if (fpsTime >= 1) {
      app.fps = frames / fpsTime;
      fpsHistory.push(app.fps); if (fpsHistory.length > 60) fpsHistory.shift();
      const avg = fpsHistory.reduce((a, b) => a + b, 0) / fpsHistory.length;
      fpsEl.textContent = `FPS ${app.fps.toFixed(0)}（平均 ${avg.toFixed(0)}）`;
      fpsEl.classList.toggle('low', app.fps < 25);
      frames = 0; fpsTime = 0;
    }
  }
  loop();

  lifetime.listen(window, 'resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    postfx.setSize(window.innerWidth, window.innerHeight);
    labelRenderer.setSize(window.innerWidth, window.innerHeight);
    app.dashboard.resize();
    resizeAllCharts();
  });

  // ---------- 完整销毁 ----------
  // 顺序：停主循环 → 取消定时器和窗口监听 → 各子系统的监听与动画 → 场景模块 → 图表与页面元素 → GPU 资源
  app.dispose = () => {
    if (lifetime.isDisposed) return;
    cancelAnimationFrame(rafId);
    demoTimers.dispose();
    lifetime.dispose();
    scheduler.clear();
    selection.dispose();
    rig.onModeChange = null;
    rig.walk.onChange = undefined;
    rig.dispose();
    people.dispose();
    moduleHost.dispose();
    disposeAllCharts();
    dashboard.dispose();
    for (const label of app.labels) label.removeFromParent();
    app.labels.length = 0;
    for (const t of tabs) t.feature.dispose?.();
    detailCull.restore();
    postfx.dispose();
    indoorLighting.dispose();
    env.dispose();
    disposeSceneGraph(scene);
    renderer.dispose();
    renderer.forceContextLoss();
    renderer.domElement.remove();
    labelRenderer.domElement.remove();
    for (const id of ['tabs', 'left', 'views', 'timebar', 'info', 'toast', 'walkHelp']) byId(id).replaceChildren();
    for (const element of ui.topbarItems) element.remove();
    ui.cleanup();
    document.body.classList.remove('panel-collapsed', 'dash-on');
    for (const id of ['info', 'legend', 'walkHelp', 'crosshair']) byId(id).classList.remove('show');
    sectionPlane.constant = 100;
    setSectionDoubleSide(false);
    if (window.app === app) delete window.app;
  };
  window.app = app;
  return app;
}

export type AppInstance = Awaited<ReturnType<typeof startApp>>;

declare global {
  interface Window {
    app?: AppInstance;
    startApp?: typeof startApp;
  }
}

/** 释放场景里全部几何体、材质和贴图（包括共享材质；共享材质下次使用时会自动重新上传） */
function disposeSceneGraph(scene: THREE.Scene) {
  disposeSceneBVH(scene);
  const textures = new Set<THREE.Texture>();
  scene.traverse((object) => {
    const mesh = object as THREE.Mesh;
    mesh.geometry?.dispose();
    const material = mesh.material;
    for (const m of material ? (Array.isArray(material) ? material : [material]) : []) {
      for (const value of Object.values(m)) if (value instanceof THREE.Texture) textures.add(value);
      m.dispose();
    }
  });
  for (const t of [scene.environment, scene.background]) if (t instanceof THREE.Texture) textures.add(t);
  for (const texture of textures) texture.dispose();
  scene.clear();
}

interface StepEnvApp {
  openings: OpeningsService;
  devices: { registry: DeviceRegistry };
  people: People;
  clock: SimulationClock;
  home: HomeStatus;
  envModel: EnvModel;
}

/** 每 0.5 秒推进一次室内环境模拟 */
function stepEnvironment(app: StepEnvApp, dt: number) {
  const { openings, devices, people, clock, home } = app;
  const registry = devices.registry;
  const roomWindows: Record<string, boolean> = {};
  for (const w of openings.list(['window', 'slide'])) if (w.isOpen() && w.room) roomWindows[w.room] = true;
  const count: Record<string, number> = {};
  for (const p of people.list) if (p.room && p.object.visible) count[p.room] = (count[p.room] ?? 0) + 1;
  const acByRoom: Record<string, ClimateCapability | undefined> = {};
  for (const d of registry.byType('ac')) if (d.room) acByRoom[d.room] = registry.getClimate(d.id);
  const curtainByRoom: Record<string, number> = {};
  for (const d of registry.byType('curtain')) if (d.room) curtainByRoom[d.room] = registry.getCurtain(d.id)?.getOpenRatio() ?? 0;
  const ventilation = registry.getVentilation('fresh-air');
  const ventRooms = new Set(ventilation?.getOutlets?.().map((v) => v.room) ?? []);
  const openPlan = (id: string) => id === 'living' || id === 'dining';
  const ctx = {
    sun: clock.sun, sunFactor: clock.sunFactor,
    windowsOpen: (id: string) => roomWindows[id] || (openPlan(id) && (roomWindows.living || roomWindows.dining)) || (id === 'hall2' && roomWindows.family),
    acOn: (id: string) => acByRoom[id]?.isOn() || (id === 'dining' && !!acByRoom.living?.isOn()),
    acSet: (id: string) => (acByRoom[id] ?? acByRoom.living)?.getSetpoint() ?? 26,
    curtainOpen: (id: string) => curtainByRoom[id],
    people: (id: string) => count[id] ?? 0,
    cooking: people.list.some((p) => p.preparingMeal),
    fresh: { on: ventilation?.isOn() ?? false, level: ventilation?.getLevel() ?? 0, rooms: ventRooms },
    shading: home.shadingOn,
    tvOn: home.tvOn,
  };
  const simDt = dt * (clock.playing ? Math.max(1, clock.speed / 20) : 1) * 6;
  app.envModel.step(simDt, ctx);
}

interface TabEntry {
  id: string;
  name: string;
  color: string;
  feature: Feature;
}

interface BuildUIApp {
  clock: SimulationClock;
  activeTab: string | undefined;
  rig: CameraRig;
  view: FloorView;
  viewFloor(v: FloorView): void;
  setCut(height: number | null): void;
  onViewChange(listener: () => void): void;
  resetDemo(): void;
  dashboard: Dashboard;
  selection: Selection;
}

// ---------------- 界面 ----------------
/** 生成标签页、楼层切换、视点和时间栏，返回切换标签页的函数与清理钩子 */
function buildUI(app: BuildUIApp, tabs: readonly TabEntry[], lifetime: Disposer): { activate: (id: string) => void; topbarItems: HTMLElement[]; cleanup: () => void } {
  const { clock } = app;
  const tabBox = byId('tabs');
  const left = byId('left');
  const panels: Record<string, HTMLElement> = {};
  const extraEls: HTMLElement[] = [];

  // 左侧面板收起/展开控制（header 用语义标签而非 div，避免影响 #left > div 面板选择器）
  const panelTitleEl = el('span', { class: 'left-title-text' }, '');
  const setCollapsed = (collapsed: boolean) => {
    document.body.classList.toggle('panel-collapsed', collapsed);
    if (!collapsed && app.activeTab && panels[app.activeTab]) {
      const currentPanel = panels[app.activeTab];
      requestAnimationFrame(() => resizeChartsIn(currentPanel));
    }
  };
  const leftHead = el('header', { class: 'left-head' },
    el('div', { class: 'left-title' }, el('span', { class: 'left-dot' }), panelTitleEl),
    el('button', { type: 'button', class: 'left-collapse-btn', title: '收起控制面板以最大化 3D 视野', onclick: () => setCollapsed(true) }, '收起 ◂'),
  );
  left.append(leftHead);

  const expandBtn = el('button', {
    id: 'left-toggle',
    type: 'button',
    title: '展开控制面板',
    onclick: () => setCollapsed(false),
  }, el('span', { class: 'left-dot' }), el('span', { class: 'toggle-label' }, '面板'), el('span', { class: 'toggle-arrow' }, '▸'));
  document.body.append(expandBtn);
  extraEls.push(expandBtn);
  document.body.classList.remove('panel-collapsed');

  for (const t of tabs) {
    const b = el('button', { onclick: () => activate(t.id) }, t.name);
    b.dataset.id = t.id;
    tabBox.append(b);
    // 每个功能页面板带自己的类名（如 panel-safety），各页样式写在这个前缀下，互不影响
    const panel = el('div', { class: 'panel panel-' + t.id, style: 'display:none' });
    t.feature.buildPanel(panel);
    left.append(panel);
    panels[t.id] = panel;
  }
  function activate(id: string) {
    app.rig.setMode('orbit');
    setCollapsed(false);
    const prev = app.activeTab;
    if (prev === id) return;
    if (prev) tabs.find((t) => t.id === prev)?.feature.leave?.();
    app.activeTab = id;
    const t = tabs.find((x) => x.id === id);
    if (!t) return;
    document.documentElement.style.setProperty('--tab-color', t.color);
    panelTitleEl.textContent = t.name;
    const lbl = expandBtn.querySelector('.toggle-label');
    if (lbl) lbl.textContent = t.name;
    for (const b of Array.from(tabBox.children) as HTMLElement[]) b.classList.toggle('active', b.dataset.id === id);
    for (const [k, p] of Object.entries(panels)) p.style.display = k === id ? '' : 'none';
    left.scrollTop = 0;
    t.feature.enter?.();
    requestAnimationFrame(() => resizeChartsIn(panels[id]));
  }

  // 右上角：楼层切换 + 数据大屏
  const right = document.querySelector('#topbar .right')!;
  const floorBox = el('div', { class: 'floor-switch' });
  const floorBtns = ([['all', '整栋'], [0, '一层'], [1, '二层']] as [FloorView, string][]).map(([v, label]) => {
    const b = el('button', { onclick: () => { app.rig.setMode('orbit'); app.viewFloor(v); } }, label);
    b.dataset.v = String(v);
    floorBox.append(b);
    return b;
  });
  const syncView = () => floorBtns.forEach((b) => b.classList.toggle('on', b.dataset.v === String(app.view)));
  app.onViewChange(syncView);
  syncView();
  const previewLink = import.meta.env.DEV
    ? el('a', {
      class: 'module-preview-link',
      href: '/src/dev/module-preview.html',
      target: '_blank',
      rel: 'opener', // 预览页通过 window.opener 读取整屋运行时的实时模块
      title: '打开家具和设备的独立模块预览页',
    }, '🧩 原子模块')
    : null;
  const topbarItems: HTMLElement[] = [
    floorBox,
    ...(previewLink ? [previewLink] : []),
    el('button', { class: 'btn reset-btn', title: '结束所有演示，回到启动时的状态', onclick: () => app.resetDemo() }, '↺ 恢复初始状态'),
    el('button', { class: 'btn dash-btn', onclick: () => { app.rig.setMode('orbit'); app.dashboard.toggle(); } }, '📊 数据大屏'),
  ];
  right.prepend(...topbarItems);

  // 视点按钮：常用 4 个常驻单行，其余收纳进「更多视角」弹出菜单，旁边突出「角色漫游」
  const views = byId('views');
  const QUICK_VIEW_IDS = new Set(['overview', 'f1', 'f2', 'living']);
  const quickViews = VIEWPOINTS.filter((v) => QUICK_VIEW_IDS.has(v.id));
  const moreViews = VIEWPOINTS.filter((v) => !QUICK_VIEW_IDS.has(v.id));
  const flyView = (v: (typeof VIEWPOINTS)[number]) => {
    app.rig.flyTo(v.pos, v.target);
    app.viewFloor(v.view);
  };
  for (const v of quickViews) {
    views.append(el('button', { class: 'view-btn', 'data-view': v.id, onclick: () => flyView(v) }, v.name));
  }
  const morePopover = el('div', { id: 'views-popover', class: 'views-popover' });
  const setMoreOpen = (open: boolean) => {
    morePopover.classList.toggle('show', open);
    moreBtn.classList.toggle('on', open);
    moreBtn.setAttribute('aria-expanded', String(open));
  };
  for (const v of moreViews) {
    morePopover.append(el('button', {
      type: 'button',
      class: 'view-btn',
      'data-view': v.id,
      onclick: () => { flyView(v); setMoreOpen(false); },
    }, v.name));
  }
  const moreBtn = el('button', {
    type: 'button',
    class: 'view-more-btn',
    'aria-expanded': 'false',
    onclick: (e: Event) => { e.stopPropagation(); setMoreOpen(!morePopover.classList.contains('show')); },
  }, '更多视角 ▾');
  views.append(moreBtn);
  const walkBtn = el('button', { class: 'walk', onclick: (e: MouseEvent) => { setMoreOpen(false); app.rig.setMode(app.rig.mode === 'walk' ? 'orbit' : 'walk'); (e.currentTarget as HTMLButtonElement | null)?.blur(); } }, '角色漫游');
  views.append(walkBtn);
  byId('bottom-dock').append(morePopover);
  extraEls.push(morePopover);
  lifetime.listen(window, 'pointerdown', (e) => {
    const target = e.target as Node | null;
    if (morePopover.classList.contains('show') && target && !morePopover.contains(target) && target !== moreBtn) {
      setMoreOpen(false);
    }
  });
  const walk = app.rig.walk;
  const help = byId('walkHelp');
  const status = el('span', { class: 'walk-status' });
  const walkAction = (key: string) => el('button', {
    type: 'button', onclick: (e: MouseEvent) => {
      walk.action('Key' + key);
      (e.currentTarget as HTMLButtonElement | null)?.blur();
    },
  }, el('kbd', {}, key), el('span'));
  const viewButton = walkAction('V'), seatButton = walkAction('F'), sosButton = walkAction('H');
  const doorButton = walkAction('G'), lightButton = walkAction('L'), elevatorButton = walkAction('T');
  const tvButton = walkAction('R'), curtainButton = walkAction('C');
  help.replaceChildren(
    el('div', { class: 'walk-actions' }, status, viewButton, seatButton, sosButton, doorButton, lightButton, elevatorButton, tvButton, curtainButton),
    el('div', { class: 'walk-keys' }, 'WASD / 方向键 移动　Shift 奔跑　拖动 / Q E 转向　H 求助　G 开关门　L 开关灯　T 乘电梯　Esc 退出'),
  );
  function syncAction(button: HTMLButtonElement, label: string) {
    const span = button.lastElementChild!;
    if (span.textContent === label && button.hidden === !label) return;
    span.textContent = label;
    button.hidden = !label;
  }
  walk.onChange = () => {
    const label = walk.location + ' · ' + walk.player.activity;
    if (status.textContent !== label) status.textContent = label;
    syncAction(viewButton, walk.thirdPerson ? '切到第一人称' : '切到第三人称');
    const seatLabel = walk.nearby ? '坐下 · ' + walk.nearby.name : '靠近座椅坐下';
    syncAction(seatButton, walk.seated ? '起身' : seatLabel);
    syncAction(sosButton, walk.sosLabel);
    const disabled = !walk.nearby || walk.rising || walk.ridingElevator;
    if (seatButton.disabled !== disabled) seatButton.disabled = disabled;
    syncAction(doorButton, walk.doorLabel);
    syncAction(lightButton, walk.lightLabel);
    syncAction(elevatorButton, walk.elevatorLabel);
    if (elevatorButton.disabled !== walk.elevatorDisabled) elevatorButton.disabled = walk.elevatorDisabled;
    syncAction(tvButton, walk.tvLabel);
    syncAction(curtainButton, walk.curtainLabel);
    byId('crosshair').classList.toggle('show', !walk.thirdPerson);
  };
  let wasCollapsed = false;
  app.rig.onModeChange = (mode) => {
    const active = mode === 'walk';
    walkBtn.textContent = active ? '退出漫游' : '角色漫游';
    help.classList.toggle('show', active);
    if (active) {
      if (document.activeElement instanceof HTMLElement && !document.activeElement.matches('input, textarea, select, [contenteditable]')) {
        document.activeElement.blur();
      }
      wasCollapsed = document.body.classList.contains('panel-collapsed');
      setCollapsed(true);
      app.selection.select(null);
      app.setCut(null);
      app.viewFloor('all');
    } else {
      byId('crosshair').classList.remove('show');
      setCollapsed(wasCollapsed);
    }
  };

  // 时间栏：紧凑悬浮胶囊
  const tb = byId('timebar');
  const clockEl = el('span', { class: 'clock' });
  const sunEl = el('span', { class: 'sun' });
  const range = el('input', { type: 'range', min: 0, max: 23.99, step: 0.05 });
  range.addEventListener('input', () => clock.setTime(+range.value));
  const playBtn = el('button', { class: 'btn time-play-btn', onclick: () => clock.setPlaying(!clock.playing) });
  const speedSel = el('select', { class: 'time-speed', title: '时间推进速度' }, ...[[60, '1分/秒'], [300, '5分/秒'], [1200, '20分/秒']].map(([v, l]) => el('option', { value: v }, l)));
  speedSel.addEventListener('change', () => clock.setPlaying(clock.playing, +speedSel.value));
  const daySel = el('select', { class: 'time-day', title: '节气与太阳赤纬' }, ...[[172, '夏至'], [80, '春分'], [266, '秋分'], [355, '冬至']].map(([v, l]) => el('option', { value: v }, l)));
  daySel.addEventListener('change', () => clock.setDay(+daySel.value));
  const weatherSel = el('select', { class: 'time-weather', title: '当前天气' }, ...Object.entries(WEATHER).map(([k, w]) => el('option', { value: k }, w.name)));
  weatherSel.addEventListener('change', () => clock.setWeather(weatherSel.value as Weather));
  tb.append(clockEl, range, playBtn, speedSel, daySel, weatherSel, sunEl);
  function syncTime() {
    clockEl.textContent = clock.format();
    if (document.activeElement !== range) range.value = String(clock.hour);
    playBtn.textContent = clock.playing ? '⏸' : '▶';
    playBtn.title = clock.playing ? '暂停时间' : '播放时间';
    const s = clock.sun;
    sunEl.textContent = s.elevation > 0 ? `☀ ${s.elevation.toFixed(0)}° ${s.azimuth >= 0 ? '西' : '东'}${Math.abs(s.azimuth).toFixed(0)}°` : '🌙 夜间';
    weatherSel.value = clock.weather;
    daySel.value = String(clock.day);
    speedSel.value = String(clock.speed);
  }
  clock.onTimeChanged(syncTime);

  app.selection.onSelect = (obj) => { for (const t of tabs) t.feature.onSelect?.(obj); };
  activate('overview');
  return {
    activate,
    topbarItems,
    cleanup: () => {
      for (const node of extraEls) node.remove();
    },
  };
}

window.startApp = startApp;
startApp().catch((e) => {
  console.error(e);
  const p = document.querySelector('#loading p');
  if (p) p.textContent = '加载失败：' + e.message + '（请使用最新版 Chrome 或 Edge，并确认已开启硬件加速）';
});
