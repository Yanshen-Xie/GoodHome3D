#!/usr/bin/env python3
"""
Blender 5.3 Cycles 室内昼/夜双 Lightmap + 室内专用 IBL 全景探针烘焙脚本。
输入：scripts/export-bake-source.mjs 导出的 bake_scene.glb + bake_lights.json + bake_windows.json
输出：
  - lm_day.png       (1024x512, 线性辐照度按 LM_RANGE=2.0 sRGB 编码，白天物理天光 + 窗洞 Sky Portals + 多跳 GI，不含太阳硬影)
  - lm_night.png     (1024x512, 线性辐照度按 LM_RANGE=2.0 sRGB 编码，各房间暖光主灯 + 灯槽柔和间接光)
  - interior_env.png (512x256, 360° 等距柱状室内反射探针，隔离室内外蓝天反射)
"""
import json
import math
import os
import sys
import time
import numpy as np
import bpy
from mathutils import Matrix, Vector

argv = sys.argv
if "--" not in argv:
    raise SystemExit("Usage: blender --background --python scripts/bake-lightmaps.py -- <in_dir> <out_dir>")
in_dir = argv[argv.index("--") + 1]
out_dir = argv[argv.index("--") + 2]
os.makedirs(out_dir, exist_ok=True)

# 1024x512 与 2048x1024 严格 2:1 等比映射（约 18px/m 低频漫反射 GI 黄金密度），可把算力集中到 224 spp 高收敛采样
LM_W, LM_H = 1024, 512
LM_RANGE = 2.0  # 线性辐照度编码上限，Three.js 硬件 sRGB 解码后乘回 LM_RANGE 即得精准物理线性辐照度

t0 = time.time()
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"

# 默认使用多核 CPU (Embree + OIDN)，避免 macOS 无头后台会话下 Metal GPU 着色器管线挂起；传 --gpu 可手动启用 Metal
use_gpu = "--gpu" in argv
if use_gpu:
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "METAL"
    prefs.get_devices()
    gpu_ok = False
    for d in prefs.devices:
        if d.type == "METAL":
            d.use = True
            gpu_ok = True
        else:
            d.use = False
    scene.cycles.device = "GPU" if gpu_ok else "CPU"
else:
    scene.cycles.device = "CPU"
print(f"[bake] Cycles device = {scene.cycles.device}", flush=True)

# 导入 Three.js 运行时精确导出的建筑与家具烘焙源
bpy.ops.import_scene.gltf(filepath=os.path.join(in_dir, "bake_scene.glb"))


def is_descendant_of(obj, ancestor_name):
    p = obj.parent
    while p:
        if p.name == ancestor_name:
            return True
        p = p.parent
    return False


target_meshes = [o for o in bpy.data.objects if o.type == "MESH" and is_descendant_of(o, "BakeTargets")]
occ_meshes = [o for o in bpy.data.objects if o.type == "MESH" and is_descendant_of(o, "Occluders")]
print(f"[bake] target_meshes={len(target_meshes)}, occ_meshes={len(occ_meshes)}", flush=True)

if not target_meshes:
    raise RuntimeError("No BakeTargets meshes found in bake_scene.glb")

# 检查第一个顶点的 UV2 对齐情况（验证 Three.js -> glTF -> Blender 的 UV 方向）
t0_obj = target_meshes[0]
uv_names = [u.name for u in t0_obj.data.uv_layers]
print(f"[bake] target[0] uv_layers={uv_names}", flush=True)
if len(t0_obj.data.uv_layers) < 2:
    raise RuntimeError(f"Expected 2 UV layers (uv + uv1), got {uv_names}")

ref_target_b = Vector((-7.5, 5.4, 3.2))
best_dist = 1e9
best_info = None
for obj in target_meshes:
    if len(obj.data.uv_layers) < 2:
        continue
    uv_data = obj.data.uv_layers[1].data
    verts = obj.data.vertices
    mat_w = obj.matrix_world
    for loop in obj.data.loops:
        pw = mat_w @ verts[loop.vertex_index].co
        d = (pw - ref_target_b).length
        if d < best_dist:
            best_dist = d
            u = uv_data[loop.index].uv
            best_info = (obj.name, pw.x, pw.y, pw.z, u.x, u.y)
