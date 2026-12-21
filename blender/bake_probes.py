"""Run after export_world_for_cycles.mjs using Blender -b -t 1 -P blender/bake_probes.py."""
import sys
from pathlib import Path
import hashlib
import json
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

sys.path.insert(0, str(Path(__file__).resolve().parent))
from bake_map_cycles_gi import ROOT, TMP_DIR, main

OUT = ROOT / 'src/gi'
AXES = [(1,0,0),(-1,0,0),(0,0,1),(0,0,-1),(0,-1,0),(0,1,0)]
Z, Y, X = 111, 4, 31
# Pack height and 3 pairs of RGBA16F volumes along texture Y.
atlas = np.zeros((Z, 1+6*Y, X, 4), dtype='<f2')


def prepare(scene, data, terrain):
    scene.cycles.samples = 64
    scene.cycles.use_adaptive_sampling = False
    scene.cycles.use_denoising = False  # adjacent tiles see unrelated hemispheres
    bpy.context.view_layer.update()
    surface = BVHTree.FromObject(terrain, bpy.context.evaluated_depsgraph_get())
    rocks = np.array([[b[k] for k in ('x','y','z','sx','sy','sz','ry')] for b in data['boulders']])
    boxes = [b for b in data['archBoxes'] if b['kind'] != 'beacon-frame']
    points, indices = [], []
    for iz in range(Z):
        for ix in range(X):
            x, z = ix*8-120, iz*8-220
            ground = surface.ray_cast((x*.99999,-z*.99999,1000),(0,0,-1))[0].z
            atlas[iz,0,ix,0] = ground
            dx, dz = x-rocks[:,0], z-rocks[:,2]
            c, s = np.cos(rocks[:,6]), np.sin(rocks[:,6])
            radial = ((dx*c-dz*s)/rocks[:,3])**2 + ((dx*s+dz*c)/rocks[:,5])**2
            for iy in range(Y):
                y = ground + .55 + 3*iy
                if np.any(radial + ((y-rocks[:,1])/rocks[:,4])**2 < 1.02):
                    continue
                if any(b['minX']-.01 <= x <= b['maxX']+.01 and b['minZ']-.01 <= z <= b['maxZ']+.01
                       and b['minY']-.01 <= y <= b['maxY']+.01 for b in boxes):
                    continue
                points.append(Vector((x,-z,y)))
                indices.append((iz,iy,ix))
    # Substitute nearest unobstructed cell for lattice sites inside solids.
    index = np.full((Z,Y,X), -1)
    index[tuple(np.array(indices).T)] = np.arange(len(points))
    for site in np.argwhere(index < 0):
        index[tuple(site)] = np.argmin(np.sum(((indices-site)*[8,3,8])**2, axis=1))

    cols = 320
    rows = (len(points)*6+cols-1)//cols
    verts, faces, uv = [], [], []
    for p in points:
        for axis in AXES:
            n = Vector(axis)
            a = n.orthogonal().normalized()
            b = n.cross(a)
            start = len(verts)
            row, col = divmod(len(faces),cols)
            for i,j in ((0,0),(1,0),(1,1),(0,1)):
                verts.append(p + .001*(n+(2*i-1)*a+(2*j-1)*b))
                uv.extend(((col+i)/cols,(row+j)/rows))
            faces.append(tuple(range(start,start+4)))
    mesh = bpy.data.meshes.new('Diffuse receivers')
    mesh.from_pydata(verts,[],faces)
    mesh.uv_layers.new().data.foreach_set('uv',uv)
    obj = bpy.data.objects.new('Probes',mesh)
    bpy.context.collection.objects.link(obj)
    obj.visible_shadow = obj.visible_diffuse = obj.visible_glossy = obj.visible_transmission = False
    mat = bpy.data.materials.new('White')
    mat.use_nodes = True
    mesh.materials.append(mat)
    nodes = mat.node_tree.nodes
    diffuse = nodes.new('ShaderNodeBsdfDiffuse')
    diffuse.inputs[0].default_value = (1,1,1,1)
    mat.node_tree.links.new(diffuse.outputs[0],nodes['Material Output'].inputs[0])
    target = nodes.new('ShaderNodeTexImage')
    nodes.active = target
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    print('Receiver sites',len(points),flush=True)
    ids = [p['id'] for p in data['presets']]

    def capture(name):
        image = bpy.data.images.new(name,cols*2,rows*2,float_buffer=True)
        image.colorspace_settings.name = 'Non-Color'
        target.image = image
        bpy.ops.object.bake(type='DIFFUSE',pass_filter={'DIRECT','INDIRECT'},margin=0)
        raw = np.empty(rows*cols*16,np.float32)
        image.pixels.foreach_get(raw)
        pixels = raw.reshape(rows,2,cols,2,4).transpose(0,2,1,3,4).reshape(-1,4,4)[:len(faces)]
        if not np.isfinite(pixels).all() or pixels[:,:,3].min() < .99 or pixels[:,:,:3].max() <= 0:
            raise ValueError('Invalid or missing receiver pixels')
        rgb = pixels[:,:,:3].mean(axis=1).reshape(-1,6,3)
        np.save(TMP_DIR / (name+'.npy'),rgb)
        delta = rgb[:,::2]-rgb[:,1::2]
        d = delta @ [.2126,.7152,.0722]
        strength = np.linalg.norm(d,axis=1,keepdims=True)
        direction = d/np.maximum(strength,1e-6)
        color = (delta*direction[:,:,None]).sum(axis=1)
        ambient = np.minimum(rgb[:,::2],rgb[:,1::2]).mean(axis=(1,2))
        offset = 1 + ids.index(name)*2*Y
        atlas[:,offset:offset+Y] = np.column_stack((direction,strength))[index]
        atlas[:,offset+Y:offset+2*Y] = np.column_stack((color,ambient))[index]
        print(name,rgb.mean(axis=0),flush=True)
    return capture


main(prepare)
if not np.isfinite(atlas).all():
    raise ValueError('Half float overflow')
output = OUT / 'cycles-volume.bin'
atlas.tofile(output)
files = [TMP_DIR/'terrain.obj', TMP_DIR/'world_scene.json', Path(__file__),
         ROOT/'blender/bake_map_cycles_gi.py', ROOT/'src/render/kloofendal.webp', output]
(OUT/'cycles-volume.json').write_text(json.dumps({
    'blender': bpy.app.version_string, 'samples':64, 'bounces':6,
    'sha256': {p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in files}
},indent=2)+'\n')
