// Vehicle specifications. Real-world-inspired drift builds; numbers are tuned for feel
// but stay physically plausible (mass, torque curves, ratios, tyre grip).

export interface TorquePoint { rpm: number; nm: number }

export interface CarSpec {
  id: string;
  name: string;          // display name (chassis code first, JDM style)
  subtitle: string;
  engineLabel: string;
  model: string;         // GLB path under /cars
  mass: number;          // kg, with driver
  cgHeight: number;      // m above ground
  frontWeight: number;   // fraction of static weight on front axle
  yawInertiaScale: number;
  // engine
  idleRpm: number;
  redline: number;
  limiter: number;
  torqueCurve: TorquePoint[]; // full-throttle, crank torque
  engineInertia: number;      // kg m^2
  engineBrake: number;        // Nm per 1000 rpm, throttle closed
  turbo: { maxBoost: number; spoolRate: number; spoolRpm: number } | null; // multiplier on torque
  // drivetrain
  gears: number[];        // forward ratios
  reverse: number;
  finalDrive: number;
  shiftTime: number;      // s
  drivetrainEff: number;
  // chassis / suspension
  springFront: number;    // N/m
  springRear: number;
  damperFront: number;    // N s/m
  damperRear: number;
  arbFront: number;       // N/m anti-roll
  arbRear: number;
  suspTravel: number;     // m
  // tyres
  gripFront: number;      // peak mu
  gripRear: number;
  tyreSlideFront: number; // fraction of peak retained when fully sliding
  tyreSlideRear: number;
  peakSlipAngleFront: number; // deg
  peakSlipAngleRear: number;
  /** longitudinal / lateral peak friction ratio (friction ellipse aspect) */
  longGrip: number;
  /** rear differential: locking torque = preload + ramp * |input torque| (power / coast side).
   *  open diff ≈ {preload ~0, ramps 0}; welded = very large preload */
  diff: { type: 'open' | 'lsd' | 'welded'; preload: number; power: number; coast: number };
  /** rebound / bump damping ratio */
  reboundRatio: number;
  // steering & brakes
  maxSteer: number;       // deg at the road wheel (drift lock)
  brakeTorque: number;    // Nm total at full pedal
  brakeBias: number;      // front fraction
  handbrakeTorque: number;
  // aero
  cdA: number;
  downforce: number;      // N per (m/s)^2
  // presentation
  stats: { power: number; torque: number; weight: number; topSpeed: number; accel: number; handling: number; drift: number };
  paints: string[];
  defaultPaint: string;
  sound: EngineSoundProfile;
}

export interface EngineSoundProfile {
  cylinders: number;     // firing events per 2 revs (rotary: 2 rotors -> 4 "pulses"/rev-ish)
  rotary: boolean;
  baseTone: number;      // harmonic emphasis
  roughness: number;     // 0..1 lumpiness
  exhaust: number;       // 0..1 exhaust rasp
  turboWhistle: number;  // 0..1
  bov: boolean;
}

const PAINTS = ['#e8e8e6', '#0d0d0f', '#b5121b', '#f2b705', '#1d4fd8', '#3a3f45', '#6fc3df', '#e4572e', '#8f2bd1', '#2e7d32', '#ff4fa3', '#c0c6cc'];