if best_info:
    oname, bx, by, bz, bu, bv = best_info
    print(f"[bake] UV1 exact match ({oname}, dist={best_dist:.5f}): blender=({bx:.4f},{by:.4f},{bz:.4f}) uv1=({bu:.6f},{bv:.6f})", flush=True)
    print(f"[bake] Three.js ref was uv1=(0.147705, 0.433105) -> same_v={abs(bv - 0.433105) < 0.002}, flipped_v={abs(bv - (1.0 - 0.433105)) < 0.002}", flush=True)

# 统一 UV1 层名并合并全部室内可烘焙面为单对象 IndoorShell
for obj in target_meshes:
    layers = obj.data.uv_layers
    if len(layers) >= 2:
        layers[0].name = "UV0"
        layers[1].name = "UV_LIGHTMAP"
        layers.active = layers[1]
        layers.active_index = 1

bpy.ops.object.select_all(action="DESELECT")
for obj in target_meshes:
    obj.select_set(True)
bpy.context.view_layer.objects.active = target_meshes[0]
bpy.ops.object.join()
shell = bpy.context.active_object
shell.name = "IndoorShell"
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
shell.data.uv_layers.active = shell.data.uv_layers["UV_LIGHTMAP"]
shell.data.uv_layers["UV_LIGHTMAP"].active_render = True

# Cycles 烘焙质量参数（严格萤火虫钳位 + 多跳漫反射 + 自适应采样）
scene.cycles.use_adaptive_sampling = True
scene.cycles.adaptive_threshold = 0.012
scene.cycles.max_bounces = 6
scene.cycles.diffuse_bounces = 5
scene.cycles.glossy_bounces = 1
scene.cycles.transmission_bounces = 1
scene.cycles.sample_clamp_direct = 2.6
scene.cycles.sample_clamp_indirect = 1.6
scene.cycles.use_denoising = True
scene.cycles.denoiser = "OPENIMAGEDENOISE"
scene.cycles.denoising_input_passes = "RGB_ALBEDO_NORMAL"
scene.render.bake.margin_type = "EXTEND"
scene.render.bake.use_clear = True
scene.render.bake.use_pass_direct = True
scene.render.bake.use_pass_indirect = True
scene.render.bake.use_pass_color = False  # 只烘纯辐照度，避免双重乘色发黑或糊掉高清贴图


def setup_bake_image_on_shell(img_name, width, height, alpha=True):
    img = bpy.data.images.new(img_name, width=width, height=height, alpha=alpha, float_buffer=True)
    img.colorspace_settings.name = "Linear Rec.709"
    for mat in shell.data.materials:
        if not mat or not mat.use_nodes:
            continue
        nodes = mat.node_tree.nodes
        for n in list(nodes):
            if n.name == "BAKE_TARGET_NODE":
                nodes.remove(n)
        tex_node = nodes.new("ShaderNodeTexImage")
        tex_node.name = "BAKE_TARGET_NODE"
        tex_node.image = img
        for n in nodes:
            n.select = False
        tex_node.select = True
        nodes.active = tex_node
    return img


def read_rgba(img):
    w, h = img.size
    arr = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(arr)
    return arr.reshape((h, w, 4))


def dilate_by_mask(rgb, valid_mask, steps=6):
    """严格从有效 UV 岛像素向外扩张到空隙，杜绝双线性采样与 mipmap 渗黑边。"""
    out = rgb.copy()
    valid = valid_mask.copy()
    for _ in range(steps):
        if valid.all():
            break
        acc = np.zeros_like(out)
        cnt = np.zeros(valid.shape, dtype=np.float32)
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            sv = np.roll(np.roll(valid, dy, axis=0), dx, axis=1)
            sr = np.roll(np.roll(out, dy, axis=0), dx, axis=1)
            if dy == -1:
                sv[-1, :] = False
            elif dy == 1:
                sv[0, :] = False
            if dx == -1:
                sv[:, -1] = False
            elif dx == 1:
                sv[:, 0] = False
            acc += sr * sv[:, :, None]
            cnt += sv.astype(np.float32)
        fill = (~valid) & (cnt > 0)
        if not fill.any():
            break
        out[fill] = acc[fill] / cnt[fill, None]
        valid[fill] = True
    return out


