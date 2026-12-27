// PRML LOOP STATION — big-button loop-first controller.
// The UI is intentionally simple: one Record/Finish/Play/Stop button per loop,
// an "Add a sound" button for overdubs, and advanced tools in native dialogs.

import {
  AudioEngine,
  MAX_LOOP_SECONDS,
  defaultTrackFx,
  defaultMasterFx,
  mixLayers,
} from './audio-engine.js';
import { CONTROLLER_PROFILES, LEARNABLE_ACTIONS } from './controller-profiles.js';
import { encodeAudioBufferToWav } from './wav.js';
import { makeZip, makeExportBaseName, makeExportNames } from './export.js';

const engine = new AudioEngine();
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const state = {
  bpm: null,          // guessed from the first loop; never a fixed default
  beatsPerBar: 4,
  countIn: 0,
  metronome: true,
  loopOrigin: null,
  loopDuration: 0,
  tracks: [],
  selectedTrackId: 1,
  taps: [],
  profileId: null,
  customMap: {},
  learnTarget: null,
  inputChannelCount: 0,
  exporting: false,
};

const effectiveBpm = () => state.bpm ?? 120;

// Optional measurement hook. The local edition has no listener; the PRML
// website analytics script consumes this custom event after consent.
function trackEvent(name, params = {}) {
  try {
    window.dispatchEvent(new CustomEvent('prml:track', { detail: { name, params } }));
  } catch {}
}

// ---------------------------------------------------------------- preferences
function readPref(key, fallback = '') {
  try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
}

function writePref(key, value) {
  try { localStorage.setItem(key, value); } catch {}
}

// ---------------------------------------------------------------- audio helpers
function makeBuffer(channels, sampleRate, duration) {
  const frames = Math.max(1, Math.round(duration * sampleRate));
  const buffer = engine.ctx.createBuffer(2, frames, sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const src = channels[Math.min(ch, channels.length - 1)] || channels[0];
    const dst = buffer.getChannelData(ch);
    if (!src) continue;
    if (src.length === frames) dst.set(src);
    else {
      const ratio = src.length / frames;
      for (let i = 0; i < frames; i++) {
        const pos = i * ratio;
        const i0 = Math.floor(pos);
        const frac = pos - i0;
        dst[i] = (src[Math.min(i0, src.length - 1)] || 0) * (1 - frac)
          + (src[Math.min(i0 + 1, src.length - 1)] || 0) * frac;
      }
    }
  }
  return buffer;
}

// Rotate a free capture into an exact loop-length frame buffer so overdubs stay aligned.
function placeCaptureInLoop(capture, loopFrames, rotationFrames) {
  const left = new Float32Array(loopFrames);
  const right = new Float32Array(loopFrames);
  const frames = Math.min(capture.frames, capture.left.length);
  const rotation = Math.round(rotationFrames) % loopFrames;
  const preRoll = rotation < 0 ? Math.min(-rotation, frames) : 0;
  const written = new Uint8Array(loopFrames);
  for (let i = preRoll; i < frames; i++) {
    const position = i + rotation;
    if (position < 0) continue;
    const dst = position % loopFrames;
    if (written[dst] === 0) {
      left[dst] = capture.left[i] || 0;
      right[dst] = capture.right[i] || 0;
      written[dst] = 1;
    } else {
      left[dst] += capture.left[i] || 0;
      right[dst] += capture.right[i] || 0;
    }
  }
  return [left, right];
}

// Blend the loop's tail into its head so the wrap-around point is seamless (no click).
function crossfadeLoopSeam(left, right, frames, sampleRate, seconds = 0.02) {
  const c = Math.max(1, Math.min(Math.round(seconds * sampleRate), Math.floor(frames / 2)));
  for (let i = 0; i < c; i++) {
    const t = i / c;
    const head = i;
    const tail = frames - c + i;
    const lHead = left[head];
    const rHead = right[head];
    left[head] = lHead * (1 - t) + left[tail] * t;
    right[head] = rHead * (1 - t) + right[tail] * t;
  }
}

// Guess tempo from the recorded loop length: assume a whole number of beats.
function guessTempoFromLength(duration) {
  if (!duration || duration <= 0) return null;
  const candidates = [];
  for (const beats of [2, 3, 4, 6, 8, 12, 16, 24, 32]) {
    const bpm = (beats * 60) / duration;
    if (bpm >= 40 && bpm <= 240) candidates.push({ bpm, beats });
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => Math.abs(a.bpm - 120) - Math.abs(b.bpm - 120));
  return candidates[0];
}

function layerFromBuffer(name, buffer) {
  return { name, createdAt: new Date().toISOString(), sampleRate: buffer.sampleRate, buffer };
}

function rebuildTrackBuffer(track) {
  track.buffer = (engine.ctx && track.layers.length)
    ? mixLayers(track.layers, state.loopDuration, engine.ctx)
    : null;
}

function trackById(id) { return state.tracks.find((t) => t.id === id); }
function hasLoop() { return state.loopDuration > 0.1 && state.tracks.some((t) => t.layers.length); }
function hasRecording() { return state.loopDuration > 0.1 && state.tracks.some((t) => t.buffer); }
function someRecording() { return state.tracks.some((t) => t.isRecording); }

function ensureLoopClock(when) {
  if (!state.loopOrigin) state.loopOrigin = when;
  engine.setLoop({ originTime: state.loopOrigin, duration: state.loopDuration || 4 });
  engine.startClock({
    atTime: when,
    originTime: state.loopOrigin,
    bpm: effectiveBpm(),
    beatsPerBar: state.beatsPerBar,
    subdivision: 2,
    force: state.metronome,
  });
}

function startPendingTracks(when) {
  for (const t of state.tracks) {
    if (t.buffer && !engine.isTrackPlaying(t.id)) engine.startTrack(t.id, t.buffer, { when });
  }
}

// ---------------------------------------------------------------- audio + devices
let inputResolver = null;

async function ensureAudio() {
  await engine.ensureReady();
  for (const t of state.tracks) {
    if (!engine.trackNodes.has(t.id)) {
      engine.ensureTrack(t.id, t.fx, { volume: t.volume, pan: t.pan });
    }
  }
  return engine;
}

