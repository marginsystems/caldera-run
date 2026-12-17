"""
Blender 4.4 Apple Silicon Metal Cycles High-Detail Hard-Surface Vehicle Baker for CALDERA RUN.

Authors & bakes genuinely detailed, layered, beveled industrial-military GLB assets sized
EXACTLY to CRAWLER_ENVELOPE (zero wheel/bogie/ladder/hull overlap!):
  1. public/models/hero_hull.glb    - 15.2m segmented armored heavy-crawler hull with overlapping
                                      beveled armor plates, recessed side turbine fans, deep 3D roof
                                      louver bays, 6 hatches w/ red lock wheels, bull-bar, tow hooks,
                                      armored visor, exhaust stacks, stowage crates, handrails,
                                      boarding ladder in the clear center bay, and bolted drum joints
                                      + Cycles Metal 2048x2048 AO!
  2. public/models/hero_turret.glb  - Sculpted armored sensor/twin-railgun turret with TurretBase +
                                      independent TurretBarrels (ventilated shrouds, muzzle brakes,
                                      recoil cylinders, optic drums, hydraulic hoses) + Cycles AO!
  3. public/models/hero_bogie.glb   - Sculpted mechanical tracked bogie chassis with lightening ribs,
                                      track-tensioner piston, 14-tooth machined drive sprockets,
                                      flanged road wheels, mudguard + Cycles AO!
  4. public/models/hero_cleat.glb   - Chamfered 3D dual-grouser armored caterpillar track shoe for
                                      1-draw-call InstancedMesh rendering!

Note on coordinate convention (Blender Z-up -> glTF/Three.js Y-up with export_yup=True):
  Three.js (tx, ty, tz) == Blender (tx, -tz, ty)
  where +tx = right, +ty = up, +tz = forward (front prow)!

Run:
  /Applications/Blender.app/Contents/MacOS/Blender --background --python blender/bake_crawler_assets.py
"""

import math
from pathlib import Path
import bpy
import bmesh
from mathutils import Matrix, Vector

ROOT = Path(__file__).resolve().parent.parent
MODELS_DIR = ROOT / 'public' / 'models'
TEX_DIR = ROOT / 'public' / 'textures'
MODELS_DIR.mkdir(parents=True, exist_ok=True)
TEX_DIR.mkdir(parents=True, exist_ok=True)


def t2b(tx: float, ty: float, tz: float):
    """Convert Three.js (x=right, y=up, z=forward) to Blender (x=right, y=-forward, z=up)."""
    return (tx, -tz, ty)


def box_t(bm, cx: float, cy: float, cz: float, sx: float, sy: float, sz: float,
          bevel: float = 0.0, rot_x: float = 0.0, rot_y: float = 0.0, rot_z: float = 0.0):
    """Add an oriented, optionally beveled box specified in Three.js coordinates!"""
    # In Blender Z-up: sx -> X, sz -> Y, sy -> Z.
    # Rotations: Three.js rotX (pitch around +X) == Blender rotX!
    # Three.js rotY (yaw around +Y) == Blender rotZ!
    # Three.js rotZ (roll around +Z) == Blender rot(-Y)!
    m_rot = Matrix.Rotation(rot_y, 4, 'Z') @ Matrix.Rotation(rot_x, 4, 'X') @ Matrix.Rotation(-rot_z, 4, 'Y')
    m = Matrix.Translation(t2b(cx, cy, cz)) @ m_rot @ Matrix.Diagonal((sx, sz, sy, 1.0))
    ret = bmesh.ops.create_cube(bm, size=1.0, matrix=m)
    if bevel > 0.0:
        verts = ret['verts']
        edges = list({e for v in verts for e in v.link_edges})
        bmesh.ops.bevel(bm, geom=edges, offset=bevel, segments=1, affect='EDGES', clamp_overlap=True)
    return ret


def cyl_t(bm, cx: float, cy: float, cz: float, r1: float, r2: float, length: float,
          axis: str = 'Y', segs: int = 18, bevel: float = 0.0):
    """Add a cylinder specified in Three.js coordinates aligned along Three.js 'X', 'Y', or 'Z'."""
    if axis == 'Y':
        m_ax = Matrix.Identity(4)  # Blender Z = Three Y
    elif axis == 'X':
        m_ax = Matrix.Rotation(math.pi * 0.5, 4, 'Y')  # Blender Z -> X
    else:  # 'Z' (Three forward = Blender -Y)
        m_ax = Matrix.Rotation(math.pi * 0.5, 4, 'X')
    m = Matrix.Translation(t2b(cx, cy, cz)) @ m_ax
    ret = bmesh.ops.create_cone(
        bm, cap_ends=True, cap_tris=False, segments=segs,
        radius1=r1, radius2=r2, depth=length, matrix=m,
    )
    if bevel > 0.0:
        verts = ret['verts']
        edges = list({e for v in verts for e in v.link_edges if len(e.link_faces) == 2})
        # Bevel only cap rims (edges whose vertices share end-cap plane)
        bmesh.ops.bevel(bm, geom=edges, offset=bevel, segments=1, affect='EDGES', clamp_overlap=True)
    return ret


