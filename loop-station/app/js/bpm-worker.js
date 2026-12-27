/* PRML BPM analysis worker. Keeps FFT/autocorrelation work off the UI thread. */
import { detectBpm } from './bpm-detect.js';

self.onmessage = (event) => {
  const msg = event.data || {};
  if (msg.type !== 'detect') return;
  try {
    const result = detectBpm(
      { channelData: msg.channels || [msg.mono || new Float32Array(0)] },
      msg.sampleRate,
      msg.options || {},
    );
    self.postMessage({ type: 'result', id: msg.id, result });
  } catch (error) {
    self.postMessage({
      type: 'error',
      id: msg.id,
      error: error && error.message ? error.message : String(error),
    });
  }
};
