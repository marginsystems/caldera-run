"""Bake six-bounce indirect light and contact occlusion over the 240 x 440 m terrain.
Run node cad/export_world_for_cycles.mjs first, then this script in Blender
background mode, then node blender/pack_terrain.mjs to combine RGB and AO.
"""
from __future__ import annotations
import json
import math
from pathlib import Path

import bpy
import bmesh
from mathutils import Matrix

ROOT = Path(__file__).resolve().parent.parent
TMP_DIR = ROOT / 'blender' / 'cycles_map_tmp'
TEX_DIR = ROOT / 'public' / 'textures'
TEX_DIR.mkdir(parents=True, exist_ok=True)


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def setup_cycles_metal(samples: int = 48):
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
    scene.cycles.max_bounces = 6
    scene.cycles.diffuse_bounces = 6
    scene.cycles.glossy_bounces = 1
    scene.cycles.transmission_bounces = 0
    scene.cycles.sample_clamp_indirect = 8.0
    scene.render.bake.margin = 4
    scene.render.bake.use_clear = True
    print(f'[CYCLES MAP GI] Device={scene.cycles.device} samples={samples} bounces=6')


def make_diffuse_mat(name: str, rgb: tuple[float, float, float], emission=None, strength=0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = (*rgb, 1.0)
    bsdf.inputs['Roughness'].default_value = 0.92
    bsdf.inputs['Metallic'].default_value = 0.0
    if emission is not None and strength > 0.0:
        bsdf.inputs['Emission Color'].default_value = (*emission, 1.0)
        bsdf.inputs['Emission Strength'].default_value = strength
    return mat


def main(probes=None):
    reset_scene()
    setup_cycles_metal(samples=64 if probes else 256)
    scene = bpy.context.scene

    # Lighting is assigned from the runtime presets before each indirect bake.
    world = bpy.data.worlds.new('CalderaCyclesWorld')
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get('Background')
    sun_data = bpy.data.lights.new('CalderaSun', type='SUN')
    sun_data.angle = math.radians(2.2)
    sun_obj = bpy.data.objects.new('CalderaSun', sun_data)
    from mathutils import Vector
    bpy.context.collection.objects.link(sun_obj)

    # 1) Import EXACT terrain.obj (matching Three.js WORLD_BOUNDS UV space 1:1!)
    bpy.ops.wm.obj_import(filepath=str(TMP_DIR / 'terrain.obj'), forward_axis='Y', up_axis='Z')
    terrain_obj = bpy.context.selected_objects[0]
    terrain_obj.name = 'CalderaTerrain'
    # Neutral warm-ochre sand albedo so Cycles computes true color-bleeding indirect bounce!
    mat_ter = make_diffuse_mat('TerrainBounceAlbedo', (0.72, 0.62, 0.46))
    terrain_obj.data.materials.clear()
    terrain_obj.data.materials.append(mat_ter)

    # 2) Build ALL 2,400 physical boulders into ONE single fast Cycles BVH mesh so every rock
    #    casts genuine multi-bounce Cycles contact occlusion & indirect bounce onto the sand!
    data = json.loads((TMP_DIR / 'world_scene.json').read_text(encoding='utf-8'))
    bm_rocks = bmesh.new()
    for b in data['boulders']:
        # Convert Three.js (x, y, z) -> Blender (x, -z, y); scale (sx, sz, sy)
        m = (
            Matrix.Translation((b['x'], -b['z'], b['y']))
            @ Matrix.Rotation(b['ry'], 4, 'Z')
            @ Matrix.Diagonal((b['sx'], b['sz'], b['sy'], 1.0))
        )
        bmesh.ops.create_icosphere(bm_rocks, subdivisions=1, radius=1.0, matrix=m)
    me_rocks = bpy.data.meshes.new('AllBoulders')
    bm_rocks.to_mesh(me_rocks)
    bm_rocks.free()
    obj_rocks = bpy.data.objects.new('AllBoulders', me_rocks)
    obj_rocks.data.materials.append(make_diffuse_mat('BasaltRock', (0.24, 0.23, 0.21)))
    bpy.context.collection.objects.link(obj_rocks)

    # 3) Build ALL architectural boxes (Basalt Arch, Spillway Gallery walls/roof/piers, Spire Outpost)
    mat_arch = make_diffuse_mat('ArchRock', (0.26, 0.25, 0.23))
    mat_conc = make_diffuse_mat('SpillwayConcrete', (0.68, 0.64, 0.58))
    bm_arch = bmesh.new()
    bm_conc = bmesh.new()
    for box in data['archBoxes']:
        if box['kind'] == 'beacon-frame':
            continue
        cx = 0.5 * (box['minX'] + box['maxX'])
        cy = 0.5 * (box['minY'] + box['maxY'])
        cz = 0.5 * (box['minZ'] + box['maxZ'])
        sx = box['maxX'] - box['minX']
        sy = box['maxY'] - box['minY']
        sz = box['maxZ'] - box['minZ']
        m = Matrix.Translation((cx, -cz, cy)) @ Matrix.Diagonal((sx, sz, sy, 1.0))
        target_bm = bm_conc if ('tunnel' in box['kind'] or 'outpost' in box['kind']) else bm_arch
        bmesh.ops.create_cube(target_bm, size=1.0, matrix=m)

    for name, bm, mat in [('ArchOccluders', bm_arch, mat_arch), ('ConcreteOccluders', bm_conc, mat_conc)]:
        me = bpy.data.meshes.new(name)
        bm.to_mesh(me)
        bm.free()
        ob = bpy.data.objects.new(name, me)
        ob.data.materials.append(mat)
        bpy.context.collection.objects.link(ob)

    # 4) Emissive sodium-amber (West) & marine-cyan (East) Spillway Gallery LED light strips
    #    so Cycles path-traces real glowing colored floor reflections & 6-bounce bleed onto the gallery sand!
    mat_amber = make_diffuse_mat('GalleryAmber', (1.0, 0.45, 0.12), emission=(1.0, 0.42, 0.10), strength=24.0)
    mat_cyan = make_diffuse_mat('GalleryCyan', (0.14, 0.88, 0.96), emission=(0.14, 0.88, 0.96), strength=18.0)
    tun_x, tun_hw = -4.0, 13.5
    for bz in (1.5, -16.2, -33.2, -49.0):
        # West amber strip (Three.js z=bz -> Blender y=-bz)
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(tun_x - tun_hw + 2.0, -bz, 5.8))
        o = bpy.context.active_object
        o.scale = (0.35, 3.2, 1.4)
        o.data.materials.append(mat_amber)
        # East cyan strip
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(tun_x + tun_hw - 2.0, -bz, 4.9))
        o2 = bpy.context.active_object
        o2.scale = (0.35, 3.2, 1.2)
        o2.data.materials.append(mat_cyan)

    # 5) Bake 2048x3584 Cycles 6-Bounce Indirect GI + Emissive Bounce Lightmap onto terrain UV!
    width, height = 2048, 3584
    nt = mat_ter.node_tree
    bsdf = nt.nodes.get('Principled BSDF')

    def bake_pass(bake_type: str, pass_filter: set[str] | None, out_name: str, is_color: bool):
        img = bpy.data.images.new(name=out_name, width=width, height=height, alpha=False, float_buffer=False)
        img.colorspace_settings.name = 'sRGB' if is_color else 'Non-Color'
        for n in nt.nodes:
            n.select = False
        tn = nt.nodes.new('ShaderNodeTexImage')
        tn.image = img
        tn.select = True
        nt.nodes.active = tn

        bpy.ops.object.select_all(action='DESELECT')
        terrain_obj.select_set(True)
        bpy.context.view_layer.objects.active = terrain_obj

        print(f'[CYCLES MAP BAKE] Baking {out_name} ({width}x{height}, {bake_type})...')
        if pass_filter is not None:
            bpy.ops.object.bake(type=bake_type, pass_filter=pass_filter, margin=4)
        else:
            bpy.ops.object.bake(type=bake_type, margin=4)

        tmp_png = TMP_DIR / f'{out_name}.png'
        img.filepath_raw = str(tmp_png)
        img.file_format = 'PNG'
        img.save()
        nt.nodes.remove(tn)
        print(f'[CYCLES MAP BAKE] Saved {tmp_png.name} ({tmp_png.stat().st_size / 1024:.1f} KB)')
        return tmp_png

    capture = probes(scene, data, terrain_obj) if probes else None

    # Same square-root HDR encoding, sky grade and shortest arc as the dome.
    tree = world.node_tree
    env = tree.nodes.new('ShaderNodeTexEnvironment')
    env.image = bpy.data.images.load(str(ROOT/'src/render/kloofendal.webp'))
    env.image.colorspace_settings.name = 'Non-Color'
    coords = tree.nodes.new('ShaderNodeTexCoord')
    rotate = tree.nodes.new('ShaderNodeVectorRotate')
    rotate.rotation_type = 'AXIS_ANGLE'
    tree.links.new(coords.outputs['Generated'], rotate.inputs['Vector'])
    tree.links.new(rotate.outputs[0], env.inputs[0])
    square = tree.nodes.new('ShaderNodeVectorMath')
    square.operation = 'MULTIPLY'
    for i in (0,1):
        tree.links.new(env.outputs[0], square.inputs[i])
    grade = tree.nodes.new('ShaderNodeVectorMath')
    grade.operation = 'MULTIPLY'
    tree.links.new(square.outputs[0], grade.inputs[0])
    tree.links.new(grade.outputs[0], bg.inputs['Color'])
    yaw = .0816650390625 * math.tau
    elev = .128662109375 * math.pi
    bright = Vector((math.cos(yaw)*math.cos(elev),-math.sin(yaw)*math.cos(elev),math.sin(elev)))
    for preset in data['presets']:
        x, y, z = preset['dir']
        sun_obj.rotation_euler = (-Vector((x, -z, y))).to_track_quat('-Z', 'Y').to_euler()
        sun_data.color = preset['sunColor']
        sun_data.energy = 6.2 * preset['sunIntensity'] / 3.65
        sky = [(a+b)/2 for a, b in zip(preset['skyZenith'], preset['skyHorizon'])]
        rotation = Vector((x,-z,y)).rotation_difference(bright)
        rotate.inputs['Axis'].default_value = rotation.axis
        rotate.inputs['Angle'].default_value = rotation.angle
        grade.inputs[1].default_value = [v*5.362 for v in sky]
        bg.inputs['Strength'].default_value = 1.0
        if capture:
            capture(preset['id'])
            continue
        bake_pass('DIFFUSE', {'INDIRECT'}, 'terrain_cycles_' + preset['id'], is_color=True)

    if capture:
        return
    # Static geometry shares the same occlusion under all three skies.
    bake_pass('AO', None, 'terrain_cycles_ao', is_color=False)

    print('[CYCLES MAP GI] COMPLETE!')


if __name__ == '__main__':
    main()
