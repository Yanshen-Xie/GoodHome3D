import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { MODULE_CAPABILITY } from './contracts';
import type { AnimationCapability, ModuleFactoryContext, ModuleInfo, ModulePose, SceneModuleDefinition } from './contracts';
import { SceneModule, disposeObjectResources } from './runtime';

/** 批量加载阶段按模型地址复用已解析的 GLTF 模板，避免同款模型重复解析与贴图翻倍 */
export type ExternalModelCache = Map<string, Promise<GLTF>>;

export interface ExternalModelConfig {
  id: string;
  asset: string;
  info: ModuleInfo;
  position?: readonly [number, number, number];
  rotation?: readonly [number, number, number];
  scale?: number | readonly [number, number, number];
  /** 可选缓存：同一次整屋加载内同一 asset 只下载解析一次，后续实例克隆共享几何体与贴图 */
  cache?: ExternalModelCache;
}

// 导入模型的取消与失败清理：
//  - 下载用可取消的 fetch；每次等待（下载、解析）之后检查取消信号，已取消就释放已解析的资源并抛出 AbortError。
//  - 解析成功但包装成模块时出错（如位姿无效），同样释放已解析的几何体、材质和贴图后再抛出原错误。
//  - .gltf 引用的外部 .bin / 贴图由 GLTFLoader 自行下载，无法中途取消；取消信号在解析结束后生效。

function abortError(): DOMException {
  return new DOMException('模型加载已取消', 'AbortError');
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError();
}

/** 解析 glTF / GLB；解析期间被取消时释放结果 */
async function parseGltf(data: ArrayBuffer, resourcePath: string, signal?: AbortSignal): Promise<GLTF> {
  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(data, resourcePath);
  if (signal?.aborted) {
    disposeObjectResources(gltf.scene);
    throw abortError();
  }
  return gltf;
}

/** 内容是不是 GLB（开头为 "glTF"）或 glTF JSON（第一个非空字符为 "{"） */
function looksLikeGltf(data: ArrayBuffer): boolean {
  const head = new Uint8Array(data, 0, Math.min(64, data.byteLength));
  if (String.fromCharCode(...head.slice(0, 4)) === 'glTF') return true;
  const first = head.find((b) => b !== 0x20 && b !== 0x0a && b !== 0x0d && b !== 0x09 && b !== 0xef && b !== 0xbb && b !== 0xbf);
  return first === 0x7b;
}

async function loadGltf(asset: string, signal?: AbortSignal): Promise<GLTF> {
  throwIfAborted(signal);
  let data: ArrayBuffer;
  try {
    const response = await fetch(asset, { signal });
    if (!response.ok) throw new Error(`模型下载失败（HTTP ${response.status}）：${asset}`);
    data = await response.arrayBuffer();
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw abortError();
    throw error;
  }
  throwIfAborted(signal);
  if (!looksLikeGltf(data)) throw new Error(`地址返回的不是 glTF / GLB 模型（可能地址写错了）：${asset}`);
  const url = new URL(asset, location.href).href;
  return parseGltf(data, url.slice(0, url.lastIndexOf('/') + 1), signal);
}

/** 缓存模板共享几何体与贴图的活跃引用计数：单个克隆模块卸载时不误删兄弟实例仍在使用的底层资源，全部实例销毁后完整释放 */
const sharedTemplateRefs = new WeakMap<THREE.BufferGeometry | THREE.Texture, number>();

function collectTemplateResources(root: THREE.Object3D): Set<THREE.BufferGeometry | THREE.Texture> {
  const resources = new Set<THREE.BufferGeometry | THREE.Texture>();
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (mesh.geometry) resources.add(mesh.geometry);
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      if (!m) continue;
      for (const v of Object.values(m)) if (v instanceof THREE.Texture) resources.add(v);
    }
  });
  return resources;
}

function retainTemplateResources(resources: ReadonlySet<THREE.BufferGeometry | THREE.Texture>): void {
  for (const res of resources) sharedTemplateRefs.set(res, (sharedTemplateRefs.get(res) ?? 0) + 1);
}

function releaseClonedSceneResources(root: THREE.Object3D, shared: ReadonlySet<THREE.BufferGeometry | THREE.Texture>): void {
  const localGeos = new Set<THREE.BufferGeometry>();
  const localMats = new Set<THREE.Material>();
  const localTexs = new Set<THREE.Texture>();
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (mesh.geometry && !shared.has(mesh.geometry)) localGeos.add(mesh.geometry);
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      if (!m) continue;
      localMats.add(m);
      for (const v of Object.values(m)) if (v instanceof THREE.Texture && !shared.has(v)) localTexs.add(v);
    }
  });
  localGeos.forEach((g) => g.dispose());
  localMats.forEach((m) => m.dispose());
  localTexs.forEach((t) => t.dispose());
  for (const res of shared) {
    const next = (sharedTemplateRefs.get(res) ?? 1) - 1;
    if (next <= 0) {
      sharedTemplateRefs.delete(res);
      res.dispose();
    } else {
      sharedTemplateRefs.set(res, next);
    }
  }
}