def smooth_islands_normal_aware(rgb, valid_mask, normals, passes=4):
    """
    严格局限于每个 UV 岛内部且尊重法线朝向的多轮 3x3 高斯平滑：
    - 每次仅采样 ±1px 内同属 valid_mask 且法线夹角 < 20°（dot > 0.94）的邻居；
    - 数学上绝不跨越任何 1px 空隙（零跨岛串色）、绝不糊掉 90° 墙角、彻底消除低频 OIDN 斑驳波动。
    """
    cur = rgb.copy()
    h, w, _ = cur.shape
    kernel = (
        (0, 0, 4.0),
        (-1, 0, 2.0), (1, 0, 2.0), (0, -1, 2.0), (0, 1, 2.0),
        (-1, -1, 1.0), (-1, 1, 1.0), (1, -1, 1.0), (1, 1, 1.0),
    )
    for _ in range(passes):
        acc = np.zeros_like(cur)
        wsum = np.zeros((h, w), dtype=np.float32)
        for dy, dx, kw in kernel:
            sv = np.roll(np.roll(valid_mask, dy, axis=0), dx, axis=1)
            sn = np.roll(np.roll(normals, dy, axis=0), dx, axis=1)
            sc = np.roll(np.roll(cur, dy, axis=0), dx, axis=1)
            if dy == -1:
                sv[-1, :] = False
            elif dy == 1:
                sv[0, :] = False
            if dx == -1:
                sv[:, -1] = False
            elif dx == 1:
                sv[:, 0] = False
            ndot = np.sum(normals * sn, axis=2)
            ok = valid_mask & sv & (ndot > 0.94)
            wt = np.where(ok, kw, 0.0).astype(np.float32)
            acc += sc * wt[:, :, None]
            wsum += wt
        upd = valid_mask & (wsum > 0.0)
        cur[upd] = acc[upd] / wsum[upd, None]
    return cur


