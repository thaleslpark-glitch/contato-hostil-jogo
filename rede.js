// Contato Hostil · rede: salas e conexão direta entre os jogadores (WebRTC), sem conta e sem biblioteca externa.
//
// Como os jogadores se acham: servidores públicos e gratuitos de mensagens (MQTT) carregam só a lista de salas e o
// "aperto de mão". Esse aperto de mão (que contém o endereço de rede de cada um) vai criptografado de ponta a ponta
// (ECDH P-256 + AES-GCM). Depois disso a partida corre direto de um PC para o outro.
//
// Forma: estrela. Quem cria a sala é o anfitrião; cada convidado se liga só a ele, e ele repassa o que for preciso.

export const VERSAO_REDE = 2; // muda quando as mensagens mudam: versões diferentes não entram na mesma sala
const RAIZ = 'contato-hostil-pico7/v' + VERSAO_REDE + '/';
const Q = new URLSearchParams(location.search);
const LOCAL = Q.get('sinal') === 'local'; // testes: duas abas do mesmo navegador, sem internet
const SERVIDORES = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt', 'wss://test.mosquitto.org:8081/mqtt'];
const GELO = LOCAL ? [] : [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
const enc = new TextEncoder(), dec = new TextDecoder();

export function idNovo(n = 10) { const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', b = crypto.getRandomValues(new Uint8Array(n)); let s = ''; for (const x of b) s += A[x % A.length]; return s; }
export const limpo = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]/g, '').trim().slice(0, n);

