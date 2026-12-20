// Contato Hostil — modo celular (controle de toque + app instalável)
// Ideia: o jogo já entende controle de videogame (Gamepad API, layout Xbox). Este arquivo cria um "controle virtual"
// feito de toques e o entrega ao jogo pelo mesmo navigator.getGamepads(), então main.js não muda nada.
//   analógico esquerdo = mover · arrastar na metade direita = mirar (analógico direito)
//   FOGO = RT · MÍSSIL = LT · ▲/▼ = A/B (altitude do helicóptero) · TROCA = Y · CÂM = X · II = Start · ZOOM = tecla Z
// Aparece sozinho em telas de toque; no PC dá para testar com ?toque=1.
(() => {
  const qs = new URLSearchParams(location.search);
  const forced = qs.get('toque');
  const touchDevice = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
  const ON = forced === '1' || (forced !== '0' && touchDevice);

  // ---------- app instalável (PWA): service worker com cache para jogar offline depois da 1ª visita
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => { }));
  }
  if (!ON) return;

  // ---------- gráficos leves no celular (main.js não muda: usa a config salva e o objeto de depuração window.__CH)
  // 1) antes do jogo carregar: na 1ª vez em tela de toque, grava no 'ch_gfx8' as opções que sobrevivem à troca de
  //    clima de cada missão (KEEP_KEYS): sem texturas PBR grandes (economiza dados), menos partículas, ajuste automático ligado.
  // 2) em cada partida: limita resolução, AO e sombras caras, que o clima da missão religa.
  // Desligar: abrir com ?leve=0 (fica salvo). Religar: ?leve=1.
  const lk = qs.get('leve'); if (lk === '0' || lk === '1') try { localStorage.setItem('ch_cel_leve', lk); } catch (e) { }
  let LEVE = true; try { LEVE = localStorage.getItem('ch_cel_leve') !== '0'; } catch (e) { }
  if (LEVE) try {
    if (!localStorage.getItem('ch_cel_q1')) {
      const g = JSON.parse(localStorage.getItem('ch_gfx8') || '{}');
      Object.assign(g, { pbr: false, particles: Math.min(g.particles ?? 1, .6), autoQ: true });
      localStorage.setItem('ch_gfx8', JSON.stringify(g)); localStorage.setItem('ch_cel_q1', '1');
    }
  } catch (e) { }
  const CAP = { resolution: .75, ao: false, colorShadows: false, lampShadows: false, headShadows: false, towerShadows: false, shadowRes: 1024 };
  function capGfx() { // chamado a cada quadro em partida; só mexe (e reaplica) quando o clima da missão religou algo caro
    const CH = window.__CH; if (!LEVE || !CH || !CH.S || !CH.applyGfx) return false;
    const S = CH.S; let mud = false;
    if (S.resolution > CAP.resolution) { S.resolution = CAP.resolution; mud = true; }
    if (S.shadowRes > CAP.shadowRes) { S.shadowRes = CAP.shadowRes; mud = true; }
    for (const k of ['ao', 'colorShadows', 'lampShadows', 'headShadows', 'towerShadows']) if (S[k]) { S[k] = false; mud = true; }
    if (mud) try { CH.applyGfx(); } catch (e) { }
    return mud;
  }
  // FPS no canto nos primeiros 10 s de cada partida (para o Thales ver se roda liso)
  const fpsEl = document.createElement('div');
  fpsEl.id = 'tqFps';
  fpsEl.style.cssText = 'position:fixed;top:56px;left:50%;transform:translateX(-50%);z-index:31;font:600 12px system-ui;color:#9f9;background:#0008;padding:2px 8px;border-radius:8px;pointer-events:none;display:none';
  const FPS = { t0: 0, n: 0, last: 0, until: 0 };
  function fpsTick(now, show) {
    if (!show) { fpsEl.style.display = 'none'; FPS.until = 0; return; }
    if (!FPS.until) { FPS.until = now + 10000; FPS.t0 = now; FPS.n = 0; }
    if (now > FPS.until) { fpsEl.style.display = 'none'; return; }
    FPS.n++;
    if (now - FPS.t0 >= 1000) {
      const f = Math.round(FPS.n * 1000 / (now - FPS.t0)); FPS.t0 = now; FPS.n = 0; FPS.last = f;
      fpsEl.textContent = f + ' FPS' + (LEVE ? ' · leve' : ''); fpsEl.style.color = f >= 45 ? '#9f9' : f >= 28 ? '#ff6' : '#f77';
      fpsEl.style.display = 'block';
    }
  }
  window.__toqueGfx = { capGfx, CAP, get leve() { return LEVE; }, FPS };

  // ---------- estado do controle virtual (índices do layout "standard" da Gamepad API)
  const axes = [0, 0, 0, 0];
  const held = new Array(17).fill(false);
  const pad = {
    id: 'Toque (Contato Hostil celular)', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes,
    get buttons() { return held.map(p => ({ pressed: p, touched: p, value: p ? 1 : 0 })); },
  };
  const realGet = navigator.getGamepads ? navigator.getGamepads.bind(navigator) : () => [];
  let visible = false;
  navigator.getGamepads = () => {
    const real = [...(realGet() || [])].filter(g => g && g.connected);
    if (real.length) return real;          // controle de verdade conectado tem prioridade
    if (!visible) return [];
    pad.timestamp = performance.now();
    return [pad];
  };
  window.__toque = { axes, held }; // para testes automáticos

  // ---------- visual
  const css = `
  #toque{position:fixed;inset:0;z-index:30;pointer-events:none;display:none;touch-action:none;user-select:none;-webkit-user-select:none}
  #toque.on{display:block}
  #toque .zona{position:absolute;top:0;bottom:0;pointer-events:auto}
  #toque .esq{left:0;width:45%} #toque .dir{right:0;width:55%}
  #toque .base{position:absolute;width:130px;height:130px;margin:-65px 0 0 -65px;border-radius:50%;pointer-events:none;
    border:2px solid rgba(140,255,225,.35);background:rgba(10,20,20,.25);display:none}
  #toque .base.fixa{display:block;left:40px;bottom:40px;margin:0}
  #toque .base i{position:absolute;left:50%;top:50%;width:56px;height:56px;margin:-28px 0 0 -28px;border-radius:50%;
    background:rgba(140,255,225,.45);box-shadow:0 0 12px rgba(140,255,225,.5)}
  #toque .bt{position:absolute;pointer-events:auto;border-radius:50%;display:flex;align-items:center;justify-content:center;
    font:700 13px 'Chakra Petch',sans-serif;color:#dff;background:rgba(10,30,30,.45);border:2px solid rgba(140,255,225,.45);
    text-shadow:0 1px 2px #000}
  #toque .bt.x{background:rgba(140,255,225,.45);color:#012}
  #toque .fogo{width:96px;height:96px;right:28px;bottom:34px;font-size:15px;border-color:rgba(255,120,90,.8);background:rgba(90,20,10,.45)}
  #toque .missil{width:70px;height:70px;right:140px;bottom:26px}
  #toque .sobe{width:52px;height:52px;right:150px;bottom:112px}
  #toque .desce{width:52px;height:52px;right:210px;bottom:70px}
  #toque .troca{width:52px;height:52px;right:40px;bottom:150px}
  #toque .cam{width:48px;height:48px;right:215px;bottom:135px;font-size:11px}
  #toque .zoom{width:48px;height:48px;right:105px;bottom:170px;font-size:11px}
  #toque .pausa{width:44px;height:44px;left:50%;top:8px;margin-left:-22px;border-radius:12px}
  #toqueGira{position:fixed;inset:0;z-index:31;display:none;align-items:center;justify-content:center;text-align:center;
    background:rgba(0,8,8,.92);color:#bff;font:600 18px 'Chakra Petch',sans-serif;padding:24px}
  @media (orientation:portrait){ body.toque.jogando #toqueGira{display:flex} }
  body.toque #status{left:50%;bottom:6px;width:23vw;transform:translateX(-104%);font-size:11px}
  body.toque #weap{right:auto;left:50%;bottom:6px;width:23vw;transform:translateX(4%);font-size:11px}
  body.toque #pauseHint{display:none!important}
  body.toque #radar{width:118px!important;height:118px!important}
  body.toque #status,body.toque #weap{padding:4px 8px;font-size:10px;line-height:1.25}
  body.toque #status label{display:none} body.toque #status .bar{margin:2px 0}
  body.toque #obj{font-size:11px;padding:5px 8px;max-width:38vw}
  body.toque #vehPanel{opacity:.55;transform:scale(.8);transform-origin:left center}`;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  const root = document.createElement('div'); root.id = 'toque';
  root.innerHTML = `
    <div class="zona esq"></div><div class="zona dir"></div>
    <div class="base fixa" id="tqMove"><i></i></div>
    <div class="base" id="tqMira"><i></i></div>
    <div class="bt fogo" data-b="7">FOGO</div>
    <div class="bt missil" data-b="6">MÍSSIL</div>
    <div class="bt sobe" data-b="0">▲</div>
    <div class="bt desce" data-b="1">▼</div>
    <div class="bt troca" data-b="3">TROCA</div>
    <div class="bt cam" data-b="2">CÂM</div>
    <div class="bt zoom" data-k="KeyZ">ZOOM</div>
    <div class="bt pausa" data-b="9">II</div>`;
  const gira = document.createElement('div'); gira.id = 'toqueGira';
  gira.innerHTML = '<div>📱↻<br><br>Vire o celular deitado para jogar.</div>';
  const mount = () => { document.body.appendChild(root); document.body.appendChild(gira); document.body.appendChild(fpsEl); document.body.classList.add('toque'); };
  if (document.body) mount(); else addEventListener('DOMContentLoaded', mount);

  const vibra = ms => { try { navigator.vibrate && navigator.vibrate(ms); } catch (e) { } };
  const kill = e => { if (e.cancelable) e.preventDefault(); e.stopPropagation(); }; // sem isso o toque vira clique de mouse

  // ---------- analógicos: cada dedo é rastreado pelo identifier (vários dedos ao mesmo tempo)
  const R = 55; // raio útil em px
  function stick(zone, baseEl, ax, floating) {
    let id = null, ox = 0, oy = 0;
    const knob = baseEl.querySelector('i');
    const center = () => { const r = baseEl.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
    const set = (dx, dy) => {
      const d = Math.hypot(dx, dy), k = d > R ? R / d : 1;
      axes[ax] = +(dx * k / R).toFixed(3); axes[ax + 1] = +(dy * k / R).toFixed(3);
      knob.style.transform = `translate(${dx * k}px,${dy * k}px)`;
    };
    const end = () => { id = null; axes[ax] = axes[ax + 1] = 0; knob.style.transform = ''; if (floating) baseEl.style.display = 'none'; };
    zone.addEventListener('touchstart', e => {
      kill(e); if (id !== null) return;
      const t = e.changedTouches[0]; id = t.identifier;
      if (floating) { ox = t.clientX; oy = t.clientY; baseEl.style.left = ox + 'px'; baseEl.style.top = oy + 'px'; baseEl.style.display = 'block'; }
      else[ox, oy] = center();
      set(t.clientX - ox, t.clientY - oy);
    }, { passive: false });
    zone.addEventListener('touchmove', e => {
      kill(e);
      for (const t of e.changedTouches) if (t.identifier === id) set(t.clientX - ox, t.clientY - oy);
    }, { passive: false });
    const up = e => { kill(e); for (const t of e.changedTouches) if (t.identifier === id) end(); };
    zone.addEventListener('touchend', up, { passive: false });
    zone.addEventListener('touchcancel', up, { passive: false });
    return end;
  }
  const endMove = stick(root.querySelector('.esq'), root.querySelector('#tqMove'), 0, false);
  const endAim = stick(root.querySelector('.dir'), root.querySelector('#tqMira'), 2, true);

  // ---------- botões
  const key = (type, code) => dispatchEvent(new KeyboardEvent(type, { code, key: code, bubbles: true }));
  for (const el of root.querySelectorAll('.bt')) {
    const b = el.dataset.b != null ? +el.dataset.b : null, k = el.dataset.k;
    el.addEventListener('touchstart', e => {
      kill(e); el.classList.add('x'); vibra(b === 7 ? 8 : 15);
      if (b != null) held[b] = true; if (k) key('keydown', k);
    }, { passive: false });
    const up = e => { kill(e); el.classList.remove('x'); if (b != null) held[b] = false; if (k) key('keyup', k); };
    el.addEventListener('touchend', up, { passive: false });
    el.addEventListener('touchcancel', up, { passive: false });
  }
  const releaseAll = () => { held.fill(false); endMove(); endAim(); for (const el of root.querySelectorAll('.bt.x')) el.classList.remove('x'); };
  document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAll(); });

  // ---------- só aparece durante a partida (HUD visível e nenhuma tela/guia aberta)
  let tried = false;
  function tick() {
    const hud = document.getElementById('hud'), guide = document.getElementById('guide');
    const scr = document.querySelector('.screen:not(.hidden)');
    const guideOpen = !!(guide && getComputedStyle(guide).display !== 'none'); // position:fixed: offsetParent não serve
    const playing = !!(hud && !hud.classList.contains('hidden'));
    const show = playing && !scr && !guideOpen;
    document.body.classList.toggle('jogando', show); // aviso de retrato só na partida, nunca por cima de menus
    if (show !== visible) {
      visible = show; root.classList.toggle('on', show);
      if (!show) releaseAll();
      if (show && !tried) { // na 1ª partida: tela cheia e deitado (o navegador só deixa depois de um toque, que já houve no menu)
        tried = true;
        try { const p = document.documentElement.requestFullscreen && document.documentElement.requestFullscreen({ navigationUI: 'hide' }); p && p.catch && p.catch(() => { }); } catch (e) { }
        try { const o = window.screen && window.screen.orientation; const p = o && o.lock && o.lock('landscape'); p && p.catch && p.catch(() => { }); } catch (e) { }
      }
    }
    if (show) capGfx();
    fpsTick(performance.now(), show);
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
})();
