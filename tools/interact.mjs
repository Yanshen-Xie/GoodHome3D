// 交互测试：用真实的鼠标点击 / 键盘操作检查 选择物体、信息卡片、设备控制、楼层切换、漫游上楼、数据大屏。
import { launchBrowser } from './browser.mjs';
import { checkScenarios } from './scenario_check.mjs';

const url = process.argv[2] ?? 'http://127.0.0.1:5188/';
const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(url);
await page.waitForFunction(() => window.app && !document.getElementById('loading'), null, { timeout: 90000 });
await page.waitForTimeout(1500);
let pass = 0, fail = 0;
const ok = (name, cond) => { console.log(cond ? 'PASS' : 'FAIL', name); cond ? pass++ : fail++; };
const screenPos = (id) => page.evaluate((id) => {
  const o = app.devices.registry.getModule(id).root;
  const v = o.getWorldPosition(new app.camera.position.constructor()).add({ x: 0.1, y: 0.12, z: 0 }).project(app.camera);
  return { x: (v.x + 1) / 2 * innerWidth, y: (1 - v.y) / 2 * innerHeight };
}, id);

// 1. 点击场景中的客厅空调，弹出信息卡片并控制
await page.evaluate(() => { app.viewFloor('all'); app.rig.flyTo([-3.8, 2.3, 5.1], [-6.8, 1.6, 3.1], 0.05); });
await page.waitForTimeout(800);
let pos = await screenPos('ac-living');
await page.mouse.click(pos.x, pos.y);
await page.waitForTimeout(500);
let title = await page.textContent('#info h2').catch(() => null);
ok('点击空调弹出信息卡片（' + title + '）', title === '客厅空调');
await page.click('#info .switch span');
await page.waitForTimeout(300);
ok('信息卡片开关控制空调', await page.evaluate(() => app.devices.registry.getClimate('ac-living').isOn()));
// 2. 楼层切换按钮
await page.click('.floor-switch button:has-text("一层")');
await page.waitForTimeout(300);
ok('楼层切换：只看一层（剖切高度 ' + (await page.evaluate(() => app.CUT[app.view])) + '）', await page.evaluate(() => app.view === 0));
await page.click('.floor-switch button:has-text("二层")');
ok('楼层切换：二层', await page.evaluate(() => app.view === 1));
await page.click('.floor-switch button:has-text("整栋")');
// 3. 点击电梯并呼叫到 2 层
await page.evaluate(() => { app.rig.flyTo([1.2, 5.0, 0.4], [0.35, 1.2, -4.5], 0.05); });
await page.waitForTimeout(800);
await page.evaluate(() => app.selection.selectDevice('elevator', false));
await page.waitForTimeout(300);
await page.click('#info button:has-text("呼叫到二层")');
await page.waitForTimeout(9000);
ok('电梯呼叫到 2 层（当前楼层 ' + (await page.evaluate(() => app.devices.registry.getElevator('elevator').getCurrentFloor() + 1)) + '）', await page.evaluate(() => { const e = app.devices.registry.getElevator('elevator'); return e.getCurrentFloor() === 1 && !e.isMoving(); }));
// 4. 标签页 + 场景模式
await page.click('#tabs button:has-text("智慧便捷")');
await page.click('button:has-text("观影")');
await page.waitForTimeout(500);
ok('观影模式：电视开启、客厅灯调暗', await page.evaluate(() => app.home.tvOn && app.devices.registry.getLighting('light-living').getBrightness() < 0.3));
await page.click('.panel-smart .subtab:has-text("设备列表")');
await page.waitForTimeout(200);
await page.click('.dev-item[data-id="light-kid"]');
await page.waitForTimeout(400);
ok('设备列表点击选中儿童房灯', (await page.textContent('#info h2')) === '儿童房吸顶灯');
// 5. 数据大屏
await page.click('button:has-text("数据大屏")');
await page.waitForTimeout(1500);
ok('数据大屏打开并绘制图表', await page.evaluate(() => app.dashboard.visible && document.querySelectorAll('#dash canvas').length >= 6));
await page.click('.dash-btn');
// 6. 时间滑块
const slider = await page.$('#timebar input[type=range]');
const box = await slider.boundingBox();
await page.mouse.click(box.x + box.width * 0.9, box.y + box.height / 2);
ok('时间滑块改到晚上（' + (await page.evaluate(() => app.clock.hour.toFixed(1))) + ' 时）', await page.evaluate(() => app.clock.hour > 20));
// 7. 漫游：前进、碰撞、走楼梯上二楼
await page.click('#views button.walk');
await page.keyboard.press('KeyV');
await page.waitForTimeout(300);
const p0 = await page.evaluate(() => app.camera.position.z);
await page.keyboard.down('KeyW'); await page.waitForTimeout(1000); await page.keyboard.up('KeyW');
const p1 = await page.evaluate(() => app.camera.position.z);
ok(`漫游 W 前进（z: ${p0.toFixed(2)} → ${p1.toFixed(2)}）`, p0 - p1 > 1);
await page.evaluate(() => { app.rig.walk.place(1.4, 3.5, 0, -Math.PI / 2); });
await page.keyboard.down('KeyW'); await page.waitForTimeout(2500); await page.keyboard.up('KeyW');
const xWall = await page.evaluate(() => app.camera.position.x);
ok(`漫游碰撞：被东墙挡住（x = ${xWall.toFixed(2)}）`, xWall < 2.9);
await page.evaluate(() => { app.rig.walk.place(-2.3, -1.5, 0, 0); });
await page.keyboard.down('KeyW');
await page.waitForFunction(() => app.rig.walk.player.z <= -4.85 && app.rig.walk.ground >= 1.55, null, { timeout: 8000 }).catch(() => {});
await page.keyboard.up('KeyW');
await page.evaluate(() => { app.rig.walk.yaw = -Math.PI / 2; });
await page.keyboard.down('KeyW');
await page.waitForFunction(() => app.rig.walk.player.x >= -1.16, null, { timeout: 4000 }).catch(() => {});
await page.keyboard.up('KeyW');
await page.evaluate(() => { app.rig.walk.yaw = Math.PI; });
await page.keyboard.down('KeyW');
await page.waitForFunction(() => Math.abs(app.rig.walk.ground - 3.2) < 0.05 && app.rig.walk.player.z >= -1.9, null, { timeout: 8000 }).catch(() => {});
await page.keyboard.up('KeyW');
await page.waitForTimeout(250);
const y = await page.evaluate(() => app.rig.walk.ground);
ok(`漫游沿楼梯走上二楼（脚下高度 ${y.toFixed(2)} m）`, Math.abs(y - 3.2) < 0.01);
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
ok('Esc 退出漫游', await page.evaluate(() => app.rig.mode === 'orbit'));
// 8. 人物能上下楼：让妈妈走到二楼儿童房
const up = await page.evaluate(() => { const m = app.people.mom; m.mode = 'stop'; m.path = []; m.setPosition(-6.0, 3.1, 0); return m.goTo(5.8, -3.6, { floor: 1 }); });
// 路线约 30 m，正常步速约 25~30 秒走到；最多等 45 秒，到达即判定
await page.waitForFunction(() => app.people.mom.floor === 1 && app.people.mom.room === 'kid' && !app.people.mom.path.length, null, { timeout: 45000 }).catch(() => {});
ok('人物从一层客厅沿楼梯走到二楼儿童房（规划成功 ' + up + '，楼层 ' + (await page.evaluate(() => app.people.mom.floor)) + '，房间 ' + (await page.evaluate(() => app.people.mom.room)) + '）', up && await page.evaluate(() => app.people.mom.floor === 1 && app.people.mom.room === 'kid'));
// 9. 从门厅用真实按键进入餐厅，核对人物位移、动画和座位占用。
await page.evaluate(() => { app.resetDemo(); app.people.paused = true; });
await page.click('#views button.walk');
await page.keyboard.down('KeyW');
await page.waitForTimeout(450);
ok('第三人称跟随可见的行走角色', await page.evaluate(() => {
  const p = app.people.player;
  return p.object.visible && p.body.visible && p.current === p.actions.walk && p.z < 3.2 && app.camera.position.z > p.z;
}));
await page.keyboard.down('Shift');
await page.waitForFunction(() => app.people.player.z < -1.48, null, { timeout: 3500 }).catch(() => {});
ok('按住 Shift 跑入餐厅', await page.evaluate(() => {
  const p = app.people.player;
  return p.room === 'dining' && p.current === p.actions.run && p.z < -1.45;
}));
await page.keyboard.up('KeyW');
await page.keyboard.up('Shift');
await page.waitForTimeout(250);
const start = await page.evaluate(() => app.people.player.object.position.toArray());
await page.keyboard.press('KeyF');
await page.waitForTimeout(650);
ok('餐椅坐姿与实际座位对齐', await page.evaluate(() => {
  const p = app.people.player;
  return p.current === p.actions.sit && Math.abs(p.x - 2.35) < 0.01 && Math.abs(p.z + 2.34) < 0.01;
}));
await page.keyboard.press('KeyV');
await page.waitForTimeout(200);
ok('坐姿切到第一人称时保持位置，视线降低', await page.evaluate(() => {
  const p = app.people.player;
  return !p.body.visible && p.pose === 'sit' && p.x === app.camera.position.x && app.camera.position.y < 1.3;
}));
await page.keyboard.press('KeyF');
await page.waitForTimeout(600);
ok('起身回到原来的可通行位置', await page.evaluate(([x, y, z]) => {
  const p = app.people.player;
  return p.pose === 'idle' && Math.hypot(p.x - x, p.z - z, p.object.position.y - y) < 0.01;
}, start));

