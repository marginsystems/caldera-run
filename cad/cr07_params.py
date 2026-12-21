"""
CR-07 Heavy Terrane Crawler — Single Source of Truth Parametric Mechanical Specification.

All CAD geometry is authored in MILLIMETERS (mm) in OpenCASCADE B-Rep (Build123d),
and exported cleanly to:
  1. Native ISO 10303-21 .STEP archives (cad/step/*.step)
  2. Multi-material tessellated .STL meshes + Blender 4.4 Cycles AO -> public/models/*.glb (meters)
  3. Exact runtime joint coordinates & link lengths -> src/vehicle/cadManifest.json (meters)

Coordinate convention:
  - OpenCASCADE / Blender Z-up:  +X = right, +Y = rearward (-Three.js Z), +Z = up (+Three.js Y)
  - Three.js / glTF Y-up:        +X = right, +Y = up (+CAD Z),           +Z = forward (-CAD Y)
  - Helper `three_to_cad_mm(tx, ty, tz)` maps Three.js meters -> CAD millimeters identically to Blender's export_yup=True!
"""

from __future__ import annotations
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CAD_DIR = ROOT / 'cad'
STEP_DIR = CAD_DIR / 'step'
STL_DIR = CAD_DIR / 'stl'
MANIFEST_PATH = ROOT / 'src' / 'vehicle' / 'cadManifest.json'
REPORT_PATH = CAD_DIR / 'cr07_cad_report.json'

MM = 1000.0  # 1 meter = 1000 mm


def three_to_cad_mm(tx: float, ty: float, tz: float) -> tuple[float, float, float]:
    """Convert Three.js meters (x=right, y=up, z=forward) -> CAD/Blender Z-up mm (x=right, y=-forward, z=up)."""
    return (tx * MM, -tz * MM, ty * MM)


