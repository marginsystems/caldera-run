"""CR-07 field-service hardware. Build123d solids in mm, exported as one Y-up GLB."""
from pathlib import Path
import math

import numpy as np
import trimesh

from build_research_hull import _cbox_t, _cyl_t

# Linear RGB bytes for glTF COLOR_0. Use a shared satin finish across the kit.
GRAPHITE = (12, 16, 20)
STEEL = (65, 78, 85)
CERAMIC = (184, 181, 157)
VERMILION = (191, 25, 6)
ALLOY = (130, 137, 136)
SLOPE = math.atan2(.64, .70)


def hardware():
    for side in (-1, 1):
        # Local height follows the sloping lab shoulders. The back of each
        # gasket seats on the chine, whose midpoint is (1.64, 1.67).
        for z in (-2.125, 2.125):
            def panel(u, v, depth, width, height, thickness):
                x = 1.64 + depth * math.cos(SLOPE) - v * math.sin(SLOPE)
                y = 1.67 + depth * math.sin(SLOPE) + v * math.cos(SLOPE)
                return _cbox_t(side*x, y, z+u, thickness, height, width,
                               rz_t=side*math.degrees(SLOPE))

            yield GRAPHITE, panel(0, 0, .018, 1.54, .73, .036)
            yield CERAMIC, panel(0, 0, .062, 1.48, .67, .052)
            for edge in (-1, 1):
                u = edge * .625
                yield STEEL, panel(u, 0, .105, .125, .39, .034)
                yield GRAPHITE, panel(u, 0, .139, .081, .22, .034)
                yield VERMILION, panel(u, -.045, .171, .056, .086, .030)
                for v in (-.254, .254):
                    yield STEEL, panel(u, v, .103, .073, .06, .030)

        # Roof heat exchangers. Leave the aft conduit channel and forward
        # sample case clear. The blades seat in the dark 2.092 m vent core.
        for z in (-2.125, 2.125):
            if side > 0 and z > 0:
                continue
            x = side * .64
            for i in range(6):
                yield STEEL, _cbox_t(x, 2.126, z+(i-2.5)*.135, .46, .088, .068, rx_t=22)
            for end in (-1, 1):
                yield ALLOY, _cbox_t(x, 2.112, z+end*.47, .53, .088, .064)

        # Exhaust heat shields with a dark circular throat and raised guard.
        x = side * .68
        yield GRAPHITE, _cyl_t(x, 2.292, -7.22, .125, .024)
        collar = _cyl_t(x, 2.31, -7.22, .15, .06, ch=.009)
        yield ALLOY, collar - _cyl_t(x, 2.31, -7.22, .125, .1)
        for y in (1.62, 1.76, 1.90):
            outer = _cyl_t(x, y, -7.22, .204, .058, ch=.009)
            yield STEEL, outer - _cyl_t(x, y, -7.22, .172, .1)

        # Replaceable impact pads on the stern step, with contrasting inserts.
        yield GRAPHITE, _cbox_t(side*1.24, .52, -7.87, .58, .18, .06)
        for i in range(3):
            yield VERMILION, _cbox_t(side*(1.07+i*.17), .52, -7.92, .092, .116, .04,
                                     rz_t=side*24)


def build():
    parts = []
    for color, solid in hardware():
        if not solid.is_valid or solid.volume <= 0:
            raise ValueError("Invalid service part")
        vertices, faces = solid.tessellate(.45, .24)
        points = np.array([(p.X, p.Z, -p.Y) for p in vertices]) * .001
        part = trimesh.Trimesh(points, faces, process=False)
        # Preserve analytic chamfer breaks instead of smoothing across corners.
        part.unmerge_vertices()
        part.visual.vertex_colors = (*color, 255)
        parts.append(part)
    mesh = trimesh.util.concatenate(parts)
    mesh.vertex_normals = np.repeat(mesh.face_normals, 3, axis=0)
    path = Path(__file__).resolve().parents[1] / 'public/models/hero_service.glb'
    path.write_bytes(trimesh.exchange.gltf.export_glb(mesh, include_normals=True))
    print(f'{len(parts)} parts, {len(mesh.faces)} triangles, {path.stat().st_size} bytes')


if __name__ == '__main__':
    build()
