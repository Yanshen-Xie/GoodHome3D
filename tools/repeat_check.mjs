// 重复演示检查：四类功能的每个演示「触发 → 等待 → 本页复位按钮」，一轮演示完后按右上角「恢复初始状态」，连做 3 轮。
// 判定：
//  - 每轮按「恢复初始状态」后，设备、门窗、人物、报警、天气和导航危险区必须和启动时完全一致；
//  - 场景物体数每轮都和第 1 轮相同；
//  - 「游离几何体」不增长：显卡里登记的几何体数减去场景里实际挂着的几何体数，就是已经移出场景却没有释放的数量。
//    开始前先把场景里所有物体强制画一遍（预热），排除「物体第一次被画出来才上传」造成的增长。
//    修复前危险圈、轮椅、积水面没有释放，每轮稳定多 30 个左右。
//  - 全程没有页面报错，所有按钮都能找到。
// 各演示自己的复位按钮之后和启动时的差异只作记录（如火灾复位后厨房门保持打开），不算失败。
// 用法：node tools/repeat_check.mjs [地址] [结果.json] [轮数，至少 3]
//       LEAK_PROBE=1 node tools/repeat_check.mjs   每轮故意留下 10 个没释放的几何体，确认本检查能抓到泄漏（应判未通过）
import fs from 'node:fs';
import { launchBrowser } from './browser.mjs';

const url = process.argv[2] ?? 'http://127.0.0.1:5188/';
const out = process.argv[3] ?? 'dev/repeat_check.json';
const rounds = Math.max(3, +(process.argv[4] ?? 3));
const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
await page.goto(url);
await page.waitForFunction(() => window.app && !document.getElementById('loading'), null, { timeout: 120000 });
await page.waitForTimeout(3000);
// 预热：所有物体临时设为可见、不做视锥剔除，画一帧，让已有的几何体都上传到显卡，再恢复原状
await page.evaluate(() => {
  const saved = [];
  app.scene.traverse((o) => { saved.push([o, o.visible, o.frustumCulled]); o.visible = true; o.frustumCulled = false; });
  app.renderer.render(app.scene, app.camera);
  for (const [o, v, f] of saved) { o.visible = v; o.frustumCulled = f; }
});

// 状态快照：strict 部分复位后必须一致；resources 只比较是否增长；lights 受人体感应影响，只作记录
const snap = () => page.evaluate(() => {
  const app = window.app, r = app.devices.registry;
  const dev = {}, lights = {};
  for (const d of r.all()) {
    const s = {};
    const lift = r.getElevator(d.id);
    if (lift) s.elevator = [lift.getCarY(), lift.getDoorOpen(), lift.isMoving()];
    if (d.module?.info.controls) s.controls = d.module.info.controls.map(c => [c.type, c.label]);
    const isLight = !!r.getLighting(d.id);
    const p = r.getPower(d.id); if (p) s.on = p.isOn();
    const c = r.getCurtain(d.id); if (c) s.curtain = +c.getOpenRatio().toFixed(2);
    const cl = r.getClimate(d.id); if (cl) { s.acOn = cl.isOn(); s.setpoint = cl.getSetpoint(); }
    const ve = r.getVentilation(d.id); if (ve) { s.ventOn = ve.isOn(); s.level = ve.getLevel(); }
    const lk = r.getLock(d.id); if (lk) s.locked = lk.isLocked();
    const v = r.getValve(d.id); if (v) s.valveOpen = v.isOpen();
    const so = r.getSos(d.id); if (so) s.sos = so.isActive();
    const fa = r.getFireAlarm(d.id); if (fa) s.alarm = fa.isActive();
    const cam = r.getCamera(d.id); if (cam) s.armed = cam.isArmed();
    const st = r.getStatus(d.id); if (st) s.status = st;
    const wl = r.getWaterLeakSensor(d.id); if (wl) s.leak = wl.isLeaking();
    const gs = r.getGasSensor(d.id); if (gs) s.gas = +gs.getValue().toFixed(1);
    const sm = r.getSmokeSensor(d.id); if (sm) s.smoke = +sm.getValue().toFixed(1);
    const ir = r.getIrrigation(d.id); if (ir?.isRunning) s.irrigating = ir.isRunning();
    const fe = r.getFireExtinguisher(d.id); if (fe) s.discharging = fe.isDischarging();
    const fb = r.getFireBlanket(d.id); if (fb) s.blanket = fb.isDeployed();
    (isLight ? lights : dev)[d.id] = s;
  }
  const open = {};
  for (const o of app.openings.list()) open[o.id] = o.isOpen();
  let objects = 0;
  const sceneGeometries = new Set();
  app.scene.traverse((o) => { objects++; if (o.geometry) sceneGeometries.add(o.geometry); });
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  return {
    strict: {
      dev, open,
      evacuation: [app.features.safety.evacDone, app.features.safety.evacTotal,
        app.features.safety.evacStart, app.features.safety.evacTime],
      storage: Math.round(app.features.green.state.soc),
      waterReused: +app.features.green.rain.reused.toFixed(2),
      people: app.people.all.map((p) => ({ name: p.name, visible: p.object.visible, mode: p.mode,
        fallPose: p.actions.fall?.isScheduled() && p.actions.fall.getEffectiveWeight() > 0,
      })),
      weather: app.clock.weather, playing: app.clock.playing, hour: +app.clock.hour.toFixed(1),
      home: { fire: app.home.fireActive, sos: app.home.sosActive, fall: app.home.fallActive },
      view: String(app.view), cut: app.manualCut, haze: app.envModel.haze,
      navDanger: sum(app.nav.grids[0].danger) + sum(app.nav.grids[1].danger),
      footprints: app.footprints.list().length, labels: app.labels.length,
    },
    resources: {
      objects, geometries: app.renderer.info.memory.geometries, textures: app.renderer.info.memory.textures,
      sceneGeometries: sceneGeometries.size, orphanGeometries: app.renderer.info.memory.geometries - sceneGeometries.size,
    },
    lights,
  };
});

