from pathlib import Path
from functools import lru_cache
from math import sin, cos, pi
import numpy as np
import trimesh
from build123d import (Box, Cylinder, BuildPart, BuildSketch, Circle, Helix,
                       Plane, chamfer, sweep)

scene = trimesh.Scene()
parts = []
coal, tire, lug = (63,66,65), (44,42,41), (72,68,64)
steel, alloy, bright = (98,108,110), (142,151,146), (205,211,203)
ivory, glass, amber = (225,206,163), (16,39,48), (226,94,24)


@lru_cache(None)
def blank(w,h,d,r):
    if not d:  # cylinder along local Z, optional bore
        shape = Cylinder(w,h)
        if r:
            shape -= Cylinder(r,h+2)
    else:
        shape = Box(w,h,d)
        if r:
            shape = chamfer(shape.edges(),r)
    return tessellate(shape)


def tessellate(shape):
    assert shape.is_valid and shape.volume > 0
    vertices, faces = shape.tessellate(2.5, .52)
    xyz = np.array([(v.X,v.Y,v.Z) for v in vertices])
    return trimesh.Trimesh(xyz, faces, process=False)


def put(mesh,color,x,y,z,rx=0,ry=0,rz=0):
    transform = trimesh.transformations.euler_matrix(rx,ry,rz)
    transform[:3,3] = (x,y,z)
    m = mesh.copy().apply_transform(transform)
    m.visual.vertex_colors = [*color,255]
    parts.append(m)


def box(c,x,y,z,w,h,d,r=0,**rot):
    put(blank(w,h,d,r),c,x,y,z,**rot)


def cyl(c,x,y,z,r,h,axis='z',bore=0):
    put(blank(r,h,0,bore),c,x,y,z,rx=-pi/2 if axis=='y' else 0,
        ry=pi/2 if axis=='x' else 0)


def save(name):
    mesh = trimesh.util.concatenate(parts)
    mesh.apply_scale(.001)
    scene.add_geometry(mesh,node_name=name,geom_name=name)
    print(name,len(parts),'solids',len(mesh.faces),'triangles')
    parts.clear()
