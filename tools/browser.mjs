// 测试脚本共用的浏览器启动参数。
// Linux 服务器上用 Vulkan 后端走显卡；Mac、Windows 用 Chromium 默认的显卡后端（写死 Vulkan 在这两个系统上会拿不到 WebGL）。
// 环境变量：
//   HEADED=1                 打开可见的浏览器窗口，方便看脚本在点什么
//   BROWSER_CHANNEL=chrome   使用本机安装的 Chrome（或 msedge），不用先 npx playwright install
//   BROWSER_ARGS="..."       完全替换启动参数，用空格分隔
import { chromium } from 'playwright';

const GPU_ARGS = process.platform === 'linux'
  ? ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-features=Vulkan']
  : ['--enable-gpu', '--ignore-gpu-blocklist'];

/** 启动带显卡加速的 Chromium；extraArgs 会替换默认的显卡参数（软件渲染测试用） */
export function launchBrowser(extraArgs) {
  const args = process.env.BROWSER_ARGS ? process.env.BROWSER_ARGS.split(/\s+/).filter(Boolean) : (extraArgs ?? GPU_ARGS);
  return chromium.launch({
    args,
    headless: process.env.HEADED !== '1',
    ...(process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}),
  });
}
