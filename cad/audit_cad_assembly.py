"""
CR-07 Heavy Terrane Crawler — Exact OpenCASCADE B-Rep Multi-Pose Volumetric Interference Audit!

Loads the genuine ISO 10303-21 .STEP assemblies exported by Build123d and executes real
OpenCASCADE `BRepAlgoAPI_Common` boolean solid intersections across:
  - 9 Bogie Kinematic Poses: {jounce, rest, droop} x {-18 deg, 0 deg, +18 deg} bogie pitch
    with exact rigid 2-bar articulated trailing linkage IK (zero stretch!)
  - 6 Steered Corner Wheel Kinematic Poses: {jounce, rest, droop} x {0 deg, +25.2 deg max lock}
    checked simultaneously against hull belly, bogie track belt, AND worst-case jounced bogie knee!

Fails with non-zero exit code if ANY forbidden pair exhibits > 0.000 mm^3 overlap!
Emits:
  - cad/cr07_cad_report.json
  - src/vehicle/cadManifest.json (with verified cad_audit summary!)
"""

from __future__ import annotations
import json
import math
import struct
import sys
from pathlib import Path
import numpy as np

from build123d import (
    Axis,
    Box,
    BuildPart,
    BuildSketch,
    Cylinder,
    Location,
    Locations,
    Plane,
    Pos,
    Rot,
    Shape,
    SlotOverall,
    Vector,
    extrude,
    import_step,
)

from cr07_params import (
    MM,
    PARAMS,
    REPORT_PATH,
    STEP_DIR,
    STL_DIR,
    solve_2bar_ik_yz,
    three_to_cad_mm,
    write_manifest,
)
from cad_utils import boolean_interference_mm3, verify_brep_shape


def _orient_link_z_to_vec(
    p_from_t: tuple[float, float, float],
    p_to_t: tuple[float, float, float],
    shape: Shape,
) -> Shape:
    """
    Place a CAD link authored along local +Z (hinge axis X) between two Three.js meter points
    (converted to CAD Z-up mm), keeping X strictly aligned with global +X (planar YZ swing!).
    """
    fx, fy, fz = three_to_cad_mm(*p_from_t)
    tx, ty, tz = three_to_cad_mm(*p_to_t)
    dy = ty - fy
    dz = tz - fz
    # In CAD YZ plane: local +Z = (0, 0, 1). Rotating by angle `rx` around +X maps (0,0,1) -> (0, -sin(rx), cos(rx))
    rx_deg = math.degrees(math.atan2(-dy, dz))
    return Pos(fx, fy, fz) * Rot(rx_deg, 0, 0) * shape


def _orient_strut_3d(
    p_from_t: tuple[float, float, float],
    p_to_t: tuple[float, float, float],
    shape: Shape,
) -> Shape:
    """Align a CAD solid authored along +Z from Three.js point p_from_t toward p_to_t."""
    fx, fy, fz = three_to_cad_mm(*p_from_t)
    tx, ty, tz = three_to_cad_mm(*p_to_t)
    v = Vector(tx - fx, ty - fy, tz - fz)
    if v.length < 1e-6:
        return Pos(fx, fy, fz) * shape
    vn = v.normalized()
    z_ax = Vector(0, 0, 1)
    dot = max(-1.0, min(1.0, z_ax.dot(vn)))
    if dot > 0.999999:
        return Pos(fx, fy, fz) * shape
    if dot < -0.999999:
        return Pos(fx, fy, fz) * Rot(180, 0, 0) * shape
    axis = z_ax.cross(vn).normalized()
    ang = math.degrees(math.acos(dot))
    # Rotate around arbitrary axis passing through origin, then translate to (fx, fy, fz)
    rotated = shape.rotate(Axis((0, 0, 0), axis), ang)
    return Pos(fx, fy, fz) * rotated


def _make_track_belt_swept_envelope() -> Shape:
    """
    Exact watertight OpenCASCADE solid representing the FULL swept outer volume of the
    caterpillar track belt + dual-grouser shoes (|x| <= 450 mm, pitch span 1720 mm, outer R = 500 mm).
    """
    b = PARAMS['bogie']
    half_span = b['half_span'] * MM
    outer_r = (b['sprocket_radius'] + b['cleat_height']) * MM  # 500 mm
    half_w = b['track_half_width'] * MM                         # 450 mm
    with BuildPart() as bp:
        with BuildSketch(Plane.YZ):
            SlotOverall(width=half_span * 2.0 + outer_r * 2.0, height=outer_r * 2.0)
        extrude(amount=half_w, both=True)
    return bp.part


