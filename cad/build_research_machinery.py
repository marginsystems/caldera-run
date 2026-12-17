"""
CR-07 Mobile Exo-Research Pod — OpenCASCADE B-Rep Articulated Research Machinery CAD (v4.3.0)!

Authors EVERY moving scientific & spacecraft mechanism mounted on the CR-07 research pod in
genuine chamfered & filleted OpenCASCADE B-Rep (Build123d + bd_warehouse ISO fasteners):
  1. hero_solar_yoke     — Chamfered dual-axis azimuth/elevation gimbal yoke w/ pitch actuator
  2. hero_solar_panel    — Beveled truss-framed sapphire photovoltaic wing w/ gold busbars
  3. hero_dish_yoke      — Chamfered motorized fork yoke w/ bronze sector gear & hydraulic tilt strut
  4. hero_dish_parabola  — True revolved paraboloid radio dish + finned RF amp + 3-strut feed tripod
  5. hero_lidar_mast     — Gusseted sensor mast column + anemometer cross-arm + dual pitot probes
  6. hero_lidar_spinner  — 360-deg multi-beam spinning LiDAR optical head w/ cyan laser slit
  7. hero_anemometer     — 3-cup hollow hemispherical meteorological wind anemometer rotor
  8. hero_scanner_base   — Sculpted faceted-stealth chamfered Geo-Seismic Scanner Turret (ZERO boxes!)
  9. hero_scanner_emitter— Twin finned seismic-pulse lances w/ recoil buffers & octagonal jackets
 10. hero_hull_fan       — 8-blade pitched axial cooling impeller for the 4 side turbine ducts
 11. hero_radiator_louver— Chamfered pivoting titanium RTG thermal radiator louver blade (x5 aft bay)

Coordinate convention (OpenCASCADE / Blender Z-up mm):
  +X = right (+Three.js X), +Y = rearward (-Three.js Z), +Z = up (+Three.js Y)
  Every moving sub-assembly's origin (0, 0, 0) sits on its EXACT kinematic hinge/spin pivot!

Run:
  python cad/build_research_machinery.py
"""

from __future__ import annotations
import math

import build123d as bd
from build123d import (
    Align,
    Axis,
    Box,
    BuildLine,
    BuildPart,
    BuildSketch,
    Compound,
    Cone,
    Cylinder,
    Line,
    Locations,
    Mode,
    Plane,
    Polygon,
    Pos,
    Rot,
    Shape,
    Sphere,
    Spline,
    Torus,
    chamfer,
    extrude,
    fillet,
    make_face,
    revolve,
)

from cr07_params import MM, PARAMS, three_to_cad_mm
from cad_utils import export_assembly_cad, make_iso_shcs_ring


def _p(tx: float, ty: float, tz: float) -> tuple[float, float, float]:
    return three_to_cad_mm(tx, ty, tz)


def _box_t(tx: float, ty: float, tz: float, sx: float, sy: float, sz: float, rx_t: float = 0.0, ry_t: float = 0.0, rz_t: float = 0.0) -> Shape:
    cx, cy, cz = _p(tx, ty, tz)
    b = Box(sx * MM, sz * MM, sy * MM)
    if rx_t or ry_t or rz_t:
        b = Rot(rx_t, -rz_t, ry_t) * b
    return Pos(cx, cy, cz) * b


def _cbox_t(
    tx: float,
    ty: float,
    tz: float,
    sx: float,
    sy: float,
    sz: float,
    ch: float = 0.022,
    rx_t: float = 0.0,
    ry_t: float = 0.0,
    rz_t: float = 0.0,
) -> Shape:
    """Genuine OpenCASCADE B-Rep chamfered box (machined beveled housing) placed at Three.js meters."""
    cx, cy, cz = _p(tx, ty, tz)
    b = Box(sx * MM, sz * MM, sy * MM)
    c_mm = min(ch, 0.30 * min(sx, sy, sz)) * MM
    if c_mm >= 1.8:
        try:
            b = chamfer(b.edges(), c_mm)
        except Exception:
            pass
    if rx_t or ry_t or rz_t:
        b = Rot(rx_t, -rz_t, ry_t) * b
    return Pos(cx, cy, cz) * b


def _cyl_t(tx: float, ty: float, tz: float, radius: float, length: float, axis_t: str = 'Y', ch: float = 0.0) -> Shape:
    cx, cy, cz = _p(tx, ty, tz)
    c = Cylinder(radius=radius * MM, height=length * MM)
    if ch > 0.0:
        c_mm = min(ch, 0.28 * min(radius, length)) * MM
        if c_mm >= 1.8:
            try:
                c = chamfer(c.edges(), c_mm)
            except Exception:
                pass
    if axis_t == 'X':
        c = Rot(0, 90, 0) * c
    elif axis_t == 'Z':
        c = Rot(90, 0, 0) * c
    return Pos(cx, cy, cz) * c


