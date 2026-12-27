/*
 * PRML LOOP STATION - session persistence.
 * IndexedDB slot storage (including Float32 audio) plus portable
 * .prmlsession.json files with base64 WAV layers and an optional folder export.
 */
import { encodeWav, decodeWavBytes, bytesToBase64, base64ToBytes } from './wav.js';

const DB_NAME = 'prml-loop-station';
const DB_VERSION = 1;
const STORE = 'sessions';
const FILE_FORMAT = 'prml-loop-station-session';
const FILE_VERSION = 1;
export const MAX_JSON_FILE_BYTES = 32 * 1024 * 1024;

export class SessionFileTooLargeError extends Error {
  constructor(bytes) {
    super(`Session file would be ${(bytes / 1048576).toFixed(1)} MB, over the 32 MB inline limit. Use folder export.`);
    this.name = 'SessionFileTooLargeError';
    this.bytes = bytes;
  }
}

function cloneState(state) {
  return structuredClone(state);
}

export function openDb() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('IndexedDB is unavailable in this browser.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open IndexedDB'));
  });
}

export async function saveSlot(slot, state) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    const payload = { ...cloneState(state), slot, savedAt: new Date().toISOString() };
    const req = store.put(payload, slot);
    req.onsuccess = () => resolve(payload);
    req.onerror = () => reject(req.error || new Error('IndexedDB save failed'));
    tx.oncomplete = () => db.close();
  });
}

export async function loadSlot(slot) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).get(slot);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error || new Error('IndexedDB load failed'));
    tx.oncomplete = () => db.close();
  });
}

export async function deleteSlot(slot) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    const req = tx.objectStore(STORE).delete(slot);
    req.onsuccess = () => resolve(true);
    req.onerror = () => reject(req.error || new Error('IndexedDB delete failed'));
    tx.oncomplete = () => db.close();
  });
}

export async function getSlotMeta(slot) {
  const data = await loadSlot(slot);
  if (!data) return null;
  return {
    slot: data.slot,
    savedAt: data.savedAt,
    bpm: data.project?.bpm,
    tracks: data.tracks?.length || 0,
    title: data.title || 'Untitled session',
  };
}

export async function storageEstimate() {
  if (!navigator.storage?.estimate) return null;
  try {
    return await navigator.storage.estimate();
  } catch {
    return null;
  }
}

function layerChannels(layer) {
  if (layer.channels?.length) return layer.channels;
  if (layer.left) return [layer.left, layer.right].filter(Boolean);
  return [];
}

export function layerByteSize(state) {
  let bytes = 0;
  for (const track of state.tracks || []) {
    for (const layer of track.layers || []) {
      bytes += layerChannels(layer).reduce((sum, c) => sum + c.length * 4, 0);
    }
  }
  return bytes;
}

/**
 * Build a portable JSON session with each layer encoded as a base64 WAV.
 * Throws SessionFileTooLargeError before producing a massive string.
 */
export function buildSessionFile(state) {
  const source = cloneState(state);
  const exportState = {
    ...source,
    format: FILE_FORMAT,
    version: FILE_VERSION,
    savedAt: new Date().toISOString(),
    audioFormat: 'wav-base64',
    tracks: source.tracks.map((track) => ({
      ...track,
      layers: (track.layers || []).map((layer) => {
        const channels = layerChannels(layer);
        const sampleRate = layer.sampleRate || 44100;
        const wav = encodeWav(channels, sampleRate, { bitDepth: 16 });
        return {
          name: layer.name || 'layer',
          createdAt: layer.createdAt || null,
          sampleRate,
          wavBase64: bytesToBase64(wav),
        };
      }),
    })),
  };
  const json = JSON.stringify(exportState);
  if (json.length > MAX_JSON_FILE_BYTES) throw new SessionFileTooLargeError(json.length);
  return {
    json,
    filename: `prml-session-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.prmlsession.json`,
    bytes: json.length,
  };
}

/** Parse a downloaded JSON session back into typed channel arrays. */
export function parseSessionFile(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('That file is not valid JSON.');
  }
  if (!parsed || parsed.format !== FILE_FORMAT) {
    throw new Error('That JSON is not a PRML session file.');
  }
  if (!Array.isArray(parsed.tracks)) throw new Error('Session file has no tracks.');
  const tracks = parsed.tracks.map((track, t) => ({
    ...track,
    id: Number.isFinite(track.id) ? track.id : t + 1,
    layers: (track.layers || []).map((layer, i) => {
      let channels;
      let sampleRate = layer.sampleRate || parsed.project?.sampleRate || 44100;
      if (layer.wavBase64) {
        const wav = decodeWavBytes(base64ToBytes(layer.wavBase64));
        channels = wav.channels;
        sampleRate = wav.sampleRate;
      } else if (layer.channels) {
        channels = layer.channels.map((c) => (c instanceof Float32Array ? c : Float32Array.from(c)));
      } else {
        channels = [new Float32Array(0)];
      }
      return {
        name: layer.name || `Layer ${i + 1}`,
        createdAt: layer.createdAt || null,
        sampleRate,
        channels: channels.map((c) => new Float32Array(c)),
      };
    }),
  }));
  return {
    ...parsed,
    tracks,
    format: 'prml-session',
  };
}

export function downloadJson(json, filename) {
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Folder-style export using the File System Access API. This avoids inline
 * base64 bloat and keeps one WAV per layer plus a manifest.
 */
export async function exportSessionFolder(state) {
  if (!window.showDirectoryPicker) {
    throw new Error('Folder export needs the File System Access API (Chromium-based browsers).');
  }
  const root = await window.showDirectoryPicker({ mode: 'readwrite' });
  const audioDir = await root.getDirectoryHandle('audio', { create: true });
  const manifest = {
    format: FILE_FORMAT,
    version: FILE_VERSION,
    savedAt: new Date().toISOString(),
    audioFormat: 'wav-files',
    project: state.project,
    selectedTrackId: state.selectedTrackId,
    title: state.title,
    tracks: [],
  };
  for (const track of state.tracks) {
    const exportedTrack = { ...track, layers: [] };
    for (let i = 0; i < (track.layers || []).length; i++) {
      const layer = track.layers[i];
      const channels = layerChannels(layer);
      const name = `track-${track.id}-layer-${i + 1}.wav`;
      const handle = await audioDir.getFileHandle(name, { create: true });
      const writable = await handle.createWritable();
      await writable.write(encodeWav(channels, layer.sampleRate || 44100, { bitDepth: 16 }));
      await writable.close();
      exportedTrack.layers.push({
        name: layer.name || `Layer ${i + 1}`,
        createdAt: layer.createdAt || null,
        sampleRate: layer.sampleRate || 44100,
        audioFile: `audio/${name}`,
      });
    }
    manifest.tracks.push(exportedTrack);
  }
  const manifestHandle = await root.getFileHandle('session.prmlsession.json', { create: true });
  const writable = await manifestHandle.createWritable();
  await writable.write(JSON.stringify(manifest, null, 2));
  await writable.close();
  return { directory: root.name, tracks: manifest.tracks.length };
}

export { FILE_FORMAT, FILE_VERSION };
