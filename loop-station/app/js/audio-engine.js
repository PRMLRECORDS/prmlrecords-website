/*
 * PRML LOOP STATION - Web Audio engine.
 * Real microphone capture, synchronized loop playback, metronome clock,
 * per-track/master processing, offline WAV rendering.
 */

export const MAX_LOOP_SECONDS = 60;
export const MAX_TRACKS = 12;

export function defaultTrackFx() {
  return {
    low: 0,
    mid: 0,
    high: 0,
    compThreshold: -24,
    compRatio: 3,
    lowpass: 20000,
    drive: 0,
    bitcrush: 0,
    delaySend: 0,
    reverbSend: 0,
  };
}

export function defaultMasterFx() {
  return {
    low: 0,
    mid: 0,
    high: 0,
    compThreshold: -20,
    compRatio: 3,
    lowpass: 20000,
    drive: 0,
    volume: 0.85,
    delayTime: 0.32,
    delayFeedback: 0.34,
    delayMix: 0.25,
    reverbMix: 0.22,
  };
}

export function clampNumber(value, lo, hi, fallback = lo) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, n));
}

function makeDistortionCurve(amount) {
  const n = 2048;
  const curve = new Float32Array(n);
  const k = clampNumber(amount, 0, 1, 0) * 24;
  if (k < 0.01) {
    for (let i = 0; i < n; i++) curve[i] = (i / (n - 1)) * 2 - 1;
    return curve;
  }
  const norm = Math.tanh(k);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(k * x) / norm;
  }
  return curve;
}

// 8-bit-style bit-depth reduction: quantizes the waveform. amount 0 = clean, 1 = crunchy.
function makeBitcrushCurve(amount) {
  const n = 4096;
  const curve = new Float32Array(n);
  const bits = Math.max(2, Math.round(16 * (1 - clampNumber(amount, 0, 1, 0))));
  const levels = Math.pow(2, bits - 1);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.round(x * levels) / levels;
  }
  return curve;
}

function makeImpulseResponse(ctx, seconds = 2.4, decay = 2.8) {
  const rate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(rate * seconds));
  const ir = ctx.createBuffer(2, length, rate);
  // Deterministic noise makes offline WAV exports repeatable: saving "With FX"
  // and saving "Both" produce the same wet mix instead of a new random room.
  let seed = 0x12345678;
  for (let ch = 0; ch < 2; ch++) {
    const data = ir.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      const noise = ((seed >>> 0) / 4294967295) * 2 - 1;
      // One-pole lowpass makes the tail darker, like a small room.
      lp += (noise - lp) * (0.18 + 0.25 * (1 - t));
      data[i] = lp * Math.pow(1 - t, decay) * (1 - 0.3 * t);
    }
  }
  return ir;
}

function connectEq(ctx, input, settings) {
  const low = ctx.createBiquadFilter();
  low.type = 'lowshelf';
  low.frequency.value = 120;
  low.gain.value = clampNumber(settings.low, -12, 12, 0);
  const mid = ctx.createBiquadFilter();
  mid.type = 'peaking';
  mid.frequency.value = 1000;
  mid.Q.value = 0.9;
  mid.gain.value = clampNumber(settings.mid, -12, 12, 0);
  const high = ctx.createBiquadFilter();
  high.type = 'highshelf';
  high.frequency.value = 6000;
  high.gain.value = clampNumber(settings.high, -12, 12, 0);
  input.connect(low);
  low.connect(mid);
  mid.connect(high);
  return { low, mid, high, output: high };
}

function applyEq(eq, settings) {
  eq.low.gain.value = clampNumber(settings.low, -12, 12, 0);
  eq.mid.gain.value = clampNumber(settings.mid, -12, 12, 0);
  eq.high.gain.value = clampNumber(settings.high, -12, 12, 0);
}

function makeCompressor(ctx, settings) {
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = clampNumber(settings.compThreshold, -60, 0, -24);
  comp.ratio.value = clampNumber(settings.compRatio, 1, 20, 3);
  comp.knee.value = 20;
  comp.attack.value = 0.005;
  comp.release.value = 0.22;
  return comp;
}

/**
 * Build the master chain shared by realtime playback and offline export.
 * `destination` may be an AnalyserNode in realtime (connect its output onward).
 */
