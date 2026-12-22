// 程序化纹理：用 Canvas 2D 画出木地板、瓷砖、草地、墙面等贴图，不依赖外部图片文件。
// 每张贴图都记录了它代表的真实尺寸（米），配合 uv.js 中的"按世界尺寸设置 UV"，
// 保证贴到不同大小的物体上时纹理比例一致、不会被拉伸。
import * as THREE from 'three';
import { getPbrSet } from './pbrTextures.js';

// 简单的可复现随机数（同一种纹理每次生成都一样）
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function canvas(size = 512): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return [c, c.getContext('2d', { willReadFrequently: true })!];
}

// 给整张图加细小的明暗噪点，让表面不那么"塑料"
function noise(ctx: CanvasRenderingContext2D, size: number, amount: number, seed: number) {
  const r = rng(seed);
  const img = ctx.getImageData(0, 0, size, size);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (r() - 0.5) * amount;
    img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
}

function toTexture(c: HTMLCanvasElement, worldSize: number, srgb = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.userData.worldSize = worldSize; // 这张图在真实世界中对应的边长（米）
  return t;
}

const painters: Record<string, () => THREE.CanvasTexture> = {
  // 木地板：长条木板错缝排列，每块颜色略有差异，带木纹
  woodFloor() {
    const S = 512, [c, g] = canvas(S), r = rng(7);
    const rows = 8, h = S / rows;
    for (let i = 0; i < rows; i++) {
      const offset = (i % 2) * S * 0.5 + r() * 60;
      for (let k = -1; k < 2; k++) {
        const x = offset + k * S;
        const tone = 150 + r() * 35;
        g.fillStyle = `rgb(${tone},${tone * 0.72},${tone * 0.48})`;
        g.fillRect(x, i * h, S, h);
        g.strokeStyle = 'rgba(70,40,20,0.18)';
        for (let l = 0; l < 6; l++) {
          g.beginPath();
          const y = i * h + r() * h;
          g.moveTo(x, y);
          g.bezierCurveTo(x + S * 0.3, y + (r() - 0.5) * 8, x + S * 0.6, y + (r() - 0.5) * 8, x + S, y);
          g.stroke();
        }
        g.fillStyle = 'rgba(40,20,10,0.55)';
        g.fillRect(x, i * h, 2, h);
      }
      g.fillStyle = 'rgba(40,20,10,0.5)';
      g.fillRect(0, i * h, S, 2);
    }
    noise(g, S, 14, 11);
    return toTexture(c, 3.2);
  },
  // 客厅、餐厅用的浅色大理石纹瓷砖（60cm × 60cm）
  tileFloor() {
    const S = 512, [c, g] = canvas(S), r = rng(3);
    const n = 4, w = S / n;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const t = 222 + r() * 14;
      g.fillStyle = `rgb(${t},${t - 3},${t - 8})`;
      g.fillRect(i * w, j * w, w, w);
      g.strokeStyle = 'rgba(150,140,130,0.25)';
      g.lineWidth = 1.5;
      for (let v = 0; v < 3; v++) {
        g.beginPath();
        g.moveTo(i * w + r() * w, j * w);
        g.quadraticCurveTo(i * w + r() * w, j * w + r() * w, i * w + r() * w, j * w + w);
        g.stroke();
      }
    }
    g.fillStyle = 'rgba(120,115,110,0.8)';
    for (let i = 0; i <= n; i++) { g.fillRect(i * w - 1, 0, 2, S); g.fillRect(0, i * w - 1, S, 2); }
    noise(g, S, 8, 5);
    return toTexture(c, 2.4);
  },
  // 卫生间、厨房的小方砖（防滑）
  bathTile() {
    const S = 512, [c, g] = canvas(S), r = rng(9);
    const n = 8, w = S / n;
    g.fillStyle = '#9aa3a8'; g.fillRect(0, 0, S, S);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const t = 196 + r() * 18;
      g.fillStyle = `rgb(${t - 8},${t},${t + 4})`;
      g.fillRect(i * w + 2, j * w + 2, w - 4, w - 4);
    }
    noise(g, S, 12, 13);
    return toTexture(c, 1.6);
  },
  // 室内乳胶漆墙面（很淡的颗粒感）
  wallPaint() {
    const S = 256, [c, g] = canvas(S);
    g.fillStyle = '#f1ede4'; g.fillRect(0, 0, S, S);
    noise(g, S, 10, 21);
    return toTexture(c, 1.5);
  },
  // 外墙：浅灰色石材干挂板
  exteriorWall() {
    const S = 512, [c, g] = canvas(S), r = rng(17);
    const rows = 4, cols = 2, h = S / rows, w = S / cols;
    for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
      const off = (i % 2) * w / 2;
      const t = 200 + r() * 20;
      g.fillStyle = `rgb(${t},${t - 4},${t - 12})`;
      g.fillRect(j * w + off, i * h, w, h);
      g.fillRect(j * w + off - S, i * h, w, h);
    }
    g.fillStyle = 'rgba(90,85,80,0.7)';
    for (let i = 0; i <= rows; i++) g.fillRect(0, i * h - 1.5, S, 3);
    for (let i = 0; i < rows; i++) for (let j = 0; j <= cols; j++) g.fillRect(j * w + (i % 2) * w / 2 - 1.5, i * h, 3, h);
    noise(g, S, 18, 19);
    return toTexture(c, 2.4);
  },
  // 草地
  grass() {
    const S = 512, [c, g] = canvas(S), r = rng(23);
    g.fillStyle = '#5b7f38'; g.fillRect(0, 0, S, S);
    for (let i = 0; i < 9000; i++) {
      const x = r() * S, y = r() * S;
      const t = r();
      g.strokeStyle = `rgba(${60 + t * 70},${100 + t * 70},${30 + t * 30},0.55)`;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + (r() - 0.5) * 4, y - 3 - r() * 5); g.stroke();
    }
    return toTexture(c, 3);
  },
  // 室外铺装（小路、露台）
  paving() {
    const S = 512, [c, g] = canvas(S), r = rng(29);
    g.fillStyle = '#7d766c'; g.fillRect(0, 0, S, S);
    const n = 4, w = S / n;
    for (let i = 0; i < n; i++) for (let j = 0; j < n * 2; j++) {
      const t = 165 + r() * 30;
      g.fillStyle = `rgb(${t},${t - 6},${t - 16})`;
      g.fillRect(i * w + 3 + (j % 2) * w / 2, j * w / 2 + 3, w - 6, w / 2 - 6);
      g.fillRect(i * w + 3 + (j % 2) * w / 2 - S, j * w / 2 + 3, w - 6, w / 2 - 6);
    }
    noise(g, S, 20, 31);
    return toTexture(c, 2.4);
  },
  // 木平台（室外防腐木）
  deck() {
    const S = 512, [c, g] = canvas(S), r = rng(37);
    const n = 8, h = S / n;
    for (let i = 0; i < n; i++) {
      const t = 120 + r() * 30;
      g.fillStyle = `rgb(${t},${t * 0.75},${t * 0.55})`;
      g.fillRect(0, i * h, S, h - 4);
      g.fillStyle = '#2c2119'; g.fillRect(0, i * h + h - 4, S, 4);
    }
    noise(g, S, 16, 41);
    return toTexture(c, 1.6);
  },
  // 柏油路
  asphalt() {
    const S = 256, [c, g] = canvas(S);
    g.fillStyle = '#44464a'; g.fillRect(0, 0, S, S);
    noise(g, S, 30, 43);
    return toTexture(c, 2);
  },
  // 布艺（沙发、床品）：细密的经纬交织
  fabric() {
    const S = 256, [c, g] = canvas(S);
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, S, S);
    for (let i = 0; i < S; i += 4) {
      g.fillStyle = 'rgba(0,0,0,0.06)'; g.fillRect(i, 0, 2, S);
      g.fillStyle = 'rgba(0,0,0,0.04)'; g.fillRect(0, i, S, 2);
    }
    noise(g, S, 14, 47);
    return toTexture(c, 0.4);
  },
  // 家具木纹（纵向）
  woodGrain() {
    const S = 512, [c, g] = canvas(S), r = rng(53);
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, S, S);
    for (let i = 0; i < 70; i++) {
      g.strokeStyle = `rgba(90,55,25,${0.05 + r() * 0.12})`;
      g.lineWidth = 1 + r() * 3;
      const x = r() * S;
      g.beginPath(); g.moveTo(x, 0);
      g.bezierCurveTo(x + (r() - 0.5) * 30, S / 3, x + (r() - 0.5) * 30, S * 2 / 3, x, S);
      g.stroke();
    }
    return toTexture(c, 1.2);
  },
  // 地毯：带简单几何图案
  rug() {
    const S = 512, [c, g] = canvas(S);
    g.fillStyle = '#8a9aa8'; g.fillRect(0, 0, S, S);
    g.strokeStyle = '#e9e3d6'; g.lineWidth = 10; g.strokeRect(30, 30, S - 60, S - 60);
    g.lineWidth = 4; g.strokeRect(60, 60, S - 120, S - 120);
    g.fillStyle = 'rgba(233,227,214,0.5)';
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
      g.beginPath(); g.arc(128 + i * 85, 128 + j * 85, 18, 0, Math.PI * 2); g.fill();
    }
    noise(g, S, 20, 59);
    return toTexture(c, 1);
  },
  // 屋面防水层
  roof() {
    const S = 256, [c, g] = canvas(S);
    g.fillStyle = '#8c8f93'; g.fillRect(0, 0, S, S);
    noise(g, S, 26, 61);
    return toTexture(c, 2);
  },
  // 光伏板：现代全黑/深午夜蓝单晶硅半片电池组件（无发光玩具蓝，带阳极黑框、倒角晶片与超细汇流栅线）
  solarPanel() {
    const S = 512, [c, g] = canvas(S);
    g.fillStyle = '#181c22'; g.fillRect(0, 0, S, S);
    // 阳极氧化深灰黑铝边框
    g.strokeStyle = '#2d323a'; g.lineWidth = 10; g.strokeRect(5, 5, S - 10, S - 10);
    g.fillStyle = '#090d16'; g.fillRect(12, 12, S - 24, S - 24);
    const cols = 6, rows = 12, pad = 14, w = (S - pad * 2) / cols, h = (S - pad * 2) / rows;
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
      const x = pad + i * w + 1.5, y = pad + j * h + 1.5, cw = w - 3, ch = h - 3;
      const grd = g.createLinearGradient(x, y, x + cw, y + ch);
      const tone = ((i * 7 + j * 13) % 5) * 1.4;
      grd.addColorStop(0, `rgb(${Math.round(13 + tone)},${Math.round(19 + tone)},${Math.round(34 + tone * 1.3)})`);
      grd.addColorStop(1, `rgb(${Math.round(9 + tone)},${Math.round(13 + tone)},${Math.round(25 + tone * 1.2)})`);
      g.fillStyle = grd;
      g.fillRect(x, y, cw, ch);
      // 单晶硅微切角亮灰菱形角点
      g.fillStyle = 'rgba(130,142,158,0.22)';
      g.fillRect(x, y, 2.5, 2.5);
      g.fillRect(x + cw - 2.5, y, 2.5, 2.5);
      // 超细银色主栅线（5BB 现代半片组件）
      g.fillStyle = 'rgba(175,186,204,0.18)';
      for (let b = 1; b <= 4; b++) g.fillRect(x + (cw * b) / 5, y, 0.8, ch);
    }
    // 中间横汇流条分隔上下半片
    g.fillStyle = 'rgba(180,192,210,0.22)';
    g.fillRect(pad, S / 2 - 1, S - pad * 2, 2);
    const t = toTexture(c, 1);
    return t;
  },
  // 大理石台面
  marble() {
    const S = 512, [c, g] = canvas(S), r = rng(67);
    g.fillStyle = '#ecebe7'; g.fillRect(0, 0, S, S);
    for (let i = 0; i < 25; i++) {
      g.strokeStyle = `rgba(120,120,125,${0.08 + r() * 0.15})`;
      g.lineWidth = 0.5 + r() * 2;
      g.beginPath();
      let x = r() * S, y = r() * S;
      g.moveTo(x, y);
      for (let k = 0; k < 6; k++) { x += (r() - 0.3) * 120; y += (r() - 0.5) * 120; g.lineTo(x, y); }
      g.stroke();
    }
    return toTexture(c, 1.2);
  },
  // 树皮
  bark() {
    const S = 256, [c, g] = canvas(S), r = rng(71);
    g.fillStyle = '#5a4331'; g.fillRect(0, 0, S, S);
    for (let i = 0; i < 60; i++) {
      g.fillStyle = `rgba(30,20,12,${0.2 + r() * 0.3})`;
      g.fillRect(r() * S, 0, 1 + r() * 3, S);
    }
    return toTexture(c, 1);
  },
};