function diff(a, b, prefix = '', list = []) {
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) {
    if (JSON.stringify(a) !== JSON.stringify(b)) list.push(`${prefix}: ${JSON.stringify(a)} → ${JSON.stringify(b)}`);
    return list;
  }
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) diff(a[k], b[k], prefix ? `${prefix}.${k}` : k, list);
  return list;
}

const tab = async (name, subtab) => {
  await page.locator('#tabs button', { hasText: name }).first().click();
  await page.waitForTimeout(400);
  if (subtab) {
    const sub = page.locator('#left > div:not([style*="none"]) .subtab', { hasText: subtab }).first();
    if (await sub.count()) { await sub.click(); await page.waitForTimeout(250); }
  }
};
const click = async (text, scope = '#left button:visible') => {
  const b = page.locator(scope, { hasText: text }).first();
  if (!(await b.count())) throw new Error('找不到按钮：' + text);
  await b.click();
};

const SCENARIOS = [
  { tab: '安全耐久', subtab: '火灾疏散', name: '厨房火灾', trigger: '模拟厨房起火', wait: 12000, reset: '扑灭 / 复位' },
  { tab: '安全耐久', subtab: '适老安全', name: '一键呼叫', trigger: '老人房床头呼叫', wait: 8000, reset: '取消呼叫' },
  { tab: '安全耐久', subtab: '适老安全', name: '跌倒检测', trigger: '模拟老人跌倒', wait: 10000, reset: '扶起 / 解除' },
  { tab: '安全耐久', subtab: '入侵布防', name: '夜间入侵', trigger: '模拟夜间入侵', wait: 20000, reset: '结束演示' },
  { tab: '健康舒适', subtab: '通风新风', name: '通风方案', trigger: '方案B：开窗通风', wait: 4000, reset: '方案A：关窗、无新风' },
  { tab: '健康舒适', subtab: '无障碍', name: '无障碍检查', trigger: '开始无障碍检查', wait: 10000, reset: '清除' },
  { tab: '绿色低碳', subtab: '雨水回用', name: '下雨集水', trigger: '下雨集水演示', wait: 8000, reset: '雨停' },
  { tab: '智慧便捷', subtab: '场景模式', name: '观影模式', trigger: '观影', wait: 4000, reset: '自动感应' },
  { tab: '智慧便捷', subtab: '联动演示', name: '燃气泄漏', trigger: '模拟燃气泄漏', wait: 12000, reset: '复位燃气' },
  { tab: '智慧便捷', subtab: '联动演示', name: '室外雾霾', trigger: '模拟室外雾霾', wait: 5000, reset: '雾霾消散' },
  { tab: '智慧便捷', subtab: '联动演示', name: '卫生间漏水', trigger: '模拟卫生间漏水', wait: 8000, reset: '修复漏水' },
  { tab: '智慧便捷', subtab: '数字孪生', name: '设备故障', trigger: '模拟设备故障', wait: 5000, reset: '派单维修' },
];

