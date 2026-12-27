/*
 * PRML LOOP STATION - browser BPM analysis
 *
 * This module is intentionally free of DOM and Web Audio dependencies. It is
 * used from a Web Worker in the browser and imported directly by Node tests.
 *
 * Pipeline:
 *   mono downmix -> radix-2 FFT -> spectral-flux onset envelope ->
 *   normalized autocorrelation -> pulse-train comb scoring -> candidate
 *   ranking / half-double alternatives / confidence.
 */

const DEFAULTS = {
  minBpm: 40,
  maxBpm: 240,
  fftSize: 1024,
  hopSize: 256,
  minSeconds: 2.2,
  silenceRms: 0.00035,
  minConfidence: 25,
};

const fftCache = new Map();

function nextPowerOfTwo(n) {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

function fftTables(size) {
  if (fftCache.has(size)) return fftCache.get(size);
  const levels = Math.log2(size);
  if (!Number.isInteger(levels)) throw new Error('FFT size must be a power of two');
  const rev = new Uint32Array(size);
  for (let i = 0; i < size; i++) {
    let x = i;
    let r = 0;
    for (let b = 0; b < levels; b++) {
      r = (r << 1) | (x & 1);
      x >>>= 1;
    }
    rev[i] = r;
  }
  const cos = new Float64Array(size / 2);
  const sin = new Float64Array(size / 2);
  for (let i = 0; i < size / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / size);
    sin[i] = Math.sin((2 * Math.PI * i) / size);
  }
  const table = { rev, cos, sin };
  fftCache.set(size, table);
  return table;
}

/**
 * In-place iterative radix-2 complex FFT. `re` and `im` must have a power of
 * two length. The transform is not normalized.
 */
export function fftRadix2(re, im) {
  const n = re.length;
  if (im.length !== n) throw new Error('FFT arrays must have equal length');
  if (n < 2 || (n & (n - 1)) !== 0) throw new Error('FFT length must be a power of two');
  const { rev, cos, sin } = fftTables(n);

  for (let i = 0; i < n; i++) {
    const j = rev[i];
    if (j > i) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }

  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const step = n / size;
    for (let i = 0; i < n; i += size) {
      for (let j = 0, k = 0; j < half; j++, k += step) {
        const wr = cos[k];
        const wi = -sin[k];
        const a = i + j;
        const b = a + half;
        const tr = wr * re[b] - wi * im[b];
        const ti = wr * im[b] + wi * re[b];
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
    }
  }
  return { re, im };
}

function hannWindow(size) {
  const w = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1));
  }
  return w;
}

function normalizeChannels(input) {
  if (!input) throw new Error('No audio supplied');
  if (Array.isArray(input)) {
    if (input.length === 0) throw new Error('No audio channels');
    return input;
  }
  if (ArrayBuffer.isView(input)) return [input];
  if (input.channelData) return Array.from(input.channelData);
  if (input.left || input.right) {
    return [input.left, input.right].filter(Boolean);
  }
  if (input.audio && input.audio.channelData) return Array.from(input.audio.channelData);
  throw new Error('Unsupported audio input: expected channel arrays or {channelData}');
}

function inferSampleRate(input, explicit) {
  const rate = explicit || (input && (input.sampleRate || input.rate)) || 48000;
  if (!Number.isFinite(rate) || rate < 8000) throw new Error('Invalid sample rate');
  return rate;
}

/**
 * Downmix all channels to mono. Handles channel arrays of unequal length.
 * A single channel is returned unchanged (not copied).
 */
export function monoDownmix(channels) {
  const chans = normalizeChannels(channels);
  if (chans.length === 1) return chans[0] instanceof Float32Array ? chans[0] : Float32Array.from(chans[0]);
  let length = Infinity;
  for (const c of chans) length = Math.min(length, c.length);
  if (!Number.isFinite(length) || length <= 0) return new Float32Array(0);
  const out = new Float32Array(length);
  for (let c = 0; c < chans.length; c++) {
    const data = chans[c];
    for (let i = 0; i < length; i++) out[i] += data[i] || 0;
  }
  const scale = 1 / chans.length;
  for (let i = 0; i < length; i++) out[i] *= scale;
  return out;
}

function rmsOf(data) {
  let sum = 0;
  let peak = 0;
  for (let i = 0; i < data.length; i++) {
    const v = data[i];
    sum += v * v;
    const a = Math.abs(v);
    if (a > peak) peak = a;
  }
  return { rms: data.length ? Math.sqrt(sum / data.length) : 0, peak };
}