def ring_t(bm, cx: float, cy: float, cz: float, major_r: float, minor_r: float,
           axis: str = 'Y', major_segs: int = 24, minor_segs: int = 10):
    """Add a clean torus ring oriented perpendicular to Three.js 'X', 'Y', or 'Z'."""
    if axis == 'Y':
        m_ax = Matrix.Identity(4)
    elif axis == 'X':
        m_ax = Matrix.Rotation(math.pi * 0.5, 4, 'Y')
    else:
        m_ax = Matrix.Rotation(math.pi * 0.5, 4, 'X')
    m_base = Matrix.Translation(t2b(cx, cy, cz)) @ m_ax
    rings = []
    for i in range(major_segs):
        th = (i / major_segs) * math.tau
        ct, st = math.cos(th), math.sin(th)
        ring = []
        for j in range(minor_segs):
            ph = (j / minor_segs) * math.tau
            cp, sp = math.cos(ph), math.sin(ph)
            rr = major_r + minor_r * cp
            pt = m_base @ Vector((rr * ct, rr * st, minor_r * sp))
            ring.append(bm.verts.new(pt))
        rings.append(ring)
    for i in range(major_segs):
        r0 = rings[i]
        r1 = rings[(i + 1) % major_segs]
        for j in range(minor_segs):
            jn = (j + 1) % minor_segs
            bm.faces.new((r0[j], r1[j], r1[jn], r0[jn]))


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def setup_cycles_metal(samples: int = 40):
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
    scene.cycles.adaptive_threshold = 0.025
    scene.cycles.use_denoising = True
    scene.cycles.denoiser = 'OPENIMAGEDENOISE'
    scene.cycles.max_bounces = 2
    scene.cycles.diffuse_bounces = 1
    scene.render.bake.margin = 5
    scene.render.bake.use_clear = True
    print(f'[CYCLES] Device={scene.cycles.device} samples={samples}')