def denoise_and_polish(raw_img, valid_mask, normal_img, normals, tag, tmp_dir, smooth_passes=4):
    """Normal 引导的 Blender 5.3 Compositor OIDN (HDR) + UV 岛隔离法线保边平滑 + 精准边缘外扩。"""
    w, h = raw_img.size
    rgba = read_rgba(raw_img)
    # 先只外扩 2px（不超过 3px 岛间距，避免跨岛串光）再喂给 OIDN，防止黑底渗入岛边缘
    pre_rgb = np.clip(rgba[:, :, :3], 0.0, 2.6)
    pre_rgb = dilate_by_mask(pre_rgb, valid_mask, steps=2)
    pre_rgba = np.ones((h, w, 4), dtype=np.float32)
    pre_rgba[:, :, :3] = pre_rgb
    raw_img.pixels.foreach_set(pre_rgba.ravel())

    den_scene = bpy.data.scenes.new(f"Denoise_{tag}")
    den_scene.render.engine = "CYCLES"
    den_scene.cycles.device = "CPU"
    den_scene.cycles.samples = 1
    den_scene.render.resolution_x = w
    den_scene.render.resolution_y = h
    den_scene.render.resolution_percentage = 100
    den_scene.render.use_compositing = True

    nt = bpy.data.node_groups.new(f"Comp_{tag}", "CompositorNodeTree")
    den_scene.compositing_node_group = nt
    nt.interface.new_socket(name="Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    n_in = nt.nodes.new("CompositorNodeImage")
    n_in.image = raw_img
    n_nrm = nt.nodes.new("CompositorNodeImage")
    n_nrm.image = normal_img
    n_den = nt.nodes.new("CompositorNodeDenoise")
    if "HDR" in n_den.inputs:
        n_den.inputs["HDR"].default_value = True
    n_out = nt.nodes.new("NodeGroupOutput")
    nt.links.new(n_in.outputs["Image"], n_den.inputs["Image"])
    if "Normal" in n_den.inputs:
        nt.links.new(n_nrm.outputs["Image"], n_den.inputs["Normal"])
    nt.links.new(n_den.outputs["Image"], n_out.inputs["Image"])

    cam_d = bpy.data.cameras.new(f"DenCam_{tag}")
    cam_o = bpy.data.objects.new(f"DenCam_{tag}", cam_d)
    den_scene.collection.objects.link(cam_o)
    den_scene.camera = cam_o

    exr_path = os.path.join(tmp_dir, f"_den_{tag}.exr")
    den_scene.render.image_settings.file_format = "OPEN_EXR"
    den_scene.render.image_settings.color_depth = "32"
    den_scene.render.filepath = exr_path
    bpy.ops.render.render(write_still=True, scene=den_scene.name)

    den_img = bpy.data.images.load(exr_path, check_existing=False)
    den_rgb = np.maximum(read_rgba(den_img)[:, :, :3], 0.0)
    bpy.data.images.remove(den_img)
    bpy.data.scenes.remove(den_scene)
    bpy.data.node_groups.remove(nt)

    # 严格岛内法线保边平滑 + 最终 6px 安全外扩（供 WebGL 双线性滤波与 mipmap 使用）
    if smooth_passes > 0:
        den_rgb = smooth_islands_normal_aware(den_rgb, valid_mask, normals, passes=smooth_passes)
    final_rgb = dilate_by_mask(den_rgb, valid_mask, steps=6)
    return final_rgb


def save_irradiance_png(rgb_linear, valid_mask, png_path, lm_range=LM_RANGE):
    """将 32-bit 线性辐照度归一化到 [0, lm_range] 并编码为标准 sRGB 8-bit PNG。"""
    h, w, _ = rgb_linear.shape
    rgb_lin = np.clip(rgb_linear / lm_range, 0.0, 1.0)
    rgb_srgb = np.where(
        rgb_lin <= 0.0031308,
        rgb_lin * 12.92,
        1.055 * np.power(np.maximum(rgb_lin, 1e-8), 1.0 / 2.4) - 0.055,
    )
    out_rgba = np.ones((h, w, 4), dtype=np.float32)
    out_rgba[:, :, :3] = np.clip(rgb_srgb, 0.0, 1.0)
    out_img = bpy.data.images.new("out_srgb", width=w, height=h, alpha=False, float_buffer=False)
    out_img.colorspace_settings.name = "Non-Color"
    out_img.pixels.foreach_set(out_rgba.ravel())
    out_img.filepath_raw = png_path
    out_img.file_format = "PNG"
    out_img.save()
    bpy.data.images.remove(out_img)
    vals = rgb_linear[valid_mask] if valid_mask.any() else rgb_linear
    p50 = float(np.percentile(vals, 50))
    p95 = float(np.percentile(vals, 95))
    p99 = float(np.percentile(vals, 99))
    print(f"[bake] saved {os.path.basename(png_path)} (valid linear p50={p50:.3f}, p95={p95:.3f}, p99={p99:.3f})", flush=True)


def build_world_sky(is_day=True):
    world = bpy.data.worlds.get("BakeWorld") or bpy.data.worlds.new("BakeWorld")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    if is_day:
        # 温和漫反射天光（无硬太阳盘！保留 Three.js 24h 动态太阳转动与硬阴影）
        # 52° 较高漫散射天穹保证南北向房间均能获得自然通透天光，且靠近窗洞处保留柔和进光衰减
        sky = nt.nodes.new("ShaderNodeTexSky")
        sky.sky_type = "MULTIPLE_SCATTERING"
        if hasattr(sky, "sun_disc"):
            sky.sun_disc = False
        if hasattr(sky, "sun_elevation"):
            sky.sun_elevation = math.radians(52.0)
        if hasattr(sky, "sun_rotation"):
            sky.sun_rotation = math.radians(150.0)
        if hasattr(sky, "air_density"):
            sky.air_density = 1.2
        if hasattr(sky, "aerosol_density"):
            sky.aerosol_density = 1.8
        if hasattr(sky, "ozone_density"):
            sky.ozone_density = 0.9
        mix = nt.nodes.new("ShaderNodeMix")
        mix.data_type = "RGBA"
        mix.blend_type = "MULTIPLY"
        mix.inputs["Factor"].default_value = 0.45
        mix.inputs["B"].default_value = (1.0, 0.92, 0.76, 1.0)
        nt.links.new(sky.outputs["Color"], mix.inputs["A"])
        nt.links.new(mix.outputs["Result"], bg.inputs["Color"])
        bg.inputs["Strength"].default_value = 2.25
    else:
        bg.inputs["Color"].default_value = (0.04, 0.06, 0.12, 1.0)
        bg.inputs["Strength"].default_value = 0.02
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])


# 室外暖灰地面底板（自然地面反弹，防止房间下半球偏暗发青）
bpy.ops.mesh.primitive_plane_add(size=120.0, location=(0, 0, -0.02))
ground_bounce = bpy.context.active_object
ground_bounce.name = "GroundBounce"
gmat = bpy.data.materials.new("GroundBounceMat")
gmat.use_nodes = True
gmat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.50, 0.46, 0.36, 1.0)
gmat.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.95
ground_bounce.data.materials.append(gmat)