// ---- 新增纹理（第二版）----
Object.assign(painters, {
  // 屋面瓦：一排排弧形瓦片，上下错缝
  roofTiles() {
    const S = 512, [c, g] = canvas(S), r = rng(83);
    g.fillStyle = '#4a4f57'; g.fillRect(0, 0, S, S);
    const rows = 8, cols = 8, h = S / rows, w = S / cols;
    for (let i = 0; i < rows; i++) for (let j = -1; j <= cols; j++) {
      const x = j * w + (i % 2) * w / 2, y = i * h;
      const t = 70 + r() * 25;
      const grd = g.createLinearGradient(0, y, 0, y + h);
      grd.addColorStop(0, `rgb(${t + 25},${t + 28},${t + 34})`);
      grd.addColorStop(1, `rgb(${t - 15},${t - 12},${t - 6})`);
      g.fillStyle = grd;
      g.beginPath();
      g.moveTo(x + 2, y);
      g.lineTo(x + w - 2, y);
      g.lineTo(x + w - 2, y + h - 6);
      g.quadraticCurveTo(x + w / 2, y + h + 4, x + 2, y + h - 6);
      g.closePath();
      g.fill();
    }
    noise(g, S, 14, 89);
    return toTexture(c, 2.0);
  },
  // 外墙涂料（二层）：暖白色细颗粒
  render() {
    const S = 256, [c, g] = canvas(S);
    g.fillStyle = '#ece6da'; g.fillRect(0, 0, S, S);
    noise(g, S, 16, 97);
    return toTexture(c, 1.5);
  },
  // 勒脚 / 基座：深色花岗岩
  granite() {
    const S = 256, [c, g] = canvas(S), r = rng(101);
    g.fillStyle = '#5b5d61'; g.fillRect(0, 0, S, S);
    for (let i = 0; i < 1800; i++) {
      const t = r();
      g.fillStyle = t < 0.5 ? 'rgba(30,30,32,0.5)' : 'rgba(200,200,205,0.35)';
      g.fillRect(r() * S, r() * S, 1 + r() * 2, 1 + r() * 2);
    }
    return toTexture(c, 0.8);
  },
  // 木纹墙板 / 背景墙
  woodPanel() {
    const S = 512, [c, g] = canvas(S), r = rng(107);
    const n = 6, w = S / n;
    for (let i = 0; i < n; i++) {
      const t = 130 + r() * 30;
      g.fillStyle = `rgb(${t},${t * 0.72},${t * 0.5})`;
      g.fillRect(i * w, 0, w, S);
      g.strokeStyle = 'rgba(60,35,20,0.2)';
      for (let l = 0; l < 10; l++) { g.beginPath(); const x = i * w + r() * w; g.moveTo(x, 0); g.bezierCurveTo(x + 6, S / 3, x - 6, S * 2 / 3, x, S); g.stroke(); }
      g.fillStyle = 'rgba(30,18,10,0.6)'; g.fillRect(i * w, 0, 2, S);
    }
    return toTexture(c, 1.2);
  },
  // 皮革（书房椅子、床头）
  leather() {
    const S = 256, [c, g] = canvas(S);
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, S, S);
    noise(g, S, 30, 109);
    return toTexture(c, 0.3);
  },
  // 客厅 / 餐厅 / 起居室：暖奶油真丝亚麻壁布（干净明亮，细腻竖向丝麻肌理，告别平涂死白与脏灰斑块）
  wallPlaster() {
    const S = 512, [c, g] = canvas(S), r = rng(131);
    g.fillStyle = '#efe6d8'; g.fillRect(0, 0, S, S);
    for (let x = 0; x < S; x += 2) {
      const a = 0.03 + r() * 0.055;
      g.fillStyle = r() > 0.5 ? `rgba(182,162,136,${a})` : `rgba(255,252,246,${a})`;
      g.fillRect(x, 0, 1.5, S);
    }
    for (let y = 0; y < S; y += 4) {
      g.fillStyle = `rgba(186,168,142,${0.02 + r() * 0.03})`;
      g.fillRect(0, y, S, 1);
    }
    for (const sx of [0, S / 2]) {
      g.fillStyle = 'rgba(168,148,122,0.11)'; g.fillRect(sx, 0, 1, S);
    }
    noise(g, S, 7, 137);
    return toTexture(c, 1.6);
  },
  // 门厅 / 走廊 / 楼梯间：清爽暖象牙蛋壳光乳胶漆（细腻滚涂微颗粒，与厅室壁布自然过渡）
  wallHall() {
    const S = 512, [c, g] = canvas(S), r = rng(139);
    g.fillStyle = '#f4efe6'; g.fillRect(0, 0, S, S);
    for (let y = 0; y < S; y += 3) {
      g.fillStyle = r() > 0.5 ? 'rgba(205,194,178,0.04)' : 'rgba(255,253,249,0.05)';
      g.fillRect(0, y, S, 1.5);
    }
    noise(g, S, 7, 143);
    return toTexture(c, 1.6);
  },
  // 朝南老人房：暖米杏竖纹草编亚麻壁布（温馨防眩光，带纵向抽丝与壁纸接缝）
  wallLinenWarm() {
    const S = 512, [c, g] = canvas(S), r = rng(149);
    g.fillStyle = '#eedec9'; g.fillRect(0, 0, S, S);
    for (let x = 0; x < S; x += 3) {
      const a = 0.035 + r() * 0.075;
      g.fillStyle = r() > 0.45 ? `rgba(176,146,112,${a})` : `rgba(253,247,238,${a})`;
      g.fillRect(x, 0, 2, S);
    }
    for (let y = 0; y < S; y += 6) {
      g.fillStyle = `rgba(180,152,120,${0.025 + r() * 0.035})`;
      g.fillRect(0, y, S, 1);
    }
    for (const sx of [0, S / 2]) {
      g.fillStyle = 'rgba(155,128,98,0.13)'; g.fillRect(sx, 0, 1.2, S);
    }
    noise(g, S, 8, 151);
    return toTexture(c, 1.6);
  },
  // 二层主卧：莫兰迪暖羊绒米咖织锦壁纸（细腻菱格暗花）
  wallMaster() {
    const S = 512, [c, g] = canvas(S), r = rng(163);
    g.fillStyle = '#e5dbd0'; g.fillRect(0, 0, S, S);
    for (let i = 0; i < S; i += 4) {
      g.fillStyle = 'rgba(130,114,98,0.045)'; g.fillRect(i, 0, 1.5, S);
      g.fillStyle = 'rgba(253,250,245,0.055)'; g.fillRect(0, i, S, 1.5);
    }
    const step = 64;
    g.strokeStyle = 'rgba(138,120,102,0.12)'; g.lineWidth = 1.4;
    for (let y = -step; y <= S + step; y += step) {
      for (let x = -step; x <= S + step; x += step) {
        g.beginPath();
        g.moveTo(x, y - step / 2); g.lineTo(x + step / 2, y);
        g.lineTo(x, y + step / 2); g.lineTo(x - step / 2, y);
        g.closePath(); g.stroke();
        g.fillStyle = 'rgba(252,248,242,0.12)';
        g.beginPath(); g.arc(x, y, 3.5, 0, Math.PI * 2); g.fill();
      }
    }
    for (let i = 0; i < 30; i++) {
      g.fillStyle = `rgba(145,128,110,${0.018 + r() * 0.025})`;
      g.fillRect(r() * S, 0, 2, S);
    }
    noise(g, S, 7, 167);
    return toTexture(c, 1.5);
  },
  // 二层书房：雅致雾蓝灰亚麻壁布（沉静书卷气，衬原木书架与藏书）
  wallStudy() {
    const S = 512, [c, g] = canvas(S), r = rng(173);
    g.fillStyle = '#d1dce2'; g.fillRect(0, 0, S, S);
    for (let x = 0; x < S; x += 3) {
      g.fillStyle = r() > 0.5 ? 'rgba(92,114,128,0.06)' : 'rgba(245,249,252,0.07)';
      g.fillRect(x, 0, 1.5, S);
    }
    for (let y = 0; y < S; y += 4) {
      g.fillStyle = 'rgba(96,118,132,0.04)';
      g.fillRect(0, y, S, 1.5);
    }
    for (const sx of [0, S / 2]) {
      g.fillStyle = 'rgba(90,110,124,0.12)'; g.fillRect(sx, 0, 1.2, S);
    }
    noise(g, S, 8, 179);
    return toTexture(c, 1.6);
  },
  // 二层儿童房：柔和鼠尾草浅豆绿 × 奶油白竖条纹壁纸
  wallKid() {
    const S = 512, [c, g] = canvas(S);
    g.fillStyle = '#f2eee4'; g.fillRect(0, 0, S, S);
    const stripes = 8, w = S / stripes;
    for (let i = 0; i < stripes; i++) {
      const x = i * w;
      g.fillStyle = '#d6e3d3';
      g.fillRect(x, 0, w * 0.48, S);
      g.fillStyle = 'rgba(188,170,136,0.26)';
      g.fillRect(x + w * 0.48, 0, 2, S);
      g.fillRect(x + w - 2, 0, 2, S);
    }
    for (let y = 0; y < S; y += 5) {
      g.fillStyle = 'rgba(120,135,115,0.03)';
      g.fillRect(0, y, S, 1);
    }
    noise(g, S, 7, 181);
    return toTexture(c, 1.4);
  },
  // 一、二层客房：暖燕麦细格纹织物壁纸
  wallGuest() {
    const S = 512, [c, g] = canvas(S), r = rng(191);
    g.fillStyle = '#e8e0d4'; g.fillRect(0, 0, S, S);
    const step = 32;
    for (let i = 0; i < S; i += step) {
      g.fillStyle = 'rgba(145,128,108,0.07)';
      g.fillRect(i, 0, 2, S);
      g.fillRect(0, i, S, 2);
      g.fillStyle = 'rgba(253,250,245,0.08)';
      g.fillRect(i + 16, 0, 1.5, S);
      g.fillRect(0, i + 16, S, 1.5);
    }
    for (let x = 0; x < S; x += 4) {
      g.fillStyle = `rgba(138,122,104,${0.02 + r() * 0.035})`;
      g.fillRect(x, 0, 1.5, S);
    }
    noise(g, S, 8, 193);
    return toTexture(c, 1.4);
  },
});

