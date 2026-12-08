// Meeting Recorder. Everything stays on this device: audio and transcripts
// live in the browser's own storage (IndexedDB), nothing is uploaded.
//
// Audio is saved in parts of a few minutes each. Each part is a complete file
// on its own, so a long meeting can be transcribed one part at a time without
// loading an hour of sound into memory, and a crash loses seconds, not the
// meeting.
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const PART_MS = (Number(params.get('part')) || 300) * 1000;
  const SLICE_MS = 5000;

  // ---------- storage ----------
  let dbPromise = null;
  function db() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open('meeting-recorder', 1);
        req.onupgradeneeded = () => {
          req.result.createObjectStore('meetings', { keyPath: 'id' });
          req.result.createObjectStore('chunks', { autoIncrement: true }).createIndex('meeting', 'meetingId');
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return dbPromise;
  }
  async function tx(store, mode, fn) {
    const d = await db();
    return new Promise((resolve, reject) => {
      const t = d.transaction(store, mode);
      const out = fn(t.objectStore(store));
      t.oncomplete = () => resolve(out && 'result' in out ? out.result : undefined);
      t.onerror = t.onabort = () => reject(t.error);
    });
  }
  const putMeeting = (m) => tx('meetings', 'readwrite', (s) => s.put(m));
  const allMeetings = () => tx('meetings', 'readonly', (s) => s.getAll());
  const addChunk = (c) => tx('chunks', 'readwrite', (s) => s.add(c));
  const chunksOf = (id) => tx('chunks', 'readonly', (s) => s.index('meeting').getAll(id));
  async function deleteMeeting(id) {
    await tx('chunks', 'readwrite', (s) => {
      s.index('meeting').openKeyCursor(IDBKeyRange.only(id)).onsuccess = (e) => {
        const c = e.target.result;
        if (c) { s.delete(c.primaryKey); c.continue(); }
      };
    });
    await tx('meetings', 'readwrite', (s) => s.delete(id));
  }
  async function partBlobs(meeting) {
    const chunks = await chunksOf(meeting.id);
    const parts = [];
    chunks.sort((a, b) => a.part - b.part || a.seq - b.seq);
    for (const c of chunks) (parts[c.part] = parts[c.part] || []).push(c.blob);
    return parts.map((blobs) => new Blob(blobs, { type: meeting.mime })).filter(Boolean);
  }

  // ---------- helpers ----------
  const clock = (ms) => {
    const s = Math.floor(ms / 1000);
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    const two = (n) => String(n).padStart(2, '0');
    return (h ? h + ':' : '') + two(m) + ':' + two(sec);
  };
  const el = (tag, props, ...kids) => {
    const n = Object.assign(document.createElement(tag), props || {});
    for (const k of kids) n.append(k);
    return n;
  };
  function download(blob, name) {
    const a = el('a', { href: URL.createObjectURL(blob), download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }
  const safeName = (s) => s.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'meeting';

  // ---------- recording ----------
  let rec = null; // the live recording, if any

  function pickMime() {
    const options = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
    return options.find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || '';
  }

  async function start(mode) {
    $('start-error').textContent = '';
    if (!navigator.mediaDevices || !window.MediaRecorder) {
      $('start-error').textContent = 'This browser cannot record. Use Chrome.';
      return;
    }
    const streams = [];
    try {
      let display = null;
      if (mode === 'online') {
        // The picker must be answered with a source that carries sound.
        display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
        streams.push(display);
        if (!display.getAudioTracks().length) {
          throw new Error('No meeting sound was shared. Start again and switch on "Also share tab audio" or "Also share system audio" in the sharing window.');
        }
      }
      const mic = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: mode === 'online', noiseSuppression: mode === 'online', autoGainControl: true },
      });
      streams.push(mic);

      const ctx = new AudioContext();
      const out = ctx.createMediaStreamDestination();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      // Online: the microphone goes on the left channel and the call's sound on
      // the right, so the transcript can tell my lines from everyone else's.
      const merger = display ? ctx.createChannelMerger(2) : null;
      const feed = (stream, channel) => {
        const mono = ctx.createGain();
        mono.channelCount = 1; mono.channelCountMode = 'explicit';
        ctx.createMediaStreamSource(stream).connect(mono);
        mono.connect(analyser);
        if (merger) mono.connect(merger, 0, channel); else mono.connect(out);
      };
      feed(mic, 0);
      if (display) { feed(new MediaStream(display.getAudioTracks()), 1); merger.connect(out); }

      const now = new Date();
      const meeting = {
        id: 'm' + now.getTime(),
        title: (mode === 'online' ? 'Online meeting ' : 'Meeting ') + now.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }),
        startedAt: now.getTime(), durationMs: 0, mode, mime: pickMime(),
        partStarts: [], transcript: null, status: 'recording', split: !!display,
      };
      rec = { meeting, streams, ctx, out, analyser, recorder: null, part: -1, startedAt: performance.now(), pending: [], failed: null };
      await putMeeting(meeting);
      nextPart();
      rec.rotate = setInterval(nextPart, PART_MS);
      rec.tick = setInterval(tick, 200);
      if (display) display.getTracks().forEach((t) => t.addEventListener('ended', stop));
      mic.getTracks().forEach((t) => t.addEventListener('ended', stop));
      holdScreen();
      $('idle').hidden = true; $('live').hidden = false;
      $('live-note').textContent = mode === 'online'
        ? 'Recording the meeting sound and your microphone. Keep this tab open.'
        : 'Recording. The screen stays on while this page is in front; put the phone on the table.';
      tick();
    } catch (err) {
      streams.forEach((s) => s.getTracks().forEach((t) => t.stop()));
      rec = null;
      const denied = err && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
      $('start-error').textContent = denied
        ? 'Recording was not allowed. Allow the microphone (and screen sharing for online meetings) and try again.'
        : (err && err.message) || 'Could not start recording.';
    }
  }

  // Start the next part before ending the current one, so nothing is lost
  // between them.
  function nextPart() {
    if (!rec) return;
    const r = rec, part = ++r.part, previous = r.recorder;
    let seq = 0;
    const opts = { audioBitsPerSecond: r.meeting.split ? 64000 : 48000 };
    if (r.meeting.mime) opts.mimeType = r.meeting.mime;
    const recorder = new MediaRecorder(r.out.stream, opts);
    recorder.ondataavailable = (e) => {
      if (!e.data || !e.data.size) return;
      const write = addChunk({ meetingId: r.meeting.id, part, seq: seq++, blob: e.data })
        .catch((err) => { r.failed = err; });
      r.pending.push(write);
    };
    recorder.start(SLICE_MS);
    r.recorder = recorder;
    r.meeting.partStarts[part] = Math.round(performance.now() - r.startedAt);
    r.meeting.durationMs = r.meeting.partStarts[part];
    putMeeting(r.meeting).catch(() => { });
    if (previous && previous.state !== 'inactive') previous.stop();
  }

  function tick() {
    if (!rec) return;
    $('timer').textContent = clock(performance.now() - rec.startedAt);
    const data = new Uint8Array(rec.analyser.fftSize);
    rec.analyser.getByteTimeDomainData(data);
    let peak = 0;
    for (const v of data) peak = Math.max(peak, Math.abs(v - 128));
    $('level').style.width = Math.min(100, Math.round((peak / 128) * 250)) + '%';
    if (rec.failed) {
      $('live-note').textContent = 'Storage is full or blocked: the recording is no longer being saved. Stop now.';
      $('live-note').className = 'error';
    }
  }

  async function stop() {
    if (!rec) return;
    const r = rec; rec = null;
    clearInterval(r.rotate); clearInterval(r.tick);
    r.meeting.durationMs = Math.round(performance.now() - r.startedAt);
    await new Promise((resolve) => {
      if (!r.recorder || r.recorder.state === 'inactive') return resolve();
      r.recorder.addEventListener('stop', resolve, { once: true });
      r.recorder.stop();
    });
    await Promise.all(r.pending);
    r.streams.forEach((s) => s.getTracks().forEach((t) => t.stop()));
    r.ctx.close().catch(() => { });
    releaseScreen();
    r.meeting.status = 'saved';
    await putMeeting(r.meeting);
    $('live').hidden = true; $('idle').hidden = false;
    $('live-note').className = 'note';
    if (r.failed) $('start-error').textContent = 'Part of this recording could not be saved: the device ran out of storage.';
    render();
  }

  // Keep the phone awake while recording.
  let wake = null;
  async function holdScreen() {
    try { if (navigator.wakeLock) wake = await navigator.wakeLock.request('screen'); } catch (e) { }
  }
  function releaseScreen() { if (wake) { wake.release().catch(() => { }); wake = null; } }
  document.addEventListener('visibilitychange', () => { if (rec && document.visibilityState === 'visible') holdScreen(); });
  window.addEventListener('beforeunload', (e) => { if (rec) { e.preventDefault(); e.returnValue = ''; } });

  // ---------- playback ----------
  const player = $('player');
  let playing = null;
  const playButton = (id) => document.querySelector('[data-id="' + id + '"] .play');
  function stopPlaying() {
    if (!playing) return;
    player.pause();
    const b = playButton(playing.id);
    if (b) b.textContent = 'Play';
    playing = null;
  }

  // Play a meeting, from the start or from a moment in it (seconds). The
  // audio is stored in parts, so a moment is a part plus a position inside it.
  async function play(meeting, fromSec) {
    const wasThis = playing && playing.id === meeting.id;
    stopPlaying();
    if (wasThis && fromSec === undefined) return;   // the button doubles as pause
    const parts = await partBlobs(meeting);
    if (!parts.length) return;
    let i = 0, offset = 0;
    if (fromSec) {
      const ms = fromSec * 1000;
      while (i + 1 < parts.length && (meeting.partStarts[i + 1] || Infinity) <= ms) i++;
      offset = Math.max(0, (ms - (meeting.partStarts[i] || 0)) / 1000);
    }
    bothEars(meeting.split);
    const mine = playing = { id: meeting.id };
    const b = playButton(meeting.id);
    if (b) b.textContent = 'Pause';
    const next = async () => {
      if (playing !== mine) return;
      if (i >= parts.length) { stopPlaying(); return; }
      if (player.src) URL.revokeObjectURL(player.src);
      player.src = URL.createObjectURL(parts[i++]);
      const seekTo = offset; offset = 0;
      if (seekTo > 0) await seek(seekTo);
      if (playing === mine) player.play().catch(() => { });
    };
    player.onended = next;
    next();
  }

  // A split recording has me on the left and the call on the right. Played
  // raw that is one voice per ear, so playback folds it to the middle.
  let playCtx = null, playGain = null;
  function bothEars(split) {
    try {
      if (!playCtx) {
        playCtx = new AudioContext();
        playGain = playCtx.createGain();
        playGain.channelCount = 1; playGain.channelCountMode = 'explicit';
        playCtx.createMediaElementSource(player).connect(playGain);
        playGain.connect(playCtx.destination);
      }
      playGain.gain.value = split ? 2 : 1;   // folding two channels halves each
      playCtx.resume();
    } catch (e) { }
  }

  // Recorded files carry no length, and the browser will not jump around in
  // one until it has found the end. Sending it far past the end makes it look.
  function seek(sec) {
    return new Promise((resolve) => {
      const done = () => { clearTimeout(giveUp); resolve(); };
      const giveUp = setTimeout(done, 4000);
      const go = () => {
        player.currentTime = Math.min(sec, Math.max(0, player.duration - 0.5));
        player.addEventListener('seeked', done, { once: true });
      };
      player.addEventListener('loadedmetadata', () => {
        if (isFinite(player.duration)) return go();
        player.addEventListener('durationchange', function found() {
          if (!isFinite(player.duration)) return;
          player.removeEventListener('durationchange', found);
          go();
        });
        player.currentTime = 1e101;
      }, { once: true });
    });
  }

  // ---------- transcription ----------
  let worker = null;
  let busy = false;
  // Progress and failure messages per meeting, kept across redraws of the list.
  const notes = {};
  function note(id, text, isError) {
    notes[id] = { text, isError: !!isError };
    const p = document.querySelector('[data-id="' + id + '"] .status');
    if (p) { p.textContent = text; p.className = 'status' + (isError ? ' error' : ''); }
  }

  function transcribePart(samples, settings, onStatus) {
    return new Promise((resolve, reject) => {
      if (!worker) worker = new Worker('worker.js', { type: 'module' });
      worker.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'download') onStatus('Downloading the speech model (first time only): ' + Math.round((m.loaded / m.total) * 100) + '%');
        else if (m.type === 'working') onStatus(null);
        else if (m.type === 'done') resolve(m.chunks);
        else if (m.type === 'error') reject(new Error(m.message));
      };
      worker.onerror = () => {
        worker = null;
        reject(new Error('The speech model could not be loaded. The first use needs an internet connection.'));
      };
      worker.postMessage({ audio: samples, model: settings.model, language: settings.language }, [samples.buffer]);
    });
  }

  // Decode one part straight to what the model wants: one channel at 16 kHz.
  // Was this stretch (seconds within the part) mostly my microphone?
  function spokenByMe(sound, start, end) {
    const a = Math.max(0, Math.floor(start * 16000));
    const b = Math.min(sound.mine.length, Math.ceil(end * 16000));
    let mine = 0, others = 0;
    for (let i = a; i < b; i++) { mine += sound.mine[i] * sound.mine[i]; others += sound.others[i] * sound.others[i]; }
    return b > a && mine / (b - a) > 1e-6 && mine > others;
  }

  async function decode(blob, split) {
    const ctx = new AudioContext({ sampleRate: 16000 });
    try {
      const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
      const n = buf.numberOfChannels;
      const mix = new Float32Array(buf.length);
      if (split && n >= 2) {
        const mine = buf.getChannelData(0).slice(), others = buf.getChannelData(1).slice();
        for (let i = 0; i < mix.length; i++) mix[i] = mine[i] + others[i];
        return { mix, mine, others };
      }
      for (let c = 0; c < n; c++) {
        const ch = buf.getChannelData(c);
        for (let i = 0; i < ch.length; i++) mix[i] += ch[i] / n;
      }
      return { mix };
    } finally { ctx.close().catch(() => { }); }
  }

  // ---------- how much of the recording the transcript really covers ----------
  const GAP_S = Number(params.get('gap')) || 90;   // this long with no text is worth telling the user about
  const partRange = (m, i) => [(m.partStarts[i] || 0) / 1000, (i + 1 < m.partStarts.length ? m.partStarts[i + 1] : m.durationMs) / 1000];

  // Stretches with no text at all. "checked" means every part under the
  // stretch did finish transcribing, so it is silence and not a failure.
  function gaps(m) {
    const out = [];
    const marks = [0, ...(m.transcript || []).map((l) => l.t), m.durationMs / 1000];
    for (let k = 1; k < marks.length; k++) {
      const from = marks[k - 1], to = marks[k];
      if (to - from < GAP_S) continue;
      let checked = true;
      for (let i = 0; i < m.partStarts.length; i++) {
        const [a, b] = partRange(m, i);
        if (Math.min(b, to) - Math.max(a, from) > GAP_S / 3 && !(m.done && m.done[i])) checked = false;
      }
      out.push({ from, to, checked });
    }
    return out;
  }
  const partNeedsWork = (m, i) => {
    const [a, b] = partRange(m, i);
    return !(m.done && m.done[i]) && gaps(m).some((g) => Math.min(b, g.to) - Math.max(a, g.from) > GAP_S / 3);
  };

  // The speech model sometimes gets stuck and repeats itself where the sound
  // was hard to follow. Those lines are not what was said.
  function unclearLines(m) {
    const lines = m.transcript || [], bad = new Set();
    for (let i = 0; i < lines.length;) {
      let j = i;
      while (j + 1 < lines.length && lines[j + 1].text === lines[i].text) j++;
      if (j - i >= 3) for (let k = i; k <= j; k++) bad.add(k);
      i = j + 1;
    }
    lines.forEach((l, i) => {
      const words = l.text.toLowerCase().split(/\s+/);
      if (words.length < 12) return;
      const count = {};
      let top = 0;
      for (const w of words) top = Math.max(top, count[w] = (count[w] || 0) + 1);
      if (top / words.length >= 0.5) bad.add(i);
    });
    return bad;
  }
  // The first line of each unclear stretch.
  function unclearStarts(m) {
    const bad = unclearLines(m);
    return [...bad].sort((x, y) => x - y).filter((i) => !bad.has(i - 1)).map((i) => m.transcript[i].t);
  }

  function coverageText(m) {
    const lines = m.transcript || [];
    if (!lines.length) return '';
    const out = ['Transcript covers ' + clock(lines[0].t * 1000) + ' to ' + clock(lines[lines.length - 1].t * 1000) + ' of a ' + clock(m.durationMs) + ' recording.'];
    for (const g of gaps(m)) out.push((g.checked ? 'No speech found: ' : 'NOT TRANSCRIBED: ') + clock(g.from * 1000) + ' to ' + clock(g.to * 1000) + '.');
    const u = unclearStarts(m);
    if (u.length) out.push('The speech model could not make out the sound at: ' + u.map((t) => clock(t * 1000)).join(', ') + '. Text there is not what was said.');
    return out.join('\n');
  }

  // Transcribe every part, or only the parts that have a hole in them.
  async function transcribe(meeting, onlyMissing) {
    if (busy) return;
    const setStatus = (s) => note(meeting.id, s);
    const old = meeting.transcript || [];
    const parts = await partBlobs(meeting);
    const todo = parts.map((_, i) => !onlyMissing || partNeedsWork(meeting, i));
    busy = true; await render();
    const settings = { model: $('model').value, language: $('language').value };
    try {
      let lines = onlyMissing ? old.slice() : [];
      if (!onlyMissing) meeting.done = [];
      meeting.done = meeting.done || [];
      const total = todo.filter(Boolean).length;
      let n = 0;
      for (let i = 0; i < parts.length; i++) {
        if (!todo[i]) continue;
        const label = 'Transcribing part ' + (++n) + ' of ' + total + '. Keep this page open.';
        setStatus(label);
        const sound = await decode(parts[i], meeting.split);
        const chunks = await transcribePart(sound.mix, settings, (s) => setStatus(s || label));
        const [a, b] = partRange(meeting, i);
        const fresh = [];
        for (const c of chunks) {
          const text = (c.text || '').trim();
          if (!text) continue;
          const from = (c.timestamp && c.timestamp[0]) || 0;
          const to = (c.timestamp && c.timestamp[1]) || from + 5;
          const line = { t: Math.max(Math.floor(a), Math.min(Math.floor(a + from), Math.ceil(b) - 1)), text };
          const before = old.find((l) => l.t === line.t && l.text === text);
          if (before && before.who) line.who = before.who;            // keep a name given by hand
          else if (sound.mine && spokenByMe(sound, from, to)) line.who = myName();
          fresh.push(line);
        }
        lines = lines.filter((l) => l.t < Math.floor(a) || l.t >= Math.ceil(b)).concat(fresh).sort((x, y) => x.t - y.t);
        meeting.done[i] = true;
        meeting.transcript = lines.slice();
        await putMeeting(meeting);
      }
      if (!lines.length) meeting.transcript = [];
      await putMeeting(meeting);
      delete notes[meeting.id];
    } catch (err) {
      if (worker) { worker.terminate(); worker = null; }
      note(meeting.id, 'Transcription stopped before the end: ' + err.message, true);
    }
    busy = false; render();
  }

  function transcriptText(m) {
    const bad = unclearLines(m);
    const body = (m.transcript || []).map((l, i) => {
      if (bad.has(i)) return bad.has(i - 1) ? null : '[' + clock(l.t * 1000) + '] (unclear: the speech model could not make this out)';
      return '[' + clock(l.t * 1000) + '] ' + (l.who ? l.who + ': ' : '') + l.text;
    }).filter(Boolean).join('\n');
    return coverageText(m) + '\n\n' + body;
  }

  // ---------- requests and to-dos ----------
  // No AI here, only wording: a line is marked when it reads like a request
  // or a promise. A plain question is not marked. It misses some and marks some small talk.
  const ASKS = new RegExp([
    "\\b(can|could|will|would) (you|we)\\b", "\\bdo you want to\\b", "\\bdon['’]?t forget\\b",
    "\\bmake sure\\b", "\\blet (me|us) know\\b", "\\bfollow up\\b", "\\breach out\\b", "\\bremind",
    "\\bI['’]?ll\\b", "\\bI will\\b", "\\blet me\\b", "\\b(I|we|you) (need|have) to\\b",
    "\\bI['’]?m (going to|gonna)\\b", "\\bput (it|that) on the\\b",
  ].join('|'), 'i');
  const looksLikeAsk = (text) => ASKS.test(text);
  const onlyAsks = new Set();   // meetings currently showing just those lines

  // ---------- speaker names ----------
  // Names are remembered across meetings. A line gets one by hand; in an
  // online recording, lines from my own microphone get mine automatically.
  const myName = () => (localStorage.getItem('mr-me') || '').trim() || 'Me';
  function knownNames() {
    let saved = [];
    try { saved = JSON.parse(localStorage.getItem('mr-names') || '[]'); } catch (e) { }
    return [...new Set([myName(), ...saved])];
  }
  function rememberName(n) {
    localStorage.setItem('mr-names', JSON.stringify([...new Set([...knownNames(), n])].filter((x) => x !== myName())));
  }
  let menu = null;
  function closeMenu() { if (menu) { menu.remove(); menu = null; } }
  document.addEventListener('click', closeMenu);
  function chooseSpeaker(chip, meeting, line) {
    const wasOpenHere = menu && menu.previousSibling === chip;
    closeMenu();
    if (wasOpenHere) return;
    const set = async (name) => {
      closeMenu();
      if (name) line.who = name; else delete line.who;
      chip.textContent = line.who || '+';
      chip.classList.toggle('named', !!line.who);
      await putMeeting(meeting);
    };
    menu = el('span', { className: 'who-menu' });
    menu.onclick = (e) => e.stopPropagation();   // a line underneath would start playing
    for (const n of knownNames()) menu.append(el('button', { textContent: n, onclick: () => set(n) }));
    menu.append(el('button', {
      textContent: 'New name…', onclick: () => {
        const n = (prompt('Speaker name') || '').trim();
        if (n) { rememberName(n); set(n); }
      },
    }));
    if (line.who) menu.append(el('button', { textContent: 'No name', onclick: () => set(null) }));
    chip.after(menu);
  }

  async function copyForSummary(meeting, button) {
    const text = 'Summarise this meeting transcript. Give me: a short overview, the decisions made, action items with owners, and open questions. '
      + 'The transcript was machine-made, so expect some wrong words. '
      + ((meeting.transcript || []).some((l) => l.who) ? 'Only some lines carry a speaker name; do not guess the rest.' : 'It has no speaker names.') + '\n\n'
      + 'Meeting: ' + meeting.title + '\n\n' + transcriptText(meeting);
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = 'Copied. Paste into Claude';
    } catch (e) {
      download(new Blob([text], { type: 'text/plain' }), safeName(meeting.title) + '-for-summary.txt');
    }
    setTimeout(() => { button.textContent = 'Copy for summary'; }, 4000);
  }

  // ---------- list ----------
  async function render() {
    const meetings = (await allMeetings()).sort((a, b) => b.startedAt - a.startedAt);
    const list = $('list');
    list.textContent = '';
    $('empty').hidden = meetings.length > 0;
    for (const m of meetings) {
      if (rec && rec.meeting.id === m.id) continue;
      const n = notes[m.id];
      const status = el('p', { className: 'status' + (n && n.isError ? ' error' : ''), textContent: n ? n.text : '' });
      const playBtn = el('button', { className: 'play', textContent: playing && playing.id === m.id ? 'Pause' : 'Play', onclick: () => play(m) });
      const hasText = m.transcript && m.transcript.length;
      const buttons = el('div', { className: 'row' },
        playBtn,
        el('button', { textContent: hasText ? 'Transcribe again' : 'Transcribe', disabled: busy, onclick: () => { if (!hasText || confirm('Start over? This replaces the whole transcript and removes names you added.')) transcribe(m); } }),
        el('button', {
          textContent: 'Save audio', onclick: async () => {
            const parts = await partBlobs(m);
            const ext = m.mime.indexOf('mp4') >= 0 ? '.m4a' : '.webm';
            parts.forEach((b, i) => download(b, safeName(m.title) + (parts.length > 1 ? '-part' + (i + 1) : '') + ext));
          },
        }),
        el('button', {
          textContent: 'Rename', onclick: async () => {
            const t = prompt('Name this meeting', m.title);
            if (t && t.trim()) { m.title = t.trim(); await putMeeting(m); render(); }
          },
        }),
        el('button', {
          textContent: 'Delete', onclick: async () => {
            if (confirm('Delete "' + m.title + '" and its transcript? This cannot be undone.')) { await deleteMeeting(m.id); render(); }
          },
        }));
      const card = el('div', { className: 'card' },
        el('h3', { textContent: m.title }),
        el('p', { className: 'meta', textContent: clock(m.durationMs) + (m.mode === 'online' ? ' · online' : ' · in person') }),
        buttons, status);
      card.dataset.id = m.id;
      if (!n && m.transcript && !m.transcript.length) status.textContent = 'No speech was found in this recording.';
      if (hasText) {
        const copyBtn = el('button', { textContent: 'Copy for summary', onclick: () => copyForSummary(m, copyBtn) });
        card.append(el('div', { className: 'row', style: 'margin-top:10px' },
          copyBtn,
          el('button', { textContent: 'Save transcript', onclick: () => download(new Blob([m.title + '\n\n' + transcriptText(m)], { type: 'text/plain' }), safeName(m.title) + '.txt') }),
          el('button', {
            textContent: onlyAsks.has(m.id) ? 'Show every line' : 'Only requests and to-dos', onclick: (e) => {
              const on = box.classList.toggle('only-asks');
              if (on) onlyAsks.add(m.id); else onlyAsks.delete(m.id);
              e.target.textContent = on ? 'Show every line' : 'Only requests and to-dos';
            },
          }),
          el('span', { className: 'note', textContent: 'Marked lines look like a request or a promise. Tap a line to hear it, then + to name who said it.' })));
        // Say plainly how much of the recording the text covers.
        const lines = m.transcript, holes = gaps(m), missing = holes.filter((g) => !g.checked);
        const cover = el('div', { className: 'cover' },
          el('p', { textContent: 'Transcript covers ' + clock(lines[0].t * 1000) + ' to ' + clock(lines[lines.length - 1].t * 1000) + ' of ' + clock(m.durationMs) + '.' }));
        for (const g of holes) {
          cover.append(el('p', { className: g.checked ? '' : 'error', textContent: (g.checked ? 'No speech found: ' : 'Not transcribed: ') + clock(g.from * 1000) + ' to ' + clock(g.to * 1000) + '.' }));
        }
        if (missing.length) cover.append(el('button', { textContent: 'Transcribe the missing parts', disabled: busy, onclick: () => transcribe(m, true) }));
        const unclear = unclearStarts(m);
        if (unclear.length) {
          const p = el('p', { textContent: 'Could not make out the sound here, so listen instead: ' });
          for (const t of unclear) p.append(el('button', { className: 'jump', textContent: clock(t * 1000), onclick: () => play(m, t) }));
          cover.append(p);
        }
        card.append(cover);
        const badLines = unclearLines(m);
        const box = el('div', { className: 'transcript' + (onlyAsks.has(m.id) ? ' only-asks' : '') });
        for (const l of m.transcript) {
          const line = el('p', { title: 'Play from here', onclick: () => {
            box.querySelectorAll('.now').forEach((n) => n.classList.remove('now'));
            line.classList.add('now');
            play(m, l.t);
          } }, el('time', { textContent: clock(l.t * 1000) }));
          if (badLines.has(box.children.length)) line.classList.add('unclear');
          else if (looksLikeAsk(l.text)) line.classList.add('ask');
          const chip = el('button', { className: 'who' + (l.who ? ' named' : ''), textContent: l.who || '+', title: 'Who said this?' });
          chip.onclick = (e) => { e.stopPropagation(); chooseSpeaker(chip, m, l); };
          line.append(chip, l.text);
          box.append(line);
        }
        card.append(box);
      }
      list.append(card);
    }
  }

  // ---------- start-up ----------
  async function init() {
    // A recording cut short (closed tab, dead battery) keeps everything saved up to that point.
    for (const m of await allMeetings()) {
      if (m.status === 'recording') {
        const chunks = await chunksOf(m.id);
        const last = m.partStarts.length - 1;
        const inLast = chunks.filter((c) => c.part === last).length;
        m.durationMs = (m.partStarts[last] || 0) + inLast * SLICE_MS;
        m.status = 'saved';
        await putMeeting(m);
      }
    }
    const canShare = !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia);
    $('btn-online').hidden = !canShare;
    $('online-note').hidden = canShare;
    $('me').value = localStorage.getItem('mr-me') || '';
    $('me').onchange = () => localStorage.setItem('mr-me', $('me').value.trim());
    for (const id of ['language', 'model']) {
      const saved = localStorage.getItem('mr-' + id);
      if (saved !== null && [...$(id).options].some((o) => o.value === saved)) $(id).value = saved;
      else if (id === 'model') $(id).value = 'Xenova/whisper-base';
      $(id).onchange = () => localStorage.setItem('mr-' + id, $(id).value);
    }
    $('btn-room').onclick = () => start('room');
    $('btn-online').onclick = () => start('online');
    $('btn-stop').onclick = stop;
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => { });
    render();
  }
  init();
})();
