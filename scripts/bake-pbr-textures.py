#!/usr/bin/env python3
"""
Blender 5.3 Cycles (Metal GPU) 无缝 PBR+ORM 室内材质贴图生成器。
生成 5 套 512x512 无缝可平铺真实感 PBR+ORM 贴图（albedo / normal / orm）：
  1. plaster   : 手工艺术灰泥/微水泥（客厅/餐厅/起居室/门厅/走廊基础墙面）
  2. linen     : 细腻亚麻织物壁布（老人房/书房/客房）
  3. cashmere  : 柔和织锦羊绒暗纹壁布（主卧/儿童房）
  4. rug       : 现代手工羊毛编织地毯（彻底取代蓝底白圆点地毯）
  5. kitchenTile: 现代厨房暖浅岩板墙砖（告别冷灰小方格地下室感）
运行方式：
  /Applications/Blender.app/Contents/MacOS/Blender --background --python scripts/bake-pbr-textures.py -- <out_dir>
"""
import math
import os
import sys
import numpy as np
import bpy

argv = sys.argv
out_dir = argv[argv.index("--") + 1] if "--" in argv else os.path.abspath("src/assets/textures")
os.makedirs(out_dir, exist_ok=True)
SIZE = 512


def fbm_tileable(u, v, freq_x, freq_y, octaves=4, seed=1, lacunarity=2.0, gain=0.5):
    """在 4D 环面坐标上计算严格周期性无缝平滑值噪声（0~1）。"""
    rng = np.random.default_rng(seed)
    total = np.zeros_like(u, dtype=np.float32)
    amp = 1.0
    norm = 0.0
    fx, fy = float(freq_x), float(freq_y)
    for _ in range(octaves):
        gx = max(2, int(round(fx)))
        gy = max(2, int(round(fy)))
        grid = rng.random((gy, gx), dtype=np.float32)
        px = (u * gx) % gx
        py = (v * gy) % gy
        x0 = np.floor(px).astype(np.int32)
        y0 = np.floor(py).astype(np.int32)
        x1 = (x0 + 1) % gx
        y1 = (y0 + 1) % gy
        tx = px - x0
        ty = py - y0
        sx = tx * tx * (3.0 - 2.0 * tx)
        sy = ty * ty * (3.0 - 2.0 * ty)
        c00 = grid[y0, x0]
        c10 = grid[y0, x1]
        c01 = grid[y1, x0]
        c11 = grid[y1, x1]
        val = (c00 * (1 - sx) + c10 * sx) * (1 - sy) + (c01 * (1 - sx) + c11 * sx) * sy
        total += val * amp
        norm += amp
        amp *= gain
        fx *= lacunarity
        fy *= lacunarity
    return total / norm


def height_to_normal_and_ao(height, strength=2.2, ao_strength=0.45):
    """由周期性高度场生成 OpenGL 切线空间法线（R,G,B 0~1）与微尺度 AO（0~1）。"""
    # 周期性中心差分
    dx = (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)) * 0.5 * strength
    dy = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) * 0.5 * strength
    # OpenGL normal: +X right, +Y up (图像 v 向下，翻转 dy 符号对齐 Three.js OpenGL 法线)
    nx = -dx
    ny = dy
    nz = np.ones_like(height, dtype=np.float32)
    inv_len = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz + 1e-8)
    n_rgb = np.stack([nx * inv_len * 0.5 + 0.5, ny * inv_len * 0.5 + 0.5, nz * inv_len * 0.5 + 0.5], axis=-1)

    # 简易多半径局部均值做微凹陷 AO
    blur = height.copy()
    for shift in (1, 2, 4, 8):
        blur = 0.25 * (
            np.roll(blur, shift, axis=0)
            + np.roll(blur, -shift, axis=0)
            + np.roll(blur, shift, axis=1)
            + np.roll(blur, -shift, axis=1)
        )
    cavity = np.clip((blur - height) * 3.5, 0.0, 1.0)
    ao = np.clip(1.0 - cavity * ao_strength, 0.55, 1.0)
    return np.clip(n_rgb, 0.0, 1.0), ao