def _torus_t(tx: float, ty: float, tz: float, major_r: float, minor_r: float, axis_t: str = 'Y') -> Shape:
    cx, cy, cz = _p(tx, ty, tz)
    t = Torus(major_radius=major_r * MM, minor_radius=minor_r * MM)
    if axis_t == 'X':
        t = Rot(0, 90, 0) * t
    elif axis_t == 'Z':
        t = Rot(90, 0, 0) * t
    return Pos(cx, cy, cz) * t


def _capsule_t(tx: float, ty: float, tz: float, radius: float, cyl_len: float, axis_t: str = 'Z') -> Shape:
    parts = [_cyl_t(tx, ty, tz, radius, cyl_len, axis_t)]
    half = cyl_len * 0.5
    for sgn in (-1.0, 1.0):
        ox = half * sgn if axis_t == 'X' else 0.0
        oy = half * sgn if axis_t == 'Y' else 0.0
        oz = half * sgn if axis_t == 'Z' else 0.0
        cx, cy, cz = _p(tx + ox, ty + oy, tz + oz)
        parts.append(Pos(cx, cy, cz) * Sphere(radius=radius * MM))
    return Compound(parts)


def _tube_between_t(p0: tuple[float, float, float], p1: tuple[float, float, float], radius: float) -> Shape:
    """Create a rigid OpenCASCADE cylinder connecting two Three.js meter coordinates."""
    a = bd.Vector(*_p(*p0))
    b = bd.Vector(*_p(*p1))
    v = b - a
    length = v.length
    if length < 1e-3:
        return Pos(a.X, a.Y, a.Z) * Sphere(radius=radius * MM)
    mid = (a + b) * 0.5
    vn = v.normalized()
    z_ax = bd.Vector(0, 0, 1)
    cyl = Cylinder(radius=radius * MM, height=length)
    dot = max(-1.0, min(1.0, z_ax.dot(vn)))
    if dot < -0.99999:
        cyl = Rot(180, 0, 0) * cyl
    elif dot < 0.99999:
        ax = z_ax.cross(vn).normalized()
        ang = math.degrees(math.acos(dot))
        cyl = cyl.rotate(Axis((0, 0, 0), ax), ang)
    return Pos(mid.X, mid.Y, mid.Z) * cyl


# ==============================================================================
# 1. SOLAR WING GIMBAL YOKE (Azimuth rotates around Y; panel tilt pivot at y = +0.68 m!)
# ==============================================================================
def build_solar_yoke() -> dict[str, Shape]:
    rp = PARAMS['research_pod']
    piv_y = rp['solar_pivot_dy']  # 0.68 m

    gun: list[Shape] = []
    dark: list[Shape] = []
    ti: list[Shape] = []
    orange: list[Shape] = []
    chrome: list[Shape] = []

    # Rotating chamfered azimuth turntable collar & central harmonic-drive column
    gun.append(_cyl_t(0.0, 0.14, 0.0, 0.24, 0.16, 'Y', ch=0.018))
    dark.append(_cyl_t(0.0, 0.30, 0.0, 0.145, 0.24, 'Y', ch=0.014))
    ti.append(_torus_t(0.0, 0.20, 0.0, 0.245, 0.025, 'Y'))
    # Sculpted chamfered crossbeam & twin U-fork trunnion arms lifting up to panel tilt axis
    gun.append(_cbox_t(0.0, 0.42, 0.0, 0.62, 0.11, 0.17, ch=0.022))
    for side in (-1.0, 1.0):
        arm_h = piv_y - 0.38
        gun.append(_cbox_t(side * 0.26, 0.42 + arm_h * 0.5, 0.0, 0.095, arm_h, 0.145, ch=0.018))
        ti.append(_cyl_t(side * 0.28, piv_y, 0.0, 0.075, 0.12, 'X', ch=0.012))
        orange.append(_cyl_t(side * 0.35, piv_y, 0.0, 0.048, 0.04, 'X', ch=0.008))
    # Side-mounted elevation stepper motor drum + twin diagonal stabilizer struts!
    dark.append(_cyl_t(0.41, piv_y, 0.0, 0.068, 0.12, 'X', ch=0.012))
    for side in (-1.0, 1.0):
        ti.append(_tube_between_t((side * 0.13, 0.24, 0.0), (side * 0.24, 0.40, 0.0), 0.022))
    chrome.append(
        make_iso_shcs_ring(0.19 * MM, 6, 'M24-3', 24.0, 'Z', face_pos=0.225 * MM, side_sign=1.0)
    )
    return {
        'HullGunmetal': Compound(gun),
        'HullDarkSteel': Compound(dark),
        'HullTitanium': Compound(ti),
        'HullSignalRed': Compound(orange),
        'HullChrome': Compound(chrome),
    }


