#!/usr/bin/env python3
"""
Blender 5.3 批量精建写实硬装与家具 GLB 生成脚本。
全部以 Three.js Y-up 语义（+X 右, +Y 上底面贴地 y=0, +Z 前）构建，导出为标准 glTF/GLB（Y-up）。
生成 14 款模型，覆盖全屋所有残余程序方块硬装与家具：
  1. wardrobe_master.glb      主卧 1.8m 三门现代衣柜（含长虹玻璃展示门与隐形通高拉手）
  2. wardrobe_double.glb      1.6m 双门现代衣柜（老人房 / 客卧复用）
  3. nightstand_modern.glb    0.46m 现代橡木双抽圆腿岩板床头柜（全屋 5 处复用）
  4. vanity_dresser.glb       主卧 1.0m 一体落地镜实木梳妆台（消除悬空镜片）
  5. tv_partition_living.glb  客厅 2.4m 岩板 + 胡桃木立体竖格栅电视隔断墙
  6. kitchen_counter_east.glb 厨房东侧 3.1m 无拉手哑光烤漆橱柜 + 岩板台面挡水条
  7. kitchen_counter_north.glb 厨房北侧 1.1m 不锈钢下沉水槽 + 鹅颈龙头备餐柜
  8. kitchen_upper_cabinet.glb 厨房 2.6m 无拉手吊柜 + 胡桃木开放格 + 底灯槽
  9. cooktop_modern.glb       黑晶玻璃双头嵌入式燃气灶（铸铁锅架 + 黄铜火盖 + 旋钮）
 10. range_hood_modern.glb    现代 T 型拉丝深灰欧式油烟机（带玻璃触控面板与滤油网）
 11. office_chair_modern.glb  人体工学弧面网布办公椅（五星脚 + 滚轮 + 扶手）
 12. shoe_cabinet_bench.glb   玄关悬空鞋柜 + 适老皮质软包换鞋凳一体柜
 13. desk_lamp_modern.glb     现代陶瓷底座拉丝黄铜柔光台灯（全屋 4 处复用）
 14. laundry_sink_modern.glb  设备间悬空陶瓷洗衣池柜 + 鹅颈龙头
"""
import math
import os
import sys
import bpy
import bmesh
from mathutils import Matrix, Vector

argv = sys.argv
out_dir = argv[argv.index("--") + 1] if "--" in argv else os.path.abspath("src/assets/models")
os.makedirs(out_dir, exist_ok=True)


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0


