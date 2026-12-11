import { lstatSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { zipSync } from 'three/examples/jsm/libs/fflate.module.js';

// 复用 Three.js 随附的 ZIP 编码器，所有平台都使用 UTF-8 文件名和正斜杠。
const [output, ...roots] = process.argv.slice(2);
const entries = Object.create(null);
function collect(name) {
  const stat = lstatSync(name);
  if (stat.isFile()) {
    entries[name] = readFileSync(name);
  } else if (stat.isDirectory()) {
    for (const child of readdirSync(name).sort()) collect(name + '/' + child);
  } else {
    throw new Error('源码包中有非常规文件：' + name);
  }
}
for (const root of roots) collect(root);
writeFileSync(output, zipSync(entries));
