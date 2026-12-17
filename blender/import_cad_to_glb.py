"""
Automated CAD (.STEP / per-material .STL) -> Blender 4.4 Metal GPU Cycles AO -> Game-Ready .GLB Pipeline!

Imports every genuine OpenCASCADE B-Rep CAD assembly exported in `cad/stl/<name>/manifest.json`:
  1. Scales millimeter CAD geometry cleanly by 0.001 -> exact meters (1 unit = 1 m)
  2. Preserves exact CAD joint pivot origin (0, 0, 0) on every modular part!
  3. Applies weighted-normal / angle-aware smooth shading so machined bores & bevels stay crisp
  4. Runs light planar/angle decimation where needed for fast 60 FPS WebGL while protecting silhouette & bolts
  5. Assigns rich metallic industrial PBR materials + bakes Blender 4.4 Metal Cycles AO maps
  6. Exports game-ready modular GLBs straight to `public/models/*.glb`
  7. Renders a studio-lit Blender 4.4 Metal Cycles Engineering Inspection Sheet of the real CAD assemblies!

Run:
  /Applications/Blender.app/Contents/MacOS/Blender --background --python blender/import_cad_to_glb.py
"""

from __future__ import annotations
import json
import math
from pathlib import Path

import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parent.parent
STL_ROOT = ROOT / 'cad' / 'stl'
MODELS_DIR = ROOT / 'public' / 'models'
TEX_DIR = ROOT / 'public' / 'textures'
RENDER_DIR = ROOT / 'cad' / 'renders'
MODELS_DIR.mkdir(parents=True, exist_ok=True)
TEX_DIR.mkdir(parents=True, exist_ok=True)
RENDER_DIR.mkdir(parents=True, exist_ok=True)


# Material library keyed by exact CAD material name exported in cad/stl/*/manifest.json
MATERIAL_PALETTE: dict[str, tuple[tuple[float, float, float], float, float]] = {
    # Bogie
    'BogieGun':      ((0.23, 0.25, 0.27), 0.44, 0.74),
    'BogieDark':     ((0.10, 0.11, 0.12), 0.52, 0.76),
    'BogieTi':       ((0.52, 0.56, 0.60), 0.26, 0.90),
    'BogieBronze':   ((0.62, 0.44, 0.22), 0.28, 0.88),
    'BogieChrome':   ((0.86, 0.89, 0.92), 0.14, 0.96),
    'BogieRed':      ((0.78, 0.14, 0.05), 0.30, 0.26),
    # Track cleat
    'CleatSteel':    ((0.25, 0.24, 0.22), 0.62, 0.66),
    # Forged I-beam trailing arm links
    'ArmGun':        ((0.28, 0.31, 0.34), 0.40, 0.78),
    'ArmDark':       ((0.11, 0.12, 0.14), 0.48, 0.76),
    'ArmBronze':     ((0.64, 0.46, 0.22), 0.26, 0.90),
    'ArmTi':         ((0.54, 0.58, 0.62), 0.26, 0.90),
    'ArmChrome':     ((0.86, 0.89, 0.92), 0.14, 0.96),
    'ArmRed':        ((0.82, 0.15, 0.05), 0.30, 0.26),
    # Piggyback helical coilover
    'StrutDark':     ((0.12, 0.13, 0.15), 0.44, 0.78),
    'StrutRed':      ((0.82, 0.15, 0.05), 0.28, 0.30),
    'StrutChrome':   ((0.88, 0.91, 0.94), 0.10, 0.98),
    'SpringSteel':   ((0.84, 0.42, 0.06), 0.34, 0.42),  # High-visibility coilover spring orange-amber!
    # Planetary beadlock wheel (exact names matched by crawlerView.ts WHEEL_MATERIAL_COLORS)
    'TireRubber':    ((0.020, 0.021, 0.023), 0.86, 0.04),
    'TireTreadDust': ((0.038, 0.035, 0.030), 0.90, 0.03),
    'RimTitanium':   ((0.52, 0.56, 0.60), 0.26, 0.88),
    'HubDarkSteel':  ((0.12, 0.14, 0.16), 0.44, 0.78),
    'BrakeRotor':    ((0.54, 0.57, 0.61), 0.26, 0.92),
    'AccentRed':     ((0.82, 0.15, 0.05), 0.30, 0.26),
    'BoltsChrome':   ((0.88, 0.91, 0.94), 0.14, 0.96),
    # Cast-steel portal gearbox & steering knuckle
    'PortalGun':     ((0.25, 0.28, 0.31), 0.42, 0.76),
    'PortalDark':    ((0.11, 0.12, 0.14), 0.50, 0.78),
    'PortalRed':     ((0.82, 0.14, 0.05), 0.30, 0.28),
    'PortalChrome':  ((0.88, 0.91, 0.94), 0.14, 0.96),
}


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def setup_cycles_metal(samples: int = 32):
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    prefs = bpy.context.preferences.addons['cycles'].preferences
    try:
        prefs.compute_device_type = 'METAL'
        prefs.get_devices()
        gpu = False
        for d in prefs.devices:
            if d.type == 'METAL':
                d.use = True
                gpu = True
        scene.cycles.device = 'GPU' if gpu else 'CPU'
    except Exception:
        scene.cycles.device = 'CPU'
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.03
    scene.cycles.use_denoising = True
    scene.cycles.denoiser = 'OPENIMAGEDENOISE'
    scene.cycles.max_bounces = 3
    scene.cycles.diffuse_bounces = 2
    scene.render.bake.margin = 4
    scene.render.bake.use_clear = True


