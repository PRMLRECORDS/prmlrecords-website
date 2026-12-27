/* PRML clock worklet: emits metronome ticks slightly ahead of the audio clock. */
class PrmlClockProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.running = false;
    this.bpm = 120;
    this.beatSeconds = 0.5;
    this.beatsPerBar = 4;
    this.subdivision = 1;
    this.originFrame = 0;
    this.nextTickFrame = 0;
    this.tickIndex = 0;
    this.port.onmessage = (event) => this.handle(event.data || {});
  }

  handle(msg) {
    if (msg.type === 'start') {
      this.bpm = Math.max(40, Math.min(240, Number(msg.bpm) || 120));
      this.beatSeconds = Math.max(0.08, Math.min(2, Number(msg.beatSeconds) || 60 / this.bpm));
      this.beatsPerBar = Math.max(1, Math.min(12, Number(msg.beatsPerBar) || 4));
      this.subdivision = [1, 2, 4].includes(Number(msg.subdivision)) ? Number(msg.subdivision) : 1;
      const startFrame = Math.max(currentFrame, Math.round((Number(msg.atTime) || currentTime) * sampleRate));
      this.originFrame = Math.round((Number(msg.originTime) || currentTime) * sampleRate);
      const intervalFrames = (sampleRate * this.beatSeconds) / this.subdivision;
      if (!Number.isFinite(intervalFrames) || intervalFrames < 2) return;
      const steps = Math.ceil((startFrame - this.originFrame) / intervalFrames);
      this.nextTickFrame = this.originFrame + steps * intervalFrames;
      this.tickIndex = steps;
      this.running = true;
      this.port.postMessage({ type: 'started', tickIndex: this.tickIndex, nextTickTime: this.nextTickFrame / sampleRate });
    } else if (msg.type === 'stop') {
      this.running = false;
      this.port.postMessage({ type: 'stopped' });
    } else if (msg.type === 'config') {
      if (!this.running) return;
      this.bpm = Math.max(40, Math.min(240, Number(msg.bpm) || this.bpm));
      this.beatSeconds = Math.max(0.08, Math.min(2, Number(msg.beatSeconds) || this.beatSeconds));
      this.beatsPerBar = Math.max(1, Math.min(12, Number(msg.beatsPerBar) || this.beatsPerBar));
      if ([1, 2, 4].includes(Number(msg.subdivision))) this.subdivision = Number(msg.subdivision);
      const intervalFrames = (sampleRate * this.beatSeconds) / this.subdivision;
      this.originFrame = Math.max(currentFrame, Math.round(currentTime * sampleRate));
      this.nextTickFrame = this.originFrame;
      this.tickIndex = 0;
    }
  }

  process() {
    if (!this.running) return true;
    const intervalFrames = (sampleRate * this.beatSeconds) / this.subdivision;
    if (!Number.isFinite(intervalFrames) || intervalFrames < 2) return true;
    const lookaheadFrames = Math.round(sampleRate * 0.16);
    const horizon = currentFrame + lookaheadFrames;
    const tickFrames = this.beatsPerBar * this.subdivision;
    let guard = 0;
    while (this.nextTickFrame <= horizon && guard++ < 256) {
      const tickIndex = this.tickIndex;
      const isDownbeat = tickIndex % tickFrames === 0;
      const isBeat = tickIndex % this.subdivision === 0;
      const barIndex = Math.floor(tickIndex / tickFrames);
      this.port.postMessage({
        type: 'tick',
        time: this.nextTickFrame / sampleRate,
        tickIndex,
        barIndex,
        isDownbeat,
        isBeat,
      });
      this.nextTickFrame += intervalFrames;
      this.tickIndex++;
    }
    return true;
  }
}

registerProcessor('prml-clock', PrmlClockProcessor);
