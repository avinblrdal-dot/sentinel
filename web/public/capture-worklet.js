// Runs on the audio thread. Collects mono microphone samples into blocks and
// posts them to the main thread. Kept as plain JS in public/ so it loads
// with audioWorklet.addModule() without any bundler involvement.
const BLOCK = 512;

class SentinelCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(BLOCK);
    this.n = 0;
  }

  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        this.buf[this.n++] = ch[i];
        if (this.n === BLOCK) {
          this.port.postMessage(this.buf, [this.buf.buffer]);
          this.buf = new Float32Array(BLOCK);
          this.n = 0;
        }
      }
    }
    return true;
  }
}

registerProcessor("sentinel-capture", SentinelCapture);
