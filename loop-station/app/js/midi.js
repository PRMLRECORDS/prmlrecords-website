/*
 * PRML LOOP STATION - Web MIDI manager.
 * Handles permission, input selection, MIDI Learn, starter controller
 * profiles (protocol-derived, untested) and MIDI clock tempo derivation.
 */

const STORAGE_KEY = 'prml-loop-station.midi-mappings.v1';

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function targetForTrack(track, control) {
  return `track:${track}:${control}`;
}

function defaultTransportMappings(firstNote = 36) {
  return [
    { target: 'master:play', type: 'note', channel: 0, number: firstNote, label: 'Play All' },
    { target: 'master:stop', type: 'note', channel: 0, number: firstNote + 1, label: 'Stop All' },
    { target: 'master:tap', type: 'note', channel: 0, number: firstNote + 2, label: 'Tap Tempo' },
    { target: 'master:metronome', type: 'note', channel: 0, number: firstNote + 3, label: 'Metronome' },
  ];
}

function padMappings(padStart, firstTrack = 1, trackCount = 4) {
  const controls = ['record', 'play', 'overdub', 'stop', 'clear', 'mute', 'solo'];
  const out = [];
  let note = padStart;
  for (let t = 0; t < trackCount; t++) {
    for (let c = 0; c < controls.length; c++) {
      out.push({
        target: targetForTrack(firstTrack + t, controls[c]),
        type: 'note',
        channel: 0,
        number: note++,
        label: `Track ${firstTrack + t} ${controls[c]}`,
      });
    }
  }
  return out;
}

function faderMappings(ccStart, firstTrack = 1, count = 4, channel = 0) {
  const out = [];
  for (let i = 0; i < count; i++) {
    out.push({
      target: targetForTrack(firstTrack + i, 'volume'),
      type: 'cc',
      channel,
      number: ccStart + i,
      label: `Track ${firstTrack + i} volume`,
    });
    out.push({
      target: targetForTrack(firstTrack + i, 'pan'),
      type: 'cc',
      channel,
      number: ccStart + 8 + i,
      label: `Track ${firstTrack + i} pan`,
    });
  }
  return out;
}

/**
 * Starter maps are derived from published/user-community controller protocols.
 * They are not hardware-tested; every profile says so in the UI.
 */