# ==============================================================================
# 2. SOLAR PHOTOVOLTAIC WING PANEL (Origin = tilt pivot (0, 0, 0); panel lies in XZ plane!)
# ==============================================================================
def build_solar_panel() -> dict[str, Shape]:
    rp = PARAMS['research_pod']
    w = rp['solar_panel_w']  # 1.38 m along X
    d = rp['solar_panel_d']  # 0.94 m along Z

    ti: list[Shape] = []
    dark: list[Shape] = []
    cells: list[Shape] = []
    gold: list[Shape] = []
    orange: list[Shape] = []

    # Machined central pivot axle sleeve & twin chamfered under-frame stiffening spars (strictly >= 14 mm below dark backing!)
    dark.append(_cyl_t(0.0, 0.0, 0.0, 0.046, 0.46, 'X', ch=0.008))
    for sx in (-0.22, 0.22):
        ti.append(_cbox_t(sx, 0.022, 0.0, 0.055, 0.044, d * 0.88, ch=0.008))
    # Outer aerospace anodized chamfered titanium perimeter truss frame
    py = 0.095
    frame_t = 0.058
    frame_h = 0.048
    ti.append(_cbox_t(0.0, py, -d * 0.5 + frame_t * 0.5, w, frame_h, frame_t, ch=0.011))
    ti.append(_cbox_t(0.0, py,  d * 0.5 - frame_t * 0.5, w, frame_h, frame_t, ch=0.011))
    ti.append(_cbox_t(-w * 0.5 + frame_t * 0.5, py, 0.0, frame_t, frame_h, d - frame_t * 1.6, ch=0.011))
    ti.append(_cbox_t( w * 0.5 - frame_t * 0.5, py, 0.0, frame_t, frame_h, d - frame_t * 1.6, ch=0.011))
    # Center chamfered structural mullion dividing the wing into twin foldable array halves
    ti.append(_cbox_t(0.0, py, 0.0, 0.058, frame_h, d - frame_t * 1.6, ch=0.010))
    # 4 corner beveled mission-crimson tie-down bumpers (+28 mm taller than perimeter frame -> ZERO coplanar top/bottom!)
    for sx in (-1.0, 1.0):
        for sz in (-1.0, 1.0):
            orange.append(_cbox_t(sx * (w * 0.5 - 0.02), py, sz * (d * 0.5 - 0.02), 0.095, 0.078, 0.095, ch=0.016))
    for sz in (-0.32, 0.32):
        orange.append(_cyl_t(0.0, py + 0.018, sz, 0.032, 0.11, 'Z', ch=0.006))

    # Dark composite backing substrate plate (y = 0.079..0.091 -> >= 10 mm clear of frame bottom 0.071, spars 0.044 & cells 0.111!)
    dark.append(_box_t(0.0, py - 0.010, 0.0, w - 0.14, 0.012, d - 0.14))

    # Deep-sapphire monocrystalline photovoltaic silicon cell grid (2 halves x busbars stepped cleanly!)
    cell_y = py + 0.008
    for half in (-1.0, 1.0):
        hx0 = half * (w * 0.25)
        hw = (w * 0.5) - 0.11
        hd = d - 0.14
        cells.append(_box_t(hx0, cell_y, 0.0, hw, 0.016, hd))
        # Gold-copper busbar collector strips cleanly proud by +12 mm (ZERO coplanar shimmer!)
        for ci in range(-2, 3):
            gx = hx0 + (ci / 5.0) * hw
            gold.append(_box_t(gx, cell_y + 0.013, 0.0, 0.012, 0.008, hd - 0.02))
        for ri in range(-1, 2):
            gz = (ri / 3.0) * hd
            gold.append(_box_t(hx0, cell_y + 0.013, gz, hw - 0.02, 0.008, 0.012))

    return {
        'HullTitanium': Compound(ti),
        'HullDarkSteel': Compound(dark),
        'SolarCellBlue': Compound(cells),
        'SolarBusGold': Compound(gold),
        'HullSignalRed': Compound(orange),
    }


# ==============================================================================
# 3. DEEP-SPACE RADIO DISH AZIMUTH YOKE (Origin at pedestal top; elevation trunnion at y = +0.72 m!)
# ==============================================================================
def build_dish_yoke() -> dict[str, Shape]:
    rp = PARAMS['research_pod']
    piv_y = rp['dish_pivot_dy']  # 0.72 m

    gun: list[Shape] = []
    dark: list[Shape] = []
    ti: list[Shape] = []
    bronze: list[Shape] = []
    orange: list[Shape] = []

    # Chamfered motorized azimuth slip-ring base & gear housing
    gun.append(_cyl_t(0.0, 0.16, 0.0, 0.28, 0.20, 'Y', ch=0.020))
    ti.append(_torus_t(0.0, 0.24, 0.0, 0.285, 0.028, 'Y'))
    dark.append(_cyl_t(0.0, 0.34, 0.0, 0.175, 0.20, 'Y', ch=0.016))
    # Heavy machined chamfered fork yoke supporting the parabolic dish trunnion at y = +0.72 m
    gun.append(_cbox_t(0.0, 0.44, 0.0, 0.56, 0.12, 0.18, ch=0.024))
    for side in (-1.0, 1.0):
        gun.append(_cbox_t(side * 0.24, 0.59, 0.0, 0.095, 0.34, 0.16, ch=0.020))
        bronze.append(_cyl_t(side * 0.27, piv_y, 0.0, 0.084, 0.12, 'X', ch=0.014))
        orange.append(_cyl_t(side * 0.34, piv_y, 0.0, 0.052, 0.04, 'X', ch=0.008))
        ti.append(_tube_between_t((side * 0.15, 0.26, 0.0), (side * 0.23, 0.43, 0.0), 0.024))
    # Side elevation drive gear-motor canister + harmonic brake housing
    dark.append(_cyl_t(-0.40, piv_y, -0.04, 0.076, 0.14, 'X', ch=0.014))
    return {
        'HullGunmetal': Compound(gun),
        'HullDarkSteel': Compound(dark),
        'HullTitanium': Compound(ti),
        'ArmBronze': Compound(bronze),
        'HullSignalRed': Compound(orange),
    }