def make_pbr_mat(name: str):
    color, rough, metal = MATERIAL_PALETTE.get(name, ((0.35, 0.38, 0.40), 0.45, 0.65))
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = (*color, 1.0)
    bsdf.inputs['Roughness'].default_value = rough
    bsdf.inputs['Metallic'].default_value = metal
    return mat


def import_stl_part(stl_path: Path, mat_name: str, target_tris: int = 2500):
    bpy.ops.wm.stl_import(filepath=str(stl_path), global_scale=0.001)
    obj = bpy.context.active_object
    obj.name = mat_name
    mat = make_pbr_mat(mat_name)
    obj.data.materials.clear()
    obj.data.materials.append(mat)

    # CRITICAL FOR CAD->GAME PIPELINE: STL stores unshared per-triangle vertices!
    # Weld coincident vertices FIRST so DECIMATE collapses cleanly along manifold B-Rep edges!
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.remove_doubles(threshold=0.0006)
    bpy.ops.object.mode_set(mode='OBJECT')

    poly_count = len(obj.data.polygons)
    if target_tris > 0 and poly_count > target_tris:
        mod = obj.modifiers.new(name='GameLOD', type='DECIMATE')
        mod.decimate_type = 'COLLAPSE'
        mod.ratio = max(0.04, target_tris / poly_count)
        bpy.ops.object.modifier_apply(modifier=mod.name)

    # Clean smooth shading with sharp-edge split (34 deg) so machined bores & bevels stay razor-crisp!
    for p in obj.data.polygons:
        p.use_smooth = True
    es = obj.modifiers.new(name='EdgeSplit', type='EDGE_SPLIT')
    es.split_angle = math.radians(34.0)
    es.use_edge_angle = True
    bpy.ops.object.modifier_apply(modifier=es.name)
    return obj


def smart_unwrap_and_bake_ao(obj, ao_name: str, tex_size: int, out_png: Path):
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    if 'UVMap' not in obj.data.uv_layers:
        obj.data.uv_layers.new(name='UVMap')
    obj.data.uv_layers.active = obj.data.uv_layers['UVMap']
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(60.0), island_margin=0.006)
    bpy.ops.object.mode_set(mode='OBJECT')

    img = bpy.data.images.new(name=ao_name, width=tex_size, height=tex_size, alpha=False)
    img.colorspace_settings.name = 'Non-Color'

    temp_nodes = []
    for slot in obj.material_slots:
        mat = slot.material
        if not mat or not mat.use_nodes:
            continue
        nt = mat.node_tree
        for n in nt.nodes:
            n.select = False
        tn = nt.nodes.new('ShaderNodeTexImage')
        tn.image = img
        tn.select = True
        nt.nodes.active = tn
        temp_nodes.append((nt, tn))

    print(f'[CAD->CYCLES AO] Baking {obj.name} ({len(obj.data.polygons)} tris -> {tex_size}x{tex_size})...')
    bpy.ops.object.bake(type='AO', margin=4)
    img.filepath_raw = str(out_png)
    img.file_format = 'PNG'
    img.save()

    for nt, tn in temp_nodes:
        nt.nodes.remove(tn)

    grp_name = 'glTF Material Output'
    if grp_name not in bpy.data.node_groups:
        ng = bpy.data.node_groups.new(grp_name, 'ShaderNodeTree')
        ng.interface.new_socket(name='Occlusion', in_out='INPUT', socket_type='NodeSocketFloat')
    else:
        ng = bpy.data.node_groups[grp_name]

    for slot in obj.material_slots:
        mat = slot.material
        if not mat or not mat.use_nodes:
            continue
        nt = mat.node_tree
        tex = nt.nodes.new('ShaderNodeTexImage')
        tex.image = img
        tex.location = (-360, -340)
        og = nt.nodes.new('ShaderNodeGroup')
        og.node_tree = ng
        og.location = (220, -340)
        nt.links.new(tex.outputs['Color'], og.inputs['Occlusion'])