# ==============================================================================
# MASTER PARAMETRIC DIMENSIONS (METERS — identical 1:1 with src/sim/crawlerSim.ts!)
# ==============================================================================
PARAMS = {
    'vehicle': 'CR-07 Mobile Exo-Research Pod',
    'version': '2.1.0-cad',
    'units': 'meters',

    # Envelope clearances
    'hull_min_y': 0.08,
    'hull_half_width': 1.92,
    'ladder_half_z': 0.26,

    # Parametric rooftop & flank moving research machinery mounts (low-slung faceted roof y = 2.02 m!)
    'research_pod': {
        'roof_y': 2.02,
        # Twin low-profile sun-tracking photovoltaic wings tucked flush over aft roof deck!
        'solar_x': 1.04,
        'solar_y': 2.02,
        'solar_z': -4.65,
        'solar_pivot_dy': 0.68,
        'solar_panel_w': 1.38,
        'solar_panel_d': 0.94,
        # Low-profile compact deep-space radio dish (forward-port roof pedestal)
        'dish_x': -0.82,
        'dish_y': 2.02,
        'dish_z': 2.95,
        'dish_pivot_dy': 0.72,
        'dish_radius': 0.54,
        # Compact spinning 360 LiDAR & wind anemometer mast (forward-starboard roof)
        'lidar_x': 0.82,
        'lidar_y': 2.02,
        'lidar_z': 4.55,
        'lidar_spinner_dy': 0.78,
        'anemometer_dx': 0.24,
        'anemometer_dy': 1.18,
        # Center low-slung geo-seismic scanner & twin pulse emitter turret
        'scanner_x': 0.0,
        'scanner_y': 2.02,
        'scanner_z': -0.75,
        'scanner_barrel_pivot_y': 0.56,
        'scanner_barrel_pivot_z': 0.52,
        # 4 recessed side axial cooling turbine fans (spin faster during boost/load!)
        'fan_x': 1.98,
        'fan_y': 0.68,
        'fan_z': 3.65,
        'fan_radius': 0.34,
        # 5 active aft RTG thermal radiator louvers (open wider under boost/load!)
        'louver_x': 0.0,
        'louver_y': 2.08,
        'louver_z_start': -5.75,
        'louver_z_step': -0.20,
        'louver_count': 5,
    },

    # Corner giant planetary wheels (FL, FR, RL, RR) - wide splayed outrigger stance for heavy anti-sway stability!
    'wheel': {
        'local_x': 3.46,
        'local_z': 6.10,
        'mount_y': -0.15,
        'rest_length': 2.02,
        'min_length': 1.54,
        'max_length': 3.05,
        'contact_radius': 1.56,
        'tire_half_width': 0.62,
        'rim_radius': 0.90,
        'rim_width': 0.88,
        'beadlock_bolts': 16,
        'lug_pairs': 24,
        'max_steer_rad': 0.44,
        'portal_offset_x': 0.72,  # inward from wheel center -> |x| = 2.72 m at rest
        # Unified OpenCASCADE central differential & swing-axle kinematics (1:1 with Rapier3D!)
        'diff_pivot_x': 0.68,
        'diff_pivot_y': -1.96,
        'wheel_rest_x': 3.44,
        'wheel_rest_y': -1.86,
        'swing_arm_len': 2.04,       # diff pivot (0.68) -> portal kingpin (2.72)
        'shock_arm_u': 1.18,         # along swing-axle from diff pivot -> |x| = 1.86 m (+210mm clear of full-lock tire!)
        'shock_arm_dy': 0.28,        # +280 mm above swing-axle centerline -> +71 mm clear under lower shock eye!
        'arm_pivot_x': 1.38,         # strictly inboard of twin coilovers (+220mm lateral gap!)
        'arm_pivot_y': -0.22,
        'arm_pivot_abs_z': 4.55,
        'radius_arm_u': 0.70,        # along swing-axle -> |x| = 1.38 m exact planar alignment with hull drum!
        'radius_arm_dz': 0.16,       # inboard side of swing-axle beam facing hull drum
        # Fixed-length 2-bar forged trailing linkage (legacy test ref)
        'arm_l1': 1.72,
        'arm_l2': 1.72,
        'coilover_hull_x': 1.56,
        'coilover_hull_y': 0.08,
        'coilover_dz': 0.44,
        'coilover_knuckle_dx': 0.64,
        'coilover_knuckle_dy': 0.34,
        'coilover_knuckle_dz': 0.44,
        'coilover_outer_radius': 0.145,
        'coilover_rod_radius': 0.078,
        'coilover_spring_wire_r': 0.036,
        'coilover_spring_major_r': 0.165,
    },

    # Mid-belly tracked bogies (ML1, MR1, ML2, MR2)
    'bogie': {
        'local_x': 2.06,
        'local_z': 2.10,
        'mount_y': -0.35,
        'rest_length': 2.94,
        'min_length': 1.42,
        'max_length': 4.98,
        'contact_radius': 0.50,
        'half_span': 0.86,           # sprocket center-to-center = 1.72 m
        'sprocket_radius': 0.44,     # pitch radius of track belt
        'sprocket_teeth': 14,
        'cleat_height': 0.06,
        'track_half_width': 0.45,    # track belt X-band = [1.61m .. 2.51m]
        'cleats_per_bogie': 22,
        'max_pitch_rad': 0.48,
        # Walking-beam horizontal central axle protruding cleanly through hollow track center (y=0, z=0)
        'axle_radius': 0.165,
        'axle_half_length': 0.75,    # spans local x in [-0.75..+0.75] -> global |x| in [1.31..2.81]!
        # Outboard 2-bar rigid forged trailing linkage (plane |x| = 2.68 m -> +170 mm outside track!)
        'outer_arm_x': 2.68,
        'outer_arm_pivot_y': -0.26,
        'outer_arm_pivot_abs_z': 2.10,  # directly over bogie walking-beam axle!
        'outer_arm_half_width': 0.105,
        'outer_arm_l1': 2.10,        # Upper forged I-beam boom (rigid, fixed length!)
        'outer_arm_l2': 2.10,        # Lower forged I-beam arm (rigid, fixed length!)
        'outer_arm_knee_radius': 0.18,
        # Inboard telescoping piggyback helical coilover (plane |x| = 1.38 m -> +230 mm inside track!)
        'inner_strut_x': 1.38,
        'inner_strut_pivot_y': -0.14,
        'inner_strut_pivot_abs_z': 1.65,
        'inner_strut_outer_radius': 0.135,
        'inner_strut_rod_radius': 0.075,
        'inner_strut_spring_major_r': 0.155,
        'inner_strut_spring_wire_r': 0.034,
    },
}