def save_image(path_png, rgb_float, is_srgb=True):
    """用 Blender Image API 写入无损 PNG（后续由 sharp 批量压为 WebP）。"""
    h, w, _ = rgb_float.shape
    rgba = np.ones((h, w, 4), dtype=np.float32)
    # Blender Image pixels 从底行向上存储，翻转 Y 轴以匹配标准 PNG 顶行向下
    rgba[:, :, :3] = np.clip(rgb_float[::-1, :, :], 0.0, 1.0)
    img = bpy.data.images.new("tmp_tex", width=w, height=h, alpha=False, float_buffer=False)
    img.colorspace_settings.name = "sRGB" if is_srgb else "Non-Color"
    img.pixels.foreach_set(rgba.ravel())
    img.filepath_raw = path_png
    img.file_format = "PNG"
    img.save()
    bpy.data.images.remove(img)


def write_pbr_set(name, albedo_srgb, height, roughness, metalness=None, normal_strength=2.2, ao_strength=0.42):
    sub = os.path.join(out_dir, name)
    os.makedirs(sub, exist_ok=True)
    normal_rgb, ao = height_to_normal_and_ao(height, strength=normal_strength, ao_strength=ao_strength)
    if metalness is None:
        metalness = np.zeros_like(roughness, dtype=np.float32)
    orm = np.stack([np.clip(ao, 0.0, 1.0), np.clip(roughness, 0.05, 1.0), np.clip(metalness, 0.0, 1.0)], axis=-1)
    save_image(os.path.join(sub, "albedo.png"), albedo_srgb, is_srgb=True)
    save_image(os.path.join(sub, "normal.png"), normal_rgb, is_srgb=False)
    save_image(os.path.join(sub, "orm.png"), orm, is_srgb=False)
    print(f"BAKED PBR SET: {name} -> {sub}")


ys, xs = np.mgrid[0:SIZE, 0:SIZE].astype(np.float32)
u = xs / SIZE
v = ys / SIZE

# 1. plaster：威尼斯艺术灰泥 / 微水泥（细腻手工批刀云纹 + 微砂颗粒 + 哑光光泽变化）
cloud_macro = fbm_tileable(u, v, 3, 3, octaves=4, seed=101, gain=0.55)
trowel_x = fbm_tileable(u + cloud_macro * 0.08, v, 5, 14, octaves=3, seed=102, gain=0.45)
trowel_y = fbm_tileable(u, v + cloud_macro * 0.08, 14, 5, octaves=3, seed=103, gain=0.45)
micro_grain = fbm_tileable(u, v, 64, 64, octaves=3, seed=104, gain=0.5)
plaster_h = cloud_macro * 0.35 + (trowel_x * 0.5 + trowel_y * 0.5) * 0.35 + micro_grain * 0.30
# 纯净暖象牙白基底（方便 Three.js 不同房间按 color tint 着色，零脏灰）
tone = 0.90 + (cloud_macro - 0.5) * 0.07 + (trowel_x - 0.5) * 0.03 + (micro_grain - 0.5) * 0.025
plaster_albedo = np.stack([tone, tone * 0.985, tone * 0.955], axis=-1)
plaster_rough = np.clip(0.84 + (0.5 - cloud_macro) * 0.14 + (micro_grain - 0.5) * 0.08, 0.68, 0.96)
write_pbr_set("plaster", plaster_albedo, plaster_h, plaster_rough, normal_strength=2.4, ao_strength=0.35)