# ================= 0. 1-sample 烘焙世界法线图与精确 UV 岛遮罩（耗时 < 1s） =================
t_nrm = time.time()
scene.cycles.samples = 1
scene.render.bake.margin = 0
scene.render.bake.normal_space = "OBJECT"  # IndoorShell 已执行 transform_apply，OBJECT 空间等价于世界空间
bpy.ops.object.select_all(action="DESELECT")
shell.select_set(True)
bpy.context.view_layer.objects.active = shell
img_nrm_raw = setup_bake_image_on_shell("LM_NormalRaw", LM_W, LM_H, alpha=True)
bpy.ops.object.bake(type="NORMAL")
nrm_rgba = read_rgba(img_nrm_raw)
valid_mask = nrm_rgba[:, :, 3] > 0.5
normals = np.zeros((LM_H, LM_W, 3), dtype=np.float32)
n_raw = nrm_rgba[:, :, :3] * 2.0 - 1.0
n_len = np.linalg.norm(n_raw, axis=2, keepdims=True)
normals[valid_mask] = n_raw[valid_mask] / np.maximum(n_len[valid_mask], 1e-6)

# 构造供 OIDN 使用的有符号法线图像（[-1,1] 并外扩 2px 匹配 pre_rgb）
nrm_pad = dilate_by_mask(normals, valid_mask, steps=2)
img_nrm_oidn = bpy.data.images.new("LM_NormalOIDN", width=LM_W, height=LM_H, alpha=False, float_buffer=True)
img_nrm_oidn.colorspace_settings.name = "Non-Color"
nrm_pad_rgba = np.ones((LM_H, LM_W, 4), dtype=np.float32)
nrm_pad_rgba[:, :, :3] = nrm_pad
img_nrm_oidn.pixels.foreach_set(nrm_pad_rgba.ravel())
bpy.data.images.remove(img_nrm_raw)
print(f"[bake] Normal mask baked in {time.time() - t_nrm:.2f}s (valid coverage={100.0 * valid_mask.mean():.1f}%)", flush=True)

# ================= 1. 放置全屋外窗 Cycles Sky Portals（将室内天光采样方差降低 10x+） =================
portals = []
win_json = os.path.join(in_dir, "bake_windows.json")
if os.path.exists(win_json):
    with open(win_json, "r", encoding="utf-8") as f:
        windows_data = json.load(f)
    for winfo in windows_data:
        ld = bpy.data.lights.new(name=f"Portal_{winfo['id']}", type="AREA")
        ld.shape = "RECTANGLE"
        ld.size = float(winfo["width"])
        ld.size_y = float(winfo["height"])
        ld.cycles.is_portal = True
        lo = bpy.data.objects.new(f"Portal_{winfo['id']}", ld)
        bpy.context.collection.objects.link(lo)
        px, py, pz = winfo["pos"]
        ix, iy, iz = winfo["inward"]
        # Three.js (x, y, z) -> Blender (x, -z, y)
        lo.location = (px, -pz, py)
        inward_b = Vector((ix, -iz, iy)).normalized()
        local_z = -inward_b  # Blender AREA 灯沿局部 -Z 发射/引导
        local_y = Vector((0.0, 0.0, 1.0))  # 竖直向上对应 height (size_y)
        local_x = local_y.cross(local_z).normalized()  # 水平对应 width (size)
        rot_mat = Matrix((local_x, local_y, local_z)).transposed()
        lo.rotation_euler = rot_mat.to_euler()
        portals.append(lo)
    print(f"[bake] Placed {len(portals)} Cycles Sky Portals across exterior windows & sliding doors", flush=True)

# ================= 2. 烘焙白天物理 GI Lightmap（224 spp + Sky Portals + Normal-OIDN） =================
t1 = time.time()
build_world_sky(is_day=True)
scene.cycles.samples = 224
scene.render.bake.margin = 0  # 由严格遮罩后的后处理统一外扩，杜绝跨岛渗光
bpy.ops.object.select_all(action="DESELECT")
shell.select_set(True)
bpy.context.view_layer.objects.active = shell
img_day = setup_bake_image_on_shell("LM_Day", LM_W, LM_H, alpha=True)
bpy.ops.object.bake(type="DIFFUSE")
day_rgb = denoise_and_polish(img_day, valid_mask, img_nrm_oidn, normals, "day", out_dir, smooth_passes=4)
save_irradiance_png(day_rgb, valid_mask, os.path.join(out_dir, "lm_day.png"))
print(f"[bake] Day lightmap finished in {time.time() - t1:.1f}s", flush=True)