# ==============================================================================
# 4. REVOLVED HIGH-GAIN DEEP-SPACE PARABOLIC RADIO DISH
# ==============================================================================
def build_dish_parabola() -> dict[str, Shape]:
    rp = PARAMS['research_pod']
    R = rp['dish_radius'] * MM  # 560 mm radius -> 1.12 m diameter!
    depth = 205.0
    thick = 18.0
    focal_z = 500.0
    vertex_z = 95.0

    n_pts = 12
    outer_pts = []
    inner_pts = []
    for i in range(n_pts + 1):
        u = i / n_pts
        r = 12.0 + u * (R - 12.0)
        z = (u * u) * depth
        inner_pts.append((r, z))
    for i in range(n_pts, -1, -1):
        u = i / n_pts
        r = 12.0 + u * (R - 12.0)
        z = (u * u) * depth - thick
        outer_pts.append((r, z))

    profile_pts = inner_pts + outer_pts + [inner_pts[0]]
    with BuildPart() as bp_dish:
        with BuildSketch(Plane.XZ):
            Polygon(*profile_pts, align=None)
        revolve(axis=Axis.Z, revolution_arc=360.0)
    dish_shell = Pos(0, -vertex_z, 0) * Rot(90, 0, 0) * bp_dish.part

    lip_z_t = (vertex_z + depth) / MM
    rim_ring = _torus_t(0.0, 0.0, lip_z_t, R / MM, 0.024, 'Z')

    gun: list[Shape] = []
    dark: list[Shape] = []
    ti: list[Shape] = [rim_ring]
    gold: list[Shape] = []
    orange: list[Shape] = []
    glow: list[Shape] = []

    # Rear cylindrical RF amplifier housing with 6 radial machined cooling fins + counterweight!
    gun.append(_cyl_t(0.0, 0.0, -0.02, 0.165, 0.26, 'Z', ch=0.018))
    dark.append(_cyl_t(0.0, 0.0, -0.18, 0.125, 0.14, 'Z', ch=0.014))
    ti.append(_cyl_t(0.0, 0.0, 0.0, 0.052, 0.44, 'X', ch=0.008))
    for k in range(6):
        a = (k / 6.0) * math.tau
        ca, sa = math.cos(a), math.sin(a)
        p0 = (0.14 * ca, 0.14 * sa, -0.05)
        # Keep rear spider struts cleanly >= 28 mm behind curved paraboloid back face everywhere!
        p1 = ((R / MM - 0.06) * ca, (R / MM - 0.06) * sa, (vertex_z + depth - 102.0) / MM)
        gun.append(_tube_between_t(p0, p1, 0.019))
        # Radial cooling fin clocked +30 deg halfway between spider struts & proud of 0.165 m RF drum -> ZERO overlap!
        af = ((k + 0.5) / 6.0) * math.tau
        cf, sf = math.cos(af), math.sin(af)
        ti.append(_cbox_t(0.205 * cf, 0.205 * sf, -0.04, 0.058, 0.022, 0.16, ch=0.005, rz_t=math.degrees(af)))

    # 3-strut angled titanium tripod holding the copper-gold Cassegrain feed horn at focus!
    feed_z_t = (vertex_z + focal_z) / MM
    for k in range(3):
        a = (k / 3.0) * math.tau + math.radians(30.0)
        p_rim = ((R / MM - 0.06) * math.cos(a), (R / MM - 0.06) * math.sin(a), (vertex_z + depth * 0.78) / MM)
        p_tip = (0.04 * math.cos(a), 0.04 * math.sin(a), feed_z_t - 0.03)
        ti.append(_tube_between_t(p_rim, p_tip, 0.016))

    gold.append(_cyl_t(0.0, 0.0, feed_z_t, 0.11, 0.07, 'Z', ch=0.012))
    orange.append(_torus_t(0.0, 0.0, feed_z_t + 0.032, 0.085, 0.016, 'Z'))
    dark.append(_cyl_t(0.0, 0.0, (vertex_z + 110.0) / MM, 0.058, 0.22, 'Z', ch=0.010))
    glow.append(_cyl_t(0.0, 0.0, feed_z_t + 0.058, 0.035, 0.024, 'Z'))

    return {
        'HullArmorLight': dish_shell,
        'HullGunmetal': Compound(gun),
        'HullDarkSteel': Compound(dark),
        'HullTitanium': Compound(ti),
        'SolarBusGold': Compound(gold),
        'HullSignalRed': Compound(orange),
        'ResearchCyanGlow': Compound(glow),
    }


