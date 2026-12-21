import * as THREE from 'three';
import type {
  AppearanceCapability,
  AppearanceMaterialPatch,
  AppearanceMaterialSlot,
  AppearanceProperty,
} from './contracts';

type AppearanceMaterial = THREE.Material & {
  color?: THREE.Color;
  roughness?: number;
  metalness?: number;
  emissive?: THREE.Color;
  emissiveIntensity?: number;
};

interface MaterialSnapshot {
  color?: THREE.Color;
  roughness?: number;
  metalness?: number;
  opacity: number;
  transparent: boolean;
  emissive?: THREE.Color;
  emissiveIntensity?: number;
}

interface MaterialBinding {
  mesh: THREE.Mesh;
  index: number;
  original: THREE.Material;
}

interface MaterialSlotRecord {
  id: string;
  label: string;
  source: THREE.Material;
  material: AppearanceMaterial;
  snapshot: MaterialSnapshot;
  supports: AppearanceProperty[];
  bindings: MaterialBinding[];
  cloned: boolean;
  dirty: boolean;
}

interface MaterialAssignment {
  mesh: THREE.Mesh;
  index: number;
  original: THREE.Material;
  clone: THREE.Material;
}

function snapshot(material: AppearanceMaterial): MaterialSnapshot {
  return {
    ...(material.color ? { color: material.color.clone() } : {}),
    ...(material.roughness !== undefined ? { roughness: material.roughness } : {}),
    ...(material.metalness !== undefined ? { metalness: material.metalness } : {}),
    opacity: material.opacity,
    transparent: material.transparent,
    ...(material.emissive ? { emissive: material.emissive.clone() } : {}),
    ...(material.emissiveIntensity !== undefined ? { emissiveIntensity: material.emissiveIntensity } : {}),
  };
}

function supportedProperties(material: AppearanceMaterial): AppearanceProperty[] {
  const properties: AppearanceProperty[] = ['opacity'];
  if (material.color) properties.push('color');
  if (material.roughness !== undefined) properties.push('roughness');
  if (material.metalness !== undefined) properties.push('metalness');
  if (material.emissive) properties.push('emissive');
  if (material.emissiveIntensity !== undefined) properties.push('emissiveIntensity');
  return properties;
}

function slotView(record: MaterialSlotRecord): AppearanceMaterialSlot {
  const material = record.material;
  return {
    id: record.id,
    label: record.label,
    supports: [...record.supports],
    ...(material.color ? { color: material.color.getHex() } : {}),
    ...(material.roughness !== undefined ? { roughness: material.roughness } : {}),
    ...(material.metalness !== undefined ? { metalness: material.metalness } : {}),
    opacity: material.opacity,
    ...(material.emissive ? { emissive: material.emissive.getHex() } : {}),
    ...(material.emissiveIntensity !== undefined ? { emissiveIntensity: material.emissiveIntensity } : {}),
  };
}

function restoreSnapshot(record: MaterialSlotRecord): void {
  const material = record.material;
  const initial = record.snapshot;
  if (initial.color && material.color) material.color.copy(initial.color);
  if (initial.roughness !== undefined) material.roughness = initial.roughness;
  if (initial.metalness !== undefined) material.metalness = initial.metalness;
  if (initial.emissive && material.emissive) material.emissive.copy(initial.emissive);
  if (initial.emissiveIntensity !== undefined) material.emissiveIntensity = initial.emissiveIntensity;
  const materialNeedsUpdate = material.transparent !== initial.transparent || material.opacity !== initial.opacity;
  material.opacity = initial.opacity;
  material.transparent = initial.transparent;
  if (materialNeedsUpdate) material.needsUpdate = true;
}

/**
 * Tracks module material slots with lazy copy-on-write cloning: shared materials stay
 * shared at startup and are cloned onto this module only when setMaterial() is actually called.
 */