function savedInputId() {
  const saved = readPref('prml.mainInput', '');
  return saved === 'default' ? '' : saved;
}

function savedChannelMode() {
  const mode = readPref('prml.inputChannels', 'stereo');
  return ['stereo', 'left', 'right'].includes(mode) ? mode : 'stereo';
}

function savedOutputId() {
  return readPref('prml.outputDevice', '');
}

function channelText(mode, channels) {
  if (channels < 2 && mode !== 'stereo') return 'this input has one channel, so Input 1 is used';
  if (mode === 'left') return 'Input 1 only';
  if (mode === 'right') return 'Input 2 only';
  return channels > 1 ? 'both inputs (1 + 2)' : 'one input channel';
}

function updateSoundFormat(info = null) {
  const el = $('#sound-format');
  if (!el) return;
  if (!engine.hasInput) {
    const label = readPref('prml.inputLabel', '');
    el.textContent = label
      ? `Saved input: ${label}. It will turn on the next time you record or open Sound setup.`
      : 'Sample rate and latency will appear after you turn on your microphone.';
    return;
  }
  const settings = info?.settings || engine.inputSettings;
  const channels = info?.channelCount ?? state.inputChannelCount ?? engine._inputChannelCount ?? settings.channelCount ?? 2;
  const latencyMs = settings.latency ? `${Math.round(settings.latency * 1000)} ms device latency` : 'device latency reported by the browser';
  el.textContent = `Input: ${engine.inputLabel} · ${settings.sampleRate || engine.ctx?.sampleRate || 48000} Hz · ${channelText(engine.inputChannelMode, channels)} · ${latencyMs}`;
}

function updateSoundState(extra = '') {
  const ready = engine.hasInput;
  $('#sound-btn').classList.toggle('is-ready', ready);
  const label = readPref('prml.inputLabel', '');
  const hero = $('#sound-state');
  if (ready) hero.textContent = `Ready to record with ${engine.inputLabel}. Tap Sound setup to change it.`;
  else if (label) hero.textContent = `Saved sound: ${label}. It will turn on when you tap Record.`;
  else hero.textContent = 'No microphone yet. Tap Sound setup when you are ready.';
  if (extra) hero.textContent = extra;
}

function deviceOptions(select, devices, defaultLabel, fallbackPrefix, selectedValue) {
  select.textContent = '';
  select.appendChild(new Option(defaultLabel, ''));
  devices.forEach((device, index) => {
    const option = new Option(device.label || `${fallbackPrefix} ${index + 1}`, device.deviceId || '');
    select.appendChild(option);
  });
  const wanted = selectedValue ?? '';
  select.value = [...select.options].some((option) => option.value === wanted) ? wanted : '';
}