/**
 * 由颜色贴图生成法线贴图：把像素亮度当作"高度"，用 Sobel 算子求出 x、y 方向的坡度，
 * 法线 = normalize(-dh/dx · 强度, -dh/dy · 强度, 1)，再编码到 0~255。
 * 这样砖缝、瓦片、木板缝在光照下会有凹凸感（凹凸贴图 / 法线贴图）。
 */
function normalFromTexture(tex: THREE.Texture, strength = 2): THREE.CanvasTexture {
  const src = tex.image as HTMLCanvasElement;
  const W = src.width, H = src.height;
  const g = src.getContext('2d')!;
  const d = g.getImageData(0, 0, W, H).data;
  const h = (x: number, y: number) => { x = (x + W) % W; y = (y + H) % H; const i = (y * W + x) * 4; return (d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11) / 255; };
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const out = c.getContext('2d')!.createImageData(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const dx = (h(x + 1, y - 1) + 2 * h(x + 1, y) + h(x + 1, y + 1)) - (h(x - 1, y - 1) + 2 * h(x - 1, y) + h(x - 1, y + 1));
    const dy = (h(x - 1, y + 1) + 2 * h(x, y + 1) + h(x + 1, y + 1)) - (h(x - 1, y - 1) + 2 * h(x, y - 1) + h(x + 1, y - 1));
    let nx = -dx * strength, ny = dy * strength, nz = 1;
    const L = Math.hypot(nx, ny, nz);
    const i = (y * W + x) * 4;
    out.data[i] = (nx / L * 0.5 + 0.5) * 255;
    out.data[i + 1] = (ny / L * 0.5 + 0.5) * 255;
    out.data[i + 2] = (nz / L * 0.5 + 0.5) * 255;
    out.data[i + 3] = 255;
  }
  c.getContext('2d')!.putImageData(out, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.userData.worldSize = tex.userData.worldSize;
  return t;
}

const normalCache = new Map<string, THREE.Texture>();
/** 取得某张纹理对应的法线贴图（9 套核心建筑主材优先返回真实切线空间 PBR 法线） */
export function getNormal(name: string, strength?: number): THREE.Texture {
  const pbr = getPbrSet(name);
  if (pbr) return pbr.normalMap;
  if (!normalCache.has(name)) normalCache.set(name, normalFromTexture(getTexture(name), strength));
  return normalCache.get(name)!;
}

/** 为柏油路与室内特色壁纸生成柔和的线性粗糙度贴图（分离颗粒/织物/暗纹的哑光层次，消除塑料感） */
const roughnessPainters: Record<string, () => THREE.CanvasTexture> = {
  asphalt() {
    const S = 256, [c, g] = canvas(S), r = rng(211);
    // 沥青基底极哑光 (0.94)，混合细碎石骨料 (0.76–0.86) 与微小微裂纹 (0.98)
    g.fillStyle = 'rgb(238,238,238)';
    g.fillRect(0, 0, S, S);
    for (let i = 0; i < 4200; i++) {
      const v = Math.round(192 + r() * 42);
      g.fillStyle = `rgb(${v},${v},${v})`;
      const sz = 1 + (r() < 0.25 ? 1 : 0);
      g.fillRect(r() * S, r() * S, sz, sz);
    }
    for (let i = 0; i < 900; i++) {
      const v = Math.round(244 + r() * 11);
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(r() * S, r() * S, 1.5, 1.5);
    }
    return toTexture(c, 2, false);
  },
  wallPaint() {
    const S = 256, [c, g] = canvas(S);
    g.fillStyle = 'rgb(235,235,235)'; g.fillRect(0, 0, S, S);
    noise(g, S, 16, 223);
    return toTexture(c, 1.5, false);
  },
  wallHall() {
    const S = 256, [c, g] = canvas(S), r = rng(227);
    g.fillStyle = 'rgb(228,228,228)'; g.fillRect(0, 0, S, S);
    for (let y = 0; y < S; y += 2) {
      const v = Math.round(220 + r() * 18);
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(0, y, S, 1.5);
    }
    noise(g, S, 12, 229);
    return toTexture(c, 1.6, false);
  },
  wallPlaster() {
    const S = 256, [c, g] = canvas(S), r = rng(233);
    g.fillStyle = 'rgb(232,232,232)'; g.fillRect(0, 0, S, S);
    for (let x = 0; x < S; x += 2) {
      const v = Math.round(218 + r() * 26);
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(x, 0, 1.5, S);
    }
    for (let y = 0; y < S; y += 4) {
      g.fillStyle = 'rgba(246,246,246,0.35)';
      g.fillRect(0, y, S, 1);
    }
    noise(g, S, 10, 239);
    return toTexture(c, 1.6, false);
  },
  wallLinenWarm() {
    const S = 256, [c, g] = canvas(S), r = rng(241);
    g.fillStyle = 'rgb(236,236,236)'; g.fillRect(0, 0, S, S);
    for (let x = 0; x < S; x += 2) {
      const v = Math.round(220 + r() * 28);
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(x, 0, 1.5, S);
    }
    for (let y = 0; y < S; y += 4) {
      g.fillStyle = 'rgba(248,248,248,0.4)';
      g.fillRect(0, y, S, 1);
    }
    noise(g, S, 10, 251);
    return toTexture(c, 1.6, false);
  },
  wallMaster() {
    // 莫兰迪羊绒壁纸：哑光绒面底布 (0.93) + 柔和微丝光菱格暗花 (0.79)
    const S = 256, [c, g] = canvas(S);
    g.fillStyle = 'rgb(237,237,237)'; g.fillRect(0, 0, S, S);
    const step = 32;
    g.strokeStyle = 'rgb(202,202,202)'; g.lineWidth = 1.6;
    for (let y = -step; y <= S + step; y += step) {
      for (let x = -step; x <= S + step; x += step) {
        g.beginPath();
        g.moveTo(x, y - step / 2); g.lineTo(x + step / 2, y);
        g.lineTo(x, y + step / 2); g.lineTo(x - step / 2, y);
        g.closePath(); g.stroke();
        g.fillStyle = 'rgb(198,198,198)';
        g.beginPath(); g.arc(x, y, 2.2, 0, Math.PI * 2); g.fill();
      }
    }
    noise(g, S, 10, 257);
    return toTexture(c, 1.5, false);
  },
  wallStudy() {
    const S = 256, [c, g] = canvas(S), r = rng(263);
    g.fillStyle = 'rgb(234,234,234)'; g.fillRect(0, 0, S, S);
    for (let x = 0; x < S; x += 2) {
      const v = Math.round(218 + r() * 26);
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(x, 0, 1.5, S);
    }
    noise(g, S, 12, 269);
    return toTexture(c, 1.6, false);
  },
  wallKid() {
    // 鼠尾草竖条纹壁纸：哑光色条 (0.94) 与微细蛋壳光底条 (0.85) 温和分离
    const S = 256, [c, g] = canvas(S);
    g.fillStyle = 'rgb(218,218,218)'; g.fillRect(0, 0, S, S);
    const stripes = 8, w = S / stripes;
    for (let i = 0; i < stripes; i++) {
      g.fillStyle = 'rgb(240,240,240)';
      g.fillRect(i * w, 0, w * 0.48, S);
    }
    noise(g, S, 10, 271);
    return toTexture(c, 1.4, false);
  },
  wallGuest() {
    const S = 256, [c, g] = canvas(S);
    g.fillStyle = 'rgb(234,234,234)'; g.fillRect(0, 0, S, S);
    const step = 16;
    for (let i = 0; i < S; i += step) {
      g.fillStyle = 'rgb(216,216,216)';
      g.fillRect(i, 0, 1.5, S);
      g.fillRect(0, i, S, 1.5);
    }
    noise(g, S, 12, 277);
    return toTexture(c, 1.4, false);
  },
};

const roughnessCache = new Map<string, THREE.Texture>();
/** 取得线性粗糙度贴图（PBR 主材返回共享 ORM 贴图，其余按需生成程序化粗糙度贴图） */
export function getRoughness(name: string): THREE.Texture | null {
  const pbr = getPbrSet(name);
  if (pbr) return pbr.ormMap;
  if (roughnessCache.has(name)) return roughnessCache.get(name)!;
  const painter = roughnessPainters[name];
  if (!painter) return null;
  const tex = painter();
  roughnessCache.set(name, tex);
  return tex;
}

const cache = new Map<string, THREE.Texture>();
/** 取得一张贴图（9 套核心建筑主材返回真实 CC0 PBR Albedo，其余程序化生成，同名只建一次） */
export function getTexture(name: string): THREE.Texture {
  const pbr = getPbrSet(name);
  if (pbr) return pbr.map;
  if (!cache.has(name)) {
    const p = painters[name];
    if (!p) throw new Error('未知纹理: ' + name);
    cache.set(name, p());
  }
  return cache.get(name)!;
}

/** 生成一张带文字的贴图（用于出口标志、屏幕等） */
export function textTexture(
  lines: string | readonly string[],
  { w = 256, h = 128, bg = '#1a7f3c', fg = '#ffffff', font = 'bold 48px sans-serif' } = {},
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d')!;
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  g.fillStyle = fg; g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle';
  const arr = Array.isArray(lines) ? lines : [lines];
  arr.forEach((l, i) => g.fillText(l, w / 2, h / 2 + (i - (arr.length - 1) / 2) * (h / (arr.length + 0.5))));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