export function buildMasterGraph(ctx, destination, settingsIn = {}) {
  const settings = { ...defaultMasterFx(), ...settingsIn };
  const bus = ctx.createGain();
  bus.gain.value = 1;
  const eq = connectEq(ctx, bus, settings);
  const comp = makeCompressor(ctx, settings);
  const lowpass = ctx.createBiquadFilter();
  lowpass.type = 'lowpass';
  lowpass.frequency.value = clampNumber(settings.lowpass, 200, 20000, 20000);
  lowpass.Q.value = 0.6;
  const drive = ctx.createWaveShaper();
  drive.curve = makeDistortionCurve(settings.drive);
  drive.oversample = '2x';
  const volume = ctx.createGain();
  volume.gain.value = clampNumber(settings.volume, 0, 1.5, 0.85);

  eq.output.connect(comp);
  comp.connect(lowpass);
  lowpass.connect(drive);
  drive.connect(volume);
  volume.connect(destination);

  const delayInput = ctx.createGain();
  const delay = ctx.createDelay(2);
  delay.delayTime.value = clampNumber(settings.delayTime, 0.03, 1.5, 0.32);
  const delayFeedback = ctx.createGain();
  delayFeedback.gain.value = clampNumber(settings.delayFeedback, 0, 0.92, 0.34);
  const delayWet = ctx.createGain();
  delayWet.gain.value = clampNumber(settings.delayMix, 0, 1, 0.25);
  delayInput.connect(delay);
  delay.connect(delayFeedback);
  delayFeedback.connect(delay);
  delay.connect(delayWet);
  delayWet.connect(bus);

  const reverbInput = ctx.createGain();
  const convolver = ctx.createConvolver();
  convolver.buffer = makeImpulseResponse(ctx);
  const reverbWet = ctx.createGain();
  reverbWet.gain.value = clampNumber(settings.reverbMix, 0, 1, 0.22);
  reverbInput.connect(convolver);
  convolver.connect(reverbWet);
  reverbWet.connect(bus);

  return {
    bus,
    delayInput,
    reverbInput,
    analyser: null,
    apply(next) {
      Object.assign(settings, next || {});
      applyEq(eq, settings);
      comp.threshold.value = clampNumber(settings.compThreshold, -60, 0, -20);
      comp.ratio.value = clampNumber(settings.compRatio, 1, 20, 3);
      lowpass.frequency.value = clampNumber(settings.lowpass, 200, 20000, 20000);
      drive.curve = makeDistortionCurve(settings.drive);
      volume.gain.value = clampNumber(settings.volume, 0, 1.5, 0.85);
      delay.delayTime.value = clampNumber(settings.delayTime, 0.03, 1.5, 0.32);
      delayFeedback.gain.value = clampNumber(settings.delayFeedback, 0, 0.92, 0.34);
      delayWet.gain.value = clampNumber(settings.delayMix, 0, 1, 0.25);
      reverbWet.gain.value = clampNumber(settings.reverbMix, 0, 1, 0.22);
    },
    get settings() {
      return { ...settings };
    },
    nodes: { eq, comp, lowpass, drive, volume, delay, delayFeedback, delayWet, convolver, reverbWet },
  };
}

function buildTrackChain(ctx, master, destination, settingsIn = {}, opts = {}) {
  const settings = {
    volume: 0.82,
    pan: 0,
    ...defaultTrackFx(),
    ...settingsIn,
  };
  const input = ctx.createGain();
  const eq = connectEq(ctx, input, settings);
  const comp = makeCompressor(ctx, settings);
  const lowpass = ctx.createBiquadFilter();
  lowpass.type = 'lowpass';
  lowpass.frequency.value = clampNumber(settings.lowpass, 200, 20000, 20000);
  lowpass.Q.value = 0.7;
  const drive = ctx.createWaveShaper();
  drive.curve = makeDistortionCurve(settings.drive);
  drive.oversample = '2x';
  const bitcrush = ctx.createWaveShaper();
  bitcrush.curve = makeBitcrushCurve(settings.bitcrush);
  const volume = ctx.createGain();
  volume.gain.value = opts.effectiveVolume ?? clampNumber(settings.volume, 0, 1.5, 0.82);
  const panner = ctx.createStereoPanner();
  panner.pan.value = clampNumber(settings.pan, -1, 1, 0);

  eq.output.connect(comp);
  comp.connect(lowpass);
  lowpass.connect(drive);
  drive.connect(bitcrush);
  bitcrush.connect(volume);
  volume.connect(panner);

  let analyser = null;
  if (destination) {
    if (opts.withAnalyser) {
      analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.72;
      panner.connect(analyser);
      analyser.connect(destination);
    } else {
      panner.connect(destination);
    }
  }

  let delaySend = null;
  let reverbSend = null;
  if (master && master.delayInput) {
    delaySend = ctx.createGain();
    delaySend.gain.value = clampNumber(settings.delaySend, 0, 1, 0);
    panner.connect(delaySend);
    delaySend.connect(master.delayInput);
  }
  if (master && master.reverbInput) {
    reverbSend = ctx.createGain();
    reverbSend.gain.value = clampNumber(settings.reverbSend, 0, 1, 0);
    panner.connect(reverbSend);
    reverbSend.connect(master.reverbInput);
  }

  return {
    input,
    analyser,
    settings,
    applyFx(next) {
      Object.assign(settings, next || {});
      applyEq(eq, settings);
      comp.threshold.value = clampNumber(settings.compThreshold, -60, 0, -24);
      comp.ratio.value = clampNumber(settings.compRatio, 1, 20, 3);
      lowpass.frequency.value = clampNumber(settings.lowpass, 200, 20000, 20000);
      drive.curve = makeDistortionCurve(settings.drive);
      bitcrush.curve = makeBitcrushCurve(settings.bitcrush);
      if (delaySend) delaySend.gain.value = clampNumber(settings.delaySend, 0, 1, 0);
      if (reverbSend) reverbSend.gain.value = clampNumber(settings.reverbSend, 0, 1, 0);
    },
    applyMix(next) {
      const volumeValue = clampNumber(next.volume ?? settings.volume, 0, 1, 0.82);
      settings.volume = volumeValue;
      settings.pan = clampNumber(next.pan ?? settings.pan, -1, 1, 0);
      const muted = Boolean(next.mute);
      const excludedBySolo = Boolean(next.soloActive) && !next.solo;
      volume.gain.value = muted || excludedBySolo ? 0 : next.effectiveVolume ?? volumeValue;
      panner.pan.value = settings.pan;
    },
    nodes: { eq, comp, lowpass, drive, bitcrush, volume, panner, delaySend, reverbSend },
  };
}