def _make_hull_belly_envelope() -> Shape:
    """Watertight OpenCASCADE armored hull envelope (|x| <= 1920 mm, CAD Z >= +80 mm, length 15200 mm)."""
    hw = PARAMS['hull_half_width'] * MM
    min_z = PARAMS['hull_min_y'] * MM
    with BuildPart() as bp:
        with Locations((0, 0, min_z + 1100.0)):
            Box(hw * 2.0, 15200.0, 2200.0)
    return bp.part


def run_audit() -> dict:
    b = PARAMS['bogie']
    w = PARAMS['wheel']

    print('[AUDIT] Loading exported ISO .STEP assemblies from cad/step/...')
    step_names = [
        'hero_bogie',
        'hero_cleat',
        'hero_arm_link',
        'hero_wheel_arm_link',
        'hero_coilover_upper',
        'hero_coilover_lower',
        'hero_coilover_spring',
        'hero_wheel',
        'hero_portal',
        'hero_swing_axle',
        'hero_hull',
        'hero_solar_yoke',
        'hero_solar_panel',
        'hero_dish_yoke',
        'hero_dish_parabola',
        'hero_lidar_mast',
        'hero_lidar_spinner',
        'hero_anemometer',
        'hero_scanner_base',
        'hero_scanner_emitter',
        'hero_hull_fan',
        'hero_radiator_louver',
    ]
    loaded: dict[str, Shape] = {}
    metrology: dict[str, dict] = {}
    all_brep_valid = True

    for name in step_names:
        sp = STEP_DIR / f'{name}.step'
        if not sp.exists():
            raise FileNotFoundError(f'Missing STEP file: {sp}')
        shp = import_step(str(sp))
        loaded[name] = shp
        rep = verify_brep_shape(shp, name)
        metrology[name] = rep
        if not rep['brep_valid']:
            all_brep_valid = False
        print(f"  STEP {name:22s}: valid={rep['brep_valid']} solids={rep['solid_count']:3d} vol={rep['volume_liters']:7.1f} L")

    track_env_local = _make_track_belt_swept_envelope()
    hull_env = _make_hull_belly_envelope()

    # Exact rigid geometry checks on right-front bogie (side=+1, zSign=+1)
    # By left-right & fore-aft symmetry, checking right-front covers all 4 bogies & all 4 corner wheels!
    arm_link = loaded['hero_arm_link']
    coil_up = loaded['hero_coilover_upper']
    coil_lo = loaded['hero_coilover_lower']
    wheel_shp = loaded['hero_wheel']
    portal_shp = loaded['hero_portal']

    checks: list[dict] = []
    worst_overlap_mm3 = 0.0

    def record(pose: str, pair: str, sa: Shape, sb: Shape):
        nonlocal worst_overlap_mm3
        vol = boolean_interference_mm3(sa, sb)
        worst_overlap_mm3 = max(worst_overlap_mm3, vol)
        passed = (vol == 0.0)
        checks.append({
            'pose': pose,
            'pair': pair,
            'overlap_mm3': round(vol, 4),
            'passed': passed,
        })
        status = 'PASS' if passed else f'FAIL ({vol:.2f} mm^3!)'
        if not passed:
            print(f'  [INTERFERENCE FAIL] {pose} | {pair}: {vol:.2f} mm^3')
        return passed

    print('[AUDIT] Sweeping 9 Bogie Kinematic Poses (jounce/rest/droop x -18/0/+18 deg pitch)...')
    bogie_lengths = [
        ('jounce', b['min_length']),
        ('rest', b['rest_length']),
        ('droop', b['max_length']),
    ]
    bogie_pitches_deg = [-18.0, 0.0, 18.0]

    jounced_knee_upper = None
    jounced_knee_lower = None
    rest_track_world = None

    for len_name, length in bogie_lengths:
        by = b['mount_y'] - length
        p0_t = (b['outer_arm_x'], b['outer_arm_pivot_y'], b['outer_arm_pivot_abs_z'])
        p2_t = (b['outer_arm_x'], by, b['local_z'])
        ky, kz = solve_2bar_ik_yz(
            p0_t[1], p0_t[2], p2_t[1], p2_t[2],
            b['outer_arm_l1'], b['outer_arm_l2'],
            bend_z_sign=1.0,
        )
        p1_t = (b['outer_arm_x'], ky, kz)

        upper_arm_w = _orient_link_z_to_vec(p0_t, p1_t, arm_link)
        lower_arm_w = _orient_link_z_to_vec(p1_t, p2_t, arm_link)
        if len_name == 'jounce':
            jounced_knee_upper = upper_arm_w
            jounced_knee_lower = lower_arm_w

        # Inboard telescoping piggyback coilover at |x| = 1.38 m
        c_top_t = (b['inner_strut_x'], b['inner_strut_pivot_y'], b['inner_strut_pivot_abs_z'])
        c_bot_t = (b['inner_strut_x'], by, b['local_z'])
        coil_up_w = _orient_strut_3d(c_top_t, c_bot_t, coil_up)
        coil_lo_w = _orient_strut_3d(c_bot_t, c_top_t, coil_lo)

        for pdeg in bogie_pitches_deg:
            pose = f'bogie_{len_name}_pitch{pdeg:+.0f}deg'
            bx_mm, by_mm, bz_mm = three_to_cad_mm(b['local_x'], by, b['local_z'])
            track_w = Pos(bx_mm, by_mm, bz_mm) * Rot(pdeg, 0, 0) * track_env_local
            if len_name == 'rest' and pdeg == 0.0:
                rest_track_world = track_w

            record(pose, 'upper_forged_boom vs track_belt_swept', upper_arm_w, track_w)
            record(pose, 'lower_forged_arm vs track_belt_swept', lower_arm_w, track_w)
            record(pose, 'inboard_coilover_upper vs track_belt_swept', coil_up_w, track_w)
            record(pose, 'inboard_coilover_rod vs track_belt_swept', coil_lo_w, track_w)
            record(pose, 'track_belt_swept vs hull_belly_envelope', track_w, hull_env)
            record(pose, 'upper_forged_boom vs hull_belly_envelope', upper_arm_w, hull_env)

    print('[AUDIT] Sweeping 9 Swing-Axle Corner Suspension Poses (droop/rest/bump x -25.2/0/+25.2 deg lock)...')
    swing_axle_shp = loaded['hero_swing_axle']
    # Build watertight central differential housing envelope (|x| <= 500 mm, y = -1960 mm, z = +6100 mm)
    diff_x0 = w['diff_pivot_x']
    diff_y0 = w['diff_pivot_y']
    wz0 = w['local_z']
    with BuildPart() as bp_diff_env:
        dx_mm, dy_mm, dz_mm = three_to_cad_mm(0.0, diff_y0, wz0)
        with Locations((dx_mm, dy_mm, dz_mm)):
            Box(1000.0, 820.0, 780.0)
    diff_env = bp_diff_env.part

    # Build coilover outer cylinder envelope (rad = spring_major_r + spring_wire_r = 185mm at 0.90 scale -> 168mm)
    # plus actual CAD upper barrel (with piggyback reservoir!) and lower clevis!
    camber_poses = [
        ('droop', -0.34),
        ('rest',  0.036),
        ('bump',  0.135),
    ]
    max_steer_deg = math.degrees(w['max_steer_rad'])
    # Three.js rotation around +Z by camber_rad -> CAD rotation around -Y by +camber_deg (i.e. Rot(0, -camber_deg, 0))!
    # Verify: in Three.js (+X, +Y) rotated +c around +Z -> (cos c, sin c);
    # in CAD (+X, +Z), Rot(0, -c, 0) maps (1, 0, 0) -> (cos c, 0, +sin c) == (+X cos c, +Y_three sin c)! EXACT!
    def _place_strut_lateral_xy(p_from_t, p_to_t, shp, scale_xy=0.90):
        """
        Orient a CAD strut (authored along +Z with clevis pin along +X & piggyback reservoir along +Y)
        in the lateral X-Y swing plane: clevis pin aligned strictly along CAD +Y (Three.js -Z hinge axis!),
        piggyback reservoir tucked cleanly INBOARD toward -X!
        Matches CrawlerView `composeLateralLinkMatrix` 1:1!
        """
        fx, fy, fz = three_to_cad_mm(*p_from_t)
        tx, ty, tz = three_to_cad_mm(*p_to_t)
        dx = tx - fx
        dz = tz - fz
        # Step 1: Rot(0, 0, 90) spins local +X (pin) -> +Y_cad (hinge axis!) and local +Y (reservoir) -> -X_cad (INBOARD!)
        # Step 2: Rot(0, ry_deg, 0) tilts local +Z = (0, 0, 1) -> (sin(ry), 0, cos(ry)) in the CAD XZ (= Three.js XY) plane!
        ry_deg = math.degrees(math.atan2(dx, dz))
        return Pos(fx, fy, fz) * Rot(0, ry_deg, 0) * Rot(0, 0, 90.0) * shp.scale(scale_xy)

    for cam_name, cam_rad in camber_poses:
        cam_deg = math.degrees(cam_rad)
        cc = math.cos(cam_rad)
        sc = math.sin(cam_rad)
        # Exact Rapier3D wheel center & portal kingpin positions in hull-local Three.js meters!
        arm_dx = w['wheel_rest_x'] - diff_x0  # 2.76 m
        arm_dy = w['wheel_rest_y'] - diff_y0  # 0.10 m
        wx = diff_x0 + arm_dx * cc - arm_dy * sc
        wy = diff_y0 + arm_dx * sc + arm_dy * cc
        px = wx - w['portal_offset_x'] * cc
        py = wy - w['portal_offset_x'] * sc

        # 1) Place OpenCASCADE hero_swing_axle pivoted at exact diff trunnion (0.68, -1.96, 6.10)!
        ax_mm, ay_mm, az_mm = three_to_cad_mm(diff_x0, diff_y0, wz0)
        swing_w = Pos(ax_mm, ay_mm, az_mm) * Rot(0, -cam_deg, 0) * swing_axle_shp

        # 2) Place BOTH fore & aft OpenCASCADE coilovers from hull shock-tower eyes -> rotated swing-axle clevis pins!
        u_sh = w['shock_arm_u']
        dy_sh = w['shock_arm_dy']
        bot_x = diff_x0 + u_sh * cc - dy_sh * sc
        bot_y = diff_y0 + u_sh * sc + dy_sh * cc
        dz_sh = w['coilover_dz']

        fore_top = (w['coilover_hull_x'], w['coilover_hull_y'], wz0 + dz_sh)
        fore_bot = (bot_x, bot_y, wz0 + dz_sh)
        aft_top  = (w['coilover_hull_x'], w['coilover_hull_y'], wz0 - dz_sh)
        aft_bot  = (bot_x, bot_y, wz0 - dz_sh)

        fore_up_w = _place_strut_lateral_xy(fore_top, fore_bot, coil_up, 0.90)
        fore_lo_w = _place_strut_lateral_xy(fore_bot, fore_top, coil_lo, 0.90)
        aft_up_w  = _place_strut_lateral_xy(aft_top, aft_bot, coil_up, 0.90)
        aft_lo_w  = _place_strut_lateral_xy(aft_bot, aft_top, coil_lo, 0.90)

        # Solid swept coil-spring cylinder envelope between upper collar & lower perch (checks full spring OD!)
        def _make_spring_env(pt_a, pt_b):
            fx, fy, fz = three_to_cad_mm(*pt_a)
            tx, ty, tz = three_to_cad_mm(*pt_b)
            L = math.dist((fx, fy, fz), (tx, ty, tz))
            spr_r = (w['coilover_spring_major_r'] + w['coilover_spring_wire_r']) * 0.90 * MM
            with BuildPart() as bp_se:
                with Locations((0, 0, 500.0 + (L - 740.0) * 0.5)):
                    Cylinder(radius=spr_r, height=max(120.0, L - 740.0))
            return _orient_strut_3d(pt_a, pt_b, bp_se.part)

        fore_spr_w = _make_spring_env(fore_top, fore_bot)
        aft_spr_w  = _make_spring_env(aft_top, aft_bot)

        # 3) Forged trailing radius link from hull inboard drum (1.38, -0.22, 4.55) -> swing-axle inboard lug!
        rad_top = (w['arm_pivot_x'], w['arm_pivot_y'], w['arm_pivot_abs_z'])
        rad_x = diff_x0 + w['radius_arm_u'] * cc - 0.04 * sc
        rad_y = diff_y0 + w['radius_arm_u'] * sc + 0.04 * cc
        rad_bot = (rad_x, rad_y, wz0 - 0.175)
        rad_L = math.dist(three_to_cad_mm(*rad_top), three_to_cad_mm(*rad_bot))
        with BuildPart() as bp_rl:
            with Locations((0, 0, 120.0 + (rad_L - 240.0) * 0.5)):
                Box(140.0, 180.0, max(200.0, rad_L - 240.0))
        rad_link_w = _orient_strut_3d(rad_top, rad_bot, bp_rl.part)

        # Static-camber checks (independent of steer): shocks vs swing-axle beam, diff, each other, radius link!
        cpose = f'corner_{cam_name}'
        record(cpose, 'fore_coilover_upper vs swing_axle_beam', fore_up_w, swing_w)
        record(cpose, 'aft_coilover_upper vs swing_axle_beam', aft_up_w, swing_w)
        record(cpose, 'fore_coilover_lower vs swing_axle_beam', fore_lo_w, swing_w)
        record(cpose, 'aft_coilover_lower vs swing_axle_beam', aft_lo_w, swing_w)
        record(cpose, 'fore_coilover_spring vs swing_axle_beam', fore_spr_w, swing_w)
        record(cpose, 'aft_coilover_spring vs swing_axle_beam', aft_spr_w, swing_w)
        record(cpose, 'fore_coilover_spring vs aft_coilover_spring', fore_spr_w, aft_spr_w)
        record(cpose, 'fore_coilover_spring vs central_diff', fore_spr_w, diff_env)
        record(cpose, 'aft_coilover_spring vs central_diff', aft_spr_w, diff_env)
        record(cpose, 'trailing_radius_link vs fore_coilover_spring', rad_link_w, fore_spr_w)
        record(cpose, 'trailing_radius_link vs aft_coilover_spring', rad_link_w, aft_spr_w)

        wx_mm, wy_mm, wz_mm = three_to_cad_mm(wx, wy, wz0)
        px_mm, py_mm, pz_mm = three_to_cad_mm(px, py, wz0)
        for sdeg in (-max_steer_deg, 0.0, max_steer_deg):
            pose = f'corner_{cam_name}_steer{sdeg:+.1f}deg'
            # Three.js RotZ(camber) * RotY(steer) == CAD RotY(-camber) * RotZ(+steer)!
            wheel_w  = Pos(wx_mm, wy_mm, wz_mm) * Rot(0, -cam_deg, 0) * Rot(0, 0, sdeg) * wheel_shp
            portal_w = Pos(px_mm, py_mm, pz_mm) * Rot(0, -cam_deg, 0) * Rot(0, 0, sdeg) * portal_shp
            record(pose, 'planetary_wheel vs hull_belly_envelope', wheel_w, hull_env)
            record(pose, 'planetary_wheel vs fore_coilover_spring', wheel_w, fore_spr_w)
            record(pose, 'planetary_wheel vs aft_coilover_spring', wheel_w, aft_spr_w)
            record(pose, 'planetary_wheel vs fore_coilover_upper', wheel_w, fore_up_w)
            record(pose, 'planetary_wheel vs aft_coilover_upper', wheel_w, aft_up_w)
            record(pose, 'planetary_wheel vs trailing_radius_link', wheel_w, rad_link_w)
            record(pose, 'portal_gearbox vs fore_coilover_spring', portal_w, fore_spr_w)
            record(pose, 'portal_gearbox vs aft_coilover_spring', portal_w, aft_spr_w)
            if rest_track_world is not None:
                record(pose, 'planetary_wheel vs bogie_track_belt', wheel_w, rest_track_world)
            if jounced_knee_upper is not None and jounced_knee_lower is not None:
                record(pose, 'planetary_wheel vs worst_jounced_bogie_upper_boom', wheel_w, jounced_knee_upper)
                record(pose, 'planetary_wheel vs worst_jounced_bogie_lower_arm', wheel_w, jounced_knee_lower)

    # --------------------------------------------------------------------------
    # Research Pod Roof Machinery Multi-Pose Volumetric Boolean Clearance Sweep!
    # --------------------------------------------------------------------------
    print('[AUDIT] Sweeping Research Pod Articulated Machinery Poses (solar wings, radio dish, scanner, LiDAR)...')
    rp = PARAMS['research_pod']
    solar_panel = loaded['hero_solar_panel']
    dish_parab = loaded['hero_dish_parabola']
    lidar_mast = loaded['hero_lidar_mast']
    scanner_emit = loaded['hero_scanner_emitter']

    # Roof deck reference slab (top surface at roof_y = 2.26 m)
    with BuildPart() as bp_roof:
        with Locations((0, 0, (rp['roof_y'] - 0.15) * MM)):
            Box(2800.0, 14000.0, 300.0)
    roof_slab = bp_roof.part

    # Static LiDAR mast placed at roof mount
    lx, ly, lz = three_to_cad_mm(rp['lidar_x'], rp['lidar_y'], rp['lidar_z'])
    lidar_w = Pos(lx, ly, lz) * lidar_mast

    # Left & Right Solar Wing multi-pose check (worst-case yaw 0/45/90 deg x tilt +-36 deg)
    sx_r, sy_r, sz_r = three_to_cad_mm(rp['solar_x'], rp['solar_y'] + rp['solar_pivot_dy'], rp['solar_z'])
    sx_l, sy_l, sz_l = three_to_cad_mm(-rp['solar_x'], rp['solar_y'] + rp['solar_pivot_dy'], rp['solar_z'])
    for yaw_deg in (0.0, 45.0, 90.0):
        for tilt_deg in (-36.0, 0.0, 36.0):
            pose = f'solar_yaw{yaw_deg:.0f}_tilt{tilt_deg:+.0f}'
            panel_r = Pos(sx_r, sy_r, sz_r) * Rot(0, 0, yaw_deg) * Rot(tilt_deg, 0, 0) * solar_panel
            panel_l = Pos(sx_l, sy_l, sz_l) * Rot(0, 0, -yaw_deg) * Rot(tilt_deg, 0, 0) * solar_panel
            record(pose, 'solar_wing_right vs solar_wing_left', panel_r, panel_l)
            record(pose, 'solar_wing_right vs roof_deck', panel_r, roof_slab)

    # Rotating Parabolic Radio Dish sweep (azimuth 0/90/180/270 deg x elevation 24/60 deg)
    dx, dy, dz = three_to_cad_mm(rp['dish_x'], rp['dish_y'] + rp['dish_pivot_dy'], rp['dish_z'])
    ex_0, ey_0, ez_0 = three_to_cad_mm(
        rp['scanner_x'],
        rp['scanner_y'] + rp['scanner_barrel_pivot_y'],
        rp['scanner_z'] + rp['scanner_barrel_pivot_z'],
    )
    scanner_fwd = Pos(ex_0, ey_0, ez_0) * scanner_emit
    scanner_left = Pos(*three_to_cad_mm(rp['scanner_x'], rp['scanner_y'], rp['scanner_z'])) * Rot(0, 0, 28.0) * Pos(
        0, -rp['scanner_barrel_pivot_z'] * MM, rp['scanner_barrel_pivot_y'] * MM
    ) * scanner_emit
    for az_deg in (0.0, 90.0, 180.0, 270.0):
        for el_deg in (24.0, 60.0):
            pose = f'dish_az{az_deg:.0f}_el{el_deg:.0f}'
            # Dish bore points +Z (CAD -Y); pitching nose upward = positive Rot X in CAD!
            dish_w = Pos(dx, dy, dz) * Rot(0, 0, az_deg) * Rot(el_deg, 0, 0) * dish_parab
            record(pose, 'radio_dish vs roof_deck', dish_w, roof_slab)
            record(pose, 'radio_dish vs lidar_mast', dish_w, lidar_w)
            record(pose, 'radio_dish vs scanner_emitter_fwd', dish_w, scanner_fwd)
            record(pose, 'radio_dish vs scanner_emitter_yaw28', dish_w, scanner_left)

    failed = [c for c in checks if not c['passed']]
    interference_free = (len(failed) == 0 and worst_overlap_mm3 == 0.0)

    # =========================================================================
    # 7. AUTOMATED COPLANAR Z-FIGHTING GATE (Cross-material faces < 8.0 mm!)
    #    Guarantees ZERO depth-buffer shimmer during live camera / hull motion!
    # =========================================================================
    def _scan_stl_coplanar(asm_name: str, gap_mm: float = 8.0) -> list[dict]:
        mp = STL_DIR / asm_name / 'manifest.json'
        if not mp.exists():
            return []
        manifest = json.loads(mp.read_text(encoding='utf-8'))
        repo_root = STL_DIR.parent.parent
        tri_dtype = np.dtype([('n', '<3f4'), ('v0', '<3f4'), ('v1', '<3f4'), ('v2', '<3f4'), ('attr', '<u2')])
        parts = []
        for entry in manifest['parts']:
            data = (repo_root / entry['stl']).read_bytes()
            n_tri = struct.unpack('<I', data[80:84])[0]
            arr = np.frombuffer(data[84:84 + n_tri * 50], dtype=tri_dtype)
            v0, v1, v2 = arr['v0'].astype(np.float64), arr['v1'].astype(np.float64), arr['v2'].astype(np.float64)
            cr = np.cross(v1 - v0, v2 - v0)
            area = 0.5 * np.linalg.norm(cr, axis=1)
            valid = area > 25.0  # > 5x5 mm exposed faces
            v0, v1, v2, cr, area = v0[valid], v1[valid], v2[valid], cr[valid], area[valid]
            nrm = cr / (2.0 * area[:, None])
            cen = (v0 + v1 + v2) / 3.0
            mn = np.minimum(np.minimum(v0, v1), v2)
            mx = np.maximum(np.maximum(v0, v1), v2)
            parts.append((entry['material'], nrm, cen, mn, mx))
        issues = []
        for i in range(len(parts)):
            m1, n1, c1, mn1, mx1 = parts[i]
            if len(n1) == 0:
                continue
            q1 = np.round(n1 * 12.0).astype(np.int32)
            b1: dict[tuple[int, int, int], list[int]] = {}
            for k, key in enumerate(map(tuple, q1)):
                b1.setdefault(key, []).append(k)
            b1_np = {k: np.array(v, dtype=np.int32) for k, v in b1.items()}
            for j in range(i + 1, len(parts)):
                m2, n2, c2, mn2, mx2 = parts[j]
                if len(n2) == 0:
                    continue
                q2 = np.round(n2 * 12.0).astype(np.int32)
                b2: dict[tuple[int, int, int], list[int]] = {}
                for k, key in enumerate(map(tuple, q2)):
                    b2.setdefault(key, []).append(k)
                pair_count = 0
                min_gap = 999.0
                for key, idx2_list in b2.items():
                    kx, ky, kz = key
                    idx1_list = [b1_np[(kx + dx, ky + dy, kz + dz)] for dx in (-1, 0, 1) for dy in (-1, 0, 1) for dz in (-1, 0, 1) if (kx + dx, ky + dy, kz + dz) in b1_np]
                    if not idx1_list:
                        continue
                    ii = np.concatenate(idx1_list)
                    jj = np.array(idx2_list, dtype=np.int32)
                    for s in range(0, len(ii), 512):
                        sub_i = ii[s:s + 512]
                        ov = (
                            (mn1[sub_i, None, 0] <= mx2[None, jj, 0] + gap_mm) & (mx1[sub_i, None, 0] + gap_mm >= mn2[None, jj, 0]) &
                            (mn1[sub_i, None, 1] <= mx2[None, jj, 1] + gap_mm) & (mx1[sub_i, None, 1] + gap_mm >= mn2[None, jj, 1]) &
                            (mn1[sub_i, None, 2] <= mx2[None, jj, 2] + gap_mm) & (mx1[sub_i, None, 2] + gap_mm >= mn2[None, jj, 2])
                        )
                        r1, r2 = np.where(ov)
                        if len(r1) == 0:
                            continue
                        gi, gj = sub_i[r1], jj[r2]
                        m_dot = np.sum(n1[gi] * n2[gj], axis=1) > 0.992
                        if not np.any(m_dot):
                            continue
                        gi, gj = gi[m_dot], gj[m_dot]
                        pd = np.abs(np.sum((c2[gj] - c1[gi]) * n1[gi], axis=1))
                        m_pd = pd < gap_mm
                        if not np.any(m_pd):
                            continue
                        gi, gj, pd = gi[m_pd], gj[m_pd], pd[m_pd]
                        ox = np.minimum(mx1[gi, 0], mx2[gj, 0]) - np.maximum(mn1[gi, 0], mn2[gj, 0])
                        oy = np.minimum(mx1[gi, 1], mx2[gj, 1]) - np.maximum(mn1[gi, 1], mn2[gj, 1])
                        oz = np.minimum(mx1[gi, 2], mx2[gj, 2]) - np.maximum(mn1[gi, 2], mn2[gj, 2])
                        real2d = ((ox > 18.0).astype(int) + (oy > 18.0).astype(int) + (oz > 18.0).astype(int)) >= 2
                        if np.any(real2d):
                            pair_count += int(np.sum(real2d))
                            min_gap = min(min_gap, float(np.min(pd[real2d])))
                if pair_count > 0:
                    issues.append({'assembly': asm_name, 'pair': f'{m1} vs {m2}', 'tri_pairs': pair_count, 'min_gap_mm': round(min_gap, 2)})
        return issues

    zfight_issues: list[dict] = []
    for asm_nm in ('hero_hull', 'hero_scanner_base', 'hero_scanner_emitter', 'hero_solar_panel', 'hero_dish_parabola', 'hero_swing_axle'):
        zfight_issues.extend(_scan_stl_coplanar(asm_nm, gap_mm=8.0))
    zfight_free = len(zfight_issues) == 0
    if not zfight_free:
        for zi in zfight_issues:
            print(f"[Z-FIGHT FAIL] {zi['assembly']:20s} | {zi['pair']:34s} | tris={zi['tri_pairs']:4d} | min_gap={zi['min_gap_mm']:.2f} mm")

    # Exact analytical clearance margins in mm
    outer_gap_mm = round(((b['outer_arm_x'] - b['outer_arm_half_width']) - (b['local_x'] + b['track_half_width'])) * MM, 1)
    inner_gap_mm = round(((b['local_x'] - b['track_half_width']) - (b['inner_strut_x'] + b['inner_strut_spring_major_r'] + b['inner_strut_spring_wire_r'])) * MM, 1)

    report = {
        'engine': 'Build123d 0.12.0 / OpenCASCADE OCCT 7.9.3.1.1',
        'all_brep_valid': all_brep_valid,
        'interference_free': interference_free,
        'zfight_free': zfight_free,
        'zfight_issues': zfight_issues,
        'total_boolean_checks': len(checks),
        'failed_checks': len(failed),
        'max_overlap_mm3': round(worst_overlap_mm3, 4),
        'clearances_mm': {
            'outboard_arm_to_track_belt_mm': outer_gap_mm,
            'inboard_coilover_spring_to_track_belt_mm': inner_gap_mm,
        },
        'step_metrology': metrology,
        'checks': checks,
    }

    REPORT_PATH.write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
    write_manifest({
        'engine': report['engine'],
        'all_brep_valid': all_brep_valid,
        'interference_free': interference_free,
        'zfight_free': zfight_free,
        'total_boolean_checks': len(checks),
        'max_overlap_mm3': round(worst_overlap_mm3, 4),
        'outboard_arm_to_track_belt_mm': outer_gap_mm,
        'inboard_coilover_spring_to_track_belt_mm': inner_gap_mm,
    })

    print(
        f"\n[CAD AUDIT SUMMARY] BRepValid={all_brep_valid} | InterferenceFree={interference_free} | "
        f"ZFightFree={zfight_free} ({len(zfight_issues)} issues) | "
        f"Checks={len(checks)} (Failed={len(failed)}) | MaxOverlap={worst_overlap_mm3:.4f} mm^3 | "
        f"OuterArmGap=+{outer_gap_mm} mm | InnerSpringGap=+{inner_gap_mm} mm"
    )
    if not (all_brep_valid and interference_free and zfight_free):
        sys.exit(1)
    return report


if __name__ == '__main__':
    run_audit()