async function refreshDeviceOptions({ inputValue = null, outputValue = null } = {}) {
  await ensureAudio();
  let inputs = [];
  let outputs = [];
  try { inputs = (await engine.listInputs()).filter((d) => d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications'); } catch {}
  try { outputs = (await engine.listOutputs()).filter((d) => d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications'); } catch {}

  const inputSelect = $('#input-select');
  const outputSelect = $('#output-select');
  const wantedInput = inputValue ?? (engine.inputDeviceId || savedInputId());
  const wantedOutput = outputValue ?? (engine.outputDeviceId || savedOutputId());
  deviceOptions(inputSelect, inputs, 'Default microphone', 'Microphone', wantedInput);
  deviceOptions(outputSelect, outputs, 'System default speakers', 'Speakers', wantedOutput);
  $('#input-channel').value = savedChannelMode();

  const supportsOutput = engine.supportsOutputRouting;
  outputSelect.disabled = !supportsOutput || outputs.length === 0;
  if (!supportsOutput) {
    $('#output-hint').textContent = 'This browser sends sound to your computer’s system speakers. Set your headphones or interface in the computer’s sound settings, or open this page in Chrome or Edge.';
  } else if (!outputs.length) {
    $('#output-hint').textContent = 'No separate speakers were found. Playback will use your system default.';
  } else {
    $('#output-hint').textContent = 'Pick the speakers or headphones connected to your interface. Chrome may ask you to allow this.';
  }
  updateSoundFormat();
  return { inputs, outputs };
}

async function connectInput(deviceId = '', channelMode = null) {
  await ensureAudio();
  const mode = ['stereo', 'left', 'right'].includes(channelMode) ? channelMode : savedChannelMode();
  engine.setInputChannelMode(mode);
  const info = await engine.requestInput(deviceId || '');
  state.inputChannelCount = Number(info.channelCount) || engine._inputChannelCount || 2;
  writePref('prml.mainInput', info.deviceId || deviceId || 'default');
  writePref('prml.inputLabel', info.label);
  writePref('prml.inputChannels', mode);
  updateSoundState();
  updateSoundFormat(info);
  return info;
}

function openSoundDialogFromHeader() {
  const dialog = $('#sound-dialog');
  if (dialog.open) return;
  $('#sound-error').hidden = true;
  $('#sound-error').textContent = '';
  $('#input-select').value = savedInputId();
  $('#input-channel').value = savedChannelMode();
  $('#output-select').value = savedOutputId();
  updateSoundFormat();
  dialog.showModal();
  primeSoundDialog();
}

// Opening Sound setup is a user gesture, so ask for the current input right
// away. That fills in the real device names and unlocks the output picker in
// one visit instead of making the player open the dialog twice.
async function primeSoundDialog() {
  try {
    await refreshDeviceOptions();
    if (!engine.hasInput) {
      try {
        await connectInput(savedInputId(), savedChannelMode());
        await refreshDeviceOptions();
        $('#input-hint').textContent = 'Microphone is on. Pick your devices, then tap “Turn on this sound”.';
      } catch (err) {
        $('#input-hint').textContent = friendlyInputError(err);
      }
    }
  } catch (err) {
    $('#input-hint').textContent = err.message;
  }
}

async function applySoundSetup() {
  const dialog = $('#sound-dialog');
  const button = $('#sound-use');
  if (dialog.dataset.busy === '1') return;
  dialog.dataset.busy = '1';
  const error = $('#sound-error');
  error.hidden = true;
  error.textContent = '';
  button.disabled = true;
  const oldLabel = button.textContent;
  button.textContent = 'Turning on…';
  const wantedInput = $('#input-select').value;
  const wantedChannel = $('#input-channel').value;
  const wantedOutput = $('#output-select').value;
  try {
    const info = await connectInput(wantedInput, wantedChannel);
    let outputWarning = '';
    if (engine.supportsOutputRouting) {
      try {
        const out = await engine.setOutputDevice(wantedOutput);
        writePref('prml.outputDevice', out.deviceId || '');
      } catch (err) {
        outputWarning = `Microphone is ready. Speakers could not change: ${err.message}`;
      }
    }
    await refreshDeviceOptions({ inputValue: info.deviceId || '', outputValue: wantedOutput });
    const pending = inputResolver;
    inputResolver = null;
    if (pending) pending(true);
    dialog.close('connected');
    toast(outputWarning || `Ready to record with ${info.label}.`);
    trackEvent('looper_sound_connected', {
      channel_mode: wantedChannel,
      output_routed: !outputWarning && engine.supportsOutputRouting,
    });
  } catch (err) {
    error.textContent = friendlyInputError(err);
    error.hidden = false;
    $('#input-hint').textContent = 'Could not turn on that microphone. Try another device, or check your computer’s microphone permission.';
  } finally {
    dialog.dataset.busy = '0';
    button.disabled = false;
    button.textContent = oldLabel;
  }
}

function friendlyInputError(err) {
  if (!err) return 'Something went wrong with the microphone.';
  if (err.name === 'NotAllowedError' || /permission|denied/i.test(err.message || '')) {
    return 'Microphone permission was blocked. Allow microphone access in the browser’s address bar, then tap “Turn on this sound” again.';
  }
  if (err.name === 'NotFoundError' || /not found|no microphone/i.test(err.message || '')) {
    return 'No microphone was found. Plug one in or choose your audio interface, then tap Refresh devices.';
  }
  if (err.name === 'OverconstrainedError' || /could not start audio source|device/i.test(err.message || '')) {
    return 'That audio device is not available right now. Choose another device, then try again.';
  }
  return err.message || 'Could not turn on the microphone.';
}

async function ensureInput() {
  if (engine.hasInput) return true;
  const saved = savedInputId();
  if (readPref('prml.mainInput', '') !== '') {
    try {
      await connectInput(saved, savedChannelMode());
      return true;
    } catch {
      // Fall through to the clear Sound setup dialog.
    }
  }
  if (inputResolver) return new Promise((resolve) => {
    const previous = inputResolver;
    inputResolver = (ok) => { previous(ok); resolve(ok); };
  });
  return new Promise((resolve) => {
    inputResolver = resolve;
    const dialog = $('#sound-dialog');
    $('#sound-error').hidden = true;
    $('#sound-error').textContent = '';
    $('#input-channel').value = savedChannelMode();
    $('#input-hint').textContent = 'Pick your microphone or audio interface, then tap “Turn on this sound”.';
    dialog.showModal();
    primeSoundDialog();
  });
}

// ---------------------------------------------------------------- track actions
const STATE_META = {
  empty: {
    label: 'Empty', icon: '●', action: 'Record',
    help: 'Tap to start recording.',
  },
  primed: {
    label: 'Get ready', icon: '•••', action: 'Get ready…',
    help: 'Wait for the count-in, then make a sound.',
  },
  recording: {
    label: 'Recording', icon: '■', action: 'Finish',
    help: 'Tap when you are done. It will loop by itself.',
  },
  overdub: {
    label: 'Adding a layer', icon: '■', action: 'Finish layer',
    help: 'Play or sing over your loop. Tap when you are done.',
  },
  playing: {
    label: 'Playing', icon: '■', action: 'Stop',
    help: 'Playing on repeat. Tap to stop.',
  },
  ready: {
    label: 'Ready', icon: '▶', action: 'Play',
    help: 'Your loop is ready. Tap to hear it.',
  },
};

function trackState(track) {
  if (track.isPrimed) return 'primed';
  if (track.isRecording) return track.isOverdub ? 'overdub' : 'recording';
  if (engine.isTrackPlaying(track.id)) return 'playing';
  if (track.layers.length) return 'ready';
  return 'empty';
}

async function primaryPressed(track) {
  // A second tap on a recording closes the loop; no extra input prompt is needed.
  if (track.isRecording) {
    engine.stopFreeRecording();
    return;
  }
  if (someRecording()) {
    toast('Finish the loop that is recording first.');
    return;
  }
  await ensureAudio();
  if (!engine.hasInput) {
    const ok = await ensureInput();
    if (!ok) return;
  }
  const s = trackState(track);
  if (s === 'primed') return;
  if (s === 'empty') {
    const defining = !hasLoop();
    if (state.countIn > 0 && state.bpm) {
      track.isPrimed = true;
      refreshUI();
      await playCountIn();
      track.isPrimed = false;
      refreshUI();
    }
    await runTake(track, defining, false);
  } else if (s === 'playing') {
    stopTrack(track);
  } else {
    playTrack(track);
  }
}

async function startOverdub(track) {
  if (someRecording()) {
    toast('Finish the loop that is recording first.');
    return;
  }
  if (!track.layers.length) return;
  await ensureAudio();
  if (!engine.hasInput) {
    const ok = await ensureInput();
    if (!ok) return;
  }
  await runTake(track, false, true);
}

// Optional pre-count: a few bars of click before recording starts.
async function playCountIn() {
  const bars = Number(state.countIn) || 0;
  if (!bars || !state.bpm) return;
  const beat = 60 / state.bpm;
  const start = engine.ctx.currentTime + 0.08;
  for (let i = 0; i < bars * state.beatsPerBar; i++) {
    engine.playClick(start + i * beat, i % state.beatsPerBar === 0, true);
  }
  toast(`Get ready — ${bars} bar${bars === 1 ? '' : 's'} of count-in…`);
  await new Promise((resolve) => setTimeout(resolve, bars * state.beatsPerBar * beat * 1000));
}

async function runTake(track, defining, overdub) {
  if (someRecording()) {
    toast('Finish the loop that is recording first.');
    return;
  }
  if (!defining) {
    const at = engine.ctx.currentTime + 0.02;
    ensureLoopClock(at);
    // Only the loop being overdubbed should join in. Other stopped loops stay stopped.
    if (track.buffer && !engine.isTrackPlaying(track.id)) {
      engine.startTrack(track.id, track.buffer, { when: at });
    }
  }
  track.isRecording = true;
  track.isOverdub = overdub;
  refreshUI();
  let capture;
  try {
    const duration = defining ? MAX_LOOP_SECONDS : state.loopDuration;
    capture = await engine.startFreeRecording(duration);
  } catch (err) {
    track.isRecording = false;
    track.isOverdub = false;
    refreshUI();
    if (err?.name !== 'AbortError') toast(`Recording stopped: ${err?.message || 'please try again'}.`);
    return;
  }
  track.isRecording = false;
  track.isOverdub = false;
  finalizeTake(track, capture, defining);
}

function finalizeTake(track, capture, defining) {
  const sr = capture.sampleRate || engine.ctx.sampleRate;
  const minFrames = Math.round(sr * 0.25);
  if (!capture.frames || capture.frames < minFrames) {
    toast('That was too short. Tap Record, make a sound, then tap Finish.');
    refreshUI();
    return;
  }
  let loopFrames;
  if (defining) {
    loopFrames = Math.max(minFrames, capture.frames);
    state.loopDuration = loopFrames / sr;
    state.loopOrigin = engine.ctx.currentTime + 0.03;
  } else {
    loopFrames = Math.round(state.loopDuration * sr);
  }
  let rotation = 0;
  if (!defining && capture.startFrame >= 0 && state.loopOrigin) {
    rotation = capture.startFrame - Math.round(state.loopOrigin * sr);
  }
  const channels = placeCaptureInLoop(capture, loopFrames, rotation);
  crossfadeLoopSeam(channels[0], channels[1], loopFrames, sr);
  const buffer = makeBuffer(channels, sr, loopFrames / sr);

  if (track.layers.length) {
    track.undoStack.push(track.layers.map((layer) => ({ ...layer })));
    if (track.undoStack.length > 12) track.undoStack.shift();
  } else {
    track.undoStack = [];
  }
  track.redoStack = [];
  track.layers.push(layerFromBuffer(defining ? 'Take 1' : `Overdub ${track.layers.length}`, buffer));
  rebuildTrackBuffer(track);

  const at = engine.ctx.currentTime + 0.03;
  ensureLoopClock(at);
  engine.stopTrack(track.id);
  engine.startTrack(track.id, track.buffer, { when: at });
  state.selectedTrackId = track.id;

  if (defining && !state.bpm) {
    const guess = guessTempoFromLength(state.loopDuration);
    if (guess) setBpm(guess.bpm);
  }
  refreshUI();
  syncFxPanel();
  trackEvent('looper_loop_created', {
    loop_id: String(track.id),
    layer_count: track.layers.length,
    is_first_take: Boolean(defining),
    loop_seconds: Number(state.loopDuration.toFixed(2)),
  });
  toast(defining
    ? `Loop ready! It is ${state.loopDuration.toFixed(1)} seconds long and playing on repeat.`
    : `New sound added to Loop ${track.id}. It is still playing!`);
}

function playTrack(track) {
  if (!track.buffer) return;
  const at = engine.ctx.currentTime + 0.02;
  ensureLoopClock(at);
  engine.startTrack(track.id, track.buffer, { when: at });
  refreshUI();
}

function stopTrack(track) {
  if (track.isRecording) {
    engine.cancelRecording();
    track.isRecording = false;
    track.isOverdub = false;
  }
  engine.stopTrack(track.id);
  refreshUI();
}

function clearTrackNow(track) {
  if (track.isRecording) {
    engine.cancelRecording();
    track.isRecording = false;
    track.isOverdub = false;
  }
  engine.stopTrack(track.id);
  track.layers = [];
  track.undoStack = [];
  track.redoStack = [];
  track.buffer = null;
  const anythingLeft = state.tracks.some((t) => t.layers.length);
  if (!anythingLeft) {
    engine.stopAllSources();
    engine.stopClock();
    state.loopDuration = 0;
    state.loopOrigin = null;
    setBpm(null);
  }
  refreshUI();
  syncFxPanel();
  toast(`Loop ${track.id} is clear. You can record something new.`);
}

function askToClear(track) {
  const dialog = $('#clear-dialog');
  dialog.dataset.trackId = String(track.id);
  $('#clear-title').textContent = `Clear Loop ${track.id}?`;
  $('#clear-copy').textContent = 'This removes all the sounds from this loop. It cannot be undone after you clear it.';
  dialog.returnValue = '';
  dialog.showModal();
}

function undoTrack(track) {
  if (track.isRecording || !track.undoStack.length) return;
  track.redoStack.push(track.layers.map((layer) => ({ ...layer })));
  track.layers = track.undoStack.pop();
  rebuildTrackBuffer(track);
  if (track.buffer && !engine.isTrackPlaying(track.id)) playTrack(track);
  refreshUI();
  toast(`Undid the last sound added to Loop ${track.id}.`);
}

function redoTrack(track) {
  if (track.isRecording || !track.redoStack.length) return;
  track.undoStack.push(track.layers.map((layer) => ({ ...layer })));
  track.layers = track.redoStack.pop();
  rebuildTrackBuffer(track);
  if (track.buffer && !engine.isTrackPlaying(track.id)) playTrack(track);
  refreshUI();
  toast(`Put the sound back on Loop ${track.id}.`);
}

function allStartStop() {
  if (someRecording()) {
    toast('Finish the loop that is recording first.');
    return;
  }
  const anyPlaying = state.tracks.some((t) => engine.isTrackPlaying(t.id));
  const transportAction = anyPlaying ? 'stop' : 'start';
  if (anyPlaying) {
    engine.stopAllSources();
    engine.stopClock();
    state.loopOrigin = null;
    toast('All stopped. Tap Play whenever you want to hear it again.');
  } else if (hasLoop()) {
    const at = engine.ctx.currentTime + 0.02;
    ensureLoopClock(at);
    startPendingTracks(at);
    toast('Playing all of your loops.');
  }
  trackEvent('looper_transport_changed', { transport_action: transportAction });
  refreshUI();
}

// ---------------------------------------------------------------- tempo
function setBpm(bpm) {
  if (bpm === null || bpm === undefined || bpm === '') state.bpm = null;
  else {
    const n = Number(bpm);
    state.bpm = Number.isFinite(n) ? Math.max(40, Math.min(240, n)) : null;
  }
  $('#tempo-readout').innerHTML = state.bpm
    ? `${state.bpm.toFixed(1)} <small>BPM</small>`
    : '— <small>BPM</small>';
  const input = $('#menu-bpm');
  if (input && document.activeElement !== input) input.value = state.bpm ? state.bpm.toFixed(1) : '';
}

function tapTempo() {
  const now = performance.now();
  state.taps = state.taps.filter((t) => now - t < 2500);
  state.taps.push(now);
  if (state.taps.length >= 2) {
    const intervals = [];
    for (let i = 1; i < state.taps.length; i++) intervals.push((state.taps[i] - state.taps[i - 1]) / 1000);
    const valid = intervals.filter((v) => v >= 0.2 && v <= 2.0);
    if (valid.length) setBpm(60 / (valid.reduce((a, b) => a + b, 0) / valid.length));
  }
}

// ---------------------------------------------------------------- MIDI (profiles + learn + save)
let midiAccess = null;
let profileMap = {};

async function enableMidi() {
  try {
    if (!navigator.requestMIDIAccess) {
      $('#midi-status').textContent = 'This browser cannot use MIDI. Try Chrome or Edge.';
      return;
    }
    midiAccess = await navigator.requestMIDIAccess();
    for (const input of midiAccess.inputs.values()) input.onmidimessage = onMidiMessage;
    $('#midi-status').textContent = `MIDI connected: ${midiAccess.inputs.size} input${midiAccess.inputs.size === 1 ? '' : 's'}.`;
    toast(`MIDI connected: ${midiAccess.inputs.size} controller input${midiAccess.inputs.size === 1 ? '' : 's'}.`);
  } catch (err) {
    $('#midi-status').textContent = `MIDI did not connect: ${err.message}`;
    toast(`MIDI error: ${err.message}`);
  }
}

function lookupAction(map, type, ch, d1) {
  const t = type === 0x90 ? 'note' : 'cc';
  for (const [action, binding] of Object.entries(map)) {
    if (binding && binding.t === t && binding.c === ch && binding.n === d1) return action;
  }
  return null;
}

function onMidiMessage(e) {
  const [status, d1, d2] = e.data;
  const type = status & 0xf0;
  const ch = status & 0x0f;
  let value = null;
  if (type === 0x90 && d2 > 0) value = 1;
  else if (type === 0xb0) value = d2 / 127;
  else return;

  if (state.learnTarget) {
    state.customMap[state.learnTarget] = { t: type === 0x90 ? 'note' : 'cc', c: ch, n: d1 };
    const label = LEARNABLE_ACTIONS.find((a) => a.id === state.learnTarget)?.label || state.learnTarget;
    toast(`Bound ${label}.`);
    state.learnTarget = null;
    renderLearnList();
    return;
  }

  const action = lookupAction(state.customMap, type, ch, d1) || lookupAction(profileMap, type, ch, d1);
  if (action) applyAction(action, value);
}

function applyAction(action, value) {
  const momentary = /^(pad|stop):/.test(action) || ['all', 'tap', 'undo', 'redo'].includes(action);
  if (momentary && value <= 0.5) return;
  if (action.startsWith('pad:')) {
    const t = trackById(Number(action.split(':')[1]));
    if (t) primaryPressed(t);
  } else if (action.startsWith('stop:')) {
    const t = trackById(Number(action.split(':')[1]));
    if (t) stopTrack(t);
  } else if (action.startsWith('vol:')) {
    const t = trackById(Number(action.split(':')[1]));
    if (t) {
      t.volume = value;
      engine.setTrackMix(t.id, mixFor(t));
      const el = $(`.loop-card[data-track-id="${t.id}"] [data-action="volume"]`);
      if (el) el.value = t.volume.toFixed(2);
    }
  } else if (action === 'all') allStartStop();
  else if (action === 'tap') tapTempo();
  else if (action === 'undo') undoTrack(trackById(state.selectedTrackId));
  else if (action === 'redo') redoTrack(trackById(state.selectedTrackId));
}

function loadProfile(id) {
  state.profileId = id || null;
  profileMap = {};
  const profile = CONTROLLER_PROFILES.find((x) => x.id === id);
  if (profile) {
    for (const binding of profile.bindings) profileMap[binding.a] = { t: binding.t, c: binding.c, n: binding.n };
    toast(`${profile.name} loaded${profile.verified ? '' : ' — needs a hardware test'}.`);
  } else {
    toast('Controller preset cleared. MIDI Learn is still available.');
  }
}

function renderLearnList() {
  const host = $('#learn-list');
  if (!host) return;
  host.textContent = '';
  for (const action of LEARNABLE_ACTIONS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn learn-chip';
    if (state.learnTarget === action.id) b.classList.add('active');
    if (state.customMap[action.id]) b.classList.add('bound');
    b.textContent = action.label;
    b.addEventListener('click', () => {
      state.learnTarget = action.id;
      $('#learn-status').textContent = `Move a control for: ${action.label}…`;
      renderLearnList();
    });
    host.appendChild(b);
  }
}

function saveMap() {
  try {
    localStorage.setItem('prml.midimap', JSON.stringify(state.customMap));
    toast('MIDI map saved in this browser.');
  } catch {
    toast('MIDI map could not be saved.');
  }
}

function exportMap() {
  const blob = new Blob([JSON.stringify(state.customMap, null, 2)], { type: 'application/json' });
  downloadBlob(blob, 'prml-loop-map.json');
}

function importMapFile(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      state.customMap = JSON.parse(reader.result) || {};
      toast('MIDI map imported.');
      renderLearnList();
    } catch {
      toast('That MIDI map could not be read. Pick a PRML map JSON file.');
    }
  };
  reader.readAsText(file);
}

function loadSavedMap() {
  try { state.customMap = JSON.parse(localStorage.getItem('prml.midimap') || '{}') || {}; }
  catch { state.customMap = {}; }
}

// ---------------------------------------------------------------- FX panel
function syncFxPanel() {
  const track = trackById(state.selectedTrackId);
  if (!track) return;
  const select = $('#fx-track-select');
  if (select) select.value = String(track.id);
  for (const input of $$('[data-fx]')) {
    input.value = track.fx[input.dataset.fx] ?? defaultTrackFx()[input.dataset.fx] ?? 0;
  }
}

function wireFx() {
  $('#fx-track-select').addEventListener('change', (event) => {
    state.selectedTrackId = Number(event.target.value);
    syncFxPanel();
  });
  for (const input of $$('[data-fx]')) {
    input.addEventListener('input', () => {
      const track = trackById(state.selectedTrackId);
      if (!track) return;
      track.fx[input.dataset.fx] = Number(input.value);
      engine.setTrackFx(track.id, track.fx);
    });
  }
  $('#fx-reset').addEventListener('click', () => {
    const track = trackById(state.selectedTrackId);
    if (!track) return;
    track.fx = defaultTrackFx();
    engine.setTrackFx(track.id, track.fx);
    syncFxPanel();
    toast(`Loop ${track.id} effects reset.`);
  });
}

function selectTrack(id) {
  state.selectedTrackId = id;
  syncFxPanel();
}

// ---------------------------------------------------------------- UI
function updateTrack(track) {
  const el = $(`.loop-card[data-track-id="${track.id}"]`);
  if (!el) return;
  const s = trackState(track);
  const meta = STATE_META[s];
  el.dataset.state = s;
  $('.loop-state', el).textContent = meta.label;
  $('.pad-icon', el).textContent = meta.icon;
  $('.pad-label', el).textContent = meta.action;
  const pad = $('[data-action="pad"]', el);
  pad.setAttribute('aria-label', `${meta.action} Loop ${track.id}`);
  pad.disabled = s === 'primed';
  $('[data-role="help"]', el).textContent = meta.help;
  $('[data-role="time"]', el).textContent = track.layers.length
    ? `${state.loopDuration.toFixed(1)} sec · ${track.layers.length} layer${track.layers.length === 1 ? '' : 's'}`
    : 'No sound yet';

  const add = $('[data-action="add"]', el);
  add.hidden = !(track.layers.length > 0 && !track.isRecording && !track.isPrimed);
  add.disabled = someRecording();
  add.setAttribute('aria-label', `Add a sound to Loop ${track.id}`);
  $('[data-action="undo"]', el).disabled = track.isRecording || !track.undoStack.length;
  $('[data-action="redo"]', el).disabled = track.isRecording || !track.redoStack.length;
  $('[data-action="clear"]', el).disabled = !track.layers.length || track.isRecording;
  $('[data-action="fx"]', el).disabled = track.isRecording;
  const volume = $('[data-action="volume"]', el);
  volume.disabled = track.isRecording;
  if (document.activeElement !== volume) volume.value = track.volume;
  el.setAttribute('aria-label', `Loop ${track.id}, ${meta.label}`);
}

function updateTransportUI() {
  const nowCard = $('.now-card');
  const status = $('#transport-state');
  const detail = $('#transport-detail');
  const playAll = $('#play-all');
  const recording = state.tracks.find((t) => t.isRecording);
  const playing = state.tracks.filter((t) => engine.isTrackPlaying(t.id));
  const anything = hasRecording();

  if (recording) {
    nowCard.dataset.state = recording.isOverdub ? 'overdub' : 'recording';
    status.textContent = recording.isOverdub ? `Adding a layer to Loop ${recording.id}…` : `Recording Loop ${recording.id}…`;
    detail.textContent = 'Tap Finish when you are done.';
  } else if (playing.length) {
    nowCard.dataset.state = 'playing';
    status.textContent = 'Playing';
    detail.textContent = `${playing.length} loop${playing.length === 1 ? '' : 's'} on repeat. Tap Stop to pause.`;
  } else if (anything) {
    nowCard.dataset.state = 'ready';
    status.textContent = 'Your loop is ready';
    detail.textContent = 'Tap Play to hear it again, or add another sound.';
  } else {
    nowCard.dataset.state = 'empty';
    status.textContent = 'Ready when you are';
    detail.textContent = 'Nothing recorded yet.';
  }

  $('#play-all-icon').textContent = playing.length ? '■' : '▶';
  $('#play-all-label').textContent = playing.length ? 'Stop everything' : 'Play everything';
  playAll.disabled = Boolean(recording) || !anything;
  for (const button of $$('[data-open-save]')) button.disabled = !anything;
}

function refreshUI() {
  for (const track of state.tracks) updateTrack(track);
  updateTransportUI();
}

function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => el.classList.remove('show'), 3800);
}