/** Fit any AudioBuffer to an exact loop duration with linear resampling. */
export function fitAudioBuffer(audioBuffer, durationSeconds, ctx, { stereo = true } = {}) {
  const sampleRate = ctx.sampleRate;
  const targetFrames = Math.max(1, Math.round(durationSeconds * sampleRate));
  const sourceChannels = audioBuffer.numberOfChannels;
  const out = ctx.createBuffer(stereo ? 2 : Math.min(2, sourceChannels), targetFrames, sampleRate);
  for (let ch = 0; ch < out.numberOfChannels; ch++) {
    const src = audioBuffer.getChannelData(Math.min(ch, sourceChannels - 1));
    const dst = out.getChannelData(ch);
    if (src.length === targetFrames) {
      dst.set(src);
      continue;
    }
    const ratio = src.length / targetFrames;
    for (let i = 0; i < targetFrames; i++) {
      const pos = i * ratio;
      const i0 = Math.floor(pos);
      const frac = pos - i0;
      const a = src[Math.min(i0, src.length - 1)] || 0;
      const b = src[Math.min(i0 + 1, src.length - 1)] || 0;
      dst[i] = a * (1 - frac) + b * frac;
    }
  }
  return out;
}

/** Mix layered loop buffers into one stereo AudioBuffer of exact duration. */
export function mixLayers(layers, durationSeconds, ctx) {
  const frames = Math.max(1, Math.round(durationSeconds * ctx.sampleRate));
  const out = ctx.createBuffer(2, frames, ctx.sampleRate);
  const left = out.getChannelData(0);
  const right = out.getChannelData(1);
  for (const layer of layers) {
    if (!layer || !layer.buffer) continue;
    const buf = layer.buffer.duration === frames / ctx.sampleRate ? layer.buffer : fitAudioBuffer(layer.buffer, durationSeconds, ctx);
    const l = buf.getChannelData(0);
    const r = buf.getChannelData(Math.min(1, buf.numberOfChannels - 1));
    for (let i = 0; i < frames; i++) {
      left[i] += l[i] || 0;
      right[i] += r[i] || 0;
    }
  }
  return out;
}

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.initPromise = null;
    this.master = null;
    this.masterAnalyser = null;
    this.trackNodes = new Map();
    this.sources = new Map();
    this.stream = null;
    this.inputSource = null;
    this.inputAnalyser = null;
    this.inputGain = null;
    this.silentGain = null;
    this.recorderNode = null;
    this.clockNode = null;
    this.workletsReady = false;
    this.workletError = '';
    this.metronome = { enabled: true, volume: 0.5, accent: true };
    this.clockForce = false;
    this.clockRunning = false;
    this.fallbackClockTimer = null;
    this.fallbackNextTick = 0;
    this.fallbackTickIndex = 0;
    this.fallbackConfig = null;
    this.loopOrigin = null;
    this.loopDuration = 8;
    this.inputDeviceId = '';
    this.inputLabel = '';
    this.inputSettings = {};
    this.inputChannelMode = 'stereo';
    this._inputChannelCount = 0;
    this._inputSplitter = null;
    this._inputMerger = null;
    this.outputDeviceId = '';
    this.outputLabel = '';
    this.liveMonitor = false;
    this.capture = null;
    this._listeners = new Map();
    this._recordResolve = null;
    this._recordReject = null;
    this._recordTimer = null;
    this._monitorChunkHandler = null;
    this._scriptCapture = null;
    this._scriptFree = null;
    this._freeCapture = false;
    this._destroyed = false;
  }

  on(event, handler) {
    if (!this._listeners.has(event)) this._listeners.set(event, new Set());
    this._listeners.get(event).add(handler);
    return () => this._listeners.get(event)?.delete(handler);
  }

  emit(event, detail) {
    for (const handler of this._listeners.get(event) || []) {
      try {
        handler(detail);
      } catch (err) {
        console.warn(`[audio] listener ${event} failed`, err);
      }
    }
  }

  async ensureReady() {
    if (this.ready) {
      if (this.ctx.state === 'suspended') await this.ctx.resume();
      return;
    }
    if (this.initPromise) return this.initPromise;
    this.initPromise = (async () => {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) throw new Error('Web Audio API is unavailable in this browser.');
      this.ctx = new AudioCtx({ latencyHint: 'interactive' });
      this.masterAnalyser = this.ctx.createAnalyser();
      this.masterAnalyser.fftSize = 1024;
      this.masterAnalyser.smoothingTimeConstant = 0.78;
      this.master = buildMasterGraph(this.ctx, this.masterAnalyser, defaultMasterFx());
      this.masterAnalyser.connect(this.ctx.destination);

      this.silentGain = this.ctx.createGain();
      this.silentGain.gain.value = 0;
      this.silentGain.connect(this.ctx.destination);

      await this.loadWorklets();
      await this.ensureRecorderNode();
      await this.ensureClockNode();
      if (this.ctx.state === 'suspended') await this.ctx.resume();
      this.ready = true;
      this.emit('ready', { sampleRate: this.ctx.sampleRate, latency: this.ctx.baseLatency || 0 });
    })();
    try {
      await this.initPromise;
    } catch (err) {
      this.initPromise = null;
      throw err;
    }
  }

  async loadWorklets() {
    if (!this.ctx.audioWorklet || typeof AudioWorkletNode === 'undefined') {
      this.workletsReady = false;
      this.workletError = 'AudioWorklet unavailable; using ScriptProcessor + lookahead fallback.';
      return;
    }
    try {
      await Promise.all([
        this.ctx.audioWorklet.addModule(new URL('../worklets/clock-processor.js', import.meta.url)),
        this.ctx.audioWorklet.addModule(new URL('../worklets/recorder-processor.js', import.meta.url)),
      ]);
      this.workletsReady = true;
    } catch (err) {
      this.workletsReady = false;
      this.workletError = `AudioWorklet failed (${err.message}); using fallback.`;
      console.warn('[audio]', this.workletError);
    }
  }

  async ensureRecorderNode() {
    if (this.recorderNode) return this.recorderNode;
    if (!this.ctx) throw new Error('Audio context not ready');
    if (this.workletsReady) {
      const node = new AudioWorkletNode(this.ctx, 'prml-recorder', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
        channelCount: 2,
        channelCountMode: 'explicit',
      });
      node.port.onmessage = (event) => this.handleRecorderMessage(event.data || {});
      node.connect(this.silentGain);
      this.recorderNode = node;
      return node;
    }
    const node = this.ctx.createScriptProcessor(4096, 2, 2);
    node.onaudioprocess = (event) => this.handleScriptProcessor(event);
    node.connect(this.silentGain);
    this.recorderNode = node;
    return node;
  }

  async ensureClockNode() {
    if (this.clockNode || !this.workletsReady || !this.ctx) return this.clockNode;
    const node = new AudioWorkletNode(this.ctx, 'prml-clock', {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [1],
    });
    node.port.onmessage = (event) => this.handleClockMessage(event.data || {});
    node.connect(this.silentGain);
    this.clockNode = node;
    return node;
  }

  handleClockMessage(msg) {
    if (msg.type === 'tick') {
      this.playClick(msg.time, msg.isDownbeat, msg.isBeat);
      this.emit('tick', msg);
    } else if (msg.type === 'started' || msg.type === 'stopped') {
      this.emit('clock-state', msg);
    }
  }

  handleRecorderMessage(msg) {
    if (msg.type === 'recording-complete') {
      const resolve = this._recordResolve;
      this._recordResolve = null;
      this._recordReject = null;
      if (this._recordTimer) clearTimeout(this._recordTimer);
      this._recordTimer = null;
      this.capture = null;
      this._freeCapture = false;
      this.emit('record-complete', { frames: msg.frames, reason: msg.reason || 'window' });
      if (resolve) {
        resolve({
          left: msg.left,
          right: msg.right,
          sampleRate: msg.sampleRate,
          frames: msg.frames,
          startFrame: msg.startFrame,
          reason: msg.reason || 'window',
        });
      }
    } else if (msg.type === 'monitor-chunk') {
      this.emit('monitor-chunk', { left: msg.left, right: msg.right, sampleRate: msg.sampleRate });
    } else if (msg.type === 'cancelled') {
      const reject = this._recordReject;
      this._recordResolve = null;
      this._recordReject = null;
      this.capture = null;
      if (reject) reject(new DOMException('Recording cancelled', 'AbortError'));
    }
  }

  handleScriptProcessor(event) {
    const input = event.inputBuffer;
    const channels = input.numberOfChannels;
    const left = input.getChannelData(0);
    const right = channels > 1 ? input.getChannelData(1) : left;
    const blockStart = Math.round((event.playbackTime || this.ctx.currentTime) * this.ctx.sampleRate);

    if (this.liveMonitor) {
      const l = new Float32Array(left);
      const r = new Float32Array(right);
      this.emit('monitor-chunk', { left: l, right: r, sampleRate: this.ctx.sampleRate });
    }

    const cap = this._scriptCapture;
    if (cap) {
      const from = Math.max(blockStart, cap.startFrame);
      const to = Math.min(blockStart + left.length, cap.stopFrame);
      if (to > from) {
        const src = from - blockStart;
        const dst = from - cap.startFrame;
        cap.left.set(left.subarray(src, src + (to - from)), dst);
        cap.right.set(right.subarray(src, src + (to - from)), dst);
      }
      if (blockStart + left.length >= cap.stopFrame) {
        this._scriptCapture = null;
        const resolve = this._recordResolve;
        this._recordResolve = null;
        this._recordReject = null;
        if (this._recordTimer) clearTimeout(this._recordTimer);
        this._recordTimer = null;
        this.capture = null;
        if (resolve) {
          resolve({ left: cap.left, right: cap.right, sampleRate: this.ctx.sampleRate, frames: cap.frames });
        }
      }
    }

    const free = this._scriptFree;
    if (free && left.length) {
      const room = free.maxFrames - free.written;
      if (room > 0) {
        const count = Math.min(left.length, room);
        if (free.startFrame < 0) free.startFrame = blockStart;
        free.left.set(left.subarray(0, count), free.written);
        free.right.set(right.subarray(0, count), free.written);
        free.written += count;
      }
      if (free.written >= free.maxFrames) this.finishScriptFree('max');
    }
  }

  async listInputs() {
    if (!navigator.mediaDevices?.enumerateDevices) {
      throw new Error('Media device enumeration is not available. Use localhost or HTTPS.');
    }
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter((d) => d.kind === 'audioinput');
  }

  async listOutputs() {
    if (!navigator.mediaDevices?.enumerateDevices) {
      throw new Error('Media device enumeration is not available. Use localhost or HTTPS.');
    }
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter((d) => d.kind === 'audiooutput');
  }

  get supportsOutputRouting() {
    return Boolean(this.ctx && typeof this.ctx.setSinkId === 'function');
  }

  async setOutputDevice(deviceId = '') {
    await this.ensureReady();
    if (typeof this.ctx.setSinkId !== 'function') {
      throw new Error('This browser cannot route Web Audio to a selected output. Use Chrome/Edge, or select the interface in the OS sound settings.');
    }
    await this.ctx.setSinkId(deviceId || '');
    this.outputDeviceId = deviceId || '';
    this.outputLabel = deviceId
      ? (await this.listOutputs()).find((d) => d.deviceId === deviceId)?.label || 'Audio interface'
      : 'System default';
    this.emit('output-ready', { deviceId: this.outputDeviceId, label: this.outputLabel });
    return { deviceId: this.outputDeviceId, label: this.outputLabel };
  }

  /**
   * Connect the interface to the recorder. Most browsers expose the first two
   * inputs of an audio interface; the splitter lets the player choose Input 1
   * or Input 2 for a mono source while Stereo keeps 1+2 as they arrived.
   */
  _connectInputRoute() {
    if (!this.inputSource || !this.inputGain || !this.ctx) return;
    try { this.inputSource.disconnect(); } catch {}
    for (const node of [this._inputSplitter, this._inputMerger]) {
      try { node?.disconnect(); } catch {}
    }
    this._inputSplitter = null;
    this._inputMerger = null;
    const mode = ['stereo', 'left', 'right'].includes(this.inputChannelMode) ? this.inputChannelMode : 'stereo';
    if (mode === 'stereo' || this._inputChannelCount < 2) {
      this.inputSource.connect(this.inputGain);
      return;
    }
    const splitter = this.ctx.createChannelSplitter(2);
    const merger = this.ctx.createChannelMerger(2);
    this.inputSource.connect(splitter);
    const sourceChannel = mode === 'right' ? 1 : 0;
    splitter.connect(merger, sourceChannel, 0);
    splitter.connect(merger, sourceChannel, 1);
    merger.connect(this.inputGain);
    this._inputSplitter = splitter;
    this._inputMerger = merger;
  }

  /** Change the live input route without asking for microphone permission again. */
  setInputChannelMode(mode = 'stereo') {
    this.inputChannelMode = ['stereo', 'left', 'right'].includes(mode) ? mode : 'stereo';
    if (this.inputSource) this._connectInputRoute();
    return this.inputChannelMode;
  }

  async requestInput(deviceId = '') {
    await this.ensureReady();
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone capture is unavailable. Use localhost or HTTPS.');
    }
    this.stopInput();
    const audio = {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: { ideal: 2 },
    };
    if (deviceId && deviceId !== 'default') audio.deviceId = { exact: deviceId };
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio, video: false });
    } catch (err) {
      const wrapped = new Error(
        err.name === 'NotAllowedError'
          ? 'Microphone permission was denied. Playback, import and editing still work.'
          : err.name === 'NotFoundError'
            ? 'No microphone was found. You can still import audio and use playback.'
            : `Microphone unavailable: ${err.message}`,
      );
      wrapped.name = err.name || 'Error';
      throw wrapped;
    }
    this.stream = stream;
    this.inputSource = this.ctx.createMediaStreamSource(stream);
    this.inputAnalyser = this.ctx.createAnalyser();
    this.inputAnalyser.fftSize = 1024;
    this.inputAnalyser.smoothingTimeConstant = 0.7;
    this.inputGain = this.ctx.createGain();
    this.inputGain.gain.value = Number.isFinite(this._inputTrim) ? this._inputTrim : 1;

    const recorder = await this.ensureRecorderNode();
    const track = stream.getAudioTracks()[0];
    const settings = track?.getSettings?.() || {};
    this._inputChannelCount = Math.max(1, Number(settings.channelCount) || 2);
    this._connectInputRoute();
    this.inputGain.connect(recorder);
    this.inputGain.connect(this.inputAnalyser);
    this.inputAnalyser.connect(this.silentGain);
    this.inputDeviceId = settings.deviceId || deviceId;
    this.inputLabel = track?.label || 'Microphone';
    this.inputSettings = {
      sampleRate: settings.sampleRate || this.ctx.sampleRate,
      channelCount: settings.channelCount || 2,
      latency: settings.latency || 0,
    };
    const effectiveChannels = this.inputChannelMode === 'stereo'
      ? Math.min(2, this._inputChannelCount)
      : (this.inputChannelMode === 'right' && this._inputChannelCount < 2 ? 1 : 1);
    this.emit('input-ready', {
      label: this.inputLabel,
      deviceId: this.inputDeviceId,
      settings: this.inputSettings,
      channelMode: this.inputChannelMode,
      effectiveChannels,
    });
    return {
      label: this.inputLabel,
      deviceId: this.inputDeviceId,
      settings: this.inputSettings,
      channelMode: this.inputChannelMode,
      channelCount: this._inputChannelCount,
      effectiveChannels,
    };
  }

  /**
   * Clean input trim, exposed as the INPUT FX knob. It is a gain stage on the
   * captured/analysed input, not an effect: no tone shaping, no latency.
   */
  setInputGain(value) {
    const trim = Math.max(0, Math.min(2, Number(value) || 0));
    this._inputTrim = trim;
    if (this.inputGain && this.ctx) {
      this.inputGain.gain.setTargetAtTime(trim, this.ctx.currentTime, 0.01);
    }
  }

  stopInput() {
    try {
      if (this.inputSource) this.inputSource.disconnect();
    } catch {}
    if (this.stream) for (const track of this.stream.getTracks()) track.stop();
    this.stream = null;
    this.inputSource = null;
    this.inputAnalyser = null;
    this.inputGain = null;
    this.inputDeviceId = '';
    this.inputLabel = '';
    this.inputSettings = {};
    this._inputChannelCount = 0;
    this._inputSplitter = null;
    this._inputMerger = null;
    this.emit('input-stopped');
  }

  get hasInput() {
    return Boolean(this.stream && this.inputSource);
  }

  readAnalyser(analyser, scratch) {
    if (!analyser) return 0;
    analyser.getFloatTimeDomainData(scratch);
    let sum = 0;
    for (let i = 0; i < scratch.length; i++) sum += scratch[i] * scratch[i];
    return Math.sqrt(sum / scratch.length);
  }

  getInputLevel(scratch) {
    return this.readAnalyser(this.inputAnalyser, scratch || new Float32Array(1024));
  }

  getMasterLevel(scratch) {
    return this.readAnalyser(this.masterAnalyser, scratch || new Float32Array(1024));
  }

  getTrackLevel(id, scratch) {
    const track = this.trackNodes.get(id);
    if (!track || !track.analyser) return 0;
    return this.readAnalyser(track.analyser, scratch || new Float32Array(1024));
  }

  ensureTrack(id, fx = defaultTrackFx(), mix = {}) {
    if (!this.ctx) throw new Error('Audio context not ready');
    if (this.trackNodes.has(id)) return this.trackNodes.get(id);
    const node = buildTrackChain(this.ctx, this.master, this.master.bus, { ...fx, volume: mix.volume ?? 0.82, pan: mix.pan ?? 0 }, { withAnalyser: true });
    this.trackNodes.set(id, node);
    return node;
  }

  setTrackFx(id, fx) {
    const node = this.trackNodes.get(id);
    if (node) node.applyFx(fx);
  }

  setTrackMix(id, mix) {
    const node = this.trackNodes.get(id);
    if (!node) return;
    node.applyMix(mix);
  }

  setMasterFx(settings) {
    if (this.master) this.master.apply(settings);
  }

  setMetronome(settings) {
    this.metronome = { ...this.metronome, ...settings };
  }

  playClick(time, isDownbeat = false, isBeat = true) {
    if (!this.ctx) return;
    const shouldClick = this.metronome.enabled || this.clockForce;
    if (!shouldClick) return;
    if (time < this.ctx.currentTime - 0.02) return;
    const volume = clampNumber(this.metronome.volume, 0, 1, 0.5);
    if (volume <= 0.0001) return;
    const accentOn = Boolean(this.metronome.accent);
    const gainValue = (isDownbeat && accentOn ? 0.65 : isBeat ? 0.38 : 0.16) * volume;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.value = isDownbeat ? 1900 : isBeat ? 1350 : 2200;
    const t = Math.max(time, this.ctx.currentTime + 0.001);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, gainValue), t + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.035);
    osc.connect(gain);
    gain.connect(this.master.bus);
    osc.start(t);
    osc.stop(t + 0.045);
    osc.onended = () => {
      try {
        osc.disconnect();
        gain.disconnect();
      } catch {}
    };
  }

  startClock({ atTime, originTime, bpm, beatSeconds, beatsPerBar, subdivision, force = false }) {
    if (!this.ctx) return;
    this.stopClock();
    this.clockForce = Boolean(force);
    const config = {
      atTime: Math.max(this.ctx.currentTime, Number(atTime) || this.ctx.currentTime),
      originTime: Number(originTime) || this.ctx.currentTime,
      bpm: clampNumber(bpm, 40, 240, 120),
      beatSeconds: clampNumber(beatSeconds || 60 / clampNumber(bpm, 40, 240, 120), 0.08, 2, 0.5),
      beatsPerBar: Math.max(1, Math.round(Number(beatsPerBar) || 4)),
      subdivision: [1, 2, 4].includes(Number(subdivision)) ? Number(subdivision) : 1,
    };
    this.clockRunning = true;
    if (this.workletsReady && this.clockNode) {
      this.clockNode.port.postMessage({ type: 'start', ...config });
      return;
    }
    this.startFallbackClock(config);
  }

  startFallbackClock(config) {
    const interval = config.beatSeconds / config.subdivision;
    const first = config.originTime + Math.ceil((config.atTime - config.originTime) / interval) * interval;
    this.fallbackConfig = config;
    this.fallbackNextTick = first;
    this.fallbackTickIndex = Math.round((first - config.originTime) / interval);
    const tickFrames = config.beatsPerBar * config.subdivision;
    const timer = setInterval(() => {
      if (!this.clockRunning) return;
      const horizon = this.ctx.currentTime + 0.15;
      let guard = 0;
      while (this.fallbackNextTick <= horizon && guard++ < 64) {
        const index = this.fallbackTickIndex;
        this.playClick(this.fallbackNextTick, index % tickFrames === 0, index % config.subdivision === 0);
        this.fallbackNextTick += interval;
        this.fallbackTickIndex++;
      }
    }, 25);
    this.fallbackClockTimer = timer;
  }

  stopClock() {
    this.clockRunning = false;
    this.clockForce = false;
    if (this.fallbackClockTimer) {
      clearInterval(this.fallbackClockTimer);
      this.fallbackClockTimer = null;
    }
    if (this.clockNode && this.workletsReady) {
      try {
        this.clockNode.port.postMessage({ type: 'stop' });
      } catch {}
    }
  }

  setLoop({ originTime, duration }) {
    this.loopOrigin = Number.isFinite(originTime) ? originTime : null;
    if (Number.isFinite(duration) && duration > 0) this.loopDuration = duration;
  }

  getPhase(atTime = this.ctx ? this.ctx.currentTime : 0) {
    if (!this.loopOrigin || !this.loopDuration) return 0;
    const delta = atTime - this.loopOrigin;
    return ((delta % this.loopDuration) + this.loopDuration) % this.loopDuration;
  }

  startTrack(id, buffer, { when = null, gain = null } = {}) {
    if (!this.ctx || !buffer) return null;
    this.stopTrack(id);
    const nodes = this.trackNodes.get(id);
    if (!nodes) return null;
    const startAt = Math.max(this.ctx.currentTime + 0.035, when || this.ctx.currentTime + 0.035);
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.loopStart = 0;
    source.loopEnd = buffer.duration;
    source.connect(nodes.input);
    const offset = this.loopOrigin ? this.getPhase(startAt) % buffer.duration : 0;
    source.start(startAt, offset);
    this.sources.set(id, { source, startAt, offset });
    return { startAt, offset };
  }

  stopTrack(id) {
    const entry = this.sources.get(id);
    if (!entry) return;
    try {
      entry.source.stop();
      entry.source.disconnect();
    } catch {}
    this.sources.delete(id);
  }

  stopAllSources() {
    for (const id of [...this.sources.keys()]) this.stopTrack(id);
    this.loopOrigin = null;
  }

  isTrackPlaying(id) {
    return this.sources.has(id);
  }

  async armRecording(startTime, durationSeconds) {
    await this.ensureReady();
    if (!this.hasInput) throw new Error('No microphone input is active.');
    if (this._recordResolve) throw new Error('A recording is already armed.');
    const duration = Math.min(MAX_LOOP_SECONDS, Math.max(0.1, durationSeconds));
    const startFrame = Math.round(startTime * this.ctx.sampleRate);
    const frames = Math.round(duration * this.ctx.sampleRate);
    // A count-in or a next-loop-boundary arm can intentionally start several
    // seconds in the future. The watchdog must include that waiting period or it
    // will cancel a perfectly valid take before capture even begins.
    const waitSeconds = Math.max(0, startTime - this.ctx.currentTime);
    const watchdogMs = (waitSeconds + duration + 3.5) * 1000;
    this.capture = { startTime, stopTime: startTime + duration, duration, frames, startedAt: performance.now() };
    this.emit('record-armed', { startTime, duration });

    if (this.workletsReady && this.recorderNode?.port) {
      return new Promise((resolve, reject) => {
        this._recordResolve = resolve;
        this._recordReject = reject;
        this.recorderNode.port.postMessage({ type: 'arm', startFrame, durationFrames: frames });
        this._recordTimer = setTimeout(() => {
          if (!this._recordResolve) return;
          this.cancelRecording();
          reject(new Error('Recording timed out waiting for audio frames.'));
        }, watchdogMs);
      });
    }

    return new Promise((resolve, reject) => {
      this._recordResolve = resolve;
      this._recordReject = reject;
      this._scriptCapture = {
        startFrame,
        stopFrame: startFrame + frames,
        frames,
        left: new Float32Array(frames),
        right: new Float32Array(frames),
      };
      this._recordTimer = setTimeout(() => {
        if (!this._recordResolve) return;
        this.cancelRecording();
        reject(new Error('Recording timed out in ScriptProcessor fallback.'));
      }, watchdogMs);
    });
  }

  finishScriptFree(reason) {
    const free = this._scriptFree;
    if (! free) return;
    this._scriptFree = null;
    const frames = Math.max(0, free.written);
    const left = free.left.slice(0, frames);
    const right = free.right.slice(0, frames);
    const resolve = this._recordResolve;
    this._recordResolve = null;
    this._recordReject = null;
    this.capture = null;
    this._freeCapture = false;
    if (resolve) {
      resolve({
        left,
        right,
        sampleRate: this.ctx ? this.ctx.sampleRate : 44100,
        frames,
        startFrame: free.startFrame,
        reason,
      });
    }
  }

  /**
   * Loop-first capture: starts at the next audio block with no scheduling wait
   * and records until stopFreeRecording() (or the maximum loop length).
   * The captured length becomes the loop length.
   */
  async startFreeRecording(maxSeconds = MAX_LOOP_SECONDS) {
    await this.ensureReady();
    if (! this.hasInput) throw new Error('No microphone input is active.');
    if (this._recordResolve) throw new Error('A recording is already in progress.');
    const seconds = Math.min(MAX_LOOP_SECONDS, Math.max(0.5, Number(maxSeconds) || MAX_LOOP_SECONDS));
    const maxFrames = Math.round(seconds * this.ctx.sampleRate);
    this.capture = { mode: 'free', maxFrames, startedAt: performance.now() };
    this._freeCapture = true;
    this.emit('record-armed', {
      startTime: this.ctx.currentTime,
      duration: seconds,
      mode: 'free',
    });

    if (this.workletsReady && this.recorderNode?.port) {
      return new Promise((resolve, reject) => {
        this._recordResolve = resolve;
        this._recordReject = reject;
        this.recorderNode.port.postMessage({ type: 'armFree', maxFrames });
      });
    }

    return new Promise((resolve, reject) => {
      this._recordResolve = resolve;
      this._recordReject = reject;
      this._scriptFree = {
        maxFrames,
        written: 0,
        startFrame: -1,
        left: new Float32Array(maxFrames),
        right: new Float32Array(maxFrames),
      };
    });
  }

  /** Ends a loop-first capture. The pending startFreeRecording promise resolves
      with the captured audio. Returns true when a take was running. */
  stopFreeRecording() {
    if (! this._recordResolve) return false;
    if (this.workletsReady && this.recorderNode?.port) {
      this.recorderNode.port.postMessage({ type: 'stop' });
      return true;
    }
    this.finishScriptFree('stop');
    return true;
  }

  isFreeRecording() {
    return this._freeCapture;
  }

  cancelRecording() {
    this.capture = null;
    this._scriptCapture = null;
    this._scriptFree = null;
    this._freeCapture = false;
    if (this._recordTimer) clearTimeout(this._recordTimer);
    this._recordTimer = null;
    try {
      if (this.recorderNode?.port) this.recorderNode.port.postMessage({ type: 'cancel' });
    } catch {}
    const reject = this._recordReject;
    this._recordResolve = null;
    this._recordReject = null;
    if (reject) reject(new DOMException('Recording cancelled', 'AbortError'));
  }

  setMonitoring(enabled) {
    this.liveMonitor = Boolean(enabled);
    try {
      if (this.recorderNode?.port) this.recorderNode.port.postMessage({ type: 'monitor', enabled: this.liveMonitor });
    } catch {}
  }

  async previewTempo(bpm, bars = 4, beatsPerBar = 4) {
    await this.ensureReady();
    await this.ctx.resume();
    const beat = 60 / clampNumber(bpm, 40, 240, 120);
    const start = this.ctx.currentTime + 0.08;
    const count = Math.max(1, bars) * Math.max(1, beatsPerBar);
    for (let i = 0; i < count; i++) {
      this.playClick(start + i * beat, i % beatsPerBar === 0, true);
    }
    return { start, end: start + count * beat };
  }

  async renderMaster({ tracks, masterFx, duration, sampleRate = null }) {
    await this.ensureReady();
    const rate = sampleRate || this.ctx.sampleRate;
    const frames = Math.max(1, Math.ceil(duration * rate));
    const offline = new OfflineAudioContext(2, frames, rate);
    const master = buildMasterGraph(offline, offline.destination, masterFx || defaultMasterFx());
    for (const track of tracks) {
      if (!track.buffer || track.muted || track.excludedBySolo) continue;
      const source = offline.createBufferSource();
      source.buffer = track.buffer.duration === duration ? track.buffer : fitAudioBuffer(track.buffer, duration, offline);
      const chain = buildTrackChain(offline, master, master.bus, {
        ...defaultTrackFx(),
        ...track.fx,
        volume: track.volume,
        pan: track.pan,
      });
      source.connect(chain.input);
      chain.applyMix({ volume: track.volume, pan: track.pan });
      source.start(0);
    }
    return offline.startRendering();
  }

  /**
   * Render the loop mix with no EQ, compressor, filter, drive, bitcrush,
   * delay or reverb. Track volume and pan are mix settings and stay in.
   * This is the "without FX" hard-drive export.
   */
  async renderDryMix({ tracks, duration, sampleRate = null }) {
    await this.ensureReady();
    const rate = sampleRate || this.ctx.sampleRate;
    const frames = Math.max(1, Math.ceil(duration * rate));
    const offline = new OfflineAudioContext(2, frames, rate);
    for (const track of tracks) {
      if (!track.buffer || track.muted || track.excludedBySolo) continue;
      const source = offline.createBufferSource();
      source.buffer = track.buffer.duration === duration ? track.buffer : fitAudioBuffer(track.buffer, duration, offline);
      const gain = offline.createGain();
      gain.gain.value = clampNumber(track.volume ?? 0.82, 0, 1, 0.82);
      const panner = offline.createStereoPanner();
      panner.pan.value = clampNumber(track.pan ?? 0, -1, 1, 0);
      source.connect(gain);
      gain.connect(panner);
      panner.connect(offline.destination);
      source.start(0);
    }
    return offline.startRendering();
  }

  async renderStem({ track, duration, sampleRate = null }) {
    await this.ensureReady();
    if (!track.buffer) throw new Error('Track has no audio.');
    const rate = sampleRate || this.ctx.sampleRate;
    const frames = Math.max(1, Math.ceil(duration * rate));
    const offline = new OfflineAudioContext(2, frames, rate);
    const source = offline.createBufferSource();
    source.buffer = track.buffer.duration === duration ? track.buffer : fitAudioBuffer(track.buffer, duration, offline);
    const chain = buildTrackChain(offline, null, offline.destination, {
      ...defaultTrackFx(),
      ...track.fx,
      volume: track.volume,
      pan: track.pan,
    });
    source.connect(chain.input);
    chain.applyMix({ volume: track.volume, pan: track.pan });
    source.start(0);
    return offline.startRendering();
  }

  async ensureRunning() {
    await this.ensureReady();
    if (this.ctx.state !== 'running') await this.ctx.resume();
  }

  destroy() {
    this._destroyed = true;
    this.stopClock();
    this.stopAllSources();
    this.stopInput();
    this.setMonitoring(false);
    try {
      if (this.ctx && this.ctx.state !== 'closed') this.ctx.close();
    } catch {}
    this.ctx = null;
    this.ready = false;
  }
}

export { buildTrackChain, makeDistortionCurve, makeImpulseResponse };
