import { mountRegister } from './register.js';

async function request(path, options) {
  const response = await fetch(path, {cache: 'no-store', ...options});
  if (!response.ok) throw new Error('Request failed: ' + response.status);
  return response.json();
}

mountRegister(document.querySelector('.bb-shell'), {
  today: () => request('/api/today'),
  save: entry => request('/api/entries', {
    method:'POST', headers:{'Content-Type':'application/json'},
    body: JSON.stringify(entry)
  })
});