// 固定沙发旁的起点，验证访客与房间内真实设备的联动。
await page.evaluate(() => app.rig.walk.place(-6.05, 3.8, 0, Math.PI / 2));
await page.keyboard.press('KeyV');
await page.locator('#walkHelp button', { hasText: '三人布艺沙发' }).click({ timeout: 3000 });
await page.keyboard.press('KeyR');
await page.keyboard.press('KeyC');
await page.waitForFunction(() => {
  const p = app.people.player, registry = app.devices.registry;
  return p.body.visible && p.pose === 'sit' && registry.getPower('tv').isOn() &&
    registry.getCurtain('curtain-living').getOpenRatio() < 0.05;
}, null, { timeout: 5000 }).catch(() => {});
ok('沙发就座、播放客厅电视、合上窗帘', await page.evaluate(() => {
  const p = app.people.player, registry = app.devices.registry;
  return p.body.visible && p.pose === 'sit' && registry.getPower('tv').isOn() &&
    registry.getCurtain('curtain-living').getOpenRatio() < 0.05;
}));
await page.click('.reset-btn');
await page.waitForTimeout(1600);
ok('坐姿复位后释放座位、设备和输入', await page.evaluate(() =>
  app.rig.mode === 'orbit' && !app.people.player.object.visible && !app.rig.walk.keys.size &&
  app.people.list.every(p => !p.reservedSeat) && !app.devices.registry.getPower('tv').isOn() &&
  !document.querySelector('#walkHelp').classList.contains('show')
));

