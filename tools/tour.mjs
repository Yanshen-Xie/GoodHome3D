// 自动演示并截图：依次执行各功能，检查画面与报错，并记录帧率。
// 用法: node tools/tour.mjs <url> <输出目录> [步骤名过滤]
// 现场性能复测可设 TOUR_SCREENSHOTS=0，排除截图编码耗时，保留同样的验收门槛。
import { launchBrowser } from './browser.mjs';
import fs from 'node:fs';

const [url = 'http://127.0.0.1:5188/', out = 'dev/tour', only = ''] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });

const fly = (p, t, v) => `app.viewFloor(${JSON.stringify(v)}); app.rig.flyTo(${JSON.stringify(p)}, ${JSON.stringify(t)}, 0.1)`;
const steps = [
  ['01_overview', `app.activateTab('overview')`, 1500],
  ['02_f1_labels', `app.features.overview.setLabels(true); ${fly([0, 24, 10], [0, 0, 0.5], 0)}`, 2500],
  ['03_f2_labels', `${fly([0, 27, 10], [0, 3.2, 0.5], 1)}`, 2500],
  ['04_living', `app.features.overview.setLabels(false); ${fly([-3.8, 2.3, 5.1], [-6.6, 0.8, 2.6], 'all')}`, 2500],
  ['05_kitchen', `${fly([4.55, 5.4, -0.7], [6.2, 1.0, -3.5], 0)}`, 2500],
  ['06_stair', `${fly([-0.2, 2.0, 1.5], [-0.8, 1.8, -3.8], 'all')}`, 2500],
  ['07_family', `${fly([2.2, 5.0, 4.8], [-2.0, 3.9, 2.8], 'all')}`, 2500],
  ['08_master', `${fly([-3.1, 7.6, -1.2], [-5.6, 3.8, -3.7], 1)}`, 2500],
  ['09_fire', `app.activateTab('safety'); app.features.safety.startFire()`, 2600],
  ['10_evac', `app.viewFloor(0); app.rig.flyTo([3.5, 13.5, 13.5], [0.8, 0.6, -0.4], 0.1)`, 7000],
  ['11_sos', `app.features.safety.resetFire(); app.features.safety.triggerSOS('sos-elder')`, 6000],
  ['12_fall', `app.features.safety.cancelSOS(); app.features.safety.triggerFall()`, 6000],
  ['13_intrusion', `app.features.safety.resolveFall(); app.setTime(22); app.features.safety.triggerIntrusion()`, 9000],
  ['14_comfort_sun', `app.features.safety.resetIntrusion(); app.activateTab('comfort'); app.setTime(15.5); ${fly([-3.8, 2.3, 5.1], [-6.6, 0.8, 2.6], 'all')}`, 2500],
  ['15_air', `app.features.comfort.scheme('B'); ${fly([0, 22, 13], [0, 0, 0], 0)}`, 3500],
  ['16_temp2', `const ac = app.devices.registry.getClimate('ac-master'); ac.setSetpoint(24); ac.setOn(true); app.features.layers.setHeatmap('temp', 1)`, 3500],
  ['17_sunchart', `app.features.layers.setHeatmap('none'); app.features.comfort.scheme('A'); document.querySelector('.panel-comfort .subtab[data-subtab="sun"]')?.click(); app.features.comfort.runSunAnalysis()`, 6000],
  ['18_access', `document.querySelector('.panel-comfort .subtab[data-subtab="access"]')?.click(); app.features.comfort.runAccessibility()`, 5000],
  ['19_green', `app.features.comfort.clearAccess(); app.activateTab('green'); app.setTime(12)`, 3500],
  ['20_rain', `app.features.green.setIrrigation(false); document.querySelector('.panel-green .subtab[data-subtab="rain"]')?.click(); document.querySelectorAll('button').forEach(b => { if (b.textContent.includes('下雨集水演示')) b.click(); })`, 5000],
  ['21_irrigate', `app.setPlaying(false); app.setWeather('sunny'); app.setTime(16); app.features.green.setIrrigation(true); app.rig.flyTo([14, 6, 16], [6, 0, 6], 0.1)`, 3500],
  ['22_movie', `app.features.green.setIrrigation(false); app.outdoor.showTankSection(false); app.setTime(20); app.activateTab('smart'); app.features.smart.setMode('movie')`, 3500],
  ['23_sleep', `app.features.smart.setMode('sleep'); ${fly([0, 27, 10], [0, 3.2, 0.5], 1)}`, 3500],
  ['24_gas', `app.features.smart.setMode('auto'); app.setTime(10); app.features.smart.startGasLeak()`, 9000],
  ['25_leak', `app.features.smart.stopGasLeak(); app.features.smart.startLeak()`, 5000],
  ['26_twin', `app.features.smart.stopLeak(); app.features.smart.simulateFault()`, 3500],
  ['27_cut', `app.features.smart.repair(); app.features.smart.setTwin(false); app.activateTab('layers'); app.setCut(4.6); app.rig.flyTo([16, 14, 16], [0, 2, 0], 0.1)`, 2500],
  ['28_activity', `app.setCut(null); app.features.layers.setHeatmap('activity', 0)`, 3000],
  ['29_dashboard', `app.features.layers.setHeatmap('none'); app.activateTab('overview'); app.dashboard.toggle()`, 3500],
  ['30_walk_stairs', `app.dashboard.toggle(); app.rig.setMode('walk'); app.rig.walk.place(-2.3, -1.5, 0, 0); app.rig.walk.keys.add('KeyW')`, 3000],
  ['31_walk_up2', `app.rig.walk.keys.delete('KeyW'); app.rig.walk.yaw = -Math.PI/2; app.rig.walk.keys.add('KeyW')`, 1000],
  ['32_walk_up3', `app.rig.walk.keys.delete('KeyW'); app.rig.walk.yaw = Math.PI; app.rig.walk.keys.add('KeyW')`, 3500],
  ['33_night', `app.rig.walk.keys.delete('KeyW'); app.rig.setMode('orbit'); app.setTime(19.6); app.features.smart.setMode('home'); ${fly([22, 8, 24], [0, 3, 0], 'all')}`, 4000],
  ['34_rainday', `app.setWeather('rainy'); app.setTime(14); ${fly([-18, 4, 16], [-4, 3, 0], 'all')}`, 3000],
];