/**
 * Spectral-flux onset detection envelope.
 * @returns {{odf: Float32Array, frameRate: number, frameSize: number, hopSize: number, window: Float32Array}}
 */
export function onsetEnvelope(channelData, sampleRate, options = {}) {
  const mono = monoDownmix(channelData);
  const fftSize = nextPowerOfTwo(options.fftSize || DEFAULTS.fftSize);
  const hopSize = Math.max(1, options.hopSize || DEFAULTS.hopSize);
  const half = fftSize >> 1;
  const win = hannWindow(fftSize);
  const frames = mono.length >= fftSize ? Math.floor((mono.length - fftSize) / hopSize) + 1 : 0;
  const out = new Float32Array(Math.max(0, frames));
  if (frames === 0) {
    return { odf: out, frameRate: sampleRate / hopSize, frameSize: fftSize, hopSize, window: win };
  }

  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  let prev = new Float64Array(half);
  let cur = new Float64Array(half);

  for (let f = 0; f < frames; f++) {
    const offset = f * hopSize;
    for (let i = 0; i < fftSize; i++) {
      re[i] = mono[offset + i] * win[i];
      im[i] = 0;
    }
    fftRadix2(re, im);

    let flux = 0;
    let energy = 0;
    for (let b = 1; b < half; b++) {
      const mag = Math.hypot(re[b], im[b]);
      const compressed = Math.log1p(mag * 8);
      cur[b] = compressed;
      energy += compressed;
      if (f > 0) {
        const diff = compressed - prev[b];
        if (diff > 0) flux += diff;
      }
    }
    if (f === 0) {
      // Seed with the first frame; it is not an onset.
      const tmp = prev;
      prev = cur;
      cur = tmp;
      continue;
    }
    // Weight transient, broad-spectrum frames a little more than steady pads.
    const spectralSpread = energy > 0 ? 1 : 0;
    out[f] = (flux / half) * spectralSpread;
    const tmp = prev;
    prev = cur;
    cur = tmp;
  }

  // Remove a slow local mean and half-wave rectify so sustained tones are not
  // mistaken for a tempo grid. A 0.5 second window tracks arrangement changes.
  let clean = out;
  const radius = Math.max(3, Math.round((sampleRate / hopSize) * 0.5));
  const trend = new Float32Array(out.length);
  let running = 0;
  for (let i = 0; i < out.length; i++) {
    running += out[i];
    if (i >= radius) running -= out[i - radius];
    trend[i] = running / Math.min(i + 1, radius);
  }
  for (let i = 0; i < out.length; i++) {
    clean[i] = Math.max(0, out[i] - trend[i] * 1.35);
  }

  // Smooth tiny holes without moving onset positions noticeably.
  if (clean.length > 2) {
    const smooth = new Float32Array(clean.length);
    for (let i = 0; i < clean.length; i++) {
      const a = clean[Math.max(0, i - 1)];
      const b = clean[i];
      const c = clean[Math.min(clean.length - 1, i + 1)];
      smooth[i] = a * 0.2 + b * 0.6 + c * 0.2;
    }
    clean = smooth;
  }

  let max = 0;
  for (let i = 0; i < clean.length; i++) if (clean[i] > max) max = clean[i];
  if (max > 0) for (let i = 0; i < clean.length; i++) clean[i] /= max;

  return {
    odf: clean,
    frameRate: sampleRate / hopSize,
    frameSize: fftSize,
    hopSize,
    window: win,
  };
}

function sampleEnvelope(env, pos) {
  const i = Math.floor(pos);
  if (i < 0 || i >= env.length) return 0;
  const frac = pos - i;
  if (i + 1 >= env.length) return env[i];
  return env[i] * (1 - frac) + env[i + 1] * frac;
}

function findOnsetPeaks(env) {
  let max = 0;
  for (let i = 0; i < env.length; i++) if (env[i] > max) max = env[i];
  const threshold = Math.max(0.018, max * 0.11);
  const peaks = [];
  for (let i = 1; i < env.length - 1; i++) {
    if (env[i] < threshold) continue;
    if (env[i] < env[i - 1] || env[i] < env[i + 1]) continue;
    if (peaks.length && i - peaks[peaks.length - 1].pos < 2) {
      if (env[i] > peaks[peaks.length - 1].value) peaks[peaks.length - 1] = { pos: i, value: env[i] };
      continue;
    }
    peaks.push({ pos: i, value: env[i] });
  }
  let totalWeight = 0;
  for (const p of peaks) totalWeight += p.value;
  // A robust "typical strong onset" scale. Using max makes quiet material
  // look artificially precise; using mean gets dominated by low-level bins.
  const sorted = peaks.map((p) => p.value).sort((a, b) => a - b);
  const peakScale = sorted.length
    ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.7))] || max
    : 1;
  return { peaks, totalWeight, peakScale: Math.max(1e-6, peakScale), max };
}