function drawMeter(canvas, level) {
  if (!canvas) return;
  const c = canvas.getContext('2d');
  const width = canvas.width;
  const height = canvas.height;
  c.clearRect(0, 0, width, height);
  const x = Math.max(0, Math.min(1, level * 2.5)) * width;
  c.fillStyle = '#FE0103';
  c.fillRect(0, 0, x, height);
}

function updateProgress() {
  let pct = 0;
  let active = false;
  if (engine.ready && state.loopOrigin && state.loopDuration) {
    active = true;
    pct = (engine.getPhase(engine.ctx.currentTime) / state.loopDuration) * 100;
  }
  for (const el of $$('.progress-fill')) {
    el.style.width = active ? `${Math.min(100, pct).toFixed(2)}%` : '0%';
  }
}

let lastMeterLabel = '';
function meterLoop() {
  requestAnimationFrame(meterLoop);
  if (!engine.ready) return;
  const scratch = new Float32Array(1024);
  drawMeter($('#master-meter'), engine.getMasterLevel(scratch));
  const soundDialog = $('#sound-dialog');
  if (soundDialog?.open) {
    const level = engine.hasInput ? engine.getInputLevel(scratch) : 0;
    drawMeter($('#setup-input-meter'), level);
    const label = !engine.hasInput ? 'Waiting for sound' : level > 0.012 ? 'We can hear you!' : 'Listening… make a sound';
    if (label !== lastMeterLabel) {
      lastMeterLabel = label;
      $('#setup-meter-label').textContent = label;
    }
  }
  updateProgress();
}

