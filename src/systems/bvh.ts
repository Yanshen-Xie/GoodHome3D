// 网格 BVH 加速结构（基于 three-mesh-bvh）：提速鼠标射线点选与日照时长分析。
import * as THREE from 'three';
import { computeBoundsTree, disposeBoundsTree, acceleratedRaycast } from 'three-mesh-bvh';

let patched = false;

/** 为 Three.js 几何体和网格挂载 BVH 加速方法（幂等，仅挂载一次） */
export function enableMeshBVH(): void {
  if (patched) return;
  patched = true;
  (THREE.BufferGeometry.prototype as unknown as Record<string, unknown>).computeBoundsTree = computeBoundsTree;
  (THREE.BufferGeometry.prototype as unknown as Record<string, unknown>).disposeBoundsTree = disposeBoundsTree;
  THREE.Mesh.prototype.raycast = acceleratedRaycast;
}

function triangleCount(geometry: THREE.BufferGeometry): number {
  const count = geometry.index ? geometry.index.count : (geometry.attributes.position?.count ?? 0);
  return Math.floor(count / 3);
}

/**
 * 为场景里的静态网格构建 BVH（按 BufferGeometry 去重，共享几何体只构建一次）。
 * forceRoots 中的遮挡网格（如日照分析用到的墙体/屋顶）放低门槛，全部构建以加速大批量射线检测。
 */
export function buildSceneBVH(
  roots: readonly THREE.Object3D[],
  options: { minTriangles?: number; forceRoots?: readonly THREE.Object3D[] } = {},
): number {
  enableMeshBVH();
  const minTriangles = options.minTriangles ?? 128;
  const forceRoots = options.forceRoots ?? [];
  const built = new Set<THREE.BufferGeometry>();

  const buildFor = (root: THREE.Object3D, threshold: number) => {
    root.traverse((object) => {
      const mesh = object as THREE.Mesh & { isSkinnedMesh?: boolean };
      if (!mesh.isMesh || mesh.isSkinnedMesh || !mesh.geometry) return;
      const geo = mesh.geometry as THREE.BufferGeometry & { boundsTree?: unknown; computeBoundsTree?: () => void };
      if (built.has(geo) || geo.boundsTree) return;
      if (triangleCount(geo) < threshold) return;
      if (!geo.attributes.position) return;
      geo.computeBoundsTree?.();
      built.add(geo);
    });
  };

  for (const root of forceRoots) buildFor(root, 4);
  for (const root of roots) buildFor(root, minTriangles);
  return built.size;
}

/** 销毁阶段释放场景网格上的 BVH 结构，避免跨重建残留内存 */
export function disposeSceneBVH(root: THREE.Object3D): void {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    const geo = mesh.geometry as (THREE.BufferGeometry & { disposeBoundsTree?: () => void }) | undefined;
    geo?.disposeBoundsTree?.();
  });
}