/** 把解析好的 glTF 包装成模块；任何一步出错都先释放已解析的资源 */
function moduleFromGltf(gltf: GLTF, id: string, info: ModuleInfo, pose?: ModulePose, customDisposeResources?: () => void): SceneModule {
  try {
    const mixer = new THREE.AnimationMixer(gltf.scene);
    const module = new SceneModule({
      id,
      kind: 'imported-model',
      root: gltf.scene,
      info,
      update: (dt) => mixer.update(dt),
      dispose: () => {
        mixer.stopAllAction();
        mixer.uncacheRoot(gltf.scene);
        customDisposeResources?.();
      },
      disposeResources: !customDisposeResources,
    });
    if (pose) module.place(pose);
    module.setCapability(MODULE_CAPABILITY.animation, makeAnimationCapability(gltf.animations, mixer));
    module.setCapability('animationClips', gltf.animations);
    return module;
  } catch (error) {
    if (customDisposeResources) customDisposeResources();
    else disposeObjectResources(gltf.scene);
    throw error;
  }
}

/** 判断场景子树是否包含蒙皮网格，决定克隆策略 */
function hasSkinnedMesh(root: THREE.Object3D): boolean {
  let skinned = false;
  root.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) skinned = true; });
  return skinned;
}

/** Loads a Blender-exported glTF/GLB as a regular scene module. GLB is best for self-contained assets. */
export async function createExternalModelModule(
  context: ModuleFactoryContext,
  config: ExternalModelConfig,
): Promise<SceneModule> {
  if (!config.id?.trim() || !config.asset?.trim()) throw new Error('导入模型需要 id 和 asset');
  if (!config.cache) {
    const gltf = await loadGltf(config.asset, context.signal);
    return moduleFromGltf(gltf, config.id, config.info, { position: config.position, rotation: config.rotation, scale: config.scale });
  }
  let pending = config.cache.get(config.asset);
  if (!pending) {
    pending = loadGltf(config.asset, context.signal).catch((error) => {
      config.cache?.delete(config.asset);
      throw error;
    });
    config.cache.set(config.asset, pending);
  }
  const template = await pending;
  throwIfAborted(context.signal);
  // 克隆场景节点与材质外壳，但共享底层 BufferGeometry 与 Texture（按引用计数保护释放），兼顾单实例独立改色/卸载与显存去重
  const sharedResources = collectTemplateResources(template.scene);
  const clonedScene = (hasSkinnedMesh(template.scene) ? SkeletonUtils.clone(template.scene) : template.scene.clone(true)) as THREE.Group;
  const matClones = new Map<THREE.Material, THREE.Material>();
  clonedScene.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh || !mesh.material) return;
    const cloneMat = (m: THREE.Material) => {
      let c = matClones.get(m);
      if (!c) { c = m.clone(); matClones.set(m, c); }
      return c;
    };
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(cloneMat) : cloneMat(mesh.material);
  });
  retainTemplateResources(sharedResources);
  const clonedGltf: GLTF = { ...template, scene: clonedScene };
  return moduleFromGltf(
    clonedGltf,
    config.id,
    config.info,
    { position: config.position, rotation: config.rotation, scale: config.scale },
    () => releaseClonedSceneResources(clonedScene, sharedResources),
  );
}

/** Load a self-contained GLB selected by the user without copying it into the source tree. */
export async function createExternalModelModuleFromFile(file: File, signal?: AbortSignal): Promise<SceneModule> {
  if (!file.name.toLowerCase().endsWith('.glb')) throw new Error('请从 Blender 导出包含资源的 GLB 文件。');
  throwIfAborted(signal);
  const data = await file.arrayBuffer();
  throwIfAborted(signal);
  const gltf = await parseGltf(data, '', signal);
  return moduleFromGltf(gltf, `import-${crypto.randomUUID()}`, { name: file.name, category: 'Blender 导入模型' });
}

function makeAnimationCapability(clips: readonly THREE.AnimationClip[], mixer: THREE.AnimationMixer): AnimationCapability {
  return {
    clips,
    play(name) {
      const clip = name ? THREE.AnimationClip.findByName(clips as THREE.AnimationClip[], name) : clips[0];
      if (!clip) return false;
      mixer.stopAllAction();
      mixer.clipAction(clip).reset().play();
      return true;
    },
    stop() { mixer.stopAllAction(); },
  };
}

export function externalModelDefinition(): SceneModuleDefinition<ExternalModelConfig> {
  return {
    id: 'external-gltf-model',
    kind: 'imported-model',
    create: createExternalModelModule,
  };
}

/** Helper for building an external asset preview without involving the house scene. */
export async function previewExternalModel(asset: string, scene: THREE.Scene, signal?: AbortSignal): Promise<SceneModule> {
  const module = await createExternalModelModule({ scene, signal }, {
    id: 'debug-import', asset, info: { name: '外部模型预览', category: '调试导入' },
  });
  scene.add(module.root);
  return module;
}