# 2. linen：高端亚麻织物壁布（真实经纬交织 + 轻微纱线粗细不均 + 丝麻柔哑光）
warp_wave = np.sin(u * 2 * math.pi * 128) * 0.5 + 0.5
weft_wave = np.sin(v * 2 * math.pi * 128) * 0.5 + 0.5
slub_u = fbm_tileable(u, v, 4, 96, octaves=2, seed=201)
slub_v = fbm_tileable(u, v, 96, 4, octaves=2, seed=202)
linen_macro = fbm_tileable(u, v, 4, 4, octaves=3, seed=203)
weave = np.maximum(warp_wave * (0.72 + 0.28 * slub_v), weft_wave * (0.68 + 0.32 * slub_u))
linen_h = weave * 0.65 + (slub_u + slub_v) * 0.12 + linen_macro * 0.11
lt = 0.89 + (weave - 0.5) * 0.06 + (slub_u - 0.5) * 0.04 + (linen_macro - 0.5) * 0.04
linen_albedo = np.stack([lt, lt * 0.982, lt * 0.950], axis=-1)
linen_rough = np.clip(0.91 - (weave - 0.5) * 0.06 + (linen_macro - 0.5) * 0.05, 0.80, 0.98)
write_pbr_set("linen", linen_albedo, linen_h, linen_rough, normal_strength=3.0, ao_strength=0.45)

# 3. cashmere：细腻羊绒斜纹暗花壁布（主卧/儿童房高级柔哑光壁布，细密人字/菱格微浮雕）
diag1 = np.abs(((u + v) * 16.0) % 1.0 - 0.5) * 2.0
diag2 = np.abs(((u - v) * 16.0) % 1.0 - 0.5) * 2.0
diamond_edge = np.exp(-((np.minimum(diag1, diag2)) ** 2) / 0.008)
fine_twill = np.sin((u * 160 + v * 160) * 2 * math.pi) * 0.5 + 0.5
cash_macro = fbm_tileable(u, v, 5, 5, octaves=3, seed=301)
cash_h = fine_twill * 0.40 + diamond_edge * 0.35 + cash_macro * 0.25
ct = 0.90 - diamond_edge * 0.032 + (fine_twill - 0.5) * 0.025 + (cash_macro - 0.5) * 0.045
cash_albedo = np.stack([ct, ct * 0.985, ct * 0.962], axis=-1)
cash_rough = np.clip(0.89 + diamond_edge * 0.04 + (cash_macro - 0.5) * 0.06, 0.78, 0.97)
write_pbr_set("cashmere", cash_albedo, cash_h, cash_rough, normal_strength=2.6, ao_strength=0.38)

# 4. rug：现代北欧/意式手工羊毛圈绒地毯（彻底消灭蓝底白圆点！暖燕麦米灰 + 编织凹凸 + 柔和几何双线暗纹）
# 注意：地毯在 catalog.ts 按整块 0~1 UV 铺满，因此绘制四周留边锁边 + 内部柔和手工羊毛绒感与极简双暗线
tuft_u = np.sin(u * 2 * math.pi * 160) * 0.5 + 0.5
tuft_v = np.sin(v * 2 * math.pi * 120) * 0.5 + 0.5
wool_noise = fbm_tileable(u, v, 48, 48, octaves=4, seed=401, gain=0.58)
heather_macro = fbm_tileable(u, v, 6, 6, octaves=3, seed=402, gain=0.55)
stripe_soft = np.sin(v * 2 * math.pi * 24) * 0.5 + 0.5
# 四周极简细织框线（低对比暖咖色，绝不是大白框+大圆点）
edge_dist = np.minimum(np.minimum(u, 1.0 - u), np.minimum(v, 1.0 - v))
border_trim = np.exp(-((edge_dist - 0.055) ** 2) / (0.008 ** 2)) * 0.55
outer_hem = (edge_dist < 0.022).astype(np.float32)
# 内部极淡几何菱格暗线（手工簇绒浮雕感）
grid_u = np.abs(((u - 0.08) * 6.0) % 1.0 - 0.5)
grid_v = np.abs(((v - 0.08) * 6.0) % 1.0 - 0.5)
in_field = (edge_dist > 0.085).astype(np.float32)
subtle_line = in_field * np.maximum(
    np.exp(-((grid_u) ** 2) / (0.018 ** 2)),
    np.exp(-((grid_v) ** 2) / (0.018 ** 2)),
) * 0.28