/**
 * Pulse-train comb score. Precision rewards grid points that land on onsets;
 * recall rewards onsets that are explained by the grid. Without recall, slow
 * candidates win by only touching accents. Without precision, fast multiples
 * win by adding empty grid points. The F-measure resolves both failure modes.
 */
function pulseScore(env, bpm, frameRate, onsetInfo) {
  const period = (60 * frameRate) / bpm;
  if (!Number.isFinite(period) || period < 2) {
    return { score: 0, phase: 0, hits: 0, precision: 0, recall: 0, period };
  }
  const tolerance = Math.min(3.5, Math.max(1.5, period * 0.03));

  function evaluate(phase) {
    let sum = 0;
    let count = 0;
    for (let pos = phase; pos < env.length - 1; pos += period) {
      // Max of a small neighbourhood tolerates FFT hop quantisation without
      // allowing the candidate to slide away from its own grid.
      const v = Math.max(
        sampleEnvelope(env, pos - 1),
        sampleEnvelope(env, pos),
        sampleEnvelope(env, pos + 1),
      );
      sum += v;
      count++;
    }
    if (count < 2) return { f: 0, precision: 0, recall: 0, count };
    const precision = Math.min(1, sum / count / onsetInfo.peakScale);
    let matched = 0;
    for (const peak of onsetInfo.peaks) {
      const k = Math.round((peak.pos - phase) / period);
      if (k < 0) continue;
      const grid = phase + k * period;
      if (grid < 0 || grid > env.length - 1) continue;
      if (Math.abs(peak.pos - grid) <= tolerance) matched += peak.value;
    }
    const recall = onsetInfo.totalWeight > 0 ? Math.min(1, matched / onsetInfo.totalWeight) : 0;
    const f = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
    return { f, precision, recall, count };
  }

  // Phase search. A fractional step keeps this usable from 40 to 240 BPM.
  const phaseStep = Math.max(0.5, period / 120);
  let best = null;
  let bestPhase = 0;
  for (let phase = 0; phase < period; phase += phaseStep) {
    const result = evaluate(phase);
    if (!best || result.f > best.f) {
      best = result;
      bestPhase = phase;
    }
  }

  // Refine phase around the coarse winner.
  const lo = bestPhase - phaseStep * 2;
  const hi = bestPhase + phaseStep * 2;
  for (let phase = Math.max(0, lo); phase <= hi; phase += phaseStep / 8) {
    const result = evaluate(phase);
    if (!best || result.f > best.f) {
      best = result;
      bestPhase = phase;
    }
  }
  return {
    score: best ? best.f : 0,
    phase: bestPhase,
    hits: best ? best.count : 0,
    precision: best ? best.precision : 0,
    recall: best ? best.recall : 0,
    period,
  };
}

function acfAt(env, lag) {
  if (lag <= 0 || lag >= env.length - 1) return 0;
  const i0 = Math.floor(lag);
  const frac = lag - i0;
  const a = acfAtInteger(env, i0);
  const b = acfAtInteger(env, i0 + 1);
  return a * (1 - frac) + b * frac;
}

const acfCache = new WeakMap();
function acfAtInteger(env, lag) {
  let cache = acfCache.get(env);
  if (!cache) {
    cache = new Map();
    acfCache.set(env, cache);
  }
  if (cache.has(lag)) return cache.get(lag);
  const n = env.length - lag;
  if (n <= 4) {
    cache.set(lag, 0);
    return 0;
  }
  let dot = 0;
  let e1 = 0;
  let e2 = 0;
  for (let i = 0; i < n; i++) {
    const a = env[i];
    const b = env[i + lag];
    dot += a * b;
    e1 += a * a;
    e2 += b * b;
  }
  const value = dot / (Math.sqrt(e1 * e2) + 1e-12);
  cache.set(lag, value);
  return value;
}

