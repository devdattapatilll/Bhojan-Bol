import { mountRegister } from './register.js';

async function request(path, options) {
  const response = await fetch(path, {cache: 'no-store', ...options});
  if (!response.ok) throw new Error('Request failed: ' + response.status);
  return response;
}

mountRegister(document.querySelector('.bb-shell'), {
  today: async () => (await request('/api/today')).json(),
  save: async entry => (await request('/api/entries', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(entry)
  })).json(),
  voiceInfo: async () => (await request('/api/voice-info')).json(),
  stt: async (blob, ext, signal) => {
    const form = new FormData();
    form.append('file', blob, 'observation' + (ext || '.webm'));
    return (await request('/api/stt', {method: 'POST', body: form, signal})).json();
  },
  tts: async (text, signal) => {
    const response = await request('/api/tts', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({text}),
      signal
    });
    return response.blob();
  }
});
