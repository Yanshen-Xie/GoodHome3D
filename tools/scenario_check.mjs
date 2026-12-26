// 跨模块回归。由 interact.mjs 在常规交互之后运行，每项从复位后的整屋开始。
// 同一轮内同步推进模拟，避免帧率、随机设备或真实等待时间改变事件顺序。
export function checkScenarios(app = window.app) {
  const { safety, smart, green, comfort } = app.features;
  const registry = app.devices.registry;
  const lift = registry.getElevator('elevator');
  const car = registry.getModule('elevator');
  const gas = registry.getValve('gas-valve');
  const alarm = id => registry.getFireAlarm('strobe-' + id).isActive();
  const walk = app.rig.walk;
  const results = [];
  function check(name, condition) {
    if (!condition) throw new Error(name);
  }
  function run(name, test) {
    try {
      app.resetDemo();
      test();
      results.push({ name, pass: true });
    } catch (error) {
      results.push({ name, pass: false, error: error.message });
    }
  }
  function advance(seconds, residents = false) {
    for (let step = 0; step < Math.round(seconds * 20); step++) {
      car.update(0.05);
      if (residents) for (const person of app.people.list) person.update(0.05);
      safety.update(0.05);
    }
  }
  function choose(value, fn) {
    const previous = Math.random;
    try { Math.random = () => value; fn(); } finally { Math.random = previous; }
  }

  run('01 消防迫降期间禁止呼梯、乘梯，解除后恢复', () => {
    lift.call(1);
    advance(7);
    check('二层起点', lift.getCurrentFloor() === 1);
    safety.startFire();
    advance(8);
    app.rig.setMode('walk');
    walk.place(0.35, -3.25, 0, 0);
    walk.action('KeyT');
    car.info.controls[1].onClick();
    check('火灾期间电梯仍可用', !walk.ridingElevator && walk.elevatorDisabled &&
      !lift.isMoving() && lift.getCarY() === 0 && !lift.call(1));
    safety.resetFire();
    check('复位后不能正常呼梯', lift.call(1));
  });

  run('02 火灾与泄漏分别解除，普通开关不能绕过关阀', () => {
    safety.startFire();
    advance(3);
    smart.stopGasLeak();
    smart.setMode('home');
    registry.setPower('gas-valve', true);
    gas.setOpen(true);
    check('火灾关阀或厨房报警丢失', !gas.isOpen() && alarm('kitchen'));
    gas.setInterlock('leak', true);
    registry.getFireAlarm('strobe-kitchen').activate('gas');
    safety.resetFire();
    check('灭火影响独立泄漏', !gas.isOpen() && alarm('kitchen'));
    smart.stopGasLeak();
    check('解除后未恢复', gas.isOpen() && !alarm('kitchen'));
  });

  run('03 疏散中求助、取消及切换模式不劫持路径与计时', () => {
    safety.startFire();
    advance(4, true);
    safety.triggerSOS();
    advance(0.25, true);
    check('求助覆盖了消防时钟', !!safety.sos && safety.t > 4 && safety.evacStart > 0);
    safety.cancelSOS();
    smart.setMode('away');
    advance(45, true);
    check('疏散未完成', safety.evacTotal === 3 && safety.evacDone === 3 && safety.evacTime > 0);
    app.resetDemo();
    safety.triggerSOS();
    advance(7);
    safety.startFire();
    advance(0.1);
    check('先求助后火灾导致跳步', safety.steps.size === 0 && safety.t < 0.2);
  });

  run('04 连续故障、维修与全局复位保持设备控件对应', () => {
    const ac = registry.getModule('ac-master');
    const elevatorControls = car.info.controls;
    const acControls = ac.info.controls;
    choose(0.97, () => smart.simulateFault());
    choose(0.75, () => smart.simulateFault());
    check('未拦截第二个故障', smart.faultId === 'elevator' && ac.info.controls === acControls);
    smart.repair();
    choose(0.75, () => smart.simulateFault());
    check('维修后不能创建新工单', smart.faultId === 'ac-master');
    app.resetDemo();
    check('原始控件未恢复', car.info.controls === elevatorControls && ac.info.controls === acControls);
    ac.info.controls[1].set(25);
    check('空调温度按钮串控', registry.getClimate('ac-master').getSetpoint() === 25 && !lift.isMoving());
  });

  run('05 室外贴墙按 H 无效，室内仍可呼叫和取消', () => {
    app.rig.setMode('walk');
    walk.place(8.2, 2.05, 0, 0);
    walk.action('KeyH');
    check('隔墙求助', !walk.sosLabel && !safety.sos);
    walk.place(6.35, 2.55, 0, 0);
    walk.action('KeyH');
    check('房内无法求助', safety.sos?.id === 'sos-elder');
    walk.action('KeyH');
    check('房内无法取消', !safety.sos);
  });

  run('06 运行中故障就近平层，复位清空原行程', () => {
    lift.call(1);
    advance(1.5);
    check('未开始运动', lift.getCarY() > 0 && lift.isMoving());
    choose(0.97, () => smart.simulateFault());
    safety.resetFire();
    advance(7);
    check('故障状态仍在运行', !lift.isMoving() && lift.getCarY() === 0 && !lift.call(1));
    smart.repair();
    lift.call(1);
    advance(3);
    app.resetDemo();
    advance(7);
    check('残留行程', !lift.isMoving() && lift.getCarY() === 0 && lift.getDoorOpen() === 0);
  });

  run('07 解除跌倒或无火情复位保留独立求助', () => {
    safety.triggerSOS();
    safety.resetFire();
    check('无火情复位影响求助', alarm('elder'));
    safety.triggerFall();
    advance(3.25);
    check('未触发跌倒检测', safety.fall?.detected);
    safety.resolveFall();
    check('扶起后求助报警丢失', safety.sos && alarm('elder') && safety.roomGlow.visible);
    safety.cancelSOS();
    check('最后一项解除后仍有报警', !alarm('elder') && !safety.roomGlow.visible);
  });

  run('08 上一轮扶起回调不能解除新一轮跌倒', () => {
    const later = app.later;
    let queued;
    try {
      app.later = (fn, ms) => { if (ms === 2500) queued = fn; };
      safety.triggerFall();
      advance(3.25);
      const responder = app.people.list.find(p => p.mode === 'stop' && p.onArrive);
      check('家属未响应', !!responder);
      responder.onArrive();
      check('未安排延时扶起', !!queued);
      safety.resolveFall();
      safety.triggerFall();
      advance(1);
      queued();
      check('旧回调干扰新事件', safety.fallActive && !safety.fall.detected);
    } finally { app.later = later; }
  });

  run('09 离家途中取消求助，三人仍能离家', () => {
    smart.setMode('away');
    advance(0.25, true);
    safety.triggerSOS();
    advance(0.25, true);
    safety.cancelSOS();
    advance(45, true);
    check('离家路线被取消', app.people.list.every(p => !p.object.visible));
  });

  run('10 全局复位清理疏散统计与空气曲线', () => {
    safety.startFire();
    advance(4);
    comfort.slowUpdate(0.5, false);
    check('没有待清理样本', safety.evacTotal === 3 && comfort.history.t.length > 0);
    app.resetDemo();
    check('统计残留', safety.evacDone === 0 && safety.evacTotal == null && safety.evacStart == null &&
      safety.evacTime == null && Object.values(comfort.history).every(values => !values.length));
  });

  run('11 调时和复位不虚增电量，跨日播放正常累计', () => {
    for (const hour of [8, 9, 10]) {
      app.clock.setTime(hour);
      app.resetDemo();
      green.slowUpdate(0.5, false);
      check('复位累计异常 ' + hour, Math.abs(green.state.soc - 55) < 0.02 && green.rain.reused < 0.001);
    }
    app.clock.setTime(23.95);
    app.clock.setPlaying(true, 360);
    app.clock.advance(1);
    green.slowUpdate(1, false);
    check('跨日累计异常', app.clock.hour < 0.1 && Math.abs(green.rain.reused - 0.003) < 0.0001);
  });

  run('12 通风 A、C 关闭客厅推拉门，B 保留自然通风', () => {
    const slide = app.openings.require('door-living');
    for (const mode of ['A', 'C']) {
      slide.setOpen(true);
      comfort.scheme(mode);
      check('仍在自然通风 ' + mode, !slide.isOpen() && !comfort.airSummary.inlets && !comfort.airSummary.outlets);
    }
    comfort.scheme('B');
    check('没有自然通风开口', comfort.airSummary.inlets > 0);
  });

  run('13 作息到达厨房后才计入功耗，离开后清除', () => {
    const mom = app.people.mom;
    const jobs = mom.schedule.filter(a => a.mealPrep);
    check('未登记两项备餐活动', jobs.length === 2);
    for (const job of jobs) {
      app.resetDemo();
      const index = mom.schedule.indexOf(job);
      mom.lastIndex = -1;
      choose((index + 0.5) / mom.schedule.length, () => mom.nextActivity());
      check('路上提前计入备餐', green.loadBreakdown().厨房 === 0);
      for (let i = 0; i < 600 && mom.path.length; i++) mom.update(0.05);
      check('备餐未计入功耗 ' + job.act, mom.activity === job.act && green.loadBreakdown().厨房 === 0.6);
      const next = mom.schedule.findIndex(a => !a.mealPrep);
      choose((next + 0.5) / mom.schedule.length, () => mom.nextActivity());
      check('离开后仍计入备餐', green.loadBreakdown().厨房 === 0);
    }
  });
  run('14 候梯、上行及下行时起火，人物退出，轿厢回一层', () => {
    for (const phase of ['候梯', '上行', '下行']) {
      app.resetDemo();
      app.rig.setMode('walk');
      const fromUpstairs = phase !== '上行';
      walk.place(0.35, -3.25, fromUpstairs ? 3.2 : 0, 0);
      walk.action('KeyT');
      check(phase + '未触发乘梯', walk.ridingElevator);
      for (let i = 0; i < 300; i++) {
        car.update(0.05);
        walk.update(0.05);
        if (walk.player.activity.includes(phase) && lift.getCarY() > 0.4 && lift.getCarY() < 2.8) break;
      }
      check(phase + '未到测试位置', walk.player.activity.includes(phase) && lift.isMoving() &&
        lift.getCarY() > 0.4 && lift.getCarY() < 2.8);
      safety.startFire();
      if (walk.ridingElevator) walk.update(0.05);
      advance(8);
      check(phase + '中断后未回到厅口', !walk.ridingElevator && Math.abs(walk.player.z + 3.25) < 0.01 &&
        Math.abs(walk.player.object.position.y - walk.player.floor * 3.2) < 0.1);
      check(phase + '中断后未完成迫降', lift.getCarY() === 0 && !lift.isMoving() && !lift.call(1));
    }
  });

  run('15 疏散期间无法关闭出口或上锁，灭火后恢复原状', () => {
    const doors = ['door-entry', 'door-back', 'door-living'].map(id => app.openings.require(id));
    const kitchen = app.openings.require('door-kitchen');
    const lock = registry.getLock('smart-lock');
    doors[1].setOpen(true);
    const before = doors.map(door => door.isOpen());
    const locked = lock.isLocked();
    safety.startFire();
    advance(4, true);
    comfort.scheme('A');
    comfort.scheme('C');
    for (const door of doors) door.setOpen(false);
    registry.setPower('smart-lock', true);
    check('疏散出口被关闭或上锁', doors.every(door => door.isOpen()) && !lock.isLocked());
    advance(35, true);
    kitchen.setOpen(true);
    check('防火门被重新打开', !kitchen.isOpen());
    safety.resetFire();
    check('灭火后出口或门锁未还原', doors.every((door, i) => door.isOpen() === before[i]) &&
      lock.isLocked() === locked && kitchen.isOpen());
    doors[1].setOpen(false);
    check('灭火后无法手动关门', !doors[1].isOpen());
  });
  run('16 离家途中发生火灾，灭火后恢复离家，空屋不再累计疏散用时', () => {
    for (const seconds of [0.5, 45]) {
      app.resetDemo();
      smart.setMode('away');
      advance(0.25, true);
      safety.startFire();
      advance(seconds, true);
      safety.resetFire();
      advance(45, true);
      check('灭火后离家人员返回室内', smart.mode === 'away' && app.people.list.every(p => !p.object.visible));
      safety.startFire();
      advance(5, true);
      check('空屋仍在计时', safety.evacTotal === 0 && safety.evacStart == null && safety.evacTime == null);
      safety.resetFire();
      smart.setMode('home');
      advance(30, true);
      check('回家后未恢复', app.people.list.every(p => p.object.visible && p.mode === 'routine'));
    }
  });
  run('17 回家自动上锁遇火警时顺延，解除后执行，全局复位取消旧安排', () => {
    const lock = registry.getLock('smart-lock');
    const tick = seconds => {
      for (let i = 0; i < seconds * 20; i++) smart.update(0.05, false);
    };
    smart.setMode('home');
    tick(4);
    smart.setMode('home');
    tick(1.5);
    check('旧计时器提前上锁', !lock.isLocked());
    safety.startFire();
    advance(4, true);
    tick(4);
    check('疏散中被上锁', !lock.isLocked());
    safety.resetFire();
    tick(0.05);
    check('灭火后未补做上锁', lock.isLocked());
    smart.setMode('home');
    app.resetDemo();
    lock.setLocked(false);
    tick(6);
    check('全局复位未清除延迟上锁', !lock.isLocked());
  });
  app.resetDemo();
  return results;
}