function mixFor(track) {
  return { volume: track.volume, pan: track.pan, mute: false, solo: false, soloActive: false };
}

// ---------------------------------------------------------------- hard-drive export
function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function exportTrackSnapshot() {
  return state.tracks.filter((t) => t.buffer).map((t) => ({
    buffer: t.buffer,
    fx: { ...t.fx },
    volume: t.volume,
    pan: t.pan,
    muted: false,
    excludedBySolo: false,
  }));
}

async function renderForExport(mode) {
  if (mode !== 'with-fx' && mode !== 'without-fx' && mode !== 'both') throw new Error('Unknown save option.');
  if (!hasRecording()) throw new Error('Record a loop first, then save it.');
  await ensureAudio();
  const tracks = exportTrackSnapshot();
  if (!tracks.length) throw new Error('Record a loop first, then save it.');
  const duration = state.loopDuration;
  const masterFx = defaultMasterFx();
  const renderWet = async () => encodeAudioBufferToWav(
    await engine.renderMaster({ tracks, masterFx, duration }),
    { bitDepth: 16 },
  );
  const renderDry = async () => encodeAudioBufferToWav(
    await engine.renderDryMix({ tracks, duration }),
    { bitDepth: 16 },
  );
  const names = makeExportNames(makeExportBaseName(new Date()));
  if (mode === 'with-fx') return { bytes: await renderWet(), filename: names.withFx, mime: 'audio/wav' };
  if (mode === 'without-fx') return { bytes: await renderDry(), filename: names.withoutFx, mime: 'audio/wav' };
  const wet = await renderWet();
  const dry = await renderDry();
  const zip = makeZip([
    { name: names.withFx, data: wet },
    { name: names.withoutFx, data: dry },
  ], new Date());
  return { bytes: zip, filename: names.both, mime: 'application/zip' };
}