// 10. 漫游交互深化：靠近门随手开关（G）、当前房间灯光开关（L）、家用电梯一键上下楼（T）
await page.click('#views button.walk');
await page.waitForTimeout(300);
await page.evaluate(() => {
  app.openings.get('door-elder').setOpen(false);
  app.rig.walk.place(2.35, 2.15, 0, -Math.PI / 2);
});
await page.waitForTimeout(250);
await page.keyboard.press('KeyG');
await page.waitForFunction(() => app.openings.get('door-elder').getOpenRatio() > 0.85, null, { timeout: 4000 }).catch(() => {});
const doorOpened = await page.evaluate(() => app.openings.get('door-elder').getOpenRatio() > 0.85);
await page.keyboard.press('KeyG');
await page.waitForFunction(() => !app.openings.get('door-elder').isOpen() && app.openings.get('door-elder').getOpenRatio() < 0.15, null, { timeout: 4000 }).catch(() => {});
const doorClosed = await page.evaluate(() => !app.openings.get('door-elder').isOpen() && app.openings.get('door-elder').getOpenRatio() < 0.15);
ok('漫游靠近房门按 G 随手开关门', doorOpened && doorClosed);

const lightBefore = await page.evaluate(() => app.devices.registry.getLighting('light-hall1-e').isOn());
await page.keyboard.press('KeyL');
await page.waitForTimeout(200);
const lightAfter = await page.evaluate(() => app.devices.registry.getLighting('light-hall1-e').isOn());
await page.keyboard.press('KeyL');
await page.waitForTimeout(200);
const lightRestored = await page.evaluate(() => app.devices.registry.getLighting('light-hall1-e').isOn());
ok('漫游按 L 随手开关当前房间灯光', lightAfter === !lightBefore && lightRestored === lightBefore);