# ================= 3. 渲染室内 360° 全景反射探针 =================
t2 = time.time()
probe_fill_data = bpy.data.lights.new(name="ProbeSoftFill", type="AREA")
probe_fill_data.shape = "RECTANGLE"
probe_fill_data.size = 2.6
probe_fill_data.size_y = 2.6
probe_fill_data.energy = 42.0
probe_fill_data.color = (1.0, 0.95, 0.88)
probe_fill_obj = bpy.data.objects.new("ProbeSoftFill", probe_fill_data)
bpy.context.collection.objects.link(probe_fill_obj)
probe_fill_obj.location = (-4.2, -3.1, 2.75)

cam_data = bpy.data.cameras.new("InteriorProbeCam")
cam_data.type = "PANO"
cam_data.panorama_type = "EQUIRECTANGULAR"
cam_obj = bpy.data.objects.new("InteriorProbeCam", cam_data)
bpy.context.collection.objects.link(cam_obj)
cam_obj.location = (-4.4, -3.0, 1.48)
cam_obj.rotation_euler = (math.pi / 2, 0.0, 0.0)
scene.camera = cam_obj
scene.render.resolution_x = 512
scene.render.resolution_y = 256
scene.render.resolution_percentage = 100
scene.cycles.samples = 64
scene.view_settings.view_transform = "AgX" if "AgX" in [i.identifier for i in scene.view_settings.bl_rna.properties["view_transform"].enum_items] else "Standard"
scene.view_settings.exposure = -0.60
scene.render.image_settings.file_format = "PNG"
scene.render.filepath = os.path.join(out_dir, "interior_env.png")
bpy.ops.render.render(write_still=True)
bpy.data.objects.remove(probe_fill_obj, do_unlink=True)
print(f"[bake] Interior IBL probe finished in {time.time() - t2:.1f}s", flush=True)

# 夜间烘焙前移除天光 Portals
for lo in portals:
    bpy.data.objects.remove(lo, do_unlink=True)
portals.clear()

# ================= 4. 烘焙夜间各房间暖光间接 Lightmap（96 spp + Normal-OIDN） =================
t3 = time.time()
build_world_sky(is_day=False)
with open(os.path.join(in_dir, "bake_lights.json"), "r", encoding="utf-8") as f:
    lights_data = json.load(f)


def add_area_light(name, pos_three, size_x, size_y, energy, color_rgb, rot_euler=(0.0, 0.0, 0.0)):
    ld = bpy.data.lights.new(name=name, type="AREA")
    ld.shape = "RECTANGLE"
    ld.size = size_x
    ld.size_y = size_y
    ld.energy = energy
    ld.color = color_rgb
    lo = bpy.data.objects.new(name, ld)
    bpy.context.collection.objects.link(lo)
    lo.location = (pos_three[0], -pos_three[2], pos_three[1])
    lo.rotation_euler = rot_euler


for l in lights_data:
    px, py, pz = l["pos"]
    room = l["room"] or ""
    if room.startswith("bath") or room == "kitchen" or room == "utility":
        col = (1.0, 0.96, 0.90)
        energy = 46.0
    elif room.startswith("hall"):
        col = (1.0, 0.91, 0.78)
        energy = 32.0
    elif room in ("living", "family"):
        col = (1.0, 0.89, 0.72)
        energy = 76.0
    else:
        col = (1.0, 0.90, 0.75)
        energy = 52.0

    add_area_light(f"N_{l['id']}", (px, py - 0.08, pz), 1.05, 1.05, energy, col)
    if l.get("cove"):
        add_area_light(
            f"Cove_{l['id']}",
            (px, py - 0.16, pz),
            2.4,
            2.4,
            energy * 0.36,
            (1.0, 0.86, 0.66),
            rot_euler=(math.pi, 0.0, 0.0),
        )
    else:
        add_area_light(
            f"SoftUp_{l['id']}",
            (px, py - 0.14, pz),
            1.4,
            1.4,
            energy * 0.15,
            col,
            rot_euler=(math.pi, 0.0, 0.0),
        )

scene.cycles.samples = 96
scene.render.bake.margin = 0
bpy.ops.object.select_all(action="DESELECT")
shell.select_set(True)
bpy.context.view_layer.objects.active = shell
img_night = setup_bake_image_on_shell("LM_Night", LM_W, LM_H, alpha=True)
bpy.ops.object.bake(type="DIFFUSE")
night_rgb = denoise_and_polish(img_night, valid_mask, img_nrm_oidn, normals, "night", out_dir, smooth_passes=3)
save_irradiance_png(night_rgb, valid_mask, os.path.join(out_dir, "lm_night.png"))
print(f"[bake] Night lightmap finished in {time.time() - t3:.1f}s (total {time.time() - t0:.1f}s)", flush=True)