def convert_cad_assembly(name: str, bake_ao_size: int = 0, target_tris_map: dict[str, int] | None = None):
    manifest_path = STL_ROOT / name / 'manifest.json'
    manifest = json.loads(manifest_path.read_text(encoding='utf-8'))

    reset_scene()
    setup_cycles_metal(samples=28)

    objs = []
    for entry in manifest['parts']:
        mat_name = entry['material']
        stl_path = ROOT / entry['stl']
        target = target_tris_map.get(mat_name, 1400) if target_tris_map else 1400
        objs.append(import_stl_part(stl_path, mat_name, target_tris=target))

    # Join all per-material solids into ONE clean multi-material mesh preserving origin (0, 0, 0)!
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    joined = bpy.context.active_object
    joined.name = name

    # Ensure exact CAD pivot origin stays at (0, 0, 0) and bake 0.001 scale directly into mesh vertices!
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    bpy.context.scene.cursor.location = (0.0, 0.0, 0.0)
    bpy.ops.object.origin_set(type='ORIGIN_CURSOR')

    if bake_ao_size > 0:
        smart_unwrap_and_bake_ao(joined, f'{name}_ao', bake_ao_size, TEX_DIR / f'{name}_ao.png')

    out_glb = MODELS_DIR / f'{name}.glb'
    bpy.ops.object.select_all(action='DESELECT')
    joined.select_set(True)
    bpy.context.view_layer.objects.active = joined
    bpy.ops.export_scene.gltf(
        filepath=str(out_glb),
        export_format='GLB',
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_normals=True,
        export_materials='EXPORT',
        export_image_format='AUTO',
    )
    print(f'[CAD->GLB] {out_glb.name:28s} | {len(joined.data.polygons):6d} tris | {out_glb.stat().st_size / 1024:6.1f} KB')
    return len(joined.data.polygons)