// ---------- cliente MQTT 3.1.1 mínimo (QoS 0) sobre WebSocket
function mqtt(url, aoLigar, aoMsg) {
  let ws, vivo = true, pronto = false, ping = 0, pid = 1, espera = 2000, buf = new Uint8Array(0);
  const str = s => { const b = enc.encode(s); return [b.length >> 8, b.length & 255, ...b]; };
  const manda = (tipo, corpo) => { const t = [tipo]; let n = corpo.length; do { let d = n % 128; n = n / 128 | 0; if (n) d |= 128; t.push(d); } while (n); const o = new Uint8Array(t.length + corpo.length); o.set(t); o.set(corpo, t.length); ws.send(o); };
  const le = () => { for (;;) {
    if (buf.length < 2) return; let n = 0, k = 1, i = 1; for (;;) { if (i >= buf.length) return; const d = buf[i++]; n += (d & 127) * k; k *= 128; if (!(d & 128)) break; if (i > 5) { ws.close(); return; } }
    if (n > 65536) { ws.close(); return; } if (buf.length < i + n) return;
    const tipo = buf[0] >> 4, c = buf.subarray(i, i + n); buf = buf.slice(i + n);
    if (tipo === 2) { if (c[1] === 0) { pronto = true; espera = 2000; aoLigar(); } else ws.close(); }
    else if (tipo === 3) { const l = c[0] << 8 | c[1]; aoMsg(dec.decode(c.subarray(2, 2 + l)), dec.decode(c.subarray(2 + l))); } } };
  const liga = () => { if (!vivo) return; pronto = false; buf = new Uint8Array(0);
    try { ws = new WebSocket(url, 'mqtt'); } catch (e) { return; } ws.binaryType = 'arraybuffer';
    ws.onopen = () => manda(0x10, [...str('MQTT'), 4, 2, 0, 40, ...str('ch' + idNovo(14))]);
    ws.onmessage = e => { const n = new Uint8Array(e.data), o = new Uint8Array(buf.length + n.length); o.set(buf); o.set(n, buf.length); buf = o; le(); };
    ws.onclose = () => { pronto = false; if (vivo) { setTimeout(liga, espera); espera = Math.min(30000, espera * 2); } };
    ws.onerror = () => { }; };
  liga(); ping = setInterval(() => { if (pronto) try { manda(0xC0, []); } catch (e) { } }, 25000);
  return { get pronto() { return pronto; },
    assina(t) { if (pronto) { pid = pid % 65000 + 1; manda(0x82, [pid >> 8, pid & 255, ...str(t), 0]); } },
    larga(t) { if (pronto) { pid = pid % 65000 + 1; manda(0xA2, [pid >> 8, pid & 255, ...str(t)]); } },
    publica(t, txt) { if (pronto) manda(0x30, [...str(t), ...enc.encode(txt)]); },
    fecha() { vivo = false; clearInterval(ping); try { ws.close(); } catch (e) { } } };
}
// quadro de avisos: todos os servidores ao mesmo tempo (um fora do ar não derruba a sala); mensagem repetida é descartada
function quadro(aoEstado) {
  const temas = new Map(), vistos = new Set(); let fechado = false;
  const entrega = (t, txt) => { if (fechado || txt.length > 40000) return; let m; try { m = JSON.parse(txt); } catch (e) { return; } if (!m || typeof m !== 'object' || !m.i || vistos.has(m.i)) return;
    vistos.add(m.i); if (vistos.size > 3000) vistos.delete(vistos.values().next().value); const f = temas.get(t); if (f) f(m.m); };
  let bc, cs = [];
  if (LOCAL) { bc = new BroadcastChannel('ch-sinal'); bc.onmessage = e => entrega(e.data[0], e.data[1]); setTimeout(() => aoEstado(1), 0); }
  else cs = SERVIDORES.map(u => { const c = mqtt(u, () => { for (const t of temas.keys()) c.assina(RAIZ + t); aoEstado(cs.filter(x => x.pronto).length || 1); }, (t, x) => entrega(t.slice(RAIZ.length), x)); return c; });
  return { assina(t, f) { temas.set(t, f); for (const c of cs) c.assina(RAIZ + t); }, larga(t) { temas.delete(t); for (const c of cs) c.larga(RAIZ + t); },
    publica(t, m) { const x = JSON.stringify({ i: idNovo(12), m }); if (bc) bc.postMessage([t, x]); for (const c of cs) c.publica(RAIZ + t, x); },
    get ligado() { return LOCAL || cs.some(c => c.pronto); }, fecha() { fechado = true; if (bc) bc.close(); for (const c of cs) c.fecha(); } };
}
// ---------- cripto do aperto de mão
const b64 = u => btoa(String.fromCharCode(...new Uint8Array(u))), deb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const CURVA = { name: 'ECDH', namedCurve: 'P-256' };
async function parNovo() { const k = await crypto.subtle.generateKey(CURVA, false, ['deriveKey']); return { k, pub: b64(await crypto.subtle.exportKey('raw', k.publicKey)) }; }
async function chave(par, pub) { return crypto.subtle.deriveKey({ name: 'ECDH', public: await crypto.subtle.importKey('raw', deb64(pub), CURVA, false, []) }, par.k.privateKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']); }
async function fecha(k, o) { const iv = crypto.getRandomValues(new Uint8Array(12)); return { v: b64(iv), c: b64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, enc.encode(JSON.stringify(o)))) }; }
async function abre(k, m) { return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: deb64(m.v) }, k, deb64(m.c)))); }
// ---------- ligação direta: canal 'ev' (chega sempre e em ordem) e canal 'st' (rápido, pode perder)
function ligacao(aoAbrir, aoMsg, aoCair) {
  const pc = new RTCPeerConnection({ iceServers: GELO }); let morto = false, aberto = false, sumiu = 0;
  const ev = pc.createDataChannel('ev', { negotiated: true, id: 1 }), st = pc.createDataChannel('st', { negotiated: true, id: 2, ordered: false, maxRetransmits: 0 });
  const L = { pc, ping: 0, get aberto() { return aberto && !morto; },
    ev(o) { if (ev.readyState === 'open') try { ev.send(JSON.stringify(o)); } catch (e) { } },
    st(o) { if (st.readyState === 'open' && st.bufferedAmount < 60000) try { st.send(JSON.stringify(o)); } catch (e) { } },
    fim() { if (morto) return; morto = true; clearTimeout(sumiu); try { pc.close(); } catch (e) { } } };
  const cai = () => { if (morto) return; L.fim(); aoCair(L); };
  const ok = () => { if (!aberto && ev.readyState === 'open' && st.readyState === 'open') { aberto = true; aoAbrir(L); } };
  ev.onopen = st.onopen = ok; ev.onclose = cai;
  ev.onmessage = st.onmessage = e => { if (morto || typeof e.data !== 'string' || e.data.length > 200000) return; let o; try { o = JSON.parse(e.data); } catch (x) { return; } if (o && typeof o === 'object') aoMsg(L, o); };
  pc.onconnectionstatechange = () => { const s = pc.connectionState; clearTimeout(sumiu); if (s === 'failed') cai(); else if (s === 'disconnected') sumiu = setTimeout(cai, 12000); }; // queda curta: espera voltar sozinha
  return L;
}
const candidatos = pc => new Promise(r => { if (pc.iceGatheringState === 'complete') return r(); const t = setTimeout(r, 3000); pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); r(); } }; });

