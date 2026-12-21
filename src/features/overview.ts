// 总览：住宅概况、四大特征入口、基础操作说明、全局开关。
import { INDOOR_ROOMS, roomCenter } from '../scene/layout.js';
import { section, subTabs, stats, toggle, button, hint, el, type Refreshable } from '../ui/ui.js';
import type { OverviewServices } from './services.js';

export class OverviewFeature {
  app: OverviewServices;
  labelToggle?: Refreshable<HTMLDivElement>;
  roomLabels: ReturnType<OverviewServices['makeLabel']>[];
  showLabels: boolean;
  declare stats: Refreshable<HTMLDivElement>;
  walkToggle?: Refreshable<HTMLDivElement>;

  constructor(app: OverviewServices) {
    this.app = app;
    this.roomLabels = INDOOR_ROOMS.map((r) => {
      const c = roomCenter(r);
      const l = app.makeLabel(`<b>${r.name}</b> <span class="lbl-sub">${((r.x1 - r.x0) * (r.z1 - r.z0)).toFixed(1)}㎡</span>`, 'room', c.x, c.y + 0.3, c.z);
      l.visible = false;
      return l;
    });
    this.showLabels = false;
  }

  setLabels(v: boolean) {
    this.showLabels = v;
    for (const l of this.roomLabels) l.visible = v;
    this.labelToggle?.refresh();
  }