def solve_2bar_ik_yz(
    p0_y: float,
    p0_z: float,
    p2_y: float,
    p2_z: float,
    l1: float,
    l2: float,
    bend_z_sign: float,
) -> tuple[float, float]:
    """
    Exact analytical 2-bar planar IK in the Three.js (Y, Z) plane.
    Given fixed rigid link lengths L1 and L2, returns the knee joint (p1_y, p1_z)
    bending toward `bend_z_sign` (+1 = +Z, -1 = -Z).
    """
    dy = p2_y - p0_y
    dz = p2_z - p0_z
    d = math.hypot(dy, dz)
    max_reach = (l1 + l2) * 0.998
    min_reach = abs(l1 - l2) + 0.02
    d_clamped = max(min_reach, min(max_reach, d))

    # Along-chord distance `a` and perpendicular height `h`
    a = (l1 * l1 - l2 * l2 + d_clamped * d_clamped) / (2.0 * d_clamped)
    h = math.sqrt(max(0.0, l1 * l1 - a * a))

    uy = dy / max(1e-9, d)
    uz = dz / max(1e-9, d)

    # Candidate normals to (uy, uz): (-uz, uy) and (uz, -uy)
    # Pick the normal whose Z-component matches bend_z_sign (or if uz==0, matches +bend_z_sign)
    ny1, nz1 = -uz, uy
    ny2, nz2 = uz, -uy
    if nz1 * bend_z_sign >= nz2 * bend_z_sign:
        ny, nz = ny1, nz1
    else:
        ny, nz = ny2, nz2

    p1_y = p0_y + a * uy + h * ny
    p1_z = p0_z + a * uz + h * nz
    return (p1_y, p1_z)


def write_manifest(audit_summary: dict | None = None) -> Path:
    """Emit src/vehicle/cadManifest.json consumed directly by Three.js & unit tests."""
    payload = dict(PARAMS)
    if audit_summary is not None:
        payload['cad_audit'] = audit_summary
    MANIFEST_PATH.parent.mkdir(parents=True, exist_ok=True)
    MANIFEST_PATH.write_text(json.dumps(payload, indent=2) + '\n', encoding='utf-8')
    return MANIFEST_PATH


if __name__ == '__main__':
    # Quick kinematic sanity readout
    b = PARAMS['bogie']
    for label, length in [('jounce', b['min_length']), ('rest', b['rest_length']), ('droop', b['max_length'])]:
        by = b['mount_y'] - length
        ky, kz = solve_2bar_ik_yz(
            b['outer_arm_pivot_y'], b['outer_arm_pivot_abs_z'],
            by, b['local_z'],
            b['outer_arm_l1'], b['outer_arm_l2'],
            bend_z_sign=1.0,
        )
        print(f"Bogie {label:6s}: axle_y={by:+.3f}m -> knee=({ky:+.3f}m, {kz:+.3f}m)")
    w = PARAMS['wheel']
    for label, length in [('jounce', w['min_length']), ('rest', w['rest_length']), ('droop', w['max_length'])]:
        wy = w['mount_y'] - length
        ky, kz = solve_2bar_ik_yz(
            w['arm_pivot_y'], w['arm_pivot_abs_z'],
            wy, w['local_z'],
            w['arm_l1'], w['arm_l2'],
            bend_z_sign=-1.0,
        )
        print(f"Wheel {label:6s}: axle_y={wy:+.3f}m -> knee=({ky:+.3f}m, {kz:+.3f}m)")