export function createAppearanceCapability(
  root: THREE.Object3D,
  isShared: (material: THREE.Material) => boolean = () => true,
): AppearanceCapability {
  const slotBySource = new Map<THREE.Material, MaterialSlotRecord>();
  const slots: MaterialSlotRecord[] = [];
  const assignments: MaterialAssignment[] = [];
  const ownedClones = new Set<THREE.Material>();
  let disposed = false;

  const ensureSlot = (source: THREE.Material): MaterialSlotRecord => {
    let slot = slotBySource.get(source);
    if (!slot) {
      const editable = source as AppearanceMaterial;
      slot = {
        id: `material-${slots.length + 1}`,
        label: source.name.trim() || `材质 ${slots.length + 1}`,
        source,
        material: editable,
        snapshot: snapshot(editable),
        supports: supportedProperties(editable),
        bindings: [],
        cloned: false,
        dirty: false,
      };
      slotBySource.set(source, slot);
      slots.push(slot);
    }
    return slot;
  };

  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh || !mesh.material) return;
    const originals = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    originals.forEach((original, index) => {
      if (!original) return;
      const slot = ensureSlot(original);
      slot.bindings.push({ mesh, index, original });
    });
  });

  const ensureWritable = (slot: MaterialSlotRecord): AppearanceMaterial => {
    if (!slot.cloned && isShared(slot.material)) {
      const clone = slot.material.clone() as AppearanceMaterial;
      ownedClones.add(clone);
      for (const { mesh, index, original } of slot.bindings) {
        if (Array.isArray(mesh.material)) {
          const next = [...mesh.material];
          if (next[index] === original) next[index] = clone;
          mesh.material = next;
        } else if (mesh.material === original) {
          mesh.material = clone;
        }
        assignments.push({ mesh, index, original, clone });
      }
      slot.material = clone;
      slot.cloned = true;
    }
    return slot.material;
  };

  const assertActive = () => {
    if (disposed) throw new Error('Cannot edit appearance after the capability has been disposed');
  };

  const capability: AppearanceCapability = {
    getSlots: () => slots.map(slotView),
    setMaterial(slotId: string, patch: AppearanceMaterialPatch) {
      assertActive();
      const slot = slots.find((candidate) => candidate.id === slotId);
      if (!slot) throw new Error(`Unknown appearance material slot: ${slotId}`);
      const supported = new Set(slot.supports);
      for (const [property, value] of Object.entries(patch)) {
        if (value === undefined) continue;
        if (!supported.has(property as AppearanceProperty) || !Number.isFinite(value)) {
          throw new Error(`Material slot ${slotId} does not support ${property}`);
        }
        if ((property === 'color' || property === 'emissive') && (value < 0 || value > 0xffffff)) {
          throw new Error(`Material slot ${slotId} ${property} must be a 24-bit color`);
        }
      }
      const material = ensureWritable(slot);
      slot.dirty = true;
      if (patch.color !== undefined) {
        material.color!.setHex(patch.color);
      }
      if (patch.roughness !== undefined) {
        material.roughness = THREE.MathUtils.clamp(patch.roughness, 0, 1);
      }
      if (patch.metalness !== undefined) {
        material.metalness = THREE.MathUtils.clamp(patch.metalness, 0, 1);
      }
      if (patch.opacity !== undefined) {
        const opacity = THREE.MathUtils.clamp(patch.opacity, 0, 1);
        const wasTransparent = material.transparent;
        material.opacity = opacity;
        material.transparent = slot.snapshot.transparent || opacity < 1;
        if (wasTransparent !== material.transparent) material.needsUpdate = true;
      }
      if (patch.emissive !== undefined) {
        material.emissive!.setHex(patch.emissive);
      }
      if (patch.emissiveIntensity !== undefined) {
        material.emissiveIntensity = Math.max(0, patch.emissiveIntensity);
      }
    },
    reset(slotId?: string) {
      assertActive();
      const resetOne = (slot: MaterialSlotRecord) => {
        if (!slot.dirty && !slot.cloned) return;
        restoreSnapshot(slot);
        slot.dirty = false;
      };
      if (slotId === undefined) {
        slots.forEach(resetOne);
        return;
      }
      const slot = slots.find((candidate) => candidate.id === slotId);
      if (!slot) throw new Error(`Unknown appearance material slot: ${slotId}`);
      resetOne(slot);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      const materialsByMesh = new Map<THREE.Mesh, THREE.Material[]>();
      for (const { mesh, index, original, clone } of assignments) {
        const current = materialsByMesh.get(mesh)
          ?? (Array.isArray(mesh.material) ? [...mesh.material] : [mesh.material]);
        if (current[index] === clone) current[index] = original;
        materialsByMesh.set(mesh, current);
      }
      for (const [mesh, materials] of materialsByMesh) {
        mesh.material = Array.isArray(mesh.material) ? materials : materials[0];
      }
      for (const clone of ownedClones) clone.dispose();
      ownedClones.clear();
      slotBySource.clear();
      assignments.length = 0;
      slots.length = 0;
    },
  };

  return capability;
}
