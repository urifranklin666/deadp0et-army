// Runs beside the microphone: hands over sound in even slices, and the last partial one when asked.
registerProcessor('tap', class extends AudioWorkletProcessor {
  constructor() { super(); this.b = new Float32Array(2048); this.n = 0; this.on = true; this.port.onmessage = () => { this.on = false; this.port.postMessage(this.b, [this.b.buffer]); this.port.postMessage('end'); }; }
  process(inputs) { const x = inputs[0]?.[0]; if (!this.on) return false; if (x) for (let i = 0; i < x.length; i++) { this.b[this.n++] = x[i]; if (this.n === 2048) { this.port.postMessage(this.b, [this.b.buffer]); this.b = new Float32Array(2048); this.n = 0; } } return true; }
});