export const VEIC_REDE = ['tank', 'corisco', 'bigfoot', 'hover', 'heli', 'jet', 'drone'];
// ---------- salas
// R.on*: avisos para a tela e para o jogo. R.sala = { id, nome, modo, missao, max, jog: [{ id, nick, eq, veic, pronto, ping, dono }] }
export const R = { sala: null, dono: false, eu: null, salas: new Map(), servidores: 0, jogando: false,
  aoLista() { }, aoSala() { }, aoConversa() { }, aoFim() { }, aoJogo() { }, aoSair() { }, aoServidor() { } };
let Qd = null, par = null, relogio = 0, host = null, tentativa = 0; const conv = new Map(); // conv: id do convidado -> { L, k, resp }
export const suportado = () => !!(window.RTCPeerConnection && window.isSecureContext && crypto.subtle);
function quadroLigado() { if (!Qd) Qd = quadro(n => { R.servidores = n; R.aoServidor(n); }); return Qd; }
function anotaSala(a) { // aviso de sala vindo de fora: só entra o que tem a forma certa
  if (!a || typeof a !== 'object' || !/^[A-Z2-9]{5}$/.test(a.id) || typeof a.pk !== 'string' || a.pk.length > 120) return null;
  return { id: a.id, pk: a.pk, nome: limpo(a.nome, 28) || 'Sala', dono: limpo(a.dono, 16) || '?', modo: ['coop', 'moba', 'moba4'].includes(a.modo) ? a.modo : 'coop', missao: limpo(a.missao, 8), mapa: limpo(a.mapa, 12), n: Math.min(4, +a.n || 1), max: +a.max === 4 ? 4 : 2, jogando: !!a.jogando, t: Date.now() };
}
export function abreLista() {
  quadroLigado().assina('salas', a => { if (a && a.fim && typeof a.id === 'string') { R.salas.delete(a.id); R.aoLista(); return; } const s = anotaSala(a); if (!s || (R.salas.size > 200 && !R.salas.has(s.id))) return; R.salas.set(s.id, s); R.aoLista(); });
  clearInterval(abreLista.t); abreLista.t = setInterval(() => { let m = false; for (const [k, s] of R.salas) if (Date.now() - s.t > 14000) { R.salas.delete(k); m = true; } if (m) R.aoLista(); }, 2000);
}
export function fechaLista() { clearInterval(abreLista.t); if (Qd) Qd.larga('salas'); R.salas.clear(); }
export function desliga() { fechaLista(); if (Qd) Qd.fecha(); Qd = null; R.servidores = 0; }
const jogador = (id, nick, dono) => ({ id, nick: limpo(nick, 16) || 'Jogador', eq: 'A', veic: 'tank', pronto: !!dono, ping: 0, dono: !!dono });
const resumo = () => { const s = R.sala; return { id: s.id, pk: par.pub, nome: s.nome, dono: s.jog[0].nick, modo: s.modo, missao: s.missao, mapa: s.mapa, n: s.jog.length, max: s.max, jogando: R.jogando }; };
function anuncia() { if (!R.sala || !R.dono) return; const a = resumo(); Qd.publica('r/' + a.id, a); if (R.sala.publica) Qd.publica('salas', a); }
export function espalha() { if (R.dono && R.sala) { for (const c of conv.values()) if (c.dentro) c.L.ev({ k: 'sala', s: R.sala }); R.aoSala(); } }
export async function criaSala({ nick, nome, modo, missao, max, publica }) {
  await saiSala(); par = await parNovo(); quadroLigado();
  R.dono = true; R.jogando = false; R.eu = 'H' + idNovo(7);
  R.sala = { id: idNovo(5), nome: limpo(nome, 28) || 'Sala de ' + (limpo(nick, 16) || 'Jogador'), modo, missao, mapa: 'serra', clima: '', veics: VEIC_REDE.slice(), max, publica: !!publica, jog: [jogador(R.eu, nick, true)] };
  Qd.assina('s/' + R.sala.id, m => pedido(m).catch(() => { }));
  anuncia(); clearInterval(relogio); relogio = setInterval(() => { anuncia(); bate(); }, 4000); setTimeout(anuncia, 1500);
  R.aoSala(); return R.sala;
}
// convidado bateu na porta: confere, responde cifrado e espera a ligação direta abrir
async function pedido(m) {
  if (!R.sala || !R.dono || !m || !/^[A-Z2-9]{8}$/.test(m.de) || typeof m.pk !== 'string') return;
  const volta = 'p/' + m.de, velho = conv.get(m.de);
  if (velho) { if (velho.resp) Qd.publica(volta, velho.resp); return; } // pedido repetido: manda a mesma resposta
  if (conv.size >= 12) return;
  const c = { id: m.de, L: null, resp: null, dentro: false }; conv.set(m.de, c); let k, o;
  try { k = await chave(par, m.pk); o = await abre(k, m); } catch (e) { conv.delete(m.de); return; }
  const nega = async txt => { c.resp = await fecha(k, { nao: txt }); Qd.publica(volta, c.resp); setTimeout(() => conv.delete(m.de), 8000); };
  if (o.v !== VERSAO_REDE) return nega('Versões diferentes do jogo: os dois devem recarregar a página (Ctrl+F5).');
  if (R.jogando) return nega('A partida desta sala já começou.');
  if (R.sala.jog.length >= R.sala.max) return nega('A sala está cheia.');
  c.L = ligacao(() => { // abriu
    if (!R.sala || R.jogando || R.sala.jog.length >= R.sala.max) { c.L.ev({ k: 'fora', txt: 'A sala encheu ou a partida já começou.' }); setTimeout(() => c.L.fim(), 500); conv.delete(m.de); return; }
    c.dentro = true; const nicks = R.sala.jog.map(j => j.nick); let n = limpo(o.nick, 14) || 'Jogador', base = n, q = 2; while (nicks.includes(n)) n = base + ' ' + q++;
    const novo = jogador(m.de, n); if (!R.sala.veics.includes(novo.veic)) novo.veic = R.sala.veics[0]; R.sala.jog.push(novo); espalha(); anuncia(); diz('', n + ' entrou na sala.');
  }, (L, x) => doConvidado(c, x), () => tira(m.de, 'caiu'));
  setTimeout(() => { if (!c.dentro && conv.get(m.de) === c) { c.L.fim(); conv.delete(m.de); } }, 30000);
  await c.L.pc.setRemoteDescription(o.of); await c.L.pc.setLocalDescription(await c.L.pc.createAnswer()); await candidatos(c.L.pc);
  c.resp = await fecha(k, { an: { type: c.L.pc.localDescription.type, sdp: c.L.pc.localDescription.sdp } }); Qd.publica(volta, c.resp);
}
function tira(id, como) {
  const c = conv.get(id); conv.delete(id); if (c && c.L) c.L.fim(); if (!R.sala) return;
  const i = R.sala.jog.findIndex(j => j.id === id); if (i < 0) return; const [j] = R.sala.jog.splice(i, 1);
  diz('', j.nick + (como === 'caiu' ? ' perdeu a conexão.' : como === 'fora' ? ' foi retirado da sala.' : ' saiu.')); espalha(); anuncia(); R.aoSair(id, j.nick);
}
export function expulsa(id) { const c = conv.get(id); if (!R.dono || !c) return; c.L.ev({ k: 'fora', txt: 'O dono da sala retirou você.' }); setTimeout(() => tira(id, 'fora'), 300); }
function ajusta(j, x) { // escolha do jogador na sala de espera (vale para o convidado e para o dono)
  if (VEIC_REDE.includes(x.veic) && R.sala.veics.includes(x.veic)) j.veic = x.veic;
  if (x.eq === 'A' || (x.eq === 'B' && !j.dono && R.sala.modo === 'moba')) j.eq = x.eq; // o dono fica sempre na A: é o PC dele que roda a partida
  if (typeof x.pronto === 'boolean' && !j.dono) j.pronto = x.pronto;
}
function doConvidado(c, x) {
  const j = R.sala && R.sala.jog.find(q => q.id === c.id); if (!j) return;
  if (x.k === 'pong') { c.L.ping = j.ping = Math.max(0, Math.round(performance.now() - x.t)) || 0; return; }
  if (x.k === 'eu') { if (!R.jogando) { ajusta(j, x); espalha(); } return; }
  if (x.k === 'fala') { const n = performance.now(); if (n - (c.fala || 0) < 400) return; c.fala = n; diz(j.nick, limpo(x.txt, 160)); return; }
  if (x.k === 'tchau') { tira(c.id, 'saiu'); return; }
  R.aoJogo(c.id, x);
}
function bate() { const t = performance.now(); for (const c of conv.values()) if (c.dentro) c.L.ev({ k: 'ping', t }); if (!R.jogando) espalha(); }
function diz(de, txt) { if (!txt) return; for (const c of conv.values()) if (c.dentro) c.L.ev({ k: 'fala', de, txt }); R.aoConversa(de, txt); }
export function fala(txt) { txt = limpo(txt, 160); if (!txt || !R.sala) return; if (R.dono) diz(R.sala.jog[0].nick, txt); else if (host) host.ev({ k: 'fala', txt }); }
export function escolhe(x) { if (!R.sala) return; if (R.dono) { ajusta(R.sala.jog[0], x); espalha(); } else if (host) host.ev({ k: 'eu', ...x }); }
export function mudaSala(x) { if (!R.dono || !R.sala || R.jogando) return; Object.assign(R.sala, x); if (R.sala.modo !== 'moba') for (const j of R.sala.jog) j.eq = 'A'; for (const j of R.sala.jog) { if (!j.dono) j.pronto = false; if (!R.sala.veics.includes(j.veic)) j.veic = R.sala.veics[0]; } espalha(); anuncia(); }
export function partida(on) { R.jogando = on; if (R.dono) { for (const j of R.sala ? R.sala.jog : []) if (!j.dono) j.pronto = false; anuncia(); } }

