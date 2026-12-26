// Contato Hostil — service worker: rede primeiro (sempre a versão mais nova), cache como reserva para jogar offline.
// Arquivos do jogo entram no cache conforme são baixados na 1ª partida (17 MB: não baixa tudo de uma vez).
const CACHE = 'contato-hostil-v2';
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(['./', './index.html', './manifest.webmanifest', './celular.js']))); });
self.addEventListener('activate', e => e.waitUntil((async () => {
  // só os caches antigos DESTE jogo: no github.io todos os apps dividem o mesmo domínio e a mesma lista de caches
  for (const k of await caches.keys()) if (k.startsWith('contato-hostil-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin) return; // multijogador e fontes externas passam direto
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    try {
      const res = await fetch(r);
      if (res.ok && res.type === 'basic') c.put(r, res.clone());
      return res;
    } catch (err) {
      return (await c.match(r)) || (await c.match(r, { ignoreSearch: true })) || (r.mode === 'navigate' ? c.match('./index.html') : Response.error());
    }
  })());
});