rug_h = wool_noise * 0.50 + tuft_u * tuft_v * 0.25 + stripe_soft * 0.08 + subtle_line * 0.14 - border_trim * 0.12 - outer_hem * 0.18
# 高级暖燕麦亚麻米灰调色板 (#d7cfc2 ~ #b9ae9e)
base_r = 0.81 + (heather_macro - 0.5) * 0.09 + (wool_noise - 0.5) * 0.07 - border_trim * 0.11 - subtle_line * 0.06 - outer_hem * 0.06
base_g = 0.77 + (heather_macro - 0.5) * 0.085 + (wool_noise - 0.5) * 0.065 - border_trim * 0.115 - subtle_line * 0.062 - outer_hem * 0.065
base_b = 0.71 + (heather_macro - 0.5) * 0.08 + (wool_noise - 0.5) * 0.06 - border_trim * 0.11 - subtle_line * 0.06 - outer_hem * 0.065
rug_albedo = np.stack([base_r, base_g, base_b], axis=-1)
rug_rough = np.clip(0.95 - (wool_noise - 0.5) * 0.06, 0.88, 0.99)
write_pbr_set("rug", rug_albedo, rug_h, rug_rough, normal_strength=4.2, ao_strength=0.58)

# 5. kitchenTile：现代暖浅米白大板哑光石纹墙砖（2x4 错缝大砖，细腻石材纹理+柔和浅灰美缝，彻底告别灰暗小方格）
cols, rows = 2, 4
row_idx = np.floor(v * rows)
u_shift = (u * cols + (row_idx % 2) * 0.5) % cols
v_tile = (v * rows) % 1.0
u_tile = u_shift % 1.0
grout_w = 0.014
is_grout = ((u_tile < grout_w) | (u_tile > 1.0 - grout_w) | (v_tile < grout_w * 1.4) | (v_tile > 1.0 - grout_w * 1.4)).astype(np.float32)
# 砖块间极轻微自然色差
tile_id_x = np.floor(u_shift).astype(np.int32)
tile_id_y = row_idx.astype(np.int32)
tile_hash = np.sin(tile_id_x * 12.9898 + tile_id_y * 78.233) * 43758.5453
tile_var = (tile_hash - np.floor(tile_hash) - 0.5) * 0.028
stone_vein = fbm_tileable(u, v, 4, 6, octaves=4, seed=501, gain=0.55)
stone_micro = fbm_tileable(u, v, 40, 40, octaves=3, seed=502)
kt_h = (1.0 - is_grout) * (0.78 + stone_vein * 0.14 + stone_micro * 0.08) + is_grout * 0.22
kt_base = 0.88 + tile_var + (stone_vein - 0.5) * 0.065 + (stone_micro - 0.5) * 0.02
kt_r = kt_base * (1.0 - is_grout) + 0.72 * is_grout
kt_g = (kt_base * 0.985) * (1.0 - is_grout) + 0.70 * is_grout
kt_b = (kt_base * 0.955) * (1.0 - is_grout) + 0.67 * is_grout
kt_albedo = np.stack([kt_r, kt_g, kt_b], axis=-1)
kt_rough = np.clip((0.46 + (0.5 - stone_vein) * 0.14 + stone_micro * 0.08) * (1.0 - is_grout) + 0.92 * is_grout, 0.34, 0.96)
write_pbr_set("kitchenTile", kt_albedo, kt_h, kt_rough, normal_strength=3.2, ao_strength=0.45)

print("ALL 5 PBR SETS GENERATED SUCCESSFULLY.")