# ==============================================================================
# 5. MULTI-BEAM LIDAR MAST, SPINNING LIDAR OPTICAL HEAD & 3-CUP WIND ANEMOMETER
# ==============================================================================
def build_lidar_mast() -> dict[str, Shape]:
    rp = PARAMS['research_pod']
    anem_x = rp['anemometer_dx']
    anem_y = rp['anemometer_dy']

    gun: list[Shape] = []
    ti: list[Shape] = []
    dark: list[Shape] = []
    orange: list[Shape] = []

    gun.append(_cyl_t(0.0, 0.44, 0.0, 0.074, 0.78, 'Y', ch=0.012))
    for k in range(3):
        a = (k / 3.0) * math.tau
        p0 = (0.20 * math.cos(a), 0.10, 0.20 * math.sin(a))
        p1 = (0.06 * math.cos(a), 0.44, 0.06 * math.sin(a))
        ti.append(_tube_between_t(p0, p1, 0.020))

    gun.append(_cyl_t(0.0, 0.79, 0.0, 0.160, 0.060, 'Y', ch=0.012))
    ti.append(_cyl_t(0.0, 1.18, 0.0, 0.044, 0.42, 'Y', ch=0.008))
    ti.append(_cyl_t(0.04, anem_y - 0.08, 0.0, 0.022, anem_x + 0.24, 'X', ch=0.005))
    gun.append(_cyl_t(anem_x, anem_y - 0.04, 0.0, 0.032, 0.09, 'Y', ch=0.006))
    dark.append(_cyl_t(-0.20, anem_y - 0.04, 0.0, 0.042, 0.16, 'Y', ch=0.008))
    orange.append(_torus_t(-0.20, anem_y - 0.04, 0.0, 0.048, 0.012, 'Y'))
    ti.append(_cyl_t(0.0, anem_y + 0.04, 0.0, 0.088, 0.072, 'Y', ch=0.014))
    orange.append(_cyl_t(0.0, anem_y + 0.095, 0.0, 0.046, 0.040, 'Y', ch=0.008))

    return {
        'HullGunmetal': Compound(gun),
        'HullTitanium': Compound(ti),
        'HullDarkSteel': Compound(dark),
        'HullSignalRed': Compound(orange),
    }


def build_lidar_spinner() -> dict[str, Shape]:
    """360-degree spinning multi-beam LiDAR optical turret (origin at bottom center of spinner)."""
    dark: list[Shape] = []
    ti: list[Shape] = []
    glass: list[Shape] = []
    glow: list[Shape] = []
    orange: list[Shape] = []

    ti.append(_cyl_t(0.0, 0.03, 0.0, 0.138, 0.055, 'Y', ch=0.010))
    glass.append(_cyl_t(0.0, 0.115, 0.0, 0.128, 0.115, 'Y'))
    glow.append(_cbox_t(0.0, 0.115, 0.132, 0.085, 0.065, 0.024, ch=0.004))
    orange.append(_cbox_t(0.0, 0.115, -0.132, 0.095, 0.055, 0.024, ch=0.004))
    dark.append(_cyl_t(0.0, 0.195, 0.0, 0.140, 0.052, 'Y', ch=0.010))
    for k in range(6):
        a = (k / 6.0) * math.tau
        ti.append(_cbox_t(0.136 * math.cos(a), 0.195, 0.136 * math.sin(a), 0.020, 0.048, 0.032, ch=0.004, ry_t=-math.degrees(a)))

    return {
        'HullTitanium': Compound(ti),
        'HullDarkSteel': Compound(dark),
        'HullArmoredGlass': Compound(glass),
        'ResearchCyanGlow': Compound(glow),
        'HullSignalRed': Compound(orange),
    }


def build_anemometer() -> dict[str, Shape]:
    """3-cup hollow hemispherical meteorological wind anemometer rotor spinning around Y."""
    ti: list[Shape] = []
    orange: list[Shape] = []

    ti.append(_cyl_t(0.0, 0.04, 0.0, 0.032, 0.08, 'Y', ch=0.006))
    arm_len = 0.21
    cup_r = 0.055
    for k in range(3):
        a = (k / 3.0) * math.tau
        ca, sa = math.cos(a), math.sin(a)
        ti.append(_tube_between_t((0.0, 0.055, 0.0), (arm_len * ca, 0.055, arm_len * sa), 0.009))
        cx, cy, cz = _p(arm_len * ca, 0.055, arm_len * sa)
        outer_s = Sphere(radius=cup_r * MM)
        inner_s = Sphere(radius=(cup_r - 0.010) * MM)
        cut_box = Pos(cup_r * MM, 0, 0) * Box(cup_r * 2.2 * MM, cup_r * 2.4 * MM, cup_r * 2.4 * MM)
        cup = (outer_s - inner_s) - cut_box
        cup = Pos(cx, cy, cz) * Rot(0, 0, math.degrees(-a)) * cup
        orange.append(cup)

    return {
        'HullTitanium': Compound(ti),
        'HullSignalRed': Compound(orange),
    }


