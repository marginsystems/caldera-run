/**
 * The fun parts of Caldera Run in one place. Change a value, save, and look at the game.
 * REMIX.md explains each one and shows how to swap the things themselves.
 *
 * Units: metres, seconds, metres per second (x 3.6 = km/h). The valley runs along z: the start is at 152,
 * smaller z leads through the gallery to the reef, larger z leads up to the highlands.
 * Colours: 0xRRGGBB, or [red, green, blue] as light, where values above 1 glow.
 */
export const REMIX = {
  /** The crawler, CR-07. */
  drive: {
    topSpeed: 21.8,         // m/s, about 78 km/h. 10 to 35. Above 35 it leaves the ground on every crest.
    boostSpeed: 31.5,       // m/s with Shift, about 113 km/h. Keep it above topSpeed, up to 45.
    reverseSpeed: 10.5,     // m/s backwards. 4 to 15.
    torque: 175000,         // N m per wheel: how hard it pulls away and climbs. 90000 to 260000.
    boostTorque: 265000,    // N m per wheel while boosting. 150000 to 400000.
    boostThrust: 108000,    // N from the rear jets while boosting. 0 to 250000.
    boostDrain: 0.36,       // share of the boost bar used per second. 0.36 empties it in 2.8 s. 0.05 to 1.
    boostRefill: 0.22,      // share of the boost bar that comes back per second. 0.05 to 1.
    cruiseSpeed: 16,        // m/s on guided cruise (G). 8 to 20.
    gravity: 13.6,          // m/s2. The Earth has 9.8. Below 10 it bounces and floats, above 16 the springs sag.
    slowMotion: 0.28,       // speed of time in slow motion (T). 0.1 to 0.6.
  },

  /** The seismic pulse: the crawler's shot. The patrols fire the same beam in the same colours. */
  pulse: {
    reload: 0.38,           // seconds between two shots. 0.2 to 2.
    range: 195,             // metres. 40 to 195.
    recoil: 0.48,           // m/s the crawler is pushed back by its own shot. 0 to 2.
    beamColor: 0x39bfff,    // the glow around the beam
    flashColor: 0x82dbff,   // the light at the muzzle
    hitColor: 0xffbc76,     // the light where it lands
  },

  /** The patrol rovers. They mind their own business until you hit them, then they hunt you. */
  patrols: {
    name: 'ROVER',               // shown at the aiming mark when the barrel points at one
    alertText: 'HOSTILE PATROL', // shown at the top while one hunts you
    units: [                     // one line per patrol: add lines for more. Up to about 6.
      { z: 103, radius: 34, color: 0xd37932 }, // z: middle of its beat. radius: metres it roams up and down the valley. color: its paint.
      { z: 455, radius: 95, color: 0x7498a3 },
    ],
    hitsToDisable: 3,       // hits that knock one out. 1 to 10.
    offlineSeconds: 15,     // how long it stays knocked out. 3 to 120.
    alertSeconds: 22,       // how long it hunts you after your last hit. 5 to 120.
    firstShotDelay: 1.25,   // seconds from your first hit to its first shot. 0.3 to 5.
    reload: 2.4,            // seconds between its shots. 0.6 to 6.
    push: 0.62,             // m/s its hit shoves the crawler. 0 to 4.
    roamSpeed: 5.5,         // m/s on its beat. 2 to 9.
    huntSpeed: 12,          // m/s while it hunts you. 5 to 16.
    shyDistance: 16,        // metres: a calm patrol moves away from you inside this. 0 to 40.
    giveUpDistance: 195,    // metres: it forgets you beyond this. 40 to 300.
    calmLight: [0.55, 1.7, 1.4], // signal lamp while calm
    huntLight: [5, 0.035, 0.01], // signal lamp while it hunts you
  },

  /** Drilling rocks for cores. */
  cores: {
    perRack: 5,             // cores that fill a rack. 2 to 10.
    // What a core can hold. The game rolls 0 to 1 and takes the first line whose upTo is above the roll, so
    // 0.05 is a 5% chance and 0.15 on the next line adds 10%. Keep four lines, rising, the last one at 1.
    finds: [
      { name: 'Rare · platinum', points: 100, upTo: 0.05 },
      { name: 'Chromite', points: 40, upTo: 0.15 },
      { name: 'Olivine', points: 20, upTo: 0.35 },
      { name: 'Clean core', points: 10, upTo: 1 },
    ],
  },

  /** The valley. Its shape is in src/sim/worldLayout.ts. */
  world: {
    startZ: 152,            // where you start. -190 to 618.
    landmarks: [130, 62, -12, -78, -132, -176, 540], // where the keys 1 to 7 take you. -190 to 618.
    rocks: 2800,            // rocks in the valley. 500 to 4000. Few rocks leave little to drill.
  },

  /** The chase camera you start with. */
  camera: {
    distance: 24,           // metres behind the crawler. 14 to 45.
    fov: 37,                // degrees. Small is a long lens, large is wide. 25 to 70.
  },

  /** Three times of day. L goes to the next one. The sun's direction is baked into the ground light, so it is not here. */
  sky: {
    start: 1,               // the one you start with: 0, 1 or 2
    presets: [
      {
        label: 'MARS DUSK',              // on the light button
        sunColor: [1.0, 0.72, 0.52],
        sunIntensity: 3.65,              // 1 to 6
        skyZenith: [0.08, 0.14, 0.25],   // tint and brightness of the sky and of the light in the shadows
        skyHorizon: [0.46, 0.28, 0.22],  // the same, added to skyZenith
        fogColor: [0.35, 0.23, 0.20],    // haze over far hills
      },
      {
        label: 'COBALT DUSK',
        sunColor: [0.76, 0.86, 1.0],
        sunIntensity: 2.95,
        skyZenith: [0.05, 0.09, 0.18],
        skyHorizon: [0.22, 0.30, 0.40],
        fogColor: [0.18, 0.25, 0.34],
      },
      {
        label: 'BASALT STEPPE',
        sunColor: [0.96, 0.88, 0.78],
        sunIntensity: 2.90,
        skyZenith: [0.16, 0.21, 0.27],
        skyHorizon: [0.46, 0.45, 0.42],
        fogColor: [0.38, 0.37, 0.35],
      },
    ],
  },

  sound: {
    volume: 0.28,           // everything, once the player turns the sound on. 0 to 0.6.
    pulsePitch: 220,        // Hz at the start of a shot, of yours and of a patrol's. 80 to 1200.
  },

  /** The crawler's paint. */
  colors: {
    hull: 0xe8e6d9,         // most of the cabin
    hullSecond: 0xbabdb7,   // panels
    hullAccent: 0xe4461b,   // stripes and brackets
    tyres: 0x353430,
  },

  /** One line each. Keep them under 42 characters, or they do not fit on a phone. */
  texts: {
    driveTip: 'Drive to the marked rock',
    scanTip: 'Stop here and scan the rock',
    drillTip: 'Hold still, then drill a core',
    rackTip: 'Each one scores. Platinum is worth 100',
  },
} as const;
