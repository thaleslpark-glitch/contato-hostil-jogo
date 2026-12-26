// Contato Hostil — modo celular (controle de toque + app instalável)
// Ideia: o jogo já entende controle de videogame (Gamepad API, layout Xbox). Este arquivo cria um "controle virtual"
// feito de toques e o entrega ao jogo pelo mesmo navigator.getGamepads(), então main.js não muda nada.
//   analógico esquerdo = mover · arrastar na metade direita = mirar (analógico direito)
//   VEÍC. = lista de veículos (teclas 1 a 0)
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
  // ---------- atalhos do ícone (toque longo no ícone do app instalado: "shortcuts" do manifest), também no PC
  // ?atalho=tanque|torreta|heli|todos|moba abre direto a partida, clicando no mesmo botão do menu (main.js não muda)
  const ATALHOS = { tanque: '[data-arcade="tank"]', torreta: '[data-arcade="turret"]', heli: '[data-arcade="heli"]', todos: '[data-arcade="all"]', moba: '#btnMoba' };
  const atalho = ATALHOS[qs.get('atalho')];
  if (atalho) {
    const t0 = Date.now();
    const tenta = () => {
      const b = document.querySelector(atalho);
      if (window.__CH && b) { // __CH nasce no fim do main.js: os cliques do menu já estão ligados
        const q = new URLSearchParams(location.search); q.delete('atalho');
        try { history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q : '')); } catch (e) { } // recarregar não reabre a partida
        b.click(); return;
      }
      if (Date.now() - t0 < 20000) setTimeout(tenta, 150);
    };
    addEventListener('load', () => setTimeout(tenta, 200));
  }
  if (!ON) return;

  // ---------- qualidade no celular (main.js não muda: usa a config salva e o objeto de depuração window.__CH)
  // Três níveis, escolhidos pelo aparelho e corrigidos pelo FPS medido na partida. O jogador troca em Pausa > Opções.
  // Cada nível é um TETO sobre a luz da missão. Os quatro itens de sombra ficam desligados em todos os níveis de propósito:
  // mudar o número de luzes com sombra no meio da partida recompila todos os shaders (engasgo longo).
  // Desligar tudo isto: abrir com ?leve=0 (fica salvo). Religar: ?leve=1.
  const ler = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch (e) { return d; } };
  const gravar = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) { } };
  const lk = qs.get('leve'); if (lk === '0' || lk === '1') gravar('ch_cel_leve', lk);
  const LEVE = ler('ch_cel_leve') !== '0';
  if (LEVE) try { // 1ª vez em tela de toque: sem texturas PBR grandes (economiza dados) e com o ajuste automático do jogo ligado
    if (!localStorage.getItem('ch_cel_q1')) {
      const g = JSON.parse(localStorage.getItem('ch_gfx8') || '{}');
      Object.assign(g, { pbr: false, autoQ: true });
      localStorage.setItem('ch_gfx8', JSON.stringify(g)); localStorage.setItem('ch_cel_q1', '1');
    }
  } catch (e) { }
  const SEM = { ao: false, colorShadows: false, lampShadows: false, headShadows: false, towerShadows: false };
  const NIVEIS = {
    leve: { nome: 'Leve', resolution: .5, shadowRes: 512, particles: .35, bloom: false, ...SEM },
    media: { nome: 'Média', resolution: .75, shadowRes: 1024, particles: .6, bloom: true, ...SEM },
    bonita: { nome: 'Bonita', resolution: 1, shadowRes: 2048, particles: 1, bloom: true, ...SEM },
  };
  const ORDEM = ['leve', 'media', 'bonita'];
  // palpite pelo aparelho: memória e núcleos dizem pouco sobre 3D (há celular de 8 GB com vídeo fraco), então o nome do chip de vídeo decide
  function nivelPeloAparelho(mem, nucleos, gpu) {
    gpu = gpu || '';
    if ((mem && mem <= 3) || (nucleos && nucleos <= 4 && !/Apple/i.test(gpu))) return 'leve';
    const ad = /Adreno[^0-9]*(\d{3})/i.exec(gpu), a = ad ? +ad[1] : 0;
    if (a && (a < 612 || a === 702)) return 'leve';
    if (/Mali-(T|4|G31|G51|G52)|PowerVR Rogue/i.test(gpu)) return 'leve';
    const forte = a >= 730 || /Immortalis|Mali-G(7(1[05]|2\d)|1-)|Xclipse 9/i.test(gpu);
    return forte && (!mem || mem >= 6) ? 'bonita' : 'media';
  }
  function nomeGpu() {
    try {
      const gl = document.createElement('canvas').getContext('webgl'); if (!gl) return '';
      const x = gl.getExtension('WEBGL_debug_renderer_info'), n = String(gl.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '');
      const l = gl.getExtension('WEBGL_lose_context'); if (l) l.loseContext();
      return n;
    } catch (e) { return ''; }
  }
  const escolha = () => { const v = ler('ch_cel_nivel', 'auto'); return NIVEIS[v] ? v : 'auto'; }; // 'auto' ou um nível fixo
  let nivelAuto = ler('ch_cel_auto'); // último nível que rodou bem neste aparelho
  if (!NIVEIS[nivelAuto]) nivelAuto = nivelPeloAparelho(navigator.deviceMemory, navigator.hardwareConcurrency, nomeGpu());
  let nivel = escolha() === 'auto' ? nivelAuto : escolha();

  // O teto entra nas próprias propriedades da config do jogo (S). Assim a missão já carrega com ele, e os shaders
  // pré-compilados na tela de carregamento servem para a partida.
  const cru = { resolution: 1, shadowRes: 2048, particles: 1, bloom: true }; // o que a missão pediu, antes do teto
  let ligado = false;
  function ligaTeto() {
    const CH = window.__CH; if (!LEVE || ligado || !CH || !CH.S || !CH.applyGfx) return; ligado = true;
    const S = CH.S;
    for (const k of Object.keys(NIVEIS.media)) {
      if (k === 'nome') continue; if (!(k in cru)) cru[k] = S[k];
      Object.defineProperty(S, k, {
        enumerable: true, configurable: true,
        set(v) { if (v !== S[k]) cru[k] = v; }, // o jogo relê e regrava alguns itens a cada missão: o valor já limitado não pode virar o pedido
        get() { const t = NIVEIS[nivel][k]; return typeof t === 'number' ? Math.min(+cru[k], t) : cru[k] && t; },
      });
    }
    try { CH.applyGfx(); } catch (e) { }
  }
  function mudaNivel(n) {
    if (n === nivel) return; nivel = n;
    try { window.__CH.applyGfx(); } catch (e) { }
  }
  function escolhe(v) { // botão da pausa; voltar para Automática esquece o aprendido e recomeça do palpite
    gravar('ch_cel_nivel', v === 'auto' ? null : v);
    if (v === 'auto') { gravar('ch_cel_auto', null); nivelAuto = nivelPeloAparelho(navigator.deviceMemory, navigator.hardwareConcurrency, nomeGpu()); }
    LENTO.t = LENTO.n = 0; mudaNivel(v === 'auto' ? nivelAuto : v); pintaOpcao();
  }
  // Automática: o jogo primeiro baixa a própria resolução; se mesmo assim ficar 10 s seguidos abaixo de 28 FPS, desce um nível e lembra.
  // Só desce: subir sozinho faria a imagem ficar trocando.
  const LENTO = { t: 0, n: 0, espera: 15000 };
  function vigiaFps(dt) {
    if (!LEVE || escolha() !== 'auto' || nivel === 'leve' || dt > 1000) return; // salto grande = carregando ou voltou de outro app
    if (LENTO.espera > 0) { LENTO.espera -= dt; return; }
    LENTO.t += dt; LENTO.n++;
    if (LENTO.t < 10000) return;
    const fps = LENTO.n * 1000 / LENTO.t; LENTO.t = LENTO.n = 0;
    if (fps >= 28) return;
    nivelAuto = ORDEM[ORDEM.indexOf(nivel) - 1]; gravar('ch_cel_auto', nivelAuto); LENTO.espera = 15000;
    mudaNivel(nivelAuto); pintaOpcao(); FPS.until = 0; // mostra o FPS de novo, já com o nome do nível
  }
  // Pausa > Opções: "Qualidade no celular"
  function pintaOpcao() {
    const cx = document.getElementById('tqQual'); if (!cx) return; const e = escolha();
    for (const b of cx.querySelectorAll('button')) { const on = b.dataset.q === e; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }
    cx.querySelector('b').textContent = e === 'auto' ? 'Automática: ' + NIVEIS[nivel].nome : NIVEIS[nivel].nome;
  }
  function criaOpcao() {
    const o = document.getElementById('pauseOpts'); if (!LEVE || !o || document.getElementById('tqQual')) return;
    const d = document.createElement('div'); d.id = 'tqQual'; d.className = 'opt';
    d.innerHTML = '<span>Qualidade no celular</span><b></b><div class="seg" style="grid-column:1/3;margin:4px 0 0">'
      + [['auto', 'Automática'], ...ORDEM.map(k => [k, NIVEIS[k].nome])].map(([k, n]) => `<button type="button" data-q="${k}">${n}</button>`).join('') + '</div>';
    d.addEventListener('click', e => { const b = e.target.closest('button'); if (b) escolhe(b.dataset.q); });
    const prim = o.querySelector('.opt'); o.insertBefore(d, prim); pintaOpcao();
  }
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', criaOpcao); else criaOpcao();

  // ---------- tela acesa durante a partida (Wake Lock); na pausa e nos menus o celular volta a apagar sozinho
  const ACESA = { quer: false, trava: null, pedindo: false };
  async function telaAcesa(quer) {
    ACESA.quer = quer;
    if (!quer) { const t = ACESA.trava; ACESA.trava = null; if (t) try { await t.release(); } catch (e) { } return; }
    if (ACESA.trava || ACESA.pedindo || document.hidden || !navigator.wakeLock) return;
    ACESA.pedindo = true;
    try {
      const t = await navigator.wakeLock.request('screen');
      if (!ACESA.quer) t.release().catch(() => { }); // a partida acabou enquanto o navegador respondia
      else { ACESA.trava = t; t.addEventListener('release', () => { if (ACESA.trava === t) ACESA.trava = null; }); }
    } catch (e) { } // bateria fraca ou navegador sem suporte: joga normal
    ACESA.pedindo = false;
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && ACESA.quer) telaAcesa(true); }); // o Android solta ao trocar de app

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
      fpsEl.textContent = f + ' FPS' + (LEVE ? ' · ' + NIVEIS[nivel].nome.toLowerCase() : ''); fpsEl.style.color = f >= 45 ? '#9f9' : f >= 28 ? '#ff6' : '#f77';
      fpsEl.style.display = 'block';
    }
  }
  window.__toqueGfx = { NIVEIS, nivelPeloAparelho, vigiaFps, escolhe, LENTO, ACESA, get nivel() { return nivel; }, get leve() { return LEVE; }, FPS }; // para testes automáticos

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
  body.toque #vehPanel{opacity:.55;transform:scale(.8);transform-origin:left center}
  /* a lista do jogo ficava em cima do analógico e não aceitava o dedo: dá lugar ao botão VEÍC. (só some quando ele existe) */
  body.toque.tqTemVeic #vehPanel{visibility:hidden!important}
  #toque .veic{display:none;width:48px;height:44px;left:50%;top:30px;margin-left:-78px;border-radius:12px;font-size:11px;flex-direction:column;gap:3px}
  body.tqTemVeic #toque .veic{display:flex}
  #toque .veic span{display:flex;flex-wrap:wrap;justify-content:center;gap:2px;width:36px} #toque .veic i{width:5px;height:5px;border-radius:1px}
  #tqVeics{position:absolute;z-index:1;display:none;pointer-events:auto;top:80px;left:50%;transform:translateX(-50%);box-sizing:border-box;width:min(620px,calc(100vw - 16px));
    max-height:calc(100vh - 88px);overflow:auto;touch-action:pan-y;padding:6px;gap:6px;grid-template-columns:repeat(auto-fit,minmax(104px,1fr));background:rgba(4,14,16,.88);border:1px solid rgba(140,255,225,.45);border-radius:12px}
  body.tqVeic #tqVeics{display:grid} body.tqVeic #tqFps{visibility:hidden}
  #tqVeics .v{box-sizing:border-box;min-height:50px;padding:5px 8px;border:1px solid #3a6a70;border-radius:8px;background:#0b1e22;color:#dff;font:12px 'Chakra Petch',system-ui,sans-serif}
  #tqVeics .v.eu{background:#0b3a2a;border-color:#6fe} #tqVeics .v.fora{opacity:.6} #tqVeics .v.ap{background:#1d5a5a;border-color:#dff}
  #tqVeics .v>div{display:flex;justify-content:space-between;gap:4px} #tqVeics .n{display:block;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  #tqVeics b{font-size:11px;line-height:13px} #tqVeics .s{font-size:10px;line-height:13px;opacity:.85;white-space:nowrap;overflow:hidden;text-overflow:ellipsis} #tqVeics .b{height:4px;margin-top:4px;background:#0008}
  #tqVeics .b i{display:block;height:100%}
  #toque .pausa{top:30px}
  #toque .info{width:44px;height:44px;left:50%;top:30px;margin-left:30px;border-radius:12px;font-size:11px}
  #toque .extra{width:56px;height:56px;left:180px;bottom:150px;font-size:11px;border-color:rgba(255,220,120,.7)}
  #toque .extra.e2{left:180px;bottom:216px}
  #tqFps{top:80px!important}
  body.toque #topRes{height:24px;gap:2px;font-size:11px}
  body.toque #topRes span{padding:0 6px;gap:3px}
  body.toque #topRes small{display:none}
  body.toque #topRes i{font-size:13px}
  body.toque #topRes b{min-width:0}
  body.toque #topRes span:has(>small:only-child){display:none}
  body.toque #resBar{display:none}
  body.toque.tqInfo #resBar{display:block}
  /* pausa e ajuda no meio da partida: some tudo o que é da cena (placar, radar, etiquetas) e fica só o menu */
  body.toque.tqMenu>div:not(.lil-gui):not(#loadOv):not(#fsAviso):not(#toqueGira),body.toque.tqMenu #hud *{visibility:hidden!important}
  body.toque.tqMenu.tqRadio #radio,body.toque.tqMenu.tqRadio #radio *{visibility:visible!important}
  body.toque #sPause .col{padding-top:14px}
  body.toque #sPause h2{font-size:24px;display:inline-block;margin-right:12px} body.toque #sPause #pauseMis{display:inline;margin:0}
  body.toque #sPause .row{gap:8px} body.toque #tqTopo .btn{text-align:center}
  body.toque #sPause input[type=range]{height:28px;margin:0}
  body.toque #sPause .optChk{padding:8px 0;margin:0}
  #tqFechaEd{position:fixed;left:12px;top:12px;z-index:41;display:none;min-height:48px;padding:10px 18px;font:700 16px 'Chakra Petch',sans-serif;color:#e8fff2;background:rgba(30,120,80,.92);border:1px solid #8cffe1;border-radius:10px}
  /* Modo IA: no celular o painel cobria ZOOM e o radar; agora fica atrás do INFO, no centro, abaixo de II/INFO */
  body.toque:not(.tqInfo) #aiPanel{display:none!important}
  body.toque #aiPanel{z-index:32!important;top:80px!important;right:auto!important;left:50%;transform:translateX(-50%) scale(.85);transform-origin:top center;max-height:62vh;overflow:auto}
  body.toque #aiPanel span[data-ai]{padding:5px 9px!important}
  #toque .info.ia{border-color:rgba(120,255,200,.95);box-shadow:0 0 10px rgba(120,255,200,.6)}
  body.toque #guide .card{max-height:88vh;overflow:auto}
  body.toque #guideRows td:first-child{color:#8fffe1;white-space:nowrap}`;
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
    <div class="bt pausa" data-b="9">II</div>
    <div class="bt info" id="tqInfo">INFO</div>
    <div class="bt veic" id="tqVeicBt">VEÍC.<span></span></div>
    <div id="tqVeics"></div>`;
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
    if (el.id === 'tqInfo' || el.id === 'tqVeicBt') continue; // têm toque próprio (liga/desliga)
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


  // ---------- Modo IA atrás do INFO: com o painel escondido, o INFO brilha e vira "INFO·IA" quando o Modo IA está ligado
  let iaLast = null;
  function iaBadge() {
    const p = document.getElementById('aiPanel');
    const on = !!(p && /MODO IA: LIGADO/.test(p.textContent || ''));
    if (on === iaLast) return; iaLast = on;
    infoBt.classList.toggle('ia', on); infoBt.textContent = on ? 'INFO·IA' : 'INFO'; infoBt.style.fontSize = on ? '9px' : '';
  }
  // ---------- INFO: mostra/esconde o resumo do exército e dos inimigos (no celular fica escondido para não cobrir a cena)
  const infoBt = root.querySelector('#tqInfo');
  infoBt.addEventListener('touchstart', e => { kill(e); vibra(10); abreVeics(false); document.body.classList.toggle('tqInfo'); infoBt.classList.toggle('x', document.body.classList.contains('tqInfo')); }, { passive: false });

  // ---------- VEÍC.: troca para qualquer veículo, de qualquer distância (no PC são as teclas 1 a 0; o TROCA só pega quem está perto)
  // Lê a lista que o próprio jogo monta (#vehPanel), então teclas, nomes, vida e fila da fábrica são sempre os dele.
  const veicBt = root.querySelector('#tqVeicBt'), veics = root.querySelector('#tqVeics'), pontos = veicBt.querySelector('span');
  const corVida = f => f <= 0 ? '#566' : f > 50 ? '#6f6' : f > 25 ? '#fc4' : '#f54';
  function leVeics() {
    const p = document.getElementById('vehPanel'), CH = window.__CH;
    if (!p || p.style.display === 'none' || !CH || !CH.switchByKey || (CH.NET && CH.NET.on)) return []; // multijogador: cada um fica no seu, e a lista do jogo continua
    return [...p.querySelectorAll('[data-k]')].map(d => {
      const b = d.querySelectorAll('b'), v = d.querySelector('span'), st = v && v.nextElementSibling;
      return { k: +d.dataset.k, nome: b[1] ? b[1].textContent : '', vida: parseInt(v && v.textContent) || 0, estado: st ? st.textContent : '' };
    });
  }
  function abreVeics(on) {
    if (on === document.body.classList.contains('tqVeic')) return;
    document.body.classList.toggle('tqVeic', on); veicBt.classList.toggle('x', on);
    if (on) { document.body.classList.remove('tqInfo'); infoBt.classList.remove('x'); veics.scrollTop = 0; }
  }
  let veicT = 0, vidaT = 0;
  function syncVeics(now) { // atualiza os cartões no lugar: recriar no meio do toque faria o toque se perder
    if (now - veicT < 200) return; veicT = now;
    // o main.js usa G.vpT para duas coisas (contador de quadros e relógio), então a vida na lista dele só mudava ao trocar de veículo.
    // 14 faz o próximo quadro redesenhar a lista (15 % 15 === 0). Se o main.js for corrigido, isto continua inofensivo.
    if (now - vidaT > 500) { vidaT = now; const G = window.__CH && window.__CH.G; if (G) G.vpT = 14; }
    const l = leVeics(), tem = l.length > 1;
    document.body.classList.toggle('tqTemVeic', tem); if (!tem) { abreVeics(false); return; }
    while (pontos.children.length > l.length) pontos.lastChild.remove();
    while (pontos.children.length < l.length) pontos.appendChild(document.createElement('i'));
    l.forEach((v, i) => { pontos.children[i].style.background = corVida(v.vida); });
    if (veics.children.length !== l.length) veics.innerHTML = l.map(() => '<div class="v" role="button"><span class="n"></span><div><span class="s"></span><b></b></div><div class="b"><i></i></div></div>').join('');
    l.forEach((v, i) => {
      const c = veics.children[i], q = s => c.querySelector(s), poe = (e, t) => { if (e.textContent !== t) e.textContent = t; };
      c.dataset.v = v.k; c.classList.toggle('eu', v.estado === 'PILOTANDO'); c.classList.toggle('fora', v.vida <= 0);
      poe(q('.n'), v.nome); poe(q('b'), v.vida + '%'); poe(q('.s'), v.estado); q('b').style.color = corVida(v.vida);
      const bar = q('.b i'); bar.style.width = v.vida + '%'; bar.style.background = corVida(v.vida);
    });
  }
  veicBt.addEventListener('touchstart', e => { kill(e); vibra(10); veicT = 0; syncVeics(performance.now()); abreVeics(!document.body.classList.contains('tqVeic')); }, { passive: false });
  // escolhe ao SOLTAR o dedo no mesmo cartão: dá para desistir arrastando para fora, e rolar a lista em tela pequena não troca ninguém
  let ap = null;
  const soltaAp = () => { if (ap) ap.c.classList.remove('ap'); ap = null; };
  veics.addEventListener('touchstart', e => {
    e.stopPropagation(); if (ap) return; const c = e.target.closest('.v'); if (!c) return;
    const t = e.changedTouches[0]; ap = { c, id: t.identifier, x: t.clientX, y: t.clientY }; c.classList.add('ap');
  }, { passive: true });
  veics.addEventListener('touchmove', e => { e.stopPropagation(); if (ap) for (const t of e.changedTouches) if (t.identifier === ap.id && Math.hypot(t.clientX - ap.x, t.clientY - ap.y) > 14) return soltaAp(); }, { passive: true });
  veics.addEventListener('touchend', e => {
    kill(e); if (!ap || ![...e.changedTouches].some(t => t.identifier === ap.id)) return;
    const c = ap.c, k = +c.dataset.v; soltaAp(); vibra(15); abreVeics(false);
    if (!c.classList.contains('eu')) window.__CH.switchByKey(k); // destruído: o jogo avisa pelo rádio ou passa na frente da fila da fábrica
  }, { passive: false });
  veics.addEventListener('touchcancel', e => { e.stopPropagation(); soltaAp(); });
  window.__toqueVeics = { leVeics, syncVeics, abreVeics };

  // ---------- botões extras por veículo: teclas que o controle de videogame não tem (Q, Espaço, Shift, R)
  const EXTRA = {
    tank: [['KeyQ', 'AUTO', 'tap'], ['Space', 'FREIO']], corisco: [['Space', 'FREIO']], hover: [['Space', 'FREIO']],
    heli: [['ShiftLeft', 'TURBO']], jet: [['ShiftLeft', 'TURBO']],
  };
  function extrasPara(p) {
    if (!p) return [];
    const l = (EXTRA[p.kind] || EXTRA[p.cls] || []).slice();
    if (p.def && p.def.weapons && p.def.weapons[2] && !l.some(x => x[0] === 'KeyR')) l.push(['KeyR', 'ONDA']); // 3ª arma (R)
    return l.slice(0, 2);
  }
  let extraSig = '';
  function syncExtras() {
    const CH = window.__CH; let p = null; try { p = CH && CH.player; } catch (e) { }
    const l = extrasPara(p), sig = l.map(x => x[0]).join();
    if (sig === extraSig) return; extraSig = sig;
    for (const el of root.querySelectorAll('.extra')) { if (el.classList.contains('x') && el.dataset.k) key('keyup', el.dataset.k); el.remove(); }
    l.forEach(([code, txt, modo], i) => {
      const el = document.createElement('div'); el.className = 'bt extra' + (i ? ' e2' : ''); el.textContent = txt; el.dataset.k = code;
      el.addEventListener('touchstart', e => { kill(e); el.classList.add('x'); vibra(12); key('keydown', code); if (modo === 'tap') setTimeout(() => key('keyup', code), 60); }, { passive: false });
      const up = e => { kill(e); el.classList.remove('x'); if (modo !== 'tap') key('keyup', code); };
      el.addEventListener('touchend', up, { passive: false }); el.addEventListener('touchcancel', up, { passive: false });
      root.appendChild(el);
    });
  }
  window.__toqueExtras = { extrasPara, syncExtras };

  // ---------- textos do jogo falam de mouse e teclado: no celular viram os botões da tela
  const KEYCOL = {
    'Mouse': 'Arrastar na direita', 'Clique esquerdo': 'FOGO', 'Clique direito': 'MÍSSIL', 'Segurar clique direito': 'Segurar MÍSSIL',
    'W A S D ou setas': 'Analógico esquerdo', 'W A S D': 'Analógico esquerdo', 'W · S': 'Analógico ↑ · ↓', 'A · D': 'Analógico ← · →',
    'Roda · Espaço · C': '▲ · ▼', 'Roda do mouse': '▲ · ▼', 'Page Up · Page Down': '▲ · ▼', 'V': 'CÂM', 'Z ou roda': 'ZOOM', 'Z': 'ZOOM',
    'Q': 'AUTO', 'Espaço': 'FREIO', 'Shift': 'TURBO', 'R': 'ONDA',
  };
  const TROCAS = [
    [/\s*\(ou a tecla E\)/g, ''], [/\s*Aperte G a qualquer momento para abrir o editor de gráficos e iluminação\./g, ''],
    [/\(também Espaço · C\)/g, ''], [/Subir · descer pelo teclado\s*/g, 'Subir · descer'],
    [/[Ss]egur(e|ar) (o )?clique direito/g, (m, a) => 'segur' + a + ' MÍSSIL'], [/[Cc]lique (o )?direito/g, 'MÍSSIL'], [/[Cc]lique esquerdo/g, 'FOGO'],
    [/[Cc]lique esq\./g, 'FOGO'], [/\besq\./g, 'FOGO'], [/\bdir\./g, 'MÍSSIL'],
    [/Leve o cursor até a BORDA \(ou um canto, na diagonal\) e a torre gira para lá/g, 'Arraste o dedo no lado direito e a torre gira junto'],
    [/borda ou canto da tela gira a torre/g, 'arrastar o dedo gira a torre'], [/\b(seguem|segue) o cursor/g, '$1 o dedo'],
    [/[Mm]ova o mouse/g, 'Arraste o dedo no lado direito'], [/[Rr]oda do mouse/g, '▲ ▼'], [/puxe o mouse/g, 'puxe a mira'],
    [/\b[Oo] mouse\b/g, 'O dedo direito'], [/\bmouse\b/g, 'dedo direito'], [/\bMouse\b/g, 'Dedo direito'],
    [/W A S D ou setas|W A S D|WASD/g, 'analógico'], [/\bW · S\b/g, '↑ · ↓'], [/\bA · D\b/g, '← · →'], [/\bS dá ré/g, '↓ dá ré'], [/\bW\b/g, '↑'],
    [/\bV (alterna|muda)/g, 'CÂM $1'], [/\bF troca para/g, 'TROCA leva para'], [/\bQ liga/g, 'AUTO liga'], [/\(Q desliga\)/g, '(AUTO desliga)'],
    [/Z ou a roda dão zoom/g, 'ZOOM dá zoom'], [/\bpuxe o Espaço/g, 'segure FREIO'], [/\bEspaço\b/g, 'FREIO'], [/\bR = /g, 'ONDA = '],
  ];
  const tq = t => { let r = t; for (const [a, b] of TROCAS) r = r.replace(a, b); return r; };
  function traduzGuia() {
    const rows = document.getElementById('guideRows'); if (!rows) return;
    for (const tr of [...rows.rows]) {
      const [k, v] = tr.cells; if (!k || !v) continue;
      if (k.textContent === 'Setas') { tr.remove(); continue; } // "também giram a mira": não existe no toque
      if (KEYCOL[k.textContent]) k.textContent = KEYCOL[k.textContent];
      const nv = tq(v.textContent); if (nv !== v.textContent) v.textContent = nv;
    }
    const ok = document.getElementById('guideOk'); if (ok && /\(Enter\)/.test(ok.textContent)) ok.textContent = ok.textContent.replace(/\s*\(Enter\)/, '');
  }
  function traduzDica() {
    const h = document.getElementById('hint'); if (!h) return;
    const nv = tq(h.textContent); if (nv !== h.textContent) h.textContent = nv;
  }
  window.__toqueTexto = { tq, traduzGuia, traduzDica };
  const observa = () => {
    const rows = document.getElementById('guideRows'), h = document.getElementById('hint');
    if (rows) new MutationObserver(traduzGuia).observe(rows, { childList: true, subtree: true });
    if (h) new MutationObserver(traduzDica).observe(h, { childList: true, characterData: true, subtree: true });
    traduzGuia(); traduzDica();
  };
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', observa); else observa();

  // ---------- menus, pausa e ajuda sem teclado nem mouse
  const AJUDA = [
    ['Analógico esquerdo', 'Anda para onde a câmera olha (↑ frente, ↓ ré, ← → para os lados)'],
    ['Arrastar na direita', 'Câmera e mira. O veículo vira sozinho para onde você olha'],
    ['FOGO', 'Arma principal: segure para continuar atirando'],
    ['MÍSSIL', 'Segure com o alvo na mira até travar e solte para disparar. Toque rápido dispara no alvo mais alinhado'],
    ['▲ · ▼', 'Helicóptero, disco, drone e caça: sobe e desce'],
    ['TROCA', 'Assume o veículo mais próximo'],
    ['VEÍC.', 'Lista com a vida de todos: toque em um para assumir, de qualquer distância'],
    ['CÂM', 'Visão interna, atrás ou afastada'],
    ['ZOOM', 'Aproxima a mira'],
    ['AUTO', 'Tanque: mira automática no alvo sob a mira'],
    ['FREIO', 'Tanque, buggy e aerodeslizador: freio de mão'],
    ['TURBO', 'Helicóptero e caça: acelera para a frente'],
    ['ONDA', 'Disco: onda de choque'],
    ['INFO', 'Resumo do exército e dos inimigos'],
    ['II', 'Pausa, com opções e tela cheia'],
    ['Assistência de mira', 'Alvo perto do centro puxa o tiro; o losango dourado mostra onde atirar', 'm-facil'],
    ['Modo Clássico', 'Tanque: ← → giram o casco, ↑ ↓ aceleram e dão ré; sem assistência de mira', 'm-classico'],
    ['Controle Bluetooth', 'Também funciona: ao apertar um botão dele, os toques dão lugar ao controle'],
  ];
  const DICAS = ['Arraste o dedo no lado direito para mirar e segure FOGO para atirar.', 'Segure MÍSSIL até travar no alvo e solte para lançar.', 'TROCA assume o veículo mais próximo; VEÍC. mostra todos.', 'Em Pausa dá para mudar a qualidade, a sensibilidade da mira e a tela cheia.'];
  const $ = id => document.getElementById(id);
  const poe = (el, t) => { if (el && el.textContent !== t) el.textContent = t; };
  // troca só os pedaços de texto (não mexe em botões nem em ícones dentro do elemento)
  function traduzNos(el, f) {
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let n;
    while ((n = w.nextNode())) { const v = f(n.nodeValue); if (v !== n.nodeValue) n.nodeValue = v; }
  }
  const vigia = (id, f) => { const el = $(id); if (!el) return; const faz = () => traduzNos(el, f); new MutationObserver(faz).observe(el, { childList: true, characterData: true, subtree: true }); faz(); };
  const tMenu = t => t.replace(/com A\/D/g, 'com ← →').replace('Clique para alternar', 'Toque para alternar').replace(' (teclas 1–9 e 0)', '')
    .replace('Troque a qualquer momento com as teclas numéricas (Tab mostra o painel).', 'Troque a qualquer momento em VEÍC.').replace('Troque com F perto do veículo.', 'Troque a qualquer momento em VEÍC.')
    .replace('Tecla 0 = caça capturado; os outros veículos estão no painel (Tab).', 'O caça capturado e os outros veículos estão em VEÍC.')
    .replace('São 10 veículos, teclas 1 a 9 e 0: Torreta 1, Tanque 2, Helicóptero 3, Disco 4, Caça Gavião 5, Mamute 6, Aerodeslizador 7, Bigfoot 8, Buggy 9 e Drone 0.', 'São 10 veículos, todos em VEÍC.')
    .replace(' · Alt+Enter: tela cheia', '').replace('Sensibilidade do mouse', 'Sensibilidade da mira').replace('Inverter o eixo Y do mouse', 'Inverter a mira para cima e para baixo');
  // texto da missão: teclas e botões do mouse viram os botões da tela
  const tMissao = t => tq(tMenu(t).replace(/Caça Gavião = \d+/g, 'Caça Gavião em VEÍC.')
    .replace(/:? ((?:[A-ZÀ-Ú][a-zà-ú0-9]* = \d+(?:, )?){2,})\./g, (m, l) => (m[0] === ':' ? '.' : '') + ' Em VEÍC.: ' + l.replace(/ = \d+/g, '') + '.')
    .replace('aperte F perto dela para trocar', 'use TROCA perto dela ou VEÍC').replace('Troque entre eles com F', 'Troque entre eles em VEÍC.')
    .replace(/clique o botão direito/g, 'toque em MÍSSIL').replace(/clique de novo/g, 'toque de novo'));
  const tTip = t => t.replace(/^F: assumir/, 'TROCA: assumir');

  // tela cheia: o Android sai dela ao trocar de app ou no gesto de voltar, e antes não havia como entrar de novo sem teclado
  const cheia = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
  const podeCheia = () => (document.fullscreenEnabled || document.webkitFullscreenEnabled)
    && (cheia() || !matchMedia('(display-mode: fullscreen)').matches); // app instalado já abre sem barras: o botão não faria nada
  async function deitado() { try { await screen.orientation.lock('landscape'); } catch (e) { } }
  async function alternaCheia() {
    const d = document, r = d.documentElement;
    try {
      if (cheia()) await (d.exitFullscreen || d.webkitExitFullscreen).call(d);
      else { await (r.requestFullscreen || r.webkitRequestFullscreen).call(r, { navigationUI: 'hide' }); await deitado(); }
    } catch (e) { }
    pintaCheia();
  }
  function pintaCheia() {
    for (const b of document.querySelectorAll('.tqCheia')) { b.classList.toggle('hidden', !podeCheia()); poe(b, cheia() ? 'Sair da tela cheia' : 'Tela cheia'); }
  }
  document.addEventListener('fullscreenchange', pintaCheia); document.addEventListener('webkitfullscreenchange', pintaCheia);
  const botao = (txt, f) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn'; b.textContent = txt; if (f) b.addEventListener('click', f); return b; };

  // sensibilidade: o ajuste original é o do mouse e não muda nada no toque; aqui vai o do controle (padSens), que é por onde o toque entra
  function pintaSens() {
    const S = window.__CH && window.__CH.S, r = $('tqSens'); if (!S || !r) return;
    r.value = Math.round(S.padSens * 100); poe($('tqSensV'), r.value + '%');
  }
  function criaMenus() {
    const go = $('btnResume'), sens = $('sensR');
    if (go && !$('tqTopo')) {
      const l = document.createElement('div'); l.id = 'tqTopo'; l.className = 'row'; go.before(l);
      const t = botao('Tela cheia', alternaCheia); t.classList.add('tqCheia'); l.append(go, t);
      const aj = botao('Controles'); aj.dataset.go = 'sHelp'; $('pauseOpts').after(aj); // o jogo já trata data-go e volta para a pausa
    }
    if (sens && !$('tqSens')) {
      const d = document.createElement('div'); d.className = 'opt';
      d.innerHTML = '<span>Sensibilidade da mira</span><b id="tqSensV"></b><input id="tqSens" type="range" min="30" max="250" step="5" aria-label="Sensibilidade da mira">';
      const velho = sens.closest('.opt'); velho.before(d); velho.classList.add('hidden');
      d.querySelector('input').addEventListener('input', e => {
        const S = window.__CH && window.__CH.S; if (!S) return;
        S.padSens = +e.target.value / 100; gravar('ch_gfx8', JSON.stringify(S)); pintaSens();
      });
    }
    const pe = document.querySelector('#sMenu .foot');
    if (pe && !pe.dataset.tq) { // rodapé do menu: sai o "Alt+Enter: tela cheia" e entra um botão
      pe.dataset.tq = 1; const b = pe.querySelector('b'); if (b) { if (b.nextSibling) b.nextSibling.remove(); b.remove(); }
      const t = botao('Tela cheia', alternaCheia); t.classList.add('tqCheia'); pe.before(t);
    }
    const tab = document.querySelector('#sHelp table.keys');
    if (tab) tab.innerHTML = AJUDA.map(([k, v, c]) => `<tr${c ? ` class="${c}"` : ''}><td>${k}</td><td>${v}</td></tr>`).join('');
    const dica = $('ldDica'); if (dica && dica.textContent.startsWith('Dica: ')) dica.textContent = 'Dica: ' + DICAS[Math.floor(Math.random() * DICAS.length)];
    for (const id of ['sMenu', 'sArcade', 'sPause', 'briefVeh']) vigia(id, tMenu);
    vigia('briefText', tMissao);
    vigia('tip', tTip);
    vigia('radio', t => t.replace(/ pronto na base: tecla \d\./, ' pronto na base: está em VEÍC.'));
    const re = $('btnRestart'); if (re) re.addEventListener('click', () => document.body.classList.add('tqRadio')); // no multijogador a resposta vem pelo rádio
    // editor de gráficos: só fechava com a tecla G, então quem abria no celular ficava preso
    const x = document.createElement('button'); x.type = 'button'; x.id = 'tqFechaEd'; x.textContent = '✕ Fechar editor';
    x.addEventListener('click', () => { key('keydown', 'KeyG'); key('keyup', 'KeyG'); }); document.body.appendChild(x);
    pintaCheia();
  }
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', criaMenus); else criaMenus();
  const editorAberto = () => { const g = document.querySelector('.lil-gui.root'); return !!(g && g.style.display !== 'none'); };
  let menuAntes = false, edAntes = false;
  function menus(playing, ed) { // chamada a cada quadro: só mexe na página quando o estado muda
    const m = playing && (!$('sPause').classList.contains('hidden') || !$('sHelp').classList.contains('hidden'));
    if (m !== menuAntes) { menuAntes = m; document.body.classList.toggle('tqMenu', m); document.body.classList.remove('tqRadio'); if (m) { pintaSens(); pintaCheia(); } }
    if (ed !== edAntes) { edAntes = ed; $('tqFechaEd').style.display = ed ? 'block' : 'none'; }
  }
  // foi para outro app no meio da partida: volta na pausa, não no meio do tiroteio (no multijogador a partida não para)
  document.addEventListener('visibilitychange', () => {
    const CH = window.__CH; if (!document.hidden || !visible || !CH || (CH.NET && CH.NET.on)) return;
    key('keydown', 'Escape'); key('keyup', 'Escape');
  });
  window.__toqueMenu = { tMissao, tMenu, tTip, podeCheia, editorAberto };

  // ---------- rótulos dos prédios: no celular só aparecem quando o prédio está danificado (com 100% eles se amontoam)
  let lblT = 0;
  function rotulos(now) {
    if (now - lblT < 250) return; lblT = now;
    for (const t of document.querySelectorAll('.mkTxt')) {
      const box = t.previousElementSibling, predio = box && box.style.display === 'none';
      const v = predio && / 100%$/.test(t.textContent) ? 'hidden' : '';
      if (t.style.visibility !== v) t.style.visibility = v;
    }
  }

  // ---------- só aparece durante a partida (HUD visível e nenhuma tela/guia aberta)
  let tried = false, antes = 0;
  function tick() {
    const agora = performance.now(), dt = agora - antes; antes = agora;
    ligaTeto();
    const hud = document.getElementById('hud'), guide = document.getElementById('guide');
    const scr = document.querySelector('.screen:not(.hidden)');
    const guideOpen = !!(guide && getComputedStyle(guide).display !== 'none'); // position:fixed: offsetParent não serve
    const playing = !!(hud && !hud.classList.contains('hidden'));
    const ed = editorAberto(); menus(playing, ed);
    const show = playing && !scr && !guideOpen && !ed;
    document.body.classList.toggle('jogando', show); // aviso de retrato só na partida, nunca por cima de menus
    if (show !== visible) {
      visible = show; root.classList.toggle('on', show); telaAcesa(show);
      LENTO.t = LENTO.n = 0; if (show) LENTO.espera = Math.max(LENTO.espera, 5000);
      if (!show) { releaseAll(); abreVeics(false); soltaAp(); }
      if (show && !tried) { // na 1ª partida: tela cheia e deitado (o navegador só deixa depois de um toque, que já houve no menu)
        tried = true;
        try { const p = document.documentElement.requestFullscreen && document.documentElement.requestFullscreen({ navigationUI: 'hide' }); p && p.catch && p.catch(() => { }); } catch (e) { }
        try { const o = window.screen && window.screen.orientation; const p = o && o.lock && o.lock('landscape'); p && p.catch && p.catch(() => { }); } catch (e) { }
      }
    }
    if (show) { vigiaFps(dt); syncExtras(); syncVeics(agora); rotulos(performance.now()); iaBadge(); }
    fpsTick(performance.now(), show);
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
})();