# ==============================================================================
# 6. SCULPTED FACETED-STEALTH GEO-SEISMIC SCANNER TURRET & TWIN PULSE LANCES!
#    Replaces the old sharp Minecraft box with true chamfered aerospace B-Rep geometry!
# ==============================================================================
def _make_faceted_turret_hull() -> Shape:
    """
    Build a sleek low-slung, aggressively beveled octagonal/stealth-armored turret shell in OpenCASCADE:
    - Tapered aerodynamic front glacis & chamfered roof bevels (48 mm B-Rep chamfers!)
    - Sloped lower cheek chines matching the CR-07 landship hull design language!
    """
    # Cross-section in Three.js XY plane (CAD XZ plane): wide beltline tapering inward to beveled armored deck
    pts = [
        (-0.62 * MM, 0.16 * MM),
        ( 0.62 * MM, 0.16 * MM),
        ( 0.86 * MM, 0.36 * MM),
        ( 0.86 * MM, 0.64 * MM),
        ( 0.56 * MM, 0.92 * MM),
        (-0.56 * MM, 0.92 * MM),
        (-0.86 * MM, 0.64 * MM),
        (-0.86 * MM, 0.36 * MM),
    ]
    # Extrude from Three.js z = +0.92 (front) to z = -1.22 (rear), i.e. CAD Y = -0.92 -> +1.22 (length = 2.14 m)
    y0 = -0.92 * MM
    length = 2.14 * MM
    with BuildPart() as bp:
        with BuildSketch(Plane.XZ.offset(-y0)):
            Polygon(*pts, align=None)
        extrude(amount=-length)
    hull = bp.part

    # Sculpted aerodynamic nose bevels cutting front left/right corners at 28 deg + sloped top-front stealth glacis!
    for side in (-1.0, 1.0):
        nose_cut = _box_t(side * 0.94, 0.56, 0.82, 0.60, 1.20, 1.10, ry_t=-side * 28.0)
        rear_cut = _box_t(side * 0.98, 0.56, -1.16, 0.55, 1.20, 0.85, ry_t=side * 22.0)
        hull = (hull - nose_cut) - rear_cut
    top_nose_cut = _box_t(0.0, 1.10, 0.92, 2.20, 0.55, 0.95, rx_t=-24.0)
    hull = hull - top_nose_cut

    # Genuine OpenCASCADE 38 mm chamfer across ALL exterior turret edges -> catches crisp soft rim highlights!
    try:
        hull = chamfer(hull.edges(), 38.0)
    except Exception:
        try:
            hull = chamfer(hull.edges(), 24.0)
        except Exception:
            pass
    return hull


