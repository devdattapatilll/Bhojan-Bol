import { mountRegister } from './register.js';

const STORAGE_KEY = 'bhojan_bol_entries_v1';

async function request(path, options) {
  const response = await fetch(path, {cache: 'no-store', ...options});
  if (!response.ok) throw new Error('Request failed: ' + response.status);
  return response;
}

function readAllLocalEntries() {
  try {
    const all = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    return Array.isArray(all) ? all : [];
  } catch {
    return [];
  }
}

function writeLocalEntries(entries) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Ignore storage quota errors in restricted browsing modes.
  }
}

async function detectBackend() {
  try {
    const res = await fetch('/api/recent?limit=3', {cache: 'no-store'});
    if (!res.ok) return null;
    const type = res.headers.get('content-type') || '';
    if (!type.includes('application/json')) return null;
    await res.json();
    return true;
  } catch {
    return null;
  }
}

(async () => {
  const hasBackend = await detectBackend();
  const root = document.querySelector('.bb-shell');

  if (hasBackend) {
    mountRegister(root, {
      recent: async () => (await request('/api/recent?limit=3')).json(),
      save: async entry => (await request('/api/entries', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(entry)
      })).json(),
      remove: async id => (await request(`/api/entries/${encodeURIComponent(id)}`, {
        method: 'DELETE'
      })).json(),
      stt: async (blob, ext, lang, signal) => {
        const form = new FormData();
        form.append('file', blob, 'observation' + (ext || '.webm'));
        form.append('lang', lang || 'auto');
        return (await request('/api/stt', {method: 'POST', body: form, signal})).json();
      },
      tts: async (text, lang, signal) => {
        const response = await request('/api/tts', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({text, lang: lang || 'auto'}),
          signal
        });
        return response.blob();
      }
    });
    return;
  }

  // Static hosting mode (e.g. GitHub Pages): browser storage + Web Speech API
  mountRegister(root, {
    recent: async () => readAllLocalEntries().slice(0, 3),
    save: async entry => {
      const list = readAllLocalEntries();
      const existing = list.find(item => item.id === entry.id);
      if (existing) return existing;
      const saved = {id: entry.id, text: entry.text.trim(), created: new Date().toISOString()};
      list.unshift(saved);
      writeLocalEntries(list);
      return saved;
    },
    remove: async id => {
      const next = readAllLocalEntries().filter(item => item.id !== id);
      writeLocalEntries(next);
      return {deleted: id};
    }
  });
})();