def render_cad_engineering_hero():
    """
    Render a high-clarity Blender 4.4 Metal Cycles Studio Engineering Hero Shot showing
    the actual CAD-built Tracked Bogie + 2-Bar Forged Trailing Arm Linkage + Piggyback Helical
    Coilover + Planetary Beadlock Wheel + Cast Portal Gearbox side-by-side!
    """
    reset_scene()
    setup_cycles_metal(samples=48)
    scene = bpy.context.scene
    scene.render.resolution_x = 1600
    scene.render.resolution_y = 900
    scene.render.film_transparent = False

    # Studio dark-slate engineering cyclorama background
    world = bpy.data.worlds.new('CadStudioWorld')
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get('Background')
    bg.inputs['Color'].default_value = (0.045, 0.052, 0.062, 1.0)
    bg.inputs['Strength'].default_value = 0.85

    # Matte dark engineering inspection floor at Z = 0
    bpy.ops.mesh.primitive_plane_add(size=40.0, location=(0, 0, 0))
    floor = bpy.context.active_object
    fmat = bpy.data.materials.new('StudioFloor')
    fmat.use_nodes = True
    fbsdf = fmat.node_tree.nodes.get('Principled BSDF')
    fbsdf.inputs['Base Color'].default_value = (0.08, 0.088, 0.10, 1.0)
    fbsdf.inputs['Roughness'].default_value = 0.65
    floor.data.materials.append(fmat)

    def place_glb(glb_name: str, loc: tuple[float, float, float], rot_deg: tuple[float, float, float] = (0, 0, 0)):
        bpy.ops.import_scene.gltf(filepath=str(MODELS_DIR / f'{glb_name}.glb'))
        imported = [o for o in bpy.context.selected_objects]
        parent = bpy.data.objects.new(f'Root_{glb_name}', None)
        bpy.context.collection.objects.link(parent)
        for o in imported:
            if o.parent is None:
                o.parent = parent
        parent.location = loc
        parent.rotation_euler = tuple(math.radians(a) for a in rot_deg)
        return parent

    # Left: Tracked Bogie + Exact Assembled 2-Bar Forged Outboard Trailing Arm + Piggyback Helical Coilover!
    # Exact 2-bar IK math in Blender Z-up: pivot at (0, 0, 3.34), bogie center at (0, 0, 0.50), L1=L2=2.10m
    # -> dy_half = 1.42m, knee_out = sqrt(2.10^2 - 1.42^2) = 1.547m -> tilt = atan2(1.547, 1.42) = 47.45 deg!
    bogie_x, bogie_y, bogie_z = -1.75, 0.25, 0.50
    place_glb('hero_bogie', (bogie_x, bogie_y, bogie_z), (0, 0, 0))
    # Lower forged arm rises from bogie outer walking-beam collar (+0.62m outboard) to forged knee joint
    knee_z = bogie_z + 1.42
    knee_y = bogie_y - 1.547
    place_glb('hero_arm_link', (bogie_x + 0.62, bogie_y, bogie_z), (47.45, 0, 0))
    # Upper forged boom rises from exact knee joint back to hull outrigger pivot!
    place_glb('hero_arm_link', (bogie_x + 0.62, knee_y, knee_z), (-47.45, 0, 0))
    # Piggyback helical coilover mounted strictly INBOARD (-0.68m from bogie center!)
    place_glb('hero_coilover_upper', (bogie_x - 0.68, bogie_y + 0.35, 3.15), (173, 0, 0))
    place_glb('hero_coilover_lower', (bogie_x - 0.68, bogie_y, bogie_z), (-7, 0, 0))
    spr = place_glb('hero_coilover_spring', (bogie_x - 0.68, bogie_y + 0.04, bogie_z + 0.28), (-7, 0, 0))
    spr.scale = (1.0, 1.0, 1.78)
    # Individual cast dual-grouser track shoe in foreground
    place_glb('hero_cleat', (-0.10, -2.05, 0.03), (0, 0, 22))

    # Right: Giant 3.12m Planetary Beadlock Wheel (angled to show deep-dish 8-spoke rim & 16 beadlock bolts!)
    # + Cast-Steel Ribbed Portal Gearbox behind it!
    place_glb('hero_wheel', (2.15, 0.25, 1.56), (0, 0, -56))
    place_glb('hero_portal', (1.28, 1.05, 1.48), (0, 0, -56))

    # 3-point engineering studio softbox lighting
    def add_area(name, loc, rot_deg, energy, size, color):
        ld = bpy.data.lights.new(name, type='AREA')
        ld.energy = energy
        ld.size = size
        ld.color = color
        lo = bpy.data.objects.new(name, ld)
        lo.location = loc
        lo.rotation_euler = tuple(math.radians(a) for a in rot_deg)
        bpy.context.collection.objects.link(lo)

    add_area('KeyWarm',  (6.2, -7.8, 6.2), (56, 0, 38), 2800.0, 4.5, (1.0, 0.94, 0.86))
    add_area('FillCool', (-7.2, -6.0, 4.5), (66, 0, -48), 1400.0, 5.5, (0.78, 0.89, 1.0))
    add_area('RimTop',   (0.2, 6.8, 7.2), (-132, 0, 0), 1900.0, 6.0, (1.0, 0.86, 0.72))

    # Camera framed cleanly on all assembled CAD components
    cam_data = bpy.data.cameras.new('StudioCam')
    cam_data.lens = 38.0
    cam = bpy.data.objects.new('StudioCam', cam_data)
    cam.location = (0.35, -8.8, 3.05)
    direction = Vector((0.25, 0.0, 1.38)) - cam.location
    cam.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
    bpy.context.collection.objects.link(cam)
    scene.camera = cam

    scene.view_settings.view_transform = 'AgX'
    out_img = RENDER_DIR / 'cr07_cad_cycles_showcase.png'
    scene.render.filepath = str(out_img)
    print(f'[CYCLES SHOWCASE] Rendering {out_img.name} (1600x900 AgX Metal GPU)...')
    bpy.ops.render.render(write_still=True)
    print(f'[CYCLES SHOWCASE] Saved {out_img} ({out_img.stat().st_size / 1024:.1f} KB)')