def build_scanner_base() -> dict[str, Shape]:
    """Sculpted chamfered aerospace Planetary Geo-Scanner Turret Pod (rotates in yaw around Y)."""
    ceramic: list[Shape] = []
    slate: list[Shape] = []
    gun: list[Shape] = []
    dark: list[Shape] = []
    ti: list[Shape] = []
    orange: list[Shape] = []
    teal: list[Shape] = []
    glow: list[Shape] = []
    glass: list[Shape] = []
    chrome: list[Shape] = []

    # 1) Precision-machined chamfered slew-bearing collar + lower armored turret ring guard
    gun.append(_cyl_t(0.0, 0.09, 0.0, 0.85, 0.16, 'Y', ch=0.022))
    ti.append(_torus_t(0.0, 0.16, 0.0, 0.84, 0.026, 'Y'))

    # 2) Sculpted faceted-stealth chamfered main armored turret hull (ZERO sharp boxes!)
    ceramic.append(_make_faceted_turret_hull())

    # 3) Raised chamfered top armored equipment deck spine & panoramic commander optronics cupola!
    slate.append(_cbox_t(0.0, 0.94, -0.34, 0.96, 0.12, 1.48, ch=0.030))
    # Circular chamfered panoramic optronics cupola on dorsal right-rear + smoked glass 360-deg vision ring + 8 ISO bolts!
    gun.append(_cyl_t(0.24, 1.07, -0.46, 0.28, 0.16, 'Y', ch=0.024))
    glass.append(_cyl_t(0.24, 1.09, -0.46, 0.255, 0.075, 'Y'))
    slate.append(_cyl_t(0.24, 1.18, -0.46, 0.27, 0.065, 'Y', ch=0.018))
    cx_c, cy_c, cz_c = _p(0.24, 1.01, -0.46)
    chrome.append(
        Pos(cx_c, cy_c, 0)
        * make_iso_shcs_ring(0.24 * MM, 6, 'M24-3', 20.0, 'Z', face_pos=cz_c + 0.005 * MM, side_sign=1.0)
    )
    # Swept aerodynamic shark-fin dorsal laser-comm telemetry blade on dorsal port-rear!
    slate.append(_cbox_t(-0.26, 1.14, -0.66, 0.12, 0.30, 0.56, ch=0.024, rx_t=-18.0))
    orange.append(_cbox_t(-0.26, 1.31, -0.74, 0.08, 0.07, 0.20, ch=0.012))

    # 4) Sculpted cheek armor blisters, recessed side access hatches & articulated twin spectrograph optical pods!
    for side in (-1.0, 1.0):
        # Chamfered side cheek applique armor plate + tactical expedition-teal chevron
        slate.append(_cbox_t(side * 0.87, 0.50, -0.42, 0.09, 0.34, 1.02, ch=0.020))
        teal.append(_cbox_t(side * 0.90, 0.52, 0.02, 0.07, 0.30, 0.42, ch=0.014))
        # Twin side circular optical spectrograph gimbal drums with stepped titanium lens hoods & cyan sapphire optics!
        gun.append(_cyl_t(side * 0.98, 0.58, 0.40, 0.23, 0.34, 'X', ch=0.028))
        ti.append(_torus_t(side * 1.16, 0.58, 0.40, 0.215, 0.032, 'X'))
        orange.append(_torus_t(side * 1.10, 0.58, 0.40, 0.238, 0.020, 'X'))
        dark.append(_cyl_t(side * 1.15, 0.58, 0.40, 0.17, 0.04, 'X'))
        glow.append(_cyl_t(side * 1.185, 0.58, 0.40, 0.145, 0.032, 'X'))
        # Strapped lateral cryogenic coolant accumulator cylinder tucked cleanly along the rear turret flank!
        ti.append(_capsule_t(side * 0.78, 0.56, -1.28, 0.105, 0.42, 'Z'))
        for sz_c in (-1.14, -1.42):
            gun.append(_torus_t(side * 0.78, 0.56, sz_c, 0.118, 0.018, 'Z'))
        # Forged turret roof crew grab-rail
        ti.append(_cyl_t(side * 0.52, 1.04, 0.14, 0.016, 0.76, 'Z'))
        for gz in (-0.22, 0.50):
            ti.append(_cyl_t(side * 0.52, 0.96, gz, 0.016, 0.16, 'Y'))

    # 5) Chamfered tapered rear cryogenic power-capacitor bustle with bold vertical titanium heatsink fins!
    dark.append(_cbox_t(0.0, 0.56, -1.36, 1.16, 0.54, 0.48, ch=0.055))
    slate.append(_cbox_t(0.0, 0.85, -1.32, 1.04, 0.12, 0.40, ch=0.024))
    for rx in (-0.40, -0.20, 0.0, 0.20, 0.40):
        ti.append(_cbox_t(rx, 0.56, -1.60, 0.048, 0.44, 0.16, ch=0.010))

    # 6) Sculpted chamfered forward armored gimbal trunnion cradle framing the twin seismic emitter lances!
    gun.append(_cbox_t(0.0, 0.58, 0.86, 0.96, 0.48, 0.44, ch=0.048))
    for side in (-1.0, 1.0):
        # Twin side trunnion bearing caps on the mantlet cradle
        ti.append(_cyl_t(side * 0.50, 0.58, 0.90, 0.14, 0.12, 'X', ch=0.016))
        orange.append(_cyl_t(side * 0.57, 0.58, 0.90, 0.075, 0.036, 'X', ch=0.008))

    return {
        'HullArmorLight': Compound(ceramic),
        'HullArmorSlate': Compound(slate),
        'HullGunmetal': Compound(gun),
        'HullDarkSteel': Compound(dark),
        'HullTitanium': Compound(ti),
        'HullSignalRed': Compound(orange),
        'HullTeal': Compound(teal),
        'ResearchCyanGlow': Compound(glow),
        'HullArmoredGlass': Compound(glass),
        'HullChrome': Compound(chrome),
    }