function openSaveDialog() {
  if (!hasRecording()) {
    toast('Make a loop first. Then you can save it.');
    return;
  }
  const status = $('#save-status');
  status.textContent = '';
  status.classList.remove('is-error');
  $('#save-progress').hidden = true;
  const button = $('#save-download');
  button.disabled = false;
  button.textContent = 'Save to Downloads';
  $('#save-dialog').showModal();
  button.focus();
}

async function saveRecordingToDownloads() {
  if (state.exporting) return;
  const dialog = $('#save-dialog');
  const button = $('#save-download');
  const status = $('#save-status');
  const progress = $('#save-progress');
  const mode = $('input[name="save-mode"]:checked')?.value || 'both';
  state.exporting = true;
  button.disabled = true;
  button.textContent = 'Making your files…';
  status.classList.remove('is-error');
  status.textContent = 'Please wait while I make your files…';
  progress.hidden = false;
  progress.removeAttribute('value');
  try {
    const result = await renderForExport(mode);
    downloadBlob(new Blob([result.bytes], { type: result.mime }), result.filename);
    status.textContent = `Saved ${result.filename} to your Downloads folder.`;
    toast(`Saved ${result.filename} to Downloads.`);
    trackEvent('looper_save_complete', {
      save_mode: mode,
      file_type: mode === 'both' ? 'zip' : 'wav',
      bytes: result.bytes.length,
    });
    progress.hidden = true;
  } catch (err) {
    console.error('[export]', err);
    status.classList.add('is-error');
    status.textContent = `Could not save the recording: ${err.message || 'please try again'}`;
    progress.hidden = true;
  } finally {
    state.exporting = false;
    button.disabled = false;
    button.textContent = 'Save to Downloads';
  }
}