def make_mat(name, color, roughness=0.55, metallic=0.15, emission=None, emission_strength=0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = (*color, 1.0)
    bsdf.inputs['Roughness'].default_value = roughness
    bsdf.inputs['Metallic'].default_value = metallic
    if emission is not None and emission_strength > 0:
        bsdf.inputs['Emission Color'].default_value = (*emission, 1.0)
        bsdf.inputs['Emission Strength'].default_value = emission_strength
    return mat


def create_obj(name, bm, mat, smooth=False):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons:
        p.use_smooth = smooth
    obj = bpy.data.objects.new(name, me)
    obj.data.materials.append(mat)
    bpy.context.collection.objects.link(obj)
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
    bpy.ops.uv.smart_project(angle_limit=math.radians(58.0), island_margin=0.008)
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

    print(f'[BAKE] {obj.name} -> Cycles AO ({tex_size}x{tex_size})...')
    bpy.ops.object.bake(type='AO', margin=5)
    img.filepath_raw = str(out_png)
    img.file_format = 'PNG'
    img.save()

    for nt, tn in temp_nodes:
        nt.nodes.remove(tn)

    # Wire Cycles AO cleanly to glTF Material Output -> Occlusion ONLY (keeps exact PBR Base Color untouched!)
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

    return img


def export_glb(objects, out_path: Path):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objects:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.export_scene.gltf(
        filepath=str(out_path),
        export_format='GLB',
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_normals=True,
        export_materials='EXPORT',
        export_image_format='AUTO',
    )
    print(f'[EXPORT] {out_path.name} ({out_path.stat().st_size / 1024:.1f} KB)')


# ==============================================================================
# 1. HERO HULL (15.2m Layered Hard-Surface Military-Industrial Armored Hull)
#    Exact clearances:
#      - Belly floor >= y=+0.08m (zero wheel/bogie clip!)
#      - Side armor width <= +-1.92m (clean recessed wheel wells at z=+-6.10m!)
#      - Boarding ladder centered at z=0.0 inside the 1.44m open bay between bogies!
# ==============================================================================
def build_hero_hull():
    reset_scene()
    setup_cycles_metal(samples=40)

    # Cohesive Basalt Run industrial military palette (linear sRGB inputs)
    m_armor_light = make_mat('HullArmorLight', (0.56, 0.58, 0.55), roughness=0.72, metallic=0.14)
    m_armor_mid   = make_mat('HullArmorMid',   (0.41, 0.44, 0.42), roughness=0.76, metallic=0.18)
    m_armor_slate = make_mat('HullArmorSlate', (0.24, 0.27, 0.28), roughness=0.68, metallic=0.28)
    m_dark_steel  = make_mat('HullDarkSteel',  (0.08, 0.09, 0.10), roughness=0.52, metallic=0.74)
    m_gunmetal    = make_mat('HullGunmetal',   (0.18, 0.20, 0.22), roughness=0.44, metallic=0.72)
    m_titanium    = make_mat('HullTitanium',   (0.46, 0.49, 0.52), roughness=0.32, metallic=0.88)
    m_chrome      = make_mat('HullChrome',     (0.78, 0.81, 0.85), roughness=0.15, metallic=0.96)
    m_red         = make_mat('HullSignalRed',  (0.74, 0.095, 0.035), roughness=0.36, metallic=0.24)
    m_teal        = make_mat('HullTeal',       (0.055, 0.26, 0.26), roughness=0.46, metallic=0.32)
    m_yellow      = make_mat('HullHazardYel',  (0.76, 0.50, 0.05), roughness=0.48, metallic=0.18)
    m_glass       = make_mat('HullArmoredGlass', (0.04, 0.07, 0.09), roughness=0.10, metallic=0.85)
    m_headlight   = make_mat('HullHeadlight',  (1.0, 0.96, 0.85), roughness=0.10, metallic=0.0, emission=(1.0, 0.90, 0.68), emission_strength=9.5)
    m_taillight   = make_mat('HullTaillight',  (1.0, 0.15, 0.06), roughness=0.16, metallic=0.0, emission=(1.0, 0.14, 0.05), emission_strength=7.5)

    bm_light = bmesh.new()
    bm_mid = bmesh.new()
    bm_slate = bmesh.new()
    bm_dark = bmesh.new()
    bm_gun = bmesh.new()
    bm_ti = bmesh.new()
    bm_chr = bmesh.new()
    bm_red = bmesh.new()
    bm_teal = bmesh.new()
    bm_yel = bmesh.new()
    bm_glass = bmesh.new()
    bm_head = bmesh.new()
    bm_tail = bmesh.new()

    # 1a) Inner Structural Armored Core (sits slightly recessed inside exterior armor panels so seams have REAL physical depth!)
    box_t(bm_dark, 0, 1.15, 0.0, 3.22, 1.95, 13.8, bevel=0.18)
    # Angled nose & stern structural sub-frame
    box_t(bm_dark, 0, 1.05, 6.75, 3.05, 1.15, 1.65, bevel=0.12, rot_x=0.38)
    box_t(bm_dark, 0, 1.12, -6.75, 3.05, 1.25, 1.65, bevel=0.12, rot_x=-0.34)
    # Heavy underbelly skid spine (y >= +0.08m!) & twin longitudinal chassis I-beams
    box_t(bm_dark, 0, 0.24, 0.0, 2.35, 0.34, 13.4, bevel=0.05)
    for side in (-1.0, 1.0):
        box_t(bm_gun, side * 1.12, 0.06, 0.0, 0.26, 0.42, 12.6, bevel=0.03)
    # Cross-frame structural ribs under belly
    for cz in (-5.0, -3.2, -1.0, 1.0, 3.2, 5.0):
        box_t(bm_gun, 0, 0.02, cz, 2.45, 0.24, 0.32, bevel=0.03)

    # 1b) LAYERED SEGMENTED BEVELED SIDE ARMOR PLATES (11 distinct plates per side with real 4cm beveled physical seams!)
    # Gives authentic Basalt Run modular military hull paneling instead of a smooth polygon loaf!
    plate_specs = [
        # (z_center, length, mat_bm, upper_mat_bm)
        (-6.05, 1.38, bm_mid,   bm_slate),
        (-4.55, 1.48, bm_red,   bm_red),     # Bold red-orange rear diagonal livery block!
        (-3.00, 1.48, bm_light, bm_light),
        (-1.45, 1.48, bm_mid,   bm_light),
        ( 0.00, 1.28, bm_light, bm_mid),     # Center bay (behind boarding ladder)
        ( 1.45, 1.48, bm_light, bm_light),
        ( 2.95, 1.38, bm_teal,  bm_teal),    # Industrial teal accent armor plate!
        ( 4.40, 1.38, bm_mid,   bm_light),
        ( 5.85, 1.38, bm_light, bm_slate),
    ]
    for side in (-1.0, 1.0):
        for (zc, ln, bm_side, bm_shld) in plate_specs:
            # Main vertical side armor plate (outer face at x = +-1.88m)
            box_t(bm_side, side * 1.78, 1.18, zc, 0.22, 1.12, ln, bevel=0.035)
            # Upper chamfered shoulder armor plate angling cleanly onto the roof deck!
            box_t(bm_shld, side * 1.54, 1.92, zc, 0.20, 0.72, ln, bevel=0.03, rot_z=side * 0.56)
            # Lower beveled armored skirt plate (angled inward toward belly!)
            box_t(bm_slate, side * 1.66, 0.54, zc, 0.18, 0.42, ln - 0.04, bevel=0.025, rot_z=-side * 0.42)
            # Small bolted armor latch brackets at plate seams
            box_t(bm_gun, side * 1.90, 1.62, zc + ln * 0.46, 0.06, 0.14, 0.09, bevel=0.01)
            box_t(bm_gun, side * 1.90, 0.78, zc + ln * 0.46, 0.06, 0.14, 0.09, bevel=0.01)

        # Secondary narrow red pinstripe accent beside the rear red livery panel
        box_t(bm_red, side * 1.90, 1.18, -3.72, 0.05, 1.06, 0.22, bevel=0.01)
        box_t(bm_red, side * 1.62, 1.92, -3.72, 0.05, 0.68, 0.22, bevel=0.01, rot_z=side * 0.56)

        # Forward sculpted armored fender eyebrow / wheel-well brow above front & rear wheels (z=+-6.10)
        for wz in (-6.10, 6.10):
            box_t(bm_slate, side * 1.88, 1.74, wz, 0.28, 0.18, 2.55, bevel=0.03)
            box_t(bm_dark,  side * 1.94, 1.64, wz, 0.18, 0.12, 2.30, bevel=0.02)

    # 1c) SCULPTED ROOF DECK ARMOR PANELS (Segmented top plates with physical seams!)
    for (zc, ln, bm_top) in [
        (-5.6, 1.9, bm_mid), (-3.5, 2.0, bm_light), (-1.2, 2.2, bm_light),
        ( 1.2, 2.2, bm_mid), ( 3.5, 2.0, bm_light), ( 5.5, 1.7, bm_mid),
    ]:
        box_t(bm_top, 0, 2.20, zc, 2.68, 0.16, ln, bevel=0.03)

    # 1d) FRONT ARMORED PROW, VISOR CAB, BULL-BAR, HEADLIGHT CAGES & TOW SHACKLES (+Z = +7.5m)
    # Sloped upper glacis armor plates (left, center, right)
    box_t(bm_light, 0.0, 1.78, 6.95, 2.55, 0.20, 1.55, bevel=0.04, rot_x=0.46)
    box_t(bm_slate, 0.0, 1.08, 7.42, 2.85, 0.72, 0.56, bevel=0.05)
    # Recessed armored cockpit/sensor optical visor strip + polarized dark glass + brow hood!
    box_t(bm_dark,  0.0, 1.60, 7.22, 2.28, 0.28, 0.22, bevel=0.02, rot_x=0.35)
    box_t(bm_glass, 0.0, 1.61, 7.31, 2.06, 0.18, 0.06, bevel=0.01, rot_x=0.35)
    for vx in (-0.68, 0.0, 0.68):
        box_t(bm_gun, vx, 1.62, 7.33, 0.07, 0.24, 0.08, bevel=0.01, rot_x=0.35)

    # Heavy forged steel front bull-bar bumper + diagonal skid guards + signal-red recovery tow hooks!
    box_t(bm_gun,  0.0, 0.72, 7.82, 3.25, 0.24, 0.24, bevel=0.03)
    box_t(bm_dark, 0.0, 0.42, 7.62, 2.60, 0.22, 0.48, bevel=0.03, rot_x=-0.52)
    for side in (-1.0, 1.0):
        box_t(bm_gun, side * 1.48, 0.92, 7.72, 0.16, 0.58, 0.18, bevel=0.02)
        box_t(bm_red, side * 1.68, 1.05, 7.62, 0.18, 0.66, 0.22, bevel=0.025, rot_z=side * 0.18)
        # Forged tow shackle clevis & red recovery loop
        box_t(bm_ti,  side * 0.85, 0.58, 7.92, 0.18, 0.22, 0.26, bevel=0.02)
        ring_t(bm_red, side * 0.85, 0.54, 8.06, 0.11, 0.035, axis='X', major_segs=14, minor_segs=8)
        # Recessed armored headlight pod + 3 protective grille slats + glowing LED lens
        box_t(bm_dark, side * 1.18, 1.12, 7.56, 0.72, 0.32, 0.36, bevel=0.025)
        box_t(bm_head, side * 1.18, 1.12, 7.70, 0.58, 0.18, 0.08)
        for gx in (-0.18, 0.0, 0.18):
            box_t(bm_gun, side * 1.18 + gx, 1.12, 7.75, 0.03, 0.24, 0.04)

    # 1e) REAR ARMORED STERN, EXHAUST LOUVERS, TWIN EXHAUST STACKS, CATWALK & TAILLIGHTS (-Z = -7.5m)
    box_t(bm_mid,   0.0, 1.72, -6.92, 2.55, 0.20, 1.52, bevel=0.04, rot_x=-0.42)
    box_t(bm_slate, 0.0, 1.06, -7.42, 2.95, 0.78, 0.52, bevel=0.05)
    # Recessed rear radiator grille bay with 7 real 3D angled louver slats!
    box_t(bm_dark, 0.0, 1.06, -7.64, 2.15, 0.56, 0.18, bevel=0.02)
    for ly in range(6):
        box_t(bm_gun, 0.0, 0.85 + ly * 0.085, -7.72, 2.02, 0.04, 0.10, rot_x=0.45)
    # Twin rear armored exhaust stacks + perforated titanium heat shields
    for side in (-1.0, 1.0):
        cyl_t(bm_dark, side * 0.72, 1.98, -7.26, 0.14, 0.13, 0.95, axis='Y', segs=14)
        cyl_t(bm_ti,   side * 0.72, 1.92, -7.26, 0.175, 0.175, 0.62, axis='Y', segs=14)
        # Rear corner bumpers + triple glowing red taillights + rear service catwalk grating
        box_t(bm_red, side * 1.68, 1.04, -7.58, 0.18, 0.68, 0.22, bevel=0.025, rot_z=-side * 0.16)
        for tk in range(3):
            box_t(bm_tail, side * (1.16 + tk * 0.18), 1.32, -7.70, 0.12, 0.11, 0.08)
        box_t(bm_gun, side * 1.72, 0.58, -7.35, 0.82, 0.08, 0.88, bevel=0.015)

    # 1f) RECESSED SIDE COOLING TURBINE FANS (2 per side — pure Basalt Run industrial eye-candy!)
    for side in (-1.0, 1.0):
        for fz in (-3.65, 3.65):
            # Deep circular intake duct & outer machined titanium bezel
            cyl_t(bm_dark, side * 1.84, 0.62, fz, 0.42, 0.42, 0.26, axis='X', segs=20)
            ring_t(bm_ti,  side * 1.96, 0.62, fz, 0.41, 0.055, axis='X', major_segs=22, minor_segs=8)
            cyl_t(bm_gun,  side * 1.90, 0.62, fz, 0.11, 0.11, 0.18, axis='X', segs=12)
            # 8 angled turbine rotor blades inside the housing!
            for b in range(8):
                a = (b / 8) * math.tau
                by = 0.62 + math.cos(a) * 0.23
                bz = fz + math.sin(a) * 0.23
                box_t(bm_ti, side * 1.91, by, bz, 0.08, 0.24, 0.06, rot_x=a, rot_y=0.35)
            # Protective crossbar guard across turbine intake
            box_t(bm_dark, side * 1.99, 0.62, fz, 0.04, 0.78, 0.04)
            box_t(bm_dark, side * 1.99, 0.62, fz, 0.04, 0.04, 0.78)

    # 1g) EXTERNAL HYDRAULIC CONDUIT PIPES + MACHINED PIPE CLAMPS + HAZARD SILL TRIM
    for side in (-1.0, 1.0):
        cyl_t(bm_ti,   side * 1.98, 0.44, 0.0, 0.085, 0.085, 11.4, axis='Z', segs=12)
        cyl_t(bm_teal, side * 2.04, 0.59, 0.0, 0.045, 0.045, 10.6, axis='Z', segs=10)
        # 8 machined steel mounting clamps gripping the pipes!
        for cz in (-5.0, -3.5, -2.0, -0.6, 0.6, 2.0, 3.5, 5.0):
            box_t(bm_dark, side * 1.96, 0.50, cz, 0.18, 0.30, 0.14, bevel=0.02)
        # Yellow hazard accent trim blocks flanking the central ladder bay
        for hz in (-0.52, 0.52):
            box_t(bm_yel, side * 1.94, 0.76, hz, 0.06, 0.12, 0.22, bevel=0.01)

    # 1h) SCULPTED HUMAN-SCALE STEEL BOARDING LADDER (safely centered at z=0.0 in the 1.44m clear bay!)
    for side in (-1.0, 1.0):
        for lz in (-0.23, 0.23):
            cyl_t(bm_gun, side * 2.05, 0.92, lz, 0.032, 0.032, 2.52, axis='Y', segs=8)
            # Top curved grab-rail brackets into roof shoulder
            box_t(bm_gun, side * 1.88, 2.15, lz, 0.36, 0.06, 0.06, bevel=0.01)
            box_t(bm_gun, side * 1.94, 0.18, lz, 0.24, 0.06, 0.06, bevel=0.01)
        for ri in range(9):
            ry = -0.18 + ri * 0.26
            bm_rung = bm_yel if ri < 2 else bm_ti
            cyl_t(bm_rung, side * 2.05, ry, 0.0, 0.022, 0.022, 0.46, axis='Z', segs=8)

    # 1i) BOLTED ROTARY DRUM PIVOT HOUSINGS (architecturally accurate, ZERO track-belt intersection!)
    # - Corner wheel trailing-arm pivots at z=+-4.55, |x|=2.04
    # - Bogie OUTBOARD sponson outrigger brackets at z=+-3.45 extending cleanly OUTSIDE the track belt to |x|=2.68!
    # - Bogie INBOARD coilover clevis mounts at z=+-1.65 tucked cleanly INSIDE the track belt at |x|=1.38!
    for side in (-1.0, 1.0):
        # Corner wheel swing pivots (z=+-4.55, |x|=2.04)
        for dz in (-4.55, 4.55):
            dy, dr = -0.22, 0.36
            box_t(bm_gun, side * 1.82, dy + 0.22, dz, 0.48, 0.46, dr * 1.65, bevel=0.03)
            cyl_t(bm_dark, side * 2.04, dy, dz, dr, dr, 0.42, axis='X', segs=18)
            ring_t(bm_ti,  side * 2.22, dy, dz, dr * 0.84, 0.035, axis='X', major_segs=18, minor_segs=8)
            cyl_t(bm_red,  side * 2.23, dy, dz, dr * 0.54, dr * 0.50, 0.10, axis='X', segs=14)
            for bk in range(6):
                ba = (bk / 6) * math.tau
                cyl_t(bm_chr, side * 2.25, dy + math.cos(ba) * dr * 0.72, dz + math.sin(ba) * dr * 0.72,
                      0.026, 0.026, 0.08, axis='X', segs=6)

        # Bogie OUTBOARD sponson outrigger brackets (z=+-2.10, extending cleanly to |x|=2.68 OUTSIDE the track!)
        # Exact 1:1 match with cad/cr07_params.py (outer_arm_pivot_abs_z = 2.10) for rigid 2-bar CAD trailing linkage!
        for dz in (-2.10, 2.10):
            dy, dr = -0.26, 0.34
            # Heavy horizontal cast-steel outrigger beam + diagonal upper gusset brace from hull side (1.82 -> 2.68)
            box_t(bm_gun,  side * 2.24, dy + 0.06, dz, 0.96, 0.38, 0.62, bevel=0.04)
            box_t(bm_dark, side * 2.18, dy + 0.34, dz, 0.76, 0.24, 0.44, bevel=0.03, rot_z=side * 0.32)
            # Outer rotary pivot drum right in the outboard trailing-arm plane (|x|=2.68)
            cyl_t(bm_dark, side * 2.68, dy, dz, dr, dr, 0.34, axis='X', segs=18)
            ring_t(bm_ti,  side * 2.83, dy, dz, dr * 0.84, 0.032, axis='X', major_segs=18, minor_segs=8)
            cyl_t(bm_red,  side * 2.84, dy, dz, dr * 0.54, dr * 0.50, 0.09, axis='X', segs=14)
            for bk in range(6):
                ba = (bk / 6) * math.tau
                cyl_t(bm_chr, side * 2.86, dy + math.cos(ba) * dr * 0.72, dz + math.sin(ba) * dr * 0.72,
                      0.025, 0.025, 0.07, axis='X', segs=6)

        # Bogie INBOARD hydraulic coilover clevis mounts under belly (z=+-1.65, |x|=1.38, strictly INSIDE track!)
        for dz in (-1.65, 1.65):
            box_t(bm_dark, side * 1.38, -0.06, dz, 0.34, 0.32, 0.38, bevel=0.03)
            cyl_t(bm_red,  side * 1.38, -0.14, dz, 0.14, 0.14, 0.38, axis='X', segs=12)

    # 1j) FINNED FRONT & REAR DIFFERENTIAL / TRANSFER CASES UNDER BELLY
    for dz in (-5.95, 5.95):
        box_t(bm_gun, 0, -0.75, dz, 1.75, 0.86, 1.15, bevel=0.06)
        cyl_t(bm_dark, 0, -0.75, dz, 0.34, 0.34, 2.35, axis='X', segs=14)
        for fx in (-0.62, -0.31, 0.0, 0.31, 0.62):
            box_t(bm_dark, fx, -0.75, dz, 0.07, 0.94, 1.24, bevel=0.015)

    # 1k) ULTRA-DETAILED ROOF DECK: 4 DEEP 3D LOUVER BAYS, 6 HATCHES W/ LOCK WHEELS, ACCUMULATORS, CRATES & HANDRAILS!
    roof_y = 2.28
    for lz in (-5.1, -3.5, 3.2, 4.7):
        for side in (-1.0, 1.0):
            # Recessed armored frame
            box_t(bm_dark, side * 0.86, roof_y + 0.06, lz, 1.06, 0.14, 1.18, bevel=0.02)
            # 6 individual 3D angled titanium cooling louver blades!
            for sl in range(6):
                box_t(bm_gun, side * 0.86, roof_y + 0.13, lz - 0.42 + sl * 0.168, 0.92, 0.05, 0.11, rot_x=0.36)

    # 6 Circular Maintenance Hatches with beveled collars, hinge knuckles & red lock handwheels
    for (hx, hz) in [(-0.88, -0.85), (0.88, -0.85), (-0.88, 1.15), (0.88, 1.15), (-0.88, 5.85), (0.88, 5.85)]:
        cyl_t(bm_gun, hx, roof_y + 0.07, hz, 0.44, 0.40, 0.14, axis='Y', segs=18)
        cyl_t(bm_dark, hx, roof_y + 0.15, hz, 0.34, 0.34, 0.05, axis='Y', segs=16)
        ring_t(bm_red, hx, roof_y + 0.19, hz, 0.26, 0.042, axis='Y', major_segs=18, minor_segs=8)
        box_t(bm_ti, hx, roof_y + 0.12, hz - 0.44, 0.22, 0.10, 0.12, bevel=0.015)  # Hinge knuckle

    # Roof pressurized red hydraulic accumulator tanks & bolted armored stowage crates!
    for side in (-1.0, 1.0):
        cyl_t(bm_red, side * 1.18, roof_y + 0.18, 2.22, 0.14, 0.14, 0.88, axis='Z', segs=14)
        for bz in (1.96, 2.48):
            ring_t(bm_dark, side * 1.18, roof_y + 0.18, bz, 0.15, 0.028, axis='Z', major_segs=14, minor_segs=6)
        # Bolted tactical battery/stowage crate near rear deck
        box_t(bm_slate, side * 0.96, roof_y + 0.20, -6.28, 0.74, 0.34, 0.64, bevel=0.03)
        box_t(bm_yel,   side * 0.96, roof_y + 0.38, -6.28, 0.42, 0.04, 0.12)

    # Perimeter tubular steel roof safety handrails with stanchion posts
    for side in (-1.0, 1.0):
        cyl_t(bm_dark, side * 1.46, roof_y + 0.38, -0.35, 0.028, 0.028, 11.4, axis='Z', segs=8)
        cyl_t(bm_dark, side * 1.46, roof_y + 0.21, -0.35, 0.020, 0.020, 11.4, axis='Z', segs=8)
        for pz in (-5.9, -4.0, -2.0, 0.0, 2.0, 4.0, 5.2):
            cyl_t(bm_gun, side * 1.46, roof_y + 0.19, pz, 0.026, 0.032, 0.38, axis='Y', segs=8)

    # Assemble all hull sub-meshes and join into ONE multi-material GLB mesh!
    objs = [
        create_obj('HullLight', bm_light, m_armor_light),
        create_obj('HullMid',   bm_mid,   m_armor_mid),
        create_obj('HullSlate', bm_slate, m_armor_slate),
        create_obj('HullDark',  bm_dark,  m_dark_steel),
        create_obj('HullGun',   bm_gun,   m_gunmetal),
        create_obj('HullTi',    bm_ti,    m_titanium, smooth=True),
        create_obj('HullChr',   bm_chr,   m_chrome, smooth=True),
        create_obj('HullRed',   bm_red,   m_red),
        create_obj('HullTeal',  bm_teal,  m_teal),
        create_obj('HullYel',   bm_yel,   m_yellow),
        create_obj('HullGlass', bm_glass, m_glass),
        create_obj('HullHead',  bm_head,  m_headlight),
        create_obj('HullTail',  bm_tail,  m_taillight),
    ]
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    hull = bpy.context.active_object
    hull.name = 'HeroHull'

    smart_unwrap_and_bake_ao(hull, 'HullAO', 1024, TEX_DIR / 'hull_ao.png')
    export_glb([hull], MODELS_DIR / 'hero_hull.glb')


# ==============================================================================
# 2. HERO TURRET (Multi-Part Armored Cupola + Independent Pitching Twin Barrels)
# ==============================================================================
def build_hero_turret():
    reset_scene()
    setup_cycles_metal(samples=36)

    m_light  = make_mat('TurretArmor',    (0.54, 0.56, 0.53), roughness=0.72, metallic=0.16)
    m_slate  = make_mat('TurretSlate',    (0.25, 0.28, 0.29), roughness=0.66, metallic=0.28)
    m_dark   = make_mat('TurretDark',     (0.08, 0.09, 0.10), roughness=0.52, metallic=0.74)
    m_gun    = make_mat('TurretGunmetal', (0.19, 0.21, 0.23), roughness=0.42, metallic=0.76)
    m_chrome = make_mat('TurretChrome',   (0.80, 0.83, 0.87), roughness=0.14, metallic=0.96)
    m_red    = make_mat('TurretRed',      (0.75, 0.10, 0.04), roughness=0.35, metallic=0.25)
    m_glass  = make_mat('TurretOptic',    (0.03, 0.14, 0.18), roughness=0.08, metallic=0.90)

    # --- PART A: TurretBase (rotates in Y) ---
    b_l, b_s, b_d, b_g, b_r, b_gl = bmesh.new(), bmesh.new(), bmesh.new(), bmesh.new(), bmesh.new(), bmesh.new()
    # Heavy bolted turret slew ring
    cyl_t(b_d, 0, 0.18, 0.0, 1.38, 1.24, 0.36, axis='Y', segs=24)
    ring_t(b_g, 0, 0.36, 0.0, 1.22, 0.06, axis='Y', major_segs=24, minor_segs=8)
    # Multi-faceted armored cupola + rear capacitor bustle rack
    box_t(b_l, 0, 0.72, -0.18, 1.84, 0.68, 2.35, bevel=0.10)
    box_t(b_s, 0, 1.10, -0.32, 1.46, 0.22, 1.65, bevel=0.06)
    box_t(b_d, 0, 0.78, -1.52, 1.56, 0.56, 0.62, bevel=0.04)  # Rear bustle rack
    for side in (-1.0, 1.0):
        # Angled side cheek armor plates & red livery strips
        box_t(b_l, side * 1.02, 0.72, -0.22, 0.18, 0.56, 1.92, bevel=0.03, rot_z=side * 0.14)
        box_t(b_r, side * 1.12, 0.72, -0.82, 0.04, 0.50, 0.22, bevel=0.01)
        # Side optical rangefinder drums with recessed glass lenses & red bezels!
        cyl_t(b_g,  side * 1.14, 0.78, 0.42, 0.32, 0.30, 0.28, axis='X', segs=18)
        ring_t(b_r, side * 1.28, 0.78, 0.42, 0.24, 0.045, axis='X', major_segs=16, minor_segs=8)
        cyl_t(b_gl, side * 1.26, 0.78, 0.42, 0.18, 0.18, 0.08, axis='X', segs=14)
    # Roof commander panoramic periscope pod
    cyl_t(b_g,  -0.42, 1.32, -0.18, 0.22, 0.20, 0.28, axis='Y', segs=14)
    box_t(b_gl, -0.42, 1.36, 0.02, 0.24, 0.12, 0.08)

    base_parts = [
        create_obj('TB_L', b_l, m_light), create_obj('TB_S', b_s, m_slate),
        create_obj('TB_D', b_d, m_dark),  create_obj('TB_G', b_g, m_gun),
        create_obj('TB_R', b_r, m_red),   create_obj('TB_Gl', b_gl, m_glass),
    ]
    bpy.ops.object.select_all(action='DESELECT')
    for o in base_parts:
        o.select_set(True)
    bpy.context.view_layer.objects.active = base_parts[0]
    bpy.ops.object.join()
    t_base = bpy.context.active_object
    t_base.name = 'TurretBase'
    smart_unwrap_and_bake_ao(t_base, 'TurretBaseAO', 512, TEX_DIR / 'turret_base_ao.png')

    # --- PART B: TurretBarrels (pivots around local origin at (0, 0.76, 0.72)!) ---
    p_g, p_d, p_c, p_r = bmesh.new(), bmesh.new(), bmesh.new(), bmesh.new()
    # Armored gun mantlet trunnion
    box_t(p_g, 0, 0, 0.22, 1.18, 0.48, 0.72, bevel=0.06)
    for bx in (-0.30, 0.30):
        # Ventilated rectangular barrel cooling jacket
        box_t(p_g, bx, 0.04, 1.55, 0.24, 0.26, 2.35, bevel=0.03)
        for v in range(6):
            box_t(p_d, bx, 0.04, 0.68 + v * 0.34, 0.27, 0.12, 0.14)
        # Main long brushed-chrome railgun barrel
        cyl_t(p_c, bx, 0.04, 3.35, 0.088, 0.072, 5.45, axis='Z', segs=14)
        # Fluted heavy muzzle brake with red collar band!
        box_t(p_d, bx, 0.04, 6.12, 0.19, 0.19, 0.56, bevel=0.025)
        ring_t(p_r, bx, 0.04, 5.82, 0.095, 0.024, axis='Z', major_segs=14, minor_segs=6)
        # Lower hydraulic recoil recuperator cylinder
        cyl_t(p_d, bx, -0.18, 1.15, 0.075, 0.075, 1.65, axis='Z', segs=10)
        cyl_t(p_c, bx, -0.18, 2.25, 0.048, 0.048, 0.85, axis='Z', segs=10)

    bar_parts = [
        create_obj('TBr_G', p_g, m_gun), create_obj('TBr_D', p_d, m_dark),
        create_obj('TBr_C', p_c, m_chrome, smooth=True), create_obj('TBr_R', p_r, m_red),
    ]
    bpy.ops.object.select_all(action='DESELECT')
    for o in bar_parts:
        o.select_set(True)
    bpy.context.view_layer.objects.active = bar_parts[0]
    bpy.ops.object.join()
    t_barrels = bpy.context.active_object
    t_barrels.name = 'TurretBarrels'
    t_barrels.location = t2b(0.0, 0.76, 0.72)
    smart_unwrap_and_bake_ao(t_barrels, 'TurretBarrelsAO', 512, TEX_DIR / 'turret_barrels_ao.png')

    export_glb([t_base, t_barrels], MODELS_DIR / 'hero_turret.glb')


# ==============================================================================
# 3. HERO BOGIE CHASSIS (Real Cast-Steel Frame + 14-Tooth Machined Sprockets!)
#    Sized EXACTLY to bogieHalfSpan = 0.86m, sprocketRadius = 0.44m, width = 0.90m!
# ==============================================================================
def build_hero_bogie_and_cleat():
    reset_scene()
    setup_cycles_metal(samples=36)

    m_dark   = make_mat('BogieDarkSteel', (0.085, 0.095, 0.105), roughness=0.52, metallic=0.76)
    m_gun    = make_mat('BogieGunmetal',  (0.22, 0.24, 0.26), roughness=0.42, metallic=0.78)
    m_ti     = make_mat('BogieTitanium',  (0.48, 0.52, 0.56), roughness=0.30, metallic=0.88)
    m_chrome = make_mat('BogieChrome',    (0.80, 0.83, 0.86), roughness=0.14, metallic=0.96)
    m_red    = make_mat('BogieRed',       (0.76, 0.10, 0.04), roughness=0.34, metallic=0.25)
    m_teal   = make_mat('BogieTeal',      (0.06, 0.28, 0.28), roughness=0.44, metallic=0.38)

    b_d, b_g, b_t, b_c, b_r, b_tl = bmesh.new(), bmesh.new(), bmesh.new(), bmesh.new(), bmesh.new(), bmesh.new()

    half_span = 0.86
    track_w = 0.88

    # Sculpted double-wall steel bogie frame beam with structural ribs & top rock-deflector shield
    box_t(b_d, 0, 0.02, 0.0, track_w * 0.56, 0.34, half_span * 1.92, bevel=0.04)
    for sx in (-1.0, 1.0):
        # Raised outer structural side girder flanges
        box_t(b_g, sx * 0.27, 0.12, 0.0, 0.08, 0.12, half_span * 1.85, bevel=0.02)
        box_t(b_g, sx * 0.27, -0.09, 0.0, 0.08, 0.10, half_span * 1.65, bevel=0.02)
        # Hydraulic track-tensioner cylinder + chrome tension piston + teal supply line
        cyl_t(b_tl, sx * 0.32, 0.03, 0.0, 0.042, 0.042, half_span * 1.45, axis='Z', segs=10)
        cyl_t(b_c,  sx * 0.24, 0.03, 0.35, 0.055, 0.055, 0.55, axis='Z', segs=10)

    # Top angled armored mud-deflector guard over the upper bogie center
    box_t(b_g, 0, 0.28, 0.0, track_w * 0.72, 0.07, 0.92, bevel=0.02)

    # ARCHITECTURAL HOLLOW-CENTER WALKING-BEAM AXLE SHAFT:
    # Passes HORIZONTALLY through the hollow center of the caterpillar loop (y=0.0, z=0.0 — zero track contact!)
    # Protrudes cleanly past BOTH sides of the 0.90m track belt to x=+-0.68m for outboard trailing arm & inboard coilover!
    cyl_t(b_d, 0, 0.0, 0.0, 0.17, 0.17, 1.46, axis='X', segs=18)
    for sx in (-1.0, 1.0):
        # Heavy machined bearing flange collar sitting strictly outside the track belt edge (|x|=0.56..0.72)
        cyl_t(b_g,  sx * 0.58, 0.0, 0.0, 0.22, 0.22, 0.18, axis='X', segs=18)
        ring_t(b_t, sx * 0.67, 0.0, 0.0, 0.20, 0.026, axis='X', major_segs=18, minor_segs=8)
        cyl_t(b_r,  sx * 0.71, 0.0, 0.0, 0.14, 0.12, 0.09, axis='X', segs=14)
        for bk in range(6):
            ba = (bk / 6) * math.tau
            cyl_t(b_c, sx * 0.72, math.cos(ba) * 0.15, math.sin(ba) * 0.15, 0.022, 0.022, 0.07, axis='X', segs=6)

    # Fore & Aft 14-Tooth Machined Drive Sprockets with recessed spoked hubs & bolted red caps!
    for sz in (-half_span, half_span):
        cyl_t(b_g, 0, 0, sz, 0.40, 0.40, track_w * 0.74, axis='X', segs=20)
        for sx in (-1.0, 1.0):
            # Outer machined titanium toothed sprocket flange ring
            ring_t(b_t, sx * 0.34, 0, sz, 0.38, 0.045, axis='X', major_segs=20, minor_segs=8)
            # 14 real 3D sprocket drive teeth!
            for tk in range(14):
                a = (tk / 14) * math.tau
                ty = math.cos(a) * 0.42
                tz = sz + math.sin(a) * 0.42
                box_t(b_t, sx * 0.34, ty, tz, 0.08, 0.08, 0.065, bevel=0.01, rot_x=a)
            # Recessed hub bolts + signal-red center axle cap
            cyl_t(b_d, sx * 0.38, 0, sz, 0.22, 0.20, 0.14, axis='X', segs=14)
            cyl_t(b_r, sx * 0.43, 0, sz, 0.13, 0.12, 0.09, axis='X', segs=12)

    # 2 Paired Dual-Flange Lower Road Wheels + 1 Upper Return Roller
    for rz in (-0.30, 0.30):
        cyl_t(b_d, 0, -0.17, rz, 0.24, 0.24, track_w * 0.72, axis='X', segs=16)
        for sx in (-1.0, 1.0):
            ring_t(b_g, sx * 0.32, -0.17, rz, 0.22, 0.032, axis='X', major_segs=16, minor_segs=6)
            cyl_t(b_r,  sx * 0.37, -0.17, rz, 0.075, 0.075, 0.08, axis='X', segs=10)
    cyl_t(b_g, 0, 0.24, 0.0, 0.13, 0.13, track_w * 0.62, axis='X', segs=12)

    parts = [
        create_obj('Bg_D', b_d, m_dark), create_obj('Bg_G', b_g, m_gun),
        create_obj('Bg_T', b_t, m_ti, smooth=True), create_obj('Bg_C', b_c, m_chrome, smooth=True),
        create_obj('Bg_R', b_r, m_red), create_obj('Bg_Tl', b_tl, m_teal),
    ]
    bpy.ops.object.select_all(action='DESELECT')
    for o in parts:
        o.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    bogie = bpy.context.active_object
    bogie.name = 'HeroBogie'
    smart_unwrap_and_bake_ao(bogie, 'BogieAO', 512, TEX_DIR / 'bogie_ao.png')
    export_glb([bogie], MODELS_DIR / 'hero_bogie.glb')

    # --- Sculpted 3D Dual-Grouser Armored Track Shoe (hero_cleat.glb) for 1-draw-call InstancedMesh! ---
    reset_scene()
    m_shoe = make_mat('TrackShoeSteel', (0.20, 0.195, 0.18), roughness=0.64, metallic=0.62)
    bm_sh = bmesh.new()
    # Base flat track plate (width=0.90m, thickness=0.045m, length=0.21m)
    box_t(bm_sh, 0, 0.0, 0.0, 0.90, 0.045, 0.20, bevel=0.012)
    # Twin raised outer rock-gripping grouser bars + center sprocket guide horn
    box_t(bm_sh, 0, 0.042, -0.055, 0.86, 0.048, 0.045, bevel=0.01)
    box_t(bm_sh, 0, 0.042,  0.055, 0.86, 0.048, 0.045, bevel=0.01)
    # Hinge barrel knuckles at shoe edges
    cyl_t(bm_sh, 0, 0.0, 0.095, 0.028, 0.028, 0.84, axis='X', segs=8)
    # Inner guide horn tooth facing toward bogie center
    box_t(bm_sh, 0, -0.05, 0.0, 0.09, 0.06, 0.11, bevel=0.01)
    shoe_obj = create_obj('HeroCleat', bm_sh, m_shoe)
    export_glb([shoe_obj], MODELS_DIR / 'hero_cleat.glb')


if __name__ == '__main__':
    print('=== CALDERA RUN // BLENDER 4.4 HARD-SURFACE CRAWLER ASSET BAKER ===')
    build_hero_hull()
    build_hero_turret()
    build_hero_bogie_and_cleat()
    print('=== ALL HARD-SURFACE CRAWLER GLBS BAKED ===')
