const SILENCE_MS = 850;
const NO_SPEECH_MS = 6000;
const MAX_RECORD_MS = 45000;
const VOICE_THRESHOLD = 0.018;
const LANG_KEY = 'bhojan_bol_lang';

const STRINGS = {
  en: {
    eyebrow: 'VOICE REGISTER',
    tagline: 'Hindi & English Voice Register.',
    heading: 'Voice Entry',
    sub: 'Tap and speak naturally in Hindi or English.',
    historyTitle: 'Recent History',
    emptyHistory: 'No voice comments yet.',
    start: 'Start Speaking',
    stop: 'Stop',
    readLatest: 'Read Latest',
    ready: 'Ready',
    listening: 'Listening…',
    confirmListening: 'Say save, edit, or cancel…',
    processing: 'Transcribing…',
    speaking: 'Speaking…',
    save: 'Save',
    edit: 'Edit',
    cancel: 'Cancel',
    deleteAria: 'Delete entry',
    noSpeech: 'No speech detected. Try again.',
    micBlocked: 'Allow microphone access and try again.',
    micMissing: 'Voice recording is unavailable in this browser.',
    networkErr: 'Connection issue while recognizing speech.',
    sttErr: 'Could not transcribe audio. Try again.',
    ttsMissing: 'Hindi/English voice is unavailable in this browser.',
    savedPrompt: 'Saved.',
    cancelledPrompt: 'Cancelled.',
    replacePrompt: 'Speak the updated entry.',
    emptyLatest: 'No entries recorded yet.',
    latestPrefix: 'Latest entry. ',
    confirmPrompt: text => `${text}. Say save, edit, or cancel.`,
    deletedPrompt: text => `Deleted ${text}.`,
    deleteNotFound: 'No matching entry found to delete.',
    finishDraftFirst: 'Please save or cancel the current draft first.',
    saveFailed: 'Could not save. Try again.',
    loadFailed: 'Could not load entries.',
    tooLong: 'Please keep the entry concise.'
  },
  hi: {
    eyebrow: 'स्वर रजिस्टर',
    tagline: 'हिंदी और अंग्रेज़ी स्वर रजिस्टर।',
    heading: 'बोलकर दर्ज करें',
    sub: 'माइक दबाएँ और हिंदी या अंग्रेज़ी में बोलें।',
    historyTitle: 'हाल के 3 संदेश',
    emptyHistory: 'अभी कोई आवाज़ टिप्पणी नहीं है।',
    start: 'बोलना शुरू करें',
    stop: 'रोकें',
    readLatest: 'आखिरी सुनें',
    ready: 'तैयार है',
    listening: 'सुन रहे हैं…',
    confirmListening: 'दर्ज करें, बदलें या रद्द करें बोलें…',
    processing: 'समझ रहे हैं…',
    speaking: 'सुनिए…',
    save: 'दर्ज करें',
    edit: 'बदलें',
    cancel: 'रद्द करें',
    deleteAria: 'प्रविष्टि हटाएँ',
    noSpeech: 'कोई शब्द नहीं मिला। फिर बोलें।',
    micBlocked: 'माइक की अनुमति दें और फिर बोलें।',
    micMissing: 'इस ब्राउज़र में आवाज़ रिकॉर्डिंग उपलब्ध नहीं है।',
    networkErr: 'आवाज़ पहचानने में नेटवर्क समस्या आई।',
    sttErr: 'आवाज़ पहचान नहीं हो सकी। फिर बोलें।',
    ttsMissing: 'इस ब्राउज़र में हिंदी/अंग्रेज़ी आवाज़ उपलब्ध नहीं है।',
    savedPrompt: 'दर्ज हो गया।',
    cancelledPrompt: 'रद्द किया गया।',
    replacePrompt: 'नया वाक्य बोलें।',
    emptyLatest: 'अभी कोई प्रविष्टि दर्ज नहीं है।',
    latestPrefix: 'आखिरी प्रविष्टि। ',
    confirmPrompt: text => `${text}। दर्ज करें, बदलें या रद्द करें कहें।`,
    deletedPrompt: text => `हटाया गया: ${text}`,
    deleteNotFound: 'हटाने के लिए ऐसी कोई प्रविष्टि नहीं मिली।',
    finishDraftFirst: 'पहले मौजूदा मसौदा दर्ज या रद्द करें।',
    saveFailed: 'दर्ज नहीं हो पाया। फिर कोशिश करें।',
    loadFailed: 'प्रविष्टियाँ लोड नहीं हो सकीं।',
    tooLong: 'कृपया थोड़ा छोटा वाक्य बोलें।'
  }
};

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

