export function mountRegister(root, db) {
  const ui = Object.fromEntries([...root.querySelectorAll('[data-ui]')].map(node => [node.dataset.ui, node]));
  const recognitionClass = window.SpeechRecognition || window.webkitSpeechRecognition;
  const speech = window.speechSynthesis;
  const timeZone = 'Asia/Kolkata';
  const dateText = new Intl.DateTimeFormat('hi-IN', {timeZone, dateStyle:'full'});
  const timeText = new Intl.DateTimeFormat('hi-IN', {timeZone, timeStyle:'short'});
  let pending = null;
  let mode = 'observe';
  let running = null;
  let generation = 0;
  let busy = false;
  let disposed = false;
  let refreshId = 0;
  let reading = null;
  const sayStatus = message => { if (!disposed) ui.status.textContent = message; };
  let voices = speech?.getVoices() || [];
  const loadVoices = () => { voices = speech?.getVoices() || []; };
  speech?.addEventListener('voiceschanged', loadVoices);

  function render() {
    ui.draftBox.hidden = !pending;
    ui.draft.textContent = pending?.text || '';
    ui.actions.hidden = !pending || busy;
    ui.talk.disabled = busy || !recognitionClass;
    ui.read.disabled = busy;
  }

  function stopAudio() {
    generation++;
    if (running) {
      const old = running;
      running = null;
      old.abort();
    }
    speech?.cancel();
    reading = null;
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

  function speak(message, next) {
    stopAudio();
    const stamp = generation;
    loadVoices();
    const voice = voices.find(v => /^hi([-_]|$)/i.test(v.lang));
    if (!speech || !voice) {
      sayStatus('हिंदी आवाज़ उपलब्ध नहीं है। डिवाइस में हिंदी आवाज़ सक्षम करें।');
      return;
    }
    const utterance = new SpeechSynthesisUtterance(message);
    reading = utterance;
    utterance.lang = 'hi-IN';
    utterance.voice = voice;
    sayStatus('सुनिए…');
    utterance.onend = () => {
      if (stamp !== generation || disposed) return;
      reading = null;
      sayStatus('माइक तैयार है');
      if (next) next();
    };
    utterance.onerror = () => {
      if (stamp === generation) sayStatus('आवाज़ सुनाने में समस्या। फिर कोशिश करें।');
    };
    speech.speak(reading);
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
    const command = words.trim().replace(/[।.!?,]/g,'').replace(/\s+/g,' ');
    if (pending && command === 'रद्द करो') return cancel();
    if (mode === 'confirm') {
      if (command === 'दर्ज करो') return confirm();
      if (['बदलें','बदले','बदलो'].includes(command)) return replace();
      speak('मसौदा अभी दर्ज नहीं हुआ। दर्ज करो, बदलें या रद्द करो कहें।', listen);
      return;
    }
    if (!pending && command === 'आज की टिप्पणी सुनाओ') return retrieve();
    if (!words.trim() || words.length > 2000) {
      sayStatus('कृपया छोटी और स्पष्ट टिप्पणी बोलें।');
      return;
    }
    pending = {id:pending?.id || crypto.randomUUID(), text:words.trim()};
    mode = 'confirm';
    render();
    speak(pending.text + '। दर्ज करो, बदलें या रद्द करो कहें।', listen);
  }

  function listen() {
    if (!recognitionClass || busy || disposed) return;
    stopAudio();
    const stamp = generation;
    const rec = new recognitionClass();
    running = rec;
    rec.lang = 'hi-IN';
    rec.interimResults = false;
    rec.continuous = false;
    let words = '';
    let failed = false;
    rec.onstart = () => {
      if (stamp !== generation) return;
      ui.talkLabel.textContent = 'सुनना रोकें';
      sayStatus(mode === 'confirm' ? 'दर्ज करो, बदलें या रद्द करो कहें।' : 'सुन रहे हैं…');
    };
    rec.onresult = e => { words = e.results[e.resultIndex][0].transcript; };
    rec.onerror = e => {
      failed = true;
      if (stamp !== generation) return;
      sayStatus(e.error === 'not-allowed' ? 'माइक की अनुमति दें और फिर बोलें।' :
        e.error === 'network' ? 'आवाज़ पहचानने के लिए इंटरनेट जाँचें।' :
        'आवाज़ नहीं मिली। माइक दबाकर फिर बोलें।');
    };
    rec.onend = () => {
      if (stamp !== generation || disposed) return;
      running = null;
      ui.talkLabel.textContent = 'बोलना शुरू करें';
      if (!failed && words) handleWords(words);
      else if (!failed) sayStatus('कोई शब्द नहीं मिला। फिर बोलें।');
    };
    try { rec.start(); }
    catch {
      running = null;
      sayStatus('माइक शुरू नहीं हुआ। अनुमति जाँचें।');
    }
  }

  ui.talk.onclick = () => { if (running) running.stop(); else listen(); };
  ui.read.onclick = retrieve;
  ui.save.onclick = confirm;
  ui.cancel.onclick = cancel;
  ui.change.onclick = replace;
  if (!recognitionClass) sayStatus('इस ब्राउज़र में आवाज़ की पहचान उपलब्ध नहीं है। Chrome में खोलें।');
  refresh().catch(() => sayStatus('रजिस्टर खुल नहीं पाया।'));
  render();
  return () => {
    disposed = true;
    stopAudio();
    speech?.removeEventListener('voiceschanged', loadVoices);
  };
}