  buildPanel(root: HTMLElement) {
    const app = this.app;
    const area = INDOOR_ROOMS.reduce((s, r) => s + (r.x1 - r.x0) * (r.z1 - r.z0), 0);

    // 1. 概览子页签：核心指标 + 四大特征直达卡 + 数据大屏
    const s1 = section(
      '全屋实时概览',
      `两层独立住宅，建筑面积约 ${area.toFixed(0)}㎡，住着“三口之家 + 一位老人”。一层：客厅、餐厅、厨房、老人房、无障碍卫生间、设备间；二层：主卧、儿童房、书房、家庭起居室、客房、卫生间和南向阳台。U 形楼梯旁设家用电梯，南坡屋面铺设光伏，屋面雨水收集回用。`,
    );
    this.stats = stats([
      { k: '建筑面积', v: () => area.toFixed(0), unit: '㎡' },
      { k: '在线设备', v: () => app.devices.registry.all().filter((d) => d.module).length, unit: '台' },
      { k: '室外温度', v: () => app.envModel.outdoor.temp.toFixed(1), unit: '℃' },
      { k: '室内均温', v: () => (INDOOR_ROOMS.reduce((s, r) => s + app.envModel.rooms[r.id].temp, 0) / INDOOR_ROOMS.length).toFixed(1), unit: '℃' },
      { k: '光伏发电', v: () => app.home.energy.state.pv.toFixed(2), unit: 'kW' },
      { k: '储能电量', v: () => app.home.energy.state.soc.toFixed(0), unit: '%' },
    ], 3);
    s1.append(this.stats);

    const grid = el('div', { class: 'feature-grid' });
    const cards = [
      ['safety', '安全耐久', '火灾疏散 · 呼叫跌倒 · 入侵', '#dc2626'],
      ['comfort', '健康舒适', '日照遮阳 · 通风 · 无障碍', '#d97706'],
      ['green', '绿色低碳', '光伏储能 · 雨水 · 碳排对比', '#16a34a'],
      ['smart', '智慧便捷', '场景联动 · 运维 · 燃气水浸', '#7c3aed'],
    ];
    for (const [id, name, desc, color] of cards) {
      grid.append(el('button', {
        type: 'button',
        class: 'feature-card',
        style: `--fc:${color}`,
        onclick: () => app.activateTab(id),
      }, el('b', {}, name), el('span', {}, desc)));
    }
    s1.append(grid);
    s1.append(el('div', { class: 'btns', style: 'margin-top:8px' }, button('📊 打开数据大屏', () => app.toggleDashboard(), 'primary full')));

    // 2. 显示设置子页签
    const s3 = section('显示与画质');
    s3.append(el('div', { class: 'btns' },
      button('整栋', () => app.viewFloor('all')),
      button('只看一层', () => { app.viewFloor(0); app.flyTo([0, 24, 10], [0, 0, 0.5]); }),
      button('只看二层', () => { app.viewFloor(1); app.flyTo([0, 27, 10], [0, 3.2, 0.5]); }),
    ));
    this.labelToggle = toggle('显示房间名称', () => this.showLabels, (v) => this.setLabels(v));
    s3.append(this.labelToggle);
    this.walkToggle = toggle('人物走动', () => !app.people.paused, (v) => { app.people.paused = !v; });
    s3.append(this.walkToggle);
    s3.append(toggle('高画质（软阴影、高分辨率）', () => app.highQuality, (v) => app.setQuality(v)));

    // 3. 操作指南与素材致谢子页签
    const s4 = section('交互操作指南');
    s4.append(hint(
      '<b>视角操控</b>：左键拖动旋转 · 右键平移 · 滚轮缩放<br>' +
      '<b>设备交互</b>：单击查看并控制 · 双击聚焦对象<br>' +
      '<b>楼层与大屏</b>：顶栏右侧切换整栋 / 一层 / 二层与大屏<br>' +
      '<b>角色漫游</b>　WASD 移动，Shift 奔跑，V 切换视角。靠近座椅按 F 坐下，按 R 控制电视，按 C 开合窗帘。',
    ));

    const sCredits = section(
      '素材来源与许可致谢',
      '本系统四位人物的写实角色模型（妈妈、女儿、奶奶、陌生人）与站立 / 行走 / 跑步 / 坐下 / 跌倒 / 起身六段动作均来自 <a href="https://www.mixamo.com/" target="_blank" rel="noopener noreferrer">Mixamo</a>（Adobe 免费动作库，Mixamo 使用条款），经 Blender 统一骨骼名、转 GLB 并做 meshopt 压缩；程序化建筑构件、OBJ 坐便器（toilet.obj）、全屋分房壁纸纹理以及厨房双开门冰箱、一二层悬空适老洗手台、防滑浴缸、滚筒洗烘机为 Blender 自建。以下外部三维资产均按 CC-BY-4.0 / CC0 许可接入并经 Blender 规范化与 WebP 压缩处理：<br>' +
      '<b>CC-BY-4.0 署名（Sketchfab）</b>：Modern Sofa（3dimentionalben）、Ikea idanas single bed（ditovirnantio）、Modern double bed（Jack John）、Chelsea bed with storage（BertO）、Single Bed（demagdev）、TV Stand（Blaž Mraz）。<br>' +
      '<b>CC0 公共领域（Poly Haven）</b>：室内模型 Coffee Table Round 01（Ulan Cabanilla）、Modern Arm Chair 01（Vibrant Nordic）、Dining Table（Aron Łyczek）、Wooden Table 02（Serhii Khromov）、Wooden Display Shelves 01 & Hanging Picture Frame 02 & Dining Chair 02（James Ray Cock）、Book Encyclopedia Set 01（John Malcolm）、Potted Plant 01 & 02（Rico Cilliers）、Fancy Picture Frame 01 & 02（Rob Tuytel & Rico Cilliers）、Modern Wooden Cabinet（Patrik Pangerl）、Pot Enamel 01（Kuutti Siitonen）、Tea Set 01（James Ray Cock, Rico Cilliers & Jurita Burger）；HDRI 环境光 Kloofendal 48d Partly Cloudy（Greg Zaal）；建筑 PBR+ORM 贴图 Stone Tile Wall / Granite Tile / Herringbone Concrete Tile（Charlotte Baglioni）、White Stucco（Amal Kumar）、Grey Roof 01 / Marble 01 / Floor Tiles 08（Rob Tuytel）、Wooden Planks / Laminate Floor 02（Dario Barresi & Charlotte Baglioni）。',
    );
    sCredits.querySelector('.desc')!.innerHTML = sCredits.querySelector('.desc')!.textContent!;
    sCredits.style.marginTop = '10px';

    root.append(subTabs([
      { id: 'summary', label: '概览', content: s1 },
      { id: 'display', label: '显示设置', content: s3 },
      { id: 'guide', label: '操作指南', content: [s4, sCredits] },
    ], 'summary'));
  }

  enter() {
    this.labelToggle?.refresh();
    this.walkToggle?.refresh();
  }

  /** 一键复位：关闭房间名称标注、恢复人物走动并同步开关显示 */
  reset() {
    if (this.showLabels) this.setLabels(false);
    this.app.people.paused = false;
    this.labelToggle?.refresh();
    this.walkToggle?.refresh();
  }

  slowUpdate(_dt: number, active: boolean) { if (active) this.stats.refresh(); }
}