def make_mat(name, color, roughness=0.55, metallic=0.0, coat=0.0, alpha=1.0, emission=None, emission_strength=0.0):
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = bpy.data.materials.new(name=name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (color[0], color[1], color[2], 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if "Coat Weight" in bsdf.inputs and coat > 0:
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = 0.08
    if alpha < 0.999:
        bsdf.inputs["Alpha"].default_value = alpha
        m.blend_method = "BLEND" if hasattr(m, "blend_method") else "HASHED"
    if emission is not None and emission_strength > 0:
        bsdf.inputs["Emission Color"].default_value = (emission[0], emission[1], emission[2], 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return m


def palette():
    return {
        "cream_matte": make_mat("Cabinet_CreamMatte", (0.87, 0.84, 0.79), roughness=0.58, coat=0.06),
        "warm_white": make_mat("Cabinet_WarmWhite", (0.91, 0.89, 0.85), roughness=0.48, coat=0.10),
        "oak": make_mat("Wood_WarmOak", (0.58, 0.42, 0.27), roughness=0.54),
        "walnut": make_mat("Wood_Walnut", (0.28, 0.17, 0.10), roughness=0.48),
        "stone_top": make_mat("Stone_LightSintered", (0.84, 0.82, 0.79), roughness=0.26, coat=0.18),
        "stone_dark": make_mat("Stone_DarkMarble", (0.22, 0.21, 0.21), roughness=0.22, coat=0.25),
        "brass": make_mat("Metal_BrushedBrass", (0.76, 0.61, 0.34), roughness=0.28, metallic=0.92),
        "dark_metal": make_mat("Metal_Charcoal", (0.14, 0.15, 0.17), roughness=0.36, metallic=0.82),
        "steel": make_mat("Metal_BrushedSteel", (0.68, 0.70, 0.72), roughness=0.28, metallic=0.90),
        "chrome": make_mat("Metal_Chrome", (0.85, 0.87, 0.89), roughness=0.10, metallic=0.98),
        "black_glass": make_mat("Glass_BlackCrystal", (0.04, 0.045, 0.055), roughness=0.06, metallic=0.08, coat=0.9),
        "fluted_glass": make_mat("Glass_FlutedTint", (0.36, 0.32, 0.28), roughness=0.22, metallic=0.05, alpha=0.48),
        "mirror": make_mat("Glass_Mirror", (0.88, 0.90, 0.92), roughness=0.03, metallic=0.98),
        "ceramic": make_mat("Ceramic_Gloss", (0.94, 0.93, 0.91), roughness=0.14, coat=0.45),
        "leather_tan": make_mat("Leather_WarmTan", (0.44, 0.29, 0.19), roughness=0.52),
        "mesh_grey": make_mat("Fabric_MeshCharcoal", (0.19, 0.21, 0.24), roughness=0.86),
        "fabric_cushion": make_mat("Fabric_WarmOat", (0.76, 0.72, 0.66), roughness=0.88),
        "shade_linen": make_mat("Fabric_LampShade", (0.93, 0.89, 0.81), roughness=0.84, emission=(1.0, 0.88, 0.68), emission_strength=0.18),
        "led_warm": make_mat("LED_UnderCabinet", (1.0, 0.91, 0.76), roughness=0.3, emission=(1.0, 0.88, 0.66), emission_strength=1.4),
        "touch_led": make_mat("LED_TouchPanel", (0.72, 0.86, 1.0), roughness=0.2, emission=(0.55, 0.82, 1.0), emission_strength=1.1),
    }


def add_box(w, h, d, cx, y0, cz, mat, bevel=0.004, segs=2, rot_x=0.0, rot_y=0.0, rot_z=0.0, name="part"):
    """在 Three.js (x, y_bottom, z_front) 坐标创建带微倒角的立方体。"""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=(w, d, h), verts=bm.verts)
    if bevel > 0 and min(w, h, d) > bevel * 2.4:
        bmesh.ops.bevel(
            bm,
            geom=list(bm.edges),
            offset=bevel,
            offset_type="OFFSET",
            segments=segs,
            profile=0.5,
            affect="EDGES",
        )
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    # Three.js (cx, y0 + h/2, cz) -> Blender (cx, -cz, y0 + h/2)
    obj.location = (cx, -cz, y0 + h * 0.5)
    obj.rotation_euler = (rot_x, rot_z, rot_y)
    obj.data.materials.append(mat)
    for poly in obj.data.polygons:
        poly.use_smooth = bevel > 0.005
    return obj


def add_cyl(r_top, r_bot, h, cx, y0, cz, mat, segs=18, rot_x=0.0, rot_y=0.0, rot_z=0.0, name="cyl"):
    """在 Three.js (x, y_bottom, z_front) 创建圆柱/圆台。"""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=segs,
        radius1=r_bot,
        radius2=r_top,
        depth=h,
    )
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.location = (cx, -cz, y0 + h * 0.5)
    obj.rotation_euler = (rot_x, rot_z, rot_y)
    obj.data.materials.append(mat)
    for poly in obj.data.polygons:
        poly.use_smooth = True
    return obj


def add_tube_curve(points_three, radius, mat, segs=12, name="tube"):
    """按 Three.js (x, y, z) 折点列表生成光滑圆管（水龙头、椅腿、扶手等）。"""
    curve_data = bpy.data.curves.new(name, type="CURVE")
    curve_data.dimensions = "3D"
    curve_data.bevel_depth = radius
    curve_data.bevel_resolution = max(2, segs // 4)
    curve_data.use_fill_caps = True
    spline = curve_data.splines.new("POLY")
    spline.points.add(len(points_three) - 1)
    for i, (x, y, z) in enumerate(points_three):
        spline.points[i].co = (x, -z, y, 1.0)
    obj = bpy.data.objects.new(name, curve_data)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.convert(target="MESH")
    obj = bpy.context.active_object
    obj.data.materials.append(mat)
    for poly in obj.data.polygons:
        poly.use_smooth = True
    obj.select_set(False)
    return obj


def finalize_and_export(filename, snap_bottom_zero=True):
    """按材质合批、贴底校正 y=0、导出 GLB。"""
    objs = [o for o in bpy.context.collection.objects if o.type == "MESH"]
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # 验证并贴齐底面 min_z (即 Three.js min_y) = 0
    if snap_bottom_zero:
        min_z = min((o.matrix_world @ Vector(c)).z for o in objs for c in o.bound_box)
        if abs(min_z) > 1e-5:
            for o in objs:
                o.location.z -= min_z
            bpy.ops.object.transform_apply(location=True, rotation=False, scale=False)

    # 按材质合并为精简网格组，大幅降低 draw call 与文件体积
    by_mat = {}
    for o in objs:
        key = o.data.materials[0].name if o.data.materials else "default"
        by_mat.setdefault(key, []).append(o)
    for key, group in by_mat.items():
        if len(group) > 1:
            bpy.ops.object.select_all(action="DESELECT")
            for g in group:
                g.select_set(True)
            bpy.context.view_layer.objects.active = group[0]
            bpy.ops.object.join()
            bpy.context.active_object.name = key

    filepath = os.path.join(out_dir, filename)
    bpy.ops.export_scene.gltf(
        filepath=filepath,
        export_format="GLB",
        export_yup=True,
        export_normals=True,
        export_materials="EXPORT",
        export_texcoords=True,
    )
    print(f"EXPORTED {filename} ({os.path.getsize(filepath)/1024:.1f} KB)")


# ================= 1. 主卧 1.8m 三门现代衣柜 =================
def build_wardrobe(filename, W=1.80, H=2.20, D=0.58, doors=3, glass_first=True):
    reset_scene()
    P = palette()
    kick_h = 0.08
    top_trim = 0.032
    side_t = 0.024
    body_d = D - 0.024
    body_h = H - kick_h - top_trim
    # 退进踢脚线底座（深胡桃阴影感）
    add_box(W - 0.03, kick_h, body_d - 0.04, 0, 0, -0.02, P["walnut"], bevel=0.002)
    # 主柜框体（左右侧板、顶板、底板、背板）
    add_box(W, top_trim, D, 0, H - top_trim, 0, P["oak"], bevel=0.004)
    add_box(W, 0.024, body_d, 0, kick_h, -0.012, P["oak"], bevel=0.003)
    add_box(side_t, body_h, body_d, -W / 2 + side_t / 2, kick_h, -0.012, P["oak"], bevel=0.003)
    add_box(side_t, body_h, body_d, W / 2 - side_t / 2, kick_h, -0.012, P["oak"], bevel=0.003)
    add_box(W - side_t * 2, body_h, 0.02, 0, kick_h, -D / 2 + 0.01, P["walnut"], bevel=0.0)

    # 门板（真实 5mm 门缝 + 门内收口阴影 + 通高香槟金拉手）
    gap = 0.006
    inner_w = W - side_t * 2
    door_w = (inner_w - gap * (doors + 1)) / doors
    door_h = body_h - 0.014
    door_z = D / 2 - 0.012
    for i in range(doors):
        dx = -inner_w / 2 + gap + door_w * (i + 0.5) + gap * i
        if glass_first and i == 0:
            # 玻璃展示门：深胡桃背板隔层 + 四周深灰细铝框 + 半透长虹茶玻
            for sy in (kick_h + 0.42, kick_h + 0.86, kick_h + 1.32, kick_h + 1.72):
                add_box(door_w - 0.02, 0.02, body_d - 0.08, dx, sy, -0.02, P["oak"], bevel=0.002)
                # 隔层底暖白灯带点缀
                add_box(door_w - 0.06, 0.008, 0.012, dx, sy - 0.008, body_d / 2 - 0.10, P["led_warm"], bevel=0.0)
            # 铝框四边
            ft = 0.026
            add_box(door_w, ft, 0.024, dx, kick_h + 0.007, door_z, P["dark_metal"], bevel=0.002)
            add_box(door_w, ft, 0.024, dx, kick_h + 0.007 + door_h - ft, door_z, P["dark_metal"], bevel=0.002)
            add_box(ft, door_h, 0.024, dx - door_w / 2 + ft / 2, kick_h + 0.007, door_z, P["dark_metal"], bevel=0.002)
            add_box(ft, door_h, 0.024, dx + door_w / 2 - ft / 2, kick_h + 0.007, door_z, P["dark_metal"], bevel=0.002)
            add_box(door_w - ft * 2, door_h - ft * 2, 0.008, dx, kick_h + 0.007 + ft, door_z, P["fluted_glass"], bevel=0.0)
            # 细长金属拉手
            add_box(0.014, 0.62, 0.022, dx + door_w / 2 - 0.036, kick_h + 0.72, door_z + 0.018, P["brass"], bevel=0.003)
        else:
            # 哑光奶油白门板（带柔和 5mm 圆角倒角 + 细中腰分缝凹槽）
            add_box(door_w, door_h, 0.022, dx, kick_h + 0.007, door_z, P["cream_matte"], bevel=0.004)
            # 门侧通高嵌入式香槟金细拉手
            side = -1 if (i == doors - 1 and doors == 2) or (i == 2) else 1
            hx = dx + side * (door_w / 2 - 0.042)
            add_box(0.015, 0.78, 0.024, hx, kick_h + 0.62, door_z + 0.016, P["brass"], bevel=0.003)
    finalize_and_export(filename)


# ================= 3. 现代橡木双抽圆腿岩板床头柜 =================
def build_nightstand():
    reset_scene()
    P = palette()
    W, H, D = 0.45, 0.50, 0.40
    leg_h = 0.13
    top_t = 0.022
    box_h = H - leg_h - top_t
    # 四条微斜实木锥形细腿
    for sx in (-1, 1):
        for sz in (-1, 1):
            add_cyl(0.016, 0.011, leg_h + 0.01, sx * (W / 2 - 0.05), 0, sz * (D / 2 - 0.05), P["walnut"], segs=12)
    # 柜体主体（圆润橡木外框）
    add_box(W, box_h, D - 0.02, 0, leg_h, -0.01, P["oak"], bevel=0.008, segs=3)
    # 双层抽屉面板 + 底部斜切拉槽 + 香槟金细拉手
    dw = W - 0.036
    dh = (box_h - 0.036) / 2
    for row in range(2):
        dy = leg_h + 0.014 + row * (dh + 0.008)
        add_box(dw, dh, 0.022, 0, dy, D / 2 - 0.011, P["cream_matte"], bevel=0.005)
        add_box(0.11, 0.012, 0.018, 0, dy + dh * 0.55, D / 2 + 0.008, P["brass"], bevel=0.003)
    # 顶面圆角浅灰岩板（严格到 y=0.500）
    add_box(W + 0.008, top_t, D + 0.008, 0, H - top_t, 0, P["stone_top"], bevel=0.006, segs=3)
    finalize_and_export("nightstand_modern.glb")


# ================= 4. 主卧 1.0m 一体落地圆弧镜梳妆台 =================
def build_vanity_dresser():
    reset_scene()
    P = palette()
    W, H_table, D = 1.00, 0.75, 0.44
    # 细黑金金属腿架 + 横撑
    leg_h = 0.56
    for sx in (-1, 1):
        for sz in (-1, 1):
            add_cyl(0.014, 0.011, leg_h, sx * (W / 2 - 0.06), 0, sz * (D / 2 - 0.05), P["dark_metal"], segs=12)
            add_cyl(0.012, 0.011, 0.06, sx * (W / 2 - 0.06), 0, sz * (D / 2 - 0.05), P["brass"], segs=12)
        add_box(0.018, 0.018, D - 0.12, sx * (W / 2 - 0.06), 0.16, 0, P["dark_metal"], bevel=0.002)
    add_box(W - 0.12, 0.018, 0.018, 0, 0.16, -D / 2 + 0.06, P["dark_metal"], bevel=0.002)
    # 桌面抽屉箱体（高 16cm + 岩板台面 2.4cm）
    box_h = 0.165
    add_box(W, box_h, D - 0.018, 0, leg_h, -0.009, P["oak"], bevel=0.008, segs=3)
    # 两个弧角奶油白抽屉面 + 香槟金长拉手
    dw = (W - 0.048) / 2
    for sx in (-1, 1):
        dx = sx * (dw / 2 + 0.006)
        add_box(dw, box_h - 0.024, 0.020, dx, leg_h + 0.012, D / 2 - 0.01, P["cream_matte"], bevel=0.005)
        add_box(0.14, 0.012, 0.018, dx, leg_h + box_h * 0.52, D / 2 + 0.008, P["brass"], bevel=0.003)
    add_box(W + 0.01, 0.025, D + 0.01, 0, H_table - 0.025, 0, P["stone_top"], bevel=0.006, segs=3)
    # 落在台面上的实木梳妆盒 + 一体支架拱形梳妆镜（彻底消灭悬空镜！）
    add_box(0.30, 0.08, 0.14, 0.30, H_table, -0.10, P["oak"], bevel=0.005)
    # 镜子底座立柱（稳稳立在台面后部）
    mz = -D / 2 + 0.06
    add_box(0.46, 0.024, 0.09, -0.06, H_table, mz, P["oak"], bevel=0.004)
    for sx in (-0.18, 0.18):
        add_cyl(0.012, 0.012, 0.18, -0.06 + sx, H_table + 0.01, mz, P["brass"], segs=10)
    # 椭圆形 / 圆角香槟金框镜子（宽 0.56m, 高 0.66m, 顶部到 y = 1.54m）
    mw, mh = 0.56, 0.66
    my0 = H_table + 0.13
    add_box(mw, mh, 0.028, -0.06, my0, mz, P["brass"], bevel=0.012, segs=3)
    add_box(mw - 0.036, mh - 0.036, 0.012, -0.06, my0 + 0.018, mz + 0.012, P["mirror"], bevel=0.004)
    # 镜后柔和背光环
    add_box(mw - 0.08, mh - 0.08, 0.008, -0.06, my0 + 0.04, mz - 0.015, P["led_warm"], bevel=0.0)
    finalize_and_export("vanity_dresser.glb")


# ================= 5. 客厅 2.4m 岩板+胡桃木立体竖格栅电视背景隔断 =================
def build_tv_partition():
    reset_scene()
    P = palette()
    # 坐标严格与原 tvPartition 对齐：X=厚(0.40m), Z=长(2.40m), 电视挂在 -X 侧, 玄关挂画在 +X 侧
    # 1. 底部悬浮感深灰金属底座（高 7cm 内缩）
    add_box(0.32, 0.07, 2.24, 0, 0, 0, P["dark_metal"], bevel=0.003)
    # 2. 低矮胡桃木圆角电视地柜（高 44cm, 顶面配 2.8cm 浅灰岩板至 y=0.538m）
    add_box(0.38, 0.44, 2.38, 0, 0.07, 0, P["walnut"], bevel=0.008, segs=3)
    # 客厅侧（-X）4 扇错缝斜切无拉手抽屉面 + 中部镂空机顶盒格
    for i in range(4):
        cz = -0.88 + i * 0.586
        add_box(0.022, 0.24, 0.56, -0.19, 0.10, cz, P["cream_matte"], bevel=0.004)
        add_box(0.016, 0.014, 0.16, -0.202, 0.26, cz, P["brass"], bevel=0.003)
    # 客厅侧地柜上方开放影音槽（带微光灯条）
    add_box(0.04, 0.12, 2.28, -0.175, 0.36, 0, P["dark_metal"], bevel=0.002)
    add_box(0.012, 0.010, 2.18, -0.18, 0.47, 0, P["led_warm"], bevel=0.0)
    add_box(0.40, 0.028, 2.40, 0, 0.51, 0, P["stone_top"], bevel=0.006, segs=3)
    # 3. 上部隔断墙主体（位于 x = +0.135, 厚 0.12m, Z=2.36m, H=1.62m -> 总高 2.16m）
    px = 0.135
    wall_y0 = 0.538
    wall_h = 1.62
    # 深炭黑金属包边外框
    add_box(0.115, wall_h, 2.36, px, wall_y0, 0, P["dark_metal"], bevel=0.004)
    # 中央大幅暖白哑光岩板电视背板（面向客厅 -X 承托电视）
    add_box(0.024, wall_h - 0.06, 1.54, px - 0.056, wall_y0 + 0.03, 0, P["stone_top"], bevel=0.005)
    # 岩板两侧各 8 根立体胡桃木竖向格栅条（客厅侧 -X）
    for side in (-1, 1):
        for k in range(7):
            gz = side * (0.82 + k * 0.052)
            add_box(0.032, wall_h - 0.04, 0.028, px - 0.055, wall_y0 + 0.02, gz, P["walnut"], bevel=0.004)
        # 岩板与格栅交界细香槟金嵌条
        add_box(0.028, wall_h - 0.06, 0.012, px - 0.058, wall_y0 + 0.03, side * 0.785, P["brass"], bevel=0.002)
    # 玄关侧（+X）：温润橡木装饰护墙板 + 两侧精致立体竖格栅（干净衬托挂画）
    add_box(0.020, wall_h - 0.04, 1.64, px + 0.056, wall_y0 + 0.02, 0, P["oak"], bevel=0.004)
    for side in (-1, 1):
        for k in range(6):
            gz = side * (0.86 + k * 0.052)
            add_box(0.026, wall_h - 0.04, 0.026, px + 0.056, wall_y0 + 0.02, gz, P["walnut"], bevel=0.003)
    # 顶帽香槟金收边压条
    add_box(0.135, 0.024, 2.38, px, wall_y0 + wall_h, 0, P["brass"], bevel=0.004)
    finalize_and_export("tv_partition_living.glb")


# ================= 6. 厨房东侧 3.1m 无拉手整体橱柜（严格高 0.900m） =================
def build_kitchen_counter_east():
    reset_scene()
    P = palette()
    W, H, D = 3.10, 0.90, 0.60
    kick_h = 0.09
    top_t = 0.038
    body_h = H - kick_h - top_t
    # 退进深灰铝踢脚线
    add_box(W - 0.04, kick_h, D - 0.08, 0, 0, -0.04, P["dark_metal"], bevel=0.002)
    # 柜体主体
    add_box(W, body_h, D - 0.024, 0, kick_h, -0.012, P["warm_white"], bevel=0.003)
    # 顶部隐形 Gola 黑色内凹拉手槽（贯穿全长，极简现代高定橱柜特征）
    add_box(W - 0.01, 0.036, 0.035, 0, kick_h + body_h - 0.036, D / 2 - 0.022, P["dark_metal"], bevel=0.002)
    # 5 组模块门板/抽屉（带真实 5mm 门缝）
    doors = 5
    gap = 0.006
    dw = (W - gap * (doors + 1)) / doors
    front_h = body_h - 0.042
    fz = D / 2 - 0.011
    for i in range(doors):
        dx = -W / 2 + gap + dw * (i + 0.5) + gap * i
        if i in (1, 3):
            # 抽屉组：上浅抽 + 下双深锅篮抽，带隐形黑拉手条
            h1, h2 = front_h * 0.28, front_h * 0.34
            h3 = front_h - h1 - h2 - 0.014
            add_box(dw, h3, 0.022, dx, kick_h + 0.004, fz, P["cream_matte"], bevel=0.004)
            add_box(dw, h2, 0.022, dx, kick_h + 0.004 + h3 + 0.007, fz, P["cream_matte"], bevel=0.004)
            add_box(dw, h1, 0.022, dx, kick_h + 0.004 + h3 + h2 + 0.014, fz, P["cream_matte"], bevel=0.004)
        else:
            add_box(dw, front_h, 0.022, dx, kick_h + 0.004, fz, P["cream_matte"], bevel=0.004)
    # 3.8cm 厚浅灰石纹岩板台面（严格顶面 y = 0.900） + 后缘 3.5cm 精致低挡水条
    add_box(W + 0.02, top_t, D + 0.02, 0, H - top_t, 0.005, P["stone_top"], bevel=0.005, segs=3)
    add_box(W + 0.02, 0.035, 0.022, 0, H - 0.002, -D / 2 + 0.008, P["stone_top"], bevel=0.003)
    finalize_and_export("kitchen_counter_east.glb")


# ================= 7. 厨房北侧 1.1m 水槽备餐柜（严格台面高 0.860m） =================
def build_kitchen_counter_north():
    reset_scene()
    P = palette()
    W, H, D = 1.10, 0.86, 0.60
    kick_h = 0.09
    top_t = 0.036
    body_h = H - kick_h - top_t
    add_box(W - 0.04, kick_h, D - 0.08, 0, 0, -0.04, P["dark_metal"], bevel=0.002)
    add_box(W, body_h, D - 0.024, 0, kick_h, -0.012, P["warm_white"], bevel=0.003)
    add_box(W - 0.01, 0.034, 0.035, 0, kick_h + body_h - 0.034, D / 2 - 0.022, P["dark_metal"], bevel=0.002)
    gap = 0.006
    dw = (W - gap * 3) / 2
    for i in range(2):
        dx = -W / 2 + gap + dw * (i + 0.5) + gap * i
        add_box(dw, body_h - 0.04, 0.022, dx, kick_h + 0.004, D / 2 - 0.011, P["cream_matte"], bevel=0.004)
    # 岩板台面（严格 y = 0.860，右侧留给汤锅，左侧嵌不锈钢大单槽；鹅颈龙头作为独立模块摆在水槽后缘）
    add_box(W + 0.02, top_t, D + 0.02, 0, H - top_t, 0.005, P["stone_top"], bevel=0.005, segs=3)
    add_box(W + 0.02, 0.035, 0.02, 0, H - 0.002, -D / 2 + 0.008, P["stone_top"], bevel=0.003)
    sx = -0.25
    add_box(0.46, 0.008, 0.38, sx, H, 0.02, P["steel"], bevel=0.002)
    add_box(0.40, 0.005, 0.32, sx, H + 0.004, 0.02, P["dark_metal"], bevel=0.001)
    finalize_and_export("kitchen_counter_north.glb")


# ================= 7b. 厨房高弯鹅颈龙头（独立台面件，避免抬高北侧橱柜 AABB 与右侧汤锅重叠） =================
def build_kitchen_faucet():
    reset_scene()
    P = palette()
    add_cyl(0.024, 0.028, 0.045, 0, 0, 0, P["chrome"], segs=14)
    add_tube_curve(
        [
            (0, 0.03, 0),
            (0, 0.24, 0),
            (0, 0.30, 0.04),
            (0, 0.31, 0.12),
            (0, 0.27, 0.17),
            (0, 0.20, 0.18),
        ],
        radius=0.011,
        mat=P["chrome"],
        segs=12,
    )
    add_cyl(0.008, 0.008, 0.07, 0.045, 0.055, 0, P["chrome"], segs=8, rot_z=math.pi / 2)
    finalize_and_export("kitchen_faucet.glb")


# ================= 8. 厨房 2.6m 吊柜（含开放格与底部灯带） =================
def build_kitchen_upper_cabinet():
    reset_scene()
    P = palette()
    W, H, D = 2.60, 0.70, 0.35
    # 主体箱体（保留底面严格 y = 0 以便挂载在 y = 1.60）
    add_box(W, H, D - 0.022, 0, 0, -0.011, P["warm_white"], bevel=0.003)
    # 中间 4 扇奶油白无拉手下挂门板（底部比柜身多下垂 1.2cm 作隐形扣手）
    side_open_w = 0.34
    mid_w = W - side_open_w * 2
    doors = 4
    gap = 0.006
    dw = (mid_w - gap * (doors + 1)) / doors
    for i in range(doors):
        dx = -mid_w / 2 + gap + dw * (i + 0.5) + gap * i
        add_box(dw, H - 0.006, 0.022, dx, 0.003, D / 2 - 0.011, P["cream_matte"], bevel=0.004)
    # 左右两侧暖胡桃木开放展示格（打破长条白盒单调感）
    for sx in (-1, 1):
        ox = sx * (W / 2 - side_open_w / 2)
        add_box(side_open_w - 0.01, H - 0.02, D - 0.02, ox, 0.01, 0, P["walnut"], bevel=0.003)
        add_box(side_open_w - 0.04, 0.022, D - 0.03, ox, H * 0.48, 0.005, P["oak"], bevel=0.002)
    # 柜底内嵌暖白线型橱柜灯带
    add_box(mid_w - 0.08, 0.010, 0.022, 0, 0.0, 0.04, P["led_warm"], bevel=0.0)
    finalize_and_export("kitchen_upper_cabinet.glb")


# ================= 9. 黑晶玻璃嵌入式双头燃气灶 =================
def build_cooktop():
    reset_scene()
    P = palette()
    W, D = 0.72, 0.44
    # 黑晶钢化玻璃圆角面板 + 细金属倒角包边
    add_box(W, 0.018, D, 0, 0, 0, P["dark_metal"], bevel=0.005, segs=2)
    add_box(W - 0.014, 0.014, D - 0.014, 0, 0.012, 0, P["black_glass"], bevel=0.004, segs=2)
    # 两个炉头：盛液盘 + 黄铜双环火盖 + 四爪铸铁防滑锅架 + 前置旋钮
    for sx in (-0.185, 0.185):
        add_cyl(0.095, 0.105, 0.008, sx, 0.024, -0.02, P["dark_metal"], segs=20)
        add_cyl(0.052, 0.056, 0.016, sx, 0.030, -0.02, P["brass"], segs=20)
        add_cyl(0.022, 0.024, 0.018, sx, 0.032, -0.02, P["brass"], segs=16)
        # 四爪铸铁锅支架
        for ang in (0, math.pi / 2, math.pi / 4, -math.pi / 4):
            add_box(0.21, 0.014, 0.014, sx, 0.038, -0.02, P["dark_metal"], bevel=0.002, rot_y=ang)
        # 前置拉丝金属控制旋钮
        add_cyl(0.020, 0.022, 0.022, sx, 0.024, 0.165, P["steel"], segs=16)
        add_box(0.006, 0.010, 0.020, sx, 0.042, 0.165, P["dark_metal"], bevel=0.001)
    finalize_and_export("cooktop_modern.glb")


# ================= 10. 现代 T 型欧式油烟机（严格按原朝向：X=厚0.50靠+X东墙, Z=宽0.70, H=0.95） =================
def build_range_hood():
    reset_scene()
    P = palette()
    # 底部扁平现代吸风罩（高 8cm, 顶斜收口至 16cm），靠 +X 贴东墙
    add_box(0.48, 0.075, 0.72, 0, 0, 0, P["dark_metal"], bevel=0.005, segs=2)
    # 面向厨房（-X）的黑色钢化玻璃触控面与微光触控指示点
    add_box(0.014, 0.064, 0.68, -0.242, 0.006, 0, P["black_glass"], bevel=0.002)
    for kz in (-0.11, -0.055, 0.0, 0.055, 0.11):
        add_box(0.006, 0.012, 0.018, -0.250, 0.032, kz, P["touch_led"], bevel=0.0)
    # 底部双块拉丝不锈钢滤油格栅 + 2 盏暖白照明灯
    for fz in (-0.17, 0.17):
        add_box(0.32, 0.010, 0.28, -0.02, -0.002, fz, P["steel"], bevel=0.002)
    for lz in (-0.24, 0.24):
        add_cyl(0.024, 0.024, 0.008, 0.14, -0.002, lz, P["led_warm"], segs=12)
    # 吸风罩上方斜收过渡梯台 + 竖向拉丝深灰烟道（总高 0.95m）
    add_box(0.36, 0.09, 0.56, 0.05, 0.075, 0, P["dark_metal"], bevel=0.006)
    add_box(0.24, 0.785, 0.30, 0.12, 0.165, 0, P["steel"], bevel=0.004)
    finalize_and_export("range_hood_modern.glb")


# ================= 11. 现代人体工学网布办公椅 =================
def build_office_chair():
    reset_scene()
    P = palette()
    # 五星金属底座 + 5 个万向双轮 + 中心气压棒
    hub_y = 0.09
    add_cyl(0.036, 0.042, 0.07, 0, 0.06, 0, P["dark_metal"], segs=16)
    add_cyl(0.024, 0.028, 0.31, 0, 0.11, 0, P["chrome"], segs=16)
    for i in range(5):
        ang = i * (2 * math.pi / 5) + math.pi / 5
        ex, ez = math.sin(ang) * 0.26, math.cos(ang) * 0.26
        add_tube_curve([(0, hub_y, 0), (ex * 0.6, hub_y - 0.015, ez * 0.6), (ex, 0.055, ez)], 0.014, P["dark_metal"], segs=10)
        add_cyl(0.026, 0.026, 0.042, ex, 0.002, ez, P["dark_metal"], segs=12, rot_z=math.pi / 2, rot_y=ang)
    # 坐垫托盘 + 圆润厚实坐垫（y = 0.43 ~ 0.50）
    add_box(0.26, 0.04, 0.26, 0, 0.39, 0, P["dark_metal"], bevel=0.005)
    add_box(0.46, 0.072, 0.45, 0, 0.43, 0.02, P["fabric_cushion"], bevel=0.026, segs=3)
    # 两侧一体流畅金属弧形扶手
    for sx in (-1, 1):
        add_tube_curve(
            [
                (sx * 0.22, 0.44, 0.02),
                (sx * 0.26, 0.46, 0.02),
                (sx * 0.26, 0.63, 0.02),
                (sx * 0.26, 0.64, 0.14),
                (sx * 0.26, 0.64, -0.14),
            ],
            radius=0.013,
            mat=P["dark_metal"],
            segs=10,
        )
        add_box(0.052, 0.022, 0.26, sx * 0.26, 0.642, 0.0, P["mesh_grey"], bevel=0.008)
    # 后倾人体工学靠背支架 + 弧形网布靠背 + 腰靠横托（总高 0.94m）
    add_tube_curve([(0, 0.41, -0.06), (0, 0.42, -0.22), (0, 0.56, -0.25), (0, 0.72, -0.27)], 0.018, P["dark_metal"], segs=10)
    add_box(0.43, 0.40, 0.036, 0, 0.52, -0.23, P["dark_metal"], bevel=0.014, segs=3, rot_x=-0.10)
    add_box(0.38, 0.35, 0.024, 0, 0.545, -0.215, P["mesh_grey"], bevel=0.008, segs=2, rot_x=-0.10)
    # 独立弧形腰枕
    add_box(0.32, 0.09, 0.035, 0, 0.57, -0.195, P["fabric_cushion"], bevel=0.014, segs=3)
    finalize_and_export("office_chair_modern.glb")


# ================= 12. 玄关悬空鞋柜 + 适老皮质软包换鞋凳 =================
def build_shoe_cabinet_bench():
    reset_scene()
    P = palette()
    W, H, D = 1.20, 1.00, 0.36
    # 整体细金属腿架（底留 12cm 拖鞋常换区，适老实用）
    leg_h = 0.12
    for lx in (-W / 2 + 0.05, 0.12, W / 2 - 0.05):
        for sz in (-1, 1):
            add_cyl(0.013, 0.011, leg_h, lx, 0, sz * (D / 2 - 0.045), P["dark_metal"], segs=10)
    # 左侧 0.72m 双门鞋柜（x ∈ [-0.60, +0.12], 高 1.00m）
    cw = 0.72
    cx = -W / 2 + cw / 2
    add_box(cw, H - leg_h - 0.025, D - 0.02, cx, leg_h, -0.01, P["oak"], bevel=0.005)
    add_box(cw + 0.01, 0.025, D + 0.008, cx, H - 0.025, 0, P["stone_top"], bevel=0.005)
    for i in range(2):
        dw = (cw - 0.022) / 2
        dx = cx + (i - 0.5) * (dw + 0.006)
        add_box(dw, H - leg_h - 0.055, 0.02, dx, leg_h + 0.015, D / 2 - 0.01, P["cream_matte"], bevel=0.004)
        add_box(0.014, 0.18, 0.018, dx + (0.04 if i == 0 else -0.04), leg_h + 0.52, D / 2 + 0.008, P["brass"], bevel=0.003)
    # 右侧 0.48m 适老换鞋凳（坐高 45cm，带暖棕皮质软包坐垫 + 下部木格栅鞋架 + 背部格栅靠背）
    bw = W - cw
    bx = W / 2 - bw / 2
    add_box(bw, 0.25, D - 0.02, bx, leg_h, 0, P["oak"], bevel=0.005)
    add_box(bw - 0.04, 0.18, D - 0.05, bx, leg_h + 0.03, 0.01, P["walnut"], bevel=0.002)
    # 8cm 厚圆润暖棕皮革软包坐垫（座面高 0.45m）
    add_box(bw - 0.01, 0.08, D - 0.01, bx, leg_h + 0.25, 0, P["leather_tan"], bevel=0.024, segs=3)
    # 换鞋凳后侧局部木格栅护墙背板 + 两个金属挂钩
    add_box(bw, H - leg_h - 0.25, 0.028, bx, leg_h + 0.25, -D / 2 + 0.014, P["walnut"], bevel=0.003)
    for gx in (-0.12, 0.12):
        add_cyl(0.014, 0.014, 0.036, bx + gx, 0.84, -D / 2 + 0.04, P["brass"], segs=10, rot_x=math.pi / 2)
    finalize_and_export("shoe_cabinet_bench.glb")


# ================= 13. 现代陶瓷拉丝黄铜柔光台灯 =================
def build_desk_lamp():
    reset_scene()
    P = palette()
    # 哑光暖白陶瓷圆润底座 + 黄铜细杆 + 上收下展亚麻织物灯罩
    add_cyl(0.052, 0.072, 0.032, 0, 0, 0, P["stone_dark"], segs=22)
    add_cyl(0.042, 0.068, 0.135, 0, 0.03, 0, P["ceramic"], segs=22)
    add_cyl(0.010, 0.012, 0.14, 0, 0.155, 0, P["brass"], segs=14)
    # 柔和锥筒亚麻织物灯罩（高 0.16m, 顶部到 0.42m）
    add_cyl(0.085, 0.125, 0.165, 0, 0.245, 0, P["shade_linen"], segs=24)
    add_cyl(0.018, 0.018, 0.012, 0, 0.408, 0, P["brass"], segs=12)
    finalize_and_export("desk_lamp_modern.glb")


# ================= 14. 设备间现代陶瓷洗衣池柜 =================
def build_laundry_sink():
    reset_scene()
    P = palette()
    W, H, D = 0.90, 0.86, 0.55
    leg_h = 0.12
    for sx in (-1, 1):
        for sz in (-1, 1):
            add_cyl(0.016, 0.014, leg_h, sx * (W / 2 - 0.06), 0, sz * (D / 2 - 0.06), P["dark_metal"], segs=10)
    # 防水柜体 + 双门 + 拉手
    body_h = 0.58
    add_box(W, body_h, D - 0.02, 0, leg_h, -0.01, P["warm_white"], bevel=0.004)
    dw = (W - 0.024) / 2
    for i in range(2):
        dx = (i - 0.5) * (dw + 0.008)
        add_box(dw, body_h - 0.028, 0.022, dx, leg_h + 0.014, D / 2 - 0.01, P["cream_matte"], bevel=0.004)
        add_box(0.10, 0.012, 0.018, dx, leg_h + body_h - 0.06, D / 2 + 0.008, P["dark_metal"], bevel=0.002)
    # 顶部厚实陶瓷一体搓衣槽台盆（y = 0.70 ~ 0.86）
    basin_h = H - leg_h - body_h
    add_box(W + 0.02, basin_h, D + 0.02, 0, leg_h + body_h, 0, P["ceramic"], bevel=0.012, segs=3)
    # 槽腔视觉微凹面 + 搓衣板肋条
    add_box(W - 0.14, 0.01, D - 0.16, 0, H - 0.006, 0.02, P["stone_top"], bevel=0.002)
    for k in range(5):
        add_box(0.28, 0.008, 0.022, 0.18, H + 0.002, -0.10 + k * 0.06, P["ceramic"], bevel=0.003)
    # 镀铬高弯水龙头
    add_cyl(0.020, 0.024, 0.04, -0.16, H, -D / 2 + 0.07, P["chrome"], segs=12)
    add_tube_curve(
        [
            (-0.16, H + 0.02, -D / 2 + 0.07),
            (-0.16, H + 0.21, -D / 2 + 0.07),
            (-0.16, H + 0.26, -D / 2 + 0.13),
            (-0.16, H + 0.22, -D / 2 + 0.21),
        ],
        radius=0.010,
        mat=P["chrome"],
        segs=10,
    )
    finalize_and_export("laundry_sink_modern.glb")


# ================= 15. 儿童房圆角实木软包收纳玩具箱（替换单调绿色方块） =================
def build_toy_chest():
    reset_scene()
    P = palette()
    sage_cushion = make_mat("SageCushion", (0.50, 0.62, 0.52), roughness=0.90)
    W, H, D = 0.72, 0.44, 0.45
    leg_h = 0.085
    # 四条微外撇圆锥暖橡木短腿（底面严格 y = 0）
    for sx in (-1, 1):
        for sz in (-1, 1):
            add_cyl(0.019, 0.013, leg_h, sx * (W / 2 - 0.065), 0, sz * (D / 2 - 0.055), P["oak"], segs=14)
    # 圆润暖橡木箱体 + 前面双格护板与安全扣手凹槽
    body_h = 0.275
    add_box(W, body_h, D, 0, leg_h, 0, P["oak"], bevel=0.014, segs=3)
    # 正面暖白圆角嵌板 + 居中防夹手弧形扣手槽 + 底部装饰横条
    add_box(W - 0.07, body_h - 0.075, 0.016, 0, leg_h + 0.035, D / 2 + 0.002, P["cream_matte"], bevel=0.006, segs=2)
    add_box(0.18, 0.032, 0.016, 0, leg_h + body_h - 0.052, D / 2 + 0.006, P["walnut"], bevel=0.008, segs=2)
    # 两侧隐形提手凹饰
    for sx in (-1, 1):
        add_box(0.014, 0.03, 0.14, sx * (W / 2 + 0.002), leg_h + body_h - 0.07, 0, P["walnut"], bevel=0.006)
    # 顶部厚实鼠尾草绿软包坐垫盖（微凸盖沿 + 四角大倒角防磕碰，可坐可收纳）
    lid_y = leg_h + body_h + 0.002
    add_box(W + 0.025, 0.076, D + 0.025, 0, lid_y, 0, sage_cushion, bevel=0.024, segs=4)
    # 盖子下沿暖木收边滚条
    add_box(W + 0.012, 0.014, D + 0.012, 0, lid_y - 0.004, 0, P["oak"], bevel=0.004)
    finalize_and_export("toy_chest_modern.glb")


if __name__ == "__main__":
    build_wardrobe("wardrobe_master.glb", W=1.80, H=2.20, D=0.58, doors=3, glass_first=True)
    build_wardrobe("wardrobe_double.glb", W=1.60, H=2.10, D=0.55, doors=2, glass_first=False)
    build_nightstand()
    build_vanity_dresser()
    build_tv_partition()
    build_kitchen_counter_east()
    build_kitchen_counter_north()
    build_kitchen_faucet()
    build_kitchen_upper_cabinet()
    build_cooktop()
    build_range_hood()
    build_office_chair()
    build_shoe_cabinet_bench()
    build_desk_lamp()
    build_laundry_sink()
    build_toy_chest()
    print("ALL 15 FURNITURE GLBS BUILT.")