def build_scanner_emitter() -> dict[str, Shape]:
    """
    Twin OpenCASCADE Chamfered Seismic-Pulse & Core-Spectrometer Lances!
    Origin (0, 0, 0) = elevation trunnion pivot; extends along +Z (total reach = 2.48 m -> clears dish & LiDAR!).
    """
    gun: list[Shape] = []
    dark: list[Shape] = []
    ti: list[Shape] = []
    gold: list[Shape] = []
    glow: list[Shape] = []
    chrome: list[Shape] = []

    # Sculpted chamfered armored elevation mantlet block + twin hydraulic recoil damper pistons!
    gun.append(_cbox_t(0.0, 0.0, 0.30, 0.72, 0.36, 0.68, ch=0.046))
    for side in (-1.0, 1.0):
        bx = side * 0.22
        # Top recoil damper hydraulic cylinder + brushed chrome rod!
        gun.append(_cyl_t(bx, 0.17, 0.58, 0.044, 0.48, 'Z', ch=0.008))
        chrome.append(_cyl_t(bx, 0.17, 0.96, 0.024, 0.36, 'Z'))
        # Main precision-bored plasma/seismic pulse barrel (z = 0.35 .. 2.38 m)
        dark.append(_cyl_t(bx, 0.02, 1.36, 0.066, 2.02, 'Z', ch=0.010))
        # Outer chamfered ventilated titanium cooling jacket sleeve
        ti.append(_cyl_t(bx, 0.02, 0.96, 0.094, 0.92, 'Z', ch=0.016))
        # 5 machined gold-copper electromagnetic induction coils cleanly proud of barrel!
        for cz in (1.52, 1.72, 1.92, 2.12, 2.28):
            gold.append(_torus_t(bx, 0.02, cz, 0.086, 0.019, 'Z'))
        # Beveled titanium muzzle crown + glowing cyan emitter ring!
        ti.append(_cyl_t(bx, 0.02, 2.40, 0.084, 0.14, 'Z', ch=0.016))
        glow.append(_torus_t(bx, 0.02, 2.47, 0.062, 0.016, 'Z'))
    # Chamfered twin-rail stabilizer bridge & under-barrel optical laser rangefinder pod!
    gun.append(_cbox_t(0.0, 0.02, 1.48, 0.40, 0.085, 0.20, ch=0.016))
    ti.append(_cyl_t(0.0, -0.11, 0.92, 0.048, 1.05, 'Z', ch=0.010))
    glow.append(_cyl_t(0.0, -0.11, 1.47, 0.036, 0.028, 'Z'))

    return {
        'HullGunmetal': Compound(gun),
        'HullDarkSteel': Compound(dark),
        'HullTitanium': Compound(ti),
        'SolarBusGold': Compound(gold),
        'ResearchCyanGlow': Compound(glow),
        'HullChrome': Compound(chrome),
    }


# ==============================================================================
# 7. SPINNING SIDE AXIAL COOLING TURBINE FAN (x4 GPU-instanced inside hull side ducts!)
# ==============================================================================
def build_hull_fan() -> dict[str, Shape]:
    """8-blade pitched chamfered axial cooling impeller spinning around local X."""
    ti: list[Shape] = []
    gun: list[Shape] = []
    orange: list[Shape] = []

    gun.append(_cyl_t(0.0, 0.0, 0.0, 0.105, 0.11, 'X', ch=0.014))
    orange.append(_cyl_t(0.062, 0.0, 0.0, 0.062, 0.032, 'X', ch=0.008))
    orange.append(_cyl_t(-0.062, 0.0, 0.0, 0.062, 0.032, 'X', ch=0.008))
    for k in range(8):
        a = (k / 8.0) * math.tau
        blade = Box(0.032 * MM, 0.088 * MM, 0.23 * MM)
        try:
            blade = chamfer(blade.edges(), 5.0)
        except Exception:
            pass
        blade = Rot(0, 0, 26.0) * blade
        blade = Rot(math.degrees(a), 0, 0) * (Pos(0, 0, 0.215 * MM) * blade)
        ti.append(blade)

    return {
        'HullTitanium': Compound(ti),
        'HullGunmetal': Compound(gun),
        'HullSignalRed': Compound(orange),
    }


# ==============================================================================
# 8. ACTIVE AFT RTG THERMAL RADIATOR LOUVER BLADE (x5 GPU-instanced, pivots open on boost!)
# ==============================================================================
def build_radiator_louver() -> dict[str, Shape]:
    """Single beveled titanium active thermal louver vane pivoting around local X."""
    ti: list[Shape] = []
    gun: list[Shape] = []

    ti.append(_cbox_t(0.0, 0.0, 0.0, 1.40, 0.028, 0.155, ch=0.006))
    gun.append(_cyl_t(0.0, 0.0, 0.0, 0.022, 1.48, 'X', ch=0.005))
    return {
        'HullTitanium': Compound(ti),
        'HullGunmetal': Compound(gun),
    }


def build_all() -> None:
    print('[CAD] Building CR-07 Articulated Research Pod Machinery v4.3.0 (Chamfered OpenCASCADE B-Rep)...')
    assemblies = [
        ('hero_solar_yoke', build_solar_yoke(), 3.0, 0.22),
        ('hero_solar_panel', build_solar_panel(), 3.0, 0.22),
        ('hero_dish_yoke', build_dish_yoke(), 3.0, 0.22),
        ('hero_dish_parabola', build_dish_parabola(), 2.5, 0.18),
        ('hero_lidar_mast', build_lidar_mast(), 2.5, 0.20),
        ('hero_lidar_spinner', build_lidar_spinner(), 2.0, 0.18),
        ('hero_anemometer', build_anemometer(), 2.0, 0.18),
        ('hero_scanner_base', build_scanner_base(), 3.2, 0.20),
        ('hero_scanner_emitter', build_scanner_emitter(), 2.5, 0.20),
        ('hero_hull_fan', build_hull_fan(), 2.5, 0.22),
        ('hero_radiator_louver', build_radiator_louver(), 2.5, 0.22),
    ]
    for name, parts, ltol, atol in assemblies:
        export_assembly_cad(name, parts, linear_tol_mm=ltol, angular_tol_rad=atol)
    print('[CAD] ALL 11 Chamfered Research Pod Machinery STEP & STL exports complete!')


if __name__ == '__main__':
    build_all()
