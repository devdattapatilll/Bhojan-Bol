const SILENCE_MS = 1600;
const NO_SPEECH_MS = 6500;
const MAX_RECORD_MS = 25000;
const VOICE_THRESHOLD = 0.018;

function pickAudioMime() {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/mp4'
  ];
  return candidates.find(type => MediaRecorder.isTypeSupported(type)) || '';
}

function extFromMime(mime) {
  if (mime.includes('ogg')) return '.ogg';
  if (mime.includes('mp4')) return '.mp4';
  return '.webm';
}

export function mountRegister(root, db) {
  const ui = Object.fromEntries([...root.querySelectorAll('[data-ui]')].map(node => [node.dataset.ui, node]));
  const recognitionClass = window.SpeechRecognition || window.webkitSpeechRecognition;
  const canRecord = Boolean(navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined' && db.stt);
  const speech = window.speechSynthesis;
  const timeZone = 'Asia/Kolkata';
  const dateText = new Intl.DateTimeFormat('hi-IN', {timeZone, dateStyle: 'full'});
  const timeText = new Intl.DateTimeFormat('hi-IN', {timeZone, timeStyle: 'short'});

  let pending = null;
  let mode = 'observe';
  let activeStop = null;
  let audioAbort = null;
  let audioPlayer = null;
  let audioObjectUrl = null;
  let generation = 0;
  let busy = false;
  let disposed = false;
  let refreshId = 0;

  const sayStatus = message => { if (!disposed) ui.status.textContent = message; };
  let voices = speech?.getVoices() || [];
  const loadVoices = () => { voices = speech?.getVoices() || []; };
  speech?.addEventListener('voiceschanged', loadVoices);

  function setCaptureState(state) {
    if (!ui.capture) return;
    ui.capture.classList.toggle('is-listening', state === 'listening');
    ui.capture.classList.toggle('is-speaking', state === 'speaking');
  }

  function render() {
    ui.draftBox.hidden = !pending;
    ui.draft.textContent = pending?.text || '';
    ui.actions.hidden = !pending || busy;
    ui.talk.disabled = busy || (!canRecord && !recognitionClass);
    ui.read.disabled = busy;
  }

  function releasePlayer() {
    if (audioAbort) {
      audioAbort.abort();
      audioAbort = null;
    }
    if (audioPlayer) {
      audioPlayer.pause();
      audioPlayer.src = '';
      audioPlayer = null;
    }
    if (audioObjectUrl) {
      URL.revokeObjectURL(audioObjectUrl);
      audioObjectUrl = null;
    }
  }

  function stopAudio() {
    generation++;
    if (activeStop) {
      const stop = activeStop;
      activeStop = null;
      stop(true);
    }
    releasePlayer();
    speech?.cancel();
    setCaptureState('');
    ui.talkLabel.textContent = 'बोलना शुरू करें';
  }

  async function refresh() {
    const request = ++refreshId;
    const entries = await db.today();
    if (disposed || request !== refreshId) return entries;
    ui.date.textContent = dateText.format(new Date());
    ui.entries.replaceChildren();
    if (!entries.length) {
      const p = document.createElement('p');
      p.className = 'empty';
      p.textContent = 'आज की पहली टिप्पणी यहाँ दिखाई देगी।';
      ui.entries.append(p);
    }
    for (const entry of entries) {
      const row = document.createElement('article');
      const t = document.createElement('time');
      t.dateTime = entry.created;
      t.textContent = timeText.format(new Date(entry.created));
      const note = document.createElement('p');
      note.textContent = entry.text;
      row.append(t, note);
      ui.entries.append(row);
    }
    return entries;
  }

  function speakWithBrowser(message, stamp, next) {
    loadVoices();
    const voice = voices.find(v => /^hi([-_]|$)/i.test(v.lang));
    if (!speech || !voice) {
      setCaptureState('');
      sayStatus('हिंदी आवाज़ उपलब्ध नहीं है। इंटरनेट या डिवाइस हिंदी आवाज़ जाँचें।');
      return;
    }
    const utterance = new SpeechSynthesisUtterance(message);
    utterance.lang = 'hi-IN';
    utterance.voice = voice;
    setCaptureState('speaking');
    sayStatus('सुनिए…');
    utterance.onend = () => {
      if (stamp !== generation || disposed) return;
      setCaptureState('');
      sayStatus('माइक तैयार है');
      if (next) next();
    };
    utterance.onerror = () => {
      if (stamp !== generation) return;
      setCaptureState('');
      sayStatus('आवाज़ सुनाने में समस्या। फिर कोशिश करें।');
    };
    speech.speak(utterance);
  }

  async function speak(message, next) {
    stopAudio();
    const stamp = generation;
    if (!db.tts) {
      speakWithBrowser(message, stamp, next);
      return;
    }

    const controller = new AbortController();
    audioAbort = controller;
    setCaptureState('speaking');
    sayStatus('सुनिए…');

    try {
      const blob = await db.tts(message, controller.signal);
      if (stamp !== generation || disposed) return;
      audioAbort = null;
      const url = URL.createObjectURL(blob);
      audioObjectUrl = url;
      const player = new Audio(url);
      audioPlayer = player;
      player.onended = () => {
        if (stamp !== generation || disposed) return;
        releasePlayer();
        setCaptureState('');
        sayStatus('माइक तैयार है');
        if (next) next();
      };
      player.onerror = () => {
        if (stamp !== generation || disposed) return;
        releasePlayer();
        speakWithBrowser(message, stamp, next);
      };
      await player.play();
    } catch (err) {
      if (err?.name === 'AbortError' || stamp !== generation || disposed) return;
      releasePlayer();
      speakWithBrowser(message, stamp, next);
    }
  }

  async function retrieve() {
    if (busy || pending) {
      sayStatus('पहले मसौदा दर्ज या रद्द करें।');
      return;
    }
    stopAudio();
    const stamp = generation;
    try {
      const entries = await refresh();
      if (stamp !== generation || disposed) return;
      speak(entries.length ? 'आज की आखिरी टिप्पणी। ' + entries[0].text : 'आज कोई टिप्पणी दर्ज नहीं है।');
    } catch {
      sayStatus('रजिस्टर खुल नहीं पाया। फिर कोशिश करें।');
    }
  }

  async function confirm() {
    if (!pending || busy || mode !== 'confirm') return;
    stopAudio();
    busy = true;
    render();
    try {
      await db.save(pending);
    } catch {
      busy = false;
      render();
      sayStatus('दर्ज होने की पुष्टि नहीं मिली। उसी मसौदे को दोबारा दर्ज करें।');
      return;
    }
    pending = null;
    mode = 'observe';
    busy = false;
    if (disposed) return;
    render();
    try {
      await refresh();
      if (!disposed) speak('टिप्पणी दर्ज हो गई।');
    } catch {
      sayStatus('टिप्पणी दर्ज हुई। सूची देखने के लिए पृष्ठ फिर खोलें।');
    }
  }

  function cancel() {
    if (busy) return;
    pending = null;
    mode = 'observe';
    render();
    speak('मसौदा रद्द हुआ।');
  }

  function replace() {
    if (!pending || busy) return;
    mode = 'replace';
    speak('पूरी नई टिप्पणी बोलें।', listen);
  }

  function handleWords(words) {
    const command = words.trim().replace(/[।.!?,—-]+/g, '').replace(/\s+/g, ' ');
    if (pending && command === 'रद्द करो') return cancel();
    if (mode === 'confirm') {
      if (command === 'दर्ज करो') return confirm();
      if (['बदलें', 'बदले', 'बदलो'].includes(command)) return replace();
      speak('मसौदा अभी दर्ज नहीं हुआ। दर्ज करो, बदलें या रद्द करो कहें।', listen);
      return;
    }
    if (!pending && command === 'आज की टिप्पणी सुनाओ') return retrieve();
    if (!words.trim() || words.length > 2000) {
      sayStatus('कृपया छोटी और स्पष्ट टिप्पणी बोलें।');
      return;
    }
    pending = {id: pending?.id || crypto.randomUUID(), text: words.trim()};
    mode = 'confirm';
    render();
    speak(pending.text + '। दर्ज करो, बदलें या रद्द करो कहें।', listen);
  }

  function listenWithBrowser() {
    if (!recognitionClass || busy || disposed) return;
    stopAudio();
    const stamp = generation;
    const rec = new recognitionClass();
    activeStop = () => rec.abort();
    rec.lang = 'hi-IN';
    rec.interimResults = false;
    rec.continuous = false;
    let words = '';
    let failed = false;
    rec.onstart = () => {
      if (stamp !== generation) return;
      setCaptureState('listening');
      ui.talkLabel.textContent = 'सुनना रोकें';
      sayStatus(mode === 'confirm' ? 'दर्ज करो, बदलें या रद्द करो कहें।' : 'सुन रहे हैं…');
    };
    rec.onresult = e => { words = e.results[e.resultIndex][0].transcript; };
    rec.onerror = e => {
      failed = true;
      if (stamp !== generation) return;
      setCaptureState('');
      sayStatus(e.error === 'not-allowed' ? 'माइक की अनुमति दें और फिर बोलें।' :
        e.error === 'network' ? 'आवाज़ पहचानने के लिए इंटरनेट जाँचें।' :
        'आवाज़ नहीं मिली। माइक दबाकर फिर बोलें।');
    };
    rec.onend = () => {
      if (stamp !== generation || disposed) return;
      activeStop = null;
      setCaptureState('');
      ui.talkLabel.textContent = 'बोलना शुरू करें';
      if (!failed && words) handleWords(words);
      else if (!failed) sayStatus('कोई शब्द नहीं मिला। फिर बोलें।');
    };
    try { rec.start(); }
    catch {
      activeStop = null;
      setCaptureState('');
      sayStatus('माइक शुरू नहीं हुआ। अनुमति जाँचें।');
    }
  }

  async function listenWithBackend() {
    stopAudio();
    const stamp = generation;
    let stream = null;
    let audioCtx = null;
    let rafId = 0;
    let maxTimer = 0;
    let aborted = false;
    let heardSpeech = false;
    const chunks = [];

    try {
      stream = await navigator.mediaDevices.getUserMedia({audio: true});
    } catch (err) {
      if (stamp !== generation || disposed) return;
      if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
        sayStatus('माइक की अनुमति दें और फिर बोलें।');
        return;
      }
      if (recognitionClass) return listenWithBrowser();
      sayStatus('माइक शुरू नहीं हुआ। अनुमति जाँचें।');
      return;
    }

    if (stamp !== generation || disposed) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }

    const mimeType = pickAudioMime();
    const recorder = mimeType ? new MediaRecorder(stream, {mimeType}) : new MediaRecorder(stream);
    const ext = extFromMime(recorder.mimeType || mimeType);

    const cleanupAudio = () => {
      cancelAnimationFrame(rafId);
      clearTimeout(maxTimer);
      stream?.getTracks().forEach(track => track.stop());
      audioCtx?.close().catch(() => {});
      audioCtx = null;
    };

    const finishRecording = cancelRun => {
      if (cancelRun) aborted = true;
      if (recorder.state === 'recording') recorder.stop();
      else cleanupAudio();
    };

    activeStop = finishRecording;
    recorder.ondataavailable = event => {
      if (event.data?.size) chunks.push(event.data);
    };

    recorder.onstop = async () => {
      cleanupAudio();
      if (aborted || stamp !== generation || disposed) return;
      activeStop = null;
      setCaptureState('');
      ui.talkLabel.textContent = 'बोलना शुरू करें';

      const blob = new Blob(chunks, {type: recorder.mimeType || 'audio/webm'});
      if (!blob.size || (!heardSpeech && blob.size < 1500)) {
        sayStatus('कोई शब्द नहीं मिला। फिर बोलें।');
        return;
      }

      const sttAbort = new AbortController();
      activeStop = cancelRun => {
        sttAbort.abort();
        if (!cancelRun) {
          activeStop = null;
          sayStatus('माइक तैयार है');
        }
      };
      sayStatus('आवाज़ समझी जा रही है…');
      try {
        const result = await db.stt(blob, ext, sttAbort.signal);
        if (stamp !== generation || disposed) return;
        activeStop = null;
        if (result?.text?.trim()) handleWords(result.text);
        else sayStatus('कोई शब्द नहीं मिला। फिर बोलें।');
      } catch (err) {
        if (err?.name === 'AbortError' || stamp !== generation || disposed) return;
        activeStop = null;
        sayStatus('आवाज़ पहचान में समस्या आई। फिर बोलें।');
      }
    };

    const startTime = performance.now();
    let lastSpeechAt = startTime;
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (AudioContextClass) {
      try {
        audioCtx = new AudioContextClass();
        const source = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 1024;
        source.connect(analyser);
        const samples = new Float32Array(analyser.fftSize);
        const monitor = () => {
          if (aborted || recorder.state !== 'recording' || stamp !== generation) return;
          analyser.getFloatTimeDomainData(samples);
          let sum = 0;
          for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
          const rms = Math.sqrt(sum / samples.length);
          const now = performance.now();
          if (rms > VOICE_THRESHOLD) {
            heardSpeech = true;
            lastSpeechAt = now;
          }
          if (heardSpeech && now - lastSpeechAt > SILENCE_MS) {
            finishRecording(false);
            return;
          }
          if (!heardSpeech && now - startTime > NO_SPEECH_MS) {
            finishRecording(false);
            return;
          }
          rafId = requestAnimationFrame(monitor);
        };
        rafId = requestAnimationFrame(monitor);
      } catch {
        // Silence monitoring is optional; user can still click stop or hit max timeout.
      }
    }

    maxTimer = setTimeout(() => finishRecording(false), MAX_RECORD_MS);
    setCaptureState('listening');
    ui.talkLabel.textContent = 'सुनना रोकें';
    sayStatus(mode === 'confirm' ? 'दर्ज करो, बदलें या रद्द करो कहें।' : 'सुन रहे हैं…');
    recorder.start(250);
  }

  function listen() {
    if (busy || disposed) return;
    if (canRecord) listenWithBackend();
    else listenWithBrowser();
  }

  ui.talk.onclick = () => {
    if (activeStop) activeStop(false);
    else listen();
  };
  ui.read.onclick = retrieve;
  ui.save.onclick = confirm;
  ui.cancel.onclick = cancel;
  ui.change.onclick = replace;

  if (!canRecord && !recognitionClass) {
    sayStatus('इस ब्राउज़र में आवाज़ रिकॉर्डिंग उपलब्ध नहीं है। Chrome में खोलें।');
  }
  db.voiceInfo?.().then(info => {
    if (!disposed && ui.voiceBadge && info?.stt_model && info?.tts_voice) {
      ui.voiceBadge.textContent = `${info.tts_voice.replace('edge-tts (', '').replace(')', '')} · ${info.stt_model.replace('faster-whisper (', 'Whisper ').replace(')', '')}`;
    }
  }).catch(() => {});

  refresh().catch(() => sayStatus('रजिस्टर खुल नहीं पाया।'));
  render();

  return () => {
    disposed = true;
    stopAudio();
    speech?.removeEventListener('voiceschanged', loadVoices);
  };
}