const base = await snap();
const result = { url, rounds: [], failures: [], errors };
for (let round = 1; round <= rounds; round++) {
  const demos = [];
  for (const s of SCENARIOS) {
    const before = errors.length;
    let note = '';
    try {
      await tab(s.tab, s.subtab);
      await click(s.trigger);
      await page.waitForTimeout(s.wait);
      await click(s.reset);
      await page.waitForTimeout(3000);
    } catch (e) {
      note = String(e.message ?? e);
      result.failures.push(`第 ${round} 轮 ${s.name}：${note}`);
    }
    let now = base;
    try {
      await page.waitForFunction(() => window.app?.devices?.registry && !document.getElementById('loading'), null, { timeout: 30000 });
      now = await snap();
    } catch (e) {
      const snapErr = '快照读取异常：' + String(e.message ?? e);
      note = note ? `${note}；${snapErr}` : snapErr;
      result.failures.push(`第 ${round} 轮 ${s.name}：${snapErr}`);
    }
    const residue = diff(base.strict, now.strict);
    demos.push({ name: s.name, note, residueAfterOwnReset: residue, newErrors: errors.slice(before) });
    console.log(`第 ${round} 轮 ${s.name}：本页复位后与初始不同 ${residue.length} 项${note ? '，' + note : ''}`);
  }
  if (process.env.LEAK_PROBE === '1') await page.evaluate(() => {
    const proto = app.scene.children.find((o) => o.isMesh);
    for (let i = 0; i < 10; i++) {
      const m = proto.clone(); m.geometry = proto.geometry.clone();
      app.scene.add(m); app.renderer.render(app.scene, app.camera); app.scene.remove(m); // 移出场景但不释放
    }
  });
  await click('恢复初始状态', '#topbar button');
  await page.waitForTimeout(3500);
  const after = await snap();
  const strictDiff = diff(base.strict, after.strict);
  const lightDiff = diff(base.lights, after.lights);
  result.rounds.push({ demos, afterReset: { strictDiff, lightDiff, resources: after.resources } });
  console.log(`第 ${round} 轮结束「恢复初始状态」后：严格项差异 ${strictDiff.length} 项，灯光差异 ${lightDiff.length} 项，资源 ${JSON.stringify(after.resources)}`);
  for (const d of strictDiff) console.log('   ' + d);
  if (strictDiff.length) result.failures.push(`第 ${round} 轮恢复初始状态后仍有 ${strictDiff.length} 项不同`);
}
const series = (k) => result.rounds.map((r) => r.afterReset.resources[k]);
if (new Set(series('objects')).size > 1) result.failures.push(`场景物体数各轮不同：${series('objects').join(' → ')}（有物体没从场景里移除）`);
const orphans = series('orphanGeometries'), textures = series('textures');
if (orphans[orphans.length - 1] - orphans[0] > 5) result.failures.push(`游离几何体增长：${orphans.join(' → ')}（有几何体移出场景后没有释放）`);
if (textures[textures.length - 1] - textures[0] > 2) result.failures.push(`纹理增长：${textures.join(' → ')}（可能有贴图没有释放）`);
console.log(`各轮资源：游离几何体 ${orphans.join(' → ')}，显卡几何体 ${series('geometries').join(' → ')}，场景几何体 ${series('sceneGeometries').join(' → ')}，纹理 ${series('textures').join(' → ')}，场景物体 ${series('objects').join(' → ')}`);
if (errors.length) result.failures.push(`页面报错 ${errors.length} 个`);
fs.writeFileSync(out, JSON.stringify(result, null, 1));
console.log(result.failures.length ? '未通过：\n  ' + result.failures.join('\n  ') : `通过：${rounds} 轮演示后都能恢复到初始状态，资源没有持续增长，无报错`);
await browser.close();
if (result.failures.length) process.exitCode = 1;
