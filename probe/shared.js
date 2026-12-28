const {instance} = await WebAssembly.instantiateStreaming(fetch("/probe.wasm"));
const {buffer,process,memory} = instance.exports;
const encoder = new TextEncoder(), decoder = new TextDecoder();

export function run(text) {
  const bytes = encoder.encode(text);
  const input = buffer(bytes.length);
  new Uint8Array(memory.buffer,input,bytes.length).set(bytes);
  const length = process();
  // Rust may have grown memory or replaced the buffer.
  return JSON.parse(decoder.decode(new Uint8Array(memory.buffer,buffer(0),length)));
}