// ---------------------------------------------------------------- build + wire
function wireTrackNode(node, id) {
  $('[data-action="pad"]', node).addEventListener('click', () => primaryPressed(trackById(id)));
  $('[data-action="add"]', node).addEventListener('click', () => startOverdub(trackById(id)));
  $('[data-action="volume"]', node).addEventListener('input', (event) => {
    const track = trackById(id);
    track.volume = Number(event.target.value);
    engine.setTrackMix(id, mixFor(track));
  });
  $('[data-action="undo"]', node).addEventListener('click', () => undoTrack(trackById(id)));
  $('[data-action="redo"]', node).addEventListener('click', () => redoTrack(trackById(id)));
  $('[data-action="clear"]', node).addEventListener('click', () => askToClear(trackById(id)));
  $('[data-action="fx"]', node).addEventListener('click', () => {
    selectTrack(id);
    openToolsDialog(true);
  });
}

function buildTracks() {
  const host = $('#loops');
  const template = $('#track-template');
  for (let i = 1; i <= 5; i++) {
    state.tracks.push({
      id: i,
      name: `Loop ${i}`,
      layers: [],
      buffer: null,
      undoStack: [],
      redoStack: [],
      volume: 0.82,
      pan: 0,
      fx: defaultTrackFx(),
      isRecording: false,
      isOverdub: false,
      isPrimed: false,
    });
    const node = template.content.firstElementChild.cloneNode(true);
    node.dataset.trackId = String(i);
    $('.loop-num', node).textContent = String(i);
    $('.loop-title', node).setAttribute('aria-label', `Loop ${i}`);
    $('.loop-options summary', node).textContent = `More options for Loop ${i}`;
    const volume = $('[data-action="volume"]', node);
    volume.id = `loop-volume-${i}`;
    $('.range-label', node).setAttribute('for', volume.id);
    $('[data-action="pad"]', node).setAttribute('aria-describedby', `loop-help-${i}`);
    $('[data-role="help"]', node).id = `loop-help-${i}`;
    wireTrackNode(node, i);
    host.appendChild(node);
  }
}