export const CAR_SPECS: CarSpec[] = [
  {
    id: 'ae86', name: 'AE86', subtitle: 'Sprinter Trueno GT-APEX', engineLabel: '4A-GE 1.6L I4 · NA',
    model: 'cars/ae86.glb', mass: 1000, cgHeight: 0.48, frontWeight: 0.53, yawInertiaScale: 0.95,
    idleRpm: 950, redline: 8200, limiter: 8400, engineInertia: 0.13, engineBrake: 9,
    torqueCurve: [{ rpm: 1000, nm: 95 }, { rpm: 3000, nm: 128 }, { rpm: 5000, nm: 148 }, { rpm: 6500, nm: 160 }, { rpm: 7600, nm: 152 }, { rpm: 8400, nm: 132 }],
    turbo: null,
    gears: [3.587, 2.022, 1.384, 1.0, 0.861], reverse: 3.484, finalDrive: 4.778, shiftTime: 0.16, drivetrainEff: 0.88,
    springFront: 42000, springRear: 34000, damperFront: 3600, damperRear: 3100, arbFront: 14000, arbRear: 6000, suspTravel: 0.16,
    gripFront: 1.38, gripRear: 1.48, tyreSlideFront: 0.9, tyreSlideRear: 0.88, peakSlipAngleFront: 5.5, peakSlipAngleRear: 4.8,
    longGrip: 1.06, diff: { type: 'lsd', preload: 50, power: 0.3, coast: 0.15 }, reboundRatio: 1.5,
    maxSteer: 52, brakeTorque: 3300, brakeBias: 0.66, handbrakeTorque: 2600,
    cdA: 0.68, downforce: 0.05,
    stats: { power: 165, torque: 160, weight: 1000, topSpeed: 205, accel: 0.42, handling: 0.9, drift: 0.85 },
    paints: PAINTS, defaultPaint: '#e8e8e6',
    sound: { cylinders: 4, rotary: false, baseTone: 0.55, roughness: 0.25, exhaust: 0.65, turboWhistle: 0, bov: false },
  },
  {
    id: 's15', name: 'S15', subtitle: 'Silvia Spec-R · Drift Spec', engineLabel: 'SR20DET 2.0L I4 · Turbo',
    model: 'cars/s15.glb', mass: 1260, cgHeight: 0.47, frontWeight: 0.55, yawInertiaScale: 1.0,
    idleRpm: 900, redline: 7800, limiter: 8000, engineInertia: 0.16, engineBrake: 11,
    torqueCurve: [{ rpm: 1000, nm: 150 }, { rpm: 2500, nm: 240 }, { rpm: 3800, nm: 380 }, { rpm: 5200, nm: 410 }, { rpm: 6600, nm: 370 }, { rpm: 8000, nm: 300 }],
    turbo: { maxBoost: 1.0, spoolRate: 4.2, spoolRpm: 3200 },
    gears: [3.321, 1.902, 1.308, 1.0, 0.759, 0.648], reverse: 3.382, finalDrive: 4.111, shiftTime: 0.14, drivetrainEff: 0.88,
    springFront: 60000, springRear: 52000, damperFront: 4600, damperRear: 4000, arbFront: 20000, arbRear: 9000, suspTravel: 0.14,
    gripFront: 1.42, gripRear: 1.52, tyreSlideFront: 0.9, tyreSlideRear: 0.88, peakSlipAngleFront: 5.5, peakSlipAngleRear: 4.8,
    longGrip: 1.08, diff: { type: 'lsd', preload: 120, power: 0.5, coast: 0.35 }, reboundRatio: 1.5,
    maxSteer: 58, brakeTorque: 4400, brakeBias: 0.67, handbrakeTorque: 3400,
    cdA: 0.66, downforce: 0.12,
    stats: { power: 340, torque: 410, weight: 1260, topSpeed: 255, accel: 0.7, handling: 0.85, drift: 0.95 },
    paints: PAINTS, defaultPaint: '#1d4fd8',
    sound: { cylinders: 4, rotary: false, baseTone: 0.45, roughness: 0.3, exhaust: 0.8, turboWhistle: 0.55, bov: true },
  },
  {
    id: 'fd', name: 'FD3S', subtitle: 'RX-7 Type RS · Spirit', engineLabel: '13B-REW Twin-Rotor · Twin Turbo',
    model: 'cars/fd.glb', mass: 1290, cgHeight: 0.46, frontWeight: 0.50, yawInertiaScale: 0.92,
    idleRpm: 1000, redline: 8800, limiter: 9000, engineInertia: 0.12, engineBrake: 7,
    torqueCurve: [{ rpm: 1000, nm: 130 }, { rpm: 3000, nm: 230 }, { rpm: 4500, nm: 345 }, { rpm: 6500, nm: 360 }, { rpm: 8000, nm: 320 }, { rpm: 9000, nm: 270 }],
    turbo: { maxBoost: 0.9, spoolRate: 5.0, spoolRpm: 3500 },
    gears: [3.483, 2.015, 1.391, 1.0, 0.762], reverse: 3.288, finalDrive: 4.3, shiftTime: 0.14, drivetrainEff: 0.89,
    springFront: 58000, springRear: 50000, damperFront: 4400, damperRear: 3800, arbFront: 19000, arbRear: 10000, suspTravel: 0.14,
    gripFront: 1.43, gripRear: 1.5, tyreSlideFront: 0.9, tyreSlideRear: 0.87, peakSlipAngleFront: 5.2, peakSlipAngleRear: 4.6,
    longGrip: 1.08, diff: { type: 'lsd', preload: 90, power: 0.45, coast: 0.2 }, reboundRatio: 1.4,
    maxSteer: 56, brakeTorque: 4500, brakeBias: 0.66, handbrakeTorque: 3300,
    cdA: 0.62, downforce: 0.14,
    stats: { power: 380, torque: 360, weight: 1290, topSpeed: 265, accel: 0.75, handling: 0.88, drift: 0.88 },
    paints: PAINTS, defaultPaint: '#f2b705',
    sound: { cylinders: 4, rotary: true, baseTone: 0.7, roughness: 0.55, exhaust: 0.9, turboWhistle: 0.45, bov: true },
  },
  {
    id: 'r34', name: 'R34', subtitle: 'Skyline GT-R · RWD Conversion', engineLabel: 'RB26DETT 2.6L I6 · Twin Turbo',
    model: 'cars/r34.glb', mass: 1480, cgHeight: 0.5, frontWeight: 0.56, yawInertiaScale: 1.08,
    idleRpm: 950, redline: 8000, limiter: 8200, engineInertia: 0.2, engineBrake: 13,
    torqueCurve: [{ rpm: 1000, nm: 190 }, { rpm: 2500, nm: 300 }, { rpm: 4000, nm: 470 }, { rpm: 5500, nm: 520 }, { rpm: 7000, nm: 480 }, { rpm: 8200, nm: 400 }],
    turbo: { maxBoost: 1.0, spoolRate: 3.6, spoolRpm: 3600 },
    gears: [3.827, 2.36, 1.685, 1.312, 1.0, 0.793], reverse: 3.28, finalDrive: 3.9, shiftTime: 0.15, drivetrainEff: 0.87,
    springFront: 70000, springRear: 60000, damperFront: 5200, damperRear: 4600, arbFront: 24000, arbRear: 11000, suspTravel: 0.14,
    gripFront: 1.42, gripRear: 1.55, tyreSlideFront: 0.9, tyreSlideRear: 0.89, peakSlipAngleFront: 5.8, peakSlipAngleRear: 5,
    longGrip: 1.1, diff: { type: 'lsd', preload: 150, power: 0.4, coast: 0.15 }, reboundRatio: 1.6,
    maxSteer: 55, brakeTorque: 5600, brakeBias: 0.71, handbrakeTorque: 3900,
    cdA: 0.7, downforce: 0.16,
    stats: { power: 480, torque: 520, weight: 1480, topSpeed: 290, accel: 0.82, handling: 0.75, drift: 0.8 },
    paints: PAINTS, defaultPaint: '#1d4fd8',
    sound: { cylinders: 6, rotary: false, baseTone: 0.35, roughness: 0.15, exhaust: 0.7, turboWhistle: 0.7, bov: true },
  },
  {
    id: 'jza80', name: 'JZA80', subtitle: 'Supra RZ · Big Single', engineLabel: '2JZ-GTE 3.0L I6 · Single Turbo',
    model: 'cars/jza80.glb', mass: 1520, cgHeight: 0.49, frontWeight: 0.54, yawInertiaScale: 1.1,
    idleRpm: 850, redline: 7400, limiter: 7600, engineInertia: 0.22, engineBrake: 14,
    torqueCurve: [{ rpm: 1000, nm: 200 }, { rpm: 3000, nm: 320 }, { rpm: 4300, nm: 600 }, { rpm: 5500, nm: 650 }, { rpm: 6800, nm: 560 }, { rpm: 7600, nm: 480 }],
    turbo: { maxBoost: 1.2, spoolRate: 2.8, spoolRpm: 4000 },
    gears: [3.827, 2.36, 1.685, 1.312, 1.0, 0.793], reverse: 3.28, finalDrive: 3.769, shiftTime: 0.16, drivetrainEff: 0.87,
    springFront: 72000, springRear: 64000, damperFront: 5400, damperRear: 4800, arbFront: 25000, arbRear: 10000, suspTravel: 0.14,
    gripFront: 1.43, gripRear: 1.55, tyreSlideFront: 0.9, tyreSlideRear: 0.88, peakSlipAngleFront: 5.8, peakSlipAngleRear: 5,
    longGrip: 1.1, diff: { type: 'lsd', preload: 200, power: 0.6, coast: 0.45 }, reboundRatio: 1.5,
    maxSteer: 55, brakeTorque: 5800, brakeBias: 0.68, handbrakeTorque: 4000,
    cdA: 0.68, downforce: 0.15,
    stats: { power: 560, torque: 650, weight: 1520, topSpeed: 300, accel: 0.9, handling: 0.7, drift: 0.83 },
    paints: PAINTS, defaultPaint: '#b5121b',
    sound: { cylinders: 6, rotary: false, baseTone: 0.3, roughness: 0.2, exhaust: 0.75, turboWhistle: 0.9, bov: true },
  },
  {
    id: 's13', name: 'S13', subtitle: "Silvia K's · Street Drift", engineLabel: 'SR20DET 2.0L I4 · Turbo',
    model: 'cars/s13.glb', mass: 1190, cgHeight: 0.47, frontWeight: 0.54, yawInertiaScale: 0.96,
    idleRpm: 900, redline: 7500, limiter: 7700, engineInertia: 0.16, engineBrake: 11,
    torqueCurve: [{ rpm: 1000, nm: 140 }, { rpm: 2500, nm: 220 }, { rpm: 3800, nm: 340 }, { rpm: 5000, nm: 365 }, { rpm: 6500, nm: 330 }, { rpm: 7700, nm: 270 }],
    turbo: { maxBoost: 0.9, spoolRate: 4.4, spoolRpm: 3100 },
    gears: [3.321, 1.902, 1.308, 1.0, 0.838], reverse: 3.382, finalDrive: 4.111, shiftTime: 0.15, drivetrainEff: 0.88,
    springFront: 56000, springRear: 48000, damperFront: 4300, damperRear: 3800, arbFront: 18000, arbRear: 8500, suspTravel: 0.14,
    gripFront: 1.4, gripRear: 1.49, tyreSlideFront: 0.9, tyreSlideRear: 0.87, peakSlipAngleFront: 5.5, peakSlipAngleRear: 4.8,
    longGrip: 1.07, diff: { type: 'lsd', preload: 100, power: 0.5, coast: 0.3 }, reboundRatio: 1.5,
    maxSteer: 57, brakeTorque: 4200, brakeBias: 0.67, handbrakeTorque: 3300,
    cdA: 0.66, downforce: 0.08,
    stats: { power: 300, torque: 365, weight: 1190, topSpeed: 240, accel: 0.62, handling: 0.88, drift: 0.94 },
    paints: PAINTS, defaultPaint: '#e8e8e6',
    sound: { cylinders: 4, rotary: false, baseTone: 0.48, roughness: 0.3, exhaust: 0.78, turboWhistle: 0.5, bov: true },
  },
  {
    id: 's180', name: '180SX', subtitle: 'Type X · Widebody Drift Build', engineLabel: 'SR20DET 2.0L I4 · Big Turbo',
    model: 'cars/s180.glb', mass: 1230, cgHeight: 0.46, frontWeight: 0.55, yawInertiaScale: 0.98,
    idleRpm: 950, redline: 8000, limiter: 8200, engineInertia: 0.15, engineBrake: 11,
    torqueCurve: [{ rpm: 1000, nm: 130 }, { rpm: 3000, nm: 220 }, { rpm: 4300, nm: 390 }, { rpm: 5800, nm: 440 }, { rpm: 7000, nm: 400 }, { rpm: 8200, nm: 320 }],
    turbo: { maxBoost: 1.2, spoolRate: 3.4, spoolRpm: 3800 },
    gears: [3.321, 1.902, 1.308, 1.0, 0.759], reverse: 3.382, finalDrive: 4.3, shiftTime: 0.13, drivetrainEff: 0.88,
    springFront: 64000, springRear: 56000, damperFront: 4800, damperRear: 4200, arbFront: 21000, arbRear: 9000, suspTravel: 0.13,
    gripFront: 1.43, gripRear: 1.5, tyreSlideFront: 0.9, tyreSlideRear: 0.86, peakSlipAngleFront: 5.4, peakSlipAngleRear: 4.6,
    longGrip: 1.08, diff: { type: 'lsd', preload: 160, power: 0.6, coast: 0.45 }, reboundRatio: 1.5,
    maxSteer: 62, brakeTorque: 4500, brakeBias: 0.67, handbrakeTorque: 3600,
    cdA: 0.64, downforce: 0.14,
    stats: { power: 400, torque: 440, weight: 1230, topSpeed: 260, accel: 0.76, handling: 0.84, drift: 0.98 },
    paints: PAINTS, defaultPaint: '#ff4fa3',
    sound: { cylinders: 4, rotary: false, baseTone: 0.42, roughness: 0.35, exhaust: 0.85, turboWhistle: 0.75, bov: true },
  },
  {
    id: 'fc', name: 'FC3S', subtitle: 'RX-7 Turbo II · Rotary', engineLabel: '13B-T Twin-Rotor · Turbo',
    model: 'cars/fc.glb', mass: 1250, cgHeight: 0.46, frontWeight: 0.51, yawInertiaScale: 0.93,
    idleRpm: 1000, redline: 8000, limiter: 8300, engineInertia: 0.12, engineBrake: 7,
    torqueCurve: [{ rpm: 1000, nm: 120 }, { rpm: 3000, nm: 210 }, { rpm: 4500, nm: 310 }, { rpm: 6000, nm: 320 }, { rpm: 7500, nm: 285 }, { rpm: 8300, nm: 245 }],
    turbo: { maxBoost: 0.8, spoolRate: 4.6, spoolRpm: 3300 },
    gears: [3.483, 2.015, 1.391, 1.0, 0.762], reverse: 3.288, finalDrive: 4.1, shiftTime: 0.15, drivetrainEff: 0.89,
    springFront: 54000, springRear: 47000, damperFront: 4200, damperRear: 3700, arbFront: 17000, arbRear: 9500, suspTravel: 0.14,
    gripFront: 1.41, gripRear: 1.47, tyreSlideFront: 0.9, tyreSlideRear: 0.87, peakSlipAngleFront: 5.3, peakSlipAngleRear: 4.7,
    longGrip: 1.07, diff: { type: 'lsd', preload: 80, power: 0.4, coast: 0.2 }, reboundRatio: 1.4,
    maxSteer: 56, brakeTorque: 4300, brakeBias: 0.66, handbrakeTorque: 3200,
    cdA: 0.63, downforce: 0.08,
    stats: { power: 280, torque: 320, weight: 1250, topSpeed: 240, accel: 0.6, handling: 0.9, drift: 0.88 },
    paints: PAINTS, defaultPaint: '#e8e8e6',
    sound: { cylinders: 4, rotary: true, baseTone: 0.68, roughness: 0.5, exhaust: 0.85, turboWhistle: 0.4, bov: true },
  },
  {
    id: 'z33', name: 'Z33', subtitle: '350Z · V6 Drift', engineLabel: 'VQ35DE 3.5L V6 · NA',
    model: 'cars/z33.glb', mass: 1440, cgHeight: 0.48, frontWeight: 0.53, yawInertiaScale: 1.04,
    idleRpm: 750, redline: 7000, limiter: 7200, engineInertia: 0.19, engineBrake: 13,
    torqueCurve: [{ rpm: 1000, nm: 240 }, { rpm: 2500, nm: 320 }, { rpm: 4000, nm: 360 }, { rpm: 4800, nm: 370 }, { rpm: 6200, nm: 345 }, { rpm: 7200, nm: 300 }],
    turbo: null,
    gears: [3.794, 2.324, 1.624, 1.271, 1.0, 0.794], reverse: 3.446, finalDrive: 3.7, shiftTime: 0.15, drivetrainEff: 0.87,
    springFront: 68000, springRear: 62000, damperFront: 5100, damperRear: 4600, arbFront: 23000, arbRear: 10500, suspTravel: 0.14,
    gripFront: 1.42, gripRear: 1.54, tyreSlideFront: 0.9, tyreSlideRear: 0.88, peakSlipAngleFront: 5.8, peakSlipAngleRear: 5,
    longGrip: 1.09, diff: { type: 'lsd', preload: 140, power: 0.45, coast: 0.3 }, reboundRatio: 1.5,
    maxSteer: 55, brakeTorque: 5500, brakeBias: 0.68, handbrakeTorque: 3900,
    cdA: 0.68, downforce: 0.12,
    stats: { power: 300, torque: 370, weight: 1440, topSpeed: 250, accel: 0.66, handling: 0.8, drift: 0.86 },
    paints: PAINTS, defaultPaint: '#e4572e',
    sound: { cylinders: 6, rotary: false, baseTone: 0.38, roughness: 0.25, exhaust: 0.8, turboWhistle: 0, bov: false },
  },
];

export function specById(id: string): CarSpec {
  return CAR_SPECS.find((c) => c.id === id) ?? CAR_SPECS[0];
}

export function torqueAt(spec: CarSpec, rpm: number): number {
  return torqueRaw(spec, rpm) * 1.1; // tuned: intake/exhaust/ECU
}

function torqueRaw(spec: CarSpec, rpm: number): number {
  const c = spec.torqueCurve;
  if (rpm <= c[0].rpm) return c[0].nm * Math.max(0.3, rpm / c[0].rpm);
  for (let i = 1; i < c.length; i++) {
    if (rpm <= c[i].rpm) {
      const t = (rpm - c[i - 1].rpm) / (c[i].rpm - c[i - 1].rpm);
      const s = t * t * (3 - 2 * t);
      return c[i - 1].nm + (c[i].nm - c[i - 1].nm) * s;
    }
  }
  return c[c.length - 1].nm;
}