const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = [];
const capture = process.env.TOUR_SCREENSHOTS !== '0';
console.log('逐步截图', capture ? '开启' : '关闭');
page.on('pageerror', (e) => { errors.push(e.message); console.log('[pageerror]', e.message); });
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
  if ((m.type() === 'error' || m.type() === 'warning') && !m.text().includes('willReadFrequently')) {
    console.log('[console]', m.type(), m.text().slice(0, 200));
  }
});
await page.goto(url);
await page.waitForFunction(() => window.app && !document.getElementById('loading'), null, { timeout: 90000 });
await page.waitForTimeout(2000);
await page.evaluate(() => app.resetPerf()); // 从第一步开始统计整段演示的帧率
for (const [name, code, wait] of steps) {
  if (only && !new RegExp(only).test(name)) continue; // 过滤条件是正则表达式，如 "night|twin"
  try { await page.evaluate(code); } catch (e) { console.log('[step error]', name, e.message); errors.push(name + ': ' + e.message); }
  await page.waitForTimeout(wait);
  const info = await page.evaluate(() => `fps ${app.fps.toFixed(0)} 卡顿帧累计 ${app.perf.longFrames}（最慢 ${app.perf.worstMs.toFixed(0)} ms） cam ${app.camera.position.toArray().map((v) => v.toFixed(1)).join(',')}`);
  if (capture) await page.screenshot({ path: `${out}/${name}.png` });
  console.log(name, info);
}
const perf = await page.evaluate(() => app.perf);
const avg = perf.frames / perf.seconds;
console.log(`整段演示：${perf.frames} 帧 / ${perf.seconds.toFixed(1)} 秒，平均 ${avg.toFixed(1)} FPS，卡顿帧（>100ms）${perf.longFrames} 个，最慢一帧 ${perf.worstMs.toFixed(0)} ms`);
console.log('errors:', errors.length);
await browser.close();
if (perf.longFrames > 9) console.error('卡顿帧超标，允许 0 至 9 帧');
if (errors.length || !Number.isFinite(avg) || avg < 25 || perf.longFrames > 9) process.exitCode = 1;