// 站在 1 层电梯厅口按 T 一键乘家用电梯上二层（自动呼梯、进轿厢、上行并走出到 2 层厅口）
await page.evaluate(() => app.rig.walk.place(0.35, -3.25, 0, 0));
await page.waitForTimeout(250);
await page.keyboard.press('KeyT');
await page.waitForFunction(
  () => !app.rig.walk.ridingElevator && app.rig.walk.player.floor === 1 && Math.abs(app.rig.walk.ground - 3.2) < 0.05,
  null,
  { timeout: 22000 },
).catch(() => {});
ok('漫游电梯口按 T 乘家用电梯上二层', await page.evaluate(() =>
  !app.rig.walk.ridingElevator && app.rig.walk.player.floor === 1 &&
  Math.abs(app.rig.walk.ground - 3.2) < 0.05 &&
  app.devices.registry.getElevator('elevator').getCurrentFloor() === 1
));

// 11. SOS 求助漫游回归测试：两个 SOS 按钮触发/取消不退出漫游，切换按钮正常，安全面板仍保留自动定位
await page.click('.reset-btn');
await page.waitForTimeout(500);
await page.click('#views button.walk');
await page.waitForTimeout(250);
// 11a. 老人房床头 SOS（键盘 H 触发与取消，第三人称保持漫游/位置/楼层/朝向）
await page.evaluate(() => app.rig.walk.place(6.35, 2.55, 0, -0.7));
await page.waitForTimeout(250);
const elderBefore = await page.evaluate(() => ({
  mode: app.rig.mode,
  third: app.rig.walk.thirdPerson,
  floor: app.rig.walk.player.floor,
  x: app.rig.walk.player.x,
  z: app.rig.walk.player.z,
  yaw: app.rig.walk.yaw,
  sosLabel: app.rig.walk.sosLabel,
}));
await page.keyboard.press('KeyH');
await page.waitForTimeout(300);
const elderActive = await page.evaluate(() => ({
  mode: app.rig.mode,
  third: app.rig.walk.thirdPerson,
  floor: app.rig.walk.player.floor,
  x: app.rig.walk.player.x,
  z: app.rig.walk.player.z,
  yaw: app.rig.walk.yaw,
  sosId: app.features.safety.sos?.id ?? null,
  btnActive: app.devices.registry.getSos('sos-elder').isActive(),
  alarmActive: app.devices.registry.getFireAlarm('strobe-elder').isActive(),
  sosLabel: app.rig.walk.sosLabel,
  hasLabel: !!app.features.safety.sosLabel?.parent,
}));
await page.keyboard.press('KeyH');
await page.waitForTimeout(300);
const elderCanceled = await page.evaluate(() => ({
  mode: app.rig.mode,
  third: app.rig.walk.thirdPerson,
  sosId: app.features.safety.sos?.id ?? null,
  btnActive: app.devices.registry.getSos('sos-elder').isActive(),
  alarmActive: app.devices.registry.getFireAlarm('strobe-elder').isActive(),
  status: app.devices.registry.getStatus('sos-elder'),
  sosLabel: app.rig.walk.sosLabel,
  hasLabel: !!app.features.safety.sosLabel?.parent,
}));
ok(
  '漫游老人房床头按 H 触发/取消 SOS 且保持漫游状态',
  elderBefore.sosLabel.includes('按下求助') &&
  elderActive.mode === 'walk' && elderActive.third === elderBefore.third &&
  elderActive.floor === elderBefore.floor && Math.hypot(elderActive.x - elderBefore.x, elderActive.z - elderBefore.z) < 0.02 &&
  Math.abs(elderActive.yaw - elderBefore.yaw) < 0.02 &&
  elderActive.sosId === 'sos-elder' && elderActive.btnActive && elderActive.alarmActive && elderActive.hasLabel &&
  elderActive.sosLabel.includes('取消求助') &&
  elderCanceled.mode === 'walk' && elderCanceled.third === elderBefore.third &&
  elderCanceled.sosId === null && !elderCanceled.btnActive && !elderCanceled.alarmActive &&
  elderCanceled.status === 'normal' && !elderCanceled.hasLabel && elderCanceled.sosLabel.includes('按下求助'),
);

