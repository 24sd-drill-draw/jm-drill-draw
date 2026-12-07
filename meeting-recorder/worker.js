// Speech-to-text, run on this device. The model is downloaded once and then
// kept by the browser; audio never leaves the machine.
import { pipeline } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2';

let asr = null;
let loadedModel = null;

self.onmessage = async (e) => {
  const { audio, model, language } = e.data;
  try {
    if (loadedModel !== model) {
      asr = await pipeline('automatic-speech-recognition', model, {
        dtype: 'q8',
        progress_callback: (p) => {
          if (p.status === 'progress' && p.total) self.postMessage({ type: 'download', loaded: p.loaded, total: p.total, file: p.file });
        },
      });
      loadedModel = model;
    }
    self.postMessage({ type: 'working' });
    const opts = { chunk_length_s: 30, stride_length_s: 5, return_timestamps: true, task: 'transcribe' };
    if (language) opts.language = language;
    const out = await asr(audio, opts);
    self.postMessage({ type: 'done', chunks: out.chunks || [], text: out.text || '' });
  } catch (err) {
    self.postMessage({ type: 'error', message: String((err && err.message) || err) });
  }
};