export const STARTER_PROFILES = [
  {
    id: 'generic',
    name: 'Generic MIDI',
    note: 'Protocol-derived / untested. Notes 36-39 transport, pads 40+, CC 1-8.',
    mappings: [...defaultTransportMappings(36), ...padMappings(40, 1, 4), ...faderMappings(1, 1, 4)],
  },
  {
    id: 'mpd226',
    name: 'Akai MPD226 / MPC',
    note: 'Protocol-derived / untested. Pads 36-51, faders CC 2-7, knobs CC 16-23.',
    mappings: [
      ...defaultTransportMappings(36),
      ...padMappings(40, 1, 4),
      ...faderMappings(2, 1, 4),
      ...Array.from({ length: 4 }, (_, i) => ({
        target: targetForTrack(i + 1, 'pan'),
        type: 'cc',
        channel: 0,
        number: 16 + i,
        label: `Track ${i + 1} pan`,
      })),
      { target: 'master:volume', type: 'cc', channel: 0, number: 7, label: 'Master volume' },
    ],
  },
  {
    id: 'mpc',
    name: 'Akai MPC (generic pads)',
    note: 'Protocol-derived / untested. Pads 36-51, CC 1-4 track levels.',
    mappings: [...defaultTransportMappings(36), ...padMappings(40, 1, 4), ...faderMappings(1, 1, 4)],
  },
  {
    id: 'launchpad',
    name: 'Novation Launchpad',
    note: 'Protocol-derived / untested. Grid notes 36-99, 8x8 pad bank.',
    mappings: [...defaultTransportMappings(36), ...padMappings(40, 1, 8)],
  },
  {
    id: 'launchkey',
    name: 'Novation Launchkey',
    note: 'Protocol-derived / untested. Pads 36-51, faders CC 7-14, encoders CC 21-28.',
    mappings: [
      ...defaultTransportMappings(36),
      ...padMappings(40, 1, 4),
      ...faderMappings(7, 1, 4),
      ...Array.from({ length: 4 }, (_, i) => ({
        target: targetForTrack(i + 1, 'pan'),
        type: 'cc',
        channel: 0,
        number: 21 + i,
        label: `Track ${i + 1} pan`,
      })),
    ],
  },
  {
    id: 'keylab',
    name: 'Arturia KeyLab / MiniLab',
    note: 'Protocol-derived / untested. Pads 36-43, faders CC 7-12, encoders CC 16+.',
    mappings: [...defaultTransportMappings(36), ...padMappings(40, 1, 4), ...faderMappings(7, 1, 4)],
  },
  {
    id: 'minilab',
    name: 'Arturia MiniLab',
    note: 'Protocol-derived / untested. Pads 36-43, encoders CC 112-119.',
    mappings: [
      ...defaultTransportMappings(36),
      ...padMappings(40, 1, 4),
      ...Array.from({ length: 4 }, (_, i) => ({
        target: targetForTrack(i + 1, 'volume'),
        type: 'cc',
        channel: 0,
        number: 112 + i,
        label: `Track ${i + 1} volume`,
      })),
    ],
  },
  {
    id: 'maschine',
    name: 'NI Maschine',
    note: 'Protocol-derived / untested. Pads 36-51, knobs CC 1-8.',
    mappings: [
      ...defaultTransportMappings(36),
      ...padMappings(40, 1, 4),
      ...faderMappings(1, 1, 4),
      ...Array.from({ length: 4 }, (_, i) => ({
        target: targetForTrack(i + 1, 'pan'),
        type: 'cc',
        channel: 0,
        number: 1 + i,
        label: `Track ${i + 1} pan`,
      })),
    ],
  },
  {
    id: 'push2',
    name: 'Ableton Push 2 (User Mode)',
    note: 'Protocol-derived / untested. Notes 36-99, encoders CC 71-78.',
    mappings: [
      { target: 'master:play', type: 'note', channel: 0, number: 36, label: 'Play All' },
      { target: 'master:stop', type: 'note', channel: 0, number: 37, label: 'Stop All' },
      { target: 'master:tap', type: 'note', channel: 0, number: 38, label: 'Tap Tempo' },
      { target: 'master:metronome', type: 'note', channel: 0, number: 39, label: 'Metronome' },
      ...padMappings(40, 1, 8),
      ...Array.from({ length: 8 }, (_, i) => ({
        target: targetForTrack(i + 1, i === 7 ? 'pan' : 'volume'),
        type: 'cc',
        channel: 0,
        number: 71 + i,
        label: `Track ${i + 1} ${i === 7 ? 'pan' : 'volume'}`,
      })),
    ],
  },
  {
    id: 'ableton-generic',
    name: 'Ableton Live-style Generic',
    note: 'Protocol-derived / untested. Notes 36-43, CC 1-8.',
    mappings: [...defaultTransportMappings(36), ...padMappings(40, 1, 4), ...faderMappings(1, 1, 4)],
  },
  {
    id: 'nektar-impact',
    name: 'Nektar Impact',
    note: 'Protocol-derived / untested. Pads 36-51, faders CC 7-14.',
    mappings: [...defaultTransportMappings(36), ...padMappings(40, 1, 4), ...faderMappings(7, 1, 4)],
  },
  {
    id: 'nektar-panorama',
    name: 'Nektar Panorama',
    note: 'Protocol-derived / untested. Pads 36-51, faders CC 7-14, encoders CC 21-28.',
    mappings: [
      ...defaultTransportMappings(36),
      ...padMappings(40, 1, 6),
      ...faderMappings(7, 1, 6),
      ...Array.from({ length: 6 }, (_, i) => ({
        target: targetForTrack(i + 1, 'pan'),
        type: 'cc',
        channel: 0,
        number: 21 + i,
        label: `Track ${i + 1} pan`,
      })),
    ],
  },
];

function mappingKey(m) {
  return `${m.type}:${m.channel}:${m.number}`;
}

export class MidiManager {
  constructor() {
    this.access = null;
    this.inputs = [];
    this.selectedId = '';
    this.current = null;
    this.mappings = [];
    this.armedTarget = null;
    this.listeners = new Map();
    this.clockTimes = [];
    this.lastClockMs = 0;
    this.clockBpm = null;
    this.lastClockEmit = 0;
    this.ccHeld = new Map();
    this.loadMappings();
  }