function normalizePhrase(raw) {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[।.!?,;:"'“”‘’—-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hasDevanagari(text) {
  return /[\u0900-\u097F]/.test(text);
}

/**
 * Classify natural-language Hindi/English/Hinglish utterances across active,
 * passive, SVO, and colloquial phrasings without blocking normal entries.
 */
function parseIntent(rawText, mode) {
  const cleaned = rawText.trim();
  const norm = normalizePhrase(cleaned);
  const wordCount = norm ? norm.split(' ').length : 0;

  if (mode === 'confirm') {
    if (/^(cancel|discard|drop|abort|never\s*mind|nevermind|clear|no|nope|nahi|nahin|mat|radd|रद्द|कैंसल|छोड़ो|नहीं|मत)(\s+(it|this|that|karo|kar|do|करो|कर|दो))?$/i.test(norm)
      || (wordCount <= 4 && /\b(cancel|discard|never\s*mind|radd|रद्द|कैंसल|छोड़ो|मत\s*लिखो)\b/i.test(norm))) {
      return {type: 'cancel'};
    }
    if (/^(change|edit|replace|modify|update|redo|correct|fix|badlo|badlen|badal|बदल|बदलें|बदलो|सुधार|सुधारो|दोबारा|फिर\s*से)(\s+(it|this|that|karo|kar|do|करो|कर|दो))?$/i.test(norm)
      || (wordCount <= 5 && /\b(change|edit|replace|redo|badlo|badlen|बदलें|बदलो|सुधारो|फिर से)\b/i.test(norm))) {
      return {type: 'edit'};
    }
    if (/^(save|confirm|register|yes|yeah|yep|ok|okay|done|keep|add|log|enter|submit|darj|haan|han|theek|thik|pakka|दर्ज|सेव|हाँ|हां|ठीक|पक्का|लिख\s*लो|डाल\s*दो)(\s+(it|this|that|entry|karo|kar|do|hai|किया|करो|कर|दो|है))?$/i.test(norm)
      || (wordCount <= 5 && /\b(confirm|save\s*it|yes\s*save|darj\s*karo|दर्ज\s*करो|दर्ज\s*करें|सेव\s*करो)\b/i.test(norm))) {
      return {type: 'confirm'};
    }
  }

  if (mode === 'observe') {
    if (/^(read|play|speak|tell|show|sunao|padho|सुनाओ|पढ़ो)\b.*\b(last|latest|recent|tippani|entry|note|आखिरी|अंतिम|पिछली|टिप्पणी)\b/i.test(norm)
      || /^(aaj ki tippani sunao|aakhri sunao|latest entry|read latest|read last|आज की टिप्पणी सुनाओ|आखिरी प्रविष्टि सुनाओ|आखिरी सुनाओ)$/i.test(norm)) {
      return {type: 'read_latest'};
    }

    const deleteMatch = cleaned.match(/^(?:please\s+)?(?:delete|remove|erase|undo|डिलीट(?:\s+करो|\s+करें)?|मिटा(?:ओ|एं| दो)?|हटा(?:ओ|एं| दो)?)\s+(.+)$/i);
    if (deleteMatch) {
      return {type: 'delete_entry', target: deleteMatch[1].trim()};
    }
    if (/^(?:delete|remove|erase|undo|डिलीट|मिटाओ|हटाओ)(?:\s+(?:last|latest|entry|note|that|it|karo|आखिरी|अंतिम|प्रविष्टि))?$/i.test(norm)) {
      return {type: 'delete_entry', target: 'last'};
    }
    if (/\b(delete|remove|erase)\s+(the\s+)?(last|latest|previous|recent)\s+(entry|note|record|one)\b/i.test(norm)
      || /(आखिरी|पिछली)\s+(प्रविष्टि|एंट्री|टिप्पणी)\s+(हटाओ|मिटाओ|डिलीट)/i.test(norm)) {
      return {type: 'delete_entry', target: 'last'};
    }

    const directSave = cleaned.match(/^(?:please\s+)?(?:save|confirm|register|log|add|record|note|दर्ज(?:\s+करो|\s+करें)?|सेव(?:\s+करो|\s+करें)?|लिखो(?:\s+कि)?)\s+(?:that\s+|this\s+|entry\s+|कि\s+)?(.+)$/i);
    if (directSave && directSave[1].trim().length >= 3) {
      const body = directSave[1].trim();
      const autoSave = /^(save|confirm|दर्ज|सेव)/i.test(cleaned);
      return {type: 'entry', text: body, autoSave};
    }
  }

  return {type: 'entry', text: cleaned, autoSave: false};
}

function findMatchingEntry(entries, target) {
  if (!entries.length) return null;
  const normTarget = normalizePhrase(target);
  if (!normTarget || /\b(last|latest|recent|previous|newest|one|entry|note|record|आखिरी|अंतिम|पिछली|प्रविष्टि|एंट्री)\b/i.test(normTarget)) {
    const stripped = normTarget
      .replace(/\b(the|last|latest|recent|previous|entry|note|record|about|for|from|karo|wali|wala|को|की|का|वाली|वाला|प्रविष्टि|एंट्री|आखिरी|अंतिम)\b/gi, ' ')
      .trim();
    if (!stripped) return entries[0];
  }
  const tokens = normTarget
    .split(' ')
    .filter(w => w.length >= 2 && !['the', 'entry', 'note', 'about', 'for', 'with', 'last', 'wali', 'karo', 'की', 'को', 'का', 'वाली'].includes(w));
  if (!tokens.length) return entries[0];

  let best = null;
  let bestScore = 0;
  for (const entry of entries) {
    const haystack = normalizePhrase(entry.text);
    let score = 0;
    for (const token of tokens) {
      if (haystack.includes(token)) score++;
    }
    if (score > bestScore) {
      bestScore = score;
      best = entry;
    }
  }
  return bestScore > 0 ? best : null;
}

export function mountRegister(root, db) {
  const ui = Object.fromEntries([...root.querySelectorAll('[data-ui]')].map(node => [node.dataset.ui, node]));
  const i18nNodes = [...root.querySelectorAll('[data-i18n]')];
  const langButtons = [...root.querySelectorAll('[data-lang]')];
  const recognitionClass = window.SpeechRecognition || window.webkitSpeechRecognition;
  const canRecord = Boolean(navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined' && db.stt);
  const speech = window.speechSynthesis;
  const timeZone = 'Asia/Kolkata';

  let lang = localStorage.getItem(LANG_KEY) === 'hi' ? 'hi' : 'en';
  let latestEntries = [];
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
  let isListening = false;

  const t = () => STRINGS[lang];
  const sayStatus = message => { if (!disposed) ui.status.textContent = message; };
  let voices = speech?.getVoices() || [];
  const loadVoices = () => { voices = speech?.getVoices() || []; };
  speech?.addEventListener('voiceschanged', loadVoices);

  function formatDateLine() {
    const locale = lang === 'hi' ? 'hi-IN' : 'en-IN';
    ui.date.textContent = new Intl.DateTimeFormat(locale, {timeZone, dateStyle: 'full'}).format(new Date());
  }

  function formatEntryTimestamp(iso) {
    const locale = lang === 'hi' ? 'hi-IN' : 'en-IN';
    return new Intl.DateTimeFormat(locale, {
      timeZone,
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit'
    }).format(new Date(iso));
  }

  function applyLanguage(nextLang) {
    lang = nextLang === 'hi' ? 'hi' : 'en';
    localStorage.setItem(LANG_KEY, lang);
    document.documentElement.lang = lang;
    const dict = t();
    for (const node of i18nNodes) {
      const key = node.dataset.i18n;
      if (dict[key]) node.textContent = dict[key];
    }
    if (ui.brandMain && ui.brandAccent) {
      ui.brandMain.textContent = lang === 'hi' ? 'भोजन' : 'Bhojan';
      ui.brandAccent.textContent = lang === 'hi' ? 'बोल' : 'Bol';
    }
    ui.talkLabel.textContent = isListening ? dict.stop : dict.start;
    if (ui.readLabel) ui.readLabel.textContent = dict.readLatest;
    ui.save.textContent = dict.save;
    ui.change.textContent = dict.edit;
    ui.cancel.textContent = dict.cancel;
    for (const btn of langButtons) {
      btn.classList.toggle('is-active', btn.dataset.lang === lang);
    }
    formatDateLine();
    renderEntries(latestEntries);
    if (!isListening && !busy) sayStatus(dict.ready);
  }

  function setCaptureState(state) {
    isListening = state === 'listening';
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

  function renderEntries(entries) {
    ui.entries.replaceChildren();
    const topThree = entries.slice(0, 3);
    if (!topThree.length) {
      const empty = document.createElement('p');
      empty.className = 'empty-history';
      empty.textContent = t().emptyHistory;
      ui.entries.append(empty);
      return;
    }

    for (const entry of topThree) {
      const row = document.createElement('article');
      const body = document.createElement('div');
      body.className = 'entry-body';
      const timeEl = document.createElement('time');
      timeEl.dateTime = entry.created;
      timeEl.textContent = formatEntryTimestamp(entry.created);
      const note = document.createElement('p');
      note.textContent = entry.text;
      body.append(timeEl, note);

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'del-btn';
      del.textContent = '×';
      del.setAttribute('aria-label', t().deleteAria);
      del.onclick = () => removeEntry(entry.id);

      row.append(body, del);
      ui.entries.append(row);
    }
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
    ui.talkLabel.textContent = t().start;
  }

  async function refresh() {
    const request = ++refreshId;
    const entries = await db.recent();
    if (disposed || request !== refreshId) return entries;
    latestEntries = entries.slice(0, 3);
    formatDateLine();
    renderEntries(latestEntries);
    return latestEntries;
  }

  function pickSingleVoice(wantHindi) {
    loadVoices();
    const femaleHint = /(swara|heera|neerja|kalpana|zira|samantha|aria|jenny|female|google हिन्दी|google uk english female)/i;
    const maleHint = /(david|mark|ravi|hemant|madhur|prabhat|george|daniel|guy|\bmale\b)/i;
    const langVoices = voices.filter(v => (wantHindi ? /^hi([-_]|$)/i : /^en([-_]|$)/i).test(v.lang));
    const preferredFemale =
      langVoices.find(v => femaleHint.test(v.name)) ||
      voices.find(v => femaleHint.test(v.name) && /^(hi|en)/i.test(v.lang)) ||
      langVoices.find(v => !maleHint.test(v.name)) ||
      voices.find(v => /^(hi|en)/i.test(v.lang) && !maleHint.test(v.name)) ||
      langVoices[0] ||
      voices[0];
    return preferredFemale || null;
  }

  function speakWithBrowser(message, stamp, next) {
    const wantHindi = hasDevanagari(message) || lang === 'hi';
    const voice = pickSingleVoice(wantHindi);
    if (!speech || (!voice && !voices.length)) {
      setCaptureState('');
      sayStatus(t().ttsMissing);
      if (next) next();
      return;
    }
    const utterance = new SpeechSynthesisUtterance(message);
    utterance.lang = voice?.lang || (wantHindi ? 'hi-IN' : 'en-IN');
    if (voice) utterance.voice = voice;
    setCaptureState('speaking');
    sayStatus(t().speaking);
    utterance.onend = () => {
      if (stamp !== generation || disposed) return;
      setCaptureState('');
      sayStatus(t().ready);
      if (next) next();
    };
    utterance.onerror = () => {
      if (stamp !== generation) return;
      setCaptureState('');
      sayStatus(t().ready);
    };
    speech.speak(utterance);
  }

  async function speak(message, next) {
    stopAudio();
    const stamp = generation;
    const phraseLang = hasDevanagari(message) ? 'hi' : lang;
    if (!db.tts) {
      speakWithBrowser(message, stamp, next);
      return;
    }

    const controller = new AbortController();
    audioAbort = controller;
    setCaptureState('speaking');
    sayStatus(t().speaking);

    try {
      const blob = await db.tts(message, phraseLang, controller.signal);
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
        sayStatus(t().ready);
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
      sayStatus(t().finishDraftFirst);
      return;
    }
    stopAudio();
    const stamp = generation;
    try {
      const entries = await refresh();
      if (stamp !== generation || disposed) return;
      speak(entries.length ? t().latestPrefix + entries[0].text : t().emptyLatest);
    } catch {
      sayStatus(t().loadFailed);
    }
  }

  async function removeEntry(id, announce = false) {
    if (busy || !db.remove) return;
    const target = latestEntries.find(item => item.id === id);
    stopAudio();
    busy = true;
    render();
    try {
      await db.remove(id);
      await refresh();
      busy = false;
      render();
      if (announce && target && !disposed) {
        speak(t().deletedPrompt(target.text));
      } else {
        sayStatus(t().ready);
      }
    } catch {
      busy = false;
      render();
      sayStatus(t().loadFailed);
    }
  }

  async function confirm() {
    if (!pending || busy) return;
    stopAudio();
    busy = true;
    render();
    try {
      await db.save(pending);
    } catch {
      busy = false;
      render();
      sayStatus(t().saveFailed);
      return;
    }
    pending = null;
    mode = 'observe';
    busy = false;
    if (disposed) return;
    render();
    try {
      await refresh();
      if (!disposed) speak(t().savedPrompt);
    } catch {
      sayStatus(t().loadFailed);
    }
  }

  function cancel() {
    if (busy) return;
    pending = null;
    mode = 'observe';
    render();
    speak(t().cancelledPrompt);
  }

  function replace() {
    if (!pending || busy) return;
    mode = 'replace';
    speak(t().replacePrompt, listen);
  }

  function handleWords(words) {
    const cleaned = words.trim();
    if (!cleaned || cleaned.length > 2000) {
      sayStatus(t().tooLong);
      return;
    }

    const intent = parseIntent(cleaned, mode);
    if (intent.type === 'cancel') return cancel();
    if (intent.type === 'confirm') return confirm();
    if (intent.type === 'edit') return replace();
    if (intent.type === 'read_latest') return retrieve();

    if (intent.type === 'delete_entry') {
      const match = findMatchingEntry(latestEntries, intent.target);
      if (!match) {
        speak(t().deleteNotFound);
        return;
      }
      return removeEntry(match.id, true);
    }

    pending = {id: pending?.id || crypto.randomUUID(), text: intent.text};
    if (intent.autoSave) {
      return confirm();
    }
    mode = 'confirm';
    render();
    speak(t().confirmPrompt(pending.text), listen);
  }

  function listenWithBrowser() {
    if (!recognitionClass || busy || disposed) return;
    stopAudio();
    const stamp = generation;
    const rec = new recognitionClass();
    let silenceTimer = 0;
    let finalText = '';
    let latestInterim = '';
    let failed = false;
    let manualCancel = false;

    const finishBrowser = () => {
      clearTimeout(silenceTimer);
      try { rec.stop(); } catch {}
    };

    activeStop = cancelRun => {
      clearTimeout(silenceTimer);
      if (cancelRun) {
        manualCancel = true;
        try { rec.abort(); } catch {}
      } else {
        finishBrowser();
      }
    };

    rec.lang = lang === 'hi' ? 'hi-IN' : 'en-IN';
    rec.interimResults = true;
    rec.continuous = true;

    rec.onstart = () => {
      if (stamp !== generation) return;
      setCaptureState('listening');
      ui.talkLabel.textContent = t().stop;
      sayStatus(mode === 'confirm' ? t().confirmListening : t().listening);
    };
    rec.onresult = e => {
      if (stamp !== generation || manualCancel) return;
      let builtFinal = '';
      let builtInterim = '';
      for (let i = 0; i < e.results.length; i++) {
        const piece = e.results[i][0]?.transcript || '';
        if (e.results[i].isFinal) builtFinal += piece + ' ';
        else builtInterim += piece;
      }
      finalText = builtFinal.trim();
      latestInterim = builtInterim.trim();
      const preview = (finalText + ' ' + latestInterim).trim();
      if (preview) sayStatus(preview);
      clearTimeout(silenceTimer);
      silenceTimer = setTimeout(finishBrowser, 950);
    };
    rec.onerror = e => {
      clearTimeout(silenceTimer);
      if (manualCancel || stamp !== generation) return;
      if ((e.error === 'network' || e.error === 'service-not-allowed') && canRecord) {
        failed = true;
        activeStop = null;
        listenWithBackend();
        return;
      }
      failed = true;
      setCaptureState('');
      sayStatus(e.error === 'not-allowed' ? t().micBlocked : t().noSpeech);
    };
    rec.onend = () => {
      clearTimeout(silenceTimer);
      if (manualCancel || stamp !== generation || disposed) return;
      activeStop = null;
      setCaptureState('');
      ui.talkLabel.textContent = t().start;
      const words = (finalText + ' ' + latestInterim).trim();
      if (!failed && words) handleWords(words);
      else if (!failed) sayStatus(t().noSpeech);
    };
    try { rec.start(); }
    catch {
      activeStop = null;
      setCaptureState('');
      if (canRecord) listenWithBackend();
      else sayStatus(t().micBlocked);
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
        sayStatus(t().micBlocked);
        return;
      }
      if (recognitionClass) return listenWithBrowser();
      sayStatus(t().micBlocked);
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
      ui.talkLabel.textContent = t().start;

      const blob = new Blob(chunks, {type: recorder.mimeType || 'audio/webm'});
      if (!blob.size || (!heardSpeech && blob.size < 1200)) {
        sayStatus(t().noSpeech);
        return;
      }

      const sttAbort = new AbortController();
      activeStop = cancelRun => {
        sttAbort.abort();
        if (!cancelRun) {
          activeStop = null;
          sayStatus(t().ready);
        }
      };
      sayStatus(t().processing);
      try {
        const result = await db.stt(blob, ext, lang, sttAbort.signal);
        if (stamp !== generation || disposed) return;
        activeStop = null;
        if (result?.text?.trim()) handleWords(result.text);
        else sayStatus(t().noSpeech);
      } catch (err) {
        if (err?.name === 'AbortError' || stamp !== generation || disposed) return;
        activeStop = null;
        sayStatus(t().sttErr);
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
        // Silence monitoring is optional; user can click stop or hit max timeout.
      }
    }

    maxTimer = setTimeout(() => finishRecording(false), MAX_RECORD_MS);
    setCaptureState('listening');
    ui.talkLabel.textContent = t().stop;
    sayStatus(mode === 'confirm' ? t().confirmListening : t().listening);
    recorder.start(200);
  }

  function listen() {
    if (busy || disposed) return;
    if (recognitionClass) listenWithBrowser();
    else if (canRecord) listenWithBackend();
  }

  for (const btn of langButtons) {
    btn.onclick = () => applyLanguage(btn.dataset.lang);
  }

  ui.talk.onclick = () => {
    if (activeStop) activeStop(false);
    else listen();
  };
  ui.read.onclick = retrieve;
  ui.save.onclick = confirm;
  ui.cancel.onclick = cancel;
  ui.change.onclick = replace;

  applyLanguage(lang);
  if (!canRecord && !recognitionClass) sayStatus(t().micMissing);

  refresh().catch(() => sayStatus(t().loadFailed));
  render();

  return () => {
    disposed = true;
    stopAudio();
    speech?.removeEventListener('voiceschanged', loadVoices);
  };
}