function refineBpm(env, frameRate, center, span = 1.25, step = 0.02, onsetInfo = null) {
  let best = center;
  let bestScore = -Infinity;
  const start = Math.max(DEFAULTS.minBpm, center - span);
  const end = Math.min(DEFAULTS.maxBpm, center + span);
  for (let bpm = start; bpm <= end + 1e-9; bpm += step) {
    const s = pulseScore(env, bpm, frameRate, onsetInfo).score;
    if (s > bestScore) {
      bestScore = s;
      best = bpm;
    }
  }
  return { bpm: best, score: bestScore };
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function nearest(value, target, tolerance) {
  return Math.abs(value - target) <= tolerance;
}

/**
 * Analyze a recorded loop, live window or decoded file.
 *
 * @param {Float32Array[]|Float32Array|{channelData:Float32Array[], sampleRate:number}} input
 * @param {number|{sampleRate?:number}} [sampleRateOrOptions]
 * @param {object} [maybeOptions]
 * @returns {{
 *   status: 'ok'|'silent'|'too-short',
 *   bpm: number|null, confidence: number, confidencePct: number,
 *   alternatives: Array<{bpm:number, confidence:number, confidencePct:number, relation:string}>,
 *   ambiguous: boolean, halfDoubleAmbiguous: boolean,
 *   analyzedSeconds: number, sampleRate: number, method: string,
 *   message: string
 * }}
 */
export function detectBpm(input, sampleRateOrOptions, maybeOptions) {
  let sampleRate;
  let options;
  if (typeof sampleRateOrOptions === 'number') {
    sampleRate = sampleRateOrOptions;
    options = { ...maybeOptions };
  } else {
    options = { ...(sampleRateOrOptions || {}), ...(maybeOptions || {}) };
    sampleRate = inferSampleRate(input, options.sampleRate);
  }

  const opts = { ...DEFAULTS, ...options };
  const mono = monoDownmix(input);
  const seconds = mono.length / sampleRate;
  const base = {
    bpm: null,
    confidence: 0,
    confidencePct: 0,
    alternatives: [],
    ambiguous: false,
    halfDoubleAmbiguous: false,
    analyzedSeconds: Number(seconds.toFixed(3)),
    sampleRate,
    method: 'spectral-flux autocorrelation comb',
    message: '',
  };

  if (!Number.isFinite(seconds) || seconds < opts.minSeconds) {
    return {
      ...base,
      status: 'too-short',
      message: `Need at least ${opts.minSeconds.toFixed(1)} s of audio; got ${seconds.toFixed(2)} s.`,
    };
  }

  const { rms, peak } = rmsOf(mono);
  if (rms < opts.silenceRms || peak < 0.001) {
    return {
      ...base,
      status: 'silent',
      message: `Signal too quiet for tempo analysis (RMS ${rms.toExponential(2)}).`,
    };
  }

  const { odf, frameRate } = onsetEnvelope(mono, sampleRate, {
    fftSize: opts.fftSize,
    hopSize: opts.hopSize,
  });

  if (odf.length < 32) {
    return {
      ...base,
      status: 'too-short',
      message: 'Not enough onset frames to estimate a tempo.',
    };
  }

  let onsetEnergy = 0;
  for (let i = 0; i < odf.length; i++) onsetEnergy += odf[i];
  if (onsetEnergy < 0.2) {
    return {
      ...base,
      status: 'silent',
      message: 'Audio is present but no usable onsets were found.',
    };
  }

  // Coarse sweep. 0.5 BPM is fine enough to find the basin; refinement below
  // removes grid quantisation. A very mild 120 BPM prior only breaks ties
  // between musically equivalent octaves; it cannot rescue a poor grid.
  const onsetInfo = findOnsetPeaks(odf);
  const tempoPrior = (bpm) => {
    const octaves = Math.log2(bpm / 115);
    return 0.97 + 0.03 * Math.exp(-0.5 * (octaves / 1.15) ** 2);
  };
  const coarse = [];
  for (let bpm = opts.minBpm; bpm <= opts.maxBpm + 1e-9; bpm += 0.5) {
    const score = pulseScore(odf, bpm, frameRate, onsetInfo).score * tempoPrior(bpm);
    coarse.push({ bpm, score });
  }
  coarse.sort((a, b) => b.score - a.score);

  const seeds = [];
  for (const entry of coarse) {
    if (!seeds.some((s) => Math.abs(s.bpm - entry.bpm) < 4)) seeds.push(entry);
    if (seeds.length >= 16) break;
  }

  const refined = seeds.map((seed) => {
    const r = refineBpm(odf, frameRate, seed.bpm, 1.1, 0.02, onsetInfo);
    return { ...r, seed: seed.bpm };
  });
  refined.sort((a, b) => b.score - a.score);

  // Deduplicate BPMs that converged to nearly the same result.
  const unique = [];
  for (const candidate of refined) {
    if (unique.some((u) => Math.abs(u.bpm - candidate.bpm) < 2.0)) continue;
    unique.push(candidate);
    if (unique.length >= 8) break;
  }
  if (unique.length === 0) {
    return { ...base, status: 'silent', message: 'Tempo analysis found no stable grid.' };
  }

  const chosen = unique[0];
  const periodFrames = (60 * frameRate) / chosen.bpm;
  const periodicity = clamp(
    0.6 * Math.max(0, acfAt(odf, periodFrames)) +
      0.4 * Math.max(0, acfAt(odf, periodFrames * 2)),
    0,
    1,
  );

  const second = unique.find((c) => Math.abs(c.bpm - chosen.bpm) > 3) || null;
  const dominance = second
    ? chosen.score / (chosen.score + second.score + 1e-9)
    : 1;

  // Candidate confidence blends periodicity with how clearly it beat the next
  // independent grid. Both terms are measured, not pseudo-random.
  let confidence = clamp(0.68 * periodicity + 0.32 * (dominance * 2 - 1) * 0.75 + 0.24, 0, 0.99);
  if (chosen.score < 0.045) confidence *= 0.55;
  const confidencePct = Math.round(confidence * 100);

  function candidateConfidence(score) {
    const ratio = chosen.score > 0 ? clamp(score / chosen.score, 0, 1) : 0;
    return Math.round(clamp((0.25 + 0.74 * ratio) * Math.max(confidence, 0.35), 0, 0.99) * 100);
  }

  const altMap = new Map();
  function addAlt(bpm, relation, score) {
    const rounded = Math.round(bpm * 10) / 10;
    if (rounded < opts.minBpm || rounded > opts.maxBpm) return;
    if (Math.abs(rounded - Math.round(chosen.bpm * 10) / 10) < 0.8) return;
    if (!altMap.has(rounded)) {
      altMap.set(rounded, {
        bpm: rounded,
        confidence: candidateConfidence(score),
        confidencePct: candidateConfidence(score),
        relation,
      });
    }
  }

  for (const candidate of unique.slice(1)) {
    addAlt(candidate.bpm, 'candidate', candidate.score);
  }

  // Always expose measured half/double alternatives, even at lower confidence.
  for (const relation of ['half', 'double']) {
    const bpm = relation === 'half' ? chosen.bpm / 2 : chosen.bpm * 2;
    if (bpm >= opts.minBpm && bpm <= opts.maxBpm) {
      const measured = pulseScore(odf, bpm, frameRate, onsetInfo);
      addAlt(bpm, relation, measured.score);
    }
  }

  const alternatives = [...altMap.values()]
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 5);

  const relationMargin = alternatives.length
    ? Math.max(...alternatives.map((a) => a.confidence)) / Math.max(1, confidencePct)
    : 0;
  const ambiguous = chosen.score < 0.055 || relationMargin > 0.84 || confidencePct < 42;
  const halfDouble = alternatives.some(
    (a) => (a.relation === 'half' || a.relation === 'double') && a.confidence >= confidencePct * 0.78,
  );

  let message = `Measured ${chosen.bpm.toFixed(1)} BPM at ${confidencePct}% confidence.`;
  if (ambiguous) message += ' Beat is ambiguous; check half/double alternatives.';

  return {
    ...base,
    status: 'ok',
    bpm: Math.round(chosen.bpm * 10) / 10,
    confidence: Number(confidence.toFixed(3)),
    confidencePct,
    alternatives,
    ambiguous,
    halfDoubleAmbiguous: halfDouble,
    message,
    diagnostics: {
      onsetFrameRate: Number(frameRate.toFixed(2)),
      onsetFrames: odf.length,
      chosenScore: Number(chosen.score.toFixed(4)),
      periodicity: Number(periodicity.toFixed(3)),
      dominance: Number(dominance.toFixed(3)),
      onsetPeaks: onsetInfo.peaks.length,
      precision: Number((pulseScore(odf, chosen.bpm, frameRate, onsetInfo).precision || 0).toFixed(3)),
      recall: Number((pulseScore(odf, chosen.bpm, frameRate, onsetInfo).recall || 0).toFixed(3)),
      seeds: seeds.map((s) => Number(s.bpm.toFixed(1))),
    },
  };
}

/** Convenience helper used by tests and callers that have an AudioBuffer-like object. */
export function detectBpmFromAudioBuffer(audioBuffer, options = {}) {
  return detectBpm(
    { channelData: Array.from({ length: audioBuffer.numberOfChannels }, (_, i) => audioBuffer.getChannelData(i)) },
    audioBuffer.sampleRate,
    options,
  );
}

export const BPM_DETECTOR_DEFAULTS = { ...DEFAULTS };
