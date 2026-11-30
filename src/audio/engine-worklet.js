// Procedural combustion-engine synthesiser (AudioWorkletProcessor).
//
// Plain JS on purpose: it is loaded with `?url` and handed to audioWorklet.addModule(),
// so it must run unbundled in AudioWorkletGlobalScope in both dev and production.
//
// Model (per sample, mono):
//   firing pulse train (f = rpm/60 * cyl/2, rotary f = rpm/60 * 2)
//     each pulse = decaying burst, per-cylinder amplitude/timing offsets + random roughness
//     + combustion noise riding on the pulse envelope
//     + rotary: soft-square "brap" component (odd harmonics), pulse dropouts at low rpm
//   -> DC block -> exhaust pipe waveguide (damped negative-feedback comb) + muffler taps
//   -> 3 formant band-passes (body / mid / rasp) + direct path
//   + intake roar (band-passed noise gated by the firing envelope)
//   -> load-dependent low-pass (muffled off-throttle, bright on-throttle)
//   -> tanh drive (rasp under load)
//   + decel pops/crackle, turbo whistle + spool hiss, BOV flutter
//   -> output gain -> final soft clip (never exceeds ~0.9 FS)
//
// Inputs: AudioParams (k-rate) rpm, throttle, load, boost, limiter (0/1), active (0/1).
// Messages: {type:'profile', ...}, {type:'bov', amount}.

const TAU = Math.PI * 2;

/** Zero-delay-feedback state-variable filter (Simper/Cytomic TPT). */
class SVF {
  constructor() {
    this.ic1 = 0; this.ic2 = 0; this.a1 = 0; this.a2 = 0; this.a3 = 0; this.k = 1; this.low = 0;
  }
  set(fc, q, sr) {
    const g = Math.tan(Math.PI * Math.min(Math.max(fc, 10), sr * 0.45) / sr);
    this.k = 1 / q;
    this.a1 = 1 / (1 + g * (g + this.k));
    this.a2 = g * this.a1;
    this.a3 = g * this.a2;
  }
  /** returns band-pass (peak gain 1/k at fc... normalised by k below), stores low-pass in .low */
  run(v0) {
    const v3 = v0 - this.ic2;
    const v1 = this.a1 * this.ic1 + this.a2 * v3;
    const v2 = this.ic2 + this.a2 * this.ic1 + this.a3 * v3;
    this.ic1 = 2 * v1 - this.ic1 + 1e-20;
    this.ic2 = 2 * v2 - this.ic2 + 1e-20;
    this.low = v2;
    return v1 * this.k; // unity-peak band-pass
  }
}

const DLEN = 4096; // > 40 ms at 96 kHz; power of two
const DMASK = DLEN - 1;

class EngineProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'rpm', defaultValue: 900, minValue: 0, maxValue: 20000, automationRate: 'k-rate' },
      { name: 'throttle', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'load', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'boost', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'limiter', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'active', defaultValue: 1, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
    ];
  }

  constructor(options) {
    super();
    const sr = sampleRate;
    this.sr = sr;
    this.invSr = 1 / sr;
    // one-pole smoothing coefficients
    const k = (tau) => 1 - Math.exp(-1 / (tau * sr));
    this.kRpm = k(0.03);
    this.kCtl = k(0.045);
    this.kBoost = k(0.08);
    this.kCut = k(0.0015);
    this.kAmp = k(0.02);
    // smoothed state
    this.rpm = 900; this.thr = 0; this.load = 0; this.boost = 0; this.cut = 0; this.amp = 0;
    this.first = true;
    // pulse generator
    this.pp = 0; this.cyl = 0; this.jit = 1; this.env = 0; this.ea = 0; this.curAmp = 1;
    this.dDec = 0.99; this.kAtt = 0.5;
    // limiter
    this.limPhase = 0; this.limWas = false;
    // pops
    this.popEnv = 0; this.popDec = 0.99; this.popCool = 0;
    // turbo / flutter
    this.wPh = 0; this.flEnv = 0; this.flPh = 0; this.flRate = 22;
    // dc blocker
    this.dcX = 0; this.dcY = 0;
    // pipe waveguide
    this.buf = new Float32Array(DLEN); this.w = 0; this.pd = 0;
    // filters
    this.f1 = new SVF(); this.f2 = new SVF(); this.f3 = new SVF();
    this.fi = new SVF(); this.lp = new SVF(); this.fw = new SVF(); this.fp = new SVF(); this.ff = new SVF();
    this.fp.set(950, 0.9, sr); this.ff.set(800, 1.4, sr);
    // rng
    this.seed = 0x9e3779b9 | 0;
    // per-cylinder offsets
    this.cylAmp = new Float32Array(16); this.cylTime = new Float32Array(16);
    this.silent = false;
    this.setProfile({ cylinders: 4, rotary: false, baseTone: 0.5, roughness: 0.25, exhaust: 0.7, turboWhistle: 0, bov: false, idleRpm: 900, limiterRpm: 7500 });
    if (options && options.processorOptions && options.processorOptions.profile) this.setProfile(options.processorOptions.profile);
    this.port.onmessage = (e) => {
      const d = e.data;
      if (!d) return;
      if (d.type === 'profile') this.setProfile(d);
      else if (d.type === 'bov') this.triggerFlutter(d.amount == null ? 1 : d.amount);
    };
  }

  rand() { // xorshift32 -> [-1, 1)
    let x = this.seed;
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    this.seed = x;
    return (x | 0) / 2147483648;
  }

  setProfile(p) {
    const rotary = !!p.rotary;
    const cyl = Math.max(1, Math.min(16, Math.round(p.cylinders || 4)));
    this.rotary = rotary;
    // pulses per crank (eccentric-shaft) revolution, and pulses in one full engine cycle
    this.pulsesPerRev = rotary ? 2 : cyl / 2;
    this.P = rotary ? 2 : cyl;
    const base = clamp01(p.baseTone == null ? 0.5 : p.baseTone);
    const rough = clamp01(p.roughness == null ? 0.25 : p.roughness);
    const exh = clamp01(p.exhaust == null ? 0.7 : p.exhaust);
    this.base = base; this.rough = rough; this.exh = exh;
    this.turbo = clamp01(p.turboWhistle || 0);
    this.idleRpm = p.idleRpm || 900;
    this.limRpm = p.limiterRpm || 7500;
    // deterministic per-car cylinder imbalance
    let s = (cyl * 7919 + Math.round(base * 1000) * 31 + Math.round(rough * 1000)) | 0 || 1;
    const r = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s | 0) / 2147483648; };
    for (let i = 0; i < 16; i++) {
      this.cylAmp[i] = 1 + rough * 0.35 * r();
      this.cylTime[i] = rough * 0.03 * r();
    }
    // exhaust pipe: half-wave resonances at odd multiples of 1/(2L)
    const sr = this.sr;
    const pipeMs = rotary ? 4.2 : 8.6 - 6.0 * base; // AE86 ~5.3 ms, 2JZ ~6.8 ms
    this.pipeLen = Math.max(8, Math.min(DLEN - 4, Math.round(pipeMs * 0.001 * sr)));
    this.mufA = Math.round(this.pipeLen * 0.37);
    this.mufB = Math.round(this.pipeLen * 0.61);
    this.pipeFb = 0.42 + 0.2 * exh;
    this.pipeDamp = 1 - Math.exp(-TAU * (1400 + 1600 * exh) / sr);
    // formants
    this.f1.set(95 + 110 * base, 0.9, sr);
    this.f2.set(380 + 520 * base, 1.6, sr);
    this.f3.set(rotary ? 1900 : 1300 + 1300 * exh, 1.3, sr);
    this.w1 = rotary ? 0.12 : 0.5 - 0.25 * base; this.w2 = 0.3 + 0.3 * base; this.w3 = 0.3 + 0.5 * exh;
    this.noiseShare = rotary ? 0.45 : 0.18 + 0.25 * rough;
    this.rotSq = rotary ? 0.2 : 0;
    this.preGain = rotary ? 0.6 : 1;
    this.popAmt = 0.6 + 0.6 * exh;
    this.outGain = p.outGain || (rotary ? 0.55 : 0.62);
  }

  triggerFlutter(a) {
    if (this.turbo <= 0) return;
    this.flEnv = Math.max(this.flEnv, 0.6 * Math.min(1.5, a));
    this.flRate = 26;
    this.flPh = 0;
  }

  onPulse() {
    const P = this.P;
    const c = (this.cyl + 1) % P;
    this.cyl = c;
    const rough = this.rough;
    let a = this.cylAmp[c] * (1 + rough * 0.3 * this.rand());
    const rpm = this.rpm;
    if (this.rotary) {
      // the rotary 'brap': big pulse-to-pulse amplitude jitter and dropped pulses at idle / low rpm
      const low = clamp01(1 - (rpm - this.idleRpm) / 2600);
      if (low > 0) {
        a *= 1 + low * rough * 0.9 * this.rand();
        if (this.rand() > 1 - 0.28 * low) a *= 0.15;
      }
    } else if (rpm < this.idleRpm * 1.6) {
      // slight idle hunting / lope
      a *= 1 + 0.25 * rough * this.rand();
    }
    // fuel cut (limiter) leaves only pumping pulses
    a *= 1 - 0.9 * this.cut;
    // combustion strength: on load the burst is much stronger than motoring pulses
    a *= 0.5 + 0.5 * this.load;
    if (a < 0) a = 0;
    this.env += a;
    this.curAmp = a;
    this.jit = 1 + this.cylTime[c] + rough * 0.012 * this.rand();
    // afterfire: off-throttle above ~4000 rpm, or during limiter cut
    if (this.popCool > 0) this.popCool--;
    else {
      const thr = this.thr;
      let pr = 0;
      if (thr < 0.12 && rpm > 3800) pr = 0.045 * this.popAmt * Math.min(1, (rpm - 3800) / 3500) * (1 - thr / 0.12);
      if (this.cut > 0.5) pr += 0.05 * this.popAmt;
      if (pr > 0 && (this.rand() * 0.5 + 0.5) < pr) {
        this.popEnv += 0.35 + 0.45 * (this.rand() * 0.5 + 0.5);
        this.popDec = Math.exp(-1 / ((0.002 + 0.006 * (this.rand() * 0.5 + 0.5)) * this.sr));
        // a crackle usually comes in short clusters
        this.popCool = (this.rand() > 0.2) ? 1 + ((this.rand() * 0.5 + 0.5) * 4 | 0) : 10 + ((this.rand() * 0.5 + 0.5) * 30 | 0);
      }
    }
  }

  process(inputs, outputs, params) {
    const outCh = outputs[0];
    if (!outCh || !outCh[0]) return true;
    const out = outCh[0];
    const n = out.length;
    const active = params.active[0] > 0.5;
    if (!active && this.silent) {
      out.fill(0);
      for (let c = 1; c < outCh.length; c++) outCh[c].fill(0);
      return true;
    }
    this.silent = false;
    const sr = this.sr, invSr = this.invSr;
    const rpmT = Math.max(0, params.rpm[0]);
    const thrT = clamp01(params.throttle[0]);
    const loadT = clamp01(params.load[0]);
    const boostT = clamp01(params.boost[0]);
    const limOn = params.limiter[0] > 0.5;
    const ampT = active ? 1 : 0;
    if (this.first) { this.rpm = rpmT; this.thr = thrT; this.load = loadT; this.boost = boostT; this.first = false; }
    if (limOn && !this.limWas) this.limPhase = 0; // start every limiter hit with a cut
    this.limWas = limOn;

    // ---- per-block coefficients (from the current smoothed state) ----
    const rpm0 = this.rpm, load0 = this.load, thr0 = this.thr, boost0 = this.boost;
    const f0 = Math.max(1, rpm0 / 60 * this.pulsesPerRev);
    const period = 1 / f0;
    const rn = clamp01((rpm0 - this.idleRpm) / Math.max(1000, this.limRpm - this.idleRpm)); // 0 idle .. 1 limiter
    const tauD = Math.max(0.0003, Math.min(period * (0.28 - 0.18 * load0), 0.0018 - 0.0006 * load0));
    this.dDec = Math.exp(-invSr / tauD);
    this.kAtt = 1 - Math.exp(-invSr / (0.00006 + 0.0004 * (1 - load0)));
    // brightness: closed throttle is muffled, full load opens right up
    const bright = load0 * (0.55 + 0.45 * this.exh);
    this.lp.set(950 + 450 * rn + bright * (3000 + 4500 * rn), 0.75, sr);
    this.fi.set(260 + 900 * rn, 1.4, sr);
    const fw = 2300 + 5200 * boost0;
    this.fw.set(fw * 1.12, 7, sr);
    const drive = 1 + (0.6 + 3.2 * this.exh) * load0 * load0;
    const preG = 0.6 * this.preGain;
    const invDrive = 1 / Math.pow(drive * preG, 0.65);
    // level: louder on throttle and with rpm; engine braking clearly quieter
    const gain = (0.6 + 0.4 * Math.pow(load0, 0.8)) * (0.75 + 0.25 * rn) * this.outGain;
    const intakeW = (0.1 + 0.7 * thr0) * (0.3 + 0.7 * rn);
    const turboW = this.turbo * Math.pow(boost0, 1.5);
    const spoolW = this.turbo * boost0 * (0.4 + 0.6 * thr0);
    const limRate = this.rotary ? 19 : 15;

    const buf = this.buf, pipeLen = this.pipeLen, mufA = this.mufA, mufB = this.mufB;
    const pipeFb = this.pipeFb, pipeDamp = this.pipeDamp;
    const w1 = this.w1, w2 = this.w2, w3 = this.w3 * (0.3 + load0);
    const noiseShare = this.noiseShare * (0.7 + 0.6 * load0);
    const rotSq = this.rotSq;
    const fMul = this.pulsesPerRev / 60;
    const kRpm = this.kRpm, kCtl = this.kCtl, kBoost = this.kBoost, kCut = this.kCut, kAmp = this.kAmp;
    const f1 = this.f1, f2 = this.f2, f3 = this.f3, fi = this.fi, lp = this.lp, fwf = this.fw, fp = this.fp, ff = this.ff;
    let w = this.w;

    for (let i = 0; i < n; i++) {
      // smoothing (no zipper)
      this.rpm += (rpmT - this.rpm) * kRpm;
      this.thr += (thrT - this.thr) * kCtl;
      this.load += (loadT - this.load) * kCtl;
      this.boost += (boostT - this.boost) * kBoost;
      this.amp += (ampT - this.amp) * kAmp;
      // limiter fuel-cut stutter
      let cutT = 0;
      if (limOn) {
        this.limPhase += limRate * invSr;
        if (this.limPhase >= 1) this.limPhase -= 1;
        cutT = this.limPhase < 0.5 ? 1 : 0;
      }
      this.cut += (cutT - this.cut) * kCut;

      // firing pulse train
      const f = this.rpm * fMul;
      this.pp += f * invSr * this.jit;
      if (this.pp >= 1) { this.pp -= 1; if (this.pp >= 1) this.pp = 0; this.onPulse(); }
      this.env *= this.dDec;
      this.ea += (this.env - this.ea) * this.kAtt;
      const ea = this.ea;
      const nz = this.rand();
      let x = ea * (1 + noiseShare * nz);
      if (rotSq > 0) {
        const s = 7 * Math.sin(TAU * this.pp);
        x += rotSq * (s / (1 + Math.abs(s))) * (0.25 + this.curAmp) * (0.5 + 0.5 * this.load) * (1 - 0.92 * this.cut);
      }
      // DC blocker
      const y = x - this.dcX + 0.996 * this.dcY;
      this.dcX = x; this.dcY = y;

      // exhaust pipe waveguide + muffler taps
      const d = buf[(w - pipeLen) & DMASK];
      this.pd += (d - this.pd) * pipeDamp;
      const v = y - pipeFb * this.pd;
      buf[w] = v;
      const m = v + 0.45 * buf[(w - mufA) & DMASK] - 0.3 * buf[(w - mufB) & DMASK];
      w = (w + 1) & DMASK;

      // formants + intake roar
      let s = 0.7 * m + w1 * f1.run(m) + w2 * f2.run(m) + w3 * f3.run(m);
      s += intakeW * fi.run(nz * ea * 2);
      // load-dependent tone
      lp.run(s);
      s = lp.low;
      // rasp
      s = Math.tanh(drive * s * preG) * invDrive;

      // decel pops / crackle (after the muffling LP so they stay crisp)
      if (this.popEnv > 1e-4) {
        const pe = this.popEnv;
        s += pe * (0.55 * fp.run(nz) + 0.25 * pe);
        this.popEnv = pe * this.popDec;
      }
      s *= gain;

      // turbo whistle + spool hiss
      if (turboW > 1e-4 || spoolW > 1e-4) {
        this.wPh += fw * invSr;
        if (this.wPh >= 1) this.wPh -= 1;
        s += turboW * (0.035 * Math.sin(TAU * this.wPh) + 0.05 * fwf.run(nz)) + spoolW * 0.012 * nz;
      }
      // BOV compressor-surge flutter
      if (this.flEnv > 1e-4) {
        this.flPh += this.flRate * invSr;
        if (this.flPh >= 1) this.flPh -= 1;
        const sn = Math.sin(TAU * this.flPh);
        const g = sn > 0 ? sn * sn : 0;
        s += this.flEnv * g * (0.45 * ff.run(nz) + 0.15);
        this.flEnv *= 0.99985;
        this.flRate *= 0.99998;
        if (this.flEnv < 0.002) this.flEnv = 0;
      }

      // final safety soft-clip (|out| < 0.95, ~linear below 0.4)
      const o = s * this.amp;
      out[i] = 0.95 * Math.tanh(o);
    }
    this.w = w;
    if (!active && this.amp < 1e-4) {
      this.silent = true;
      this.env = 0; this.ea = 0; this.popEnv = 0; this.flEnv = 0;
      this.buf.fill(0); this.pd = 0; this.dcX = 0; this.dcY = 0;
    }
    for (let c = 1; c < outCh.length; c++) outCh[c].set(out);
    return true;
  }
}

function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }

registerProcessor('drift-engine', EngineProcessor);