  on(event, handler) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(handler);
    return () => this.listeners.get(event)?.delete(handler);
  }

  emit(event, detail) {
    for (const handler of this.listeners.get(event) || []) {
      try {
        handler(detail);
      } catch (err) {
        console.warn(`[midi] listener ${event} failed`, err);
      }
    }
  }

  async enable() {
    if (!navigator.requestMIDIAccess) {
      const error = new Error('Web MIDI is unavailable in this browser. Use Chrome/Edge on localhost or HTTPS.');
      this.emit('error', { message: error.message });
      throw error;
    }
    try {
      this.access = await navigator.requestMIDIAccess({ sysex: false, software: false });
    } catch (err) {
      const message =
        err.name === 'SecurityError'
          ? 'Web MIDI permission denied or blocked. Use localhost/HTTPS and allow MIDI access.'
          : `Web MIDI unavailable: ${err.message}`;
      this.emit('error', { message });
      throw new Error(message);
    }
    this.access.onstatechange = () => this.refreshInputs();
    this.refreshInputs();
    return this.inputs;
  }

  refreshInputs() {
    if (!this.access) return [];
    this.inputs = [...this.access.inputs.values()].map((input) => ({
      id: input.id,
      name: input.name || 'MIDI input',
      manufacturer: input.manufacturer || '',
      state: input.state,
    }));
    if (!this.selectedId && this.inputs.length) {
      this.selectInput(this.inputs[0].id);
    } else if (this.selectedId) {
      const still = this.access.inputs.get(this.selectedId);
      if (!still) {
        this.selectedId = '';
        this.current = null;
      }
    }
    this.emit('inputs', this.inputs);
    return this.inputs;
  }

  selectInput(id) {
    if (this.current) this.current.onmidimessage = null;
    this.selectedId = id;
    this.current = this.access?.inputs.get(id) || null;
    if (this.current) {
      this.current.onmidimessage = (event) => this.handleMessage(event);
      this.emit('selected', { id, name: this.current.name });
    }
    return this.current;
  }

  handleMessage(event) {
    const data = event.data;
    if (!data || !data.length) return;
    const status = data[0];
    const command = status & 0xf0;
    const channel = status & 0x0f;

    if (status === 0xf8) {
      this.handleClock(event.timeStamp || performance.now());
      return;
    }
    if (status === 0xfa) {
      this.emit('transport', { action: 'start' });
      return;
    }
    if (status === 0xfb) {
      this.emit('transport', { action: 'continue' });
      return;
    }
    if (status === 0xfc) {
      this.emit('transport', { action: 'stop' });
      this.clockTimes = [];
      return;
    }
    if (status === 0xfe || status === 0xf0) return;

    const number = data[1];
    const value = data[2] ?? 0;
    let type = '';
    if (command === 0x90 && value > 0) type = 'note';
    else if (command === 0xb0) type = 'cc';
    if (!type) return;

    const payload = { type, channel, number, value, timeStamp: event.timeStamp || performance.now() };
    this.emit('message', payload);

    if (this.armedTarget) {
      const mapping = {
        target: this.armedTarget.target,
        type,
        channel,
        number,
        label: this.armedTarget.label || this.armedTarget.target,
      };
      this.addMapping(mapping);
      this.emit('learn-complete', mapping);
      this.armedTarget = null;
      return;
    }

    this.dispatch(payload);
  }

  handleClock(timeMs) {
    if (!this.lastClockMs) {
      this.lastClockMs = timeMs;
      return;
    }
    const delta = timeMs - this.lastClockMs;
    this.lastClockMs = timeMs;
    if (delta <= 0 || delta > 400) return;
    this.clockTimes.push(delta);
    if (this.clockTimes.length > 48) this.clockTimes.shift();
    if (this.clockTimes.length < 12) return;
    const sorted = [...this.clockTimes].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const filtered = this.clockTimes.filter((d) => d > median * 0.55 && d < median * 1.8);
    if (filtered.length < 8) return;
    const avg = filtered.reduce((a, b) => a + b, 0) / filtered.length;
    const raw = 60000 / (avg * 24);
    if (raw < 30 || raw > 300) return;
    this.clockBpm = this.clockBpm ? this.clockBpm * 0.82 + raw * 0.18 : raw;
    const now = performance.now();
    if (now - this.lastClockEmit > 250) {
      this.lastClockEmit = now;
      this.emit('clock-bpm', { bpm: Math.round(this.clockBpm * 10) / 10, source: 'MIDI Clock' });
    }
  }

  dispatch(payload) {
    const matches = this.mappings.filter(
      (m) => m.type === payload.type && m.channel === payload.channel && m.number === payload.number,
    );
    for (const mapping of matches) {
      const key = mappingKey(mapping);
      if (mapping.type === 'cc') {
        const isContinuous = /:volume$|:pan$|^master:volume$|^master:countin$/.test(mapping.target);
        if (!isContinuous) {
          const held = this.ccHeld.get(key) || false;
          this.ccHeld.set(key, payload.value >= 64);
          if (payload.value < 64 || held) continue;
        }
      }
      this.emit('action', {
        target: mapping.target,
        value: mapping.type === 'cc' ? payload.value / 127 : payload.value / 127,
        rawValue: payload.value,
        type: payload.type,
        channel: payload.channel,
        number: payload.number,
      });
    }
  }

  armLearn(target, label) {
    this.armedTarget = { target, label };
    this.emit('learn-armed', this.armedTarget);
  }

  cancelLearn() {
    this.armedTarget = null;
    this.emit('learn-cancelled');
  }

  addMapping(mapping) {
    const clean = {
      target: String(mapping.target),
      type: mapping.type === 'note' ? 'note' : 'cc',
      channel: Math.max(0, Math.min(15, Math.round(Number(mapping.channel) || 0))),
      number: Math.max(0, Math.min(127, Math.round(Number(mapping.number) || 0))),
      label: String(mapping.label || mapping.target).slice(0, 120),
    };
    const key = mappingKey(clean);
    this.mappings = this.mappings.filter((m) => mappingKey(m) !== key && m.target !== clean.target);
    this.mappings.push(clean);
    this.saveMappings();
    this.emit('mappings', this.mappings);
    return clean;
  }

  removeMapping(index) {
    if (index < 0 || index >= this.mappings.length) return;
    this.mappings.splice(index, 1);
    this.saveMappings();
    this.emit('mappings', this.mappings);
  }

  clearMappings() {
    this.mappings = [];
    this.saveMappings();
    this.emit('mappings', this.mappings);
  }

  loadProfile(profileId) {
    const profile = STARTER_PROFILES.find((p) => p.id === profileId);
    if (!profile) return false;
    this.mappings = profile.mappings.map((m) => ({ ...m, label: m.label || m.target }));
    this.saveMappings();
    this.emit('mappings', this.mappings);
    return true;
  }

  saveMappings() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.mappings));
    } catch (err) {
      this.emit('error', { message: `Could not save MIDI mappings: ${err.message}` });
    }
  }

  loadMappings() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        this.mappings = parsed
          .filter((m) => m && typeof m.target === 'string' && (m.type === 'cc' || m.type === 'note'))
          .map((m) => ({
            target: m.target,
            type: m.type,
            channel: Math.max(0, Math.min(15, Number(m.channel) || 0)),
            number: Math.max(0, Math.min(127, Number(m.number) || 0)),
            label: String(m.label || m.target),
          }));
      }
    } catch (err) {
      console.warn('[midi] could not load mappings', err);
    }
  }

  exportJSON() {
    return JSON.stringify(
      {
        format: 'prml-midi-mappings',
        version: 1,
        exportedAt: new Date().toISOString(),
        mappings: this.mappings,
      },
      null,
      2,
    );
  }

  importJSON(text) {
    const parsed = JSON.parse(text);
    const list = Array.isArray(parsed) ? parsed : parsed.mappings;
    if (!Array.isArray(list)) throw new Error('Mapping file has no mappings array.');
    this.mappings = list
      .filter((m) => m && typeof m.target === 'string' && (m.type === 'cc' || m.type === 'note'))
      .map((m) => ({
        target: m.target,
        type: m.type,
        channel: Math.max(0, Math.min(15, Number(m.channel) || 0)),
        number: Math.max(0, Math.min(127, Number(m.number) || 0)),
        label: String(m.label || m.target),
      }));
    this.saveMappings();
    this.emit('mappings', this.mappings);
    return this.mappings.length;
  }

  get clockSourceAvailable() {
    return Boolean(this.access && this.selectedId);
  }
}