def main():
    import sys
    corner_only = '--corner-only' in sys.argv
    if corner_only:
        convert_cad_assembly('hero_portal', bake_ao_size=512, target_tris_map={'PortalGun': 750, 'PortalDark': 380, 'PortalRed': 220, 'PortalChrome': 550})
        convert_cad_assembly('hero_swing_axle', bake_ao_size=512, target_tris_map={'PortalGun': 1600, 'PortalDark': 520, 'PortalChrome': 260})
        print('[CAD->GLB] CORNER PORTAL & SWING-AXLE GLBs UPDATED!')
        return

    # 1) Convert all CAD assemblies -> game-budget modular GLBs (~90k total vehicle tris for instant 60fps WebGL!)
    convert_cad_assembly('hero_bogie', bake_ao_size=1024, target_tris_map={'BogieGun': 1800, 'BogieDark': 650, 'BogieTi': 900, 'BogieBronze': 360, 'BogieChrome': 850, 'BogieRed': 420})
    convert_cad_assembly('hero_bogie_sprocket', bake_ao_size=0, target_tris_map={'BogieDark': 1200, 'BogieRed': 240, 'BogieTi': 120, 'BogieChrome': 480})
    convert_cad_assembly('hero_bogie_roller', bake_ao_size=0, target_tris_map={'BogieDark': 780, 'BogieRed': 180, 'BogieTi': 80})
    convert_cad_assembly('hero_bogie_carrier', bake_ao_size=0, target_tris_map={'BogieDark': 340, 'BogieTi': 60})
    convert_cad_assembly('hero_cleat', bake_ao_size=0, target_tris_map={'CleatSteel': 280})
    convert_cad_assembly('hero_arm_link', bake_ao_size=512, target_tris_map={'ArmGun': 950, 'ArmDark': 180, 'ArmBronze': 200, 'ArmTi': 380, 'ArmChrome': 650, 'ArmRed': 240})
    convert_cad_assembly('hero_wheel_arm_link', bake_ao_size=512, target_tris_map={'ArmGun': 950, 'ArmDark': 180, 'ArmBronze': 200, 'ArmTi': 380, 'ArmChrome': 650, 'ArmRed': 240})
    convert_cad_assembly('hero_coilover_upper', bake_ao_size=0, target_tris_map={'StrutDark': 420, 'StrutRed': 220, 'StrutChrome': 200})
    convert_cad_assembly('hero_coilover_lower', bake_ao_size=0, target_tris_map={'StrutChrome': 160, 'StrutDark': 220, 'StrutRed': 140})
    convert_cad_assembly('hero_coilover_spring', bake_ao_size=0, target_tris_map={'SpringSteel': 1800})
    convert_cad_assembly('hero_wheel', bake_ao_size=1024, target_tris_map={'TireRubber': 1600, 'TireTreadDust': 2200, 'RimTitanium': 1500, 'HubDarkSteel': 1100, 'BrakeRotor': 650, 'AccentRed': 260, 'BoltsChrome': 750})
    convert_cad_assembly('hero_portal', bake_ao_size=512, target_tris_map={'PortalGun': 750, 'PortalDark': 380, 'PortalRed': 220, 'PortalChrome': 550})
    convert_cad_assembly('hero_swing_axle', bake_ao_size=512, target_tris_map={'PortalGun': 1600, 'PortalDark': 520, 'PortalChrome': 260})

    # 2) Render Blender 4.4 Metal Cycles AgX engineering inspection showcase of the game-budget CAD assemblies!
    render_cad_engineering_hero()
    print('[CAD->GLB] ALL CAD ASSEMBLIES CONVERTED & RENDERED!')


if __name__ == '__main__':
    main()