// 11b. 卫生间 SOS（第一人称下用 #walkHelp 快捷按钮触发与取消，保持第一人称漫游）
await page.keyboard.press('KeyV');
await page.evaluate(() => app.rig.walk.place(6.2, 0.55, 0, Math.PI));
await page.waitForTimeout(250);
const bathBtn = page.locator('#walkHelp button', { hasText: '卫生间' });
await bathBtn.click({ timeout: 3000 });
await page.waitForTimeout(300);
const bathActive = await page.evaluate(() => ({
  mode: app.rig.mode,
  third: app.rig.walk.thirdPerson,
  sosId: app.features.safety.sos?.id ?? null,
  btnActive: app.devices.registry.getSos('sos-bath').isActive(),
  sosLabel: app.rig.walk.sosLabel,
}));
await bathBtn.click({ timeout: 3000 });
await page.waitForTimeout(300);
const bathCanceled = await page.evaluate(() => ({
  mode: app.rig.mode,
  third: app.rig.walk.thirdPerson,
  sosId: app.features.safety.sos?.id ?? null,
  btnActive: app.devices.registry.getSos('sos-bath').isActive(),
  status: app.devices.registry.getStatus('sos-bath'),
  sosLabel: app.rig.walk.sosLabel,
}));
ok(
  '第一人称卫生间快捷按钮触发/取消 SOS 且保持漫游视角',
  bathActive.mode === 'walk' && !bathActive.third && bathActive.sosId === 'sos-bath' && bathActive.btnActive &&
  bathActive.sosLabel.includes('取消求助') &&
  bathCanceled.mode === 'walk' && !bathCanceled.third && bathCanceled.sosId === null && !bathCanceled.btnActive &&
  bathCanceled.status === 'normal' && bathCanceled.sosLabel.includes('按下求助'),
);

// 11c. 触发老人房 SOS 后不取消、直接靠近卫生间按 H 切换求助按钮，再全局复位
await page.evaluate(() => app.rig.walk.place(6.35, 2.55, 0, -0.7));
await page.waitForTimeout(200);
await page.keyboard.press('KeyH');
await page.waitForTimeout(200);
await page.evaluate(() => app.rig.walk.place(6.2, 0.55, 0, Math.PI));
await page.waitForTimeout(200);
await page.keyboard.press('KeyH');
await page.waitForTimeout(250);
const switchedOk = await page.evaluate(() =>
  app.rig.mode === 'walk' &&
  app.features.safety.sos?.id === 'sos-bath' &&
  !app.devices.registry.getSos('sos-elder').isActive() &&
  app.devices.registry.getStatus('sos-elder') === 'normal' &&
  app.devices.registry.getSos('sos-bath').isActive()
);
await page.click('.reset-btn');
await page.waitForTimeout(400);
const resetAfterSos = await page.evaluate(() =>
  app.rig.mode === 'orbit' && !app.features.safety.sos &&
  !app.devices.registry.getSos('sos-elder').isActive() &&
  !app.devices.registry.getSos('sos-bath').isActive() &&
  !app.devices.registry.getFireAlarm('strobe-elder').isActive()
);
ok('漫游切换两个 SOS 按钮状态正确且全局复位彻底', switchedOk && resetAfterSos);

// 11d. 安全面板触发 SOS 保留原有自动切一层 + flyTo 视角定位功能
await page.click('#tabs button:has-text("安全耐久")');
await page.click('.panel-safety .subtab:has-text("适老安全")');
await page.evaluate(() => { app.viewFloor('all'); app.rig.flyTo([24, 16, 28], [0, 3, 0], 0.05); });
await page.waitForTimeout(200);
await page.click('.panel-safety button:has-text("老人房床头呼叫")');
await page.waitForTimeout(1000);
const panelSosOk = await page.evaluate(() =>
  app.view === 0 && app.features.safety.sos?.id === 'sos-elder' &&
  Math.hypot(app.camera.position.x - 1.65, app.camera.position.z - 8.25) < 2.0
);
await page.click('.panel-safety button:has-text("取消呼叫")');
await page.waitForTimeout(250);
ok('安全面板触发 SOS 保留自动视角定位且取消正常', panelSosOk && await page.evaluate(() => !app.features.safety.sos && !app.devices.registry.getSos('sos-elder').isActive()));

await page.click('.reset-btn');
await page.waitForTimeout(600);
// 真实键鼠操作结束后，用同一应用实例验证跨页面动作及复位前后的状态。
for (const test of await page.evaluate(checkScenarios)) {
  ok(test.name, test.pass);
  if (!test.pass) console.log('  ' + test.error);
}
ok('无页面错误', errors.length === 0);
if (errors.length) console.log(errors);
console.log(`结果：${pass} 项通过，${fail} 项失败`);
await browser.close();
if (fail) process.exitCode = 1;
