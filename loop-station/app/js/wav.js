/*
 * PRML LOOP STATION - WAV encoder.
 * Pure JS, no DOM, importable from Node for tests.
 */

function channelCountOf(channels) {
  if (!Array.isArray(channels) || channels.length === 0) {
    throw new Error('encodeWav needs at least one channel');
  }
  if (channels.length > 8) throw new Error('Too many channels');
  return channels.length;
}

function normalizeChannels(channels, frames) {
  return channels.map((channel, index) => {
    if (!ArrayBuffer.isView(channel) && !Array.isArray(channel)) {
      throw new Error(`Channel ${index} is not an array`);
    }
    if (channel.length < frames) throw new Error(`Channel ${index} is shorter than frame count`);
    return channel;
  });
}

function writeAscii(view, offset, text) {
  for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
}

/**
 * Encode PCM audio to a RIFF/WAVE file.
 *
 * @param {Array<Float32Array|number[]>} channels
 * @param {number} sampleRate
 * @param {{bitDepth?:16|24|32, float?:boolean}} [options]
 * @returns {Uint8Array}
 */
export function encodeWav(channels, sampleRate, options = {}) {
  const channelCount = channelCountOf(channels);
  if (!Number.isFinite(sampleRate) || sampleRate < 8000 || sampleRate > 384000) {
    throw new Error(`Invalid sample rate: ${sampleRate}`);
  }
  const bitDepth = options.bitDepth === 24 || options.bitDepth === 32 ? options.bitDepth : 16;
  const isFloat = bitDepth === 32 && options.float !== false;
  const frames = Math.min(...channels.map((c) => c.length));
  if (frames <= 0) throw new Error('Cannot encode an empty buffer');
  const data = normalizeChannels(channels, frames);
  if (!Number.isSafeInteger(frames * channelCount)) throw new Error('Audio too large to encode');

  const bytesPerSample = bitDepth / 8;
  const blockAlign = channelCount * bytesPerSample;
  const dataBytes = frames * blockAlign;
  const headerBytes = 44;
  const totalBytes = headerBytes + dataBytes;
  const buffer = new ArrayBuffer(totalBytes);
  const view = new DataView(buffer);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, totalBytes - 8, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, isFloat ? 3 : 1, true);
  view.setUint16(22, channelCount, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  const maxInt = bitDepth === 24 ? 8388607 : bitDepth === 32 ? 2147483647 : 32767;
  const minInt = bitDepth === 24 ? -8388608 : bitDepth === 32 ? -2147483648 : -32768;

  for (let frame = 0; frame < frames; frame++) {
    for (let ch = 0; ch < channelCount; ch++) {
      let sample = Number(data[ch][frame]);
      if (!Number.isFinite(sample)) sample = 0;
      sample = Math.max(-1, Math.min(1, sample));
      if (isFloat) {
        view.setFloat32(offset, sample, true);
        offset += 4;
        continue;
      }
      const int = sample < 0 ? Math.round(sample * -minInt) : Math.round(sample * maxInt);
      const clipped = Math.max(minInt, Math.min(maxInt, int));
      if (bitDepth === 16) {
        view.setInt16(offset, clipped, true);
        offset += 2;
      } else if (bitDepth === 24) {
        view.setUint8(offset, clipped & 0xff);
        view.setUint8(offset + 1, (clipped >> 8) & 0xff);
        view.setUint8(offset + 2, (clipped >> 16) & 0xff);
        offset += 3;
      } else {
        view.setInt32(offset, clipped, true);
        offset += 4;
      }
    }
  }
  return new Uint8Array(buffer);
}

/** Encode an AudioBuffer-like object. Browser helper; accepts getChannelData. */
export function encodeAudioBufferToWav(audioBuffer, options = {}) {
  if (!audioBuffer || typeof audioBuffer.numberOfChannels !== 'number') {
    throw new Error('Expected an AudioBuffer');
  }
  const channels = [];
  for (let ch = 0; ch < audioBuffer.numberOfChannels; ch++) {
    channels.push(audioBuffer.getChannelData(ch));
  }
  return encodeWav(channels, audioBuffer.sampleRate, options);
}

/** Convert bytes to base64 in chunks (safe for large WAVs). */
export function bytesToBase64(bytes) {
  if (typeof btoa === 'function') {
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }
  return Buffer.from(bytes).toString('base64');
}

export function base64ToBytes(base64) {
  let binary;
  if (typeof atob === 'function') {
    binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }
  return new Uint8Array(Buffer.from(base64, 'base64'));
}

/** Decode a 16/24/32-bit PCM or 32-bit float WAV without a browser. */
export function decodeWavBytes(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 44) throw new Error('Not a WAV file');
  const riff = String.fromCharCode(...bytes.subarray(0, 4));
  const wave = String.fromCharCode(...bytes.subarray(8, 12));
  if (riff !== 'RIFF' || wave !== 'WAVE') throw new Error('Not a RIFF/WAVE file');

  let offset = 12;
  let fmt = null;
  let dataOffset = -1;
  let dataLength = 0;
  while (offset + 8 <= bytes.length) {
    const id = String.fromCharCode(...bytes.subarray(offset, offset + 4));
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === 'fmt ') {
      fmt = {
        format: view.getUint16(body, true),
        channels: view.getUint16(body + 2, true),
        sampleRate: view.getUint32(body + 4, true),
        blockAlign: view.getUint16(body + 12, true),
        bits: view.getUint16(body + 14, true),
      };
    } else if (id === 'data') {
      dataOffset = body;
      dataLength = Math.min(size, bytes.length - body);
      break;
    }
    offset = body + size + (size & 1);
  }
  if (!fmt || dataOffset < 0) throw new Error('Missing fmt or data chunk');

  const bytesPerSample = fmt.bits / 8;
  const frames = Math.floor(dataLength / (bytesPerSample * fmt.channels));
  const channels = Array.from({ length: fmt.channels }, () => new Float32Array(frames));
  let p = dataOffset;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < fmt.channels; c++) {
      let value = 0;
      if (fmt.format === 3 && fmt.bits === 32) {
        value = view.getFloat32(p, true);
      } else if (fmt.bits === 16) {
        value = view.getInt16(p, true) / 32768;
      } else if (fmt.bits === 24) {
        let v = view.getUint8(p) | (view.getUint8(p + 1) << 8) | (view.getUint8(p + 2) << 16);
        if (v & 0x800000) v |= 0xff000000;
        value = v / 8388608;
      } else if (fmt.bits === 32) {
        value = view.getInt32(p, true) / 2147483648;
      } else {
        throw new Error(`Unsupported WAV bit depth: ${fmt.bits}`);
      }
      channels[c][i] = value;
      p += bytesPerSample;
    }
  }
  return { sampleRate: fmt.sampleRate, channels, frames, bitDepth: fmt.bits };
}