// entrar por código (a lista usa o mesmo caminho): espera o anúncio da sala, manda a oferta cifrada e aguarda a resposta
export async function entraSala(codigo, nick, aviso = () => { }) {
  codigo = String(codigo || '').toUpperCase().replace(/[^A-Z2-9]/g, ''); if (codigo.length !== 5) throw new Error('O código da sala tem 5 letras ou números.');
  await saiSala(); const tk = ++tentativa; quadroLigado(); const cancelado = () => tk !== tentativa;
  const espera = (ms, txt, f) => new Promise((ok, no) => { const t = setTimeout(() => no(new Error(txt)), ms); f(v => { clearTimeout(t); ok(v); }, e => { clearTimeout(t); no(e); }); });
  let s = R.salas.get(codigo);
  try {
    if (!s) { aviso('Procurando a sala ' + codigo + '…'); s = await espera(20000, 'Não achei a sala ' + codigo + '. Confira o código e se o dono está com a sala aberta.', ok => Qd.assina('r/' + codigo, a => { const q = anotaSala(a); if (q && q.id === codigo) ok(q); })); }
    if (cancelado()) throw new Error('Cancelado.');
    aviso('Conectando direto com ' + s.dono + '…');
    const meu = idNovo(8), p = await parNovo(), k = await chave(p, s.pk);
    const L = await espera(35000, 'Não consegui a conexão direta com ' + s.dono + '. Algumas redes (4G/5G e certos provedores) bloqueiam esse tipo de ligação.', (ok, no) => {
      const l = ligacao(ok, (x, m) => doDono(m), () => { if (host === l) { const txt = 'A conexão com o dono da sala caiu.'; largaTudo(); R.aoFim(txt); } else no(new Error('A conexão direta falhou.')); });
      entraSala.l = l; let on = false;
      Qd.assina('p/' + meu, async m => { if (on || !m || !m.c) return; let o; try { o = await abre(k, m); } catch (e) { return; } if (o.nao) return no(new Error(limpo(o.nao, 120))); if (o.an && !on) { on = true; try { await l.pc.setRemoteDescription(o.an); } catch (e) { no(e); } } });
      (async () => { await l.pc.setLocalDescription(await l.pc.createOffer()); await candidatos(l.pc); const d = l.pc.localDescription, ped = { de: meu, pk: p.pub, ...await fecha(k, { v: VERSAO_REDE, nick: limpo(nick, 16), of: { type: d.type, sdp: d.sdp } }) };
        for (let i = 0; i < 6 && !on && !cancelado() && !l.aberto; i++) { Qd.publica('s/' + codigo, ped); await new Promise(r => setTimeout(r, 4000)); } })().catch(no);
    });
    if (cancelado()) { L.fim(); throw new Error('Cancelado.'); }
    host = L; R.dono = false; R.jogando = false; R.eu = meu; Qd.larga('p/' + meu); if (!R.sala) R.sala = { id: codigo, nome: s.nome, modo: s.modo, missao: s.missao, max: s.max, jog: [] }; R.aoSala(); return R.sala;
  } catch (e) { if (entraSala.l && entraSala.l !== host) entraSala.l.fim(); throw e; } finally { if (Qd) Qd.larga('r/' + codigo); }
}
function doDono(x) {
  if (x.k === 'ping') { host && host.ev({ k: 'pong', t: x.t }); return; }
  if (x.k === 'sala') { if (x.s && Array.isArray(x.s.jog)) { R.sala = x.s; R.aoSala(); } return; }
  if (x.k === 'fala') { R.aoConversa(limpo(x.de, 16), limpo(x.txt, 160)); return; }
  if (x.k === 'fora') { const t = limpo(x.txt, 120) || 'Você saiu da sala.'; largaTudo(); R.aoFim(t); return; }
  R.aoJogo('H', x);
}
function largaTudo() { tentativa++; clearInterval(relogio); if (host) { const h = host; host = null; h.fim(); } for (const c of conv.values()) if (c.L) c.L.fim(); conv.clear(); if (Qd && R.sala && R.dono) Qd.larga('s/' + R.sala.id); R.sala = null; R.dono = false; R.jogando = false; }
export async function saiSala() {
  tentativa++; if (!R.sala) return;
  if (R.dono) { Qd && Qd.publica('salas', { id: R.sala.id, fim: 1 }); for (const c of conv.values()) if (c.dentro) c.L.ev({ k: 'fora', txt: 'O dono fechou a sala.' }); } else if (host) host.ev({ k: 'tchau' });
  const c = [...conv.values()].map(x => x.L).filter(Boolean), h = host; host = null; conv.clear(); const id = R.sala.id, d = R.dono; clearInterval(relogio); R.sala = null; R.dono = false; R.jogando = false; if (d && Qd) Qd.larga('s/' + id);
  await new Promise(r => setTimeout(r, 150)); for (const l of c) l.fim(); if (h) h.fim();
}
addEventListener('pagehide', () => { if (R.sala) saiSala(); });
// ---------- mensagens da partida. Dono: para todos (menos 'menos') ou só para um; convidado: sempre para o dono
export function manda(o, rapido, so, menos) { const f = rapido ? 'st' : 'ev'; if (R.dono) { for (const c of conv.values()) if (c.dentro && (!so || c.id === so) && c.id !== menos) c.L[f](o); } else if (host) host[f](o); }
