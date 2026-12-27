/*
 * PRML recorder worklet.
 *
 * Two capture modes:
 *  - fixed : capture an exact absolute-frame window (tempo-first / bar-grid recording)
 *  - free  : start capturing at the next audio block and keep recording until a
 *            `stop` message arrives (or the safety cap is hit). This is what makes
 *            loop-first recording immediate: there is no scheduling wait, so the
 *            first sample is captured one render quantum after the button press.
 *
 * The worklet also streams a rolling monitor buffer for live BPM analysis.
 */
class PrmlRecorderProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.mode = null;
    this.capture = null;
    this.captureStart = -1;
    this.captureStop = 0;
    this.captureLength = 0;
    this.captureWritten = 0;
    this.completed = true;
    this.monitor = false;
    this.monitorLeft = new Float32Array(8192);
    this.monitorRight = new Float32Array(8192);
    this.monitorPos = 0;
    this.port.onmessage = (event) => this.handle(event.data || {});
  }

  handle(msg) {
    if (msg.type === 'arm') {
      const start = Math.max(0, Math.round(Number(msg.startFrame) || 0));
      const duration = Math.max(1, Math.round(Number(msg.durationFrames) || sampleRate));
      this.clearCapture();
      this.mode = 'fixed';
      this.captureStart = start;
      this.captureStop = start + duration;
      this.captureLength = duration;
      this.captureWritten = 0;
      this.capture = {
        left: new Float32Array(duration),
        right: new Float32Array(duration),
      };
      this.completed = false;
      this.port.postMessage({ type: 'armed', startFrame: this.captureStart, stopFrame: this.captureStop });
    } else if (msg.type === 'armFree') {
      const maxFrames = Math.max(
        Math.round(sampleRate * 0.25),
        Math.round(Number(msg.maxFrames) || sampleRate * 60),
      );
      this.clearCapture();
      this.mode = 'free';
      this.captureStart = -1;
      this.captureStop = 0;
      this.captureLength = maxFrames;
      this.captureWritten = 0;
      this.capture = {
        left: new Float32Array(maxFrames),
        right: new Float32Array(maxFrames),
      };
      this.completed = false;
      this.port.postMessage({ type: 'armed-free', maxFrames });
    } else if (msg.type === 'stop') {
      if (this.mode === 'free' && ! this.completed) this.finalize('stop');
    } else if (msg.type === 'cancel') {
      this.clearCapture();
      this.port.postMessage({ type: 'cancelled' });
    } else if (msg.type === 'monitor') {
      this.monitor = Boolean(msg.enabled);
      this.monitorPos = 0;
      this.port.postMessage({ type: 'monitor-state', enabled: this.monitor });
    }
  }

  clearCapture() {
    this.capture = null;
    this.completed = true;
    this.mode = null;
    this.captureWritten = 0;
    this.captureStart = -1;
    this.captureLength = 0;
    this.captureStop = 0;
  }

  finalize(reason) {
    const result = this.capture;
    if (! result) return;
    const frames = Math.max(0, this.captureWritten);
    const left = result.left.slice(0, frames);
    const right = result.right.slice(0, frames);
    const startFrame = this.captureStart;
    this.clearCapture();
    this.port.postMessage(
      {
        type: 'recording-complete',
        reason,
        left,
        right,
        sampleRate,
        frames,
        startFrame,
      },
      [left.buffer, right.buffer],
    );
  }

  flushMonitor() {
    if (this.monitorPos <= 0) return;
    const left = this.monitorLeft.slice(0, this.monitorPos);
    const right = this.monitorRight.slice(0, this.monitorPos);
    this.monitorPos = 0;
    this.port.postMessage(
      { type: 'monitor-chunk', left, right, sampleRate },
      [left.buffer, right.buffer],
    );
  }

  captureBlock(leftIn, rightIn, block) {
    const room = this.captureLength - this.captureWritten;
    if (room <= 0) return;
    const count = Math.min(block, room);
    if (this.captureStart < 0) this.captureStart = currentFrame;
    if (leftIn) {
      this.capture.left.set(leftIn.subarray(0, count), this.captureWritten);
      const right = rightIn || leftIn;
      this.capture.right.set(right.subarray(0, count), this.captureWritten);
    }
    this.captureWritten += count;
    if (this.captureWritten >= this.captureLength) this.finalize('max');
  }

  process(inputs) {
    const input = inputs[0];
    const leftIn = input && input[0] ? input[0] : null;
    const rightIn = input && input[1] ? input[1] : leftIn;
    const block = leftIn ? leftIn.length : 128;

    if (! this.completed && this.capture) {
      if (this.mode === 'free') {
        this.captureBlock(leftIn, rightIn, block);
      } else if (this.mode === 'fixed') {
        const blockStart = currentFrame;
        const blockEnd = blockStart + block;
        if (blockEnd > this.captureStart && blockStart < this.captureStop) {
          const from = Math.max(blockStart, this.captureStart);
          const to = Math.min(blockEnd, this.captureStop);
          const srcStart = from - blockStart;
          const dstStart = from - this.captureStart;
          const count = to - from;
          if (leftIn) {
            this.capture.left.set(leftIn.subarray(srcStart, srcStart + count), dstStart);
            const right = rightIn || leftIn;
            this.capture.right.set(right.subarray(srcStart, srcStart + count), dstStart);
          }
          this.captureWritten = Math.max(this.captureWritten, dstStart + count);
        }
        if (blockEnd >= this.captureStop) this.finalize('window');
      }
    }

    if (this.monitor && leftIn) {
      for (let i = 0; i < block; i++) {
        this.monitorLeft[this.monitorPos] = leftIn[i];
        this.monitorRight[this.monitorPos] = rightIn ? rightIn[i] : leftIn[i];
        this.monitorPos++;
        if (this.monitorPos >= this.monitorLeft.length) this.flushMonitor();
      }
    }

    return true;
  }
}

registerProcessor('prml-recorder', PrmlRecorderProcessor);
