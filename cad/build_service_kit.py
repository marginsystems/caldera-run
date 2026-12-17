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


def shoulder(side, z, v, depth, width, height, thickness):
    """Place a block on the chine. v runs up the slope, depth points out."""
    x = 1.64 + depth * math.cos(SLOPE) - v * math.sin(SLOPE)
    y = 1.67 + depth * math.sin(SLOPE) + v * math.cos(SLOPE)
    return _cbox_t(side*x, y, z, thickness, height, width,
                   rz_t=side*math.degrees(SLOPE))


def bridge():
    # Roof surface y=2.035. Recess the lid below the raised coaming.
    z = 6.02
    yield GRAPHITE, _cyl_t(0, 2.065, z, .605, .060, ch=.012)
    rim = _cyl_t(0, 2.15, z, .55, .11, ch=.018)
    yield STEEL, rim - _cyl_t(0, 2.15, z, .445, .15)
    yield CERAMIC, _cyl_t(0, 2.135, z, .422, .08, ch=.018)
    yield GRAPHITE, _cyl_t(0, 2.201, z, .175, .052, ch=.010)
    yield VERMILION, _cbox_t(0, 2.257, z, .386, .06, .092)
    for k in range(8):
        angle = k * math.pi / 4
        x = .5 * math.sin(angle)
        dz = .5 * math.cos(angle)
        yield VERMILION if k % 2 == 0 else ALLOY, _cbox_t(
            x, 2.23, z+dz, .132, .05, .082, ry_t=45*k)

    for side in (-1, 1):
        # A rail and two feet along either side of the rescue hatch.
        x = side * .90
        for dz in (-.46, .16):
            yield GRAPHITE, _cbox_t(x, 2.115, z+dz, .145, .16, .115)
        yield ALLOY, _cyl_t(x, 2.205, z-.15, .044, .79, 'Z', ch=.01)

        # Forward stereo survey heads with a dark baffle and coated lens.
        yield GRAPHITE, _cbox_t(x, 2.078, 6.55, .55, .086, .39)
        yield CERAMIC, _cbox_t(x, 2.24, 6.55, .48, .238, .35, ch=.046)
        yield STEEL, _cyl_t(x, 2.24, 6.768, .113, .086, 'Z', ch=.015)
        yield GRAPHITE, _cyl_t(x, 2.24, 6.837, .089, .052, 'Z', ch=.009)
        yield (16, 108, 135), _cyl_t(x, 2.24, 6.877, .069, .028, 'Z', ch=.006)
        yield VERMILION, _cbox_t(x+side*.24, 2.24, 6.55, .044, .11, .196)


def flank(side):
    # Leave the existing inspection covers at -4.42 and +4.46 accessible.
    for z in (-3.67, 3.67):
        yield GRAPHITE, shoulder(side, z, .01, .032, .62, .64, .064)
        for i in range(5):
            yield STEEL, shoulder(side, z+(i-2)*.105, .01, .108, .058, .49, .088)
        for end in (-1, 1):
            yield ALLOY, shoulder(side, z, .01+end*.278, .099, .52, .056, .070)

    # Aft removable field case between the RTG roof rail and wheel brow.
    z = -6.02
    yield GRAPHITE, shoulder(side, z, .045, .041, .926, .544, .082)
    yield STEEL, shoulder(side, z, .045, .154, .878, .486, .144)
    yield CERAMIC, shoulder(side, z, .045, .266, .834, .446, .08)
    for end in (-1, 1):
        strap = z+end*.28
        yield GRAPHITE, shoulder(side, strap, .045, .334, .084, .443, .056)
        yield VERMILION, shoulder(side, strap, -.056, .39, .125, .125, .056)
    yield GRAPHITE, shoulder(side, z, .045, .325, .338, .141, .038)
    yield ALLOY, shoulder(side, z, .045, .364, .23, .052, .040)


def hardware():
    yield from bridge()
    for side in (-1, 1):
        yield from flank(side)
        # Local height follows the sloping lab shoulders. The back of each
        # gasket seats on the chine, whose midpoint is (1.64, 1.67).
        for z in (-2.125, 2.125):
            def panel(u, v, depth, width, height, thickness):
                return shoulder(side, z+u, v, depth, width, height, thickness)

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
    corners = []
    for color, solid in hardware():
        if not solid.is_valid or solid.volume <= 0:
            raise ValueError("Invalid service part")
        vertices, faces = solid.tessellate(.45, .24)
        points = np.array([(p.X, p.Z, -p.Y) for p in vertices]) * .001
        part = trimesh.Trimesh(points, faces, process=False)
        # Weld only matching corners. Keep flat normals on chamfers and
        # preserve color seams where adjacent parts touch.
        normals = np.repeat(part.face_normals, 3, axis=0)
        colors = np.tile((*color, 255), (len(normals), 1))
        corners.append(np.column_stack((points[np.ravel(faces)], normals, colors)))
    data, indices = np.unique(np.vstack(corners).astype(np.float32), axis=0, return_inverse=True)
    mesh = trimesh.Trimesh(data[:, :3], indices.reshape(-1, 3), process=False)
    mesh.vertex_normals = data[:, 3:6]
    mesh.visual.vertex_colors = data[:, 6:].astype(np.uint8)
    if not np.allclose(np.linalg.norm(mesh.vertex_normals, axis=1), 1) or mesh.area_faces.min() <= 0:
        raise ValueError("Degenerate service mesh")
    path = Path(__file__).resolve().parents[1] / 'public/models/hero_service.glb'
    path.write_bytes(trimesh.exchange.gltf.export_glb(mesh, include_normals=True))
    print(f'{len(corners)} parts, {len(mesh.faces)} triangles, {path.stat().st_size} bytes')


if __name__ == '__main__':
    build()