function openToolsDialog(focusFx = false) {
  syncFxPanel();
  $('#menu-metronome').checked = state.metronome;
  $('#menu-countin').value = String(state.countIn);
  if (document.activeElement !== $('#menu-bpm')) {
    $('#menu-bpm').value = state.bpm ? state.bpm.toFixed(1) : '';
  }
  const dialog = $('#tools-dialog');
  if (!dialog.open) dialog.showModal();
  if (focusFx) {
    $('#fx-details').open = true;
    $('#fx-details').scrollIntoView({ block: 'start' });
    $('#fx-track-select').focus();
  }
}

function wireDialogs() {
  // Sound setup
  $('#sound-close-x').addEventListener('click', () => $('#sound-dialog').close('cancelled'));
  $('#sound-dialog').addEventListener('close', () => {
    $('#sound-error').hidden = true;
    if (inputResolver) {
      const resolve = inputResolver;
      inputResolver = null;
      resolve(false);
    }
  });
  $('#sound-use').addEventListener('click', applySoundSetup);
  $('#sound-refresh').addEventListener('click', async () => {
    try {
      await refreshDeviceOptions();
      $('#input-hint').textContent = 'Device list refreshed. Pick a device, then tap “Turn on this sound”.';
    } catch (err) {
      $('#input-hint').textContent = err.message;
    }
  });
  $('#input-channel').addEventListener('change', (event) => {
    const mode = event.target.value;
    writePref('prml.inputChannels', mode);
    engine.setInputChannelMode(mode);
    if (engine.hasInput) updateSoundFormat();
    if (mode === 'right' && engine.hasInput && state.inputChannelCount < 2) {
      $('#input-hint').textContent = 'This microphone has only one input channel, so Input 1 is used.';
    }
  });

  // Tools
  $('#tools-btn').addEventListener('click', () => openToolsDialog(false));
  $('#tools-close').addEventListener('click', () => $('#tools-dialog').close('done'));
  $('#tools-close-x').addEventListener('click', () => $('#tools-dialog').close('done'));
  $('#menu-bpm').addEventListener('change', (event) => setBpm(event.target.value));
  $('#menu-countin').addEventListener('change', (event) => { state.countIn = Number(event.target.value) || 0; });
  $('#menu-metronome').addEventListener('change', (event) => {
    state.metronome = event.target.checked;
    engine.setMetronome({ enabled: state.metronome });
  });
  $('#tap-tempo').addEventListener('click', tapTempo);
  $('#tempo-up').addEventListener('click', () => setBpm(effectiveBpm() + 1));
  $('#tempo-down').addEventListener('click', () => setBpm(effectiveBpm() - 1));
  $('#menu-controller').addEventListener('change', (event) => loadProfile(event.target.value));
  $('#midi-connect').addEventListener('click', enableMidi);
  $('#midi-save').addEventListener('click', saveMap);
  $('#midi-export').addEventListener('click', exportMap);
  $('#midi-import').addEventListener('click', () => $('#midi-file').click());
  $('#midi-file').addEventListener('change', (event) => {
    if (event.target.files[0]) importMapFile(event.target.files[0]);
    event.target.value = '';
  });

  // Save to hard drive
  for (const button of $$('[data-open-save]')) button.addEventListener('click', openSaveDialog);
  $('#save-close-x').addEventListener('click', () => $('#save-dialog').close('cancelled'));
  $('#save-not-now').addEventListener('click', () => $('#save-dialog').close('cancelled'));
  $('#save-download').addEventListener('click', saveRecordingToDownloads);

  // Clear confirmation uses native form[method=dialog].
  const clearDialog = $('#clear-dialog');
  clearDialog.addEventListener('close', () => {
    if (clearDialog.returnValue === 'clear') {
      const track = trackById(Number(clearDialog.dataset.trackId));
      if (track) clearTrackNow(track);
    }
    clearDialog.returnValue = '';
  });
}

function wireUI() {
  $('#sound-btn').addEventListener('click', openSoundDialogFromHeader);
  $('#play-all').addEventListener('click', allStartStop);

  for (const [name, fn] of Object.entries({
    'all': () => allStartStop(),
    'tap': () => tapTempo(),
  })) {
    if (!window.__PRML_MIDI__) window.__PRML_MIDI__ = {};
    window.__PRML_MIDI__[name] = fn;
  }

  if (navigator.mediaDevices?.addEventListener) {
    navigator.mediaDevices.addEventListener('devicechange', async () => {
      if ($('#sound-dialog').open) {
        try { await refreshDeviceOptions(); } catch {}
      }
      if (engine.hasInput) updateSoundState();
    });
  }
}

async function init() {
  buildTracks();
  wireUI();
  wireDialogs();
  wireFx();
  loadSavedMap();
  renderLearnList();
  const csel = $('#menu-controller');
  for (const profile of CONTROLLER_PROFILES) {
    const option = document.createElement('option');
    option.value = profile.id;
    option.textContent = `${profile.name}${profile.verified ? '' : ' · test'}`;
    csel.appendChild(option);
  }
  syncFxPanel();
  setBpm(null);
  $('#menu-metronome').checked = state.metronome;
  engine.setMetronome({ enabled: state.metronome, volume: 0.5, accent: true });
  updateSoundState();
  updateSoundFormat();
  refreshUI();

  // Wait for the first real gesture before creating/resuming AudioContext, so
  // the browser never shows an autoplay warning or a "Scanning…" hang.
  const warm = () => { ensureAudio().catch(() => {}); };
  document.addEventListener('pointerdown', warm, { once: true, capture: true });
  document.addEventListener('keydown', warm, { once: true, capture: true });
  meterLoop();

  window.__PRML__ = {
    state,
    engine,
    renderForExport,
    openSaveDialog,
    openSoundSetup: openSoundDialogFromHeader,
    ensureAudio,
  };
}

init();
