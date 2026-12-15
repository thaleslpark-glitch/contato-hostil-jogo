// Contato Hostil — protótipo 0.1 (jogo original, Three.js)
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import GUI from './lib/lil-gui.esm.min.js';
import * as Rede from './rede.js?v=20261215e';

const NET = { on: false, guest: false, host: false, wait: false, apply: false, ghost: false, fwd: false, eq: 'A', seed: 0, q: [], shots: [], moved: new Map() }; // multijogador: estado da partida em rede (ver MULTIJOGADOR, no fim)

// ============================================================ utilidades
const $ = id => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const rand = (a, b) => a + Math.random() * (b - a);
const pick = arr => arr[(Math.random() * arr.length) | 0];
const DEG = Math.PI / 180, TAU = Math.PI * 2;
const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const _a = V3(), _b = V3(), _c = V3(), _d = V3(), _e = V3(), _f = V3(), _g = V3();
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } }
};
function dirFrom(yaw, pitch, out = V3()) {
  const c = Math.cos(pitch);
  return out.set(Math.sin(yaw) * c, Math.sin(pitch), Math.cos(yaw) * c);
}
function segSphere(p0, p1, c, r) {
  // distância do segmento p0-p1 ao centro c <= r
  _a.subVectors(p1, p0); _b.subVectors(c, p0);
  const L = _a.lengthSq(); let t = L > 0 ? clamp(_b.dot(_a) / L, 0, 1) : 0;
  _c.copy(p0).addScaledVector(_a, t);
  return _c.distanceToSquared(c) <= r * r;
}
function mulberry(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

// ============================================================ renderizador
const canvas = $('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
// placas no Windows (ANGLE/D3D11) aceitam só 16 texturas por shader: as sombras precisam caber nesse orçamento
const GL_UNITS = renderer.getContext().getParameter(renderer.getContext().MAX_TEXTURE_IMAGE_UNITS) || 16;
const SHADOW_BUDGET = Math.max(2, Math.min(8, GL_UNITS - 11)); // folga p/ terreno (várias texturas) + materiais com 4 mapas: passar de 16 travava o jogo recompilando shaders
let shaderFailed = false;
renderer.debug.onShaderError = (gl, program, vs, fs) => {
  console.error('Shader falhou:', gl.getProgramInfoLog(program), gl.getShaderInfoLog(fs));
  if (shaderFailed) return; shaderFailed = true;
  // modo de segurança: desliga sombras extras para a cena não ficar preta
  setTimeout(() => { S.colorShadows = false; S.lampShadows = false; S.headShadows = false; S.towerShadows = false; S.ao = false; applyGfx(); try { refreshGui(); } catch (e) { }
    try { radio('Placa de vídeo no limite: sombras extras desligadas (G para ajustar).'); } catch (e) { } }, 0);
};
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.5, 7000);
scene.add(camera);
const rt = new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType, samples: 4 });
const composer = new EffectComposer(renderer, rt);
composer.addPass(new RenderPass(scene, camera));
// saneamento HDR: luz forte demais vira "infinito" em half-float e o bloom espalha isso como tela preta
const sanitizePass = new ShaderPass({
  uniforms: { tDiffuse: { value: null } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; varying vec2 vUv;
    void main(){ vec4 c = texture2D(tDiffuse, vUv); vec3 x = c.rgb;
      bool bad = (x.r != x.r) || (x.g != x.g) || (x.b != x.b) || any(isnan(x)) || any(isinf(x));
      gl_FragColor = vec4(bad ? vec3(0.0) : clamp(x, 0.0, 60.0), 1.0); }`
});
composer.addPass(sanitizePass);
// oclusão de ambiente: escurece cantos, frestas e a base das construções
const gtao = new GTAOPass(scene, camera, innerWidth, innerHeight);
gtao.updateGtaoMaterial({ radius: 6, distanceExponent: 1.4, thickness: 6, scale: 1.4, samples: 16, distanceFallOff: 1 });
gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16 });
composer.addPass(gtao);
// céu, partículas, halos e feixes ficam na camada 1: a câmera vê, mas a AO não (senão pinta o céu de preto)
camera.layers.enable(1);
{ const r0 = gtao.render.bind(gtao); gtao.render = (...a) => { camera.layers.disable(1); try { r0(...a); } finally { camera.layers.enable(1); } }; }
// ---------- filtro estrela (star filter / diffraction spikes): raios finos saindo das luzes muito fortes,
// como na foto com filtro cruz ou lente fechada. Separa só os pontos muito claros (HDR), espalha em N direções
// com o "streak" de Kawase (3 passes de 4 amostras, passo 1→4→16) e soma de volta na imagem antes do bloom.
const STAR_JIT = [0, .23, -.15, .31, -.26, .08, -.34, .19], STAR_LEN = [.8, -.6, .3, -1, .9, -.2, .5, -.8];
class StarPass extends Pass {
  constructor() {
    super(); this.needsSwap = true;
    const o = { type: THREE.HalfFloatType, depthBuffer: false };
    this.rB2 = new THREE.WebGLRenderTarget(2, 2, o); this.rB = new THREE.WebGLRenderTarget(2, 2, o); this.rA = new THREE.WebGLRenderTarget(2, 2, o); this.rC = new THREE.WebGLRenderTarget(2, 2, o); this.rS = new THREE.WebGLRenderTarget(2, 2, o);
    const V = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
    this.mBright = new THREE.ShaderMaterial({ uniforms: { t: { value: null }, thr: { value: 1.5 }, knee: { value: .5 }, px: { value: new THREE.Vector2() }, time: { value: 0 }, twinkle: { value: .3 }, center: { value: .5 }, grp: { value: 0 }, iso: { value: .55 } }, vertexShader: V,
      fragmentShader: `uniform sampler2D t; uniform float thr, knee, time, twinkle, center, grp, iso; uniform vec2 px; varying vec2 vUv;
        float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        void main(){ vec3 c = texture2D(t, vUv).rgb;
          // 4 amostras: pega o pico de um 2x2 (pontos de luz de 1 pixel não somem na meia resolução)
          c = max(c, texture2D(t, vUv + vec2(px.x, 0.)).rgb); c = max(c, texture2D(t, vUv + vec2(0., px.y)).rgb); c = max(c, texture2D(t, vUv + px).rgb);
          // só PONTOS de luz: compara com um anel de 8 amostras a ~7 px; manchas grandes (halo no chão, céu, fumaça) não geram estrela
          vec3 ring = vec3(0.);
          for (int i = 0; i < 8; i++) { float an = float(i) * 0.785398; ring += texture2D(t, vUv + vec2(cos(an), sin(an)) * px * 14.0).rgb; }
          ring /= 8.0;
          vec3 pk = max(c - ring * iso, 0.0); // iso baixo: explosões (manchas maiores) também viram estrela
          float l = max(pk.r, max(pk.g, pk.b)); float k = smoothstep(thr, thr + knee, l);
          // cintilação: cada luz (célula de ~24 px) pisca no seu ritmo; luz perto do centro da visão brilha mais (lente)
          vec2 cell = floor(vUv / (px * 48.0));
          float ph = h21(cell) * 6.2832, fq = 2.0 + h21(cell + 7.0) * 5.0;
          float tw = 1.0 - twinkle * (0.5 + 0.5 * sin(time * fq + ph)) * (0.6 + 0.4 * sin(time * fq * 2.7 + ph * 1.3));
          float cw = mix(1.0, 1.6 - length(vUv - 0.5) * 1.6, center);
          // grupo 1 = luzes frias (azul/verde/branca): ganham as 2 pontas extras curtas (estilo telescópio James Webb)
          float cool = step(c.r * 0.9, max(c.g, c.b));
          float gm = grp > 0.5 ? cool : 1.0;
          gl_FragColor = vec4(min(pk * k * tw * max(cw, 0.2) * gm, vec3(6.0)), 1.0); }` }); // teto: explosão grande não vira clarão branco
    this.mStreak = new THREE.ShaderMaterial({ uniforms: { t: { value: null }, dir: { value: new THREE.Vector2() }, b: { value: 1 }, a: { value: .93 }, disp: { value: .3 } }, vertexShader: V,
      fragmentShader: `uniform sampler2D t; uniform vec2 dir; uniform float b, a, disp; varying vec2 vUv;
        vec3 hue(float h){ return clamp(abs(mod(h * 6.0 + vec3(0., 4., 2.), 6.0) - 3.0) - 1.0, 0.0, 1.0); }
        void main(){ vec3 s = vec3(0.);
          for (int i = 0; i < 4; i++) { float fi = float(i); float w = pow(a, b * fi);
            vec3 tint = mix(vec3(1.0), hue(0.62 - fi * b / 64.0) * 1.6, disp * step(0.5, fi));
            s += texture2D(t, vUv + dir * b * fi).rgb * w * tint; }
          gl_FragColor = vec4(s * 0.5, 1.0); }` });
    this.mAdd = new THREE.ShaderMaterial({ uniforms: { t: { value: null }, g: { value: 1 } }, vertexShader: V, blending: THREE.AdditiveBlending, transparent: true, depthTest: false, depthWrite: false,
      fragmentShader: 'uniform sampler2D t; uniform float g; varying vec2 vUv; void main(){ gl_FragColor = vec4(texture2D(t, vUv).rgb * g, 1.0); }' });
    this.mComp = new THREE.ShaderMaterial({ uniforms: { t: { value: null }, s: { value: null }, k: { value: .6 } }, vertexShader: V,
      fragmentShader: 'uniform sampler2D t, s; uniform float k; varying vec2 vUv; void main(){ vec4 c = texture2D(t, vUv); gl_FragColor = vec4(c.rgb + texture2D(s, vUv).rgb * k, c.a); }' });
    this.q = new FullScreenQuad(null);
    this.irreg = 1; this.rays = 6; this.angle = 15; this.len = 1; this.strength = .6; this.thr = 1.5; this.disp = .3; this.spin = .35; this.twinkle = .3; this.center = .5; this.extra = .6;
  }
  setSize(w, h) { const hw = Math.max(1, w >> 1), hh = Math.max(1, h >> 1); for (const r of [this.rB, this.rB2, this.rA, this.rC, this.rS]) r.setSize(hw, hh); this.w = hw; this.h = hh; }
  pass(mat, target, clear = true) { this.q.material = mat; renderer.setRenderTarget(target); if (clear) renderer.clear(); this.q.render(renderer); }
  render(renderer, writeBuffer, readBuffer) {
    const ac = renderer.autoClear; renderer.autoClear = false;
    const px = 1 / this.w, py = 1 / this.h;
    const bu = this.mBright.uniforms; bu.time.value = performance.now() / 1000; bu.twinkle.value = this.twinkle; bu.center.value = this.center;
    this.mBright.uniforms.t.value = readBuffer.texture; this.mBright.uniforms.thr.value = this.thr; this.mBright.uniforms.px.value.set(.5 / this.w, .5 / this.h);
    bu.grp.value = 0; this.pass(this.mBright, this.rB);
    renderer.setRenderTarget(this.rS); renderer.setClearColor(0x000000, 0); renderer.clear();
    const n = Math.max(2, Math.round(this.rays)), a = clamp(.86 + .035 * this.len, .8, .985);
    const su = this.mStreak.uniforms; su.a.value = a; su.disp.value = this.disp;
    for (let k = 0; k < n; k++) {
      camera.getWorldDirection(_sd); const camYaw = Math.atan2(_sd.x, _sd.z), camPit = Math.asin(clamp(_sd.y, -1, 1));
      const ang = (this.angle * DEG) + (camYaw * .6 + camPit * .4) * this.spin + k * TAU / n + STAR_JIT[k % 8] * this.irreg;
      // raios irregulares (como flash real): cada um com comprimento próprio; os da vertical da tela um pouco mais longos
      su.a.value = clamp(a + .012 * this.len * Math.abs(Math.sin(ang)) + STAR_LEN[k % 8] * this.irreg * .02, .8, .99);
      su.dir.value.set(Math.cos(ang) * px, Math.sin(ang) * py);
      let src = this.rB;
      for (let i = 0; i < 3; i++) { su.t.value = src.texture; su.b.value = Math.pow(4, i); const dst = i % 2 ? this.rC : this.rA; this.pass(this.mStreak, dst); src = dst; }
      this.mAdd.uniforms.t.value = src.texture; this.mAdd.uniforms.g.value = 2 / n * 2.2; this.pass(this.mAdd, this.rS, false);
    }
    // 2 pontas extras, mais curtas e finas, a 90° do primeiro raio (haste do espelho secundário), só nas luzes frias
    if (this.extra > 0) {
      bu.grp.value = 1; this.pass(this.mBright, this.rB2);
      camera.getWorldDirection(_sd); const cy = Math.atan2(_sd.x, _sd.z), cp = Math.asin(clamp(_sd.y, -1, 1));
      const base = (this.angle * DEG) + (cy * .6 + cp * .4) * this.spin + Math.PI / 2;
      su.a.value = clamp(.84 + .025 * this.len, .8, .97);
      for (const off of [0, Math.PI]) {
        su.dir.value.set(Math.cos(base + off) * px, Math.sin(base + off) * py);
        let src = this.rB2;
        for (let i = 0; i < 3; i++) { su.t.value = src.texture; su.b.value = Math.pow(4, i); const dst = i % 2 ? this.rC : this.rA; this.pass(this.mStreak, dst); src = dst; }
        this.mAdd.uniforms.t.value = src.texture; this.mAdd.uniforms.g.value = 2 / n * 2.2 * this.extra; this.pass(this.mAdd, this.rS, false);
      }
    }
    this.mComp.uniforms.t.value = readBuffer.texture; this.mComp.uniforms.s.value = this.rS.texture; this.mComp.uniforms.k.value = this.strength;
    this.q.material = this.mComp;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer); renderer.clear(); this.q.render(renderer);
    renderer.autoClear = ac;
  }
}
const _sd = new THREE.Vector3();
const starPass = new StarPass();
composer.addPass(starPass);
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.6, 0.45, 0.9);
bloom.compositeMaterial.uniforms.bloomFactors.value = [1.0, .8, .32, .03, 0]; // mips baixos quase sem peso: borrão redondo, não quadrado
// pontos muito brilhantes viravam um QUADRADO no bloom (o desfoque separável é cortado num raio fixo):
// comprime o brilho que entra no bloom (compressão suave, sem teto duro) — a luz continua forte, o borrão fica redondo
{ const hp = bloom.materialHighPassFilter; hp.fragmentShader = hp.fragmentShader.replace(/gl_FragColor = mix\( outputColor, texel, alpha \);/,
    'gl_FragColor = mix( outputColor, texel, alpha ); { float m = max(max(gl_FragColor.r, gl_FragColor.g), gl_FragColor.b); gl_FragColor.rgb *= 1.6 / (1.6 + max(m - 1.0, 0.0) * 1.4); }'); hp.needsUpdate = true;
  if (!/1\.6 \/ \(1\.6/.test(hp.fragmentShader)) console.warn('bloom: compressão não aplicada'); }
// CAUSA RAIZ da luz quadrada: o desfoque do UnrealBloomPass corta a gaussiana em 1σ (raio = sigma), onde o peso ainda é 60%
// → o borrão de um ponto vira uma caixa. Troca por núcleos que vão até 2,5σ (mesmo sigma): queda suave e redonda.
bloom.separableBlurMaterials.forEach((old, i) => {
  const sig = [3, 5, 7, 9, 11][i], R = Math.ceil(sig * 2.5), m = bloom.getSeperableBlurMaterial(R), co = [];
  for (let k = 0; k < R; k++) co.push(.39894 * Math.exp(-.5 * k * k / (sig * sig)) / sig);
  m.uniforms.gaussianCoefficients.value = co; m.uniforms.invSize.value = old.uniforms.invSize.value; old.dispose(); bloom.separableBlurMaterials[i] = m;
});
composer.addPass(bloom);
composer.addPass(new OutputPass());
// filtro final: tonalidade principal do cenário + visual de placa 3D antiga
const grade = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, tint: { value: new THREE.Color() }, tintAmt: { value: .3 }, sat: { value: 1 }, contrast: { value: 1 }, bright: { value: 0 },
    levels: { value: 0 }, dither: { value: 0 }, vignette: { value: .3 }, res: { value: new THREE.Vector2(1, 1) }, scan: { value: 0 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
  fragmentShader: `uniform sampler2D tDiffuse; uniform vec3 tint; uniform float tintAmt, sat, contrast, bright, levels, dither, vignette, scan; uniform vec2 res; varying vec2 vUv;
    float bayer(vec2 p){ vec2 q = mod(floor(p), 4.0); int i = int(q.x + q.y*4.0);
      float m[16]; m[0]=0.;m[1]=8.;m[2]=2.;m[3]=10.;m[4]=12.;m[5]=4.;m[6]=14.;m[7]=6.;m[8]=3.;m[9]=11.;m[10]=1.;m[11]=9.;m[12]=15.;m[13]=7.;m[14]=13.;m[15]=5.;
      for(int k=0;k<16;k++){ if(k==i) return m[k]/16.0 - 0.5; } return 0.0; }
    void main(){ vec3 c = texture2D(tDiffuse, vUv).rgb;
      float l = dot(c, vec3(0.299,0.587,0.114));
      c = mix(vec3(l), c, sat);
      c = mix(c, c * tint * 1.6 + tint * l * 0.25, tintAmt * (1.0 - smoothstep(0.35, 0.9, l) * 0.8));
      c = (c - 0.5) * contrast + 0.5 + bright;
      if (levels > 1.0) { c += dither * bayer(gl_FragCoord.xy) / levels; c = floor(c * levels + 0.5) / levels; }
      if (scan > 0.0) c *= 1.0 - scan * 0.5 * (1.0 - step(0.5, fract(gl_FragCoord.y * 0.5)));
      vec2 d = vUv - 0.5; c *= 1.0 - vignette * dot(d, d) * 2.2;
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0); }`
});
composer.addPass(grade);
// ondas de choque na tela: o ar comprimido funciona como lente — refrata a imagem num anel que se abre,
// com aberração cromática na frente da onda e leve desfoque radial (até 6 ondas ao mesmo tempo)
const WAVES = [];
const lensPass = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uW: { value: Array.from({ length: 6 }, () => new THREE.Vector4(0, 0, -1, 0)) }, uAsp: { value: 1 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
  fragmentShader: `uniform sampler2D tDiffuse; uniform vec4 uW[6]; uniform float uAsp; varying vec2 vUv;
    void main(){ vec2 off = vec2(0.); float ab = 0.;
      for (int i = 0; i < 6; i++) { vec4 w = uW[i]; if (w.z < 0.) continue;
        vec2 d = vUv - w.xy; d.x *= uAsp; float r = length(d); float th = .035 + w.z * .25;
        float x = (r - w.z) / th; float k = exp(-x * x * 2.5) * w.w; // anel gaussiano na frente da onda
        vec2 n = r > 1e-4 ? d / r : vec2(0.); n.x /= uAsp;
        off += n * k * .045 * (x < 0. ? 1. : -.5); ab += k; }
      vec2 uv = vUv - off; float ca = ab * .006;
      vec3 c; c.r = texture2D(tDiffuse, uv + off * .35 + vec2(ca, 0.)).r; c.g = texture2D(tDiffuse, uv).g; c.b = texture2D(tDiffuse, uv - off * .35 - vec2(ca, 0.)).b;
      if (ab > .02) { vec3 bl = vec3(0.); for (int j = 1; j <= 4; j++) bl += texture2D(tDiffuse, uv - off * float(j) * .4).rgb; c = mix(c, bl * .25, clamp(ab * .5, 0., .6)); }
      c += vec3(.25, .9, 1.) * ab * .06; // brilho ciano sutil na frente
      gl_FragColor = vec4(c, 1.); }`
});
composer.addPass(lensPass);
function lensWave(pos, dur = .7, strength = 1, maxR = .5) { WAVES.push({ pos: pos.clone(), t: 0, dur, s: strength, maxR }); if (WAVES.length > 6) WAVES.shift(); }
const _lw = new THREE.Vector3();
function updateLens(dt) {
  const U = lensPass.uniforms.uW.value; lensPass.uniforms.uAsp.value = innerWidth / innerHeight;
  for (let i = WAVES.length - 1; i >= 0; i--) { WAVES[i].t += dt; if (WAVES[i].t > WAVES[i].dur) WAVES.splice(i, 1); }
  for (let i = 0; i < 6; i++) { const w = WAVES[i]; if (!w) { U[i].z = -1; continue; }
    _lw.copy(w.pos).project(camera); if (_lw.z > 1) { U[i].z = -1; continue; }
    const k = w.t / w.dur, dist = Math.max(4, camera.position.distanceTo(w.pos));
    U[i].set(_lw.x * .5 + .5, _lw.y * .5 + .5, (1 - Math.pow(1 - k, 2)) * w.maxR * Math.min(1, 60 / dist) + .01, w.s * (1 - k) * Math.min(1.2, 80 / dist)); }
  lensPass.enabled = WAVES.length > 0;
}

// luzes principais
const ambient = new THREE.AmbientLight(0xffffff, 0.3);
const hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 0.8);
const sun = new THREE.DirectionalLight(0xffffff, 3);
sun.castShadow = true;
sun.shadow.camera.near = 1; sun.shadow.camera.far = 1600;
scene.add(ambient, hemi, sun, sun.target);
const sunDir = V3(0, 1, 0);
sun.shadow.autoUpdate = false; const SUN_SH = V3(1e9, 0, 0); // sombra do sol redesenhada a cada 2 quadros (ver o laço); SUN_SH = centro da última
// luzes coloridas da base (tonalidades diferentes)
const COLOR_LIGHTS = [];
for (let i = 0; i < 4; i++) { const l = new THREE.PointLight(0xffffff, 0, 240, 2); /* queda física 1/d² (como o farol da torre) */ l.shadow.mapSize.set(768, 768); l.shadow.bias = -0.003; l.shadow.normalBias = .4; l.shadow.camera.near = .5; l.shadow.camera.far = 240; l.shadow.radius = 3; l.shadow.autoUpdate = false; l.shadow.needsUpdate = true; scene.add(l); COLOR_LIGHTS.push(l); }
const COLOR_POS = [[-60, 18, -60], [70, 16, -40], [60, 14, 70], [-70, 16, 50]];
// farol do veículo
const spot = new THREE.SpotLight(0xfff2dd, 0, 420, 0.32, 0.45, 1.6);
spot.shadow.mapSize.set(1024, 1024); spot.shadow.bias = -0.0004;
scene.add(spot, spot.target);
// luzes dinâmicas (explosões, disparos, mísseis) — quantidade fixa para não recompilar shaders
const LIGHTS = [];
for (let i = 0; i < 10; i++) {
  const l = new THREE.PointLight(0xffaa55, 0, 160, 2);
  scene.add(l);
  LIGHTS.push({ l, t: 1, dur: 1, peak: 0, follow: null });
}

// ============================================================ configurações gráficas
const DEFAULT_GFX = {
  preset: 'Meio-dia', missionLighting: true, autoQ: true, photo: null, pbr: true, clouds: .75, groundK: 1.9,
  tint: '#ffffff', tintAmt: 0, saturation: 1.0, contrast: 1.0, brightness: 0, posterize: 0, dither: .6, vignette: .35, scanlines: 0, pixelated: false,
  cl1: '#ff3cc8', cl2: '#38e0ff', cl3: '#6cff4a', cl4: '#ff8a1e', colorLights: true, colorLightInt: 260, haloSize: 120, haloStrength: .7,
  colorShadows: false, lampInt: 45, lampShadows: false,
  headlights: true, headInt: 1800, headShadows: true, towerLight: true, towerInt: 14000, towerShadows: true, beams: .3, ao: false, aoStrength: 1, aoRadius: 6, shadowDark: .45, contactShadows: .75,
  baseColor: '#9fb4d8', baseInt: 0.35, skyLight: '#bcd7ff', groundLight: '#5a4a35', hemiInt: 0.9,
  sunColor: '#fff0d8', sunInt: 3.0, sunAz: 140, sunEl: 50,
  shadows: true, shadowType: 'PCF suave', shadowRes: 2048, shadowRadius: 4, shadowStrength: 1.0,
  shadowBias: -0.0005, shadowNormalBias: 0.5, shadowRange: 170,
  skyTop: '#2d6ad6', skyHorizon: '#bdd8f0', skyGround: '#6b6f68', stars: 0,
  fogSync: true, fogColor: '#bdd8f0', fogDensity: 0.0010,
  envInt: .35, camFill: .25, plasmaFx: true, allyMarks: true, nextArrow: true, gunAssist: 6, gunSeek: 3, flares: true, flareSize: .95, flareStrength: .6, flareBoom: 1, flareTwinkle: .25, flareSpin: 1,
  starExtra: .5, starFx: false, starRays: 6, starAngle: 15, starLen: 2.4, starStrength: .8, starThr: 1.4, starDisp: .3, starSpin: .35, starTwinkle: .3, starCenter: .25, starIso: .85, starIrreg: 1,
  exposure: 1.0, toneMap: 'ACES', bloom: true, bloomStrength: 0.6, bloomRadius: 0.45, bloomThreshold: 0.9,
  dynLights: true, explLight: 1.0, explColor: '#ffa050', fireBright: 1.0, particles: 1.0,
  searchlight: false, searchShadow: true, resolution: 1.0, sens: 0.0022, invertY: false,
  ctrl: 'Fácil', aimAssist: 1.0, padSens: 1.0, wheelSens: 1.0, ownFx: 0.35, heliCam: 24, mouseMode: 'Cursor', cursorTurn: 1.0, turretEdge: true, edgeBand: .16, edgeSpeed: 1.0,
  skyStops: null, clouds: 0.75, cloudHeight: 420, cloudColor: '#ffffff'
};
const PRESETS = {
  'Noite Ossari (retrô)': { baseColor: '#3a2060', baseInt: .16, skyLight: '#7a3ac0', groundLight: '#0a2a18', hemiInt: .42, sunColor: '#9affb8', sunInt: 3.4, sunAz: 225, sunEl: 18,
    shadowStrength: 1, shadowRes: 4096, shadowType: 'PCF suave', shadowRadius: 1.2, shadowRange: 200, shadowDark: .55, skyTop: '#05010d', skyHorizon: '#4a1460', skyGround: '#0a0410', stars: .9,
    fogSync: false, fogColor: '#2a0c3a', fogDensity: .0019, exposure: 1.15, bloomStrength: .9, bloomThreshold: .8, bloomRadius: .5, explColor: '#ff7a2a', explLight: 2.2, fireBright: 1.3,
    tint: '#9a6aff', tintAmt: .35, saturation: 1.35, contrast: 1.18, brightness: -.02, posterize: 0, dither: .8, vignette: .7, scanlines: .06, pixelated: false, resolution: 1, colorLightInt: 260 },
  'Inferno verde': { baseColor: '#1a3a1a', baseInt: .16, skyLight: '#3aff7a', groundLight: '#140800', hemiInt: .4, sunColor: '#d8ff5a', sunInt: 2.6, sunAz: 300, sunEl: 11, shadowRange: 260, shadowRadius: 1,
    skyTop: '#000a02', skyHorizon: '#1e5a14', skyGround: '#020500', stars: .4, fogSync: false, fogColor: '#0e2a0a', fogDensity: .0022, exposure: 1.2, bloomStrength: 1.2, bloomThreshold: .6,
    tint: '#7dff6a', tintAmt: .4, saturation: 1.3, contrast: 1.25, posterize: 0, vignette: .7, pixelated: false, resolution: 1, colorLightInt: 240, bloomThreshold: .8, cl1: '#ff2a2a', cl2: '#2affd0', cl3: '#ffe02a', cl4: '#a02aff' },
  'Crepúsculo vermelho': { baseColor: '#4a1a1a', baseInt: .2, skyLight: '#ff6a4a', groundLight: '#1a0a06', hemiInt: .6, sunColor: '#ff5a2a', sunInt: 3.2, sunAz: 260, sunEl: 7, shadowRange: 280,
    skyTop: '#0a0208', skyHorizon: '#a02810', skyGround: '#100404', stars: .3, fogSync: false, fogColor: '#3a0c0a', fogDensity: .0018, exposure: 1.1, bloomStrength: .9, bloomThreshold: .8,
    tint: '#ff6a4a', tintAmt: .28, saturation: 1.2, contrast: 1.2, posterize: 0, vignette: .65, pixelated: false, resolution: 1, colorLightInt: 200, cl1: '#2a6aff', cl2: '#ff2ad0', cl3: '#ffd02a', cl4: '#2affa0' },
  'Meio-dia': {},
  // céus em faixas (8 cores do zênite até abaixo do horizonte) + camada de nuvens — paletas próprias
  'Savana em faixas': { skyStops: ['#03104f', '#0a2f86', '#1663b8', '#3a8fd6', '#8cc4ee', '#d9e9f2', '#4a6a8a', '#0e1a2c'], clouds: .85, cloudColor: '#fff6ea', cloudHeight: 380,
    sunColor: '#ffe2b8', sunInt: 3.4, sunAz: 120, sunEl: 34, skyLight: '#9cc8ff', groundLight: '#5a4630', hemiInt: .95, baseColor: '#9fb4d8', baseInt: .32,
    fogSync: false, fogColor: '#b9d6ec', fogDensity: .0011, exposure: 1.0, bloomStrength: .55, stars: 0 },
  'Ártico âmbar': { skyStops: ['#4e1606', '#7a3312', '#a25a2c', '#c98450', '#eab486', '#f7dcc0', '#d8bba8', '#8a6a5c'], clouds: .7, cloudColor: '#ffd9b8', cloudHeight: 460,
    sunColor: '#ffb070', sunInt: 3.0, sunAz: 250, sunEl: 10, skyLight: '#ffc89a', groundLight: '#4a3a34', hemiInt: .8, baseColor: '#b89a8a', baseInt: .3,
    fogSync: false, fogColor: '#e6c6b0', fogDensity: .0013, exposure: 1.05, bloomStrength: .75, stars: 0 },
  'Invasão violeta': { skyStops: ['#2a0730', '#4a1556', '#6a2478', '#8a3696', '#b058b0', '#d88ac4', '#7a3a7a', '#2a0a2c'], clouds: .9, cloudColor: '#ffb8ff', cloudHeight: 340,
    sunColor: '#9affc0', sunInt: 2.6, sunAz: 300, sunEl: 20, skyLight: '#c07aff', groundLight: '#1a1030', hemiInt: .75, baseColor: '#6a3a8a', baseInt: .3,
    fogSync: false, fogColor: '#9a4a9a', fogDensity: .0017, exposure: 1.05, bloomStrength: 1.0, explColor: '#b0ff70', stars: .3 },
  // céus fotográficos (Poly Haven, CC0) — sol alinhado ao sol da foto; nuvens procedurais desligadas
  'Foto: Planalto ensolarado': { photo: 'kloofendal', clouds: 0, sunColor: '#fdffe8', sunInt: 3.2, sunAz: 55.7, sunEl: 47.9, skyLight: '#a8c4ec', groundLight: '#5a5040', hemiInt: .8, baseColor: '#aeb2bd', baseInt: .25,
    fogSync: false, fogColor: '#aeb2bd', fogDensity: .0010, exposure: 1.0, bloomStrength: .45, stars: 0 },
  'Foto: Fim de tarde': { photo: 'kloppenheim', clouds: 0, sunColor: '#ff9d44', sunInt: 1.6, sunAz: 51.3, sunEl: 7.4, skyLight: '#c0b8b0', groundLight: '#3a3028', hemiInt: .75, baseColor: '#bab8b7', baseInt: .3,
    fogSync: false, fogColor: '#bab8b7', fogDensity: .0012, exposure: 1.05, bloomStrength: .6, stars: 0, shadowRange: 240 },
  'Foto: Céu limpo': { photo: 'qwantani', clouds: 0, sunColor: '#faffde', sunInt: 3.4, sunAz: 54, sunEl: 28.1, skyLight: '#b8d0f0', groundLight: '#5a4a34', hemiInt: .85, baseColor: '#d7dfe8', baseInt: .25,
    fogSync: false, fogColor: '#d7dfe8', fogDensity: .0009, exposure: 1.0, bloomStrength: .45, stars: 0 },
  'Foto: Girassóis': { photo: 'sunflowers', clouds: 0, sunColor: '#fff0d0', sunInt: 3.2, sunAz: 53.8, sunEl: 43, skyLight: '#b4c8e0', groundLight: '#5a5030', hemiInt: .85, baseColor: '#c1c6c1', baseInt: .25,
    fogSync: false, fogColor: '#c1c6c1', fogDensity: .0010, exposure: 1.0, bloomStrength: .45, stars: 0 },
  'Oceano noturno': { skyStops: ['#000004', '#01030f', '#04102a', '#0a2246', '#16406a', '#2a6088', '#0a1a2a', '#020408'], clouds: .45, cloudColor: '#8aa4c8', cloudHeight: 420,
    sunColor: '#a8c0ff', sunInt: .8, sunAz: 40, sunEl: 40, skyLight: '#3a5a8a', groundLight: '#05080c', hemiInt: .3, baseColor: '#1a2a4a', baseInt: .14,
    fogSync: false, fogColor: '#122a44', fogDensity: .0015, exposure: 1.25, bloomStrength: 1.1, bloomThreshold: .7, stars: 1, searchlight: true },
  'Entardecer': { baseColor: '#8a6a7a', baseInt: 0.25, skyLight: '#ffb889', groundLight: '#40302a', hemiInt: 0.6, sunColor: '#ff9a4a', sunInt: 3.6, sunAz: 250, sunEl: 9, skyTop: '#3a4f8c', skyHorizon: '#ff9a5c', skyGround: '#4a3a3a', fogColor: '#d88a64', fogDensity: 0.0012, exposure: 1.05, bloomStrength: 0.8, shadowRange: 220 },
  'Sombras extremas': { baseColor: '#203040', baseInt: 0.04, skyLight: '#6080a0', groundLight: '#100c08', hemiInt: 0.12, sunColor: '#fff4e0', sunInt: 5.2, sunAz: 200, sunEl: 13, shadowStrength: 1.0, shadowRes: 4096, shadowRadius: 1.5, shadowRange: 240, skyTop: '#123a7a', skyHorizon: '#c9b89a', fogDensity: 0.0006, fogColor: '#c9b89a', exposure: 1.1, bloomStrength: 0.5 },
  'Noite de combate': { baseColor: '#1a2a4a', baseInt: 0.12, skyLight: '#2a3a6a', groundLight: '#05060a', hemiInt: 0.25, sunColor: '#8fa8ff', sunInt: 0.6, sunAz: 60, sunEl: 35, skyTop: '#02040c', skyHorizon: '#0e1a33', skyGround: '#020306', stars: 1, fogColor: '#0b1426', fogDensity: 0.0016, exposure: 1.25, bloomStrength: 1.1, bloomThreshold: 0.7, explLight: 1.6, searchlight: true },
  'Tempestade': { baseColor: '#5a6470', baseInt: 0.3, skyLight: '#8a949e', groundLight: '#2a2a2a', hemiInt: 0.7, sunColor: '#c8d0d8', sunInt: 0.9, sunAz: 100, sunEl: 60, shadowStrength: 0.35, skyTop: '#3c434b', skyHorizon: '#78828c', skyGround: '#3a3d40', fogColor: '#6e7882', fogDensity: 0.0035, exposure: 0.95 },
  'Céu Ossari': { baseColor: '#3a1a4a', baseInt: 0.3, skyLight: '#b06aff', groundLight: '#103020', hemiInt: 0.7, sunColor: '#7dff9a', sunInt: 2.6, sunAz: 320, sunEl: 22, skyTop: '#1a0630', skyHorizon: '#c04aa0', skyGround: '#20102a', fogColor: '#7a3a8a', fogDensity: 0.0016, bloomStrength: 1.0, explColor: '#a0ff60', stars: 0.5 }
};
const KEEP_KEYS = ['envInt', 'camFill', 'starIso', 'starIrreg', 'plasmaFx', 'allyMarks', 'nextArrow', 'gunAssist', 'gunSeek', 'flareBoom', 'turretEdge', 'edgeBand', 'edgeSpeed', 'flares', 'flareSize', 'flareStrength', 'flareTwinkle', 'flareSpin', 'starExtra', 'starSpin', 'starTwinkle', 'starCenter', 'starFx', 'starRays', 'starAngle', 'starLen', 'starStrength', 'starThr', 'starDisp', 'particles', 'sens', 'invertY', 'missionLighting', 'shadows', 'searchShadow', 'ctrl', 'aimAssist', 'padSens', 'wheelSens', 'ownFx', 'heliCam', 'mouseMode', 'cursorTurn', 'pbr', 'autoQ', 'groundK'];
const easy = () => S.ctrl !== 'Clássico';
const S = Object.assign({}, DEFAULT_GFX, PRESETS['Noite Ossari (retrô)'], { preset: 'Noite Ossari (retrô)' }, store.get('ch_gfx8', {}));
if (!store.get('ch_light9')) { S.colorShadows = false; store.set('ch_light9', 1); }
if (!store.get('ch_light8')) { S.colorLights = true; if (!(S.colorLightInt >= 150)) S.colorLightInt = 260; if (S.lampInt > 50) S.lampInt = 45; store.set('ch_light8', 1); } // base escura, iluminada pelas cores
if (!store.get('ch_starv6')) { Object.assign(S, { starFx: false, flares: true, flareSize: .95, flareStrength: .6 }); store.set('ch_starv6', 1); } // estrelas direcionais por luz (filtro de tela desligado)

// céu
const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false,
  uniforms: { top: { value: new THREE.Color() }, horizon: { value: new THREE.Color() }, bottom: { value: new THREE.Color() }, sunDir: { value: sunDir }, sunColor: { value: new THREE.Color() }, stars: { value: 0 },
    stops: { value: Array.from({ length: 8 }, () => new THREE.Color()) }, useStops: { value: 0 } },
  vertexShader: `varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }`,
  fragmentShader: `uniform vec3 top,horizon,bottom,sunColor; uniform vec3 sunDir; uniform float stars; uniform vec3 stops[8]; uniform float useStops; varying vec3 vDir;
  // degradê em 8 faixas (estilo dos céus dos jogos de 1998): do zênite (faixa 0) até abaixo do horizonte (faixa 7)
  vec3 band(float h){ float e = asin(clamp(h, -1.0, 1.0)) / 1.5708; float x = clamp((1.0 - e) / 1.25 * 7.0, 0.0, 6.999);
    // as faixas ficam mais estreitas perto do horizonte
    x = clamp(pow((1.0 - clamp(e, -0.25, 1.0)) / 1.25, 0.62) * 7.0, 0.0, 6.999);
    int i = int(floor(x)); float f = smoothstep(0.0, 1.0, fract(x)); vec3 a = stops[0], b = stops[1];
    for (int k = 0; k < 7; k++) { if (k == i) { a = stops[k]; b = stops[k + 1]; } }
    return mix(a, b, f); }
  void main(){ vec3 d = normalize(vDir); float h = d.y;
    vec3 col = useStops > 0.5 ? band(h) : (h > 0.0 ? mix(horizon, top, pow(max(h, 1e-4), 0.55)) : mix(horizon, bottom, pow(clamp(-h*3.0, 1e-4, 1.0), 0.5)));
    float s = max(dot(d, normalize(sunDir)), 0.0);
    col += sunColor * (pow(max(s, 1e-4), 900.0) * 10.0 + pow(max(s, 1e-4), 14.0) * 0.3);
    if (stars > 0.0 && h > 0.02) { vec3 q = d * 380.0; vec3 p = floor(q); float r = fract(sin(dot(p, vec3(12.9898,78.233,37.719))) * 43758.5453); float dd = length(fract(q) - 0.5); col += vec3(step(0.9975, r) * smoothstep(0.32, 0.0, dd)) * stars * 1.4 * smoothstep(0.02,0.3,h); }
    gl_FragColor = vec4(col, 1.0); }`
});
const sky = new THREE.Mesh(new THREE.SphereGeometry(3000, 32, 16), skyMat); sky.layers.set(1);
sky.frustumCulled = false; sky.renderOrder = -10;
scene.add(sky);
scene.fog = new THREE.FogExp2(0xbdd8f0, 0.001);
// camada plana de nuvens (textura procedural própria), presa à câmera em XZ, rolando com o vento
const CLOUD_TEX = (() => {
  const N = 512, cv = document.createElement('canvas'); cv.width = cv.height = N; const g = cv.getContext('2d'); const im = g.createImageData(N, N);
  const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
  const vn = (x, y, P) => { const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, w = v => v * v * (3 - 2 * v);
    const a = hash(xi % P, yi % P), b = hash((xi + 1) % P, yi % P), c = hash(xi % P, (yi + 1) % P), d = hash((xi + 1) % P, (yi + 1) % P);
    return a + (b - a) * w(xf) + (c - a) * w(yf) + (a - b - c + d) * w(xf) * w(yf); };
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let v = 0, amp = .55, f = 4; for (let o = 0; o < 5; o++) { v += vn(x / N * f, y / N * f, f) * amp; amp *= .5; f *= 2; }
    const a = Math.max(0, Math.min(1, (v - .42) * 2.6)); const i = (y * N + x) * 4;
    const sh = 200 + 55 * Math.min(1, v * 1.2); im.data[i] = sh; im.data[i + 1] = sh; im.data[i + 2] = sh; im.data[i + 3] = a * 255;
  }
  g.putImageData(im, 0, 0); const tx = new THREE.CanvasTexture(cv); tx.wrapS = tx.wrapT = THREE.RepeatWrapping; tx.repeat.set(6, 6); tx.colorSpace = THREE.SRGBColorSpace; return tx;
})();
const cloudMat = new THREE.MeshBasicMaterial({ map: CLOUD_TEX, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: true, color: 0xffffff, opacity: .8 });
const clouds = new THREE.Mesh(new THREE.PlaneGeometry(5200, 5200), cloudMat); clouds.rotation.x = -Math.PI / 2; clouds.renderOrder = -5; clouds.frustumCulled = false; scene.add(clouds);
// troca de céu no meio da missão: interpola faixas, neblina e luzes até o ambiente 'name' em 'sec' segundos
const SKY_KEYS_C = ['skyTop', 'skyHorizon', 'skyGround', 'fogColor', 'sunColor', 'skyLight', 'groundLight', 'baseColor', 'cloudColor'];
const SKY_KEYS_N = ['fogDensity', 'sunInt', 'hemiInt', 'baseInt', 'stars', 'clouds', 'sunEl', 'sunAz', 'exposure'];
let skyFade = null; const cloudWind = new THREE.Vector2();
function skyTransition(name, sec = 6) {
  const P = Object.assign({}, DEFAULT_GFX, PRESETS[name] || {});
  if (S.photo) { S.photo = null; S.clouds = .75; } // saindo de um céu fotográfico: volta ao céu em faixas
  skyFade = { t: 0, dur: sec, name, from: Object.fromEntries([...SKY_KEYS_C, ...SKY_KEYS_N, 'skyStops'].map(k => [k, Array.isArray(S[k]) ? S[k].slice() : S[k]])), to: P };
}
const _ca = new THREE.Color(), _cb = new THREE.Color();
function updateSky(dt) {
  // nuvens paradas no mundo (o plano acompanha a câmera, a textura compensa) + vento
  cloudWind.x += dt * .0016; cloudWind.y += dt * .0009; WATER_U.uTime.value += dt;
  clouds.position.set(camera.position.x, (region ? region.baseH : 0) + S.cloudHeight, camera.position.z);
  const tile = 5200 / 6; CLOUD_TEX.offset.set((cloudWind.x + camera.position.x / tile) % 1, (cloudWind.y - camera.position.z / tile) % 1);
  if (!skyFade) return;
  skyFade.t += dt; const k = Math.min(1, skyFade.t / skyFade.dur), e = k * k * (3 - 2 * k), F = skyFade.from, T = skyFade.to;
  for (const key of SKY_KEYS_C) if (F[key] && T[key]) S[key] = '#' + _ca.set(F[key]).lerp(_cb.set(T[key]), e).getHexString();
  for (const key of SKY_KEYS_N) if (typeof F[key] === 'number' && typeof T[key] === 'number') S[key] = F[key] + (T[key] - F[key]) * e;
  const fs = F.skyStops || skyStopsOf(F), ts = T.skyStops || skyStopsOf(T);
  S.skyStops = fs.map((c, i) => '#' + _ca.set(c).lerp(_cb.set(ts[i]), e).getHexString());
  applySky();
  if (k >= 1) { S.preset = skyFade.name; S.photo = T.photo || null; if (typeof T.clouds === 'number') S.clouds = T.clouds; skyFade = null; applySky(); }
}
// faixas derivadas das 3 cores antigas, para ambientes sem 'skyStops'
function skyStopsOf(P) {
  const top = new THREE.Color(P.skyTop), hor = new THREE.Color(P.skyHorizon), gr = new THREE.Color(P.skyGround);
  return [0, .25, .5, .75, .92, 1, 1.25, 1.6].map(x => '#' + (x <= 1 ? top.clone().lerp(hor, Math.pow(x, 1.6)) : hor.clone().lerp(gr, Math.min(1, x - 1))).getHexString());
}
// albedo do chão (mais baixo = chão mais escuro; quem ilumina é a luz do jogo: sol, lâmpadas, explosões)
const GROUND_K = { value: 1.9 };
// água: reflexo do céu por Fresnel (de longe/rasante ela espelha o horizonte), brilho do sol e ondulação
const WATER_U = { uTop: { value: new THREE.Color() }, uHor: { value: new THREE.Color() }, uSun: { value: new THREE.Color() }, uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uTime: { value: 0 } };
function waterMat() {
  const m = new THREE.MeshStandardMaterial({ color: '#0b1f29', roughness: .16, metalness: 0, transparent: true, opacity: .9, depthWrite: true });
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, WATER_U);
    // ondas de Gerstner (trocoidais): os pontos andam em círculo, formando cristas finas e vales largos; normal analítica
    sh.vertexShader = 'varying vec3 vWPos; varying float vGH; uniform float uTime;\n' +
      'void gerst(vec2 d, float L, float A, float Q, vec2 p, inout vec3 o, inout vec3 n) { float k = 6.2832 / L, c = sqrt(9.8 / k), f = k * (dot(d, p) - c * uTime);' +
      ' o.xy += d * Q * A * cos(f); o.z += A * sin(f); n.xy -= d * k * A * cos(f); n.z -= Q * k * A * sin(f); }\n' +
      sh.vertexShader.replace('#include <beginnormal_vertex>', `vec3 gO = vec3(0.0), gN = vec3(0.0, 0.0, 1.0); vec2 gp = position.xy;
        gerst(normalize(vec2(1.0, .3)), 58.0, .5, .6, gp, gO, gN);
        gerst(normalize(vec2(-.4, 1.0)), 31.0, .3, .65, gp, gO, gN);
        gerst(normalize(vec2(.8, -.7)), 17.0, .16, .65, gp, gO, gN);
        gerst(normalize(vec2(-.9, -.3)), 9.0, .08, .55, gp, gO, gN);
        vGH = gO.z;
        vec3 objectNormal = normalize(gN);
        #ifdef USE_TANGENT
        vec3 objectTangent = vec3(tangent.xyz);
        #endif`).replace('#include <begin_vertex>', 'vec3 transformed = vec3(position) + gO;')
        .replace('#include <project_vertex>', '#include <project_vertex>\n vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = 'varying vec3 vWPos; varying float vGH; uniform vec3 uTop, uHor, uSun, uSunDir; uniform float uTime;\n' + sh.fragmentShader.replace('#include <fog_fragment>', `
      vec3 Vw = normalize(cameraPosition - vWPos);
      vec2 q = vWPos.xz * 0.06; float tt = uTime;
      // normal = onda grande (normal geométrica de Gerstner, já em 'normal' no espaço da câmera) + ondulações pequenas em várias escalas/direções
      vec3 Ng = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
      vec2 dn = vec2(0.0); float amp = .05, fq = 1.0;
      for (int i = 0; i < 5; i++) { float a = float(i) * 2.399; vec2 dir = vec2(cos(a), sin(a));
        float ph = dot(q * fq * 3.0, dir) + tt * (1.1 + float(i) * .35);
        dn += dir * cos(ph) * amp; amp *= .62; fq *= 1.85; }
      float far0 = smoothstep(40.0, 500.0, length(cameraPosition - vWPos));
      vec3 Nw = normalize(Ng + vec3(dn.x, 0.0, dn.y) * (1.0 - far0 * .7));
      float fr = clamp(0.03 + 0.97 * pow(1.0 - max(dot(Nw, Vw), 0.0), 5.0), 0.0, 1.0);
      vec3 Rw = reflect(-Vw, Nw);
      // reflexo rasante = horizonte (o que se vê logo acima da linha do horizonte); só sobe ao zênite com reflexo bem inclinado
      vec3 skyR = mix(uHor, uTop, smoothstep(0.12, 0.7, Rw.y));
      float sd = max(dot(Rw, uSunDir), 0.0);
      float sp = pow(sd, 350.0) + pow(sd, 40.0) * .12 + step(.9985, sd) * 1.5; // ponto do sol + faixa larga + cintilação
      // presença das ondas: costas das ondas (viradas contra a luz) mais escuras, cristas mais claras com um verde
      // translúcido (luz atravessando a crista) e espuma fina nas cristas mais altas
      float lam = clamp(dot(Nw, normalize(uSunDir + vec3(0.0, .35, 0.0))) * .5 + .5, 0.0, 1.0);
      float crest = smoothstep(-.35, .7, vGH), near0 = 1.0 - far0;
      gl_FragColor.rgb *= mix(.5, 1.2, lam * .6 + crest * .4);
      gl_FragColor.rgb += vec3(.015, .07, .06) * crest * near0;
      float foam = smoothstep(.6, .95, vGH) * (.55 + .45 * sin(dot(q, vec2(13.0, 7.0)) + tt * 2.3));
      gl_FragColor.rgb += vec3(.55, .6, .6) * foam * .18 * near0;
      // mantém o que a luz do jogo produziu (reflexos de lâmpadas, explosões, faróis) e soma o céu refletido
      gl_FragColor.rgb = gl_FragColor.rgb * (1.0 - fr * 0.35) + skyR * fr * (0.75 + .35 * crest) + uSun * sp * 8.0;
      gl_FragColor.rgb += skyR * pow(max(dot(Rw, normalize(vec3(uSunDir.x, max(uSunDir.y, .15), uSunDir.z))), 0.0), 60.0) * .6 * near0; // brilho mesmo de noite/nublado
      gl_FragColor.a = mix(gl_FragColor.a, 1.0, fr);
      // de longe a água assume o brilho do horizonte/névoa, como o terreno ao redor (evita a faixa escura no fundo)
      float farW = smoothstep(120.0, 650.0, length(cameraPosition - vWPos));
      gl_FragColor.rgb = mix(gl_FragColor.rgb, max(gl_FragColor.rgb, uHor), farW * 0.85);
      #include <fog_fragment>`);
  };
  return m;
}
function applySky() {
  const st = S.skyStops || skyStopsOf(S);
  st.forEach((c, i) => skyMat.uniforms.stops.value[i].set(c)); skyMat.uniforms.useStops.value = 1;
  skyMat.uniforms.sunColor.value.set(S.sunColor).multiplyScalar(Math.min(1.5, S.sunInt / 3)); skyMat.uniforms.stars.value = S.stars;
  const fogCol = S.fogSync ? (S.skyStops ? S.skyStops[5] : S.skyHorizon) : S.fogColor;
  scene.fog.color.set(fogCol); scene.fog.density = S.fogDensity;
  cloudMat.opacity = S.clouds; clouds.visible = S.clouds > .01;
  cloudMat.color.set(S.cloudColor || '#ffffff').multiplyScalar(.35 + .65 * Math.min(1, S.sunInt / 3 + S.hemiInt * .3));
  if (typeof ambient !== 'undefined') { const fill = 1 - (S.shadowDark || 0) * .85; ambient.color.set(S.baseColor); ambient.intensity = S.baseInt * fill; hemi.color.set(S.skyLight); hemi.groundColor.set(S.groundLight); hemi.intensity = S.hemiInt * fill; sun.color.set(S.sunColor); sun.intensity = S.sunInt;
    sunDir.set(Math.cos(S.sunEl * DEG) * Math.sin(S.sunAz * DEG), Math.sin(S.sunEl * DEG), Math.cos(S.sunEl * DEG) * Math.cos(S.sunAz * DEG)); }
  for (const P of [SMOKE, FIRE]) if (P) { P.mat.uniforms.fogD.value = S.fogDensity; P.mat.uniforms.fogC.value.set(fogCol); }
  renderer.toneMappingExposure = S.exposure;
  GROUND_K.value = S.groundK ?? 1.9;
  // água reflete o céu atual (faixas: zênite e horizonte; foto: cor da neblina/horizonte)
  WATER_U.uTop.value.set(st[2]); WATER_U.uHor.value.set(S.photo ? S.fogColor : st[5]);
  if (S.photo) WATER_U.uTop.value.lerp(_ca.set(S.fogColor), .65); // céu de foto: o zênite das faixas não bate com a foto e deixava a água azul demais
  { _ca.set(fogCol); if (_ca.r + _ca.g + _ca.b > WATER_U.uHor.value.r + WATER_U.uHor.value.g + WATER_U.uHor.value.b) WATER_U.uHor.value.lerp(_ca, .6); }
  if (S.photo) WATER_U.uTop.value.set(S.skyLight);
  WATER_U.uSun.value.set(S.sunColor).multiplyScalar(Math.min(2, S.sunInt / 3) * (S.sunEl > 0 ? 1 : 0));
  if (typeof sunDir !== 'undefined') WATER_U.uSunDir.value.copy(sunDir).normalize();
  setPhotoSky(S.photo);
}
// céu fotográfico: fundo equiretangular 2K + iluminação de ambiente (PMREM) a partir da versão 512
// ILUMINAÇÃO "DE ENGENHARIA" (como o RealView do SolidWorks e os estilos sombreados do AutoCAD):
// 1) IBL: o próprio céu da cena vira mapa de ambiente (PMREM), então metal e pintura refletem o céu e as sombras
//    nunca ficam pretas chapadas; refeito só quando as cores do céu mudam (nunca por quadro)
// 2) luz de preenchimento presa à câmera, fraca e sem sombra: toda face virada para você fica legível
const SKYENV = { key: '', rt: null, pm: null };
function skyEnvUpdate() {
  if (PHOTO.cur) return; // céu de foto já tem seu próprio ambiente
  const key = S.skyTop + S.skyHorizon + S.skyGround;
  if (key !== SKYENV.key) {
    SKYENV.key = key;
    try {
      SKYENV.pm = SKYENV.pm || new THREE.PMREMGenerator(renderer);
      const sc = new THREE.Scene(), m = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), skyMat); sc.add(m);
      const rt = SKYENV.pm.fromScene(sc, 0, .1, 300); if (SKYENV.rt) SKYENV.rt.dispose(); SKYENV.rt = rt; m.geometry.dispose();
    } catch (e) { SKYENV.rt = null; }
  }
  scene.environment = S.envInt > 0 && SKYENV.rt ? SKYENV.rt.texture : null; scene.environmentIntensity = S.envInt;
  CAMFILL.intensity = S.camFill;
}
const CAMFILL = new THREE.DirectionalLight(0xffffff, 0); CAMFILL.castShadow = false; scene.add(CAMFILL, CAMFILL.target);
function updateCamFill() { if (!CAMFILL.intensity) return; CAMFILL.position.copy(camera.position).add(_cf.set(0, 4, 0)); camera.getWorldDirection(_cf); CAMFILL.target.position.copy(camera.position).addScaledVector(_cf, 50); }
const _cf = new THREE.Vector3();
const PHOTO = { cur: null, bg: {}, env: {}, loader: new THREE.TextureLoader() };
function setPhotoSky(name) {
  if (PHOTO.cur === name) return; PHOTO.cur = name;
  if (!name) { scene.background = null; scene.environment = null; sky.visible = true; skyEnvUpdate(); return; }
  const ready = () => { if (PHOTO.cur !== name) return; scene.background = PHOTO.bg[name]; scene.environment = PHOTO.env[name] || null; scene.environmentIntensity = .5; sky.visible = false; };
  if (PHOTO.bg[name]) return ready();
  PHOTO.loader.load('assets/sky/' + name + '.jpg', tx => {
    tx.mapping = THREE.EquirectangularReflectionMapping; tx.colorSpace = THREE.SRGBColorSpace; PHOTO.bg[name] = tx;
    PHOTO.loader.load('assets/sky/' + name + '_env.jpg', te => {
      te.mapping = THREE.EquirectangularReflectionMapping; te.colorSpace = THREE.SRGBColorSpace;
      try { const pm = new THREE.PMREMGenerator(renderer); PHOTO.env[name] = pm.fromEquirectangular(te).texture; pm.dispose(); } catch (e) { }
      te.dispose(); ready();
    }, undefined, ready);
  }, undefined, () => { PHOTO.cur = null; });
}

// ============================================================ texturas procedurais
function canvasTex(size, draw, srgb = true) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'); draw(g, size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return t;
}
function noiseFill(g, s, lo, hi, tint = [1, 1, 1]) {
  const img = g.createImageData(s, s);
  for (let i = 0; i < s * s; i++) {
    const v = lo + Math.random() * (hi - lo);
    img.data[i * 4] = v * tint[0]; img.data[i * 4 + 1] = v * tint[1]; img.data[i * 4 + 2] = v * tint[2]; img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
}
const TEX = {
  detail: canvasTex(256, (g, s) => {
    noiseFill(g, s, 200, 255);
    for (let i = 0; i < 260; i++) { g.fillStyle = `rgba(${Math.random() < .5 ? '0,0,0' : '255,255,255'},${rand(.03, .09)})`; g.beginPath(); g.arc(rand(0, s), rand(0, s), rand(3, 22), 0, TAU); g.fill(); }
  }),
  camo: canvasTex(256, (g, s) => {
    g.fillStyle = '#5d6539'; g.fillRect(0, 0, s, s);
    const cols = ['#3c4224', '#7d7648', '#2b2d1d', '#6a6e3e'];
    for (let i = 0; i < 70; i++) { g.fillStyle = pick(cols); g.beginPath(); g.ellipse(rand(0, s), rand(0, s), rand(8, 34), rand(5, 18), rand(0, 3), 0, TAU); g.fill(); }
    const d = g.getImageData(0, 0, s, s); for (let i = 0; i < d.data.length; i += 4) { const n = rand(-14, 14); d.data[i] += n; d.data[i + 1] += n; d.data[i + 2] += n; } g.putImageData(d, 0, 0);
  }),
  concrete: canvasTex(256, (g, s) => {
    noiseFill(g, s, 150, 185);
    g.strokeStyle = 'rgba(40,40,40,.35)'; g.lineWidth = 2;
    for (let i = 0; i <= s; i += 64) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, s); g.stroke(); g.beginPath(); g.moveTo(0, i); g.lineTo(s, i); g.stroke(); }
    for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(30,25,20,${rand(.05, .15)})`; g.beginPath(); g.arc(rand(0, s), rand(0, s), rand(4, 20), 0, TAU); g.fill(); }
  }),
  pad: canvasTex(256, (g, s) => {
    noiseFill(g, s, 70, 95);
    g.strokeStyle = '#e8e2c8'; g.lineWidth = 10; g.beginPath(); g.arc(s / 2, s / 2, s * .4, 0, TAU); g.stroke();
    g.fillStyle = '#e8e2c8'; g.font = 'bold 120px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('H', s / 2, s / 2 + 6);
  }),
  scorch: canvasTex(128, (g, s) => {
    const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    gr.addColorStop(0, 'rgba(8,6,4,.95)'); gr.addColorStop(.5, 'rgba(15,12,8,.7)'); gr.addColorStop(1, 'rgba(20,15,10,0)');
    g.fillStyle = gr; g.fillRect(0, 0, s, s);
  }),
  dot: canvasTex(64, (g, s) => {
    const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(.35, 'rgba(255,255,255,.6)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, s, s);
  }, false),
  blob: canvasTex(128, (g, s) => {
    const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(.38, 'rgba(255,255,255,.85)'); gr.addColorStop(.7, 'rgba(255,255,255,.3)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, s, s);
  }, false),
  // brilho de "estrela": núcleo forte, halo redondo e raios finos (como uma luz vista de longe à noite)
  star: (() => {
    const s = 256, c = document.createElement('canvas'); c.width = c.height = s; const g = c.getContext('2d');
    const img = g.createImageData(s, s);
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const dx = (x + .5) / s * 2 - 1, dy = (y + .5) / s * 2 - 1, r = Math.hypot(dx, dy);
      if (r >= 1) continue;
      const core = Math.exp(-r * r * 160) * 1.0 + Math.exp(-r * r * 22) * .38 + Math.exp(-r * 5.5) * .2;
      // raios: cruz principal fina e diagonal mais fraca, que somem até a borda
      const ax = Math.abs(dx), ay = Math.abs(dy), d1 = Math.abs(dx - dy) * .7071, d2 = Math.abs(dx + dy) * .7071;
      const spk = (Math.exp(-ay * ay * 9000) + Math.exp(-ax * ax * 9000)) * Math.pow(1 - r, 2.2) * .85
                + (Math.exp(-d1 * d1 * 14000) + Math.exp(-d2 * d2 * 14000)) * Math.pow(1 - r, 3.5) * .3;
      const a = Math.min(1, (core + spk) * Math.pow(1 - r, .6));
      const i = (y * s + x) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = 255; img.data[i + 3] = a * 255;
    }
    g.putImageData(img, 0, 0); const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace; return tx;
  })(),
  softGlow: (() => {
    const s = 256, c = document.createElement('canvas'); c.width = c.height = s; const g = c.getContext('2d');
    const img = g.createImageData(s, s);
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const dx = (x + .5) / s * 2 - 1, dy = (y + .5) / s * 2 - 1, r = Math.min(1, Math.hypot(dx, dy));
      // núcleo pequeno + dispersão longa que some suavemente até a borda
      const a = (Math.exp(-r * r * 40) * .35 + Math.exp(-r * r * 3.5) * .45 + Math.pow(1 - r, 1.4) * .35) * Math.pow(1 - r, 1.1);
      const i = (y * s + x) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = 255; img.data[i + 3] = Math.round(Math.min(1, a) * 255);
    }
    g.putImageData(img, 0, 0);
    const t = new THREE.CanvasTexture(c); return t;
  })(),
  smoke: canvasTex(64, (g, s) => {
    for (let i = 0; i < 14; i++) {
      const x = s / 2 + rand(-10, 10), y = s / 2 + rand(-10, 10), r = rand(10, 22);
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, 'rgba(255,255,255,.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, s, s);
    }
  }, false)
};

// ============================================================ materiais
const glow = (r, g, b) => new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b) });
const M = {
  concrete: new THREE.MeshStandardMaterial({ color: '#b5b2a8', roughness: .92, map: TEX.concrete }),
  base: new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: .95, map: TEX.concrete }),
  pad: new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: .9, map: TEX.pad }),
  metal: new THREE.MeshStandardMaterial({ color: '#80868c', roughness: .45, metalness: .6 }),
  dark: new THREE.MeshStandardMaterial({ color: '#33373b', roughness: .55, metalness: .5 }),
  white: new THREE.MeshStandardMaterial({ color: '#dcdcd2', roughness: .55, metalness: .1 }),
  red: new THREE.MeshStandardMaterial({ color: '#a83226', roughness: .6 }),
  camo: new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: .8, metalness: .1, map: TEX.camo }),
  track: new THREE.MeshStandardMaterial({ color: '#26231f', roughness: .95 }),
  glass: new THREE.MeshStandardMaterial({ color: '#1b2a3a', roughness: .08, metalness: .9 }),
  win: glow(1.3, 1.1, .7),
  lamp: glow(1.8, 1.5, 1.0),
  redLamp: glow(5, .3, .2),
  ruin: new THREE.MeshStandardMaterial({ color: '#1d1a17', roughness: 1 }),
  hull: new THREE.MeshStandardMaterial({ color: '#2f2640', roughness: .3, metalness: .8 }),
  hull2: new THREE.MeshStandardMaterial({ color: '#4a3d5e', roughness: .25, metalness: .85 }),
  glowG: glow(.5, 4.5, 1.3),
  glowM: glow(4.5, .5, 3.2),
  glowO: glow(5, 1.6, .2),
  drone: new THREE.MeshStandardMaterial({ color: '#d86a1c', roughness: .4, metalness: .3 }),
  trunk: new THREE.MeshStandardMaterial({ color: '#4a3a2a', roughness: 1 }),
  leaf: new THREE.MeshStandardMaterial({ color: '#4d6a2c', roughness: .95, flatShading: true }),
  leafV: new THREE.MeshStandardMaterial({ color: '#d6d6d6', vertexColors: true, roughness: .95, flatShading: true }), // copas no estilo do Lendas do Oriente (cor por vértice)
  rock: new THREE.MeshStandardMaterial({ color: '#7c756a', roughness: .9, flatShading: true }),
  scorch: new THREE.MeshBasicMaterial({ map: TEX.scorch, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }),
  lampLens: new THREE.MeshBasicMaterial({ color: new THREE.Color('#fff4e0').multiplyScalar(2) }),
  blob: new THREE.MeshBasicMaterial({ map: TEX.blob, color: 0x000000, transparent: true, opacity: .75, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, fog: false }),
  ring: new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 2.4, .4), transparent: true, opacity: .9 }),
  beam: new THREE.MeshBasicMaterial({ color: new THREE.Color(1.5, 1.2, .2), transparent: true, opacity: .18, depthWrite: false, blending: THREE.AdditiveBlending }),
  shock: new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 2, 1), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide })
};
// ===================== RIQUEZA VISUAL: painéis sci-fi (cor + relevo + aspereza + frisos de luz) =====================
// Tudo desenhado em canvas (sem arquivos externos). Um "mapa de altura" gera o mapa de normais, então as juntas
// dos painéis, rebites e chanfros reagem à luz de verdade (inclusive às luzes coloridas da base e ao farol).
function panelSet(seed, o) {
  let s0 = seed * 9301 + 49297; const rnd = () => ((s0 = (s0 * 9301 + 49297) % 233280) / 233280);
  const N = 512, mk = () => { const c = document.createElement('canvas'); c.width = c.height = N; return [c, c.getContext('2d')]; };
  const [cc, gc] = mk(), [ch, gh] = mk(), [cr, gr] = mk(), [ce, ge] = mk();
  // base: ruído fino + manchas
  const img = gc.createImageData(N, N); for (let k = 0; k < img.data.length; k += 4) { const v = o.base + (rnd() - .5) * o.noise; img.data[k] = v * o.tint[0]; img.data[k + 1] = v * o.tint[1]; img.data[k + 2] = v * o.tint[2]; img.data[k + 3] = 255; } gc.putImageData(img, 0, 0);
  gh.fillStyle = '#808080'; gh.fillRect(0, 0, N, N); gr.fillStyle = `rgb(${o.rough},${o.rough},${o.rough})`; gr.fillRect(0, 0, N, N); ge.fillStyle = '#000'; ge.fillRect(0, 0, N, N);
  // painéis: divisão recursiva em retângulos de tamanhos variados
  const rects = []; const split = (x, y, w, h, d) => { if (d > 3 || (w < 90 && h < 90) || (d > 1 && rnd() < .3)) { rects.push([x, y, w, h]); return; }
    if (w > h ? rnd() < .8 : rnd() < .2) { const c = Math.round(w * (.3 + rnd() * .4)); split(x, y, c, h, d + 1); split(x + c, y, w - c, h, d + 1); }
    else { const c = Math.round(h * (.3 + rnd() * .4)); split(x, y, w, c, d + 1); split(x, y + c, w, h - c, d + 1); } };
  split(0, 0, N, N, 0);
  for (const [x, y, w, h] of rects) {
    const sh = (rnd() - .5) * o.panelVar; // cada painel com tom e aspereza próprios
    gc.fillStyle = sh > 0 ? `rgba(255,255,255,${sh})` : `rgba(0,0,0,${-sh})`; gc.fillRect(x + 2, y + 2, w - 4, h - 4);
    const rr = clamp(o.rough + (rnd() - .5) * 60, 20, 250); gr.fillStyle = `rgb(${rr},${rr},${rr})`; gr.fillRect(x + 2, y + 2, w - 4, h - 4);
    // chanfro: borda levemente mais alta, junta funda
    gh.fillStyle = '#9a9a9a'; gh.fillRect(x + 3, y + 3, w - 6, h - 6); gh.fillStyle = '#8c8c8c'; gh.fillRect(x + 7, y + 7, w - 14, h - 14);
    gc.strokeStyle = 'rgba(0,0,0,.55)'; gc.lineWidth = 2.5; gc.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3);
    // rebites nos cantos
    if (rnd() < o.rivets) for (const [rx, ry] of [[x + 9, y + 9], [x + w - 9, y + 9], [x + 9, y + h - 9], [x + w - 9, y + h - 9]]) {
      gh.fillStyle = '#c8c8c8'; gh.beginPath(); gh.arc(rx, ry, 2.6, 0, TAU); gh.fill(); gc.fillStyle = 'rgba(255,255,255,.25)'; gc.beginPath(); gc.arc(rx, ry, 2.2, 0, TAU); gc.fill(); }
    // grade de ventilação / detalhe
    if (rnd() < o.vents && w > 70 && h > 40) { const vx = x + w * .2, vy = y + h * .35, vw = w * .6; for (let k = 0; k < 6; k++) { gh.fillStyle = '#5a5a5a'; gh.fillRect(vx, vy + k * 5, vw, 2.4); gc.fillStyle = 'rgba(0,0,0,.45)'; gc.fillRect(vx, vy + k * 5, vw, 2.4); } }
    // friso de luz (emissivo) em algumas juntas
    if (rnd() < o.strips) { const horiz = rnd() < .6; ge.fillStyle = '#fff'; gc.fillStyle = 'rgba(255,255,255,.4)';
      if (horiz) { const yy = y + (rnd() < .5 ? 5 : h - 7); ge.fillRect(x + 12, yy, w - 24, 2); gc.fillRect(x + 12, yy, w - 24, 2); }
      else { const xx = x + (rnd() < .5 ? 5 : w - 7); ge.fillRect(xx, y + 12, 2, h - 24); gc.fillRect(xx, y + 12, 2, h - 24); } }
    // faixa de perigo (amarela/preta) rara
    if (rnd() < o.hazard && w > 80) { gc.save(); gc.beginPath(); gc.rect(x + 4, y + h - 16, w - 8, 10); gc.clip(); for (let k = -20; k < w + 20; k += 14) { gc.fillStyle = (k / 14 | 0) % 2 ? 'rgba(20,20,20,.8)' : 'rgba(220,170,40,.75)'; gc.beginPath(); gc.moveTo(x + k, y + h - 6); gc.lineTo(x + k + 7, y + h - 6); gc.lineTo(x + k + 17, y + h - 16); gc.lineTo(x + k + 10, y + h - 16); gc.fill(); } gc.restore(); }
  }
  // sujeira escorrida (de cima para baixo) e desgaste
  for (let k = 0; k < o.grime; k++) { const x = rnd() * N, y = rnd() * N, h = 30 + rnd() * 140; const gg = gc.createLinearGradient(0, y, 0, y + h); gg.addColorStop(0, `rgba(10,8,6,${.12 + rnd() * .15})`); gg.addColorStop(1, 'rgba(10,8,6,0)'); gc.fillStyle = gg; gc.fillRect(x, y, 2 + rnd() * 7, h); }
  // normal a partir da altura (Sobel)
  const H = gh.getImageData(0, 0, N, N).data, nI = gh.createImageData(N, N), hv = (x, y) => H[(((y + N) % N) * N + ((x + N) % N)) * 4] / 255;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const dx = (hv(x + 1, y) - hv(x - 1, y)) * o.bump, dy = (hv(x, y + 1) - hv(x, y - 1)) * o.bump, l = Math.hypot(dx, dy, 1), k = (y * N + x) * 4;
    nI.data[k] = (-dx / l * .5 + .5) * 255; nI.data[k + 1] = (dy / l * .5 + .5) * 255; nI.data[k + 2] = (1 / l * .5 + .5) * 255; nI.data[k + 3] = 255; }
  gh.putImageData(nI, 0, 0);
  const tx = (c, srgb) => { const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };
  return { map: tx(cc, true), normalMap: tx(ch), roughnessMap: tx(cr), emissiveMap: tx(ce, true) };
}
function enrich(mat, set, o = {}) {
  const rp = o.rep || [1, 1], cl = tx => { const c = tx.clone(); c.repeat.set(rp[0], rp[1]); c.needsUpdate = true; return c; }; // repetição própria de cada material
  set = { map: cl(set.map), normalMap: cl(set.normalMap), roughnessMap: cl(set.roughnessMap), emissiveMap: cl(set.emissiveMap) };
  Object.assign(mat, { map: set.map, normalMap: set.normalMap, roughnessMap: set.roughnessMap }); mat.normalScale.set(o.ns ?? 1, o.ns ?? 1);
  if (o.emissive) { mat.emissiveMap = set.emissiveMap; mat.emissive = new THREE.Color(o.emissive); mat.emissiveIntensity = o.ei ?? 1; }
  if (o.color) mat.color.set(o.color); mat.roughness = o.roughness ?? 1; mat.needsUpdate = true;
}
{
  const conc = panelSet(3, { base: 150, noise: 26, tint: [1, .98, .93], panelVar: .12, rough: 225, rivets: .15, vents: .12, strips: .12, hazard: .12, grime: 120, bump: 5 });
  const metal = panelSet(7, { base: 120, noise: 18, tint: [.95, 1, 1.05], panelVar: .16, rough: 120, rivets: .6, vents: .3, strips: .35, hazard: .08, grime: 60, bump: 7 });
  const hull = panelSet(11, { base: 70, noise: 14, tint: [1, .9, 1.25], panelVar: .2, rough: 70, rivets: .3, vents: .15, strips: .5, hazard: 0, grime: 20, bump: 8 });
  enrich(M.concrete, conc, { rep: [8, 3],  color: '#c8c4b8', emissive: '#5fe8ff', ei: .9, roughness: 1 });
  enrich(M.base, conc, { rep: [14, 14],  color: '#ffffff', emissive: '#5fe8ff', ei: .9, roughness: 1 });
  enrich(M.metal, metal, { rep: [3, 3],  color: '#9aa2aa', emissive: '#5fe8ff', ei: 1.3, roughness: .9 }); M.metal.metalness = .65;
  enrich(M.dark, metal, { rep: [3, 3],  color: '#4a5058', emissive: '#4fd0ff', ei: 1.1, roughness: .85 }); M.dark.metalness = .55;
  enrich(M.white, metal, { rep: [4, 2],  color: '#e8e8e0', emissive: '#5fe8ff', ei: .8, roughness: .8 });
  enrich(M.hull, hull, { rep: [2, 2],  color: '#8a72b8', emissive: '#c060ff', ei: 1.6, roughness: .8, ns: 1.2 }); M.hull.metalness = .8;
  enrich(M.hull2, hull, { rep: [2, 2],  color: '#a890d0', emissive: '#ff60d0', ei: 1.4, roughness: .75, ns: 1.2 }); M.hull2.metalness = .85;
}

// halo redondo e suave para lâmpadas (evita brilho quadrado)
// textura da mancha de luz no chão: irradiância de uma lâmpada pontual a altura h (alcance 4,5h), sem borda dura
const LIGHT_POOL_TEX = (() => { const N = 256, c = document.createElement('canvas'); c.width = c.height = N; const g = c.getContext('2d'), img = g.createImageData(N, N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const rx = (x + .5) / N * 2 - 1, ry = (y + .5) / N * 2 - 1, rho = Math.hypot(rx, ry), r = rho * 4.5;
    const E = Math.pow(1 / (1 + r * r), 1.5) * Math.pow(Math.max(0, 1 - rho * rho), 2), v = Math.round(255 * Math.min(1, E));
    const i = (y * N + x) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = 255; img.data[i + 3] = v; }
  g.putImageData(img, 0, 0); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();
function halo(color, size, x, y, z) {
  const m = new THREE.SpriteMaterial({ map: TEX.softGlow, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: true });
  const sp = new THREE.Sprite(m); sp.position.set(x, y, z); sp.scale.set(size, size, 1); sp.layers.set(1); return sp;
}
// luz pontual em forma de estrela (sprite aditivo, sempre redondo, sem o "quadrado" do bloom)
const STAR_MATS = new Map();
function starSprite(color, size, x = 0, y = 0, z = 0) {
  const key = typeof color === 'string' ? color : '#' + new THREE.Color(color).getHexString();
  let m = STAR_MATS.get(key);
  if (!m) { m = new THREE.SpriteMaterial({ map: TEX.star, color: new THREE.Color(color), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: true }); m.userData.shared = true; STAR_MATS.set(key, m); }
  const sp = new THREE.Sprite(m); sp.position.set(x, y, z); sp.scale.set(size, size, 1); sp.userData.star = true; sp.layers.set(1); return sp; // camada 1: fora do GTAO (senão vira quadrado)
}
const COLOR_HALOS = [], LAMPS = [], VEH_LIGHTS = [], LAMP_HEADS = [];
// ============================================================ estrelas das luzes (lens flare em estrela, uma por fonte)
// Como um flash fotografado: raios que afinam até a ponta em degradê transparente, núcleo mais gordo e sem base branca,
// ângulos irregulares (cada luz tem o seu desenho) e comprimentos diferentes. A estrela é um sprite NA luz, com teste de
// profundidade: some atrás de prédios/veículos e não cobre o que está na frente. Só aparece quando a luz aponta para a
// câmera (faróis, holofote, postes voltados para baixo/dentro) e gira conforme o ângulo entre a luz e a câmera.
const FLARE_TEX = [];
// Como a estrela se forma na foto: difração nas lâminas do diafragma. N lâminas -> N pontas (par) ou 2N (ímpar);
// o comprimento das pontas cresce com o brilho que chega na lente; luz fraca/distante = poucas pontas curtas,
// luz forte = pontas longas + raios finos secundários + leve arco-íris nas pontas. Três níveis (tier) por brilho.
// uma ponta da estrela (canvas com 'lighter', centro em C0)
function flareRay(g, C0, tier, ang, len, w, a0) {
  g.save(); g.translate(C0, C0); g.rotate(ang);
  const gr = g.createLinearGradient(0, 0, len, 0);
  gr.addColorStop(0, `rgba(255,255,255,${a0})`); gr.addColorStop(.15, `rgba(255,255,255,${a0 * .6})`); gr.addColorStop(.5, `rgba(255,255,255,${a0 * .2})`);
  if (tier === 2) { gr.addColorStop(.68, `rgba(150,200,255,${a0 * .14})`); gr.addColorStop(.84, `rgba(255,170,140,${a0 * .08})`); } // dispersão: arco-íris fraco nas pontas
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  // base GROSSA e ponta FINA: a largura cai rápido perto do centro e vira um fio até a ponta
  g.fillStyle = gr; g.beginPath(); g.moveTo(0, -w); g.bezierCurveTo(len * .08, -w * .55, len * .22, -w * .1, len, 0); g.bezierCurveTo(len * .22, w * .1, len * .08, w * .55, 0, w); g.closePath(); g.fill(); g.restore();
}
// núcleo gordo e suave (sem disco branco sólido)
function flareCore(g, C0) {
  const cg = g.createRadialGradient(C0, C0, 0, C0, C0, 64); cg.addColorStop(0, 'rgba(255,255,255,.3)'); cg.addColorStop(.4, 'rgba(255,255,255,.1)'); cg.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = cg; g.fillRect(C0 - 64, C0 - 64, 128, 128);
}
function makeFlareTex(seed, extra, tier = 1) {
  let s = seed * 9301 + 49297; const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  const N = 512, c = document.createElement('canvas'); c.width = c.height = N; const g = c.getContext('2d'); const C0 = N / 2;
  g.globalCompositeOperation = 'lighter';
  const ray = (ang, len, w, a0) => flareRay(g, C0, tier, ang, len, w, a0);
  const n = tier === 0 ? 4 : 6, rot = rnd() * TAU, L0 = [.32, .55, .72][tier], L1 = [.18, .45, .28][tier];
  for (let k = 0; k < n; k++) {
    const ang = rot + k * TAU / n + (rnd() - .5) * 26 * DEG;           // ângulos livres, não retos
    ray(ang, C0 * (L0 + rnd() * L1), (tier === 0 ? 9 : 13) + rnd() * 8, .7 + rnd() * .15);
    if (tier > 0 && rnd() < (tier === 2 ? .9 : .5)) ray(ang + (rnd() - .5) * 8 * DEG, C0 * (.25 + rnd() * .2), 5 + rnd() * 3, .35); // raio fino secundário
  }
  if (tier === 2) for (let k = 0; k < 14; k++) ray(rnd() * TAU, C0 * (.15 + rnd() * .3), 1.5 + rnd() * 1.5, .22); // fios finos de difração
  if (extra && tier > 0) for (const off of [0, Math.PI]) ray(rot + TAU / 12 + off + (rnd() - .5) * 10 * DEG, C0 * (.35 + rnd() * .2), 3, .45); // 2 pontas extras curtas
  flareCore(g, C0);
  const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace; tx.anisotropy = 4; return tx;
}
for (let i = 0; i < 10; i++) FLARE_TEX.push(makeFlareTex(i + 1, i % 3 === 2, 2));
const FLARE_TIERS = [0, 1, 2].map(tr => Array.from({ length: 6 }, (_, i) => makeFlareTex(i * 7 + tr * 31 + 3, i % 3 === 2, tr)));
const FLARES = []; let FLARES_DIRTY = true;
function addFlare(o) {
  const mat = new THREE.SpriteMaterial({ map: FLARE_TEX[FLARES.length % FLARE_TEX.length], color: new THREE.Color(o.color || '#ffffff').multiplyScalar(1.8), transparent: true, depthWrite: false, depthTest: true, blending: THREE.AdditiveBlending, sizeAttenuation: false, fog: false, opacity: 0 });
  const sp = new THREE.Sprite(mat); sp.renderOrder = 5; sp.layers.set(1); scene.add(sp);
  FLARES.push(Object.assign({ sp, ph: Math.random() * TAU, fq: 1.5 + Math.random() * 3, rot0: Math.random() * TAU, size: .16, str: 1 }, o));
}
function clearFlares() { for (const f of FLARES) { scene.remove(f.sp); f.sp.material.dispose(); } FLARES.length = 0; }
function buildFlares() {
  clearFlares(); FLARES_DIRTY = false;
  for (const h of LAMP_HEADS) { const a = h.a; addFlare({ color: '#ffd9a8', pos: o => h.g.localToWorld(o.set(0, 8.95, 0)), dir: o => o.set(-Math.cos(a) * .35, -1, -Math.sin(a) * .35).normalize(), c0: Math.cos(150 * DEG), c1: Math.cos(65 * DEG), kMin: .12, alive: () => h.prop.alive && h.g.parent && S.lampInt > 0, size: .14 }); }
  COLOR_LIGHTS.forEach((l, i) => addFlare({ color: '#' + l.color.getHexString(), live: l, pos: o => o.copy(l.position), dir: null, alive: () => !l.userData.dead && l.intensity > 0, size: .22, str: 1.8 })); // irradia para todos os lados: sempre estrela
  scene.traverse(o => { if (o.userData.flareOmni) addFlare({ color: o.userData.flareOmni, pos: v => o.getWorldPosition(v), dir: null, alive: () => lightShown(o), pwo: o, size: .2, str: 1.8 }); }); // some com a peça arrancada, escondida ou caída (toda a cadeia de pais)
  for (let k = 0; k < 8; k++) addFlare({ color: '#cfa8ff', ship: k, pos: o => { const e = SHIP_FL[k]; return o.copy(e.pos).addScaledVector(shipBack(e, _fl3), e.radius * .8); },
    dir: o => shipBack(SHIP_FL[k], o), alive: () => { const e = SHIP_FL[k]; return !!e && e.alive && !e.dying; },
    c0: Math.cos(40 * DEG), c1: Math.cos(14 * DEG), size: .6, str: 2.6 });   // só de trás (cone de ~40°); dobro do tamanho a pedido
  for (const h of VEH_LIGHTS) addFlare({ color: '#fff2dc', live: h.L, pos: o => h.L.getWorldPosition(o), dir: o => { h.L.target.getWorldPosition(_fl2); return o.copy(_fl2).sub(h.L.getWorldPosition(_fl3)).normalize(); }, c0: Math.cos(Math.min(2.4, h.L.angle * 4)), c1: Math.cos(h.L.angle * 1.3), kMin: .1, alive: () => !h.dead && h.L.intensity > 0 && h.v !== player, size: h.kind === 'tower' ? .24 : .12 }); // as do próprio veículo não (ficariam coladas na câmera)
}
const _fl1 = new THREE.Vector3(), _fl2 = new THREE.Vector3(), _fl3 = new THREE.Vector3(), _fl4 = new THREE.Vector3(), _fl5 = new THREE.Vector3();
const SHIP_FL = new Array(8).fill(null); let shipFlT = 0;
function shipBack(e, o) { if (!e) return o.set(0, 0, 1); if (e.vel.lengthSq() > 1) return o.copy(e.vel).normalize().negate(); e.mesh.getWorldDirection(o); return o.negate(); }
function assignShipFlares() { // as 8 naves voadoras mais próximas da câmera ganham a estrela do motor (troca só quando a vaga fica livre)
  const cand = enemies.filter(e => e.alive && !e.dying && e.hostile && e.kind !== 'crawler' && e.kind !== 'buggy' && e.kind !== 'power' && !e.def.ai).sort((a, b) => a.pos.distanceToSquared(camera.position) - b.pos.distanceToSquared(camera.position)).slice(0, 8);
  for (let k = 0; k < 8; k++) if (SHIP_FL[k] && (!SHIP_FL[k].alive || !cand.includes(SHIP_FL[k]))) SHIP_FL[k] = null;
  for (const e of cand) if (!SHIP_FL.includes(e)) { const k = SHIP_FL.indexOf(null); if (k >= 0) { SHIP_FL[k] = e; const f = FLARES.find(x => x.ship === k); if (f) f.cur = 0; } }
}
// luz de nave NUNCA quadrada: de longe a estrela encolheria a 2–3 px e o bloom a espalharia num quadrado.
// Tamanho mínimo na tela (a forma de estrela continua legível) e brilho caindo com a distância.
const STAR_MIN_PX = 18;
function updateShipStars() {
  const H = renderer.domElement.clientHeight || innerHeight, k = H / (2 * Math.tan(camera.fov * DEG / 2));
  for (const e of enemies) {
    const st = e.mesh && e.mesh.userData.stars; if (!st || !st.length) continue;
    const fk = e.dying ? clamp(1 - (e.deadT || 0) / .4, 0, 1) : 1; // nave abatida: as estrelas apagam em degradê (antes caíam acesas até o chão)
    const ms = e.mesh.scale.x, d = Math.max(1, camera.position.distanceTo(e.pos));
    for (const sp of st) {
      if (fk <= 0) { sp.visible = false; continue; }
      const px = sp.userData.s0 * ms * k / d;
      if (px >= STAR_MIN_PX) { sp.scale.setScalar(sp.userData.s0); sp.material.opacity = sp.userData.op0 * fk; }
      else { sp.scale.setScalar(sp.userData.s0 * STAR_MIN_PX / px); sp.material.opacity = sp.userData.op0 * clamp(px / STAR_MIN_PX, .12, 1) * .8 * fk; }
    }
  }
}
function updateFlares() {
  if (FLARES_DIRTY && world) buildFlares(); // antes dependia dos postes brancos (removidos): sem eles, o menu ficava sem nenhuma estrela de luz
  if ((shipFlT -= 1 / 60) <= 0) { shipFlT = .5; assignShipFlares(); }
  if (!FLARES.length) return;
  const on = S.flares !== false, tm = performance.now() / 1000; // tela inicial também tem estrelas nas luzes (pedido do Thales, 13/12)
  camera.getWorldDirection(_fl5);
  const fdt = Math.min(.1, tm - (FLARES.lt || tm)); FLARES.lt = tm;
  const fade = (f, target) => { f.cur = (f.cur || 0) + (target - (f.cur || 0)) * Math.min(1, fdt * 6); return f.cur; }; // aparece e some em degradê
  for (const f of FLARES) {
    const sp = f.sp;
    if (!on || !f.alive()) { if (fade(f, 0) < .01 || !on) { sp.visible = false; f.cur = on ? f.cur : 0; continue; } }
    if (f.ship != null && !SHIP_FL[f.ship]) { sp.visible = false; f.cur = 0; continue; } // nave saiu da vaga (caiu ou sumiu): sem isso pos() lia null e o quadro inteiro parava
    const p = f.pos(_fl1), toC = _fl4.copy(camera.position).sub(p); const dist = toC.length(); toC.divideScalar(dist || 1);
    // fora da tela ou atrás da câmera
    if (_fl5.dot(toC) > -.05) { sp.visible = false; f.cur = 0; continue; }
    let k = 1;
    if (f.dir) { const d = f.dir(_fl2).dot(toC); k = smooth(f.c0, f.c1, d); if (d > f.c0 && f.kMin) k = Math.max(k, f.kMin); }   // só quando a luz aponta para a câmera
    if (!f.alive()) k = 0; else { if (f.live && f.live.userData.base > 0) k *= clamp(f.live.intensity / f.live.userData.base, 0, 1); if (f.pwo) k *= f.pwo.userData.pw ?? 1; } // a estrela acompanha a força da luz (gerador ferido, lâmpada falhando)
    k = fade(f, k);
    if (k < .02) { sp.visible = false; continue; }
    sp.visible = true;
    sp.position.copy(p).addScaledVector(toC, f.ship != null && SHIP_FL[f.ship] ? Math.min(dist * .5, SHIP_FL[f.ship].radius * 1.6 + 1) : .7); // nave: à frente do casco (de perto não some atrás dele)                            // um pouco à frente da lâmpada (não corta no próprio poste)
    const tw = 1 - S.flareTwinkle * .5 * (1 + Math.sin(tm * f.fq + f.ph)) * (.6 + .4 * Math.sin(tm * f.fq * 2.3 + f.ph));
    const df = f.ship != null ? clamp(Math.pow(60 / Math.max(dist, 1), .75), .12, 1.6) : clamp(Math.sqrt(90 / Math.max(dist, 1)), .3, 1.3); // menor com a distância
    // nível da estrela pelo brilho que chega na câmera (ângulo do facho × distância), com histerese
    const br = k * f.str * df, tr = f.tier ?? 1;
    const nt = br > (tr === 2 ? 1.3 : 1.6) ? 2 : br > (tr >= 1 ? .55 : .75) ? 1 : 0;
    if (nt !== f.tier) { f.tier = nt; sp.material.map = FLARE_TIERS[nt][(f.var ??= Math.floor(Math.random() * 6))]; }
    const s = f.size * S.flareSize * df * (.75 + .25 * k) * tw;
    sp.scale.set(s, s * (.72 + .28 * k), 1); // vista de lado: estrela achatada
    sp.material.opacity = clamp(k * f.str * S.flareStrength * (.65 + .35 * tw), 0, .85);
    // gira conforme o ângulo de visão da luz (guinada/inclinação relativas) — como um flash de verdade
    const az = Math.atan2(toC.x, toC.z), el = Math.asin(clamp(toC.y, -1, 1));
    sp.material.rotation = f.rot0 + (az * .9 + el * 1.3 + Math.log(1 + dist) * .45) * S.flareSpin; // gira com o ângulo E a distância de onde é vista
  }
}
// feixe de luz volumétrico falso: cone aditivo que some na ponta e nas bordas
const BEAM_MAT = new THREE.ShaderMaterial({
  uniforms: { uColor: { value: new THREE.Color('#fff1d6') }, uOpacity: { value: .3 } },
  vertexShader: `varying vec2 vUv; varying float vRim;
    void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(position,1.); vec3 n = normalize(normalMatrix * normal);
      vec3 vv = -mv.xyz; float L = max(length(vv), 1e-4); vRim = clamp(abs(dot(n, vv / L)), 0., 1.); gl_Position = projectionMatrix * mv; }`,
  fragmentShader: `uniform vec3 uColor; uniform float uOpacity; varying vec2 vUv; varying float vRim;
    void main(){ // sem pow(): em algumas placas pow() de número levemente negativo vira NaN (linha preta / tela preta)
      float y = clamp(vUv.y, 0., 1.), r = clamp(vRim, 0., 1.), f = 1. - y;
      float a = clamp(f * f * smoothstep(0., .04, y) * r * r, 0., 1.);
      gl_FragColor = vec4(uColor * (a * uOpacity), 1.); }`,
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide
});
const LAMP_BEAM_MAT = BEAM_MAT.clone(); LAMP_BEAM_MAT.uniforms.uColor.value = new THREE.Color('#ffdcaa'); LAMP_BEAM_MAT.uniforms.uOpacity.value = .9; // feixe do poste mais visível que o dos faróis
function killLight(L) { if (!L) return; L.intensity = 0; L.userData.dead = true; if (L.shadow) { L.shadow.autoUpdate = false; L.shadow.needsUpdate = false; } }
function enforceShadowBudget() {
  // prioridade: sol > holofote da torre > farol do veículo pilotado > holofote da câmera > luzes coloridas > postes
  let n = 1;
  const list = [...VEH_LIGHTS.filter(h => h.kind === 'tower').map(h => h.L), ...VEH_LIGHTS.filter(h => h.kind !== 'tower').map(h => h.L), typeof spot !== 'undefined' ? spot : null, ...COLOR_LIGHTS, ...LAMPS];
  for (const L of list) { if (!L || !L.castShadow) continue; if (n < SHADOW_BUDGET) n++; else L.castShadow = false; }
}
function applyVehLights() {
  if (typeof S === 'undefined') return;
  BEAM_MAT.uniforms.uOpacity.value = S.beams;
  // UMA vaga fixa de sombra para faróis de veículo: passa para o farol do veículo pilotado (ou fica no anterior se ele não tiver farol).
  // O número de luzes com sombra NUNCA muda na troca de veículo — mudar esse número recompila todos os shaders (travava ~9 s).
  const cand = VEH_LIGHTS.filter(h => h.kind !== 'tower' && !h.noShadow);
  const mine = cand.find(h => h.v === player && !h.dead);
  if (mine) G.shadowHead = mine; else if (!G.shadowHead || !cand.includes(G.shadowHead)) G.shadowHead = cand[0] || null;
  for (const h of VEH_LIGHTS) {
    const tw = h.kind === 'tower', on = tw ? S.towerLight : S.headlights;
    h.L.castShadow = tw ? (on && !h.noShadow && S.towerShadows) : (S.headShadows && h === G.shadowHead);
    if (h.dead) { killLight(h.L); continue; }
    if (h.v && h.v.captive) { h.L.intensity = 0; h.halo.visible = h.beam.visible = false; continue; } // Mamute preso fica apagado também com o jogo pausado (editor aberto)
    h.L.intensity = on ? (tw ? S.towerInt : S.headInt) : 0;
    if (h.L.castShadow && h.L.shadow) { h.L.shadow.autoUpdate = on; }
    h.halo.visible = h.beam.visible = on;
  }
  enforceShadowBudget();
}
function mkBeam(len, r0, r1) {
  const g = new THREE.CylinderGeometry(r1, r0, len, 24, 1, true); g.translate(0, len / 2, 0); g.rotateX(Math.PI / 2);
  const m = new THREE.Mesh(g, BEAM_MAT); m.layers.set(1); m.castShadow = m.receiveShadow = false; m.userData.noShadow = true; return m;
}
// farol real: SpotLight + alvo + halo + feixe, preso a um grupo que aponta para +Z
function mkHeadlight(parent, x, y, z, o) {
  const L = new THREE.SpotLight(0xfff0d6, 0, o.dist, o.angle, o.pen ?? .55, 1.5);
  // a luz fica um pouco à frente da lente e ignora o que está a menos de 1,5 m (senão a lataria vira contorno preto)
  L.position.set(x, y, z + .6); L.shadow.mapSize.set(1024, 1024); L.shadow.bias = -0.0025; L.shadow.normalBias = .6; L.shadow.radius = 3; L.shadow.camera.near = 1.5;
  const tg = new THREE.Object3D(); tg.position.set(x + (o.dx || 0), y + (o.dy || 0), z + 30); parent.add(L, tg); L.target = tg;
  const tw = o.kind === 'tower';
  // holofote: halo menor, à frente da lente e sem teste de profundidade — a estrutura não o corta numa linha reta;
  // em troca ele some suavemente quando a lente fica de costas para a câmera (ver updateVehLightsFrame)
  const h = halo('#fff2dc', tw ? 4.2 : (o.halo || 5), x, y, z + (tw ? 1.1 : .4)); h.material.opacity = tw ? .8 : .35;
  if (tw) { h.material = h.material.clone(); h.material.depthTest = false; h.renderOrder = 5; h.userData.facing = true; }
  parent.add(h);
  const b = mkBeam(o.beam || 30, o.r0 || .3, Math.tan(o.angle) * (o.beam || 30) * .8); b.position.set(x, y, z); if (o.dy) b.lookAt(x + (o.dx || 0), y + o.dy, z + 30); parent.add(b);
  return { L, halo: h, beam: b, kind: o.kind || 'head', base: o.base || 1 };
}
// Esconde uma peça SEM sumir com as luzes penduradas nela. O three só conta as luzes visíveis, e mudar esse número
// recompila TODOS os shaders: o holofote da torre estourando (visible = false) travava o jogo ~12 s, e o conserto de novo.
// Os desenhos vão para a camada 31 (nenhuma câmera nem sombra desenha); as luzes continuam onde estão.
// why = motivo ('quebra', 'cabine'…): a peça só volta quando não sobrar nenhum motivo.
const HIDE_LAYER = 31;
function hidePart(root, why, hide) {
  root.traverse(o => {
    if (o.isLight || !(o.isMesh || o.isSprite || o.isLine || o.isPoints)) return;
    const s = o.userData.hideWhy instanceof Set ? o.userData.hideWhy : (o.userData.hideWhy = new Set()); // clone() copia userData por JSON (o Set vira {})
    if (hide) { if (!s.size) o.userData.layers0 = o.layers.mask; s.add(why); o.layers.set(HIDE_LAYER); }
    else if (s.delete(why) && !s.size) o.layers.mask = o.userData.layers0 ?? 1;
  });
  root.userData['hid_' + why] = !!hide;
}
// a luz (estrela, brilho) só aparece se a peça está de fato na cena: cadeia de pais toda visível, nada escondido por hidePart e nada
// marcado como apagado (peça arrancada, destroço, prédio caído). Usado pelas estrelas (FLARES das luzes soltas e SMALL_STARS)
function lightShown(o) {
  for (let q = o; q; q = q.parent) {
    if (!q.visible || q.userData.lightOff || (q.userData.hideWhy instanceof Set && q.userData.hideWhy.size)) return false;
    if (q === scene) return true;
  }
  return false;
}
// peça que se soltou ou caiu: tudo que brilha nela apaga. Brilho (MeshBasic) e emissivo ganham cópia escura (cloneMat: mesmo programa,
// nada recompila); halo (sprite) e feixe somem; luz real vai a 0 (o número de luzes e de sombras não muda)
function darkenPiece(root) {
  root.traverse(o => {
    o.userData.lightOff = true;
    if (o.isLight) { killLight(o); return; }
    if (o.isSprite || o.material === BEAM_MAT || o.material === LAMP_BEAM_MAT) { o.visible = false; return; }
    const m = o.isMesh && !o.userData.darkened ? o.material : null; if (!m || Array.isArray(m)) return;
    if (m.isMeshBasicMaterial && m.color) { o.material = cloneMat(m); o.material.color.multiplyScalar(.06); o.userData.darkened = true; }
    else if (m.emissive && m.emissiveIntensity > 0 && m.emissive.getHex()) { o.material = cloneMat(m); o.material.emissiveIntensity = 0; o.userData.darkened = true; }
  });
}
// helpers de geometria
function mesh(geo, mat, x = 0, y = 0, z = 0) { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); return m; }
const box = (w, h, d, mat, x, y, z) => mesh(new THREE.BoxGeometry(w, h, d), mat, x, y, z);
const cyl = (rt, rb, h, seg, mat, x, y, z) => mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat, x, y, z);
const rbox = (w, h, d, r, mat, x, y, z) => mesh(new RoundedBoxGeometry(w, h, d, 3, r), mat, x, y, z);
function lathe(pts, seg, mat, x = 0, y = 0, z = 0) { return mesh(new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(p[0], p[1])), seg), mat, x, y, z); }
function shadowAll(o, cast = true, recv = true) { o.traverse(c => { if (c.isMesh && !c.userData.noShadow && c.material !== M.lampLens) { c.castShadow = cast; c.receiveShadow = recv; } }); return o; }

// ============================================================ partículas
let PFLOOR = -1e9; // enquanto uma explosão perto do chão cria partículas, elas ganham piso (ver Particles.update)
class Particles {
  constructor(max, additive, tex, order) {
    this.max = max; this.n = 0; this.additive = additive;
    this.P = new Float32Array(max * 3); this.Vl = new Float32Array(max * 3);
    this.C = new Float32Array(max * 3); this.Sz = new Float32Array(max); this.A = new Float32Array(max);
    this.Sd = new Float32Array(max); this.Ag = new Float32Array(max);
    this.d = new Float32Array(max * 12); // life,maxLife,s0,s1,r0,g0,b0,r1,g1,b1,a0,drag
    this.gr = new Float32Array(max); this.Fl = new Float32Array(max).fill(-1e9); this.fk = 0;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.P, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('color', new THREE.BufferAttribute(this.C, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('size', new THREE.BufferAttribute(this.Sz, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('alpha', new THREE.BufferAttribute(this.A, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('seed', new THREE.BufferAttribute(this.Sd, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('age', new THREE.BufferAttribute(this.Ag, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo = geo;
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { map: { value: tex }, scale: { value: 500 }, bright: { value: 1 }, fogD: { value: .001 }, fogC: { value: new THREE.Color() }, nearF: { value: 8 } },
      vertexShader: `attribute float size; attribute float alpha; attribute vec3 color; attribute float seed; attribute float age; uniform float scale;
        varying vec3 vC; varying float vA; varying float vD; varying float vS; varying float vT;
        void main(){ vC=color; vA=alpha; vS=seed; vT=age; vec4 mv = modelViewMatrix*vec4(position,1.0);
          // puxa o sprite um pouco para a câmera: o relevo não corta a metade de baixo da nuvem/fagulha
          float pull = min(size * 0.45, max(0.0, -mv.z - 1.0) * 0.5); mv.xyz += normalize(-mv.xyz) * pull; vD = -mv.z;
          gl_PointSize = clamp(size*scale/max(-mv.z,0.1), 0.0, scale * 0.35); gl_Position = projectionMatrix*mv; }`,
      fragmentShader: `uniform float bright; uniform float fogD; uniform vec3 fogC; uniform float nearF; varying vec3 vC; varying float vA; varying float vD; varying float vS; varying float vT;
        float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
        float n2(vec2 p){ vec2 i=floor(p), f=fract(p); vec2 u=f*f*(3.0-2.0*f);
          return mix(mix(h(i),h(i+vec2(1,0)),u.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),u.x), u.y); }
        float fbm(vec2 p){ float s=0.0, a=0.5; for(int i=0;i<4;i++){ s+=a*n2(p); p=p*2.07+vec2(1.7,9.2); a*=0.5; } return s; }
        void main(){
          vec2 uv = gl_PointCoord - 0.5;
          float a = vS * 6.2831 + vT * (vS - 0.5) * 3.0; float c = cos(a), s = sin(a);
          uv = mat2(c,-s,s,c) * uv;
          float r = length(uv) * 2.0;
          float n = fbm(uv * 3.2 + vS * 31.0 + vec2(0.0, -vT * 1.8));
          float shape = 1.0 - smoothstep(0.25, 1.0, r + (n - 0.5) * ${additive ? '0.9' : '0.75'});
          if (shape <= 0.001) discard;
          float f = exp(-fogD*fogD*vD*vD);
          ${additive
            ? 'float heat = shape * (0.4 + n * 0.9); vec3 col = vC * bright * heat * (0.8 + (1.0 - r) * 0.6); gl_FragColor = vec4(col * f, shape * vA * 0.85 * smoothstep(nearF * 0.3, nearF, vD));'
            : 'vec3 col = vC * (0.7 + n * 0.6) * (1.0 - r * 0.25); gl_FragColor = vec4(mix(fogC, col, f), shape * shape * vA * (0.6 + n * 0.6) * smoothstep(nearF * 0.3, nearF, vD));'}
        }`
    });
    this.pts = new THREE.Points(geo, this.mat); this.pts.layers.set(1);
    this.pts.frustumCulled = false; this.pts.renderOrder = order;
    scene.add(this.pts);
  }
  spawn(x, y, z, vx, vy, vz, life, s0, s1, r0, g0, b0, r1, g1, b1, a0, drag, grav) {
    let i = this.n;
    if (i >= this.max) i = (Math.random() * this.max) | 0; else this.n++;
    const P = this.P, Vl = this.Vl, d = this.d, k = i * 12;
    P[i * 3] = x; P[i * 3 + 1] = y; P[i * 3 + 2] = z; Vl[i * 3] = vx; Vl[i * 3 + 1] = vy; Vl[i * 3 + 2] = vz;
    d[k] = life; d[k + 1] = life; d[k + 2] = s0; d[k + 3] = s1; d[k + 4] = r0; d[k + 5] = g0; d[k + 6] = b0; d[k + 7] = r1; d[k + 8] = g1; d[k + 9] = b1; d[k + 10] = a0; d[k + 11] = drag;
    this.gr[i] = grav; this.Sd[i] = Math.random(); this.Fl[i] = PFLOOR;
  }
  copy(j, i) { // move j -> i
    this.P.copyWithin(i * 3, j * 3, j * 3 + 3); this.Vl.copyWithin(i * 3, j * 3, j * 3 + 3);
    this.d.copyWithin(i * 12, j * 12, j * 12 + 12); this.gr[i] = this.gr[j]; this.Sd[i] = this.Sd[j]; this.Fl[i] = this.Fl[j];
  }
  update(dt) {
    const P = this.P, Vl = this.Vl, d = this.d, C = this.C, Sz = this.Sz, A = this.A, Fl = this.Fl, fk = (this.fk = (this.fk + 1) % 6);
    for (let i = 0; i < this.n; i++) {
      const k = i * 12;
      d[k] -= dt;
      if (d[k] <= 0) { this.n--; if (i !== this.n) this.copy(this.n, i); i--; continue; }
      const t = 1 - d[k] / d[k + 1];
      const dr = Math.max(0, 1 - d[k + 11] * dt);
      Vl[i * 3] *= dr; Vl[i * 3 + 1] = Vl[i * 3 + 1] * dr - this.gr[i] * dt; Vl[i * 3 + 2] *= dr;
      P[i * 3] += Vl[i * 3] * dt; P[i * 3 + 1] += Vl[i * 3 + 1] * dt; P[i * 3 + 2] += Vl[i * 3 + 2] * dt;
      Sz[i] = d[k + 2] + (d[k + 3] - d[k + 2]) * t; this.Ag[i] = t;
      if (Fl[i] > -1e8) { // partícula de explosão no chão: nunca afunda no relevo (piso recalculado enquanto se espalha)
        // perto do chão ou andando rápido de lado (subindo a encosta), o piso é refeito todo quadro; longe dele, a cada 6
        if (i % 6 === fk || P[i * 3 + 1] - Fl[i] < 4 + Sz[i] || Vl[i * 3] * Vl[i * 3] + Vl[i * 3 + 2] * Vl[i * 3 + 2] > 36) Fl[i] = heightAt(P[i * 3], P[i * 3 + 2]);
        const minY = Fl[i] + Sz[i] * .3; if (P[i * 3 + 1] < minY) { P[i * 3 + 1] = minY; if (Vl[i * 3 + 1] < 0) Vl[i * 3 + 1] *= -.2; }
      }
      C[i * 3] = d[k + 4] + (d[k + 7] - d[k + 4]) * t; C[i * 3 + 1] = d[k + 5] + (d[k + 8] - d[k + 5]) * t; C[i * 3 + 2] = d[k + 6] + (d[k + 9] - d[k + 6]) * t;
      A[i] = this.additive ? d[k + 10] * (1 - t) * (1 - t) : d[k + 10] * Math.min(1, t * 8) * (1 - t);
    }
    const g = this.geo;
    g.setDrawRange(0, this.n);
    g.attributes.position.needsUpdate = g.attributes.color.needsUpdate = g.attributes.size.needsUpdate = g.attributes.alpha.needsUpdate = g.attributes.seed.needsUpdate = g.attributes.age.needsUpdate = true;
  }
  clear() { this.n = 0; }
}
const SMOKE = new Particles(3500, false, TEX.smoke, 1);
const FIRE = new Particles(5000, true, TEX.dot, 2);

// ============================================================ som sintetizado (espacial, com reverb de vale)
const AU = { ctx: null, last: {} };
const MUDO = /[?&]mudo=1/.test(location.search); // modo mudo (testes): o áudio nunca liga
const SOM = Object.assign({ vol: .3 }, store.get('ch_som') || {}); // volume geral: padrão 30% (pedido do Thales, 13/12); muda no Esc
function setVolume(v) { SOM.vol = Math.min(1, Math.max(0, v)); store.set('ch_som', { vol: SOM.vol }); if (AU.vol) AU.vol.gain.setTargetAtTime(SOM.vol, AU.ctx.currentTime, .03); }
function audioInit() {
  if (MUDO) return;
  if (AU.ctx) { if (AU.ctx.state === 'suspended') AU.ctx.resume().catch(() => { }); return; }
  try {
    const C = window.AudioContext || window.webkitAudioContext; const c = new C(); AU.ctx = c;
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -16; comp.knee.value = 8; comp.ratio.value = 5; comp.attack.value = .003; comp.release.value = .25;
    const post = c.createGain(); post.gain.value = 1.35; AU.vol = c.createGain(); AU.vol.gain.value = SOM.vol; comp.connect(post).connect(AU.vol).connect(c.destination); // volume geral por último: 30% é 30% de verdade (depois do compressor)
    AU.master = c.createGain(); AU.master.gain.value = .8; AU.master.connect(comp);
    // reverb: resposta ao impulso gerada (eco de vale, ~2,6 s)
    const sr = c.sampleRate, il = Math.floor(sr * 2.6), ir = c.createBuffer(2, il, sr);
    for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); for (let i = 0; i < il; i++) { const t = i / sr; d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / il, 2.4) * (t < .02 ? t / .02 : 1) * (1 + (Math.random() < .002 ? 3 : 0)); } }
    const conv = c.createConvolver(); conv.buffer = ir;
    const rlp = c.createBiquadFilter(); rlp.type = 'lowpass'; rlp.frequency.value = 3200;
    AU.rev = c.createGain(); AU.rev.gain.value = .38; AU.rev.connect(conv).connect(rlp).connect(comp);
    const len = sr * 2, buf = c.createBuffer(1, len, sr), ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
    AU.noise = buf;
    // ruído marrom (graves de ronco)
    const bb = c.createBuffer(1, len, sr), bc = bb.getChannelData(0); let last = 0;
    for (let i = 0; i < len; i++) { last = (last + .02 * (Math.random() * 2 - 1)) / 1.02; bc[i] = last * 3.5; }
    AU.brown = bb;
    // motores contínuos: dois osciladores desafinados + ruído + zumbido de turbina
    const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 50;
    const o2 = c.createOscillator(); o2.type = 'square'; o2.frequency.value = 25.3;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 300; lp.Q.value = 3;
    const eg = c.createGain(); eg.gain.value = 0;
    const g2 = c.createGain(); g2.gain.value = .5; o2.connect(g2).connect(lp);
    o.connect(lp).connect(eg).connect(AU.master); o.start(); o2.start();
    const n = c.createBufferSource(); n.buffer = buf; n.loop = true;
    const bp = c.createBiquadFilter(); bp.type = 'lowpass'; bp.frequency.value = 600;
    const ng = c.createGain(); ng.gain.value = 0;
    const thump = c.createGain(); thump.gain.value = 1;
    n.connect(bp).connect(ng).connect(thump).connect(AU.master); n.start();
    const wh = c.createOscillator(); wh.type = 'sine'; wh.frequency.value = 2400; const wg = c.createGain(); wg.gain.value = 0; wh.connect(wg).connect(AU.master); wh.start();
    const sv = c.createOscillator(); sv.type = 'triangle'; sv.frequency.value = 140; const sg = c.createGain(); sg.gain.value = 0; sv.connect(sg).connect(AU.master); sv.start();
    AU.eng = { o, o2, lp, eg, ng, thump, wh, wg, sv, sg, lastYaw: 0, lastPitch: 0 };
    loadSamples();
  } catch (e) { AU.ctx = null; }
}
function env(g, t, a, peak, d) { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d); }
function nsrc(t, dur, brown) { const s = AU.ctx.createBufferSource(); s.buffer = brown ? AU.brown : AU.noise; s.start(t, Math.random() * 1.2); s.stop(t + dur); return s; }
const _sv = new THREE.Vector3(), _sr = new THREE.Vector3();
// saída espacial: pan pela câmera, abafado e com atraso (velocidade do som) quando longe, mais reverb à distância
function spatial(where, delayed) {
  const c = AU.ctx; let dist = 0, pan = 0;
  if (where && where.isVector3) {
    _sv.copy(where).sub(camera.position); dist = _sv.length();
    if (dist > .1) { _sr.setFromMatrixColumn(camera.matrixWorld, 0); pan = clamp(_sv.dot(_sr) / dist, -1, 1) * .85; }
  } else dist = where || 0;
  const g = c.createGain(), p = c.createStereoPanner ? c.createStereoPanner() : null;
  const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = Math.max(500, 19000 / (1 + dist / 70));
  let head = g; g.connect(lp);
  let tail = lp;
  if (p) { p.pan.value = pan; tail.connect(p); tail = p; }
  let t0 = c.currentTime;
  if (delayed && dist > 60) t0 += Math.min(1.2, dist / 343);
  tail.connect(AU.master);
  const send = c.createGain(); send.gain.value = clamp(.25 + dist / 600, .25, 1); tail.connect(send).connect(AU.rev);
  return { input: head, t: t0, dist, att: 1 / (1 + dist / 160) };
}
const SFX_GAP = { gun: .025, boom: .035, clink: .06, tick: .05, plasma: .03, crash: .08, hit: .06, flyby: .3, whistle: .25 };
// ---------- sons gravados (assets/sfx): variações aleatórias; a síntese fica como reserva
AU.buf = {}; AU.gainOf = {}; AU.loops = {};
async function loadSamples() {
  if (!AU.ctx || AU.loading) return; AU.loading = true;
  let files = [];
  try {
    const man = await (await fetch('assets/sfx/manifest.json')).json();
    // aceita qualquer formato: junta todo texto terminado em .mp3/.ogg e o ganho que vier junto
    const walk = (o, g) => { if (typeof o === 'string') { if (/\.(mp3|ogg|wav)$/i.test(o)) files.push([o, g]); } else if (Array.isArray(o)) o.forEach(x => walk(x, g)); else if (o && typeof o === 'object') { const gg = o.gain ?? o.vol ?? o.volume ?? g; for (const k in o) walk(o[k], gg); } };
    walk(man, 1);
  } catch (e) { }
  if (!files.length) { // sem manifest: tenta os nomes padrão
    for (const n of ['gun', 'cannon', 'missile', 'boom', 'crash', 'hit', 'clink', 'collapse', 'tear', 'whistle', 'flyby', 'plasma', 'lob', 'alarm', 'power']) for (let i = 1; i <= 4; i++) files.push([n + '_' + i + '.mp3', 1]);
    for (const n of ['rotor', 'tank', 'turret', 'jet', 'wind']) files.push(['loop_' + n + '.mp3', 1]);
  }
  await Promise.all(files.map(async ([f, g]) => {
    const file = f.split('/').pop(), m = file.match(/^([a-z]+(?:_[a-z]+)?)(?:_\d+)?\.\w+$/i); if (!m) return;
    try {
      const r = await fetch('assets/sfx/' + file); if (!r.ok) return;
      const b = await AU.ctx.decodeAudioData(await r.arrayBuffer());
      (AU.buf[m[1]] ||= []).push(b); AU.gainOf[m[1]] = typeof g === 'number' ? g : 1;
    } catch (e) { }
  }));
  startLoops();
}
function startLoops() {
  const c = AU.ctx;
  for (const k of ['rotor', 'tank', 'turret', 'jet', 'wind']) {
    const b = AU.buf['loop_' + k]; if (!b || AU.loops[k]) continue;
    const s = c.createBufferSource(); s.buffer = b[0]; s.loop = true; const g = c.createGain(); g.gain.value = 0;
    s.connect(g).connect(AU.master); s.start(); AU.loops[k] = { s, g };
  }
}
function playSample(name, v, sp) {
  const list = AU.buf[name]; if (!list || !list.length || S.realSfx === false) return false;
  const c = AU.ctx, s = c.createBufferSource(); s.buffer = list[Math.floor(Math.random() * list.length)];
  s.playbackRate.value = ((AU.rate || 1) !== 1 ? 1 : .94 + Math.random() * .12) * (AU.rate || 1); // em sequência de dano: tom exato, sem variação aleatória
  const g = c.createGain(); g.gain.value = v * (AU.gainOf[name] || 1);
  s.connect(g).connect(sp.input); s.start(sp.t); return true;
}
// sons de interface/alerta nunca mudam de tom; os de tiro/impacto perto do jogador sobem junto com a sequência de dano
function hitSeqOn() { return G.hitSeq > 0 && performance.now() - (G.hitLast || 0) < 800; }
function hitPitched(fn) { if (!hitSeqOn() || (AU.rate || 1) !== 1) return fn(); AU.rate = Math.pow(2, G.hitSeq / 12); try { fn(); } finally { AU.rate = 1; } }
const NO_HIT_PITCH = { gun: 1, beep: 1, alarm: 1, lock: 1, tick: 1, power: 1, collapse: 1, tear: 1, missile: 1, cannon: 1 };
function sfx(name, vol = 1, where = 0) {
  if (G.mute) return;
  const c = AU.ctx; if (!c) return;
  if ((AU.rate || 1) === 1 && G.hitSeq > 0 && !NO_HIT_PITCH[name] && performance.now() - (G.hitLast || 0) < 800 && player
      && where && where.isVector3 && (name === 'flyby' || where.distanceTo(player.pos) < 60)) {
    AU.rate = Math.pow(2, G.hitSeq / 12); try { return sfx(name, vol, where); } finally { AU.rate = 1; }
  }
  if (window.__SFXLOG && G.hitSeq > 0 && performance.now() - (G.hitLast || 0) < 800) window.__SFXLOG.push(name + ' ' + (AU.rate || 1).toFixed(2) + ' ' + (where && where.isVector3 && player ? Math.round(where.distanceTo(player.pos)) + 'm' : 'local'));
  const now = c.currentTime; if (SFX_GAP[name] && now - (AU.last[name] || 0) < SFX_GAP[name]) return; AU.last[name] = now;
  const sp = spatial(where, name === 'boom' || name === 'crash' || name === 'collapse');
  const v = vol * sp.att; if (v < 0.01) return;
  if (playSample(name, v, sp)) return;
  const t = sp.t, out = sp.input, R = (a, b) => a + Math.random() * (b - a);
  const filt = (type, f, q = 1) => { const b = c.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; };
  const gain = () => c.createGain();
  const osc = (type, f0, f1, dur, peak, a = .002, at = t) => { const o = c.createOscillator(); o.type = type; const pr = AU.rate || 1; f0 *= pr; if (f1) f1 *= pr; o.frequency.setValueAtTime(f0, at); if (f1) o.frequency.exponentialRampToValueAtTime(f1, at + dur); const g = gain(); env(g, at, a, peak, dur); o.connect(g).connect(out); o.start(at); o.stop(at + a + dur + .05); return o; };
  const noise = (type, f, q, dur, peak, a = .002, at = t, brown) => { const g = gain(); env(g, at, a, peak, dur); const fl = filt(type, f, q); nsrc(at, a + dur + .05, brown).connect(fl).connect(g).connect(out); return fl; };
  // sinos metálicos (parciais inarmônicas) para impactos
  const clang = (f, peak, dur, at = t) => { [1, 2.32, 4.25, 6.63, 8.9].forEach((k, i) => osc('sine', f * k * R(.98, 1.02), 0, dur / (1 + i * .5), peak / (1 + i * .8), .001, at)); };
  const det = (AU.rate || 1) !== 1 ? 1 : R(.92, 1.08);
  if (name === 'gun') {
    noise('highpass', 4500, .7, .012, .5 * v);                         // estalo
    noise('bandpass', 1900 * det, 1.1, .07, .55 * v);                   // corpo
    osc('sine', 150 * det, 48, .09, .5 * v);                            // soco grave
    osc('square', 85 * det, 60, .03, .12 * v, .001, t + .012);          // ferrolho
    noise('bandpass', 5200, 4, .03, .1 * v, .001, t + .03);             // cápsula
  } else if (name === 'cannon') {
    noise('highpass', 3000, .7, .03, .9 * v);
    noise('lowpass', 700, 1, 1.1, 1.1 * v, .003, t, true);
    osc('sine', 120, 28, .7, 1.0 * v);
    noise('lowpass', 250, 1, 2.2, .45 * v, .05, t + .05, true);
  } else if (name === 'missile') {
    noise('highpass', 2500, .8, .04, .6 * v);                           // ignição
    osc('sawtooth', 70, 140, .4, .18 * v);
    const f = noise('bandpass', 500, 1.6, 1.4, .55 * v, .03); f.frequency.exponentialRampToValueAtTime(2600, t + 1.2);
    const lfo = c.createOscillator(), lg = gain(); lfo.frequency.value = 23; lg.gain.value = 300; lfo.connect(lg).connect(f.frequency); lfo.start(t); lfo.stop(t + 1.5);
    noise('lowpass', 180, 1, 1.2, .35 * v, .05, t, true);
  } else if (name === 'boom') {
    const s = clamp(vol, .3, 5), vv = v / vol * Math.min(1.5, .55 + s * .3);
    noise('highpass', 1800, .7, .03 + s * .01, Math.min(1.3, .9 * vv));                          // estalo inicial
    const f = noise('lowpass', 2600, 1.2, .5 + s * .45, Math.min(1.5, 1.0 * vv), .004); f.frequency.exponentialRampToValueAtTime(110, t + .4 + s * .45);
    osc('sine', 62 * det, 22, .8 + s * .3, Math.min(1.4, .9 * vv), .004);                       // subgrave
    noise('lowpass', 220, 1, 1.6 + s * .8, Math.min(.9, .55 * vv), .08, t + .05, true);         // ronco longo
    const n = Math.round(4 + s * 4);                                                              // crepitar de destroços
    for (let i = 0; i < n; i++) noise('bandpass', R(900, 4200), 3, R(.01, .04), .22 * vv * R(.3, 1), .001, t + R(.15, .6 + s * .5));
  } else if (name === 'plasma' || name === 'laser') {
    const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(1500 * det, t); o.frequency.exponentialRampToValueAtTime(170, t + .22);
    const m = c.createOscillator(), mg = gain(); m.frequency.value = 70 * det; mg.gain.value = 260; m.connect(mg).connect(o.frequency);
    const fl = filt('bandpass', 2400, 6); fl.frequency.exponentialRampToValueAtTime(400, t + .22);
    const g = gain(); env(g, t, .002, .42 * v, .22); o.connect(fl).connect(g).connect(out);
    o.start(t); m.start(t); o.stop(t + .3); m.stop(t + .3);
    osc('square', 2600 * det, 900, .06, .12 * v);
    noise('highpass', 6000, .7, .03, .15 * v);
  } else if (name === 'lob') {
    const o = osc('sine', 320, 110, .35, .4 * v, .01);
    const vb = c.createOscillator(), vg = gain(); vb.frequency.value = 18; vg.gain.value = 40; vb.connect(vg).connect(o.frequency); vb.start(t); vb.stop(t + .4);
    noise('lowpass', 500, 2, .3, .25 * v, .01);
  } else if (name === 'lock') {
    osc('square', 1320, 0, .05, .08 * v);
  } else if (name === 'tick') {             // acerto no inimigo
    osc('sine', 2900 * det, 0, .04, .12 * v, .001); osc('sine', 4100 * det, 0, .025, .07 * v, .001);
    noise('bandpass', 3500, 3, .02, .1 * v);
  } else if (name === 'hit') {               // você foi atingido: lataria
    clang(R(260, 340), .3 * v, .5);
    noise('bandpass', 1400, 1.2, .12, .5 * v);
    osc('sine', 110, 45, .15, .45 * v);
  } else if (name === 'crash') {             // colisão: amassado metálico pesado
    const s = clamp(vol, .3, 4), vv = v / vol * (.5 + s * .3);
    noise('lowpass', 400, 1, .5 + s * .2, Math.min(1.4, 1.1 * vv), .003, t, true);
    osc('sine', 75, 30, .45, Math.min(1.2, .9 * vv));
    for (let i = 0; i < 3 + s * 2; i++) noise('bandpass', R(500, 3000), 2.5, R(.04, .12), .5 * vv * R(.4, 1), .002, t + R(0, .25));
    clang(R(140, 220), .35 * vv, 1.1);
    clang(R(500, 700), .15 * vv, .5, t + .05);
  } else if (name === 'zap') {               // estalo elétrico do raio
    noise('highpass', 2600, .7, .09, 1.0 * v); osc('sawtooth', 140, 55, .15, .25 * v);
    for (let i = 0; i < 7; i++) noise('bandpass', R(1500, 7000), 2.5, R(.01, .035), .55 * v * R(.4, 1), .001, t + R(0, .18));
  } else if (name === 'thunder') {           // trovão: estrondo + ronco que rola e se apaga
    noise('highpass', 1100, .7, .07, .55 * v);
    const f = noise('lowpass', 1900, 1, 3, 1.0 * v, .01, t, true); f.frequency.exponentialRampToValueAtTime(80, t + 2.6);
    noise('lowpass', 150, 1, 4.2, .8 * v, .25, t + .1, true); osc('sine', 46, 26, 2.8, .55 * v, .05);
    for (let i = 0; i < 6; i++) noise('lowpass', R(280, 800), 1, R(.3, .9), .5 * v * R(.4, 1), .04, t + R(.2, 2.4), true);
  } else if (name === 'sonic') {             // onda sônica: grave que cai + 'whump' de ar
    osc('sine', 180, 38, .6, .9 * v, .005); osc('sine', 90, 30, .8, .6 * v, .01); noise('lowpass', 900, 1, .35, .5 * v, .005); noise('bandpass', 2400, 6, .12, .12 * v, .002);
  } else if (name === 'weld') {              // solda: estalos e chiado do arco
    noise('highpass', 3000, 1, R(.05, .14), .22 * v, .002); for (let i = 0; i < 3; i++) noise('bandpass', R(2000, 6000), 4, .015, .2 * v * R(.4, 1), .001, t + R(0, .1));
  } else if (name === 'clink') {             // destroço quicando
    clang(R(900, 1800), .09 * v, .18);
  } else if (name === 'flyby') {             // rasante
    const f = noise('bandpass', 350, 2.2, 1.3, .7 * v, .5); f.frequency.exponentialRampToValueAtTime(1900, t + .55); f.frequency.exponentialRampToValueAtTime(300, t + 1.4);
    osc('sawtooth', 210, 120, 1.2, .1 * v, .45);
  } else if (name === 'whistle') {           // bomba caindo
    osc('sine', 1900, 520, 1.6, .16 * v, .2);
  } else if (name === 'beep') {
    [0, .12].forEach((d, i) => osc('sine', i ? 990 : 660, 0, .09, .14 * v, .005, t + d));
  } else if (name === 'power') {
    osc('sine', 400, 1600, .3, .28 * v, .01); osc('triangle', 800, 3200, .3, .1 * v, .01, t + .05);
  } else if (name === 'alarm') {
    const o = c.createOscillator(); o.type = 'square'; o.frequency.setValueAtTime(880, t); o.frequency.setValueAtTime(620, t + .18);
    const g = gain(); env(g, t, .005, .08 * v, .33); o.connect(g).connect(out); o.start(t); o.stop(t + .4);
  }
}
function updateEngineSound() {
  if (!AU.eng) return;
  const e = AU.eng, t = AU.ctx.currentTime;
  const on = G.state === 'play' && !G.paused && player && player.alive;
  let base = 0, freq = 40, noise = 0, thump = 1, whine = 0, servo = 0;
  if (on) {
    const sp = player.vel.length();
    const aimRate = Math.abs(player.aimYaw - e.lastYaw) + Math.abs(player.aimPitch - e.lastPitch);
    e.lastYaw = player.aimYaw; e.lastPitch = player.aimPitch;
    servo = Math.min(.09, aimRate * 2.5);
    if (player.cls === 'tank') { base = .16; freq = 34 + sp * 3.2; noise = .07 + sp * .006; whine = .006 + sp * .0004; }
    else if (player.cls === 'heli') { base = .06; freq = 70 + sp * 1.2; noise = .3; thump = .5 + .5 * Math.sin(G.time * 2 * Math.PI * 7.5); whine = .018; }
    else { base = .03; freq = 55; noise = .02; whine = .004; }
  }
  e.eg.gain.setTargetAtTime(base, t, .1); e.o.frequency.setTargetAtTime(freq, t, .1); e.o2.frequency.setTargetAtTime(freq * .503, t, .1); e.lp.frequency.setTargetAtTime(freq * 6, t, .1);
  e.ng.gain.setTargetAtTime(noise, t, .1); e.thump.gain.setTargetAtTime(Math.max(0.12, thump), t, .01);
  e.wg.gain.setTargetAtTime(whine, t, .2); e.wh.frequency.setTargetAtTime(2200 + freq * 6, t, .2);
  e.sg.gain.setTargetAtTime(servo, t, .04); e.sv.frequency.setTargetAtTime(120 + servo * 900, t, .05);
  // motores gravados: o do veículo atual sobe, os outros somem; a síntese baixa para servir só de "corpo"
  const L = AU.loops; if (!L.rotor && !L.tank) return;
  e.eg.gain.setTargetAtTime(base * .35, t, .1); e.ng.gain.setTargetAtTime(noise * .3, t, .1);
  const kind = on ? player.cls : null, sp = on ? player.vel.length() : 0;
  const set = (k, g, rate) => { if (!L[k]) return; L[k].g.gain.setTargetAtTime(g, t, .15); if (rate) L[k].s.playbackRate.setTargetAtTime(rate, t, .2); };
  set('rotor', kind === 'heli' ? .55 : 0, kind === 'heli' ? .92 + Math.min(.25, sp / 160) + (player.vel.y > 2 ? .05 : 0) : 0);
  set('tank', kind === 'tank' ? .38 + Math.min(.3, sp / 40) : 0, kind === 'tank' ? .85 + Math.min(.45, sp / 30) : 0);
  set('turret', kind === 'turret' ? .12 + servo * 4 : 0, kind === 'turret' ? .9 + servo * 3 : 0);
  // vento: velocidade e altitude do heli
  set('wind', on ? Math.min(.35, .03 + (kind === 'heli' ? sp / 160 + Math.max(0, player.pos.y - 60) / 600 : 0)) : 0);
  // jato: o caça inimigo mais próximo
  let nd = 1e9; if (on) for (const en of enemies) if (en.alive && en.kind === 'fighter') nd = Math.min(nd, en.pos.distanceTo(camera.position));
  set('jet', nd < 400 ? .45 * (1 - nd / 400) : 0, 1);
}

// ============================================================ terreno e regiões
const REGIONS = [
  { id: 'serra', name: 'Serra do Espinhaço', sub: 'Base Avançada Pico-7, Minas Gerais', seed: 7, amp: 120, mount: 260, baseH: 22, water: -8, spawnAz: 35,
    pal: { sand: '#8a7a5c', low: '#3f5a2c', mid: '#5a5a34', high: '#6e665a', cliff: '#4d3f35', peak: '#9a948a' } },
  { id: 'delta', name: 'Delta Amazônico', sub: 'Em produção', locked: true },
  { id: 'gelo', name: 'Cordilheira Gelada', sub: 'Em produção', locked: true },
  { id: 'oceano', name: 'Plataforma Oceânica', sub: 'Em produção', locked: true },
  { id: 'lua', name: 'Lado Oculto da Lua', sub: 'Em produção', locked: true },
  { id: 'colmeia', name: 'Mundo-Colmeia Ossari', sub: 'Em produção', locked: true }
];
let region = REGIONS[0], SEED = 7;
function hash2(ix, iz) { let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iz | 0, 668265263) ^ Math.imul(SEED, 1442695041); h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16; return (h >>> 0) / 4294967296; }
function vnoise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz), b = hash2(ix + 1, iz), c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, z, o) { let s = 0, a = .5, f = 1; for (let i = 0; i < o; i++) { s += a * vnoise(x * f, z * f); f *= 2.03; a *= .5; } return s; }
// MOBA (fase de testes): platô da base inimiga (B), igual ao da base A — plano até 116 m do centro, rampa até 215 m.
// Só existe com BASE_B.on (o local sai de baseBSite, no relevo natural, antes de montar o terreno).
const BASE_B = { on: false, x: 0, z: 0, rot: 0, gate: 0, team: 'B', eA: 0 };
// MOBA de alianças (P212–P214, 14/12): mais duas bases da IA. B = Ossari, C = Mercenários (robôs), D = Dissidentes (Ossari
// rebeldes). Fora dessa partida C e D ficam desligadas e tudo funciona como antes (A × B).
const BASE_C = { on: false, x: 0, z: 0, rot: 0, gate: 0, team: 'C', eA: 0 }, BASE_D = { on: false, x: 0, z: 0, rot: 0, gate: 0, team: 'D', eA: 0 };
const XBASES = [BASE_B, BASE_C, BASE_D];
const nearBaseB = (x, z, r) => { for (const T of XBASES) if (T.on && Math.hypot(x - T.x, z - T.z) < r) return true; return false; }; // perto de qualquer base da IA
// equipes: o mesmo grupo = aliados (a aliança é um bloco: o aliado do meu aliado é meu aliado). TEAM.on só no MOBA de alianças.
const TEAM = { on: false, ids: ['A', 'B', 'C', 'D'], grp: { A: 0, B: 1, C: 2, D: 3 },
  hex: { A: '#5fe8ff', B: '#ff4030', C: '#5aff6e', D: '#c070ff' }, nome: { A: 'Você', B: 'Ossari', C: 'Mercenários', D: 'Dissidentes' } };
function hostile(a, b) { a = a || 'A'; b = b || 'A'; return a !== b && (!TEAM.on || TEAM.grp[a] !== TEAM.grp[b]); }
const tmB = b => b.team || 'A'; // prédio sem equipe é da base A
const tmE = e => e.lane ? e.lane.team : e.team || 'B'; // Ossari das missões e torretas sem equipe são da B
const baseOf = t => XBASES.find(T => T.team === t && T.on) || null;
function heightAt(x, z) {
  const R = region, d = Math.hypot(x, z);
  let h = (fbm(x * .0028, z * .0028, 5) - .47) * R.amp;
  const m = fbm(x * .0011 + 31.7, z * .0011 - 12.3, 4);
  h += Math.pow(Math.max(0, m - .35), 2) * R.mount * 4;
  h += smooth(820, 1150, d) * 260;
  const out = lerp(R.baseH, h, smooth(116, 215, d)); // relevo começa logo depois das barricadas
  if (!BASE_B.on) return out;
  for (const T of XBASES) { if (!T.on) continue; const db = Math.hypot(x - T.x, z - T.z); // MOBA: platô de cada base da IA, igual ao da base A
    if (db < 215) return lerp(R.baseH, out, smooth(116, 215, db)); }
  return out;
}
function normalAt(x, z, out = V3()) {
  return out.set(heightAt(x - 1.5, z) - heightAt(x + 1.5, z), 3, heightAt(x, z - 1.5) - heightAt(x, z + 1.5)).normalize();
}

let world = null;
const buildings = [], animators = [];
// libera geometrias e materiais que não são compartilhados (os de M.* e os de folhas ficam)
function disposeDeep(root) {
  const keep = new Set([...Object.values(M), ...SHEET_MATS.values()]);
  root.traverse(o => {
    if (o.geometry && !o.userData.shared && o.geometry !== SHEET_GEO) o.geometry.dispose();
    if (o.material) for (const m of [].concat(o.material)) if (!keep.has(m) && !m.userData?.shared) { m.dispose(); }
  });
}
function disposeWorld() {
  if (!world) return;
  scene.remove(world);
  disposeDeep(world);
  world = null; buildings.length = 0; animators.length = 0;
}
function buildWorld(R) {
  FLARES_DIRTY = true;
  laneClear(); // pista do MOBA: só existe na fase de testes do MOBA (LANE.want)
  SMALL_STARS.length = 0; // estrelas das luzinhas do cenário: refeitas junto com o mundo
  disposeWorld();
  region = R; SEED = R.seed;
  for (const T of XBASES) { T.on = false; T.root = null; } if (LANE.want) { if (LANE.teams > 2) baseSites4(R); else baseBSite(R); } // MOBA: local da base B no relevo natural; daí em diante o platô dela faz parte do relevo
  world = new THREE.Group(); scene.add(world);
  const SIZE = 2600, SEG = 260;
  const geo = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG); geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setY(i, heightAt(pos.getX(i), pos.getZ(i)));
  geo.computeVertexNormals();
  const nor = geo.attributes.normal, cols = new Float32Array(pos.count * 3);
  const P = {}; for (const k in R.pal) P[k] = new THREE.Color(R.pal[k]);
  const col = new THREE.Color(), tmp = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i), ny = nor.getY(i);
    const n = vnoise(x * .02, z * .02);
    if (y < R.water + 3) col.copy(P.sand);
    else if (y < 40) col.copy(P.low).lerp(P.mid, smooth(0, 40, y) * .7 + n * .3);
    else if (y < 150) col.copy(P.mid).lerp(P.high, smooth(40, 150, y));
    else col.copy(P.high).lerp(P.peak, smooth(150, 260, y));
    if (ny < .8) col.lerp(tmp.copy(P.cliff), smooth(.8, .62, ny));
    col.multiplyScalar(.82 + n * .3);
    cols[i * 3] = col.r; cols[i * 3 + 1] = col.g; cols[i * 3 + 2] = col.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  TEX.detail.repeat.set(260, 260);
  const terrain = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, map: TEX.detail, roughness: .96 }));
  terrain.userData.terrain = true; terrain.material.color.setScalar(.62); terrain.material.onBeforeCompile = sh => injectWear(sh); terrain.material.customProgramCacheKey = () => 'wearT'; if (PBR.done) applyTerrainPBR(terrain.material);
  terrain.receiveShadow = true; terrain.castShadow = false; // o relevo quase nunca projeta sombra visível; economiza ~1 M triângulos
  world.add(terrain);
  // água
  const water = mesh(new THREE.PlaneGeometry(SIZE, SIZE, 220, 220), waterMat(), 0, R.water, 0); // malha densa: ondas de Gerstner no vértice
  water.rotation.x = -Math.PI / 2; water.receiveShadow = false; water.castShadow = false; // sombra dura das luzes coloridas serrilhava a água
  water.renderOrder = -2; // desenha a água antes de halos, feixes e partículas: o brilho na frente dela fica por cima
  world.add(water);
  scatter(R);
  buildBase(R);
  for (const T of XBASES) if (T.on) buildBase(R, T); // MOBA: base(s) da IA, espelhada(s), no(s) platô(s)
  buildRamps(R); // saltos para o Bigfoot (depois da base, para não cair em cima dos prédios)
  buildLandmarks(R); // torre com farol, nave caída, arcos de pedra e a rota de batalha
  // buildVillage(R); — removida a pedido: sem casinhas no meio do mapa
  if (LANE.want) buildLane(R); // MOBA (fase de testes): pista com luzinhas até o local da base inimiga
  baseLodBuild();
}
// MOBA: cada base tem ~450 peças pequenas (barricadas, caixas e caminhões, ~2 chamadas de desenho cada; medido: a base B
// inteira somava +1.700 chamadas por quadro). A base que está longe da câmera (mais de 460 m do centro: a peça mais
// próxima fica a ~300 m, pequena e na neblina da noite) sai do desenho trocando de camada (5: nenhuma câmera nem sombra
// a vê) e volta abaixo de 440 m. A camada não mexe em 'visible' nem em 'alive': nada destruído reaparece, e colisão e
// dano continuam iguais. O piso grande da base B fica sempre (não 'brota' visto do helicóptero). Só com a base B (MOBA).
const BASE_LOD = { sets: [[]], saved: [[]], far: [false], sites: [{ x: 0, z: 0 }] };
function baseLodBuild() {
  const S = BASE_LOD.sites = [{ x: 0, z: 0 }, ...XBASES.filter(T => T.on)]; // 0 = base A; depois cada base da IA ligada
  BASE_LOD.sets = S.map(() => []); BASE_LOD.saved = S.map(() => []); BASE_LOD.far = S.map(() => false);
  for (const o of ENV.list) if (o.prop && (o.type === 'barrier' || o.type === 'crate' || o.type === 'truck')) {
    const k = S.findIndex(T => Math.hypot(o.x - T.x, o.z - T.z) < 175);
    if (k >= 0) for (const m of o.objs || []) { m.userData.lodProp = o; BASE_LOD.sets[k].push(m); }
  }
  S.forEach((T, k) => { if (k && T.root) for (const c of T.root.children) if (!c.userData.lodKeep) BASE_LOD.sets[k].push(c); });
}
function updateBaseLod() { // base A em toda missão (longe dela, de heli ou tanque no campo); base B só no MOBA
  const cx = camera.position.x, cz = camera.position.z, S = BASE_LOD.sites;
  for (let k = 0; k < S.length; k++) {
    const d = Math.hypot(cx - S[k].x, cz - S[k].z), far = BASE_LOD.far[k] ? d > 440 : d > 460;
    if (far === BASE_LOD.far[k]) continue;
    BASE_LOD.far[k] = far; const sv = BASE_LOD.saved[k];
    if (far) { const bx = S[k].x, bz = S[k].z;
      for (const o of BASE_LOD.sets[k]) { const q = o.userData.lodProp; if (q && (q.carried || Math.hypot(q.x - bx, q.z - bz) > 200)) continue; // caixa no gancho/raio ou levada para longe: fica
        o.traverse(m => { sv.push(m, m.layers.mask); m.layers.set(5); }); } }
    else { for (let i = 0; i < sv.length; i += 2) sv[i].layers.mask = sv[i + 1]; sv.length = 0; }
  }
}

// LOD de sombra: peça pequena e longe da câmera não desenha sombra (medido na t5: −6 ms e −340 chamadas por quadro).
// Só liga/desliga castShadow: não muda luz nem programa (não recompila). A lista é refeita a cada 2 s e cada quadro
// revê 1/10 dela; a volta tem folga de 10% para a sombra não piscar na divisa. Instanciadas (árvores, pedras) ficam de fora.
const SLOD = { list: [], i: 0, t: 0 }, _slV = V3();
function shadowLodFar(o, cam) {
  const g = o.geometry; if (!g.boundingSphere) g.computeBoundingSphere();
  const bs = g.boundingSphere, e = o.matrixWorld.elements;
  const r = bs.radius * Math.sqrt(Math.max(e[0] * e[0] + e[1] * e[1] + e[2] * e[2], e[4] * e[4] + e[5] * e[5] + e[6] * e[6], e[8] * e[8] + e[9] * e[9] + e[10] * e[10]));
  const d = _slV.copy(bs.center).applyMatrix4(o.matrixWorld).distanceTo(cam), f = o.userData.sLod ? .9 : 1;
  return (r < .6 && d > 25 * f) || (r < 1.5 && d > 60 * f) || (r < 3 && d > 120 * f) || (r < 6 && d > 220 * f);
}
function updateShadowLod(dt) {
  if (!S.shadows) { if (SLOD.list.length) { for (const o of SLOD.list) if (o.userData.sLod) { o.castShadow = true; o.userData.sLod = false; } SLOD.list.length = 0; } return; }
  if ((SLOD.t -= dt) <= 0 || !SLOD.list.length) { SLOD.t = 2; SLOD.list.length = 0; scene.traverse(o => { if (o.isMesh && !o.isInstancedMesh && o.geometry && (o.castShadow || o.userData.sLod)) SLOD.list.push(o); }); }
  const L = SLOD.list, cam = camera.position;
  for (let n = Math.ceil(L.length / 10); n > 0; n--) {
    if (SLOD.i >= L.length) SLOD.i = 0;
    const o = L[SLOD.i++]; if (!o) break;
    const far = shadowLodFar(o, cam);
    if (far && o.castShadow) { o.castShadow = false; o.userData.sLod = true; }
    else if (!far && o.userData.sLod) { o.castShadow = true; o.userData.sLod = false; }
  }
}

const ENV = { list: [], grid: new Map(), meshes: {} };
function envKey(x, z) { return Math.floor(x / 24) + ',' + Math.floor(z / 24); }
function envAdd(o) { ENV.list.push(o); const k = envKey(o.x, o.z); if (!ENV.grid.has(k)) ENV.grid.set(k, []); ENV.grid.get(k).push(o); }
function envQuery(x, z, r, cb) {
  const x0 = Math.floor((x - r) / 24), x1 = Math.floor((x + r) / 24), z0 = Math.floor((z - r) / 24), z1 = Math.floor((z + r) / 24);
  for (let i = x0; i <= x1; i++) for (let j = z0; j <= z1; j++) {
    const c = ENV.grid.get(i + ',' + j); if (!c) continue;
    for (const o of c) if (o.alive && Math.hypot(o.x - x, o.z - z) < r + o.r) cb(o);
  }
}
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
function destroyEnv(o, from, crush) {
  if (!o.alive || o.invuln || NET.ghost) return;
  if (NET.on && !NET.apply && o.ni !== undefined) netEv('x', o.ni, crush ? 1 : 0);
  if (o.cargo) { // contêiner, cápsula, caixa-preta: explosão perto só amassa (40% da vida); presa no feixe/gancho não quebra pelo cenário
    if (o.carriedBy && o.hp > 0) return;
    if (o.hp > 0) { o.hp -= o.maxHp * .4; if (o.hp > 0) { if (o.objs && o.objs[0]) propWear(o, from); return; } }
    cargoBroken(o);
  }
  o.alive = false;
  if (from) from = from.clone(); // os temporários (_d etc.) são reescritos abaixo
  if (o.prop) { propDestroy(o, from); return; }
  for (const [m, i] of o.parts) { m.setMatrixAt(i, ZERO); m.instanceMatrix.needsUpdate = true; }
  const k = S.particles;
  if (crush && o.type === 'tree') { // esmagada pela esteira: some inteira em lascas de madeira e folhas
    const at = V3(o.x, o.y + .6, o.z);
    if (!o.bare) paperBurst(_d.set(o.x, o.y + o.h * .7, o.z), 14, leafHex(o), 1.8 * o.s, 1.6, 0);
    paperBurst(at, 10, '#6a4a2c', 1.2, 2.2, 0);
    for (let i = 0; i < 10 * k; i++) SMOKE.spawn(o.x + rand(-1, 1), o.y + rand(0, 2), o.z + rand(-1, 1), rand(-3, 3), rand(0, 3), rand(-3, 3), rand(.8, 1.6), .5, 2, .25, .22, .16, .3, .28, .22, .7, 1.2, 2);
    return;
  }
  if (o.type === 'rock') {
    for (let i = 0; i < 14 * k; i++) SMOKE.spawn(o.x + rand(-o.r, o.r), o.y + rand(0, o.r), o.z + rand(-o.r, o.r), rand(-3, 3), rand(1, 5), rand(-3, 3), rand(1, 2.5), 1.5, 6, .45, .42, .38, .5, .48, .45, .6, 1.2, -1);
    for (let i = 0; i < 4 && debris.length < 90; i++) {
      const d = new THREE.Mesh(DGEO[1], M.rock); d.castShadow = true; d.position.set(o.x, o.y + o.r * .5, o.z); d.scale.setScalar(o.r * rand(.25, .5));
      _a.randomDirection(); _a.y = Math.abs(_a.y);
      debris.push({ m: d, v: _a.clone().multiplyScalar(rand(4, 10)), w: V3(rand(-5, 5), rand(-5, 5), rand(-5, 5)), life: rand(3, 6), burn: false }); scene.add(d);
    }
  } else {
    for (let i = 0; i < 22 * k; i++) SMOKE.spawn(o.x + rand(-2, 2), o.y + o.h * rand(.5, 1.1), o.z + rand(-2, 2), rand(-4, 4), rand(-1, 3), rand(-4, 4), rand(1, 2.2), .6, 1.8, .16, .32, .1, .2, .3, .12, .9, 1.4, 4);
    // tronco tomba na direção do impacto
    const log = mesh(new THREE.CylinderGeometry(.2 * o.s, .3 * o.s, o.h, 6), M.trunk); log.castShadow = true;
    const pivot = new THREE.Group(); pivot.position.set(o.x, o.y, o.z); log.position.y = o.h / 2; pivot.add(log);
    const crown = new THREE.Mesh(crownGeo(o.kind || 'round'), M.leafV); crown.scale.setScalar(o.s); crown.castShadow = true; crown.visible = !o.bare; pivot.add(crown);
    if (!o.bare) paperBurst(_d.set(o.x, o.y + o.h, o.z), 8, leafHex(o), 1.5 * o.s, .8, .05);
    scene.add(pivot);
    const ax = from ? V3(from.z - o.z, 0, o.x - from.x).normalize().negate() : V3(1, 0, 0);
    if (ax.lengthSq() < .1) ax.set(1, 0, 0);
    fx.push({ t: 0, dur: 6, update(t) { const a = Math.min(1, t * 6); pivot.quaternion.setFromAxisAngle(ax, -a * a * 1.45); if (t > .8) pivot.position.y = o.y - (t - .8) * 10; }, end() { scene.remove(pivot); log.geometry.dispose(); } });
  }
}
// árvores copiadas do Lendas do Oriente: tronco + bolotas facetadas em dois tons (5 na redonda, 7 no salgueiro, 7 folhas na palmeira)
// na Serra do Espinhaço a "dourada" vira ipê-amarelo e a cerejeira vira ipê-rosa; o pinheiro ganhou 3 andares
const TREE_KINDS = {
  round: { trunk: 3.4, tw: 1.1, cols: ['#39783e', '#528d46'], n: 5, br: 1.15, ring: .72, y0: .44, dy: .6, sy: 1 },
  ipeA: { trunk: 3.6, tw: 1.05, cols: ['#d89a3b', '#e7b74e'], n: 5, br: 1.15, ring: .74, y0: .44, dy: .6, sy: 1 },
  ipeR: { trunk: 3.6, tw: 1.05, cols: ['#f2a6c4', '#ffc1d4'], n: 5, br: 1.15, ring: .74, y0: .44, dy: .6, sy: 1 },
  willow: { trunk: 3.0, tw: 1.2, cols: ['#789b48', '#8dac51'], n: 7, br: .9, ring: .6, y0: -.19, dy: .19, sy: 1.18, mod: 3 },
  palm: { trunk: 5.5, tw: 1.3, cols: ['#3f7a3a', '#5b9446'], palm: true },
  pine: { trunk: 2.6, tw: .95, cols: ['#2f5a2e', '#3d6b35'], cones: [[1.9, 2.6, .5], [1.5, 2.3, 1.6], [1.0, 2.0, 2.7]] }
};
const CROWN_GEO = {};
function crownGeo(kind, lo = false) {
  const key = lo ? kind + '_lo' : kind; if (CROWN_GEO[key]) return CROWN_GEO[key];
  const T = TREE_KINDS[kind], parts = [], m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sv = V3(), pv = V3(), c = new THREE.Color();
  const add = (geo, col, x, y, z, sx, sy, sz, rx = 0, ry = 0) => {
    const g = geo.index ? geo.toNonIndexed() : geo.clone(); e.set(rx, ry, 0, 'YXZ'); q.setFromEuler(e); m.compose(pv.set(x, y, z), q, sv.set(sx, sy, sz)); g.applyMatrix4(m);
    c.set(col); const n = g.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(a, 3)); parts.push(g); };
  if (T.cones) { const cone = new THREE.ConeGeometry(1, 1, lo ? 5 : 7); T.cones.forEach(([r, hh, y], i) => add(cone, T.cols[i % 2], 0, T.trunk + y, 0, r, hh, r)); }
  else if (T.palm) { const leaf = new THREE.SphereGeometry(1, lo ? 5 : 8, lo ? 3 : 5); for (let i = 0; i < 7; i++) { const a = i * TAU / 7; add(leaf, T.cols[i % 2], Math.sin(a) * .8, T.trunk - .1 - Math.abs(Math.cos(a)) * .22, Math.cos(a) * .8, .42, .15, 1.8, .42, a); } }
  else { const blob = new THREE.IcosahedronGeometry(1, lo ? 0 : 1); for (let i = 0; i < T.n; i++) { const a = i * TAU / T.n; add(blob, T.cols[i % 2], Math.sin(a) * T.ring, T.trunk + T.y0 + (i % (T.mod || 2)) * T.dy, Math.cos(a) * T.ring, T.br, T.br * T.sy, T.br); } }
  const out = new THREE.BufferGeometry();
  for (const [k, n] of [['position', 3], ['normal', 3], ['color', 3]]) { let len = 0; for (const g of parts) len += g.attributes[k].array.length;
    const arr = new Float32Array(len); let o = 0; for (const g of parts) { arr.set(g.attributes[k].array, o); o += g.attributes[k].array.length; g.dispose(); } out.setAttribute(k, new THREE.BufferAttribute(arr, n)); }
  out.computeBoundingSphere(); out.userData.shared = true; return CROWN_GEO[key] = out;
}
// árvores em pedaços de 420 m: o que está fora da tela (ou fora da área da sombra) nem é desenhado; longe do olho a copa vira a versão leve
const TREE_LOD = [];
function updateTreeLOD() {
  const cx = camera.position.x, cz = camera.position.z;
  for (const c of TREE_LOD) { const dx = Math.max(c.x0 - cx, 0, cx - c.x1), dz = Math.max(c.z0 - cz, 0, cz - c.z1);
    const g = dx * dx + dz * dz < 260 * 260 ? c.hi : c.lo; if (c.mesh.geometry !== g) c.mesh.geometry = g; }
}
const leafHex = o => (TREE_KINDS[o.kind] || TREE_KINDS.round).cols[1];
function pickTreeKind(R, x, z, h, rnd) {
  if (h < R.water + 7 && rnd() < .65) return 'willow'; // beira d'água
  const g = vnoise(x * .007 + 31, z * .007 - 17); // manchas de ipê floridos (bosques do mesmo tipo)
  if (g > .74) return rnd() < .7 ? 'ipeA' : 'round';
  if (g < .2) return rnd() < .6 ? 'ipeR' : 'round';
  if (h < 30 && rnd() < .07) return 'palm';
  return rnd() < .42 ? 'pine' : 'round';
}
function scatter(R) {
  ENV.list.length = 0; ENV.grid.clear();
  const rnd = mulberry(R.seed * 99);
  const N = 1100;
  const trunk = new THREE.CylinderGeometry(.18, .28, 1, 6);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = V3(), p = V3(), e = new THREE.Euler(), tint = new THREE.Color();
  const CH = 420, NC = 5, cellOf = (x, z) => clamp(Math.floor((x + 1050) / CH), 0, NC - 1) + clamp(Math.floor((z + 1050) / CH), 0, NC - 1) * NC;
  const recs = [], cnt = new Map(), inc = key => cnt.set(key, (cnt.get(key) || 0) + 1);
  TREE_LOD.length = 0;
  let k = 0;
  for (let i = 0; i < N * 4 && k < N; i++) {
    const x = (rnd() - .5) * 2100, z = (rnd() - .5) * 2100, d = Math.hypot(x, z);
    if (d < 125 || d > 1050 || nearBaseB(x, z, 135)) continue;
    const h = heightAt(x, z); if (h < R.water + 2 || h > 170) continue;
    if (normalAt(x, z, _a).y < .86) continue;
    // aglomera em bosques
    if (vnoise(x * .01 + 7, z * .01) < .42 && d > 160) continue;
    const sc = .7 + rnd() * .9, kind = pickTreeKind(R, x, z, h, rnd), TK = TREE_KINDS[kind], th = TK.trunk * sc;
    const o = { type: 'tree', x, z, y: h, r: 1.4 * sc, h: th, s: sc, kind, pine: kind === 'pine', alive: true, parts: [] };
    const c = cellOf(x, z); recs.push({ o, c, rot: rnd() * TAU, tint: .84 + rnd() * .3 }); inc('t' + c); inc(kind + c);
    envAdd(o); k++;
  }
  // um InstancedMesh por pedaço (tronco) e por pedaço+tipo (copa inteira numa instância: a geometria já tem as bolotas e as duas cores)
  const meshes = new Map(), fill = new Map();
  const get = (key, mk) => { if (!meshes.has(key)) { meshes.set(key, mk(cnt.get(key))); fill.set(key, 0); } return meshes.get(key); };
  for (const r of recs) {
    const { o, c } = r, TK = TREE_KINDS[o.kind]; e.set(0, r.rot, 0); q.setFromEuler(e);
    const iT = get('t' + c, n => new THREE.InstancedMesh(trunk, M.trunk, n)), it = fill.get('t' + c); fill.set('t' + c, it + 1);
    s.set(o.s * TK.tw, o.h, o.s * TK.tw); p.set(o.x, o.y + o.h / 2, o.z); m4.compose(p, q, s); iT.setMatrixAt(it, m4); o.parts.push([iT, it]);
    const kk = o.kind + c, im = get(kk, n => { const m = new THREE.InstancedMesh(crownGeo(o.kind), M.leafV, n);
      const ix = c % NC, iz = Math.floor(c / NC); TREE_LOD.push({ mesh: m, hi: crownGeo(o.kind), lo: crownGeo(o.kind, true), x0: -1050 + ix * CH, x1: -1050 + (ix + 1) * CH, z0: -1050 + iz * CH, z1: -1050 + (iz + 1) * CH }); return m; });
    const j = fill.get(kk); fill.set(kk, j + 1);
    s.setScalar(o.s); p.set(o.x, o.y, o.z); m4.compose(p, q, s); im.setMatrixAt(j, m4); im.setColorAt(j, tint.setScalar(r.tint)); o.parts.push([im, j]);
  }
  for (const m of meshes.values()) { m.computeBoundingSphere(); m.castShadow = true; m.receiveShadow = true; world.add(m); }
  // pedras arredondadas
  const NR = 360, rg = new THREE.IcosahedronGeometry(1, 1), iR = new THREE.InstancedMesh(rg, M.rock, NR);
  k = 0;
  for (let i = 0; i < NR * 3 && k < NR; i++) {
    const x = (rnd() - .5) * 2100, z = (rnd() - .5) * 2100; if (Math.hypot(x, z) < 118 || nearBaseB(x, z, 128)) continue;
    const h = heightAt(x, z), sc = .7 + rnd() * rnd() * 4;
    e.set(rnd() * 3, rnd() * 3, rnd() * 3); q.setFromEuler(e); s.set(sc * (1 + rnd() * .6), sc * .65, sc); p.set(x, h + sc * .15, z);
    m4.compose(p, q, s); iR.setMatrixAt(k, m4);
    envAdd({ type: 'rock', x, z, y: h, r: sc * 1.1, h: sc, alive: true, parts: [[iR, k]] }); k++;
  }
  iR.count = k; iR.castShadow = iR.receiveShadow = true;
  world.add(iR);
}

// ============================================================ rampas (P308): saltos do Bigfoot
// rampa de sucata (estilo Mad Max): chapas enferrujadas sobre laterais de ferro, faixa amarela e preta na borda, pneus velhos no pé.
// O chão das rodas é groundAt = max(relevo, rampa). Cada rampa fica num lugar com embalo plano antes e pouso em descida (salto simulado).
const RAMPS = [];
const RAMP_MATS = ['#7a5236', '#6a5a4a', '#8a6440', '#5a4c40'].map(c => new THREE.MeshStandardMaterial({ color: c, roughness: .85, metalness: .35 }));
const RAMP_SIDE = new THREE.MeshStandardMaterial({ color: '#3d3733', roughness: .8, metalness: .5, side: THREE.DoubleSide });
let RAMP_STRIPE = null;
function rampStripeMat() {
  if (RAMP_STRIPE) return RAMP_STRIPE;
  const c = document.createElement('canvas'); c.width = 128; c.height = 32; const x = c.getContext('2d');
  x.fillStyle = '#1a1714'; x.fillRect(0, 0, 128, 32); x.fillStyle = '#e8b21c';
  for (let i = -2; i < 10; i++) { x.beginPath(); x.moveTo(i * 16, 32); x.lineTo(i * 16 + 8, 32); x.lineTo(i * 16 + 24, 0); x.lineTo(i * 16 + 16, 0); x.fill(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping;
  return RAMP_STRIPE = new THREE.MeshStandardMaterial({ map: t, roughness: .7, metalness: .2 });
}
function rampTopAt(x, z) {
  let best = -Infinity;
  for (const r of RAMPS) { if (!r.alive) continue; const dx = x - r.cx, dz = z - r.cz; if (dx * dx + dz * dz > r.R2) continue;
    const ux = x - r.sx, uz = z - r.sz, u = ux * r.fx + uz * r.fz, w = ux * r.fz - uz * r.fx;
    if (u < 0 || u > r.L || Math.abs(w) > r.W / 2) continue;
    best = Math.max(best, r.y0 + (r.y1 - r.y0) * (u / r.L)); }
  return best;
}
function groundAt(x, z) { const h = heightAt(x, z); return RAMPS.length ? Math.max(h, rampTopAt(x, z)) : h; }
function addRamp(sx, sz, fx, fz, L, W, H, rnd) {
  const y0 = heightAt(sx, sz) - .05, lipG = heightAt(sx + fx * L, sz + fz * L), y1 = lipG + H, Hh = y1 - y0;
  const g = new THREE.Group(); g.position.set(sx, y0, sz); g.rotation.y = Math.atan2(fx, fz);
  const a = Math.atan2(Hh, L), D = Math.hypot(L, Hh), n = 4;
  for (let i = 0; i < n; i++) { // chapas do piso, cada uma de um jeito (sucata)
    const len = D / n + .25, f = (i + .5) / n, pl = box(W - rand(0, .5), .28, len, RAMP_MATS[Math.floor(rnd() * RAMP_MATS.length)]);
    pl.rotation.x = -a + rand(-.015, .015); pl.rotation.z = rand(-.02, .02);
    pl.position.set(rand(-.15, .15), Hh * f - .14 * Math.cos(a), L * f + .14 * Math.sin(a)); g.add(pl);
  }
  const drop = lipG - y0; // chão na borda em relação ao começo
  const sh = new THREE.Shape([new THREE.Vector2(0, -1.2), new THREE.Vector2(L, drop - 1.2), new THREE.Vector2(L, Hh), new THREE.Vector2(0, 0)]);
  const sg = new THREE.ExtrudeGeometry(sh, { depth: .25, bevelEnabled: false }); sg.rotateY(-Math.PI / 2);
  for (const sd of [-1, 1]) { const m = new THREE.Mesh(sg, RAMP_SIDE); m.position.x = sd * W / 2 + (sd > 0 ? .25 : 0); g.add(m); }
  const lipH = Hh - drop + 1.2, lip = box(W + .5, lipH, .3, rampStripeMat()); lip.position.set(0, Hh - lipH / 2, L + .1);
  lip.material.map.repeat.set(W / 3, 1); g.add(lip);
  for (const sd of [-1, 1]) { const tr = new THREE.Mesh(new THREE.TorusGeometry(.62, .26, 8, 14), TIRE); tr.rotation.x = Math.PI / 2; tr.position.set(sd * (W / 2 + 1.1), .25, rand(.5, 2)); g.add(tr); }
  const baked = bakeStatic(g); // uma malha por material
  const r = { sx, sz, fx, fz, L, W, H, y0, y1, cx: sx + fx * L / 2, cz: sz + fz * L / 2, R2: (L / 2 + W) ** 2, hp: 600, maxHp: 600, alive: true, mesh: baked };
  RAMPS.push(r);
  // limpa árvores e pedras do embalo, da rampa e do pouso
  for (let t = -45; t <= L + 50; t += 6) envQuery(sx + fx * t, sz + fz * t, W * .8, o => { if (o.prop || !o.alive) return; o.alive = false; for (const [m, i] of o.parts) { m.setMatrixAt(i, ZERO); m.instanceMatrix.needsUpdate = true; } });
  return r;
}
function buildRamps(R) {
  RAMPS.length = 0;
  const rnd = mulberry(R.seed * 313 + 5); let tries = 0;
  while (RAMPS.length < 12 && tries++ < 700) {
    const az = rnd() * TAU, d = 190 + rnd() * 560, sx = Math.sin(az) * d, sz = Math.cos(az) * d;
    const h0 = heightAt(sx, sz); if (h0 < R.water + 2.5) continue;
    if (nearBaseB(sx, sz, 245)) continue; // MOBA: nada de rampa no platô da base B
    if (RAMPS.some(r => Math.hypot(r.sx - sx, r.sz - sz) < 110)) continue;
    if (buildings.some(b => Math.hypot(b.pos.x - sx, b.pos.z - sz) < b.radius + 35)) continue;
    const big = RAMPS.length % 5 === 1 || RAMPS.length % 5 === 3, L = big ? 16 : 11, W = big ? 8 : 6.5, H = big ? 5.2 : 3.2; // 2 em cada 5 são grandes
    let best = null;
    for (let k = 0; k < 12; k++) { const ya = k / 12 * TAU, fx = Math.sin(ya), fz = Math.cos(ya);
      let ok = true; // embalo: 45 m antes quase plano e seco
      for (let t = 5; t <= 45; t += 5) { const hx = heightAt(sx - fx * t, sz - fz * t); if (hx < R.water + 1.5 || Math.abs(hx - h0) > 3 + t * .06) { ok = false; break; } }
      if (!ok) continue;
      const hl = heightAt(sx + fx * L, sz + fz * L); if (Math.abs(hl - h0) > 2.5) continue;
      // salto simulado a 24 m/s: pousa longe, fora da água e de preferência numa descida
      const lipY = hl + H, ang = Math.atan2(lipY - h0, L); let vy = 24 * Math.sin(ang), px = 0, py = lipY, land = null; const vx = 24 * Math.cos(ang);
      for (let st = 0; st < 90; st++) { px += vx * .05; vy -= 13 * .05; py += vy * .05; const gx = sx + fx * (L + px), gz = sz + fz * (L + px), gh = heightAt(gx, gz);
        if (py <= gh) { land = { dist: px, wet: gh < R.water + .5, slope: (heightAt(gx + fx * 3, gz + fz * 3) - heightAt(gx - fx * 3, gz - fz * 3)) / 6 }; break; } }
      if (!land || land.wet || land.dist < 14) continue;
      const score = land.dist - Math.max(0, land.slope) * 40 - Math.min(0, land.slope) * 15;
      if (!best || score > best.score) best = { score, fx, fz };
    }
    if (best) addRamp(sx, sz, best.fx, best.fz, L, W, H, rnd);
  }
}
function rampSplash(at, r, dmg) {
  if (NET.ghost) return;
  for (const rp of RAMPS) { if (!rp.alive) continue; const d = Math.hypot(rp.cx - at.x, rp.cz - at.z); if (d > r + rp.L / 2) continue;
    rp.hp -= dmg * clamp(1 - d / (r + rp.L / 2), .3, 1);
    if (rp.hp <= 0) { rp.alive = false; rp.mesh.visible = false; const c = V3(rp.cx, (rp.y0 + rp.y1) / 2, rp.cz);
      paperBurst(c, 26, '#7a5236', rp.W * .6, 1.6, .5); burnSpot(c, rp.W * .5, 9);
      for (let i = 0; i < 14 * S.particles; i++) SMOKE.spawn(c.x + rand(-4, 4), c.y + rand(0, 2), c.z + rand(-4, 4), rand(-3, 3), rand(1, 4), rand(-3, 3), rand(1.5, 3), 1, 5, .35, .32, .3, .4, .38, .36, .6, 1.4, 1); } }
}
// pouso do salto: poeira, tranco, suspensão afunda; tombo muito alto machuca; mostra a distância
const _ln = V3();
function landJump(v, gY) {
  // impacto = velocidade contra o chão (perpendicular à encosta): pousar numa descida, acompanhando o salto, é macio
  const n = normalAt(v.pos.x, v.pos.z, _ln), vx = Math.sin(v.yaw) * v.speed, vz = Math.cos(v.yaw) * v.speed;
  const hit = Math.max(0, -(vx * n.x + v.vy * n.y + vz * n.z)), air = v.airT || 0; v.pos.y = gY; v.air = false; v.vy = 0; v.squash = Math.min(1, hit / 14);
  for (let i = 0; i < Math.min(18, 4 + hit) * S.particles; i++) SMOKE.spawn(v.pos.x + rand(-3, 3), gY + .3, v.pos.z + rand(-3, 3), rand(-5, 5), rand(.5, 2.5), rand(-5, 5), rand(1.2, 2.4), .6, 3, .45, .38, .28, .5, .44, .36, .6, 1.4, 1);
  if (v === player) { G.shake += Math.min(1.4, hit * .07); sfx('crash', Math.min(1, .25 + hit * .04), v.pos); }
  if (hit > 21) { const d = (hit - 21) * 26; if (v === player) damagePlayer(d); else hurtVehicle(v, d); } // monster truck aguenta tranco grande
  if (v.pax && v.pax.length && hit > 13) { const u = v.pax.pop(); u.civ.st = 'wait'; u.civ.car = null; u.m.visible = true; // tranco forte: alguém cai da caçamba
    u.m.position.set(v.pos.x + rand(-4, 4), 0, v.pos.z + rand(-4, 4)); u.m.position.y = heightAt(u.m.position.x, u.m.position.z); radio('Um passageiro caiu do Bigfoot no tranco! Volte para buscá-lo.'); }
  if (v === player && v.jumpFrom && air > .45) { const dist = Math.hypot(v.pos.x - v.jumpFrom.x, v.pos.z - v.jumpFrom.z);
    if (dist >= 15) { const rec = dist > (G.bestJump || 0); G.bestJump = Math.max(G.bestJump || 0, dist); radio(rec ? `Salto de ${Math.round(dist)} m! Novo recorde.` : `Salto de ${Math.round(dist)} m (recorde: ${Math.round(G.bestJump)} m)`); } }
  v.jumpFrom = null;
}

// ============================================================ marcos do mapa (P306, P311): trajeto interessante e orientação sem radar
// 1) torre de rádio vermelha e branca com farol piscando no ponto mais alto da serra (dá para se orientar de qualquer lugar)
// 2) nave Ossari caída num vale: casco inclinado meio enterrado, rachaduras verdes acesas, fumaça, cristais, destroços e o rastro queimado
// 3) arcos de pedra grandes, o Bigfoot passa por baixo
// 4) rota de batalha no caminho por onde os inimigos chegam: carcaças queimadas de tanques, crateras e árvores sem folhas
const LMARKS = { beacons: [], smoke: [], t: 0, list: [] };
const MK = {
  metal: new THREE.MeshStandardMaterial({ color: '#4a4468', roughness: .42, metalness: .55 }),
  metal2: new THREE.MeshStandardMaterial({ color: '#3d3558', roughness: .5, metalness: .7 }),
  glass: new THREE.MeshStandardMaterial({ color: '#0c2a2a', roughness: .1, metalness: .3, emissive: '#0a4a3a', emissiveIntensity: .6 }),
  glowG: new THREE.MeshStandardMaterial({ color: '#173a22', emissive: '#4dff8a', emissiveIntensity: 3.2, roughness: .4 }),
  glowV: new THREE.MeshStandardMaterial({ color: '#2a1840', emissive: '#b06aff', emissiveIntensity: 2.4, roughness: .4 }),
  crystal: new THREE.MeshStandardMaterial({ color: '#1a6a6a', emissive: '#38e8d8', emissiveIntensity: 1.6, roughness: .15, metalness: .1, flatShading: true }),
  char: new THREE.MeshStandardMaterial({ color: '#1d1b19', roughness: 1, metalness: .2 }),
  char2: new THREE.MeshStandardMaterial({ color: '#2e2a26', roughness: .95, metalness: .3 }),
  rust: new THREE.MeshStandardMaterial({ color: '#5a3a28', roughness: .9, metalness: .4 }),
  red: new THREE.MeshStandardMaterial({ color: '#b8402c', roughness: .6, metalness: .5 }),
  white: new THREE.MeshStandardMaterial({ color: '#dedad2', roughness: .6, metalness: .5 }),
  concrete: new THREE.MeshStandardMaterial({ color: '#8a8780', roughness: .95 }),
  beacon: new THREE.MeshStandardMaterial({ color: '#400000', emissive: '#ff2a1a', emissiveIntensity: 5, roughness: .3 }),
  rock: new THREE.MeshStandardMaterial({ color: '#7a6a5c', roughness: .95, flatShading: true }),
  scorch: null, strip: null
};
for (const m of [...Object.values(MK), ...RAMP_MATS, RAMP_SIDE]) if (m) m.userData.shared = true;
function scorchMat(strip) {
  const key = strip ? 'strip' : 'scorch'; if (MK[key]) return MK[key];
  const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d');
  const g = strip ? x.createLinearGradient(0, 0, 64, 0) : x.createRadialGradient(32, 32, 3, 32, 32, 32);
  if (strip) { g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(.3, 'rgba(0,0,0,.7)'); g.addColorStop(.7, 'rgba(0,0,0,.7)'); g.addColorStop(1, 'rgba(0,0,0,0)'); }
  else { g.addColorStop(0, 'rgba(0,0,0,.85)'); g.addColorStop(.55, 'rgba(0,0,0,.55)'); g.addColorStop(1, 'rgba(0,0,0,0)'); }
  x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  const m = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), color: '#ffffff', transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  m.userData.shared = true; return MK[key] = m;
}
// marca no chão que acompanha o relevo (cratera redonda ou faixa do rastro)
const DECALS = [[], []];
function groundDecal(x, z, w, l = w, yaw = 0, strip = false) {
  const geo = new THREE.PlaneGeometry(w, l, 6, Math.max(2, Math.round(l / 4))); geo.rotateX(-Math.PI / 2); geo.rotateY(yaw);
  const p = geo.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, heightAt(x + p.getX(i), z + p.getZ(i)) + .15);
  geo.translate(x, 0, z); const g2 = geo.toNonIndexed(); geo.dispose(); DECALS[strip ? 1 : 0].push(g2);
}
function flushDecals() { // todas as marcas no chão viram 2 malhas (cratera e rastro)
  DECALS.forEach((list, k) => { if (!list.length) return; const mg = mergeGeometries(list); list.forEach(g => g.dispose()); list.length = 0;
    const m = new THREE.Mesh(mg, scorchMat(k === 1)); m.renderOrder = 1; m.receiveShadow = false; m.frustumCulled = false; world.add(m); });
}
// junta as peças paradas por material (menos chamadas de desenho); devolve o grupo novo já no mundo
function bakeStatic(g, shadow = true) { const out = mergeByMat(g); out.traverse(o => { if (o.isMesh) { o.castShadow = shadow; o.receiveShadow = true; } }); world.add(out); return out; }
function beam(p0, p1, t, mat) { const d = _bm1.copy(p1).sub(p0), L = d.length(), m = box(t, L, t, mat); m.position.copy(p0).addScaledVector(d, .5); m.quaternion.setFromUnitVectors(_bm2.set(0, 1, 0), d.normalize()); return m; }
const _bm1 = V3(), _bm2 = V3();
function clearEnv(x, z, r) { envQuery(x, z, r, o => { if (o.prop || !o.alive) return; o.alive = false; for (const [m, i] of o.parts) { m.setMatrixAt(i, ZERO); m.instanceMatrix.needsUpdate = true; } }); }
function burnTrees(x, z, r, chance, rnd) { envQuery(x, z, r, o => { if (o.type !== 'tree' || !o.alive || o.bare || rnd() > chance) return; o.bare = true; for (const [m, i] of o.parts.slice(1)) { m.setMatrixAt(i, ZERO); m.instanceMatrix.needsUpdate = true; } o.parts = o.parts.slice(0, 1); }); }
function buildMast(x, z) {
  const y = heightAt(x, z), Ht = 44, g = new THREE.Group(), lat = new THREE.Group(); g.position.set(x, y - .3, z);
  const seg = 7, b0 = 3.4, b1 = .7, C4 = [[1, 1], [1, -1], [-1, -1], [-1, 1]];
  for (let i = 0; i < seg; i++) { const ya = i / seg * Ht, yb = (i + 1) / seg * Ht, wa = lerp(b0, b1, i / seg), wb = lerp(b0, b1, (i + 1) / seg), mat = i % 2 ? MK.white : MK.red;
    for (const [sx, sz] of C4) lat.add(beam(V3(sx * wa, ya, sz * wa), V3(sx * wb, yb, sz * wb), .34, mat));
    for (let k = 0; k < 4; k++) { const a = C4[k], b = C4[(k + 1) % 4];
      lat.add(beam(V3(a[0] * wb, yb, a[1] * wb), V3(b[0] * wb, yb, b[1] * wb), .2, mat));
      lat.add(beam(V3(a[0] * wa, ya, a[1] * wa), V3(b[0] * wb, yb, b[1] * wb), .13, mat)); } }
  for (const k of [0, 1]) { const a = k * 2.3 + .4, d = new THREE.Mesh(new THREE.SphereGeometry(1.5, 12, 6, 0, TAU, 0, Math.PI / 2.8), MK.white);
    d.position.set(Math.sin(a) * 1.7, 29 + k * 5, Math.cos(a) * 1.7); d.lookAt(Math.sin(a) * 9, 29 + k * 5, Math.cos(a) * 9); d.rotateX(Math.PI / 2); lat.add(d); }
  lat.add(box(8.5, 1.2, 8.5, MK.concrete, 0, .2, 0));
  const merged = mergeByMat(lat); merged.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } }); g.add(merged);
  const bt = new THREE.Mesh(new THREE.SphereGeometry(.75, 12, 8), MK.beacon); bt.position.y = Ht + .75; bt.userData.flareOmni = '#ff3a2a'; g.add(bt);
  const bm = new THREE.Mesh(new THREE.SphereGeometry(.5, 10, 6), MK.beacon); bm.position.set(lerp(b0, b1, .55) + .45, Ht * .55, 0); bm.userData.flareOmni = '#ff3a2a'; g.add(bm);
  world.add(g); clearEnv(x, z, 9);
  const o = addProp('pole', x, z, 3.4, Ht, 1600, [g], { y, glow: [bt, bm], solid: true, hex: '#b8402c', mark: 'Torre de rádio' });
  LMARKS.beacons.push(o); return o;
}
function buildCrash(x, z, yaw, rnd) {
  const gy = heightAt(x, z), g = new THREE.Group(); g.position.set(x, gy - 2.2, z); g.rotation.set(.34, yaw, .15, 'YXZ');
  const hull = new THREE.Mesh(new THREE.SphereGeometry(1, 30, 12), MK.metal); hull.scale.set(15, 3.4, 11); g.add(hull);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(14.6, .9, 8, 44), MK.metal2); rim.scale.set(1, .74, 1); rim.rotation.x = Math.PI / 2; g.add(rim);
  const band = new THREE.Mesh(new THREE.TorusGeometry(15.4, .28, 6, 44, 3.9), MK.glowV); band.scale.set(1, .74, 1); band.rotation.x = Math.PI / 2; band.rotation.z = 1.1; g.add(band); // faixa acesa quebrada
  const dome = new THREE.Mesh(new THREE.SphereGeometry(4.8, 20, 10, 0, TAU, 0, Math.PI / 2), MK.glass); dome.position.y = 2.2; dome.scale.y = .8; g.add(dome);
  for (let i = 0; i < 8; i++) { const a = rnd() * TAU, r = .25 + rnd() * .55, cx = Math.cos(a) * 15 * r, cz = Math.sin(a) * 11 * r, cy = 3.4 * Math.sqrt(Math.max(0, 1 - r * r)) + .02;
    const c = box(.22, .12, 2 + rnd() * 4, MK.glowG, cx, cy, cz); c.rotation.y = rnd() * TAU; c.rotation.x = -(cx / 15) * .4; g.add(c); } // rachaduras acesas
  for (const sx of [-1, 1]) { const f = box(.6, 4, 7, MK.metal2, sx * 4, 2.6, -8.5); f.rotation.z = sx * .35; f.rotation.x = .25; g.add(f); }
  for (let i = 0; i < 3; i++) { const n = cyl(1, 1.3, 2.2, 12, MK.metal2, (i - 1) * 3.2, .3, -10.6); n.rotation.x = Math.PI / 2; g.add(n); const gl = cyl(.7, .7, .3, 12, MK.glowV, (i - 1) * 3.2, .3, -11.75); gl.rotation.x = Math.PI / 2; g.add(gl); }
  g.updateMatrixWorld(true); const smokeA = V3(0, .4, -11.8).applyMatrix4(g.matrixWorld), smokeB = V3(5, 3, 2).applyMatrix4(g.matrixWorld);
  const ship = bakeStatic(g), loose = new THREE.Group(); // destroços e cristais: soltos aqui e juntados no fim
  const bx = -Math.sin(yaw), bz = -Math.cos(yaw); // para trás: de onde ela veio arrastando
  clearEnv(x, z, 19); for (let t = 12; t < 80; t += 6) clearEnv(x + bx * t, z + bz * t, 6);
  burnTrees(x, z, 45, .8, rnd);
  groundDecal(x + bx * 42, z + bz * 40, 10, 80, yaw, true); groundDecal(x, z, 36);
  // destroços pelo rastro e uma aleta arrancada
  for (let i = 0; i < 10; i++) { const t = 16 + rnd() * 60, sd = (rnd() - .5) * 12, px = x + bx * t + bz * sd, pz = z + bz * t - bx * sd, py = heightAt(px, pz);
    const d = box(1 + rnd() * 2.5, .2 + rnd() * .3, 1 + rnd() * 2, [MK.metal, MK.metal2, MK.char][i % 3], px, py + .1, pz); d.rotation.set(rnd() - .5, rnd() * TAU, rnd() - .5); loose.add(d); }
  { const px = x + bx * 30 - bz * 14, pz = z + bz * 30 + bx * 14, fin = box(.6, 4, 7, MK.metal2, px, heightAt(px, pz) + .6, pz); fin.rotation.set(1.35, rnd() * TAU, .2); loose.add(fin); }
  // cristais alienígenas em 3 tufos
  for (let k = 0; k < 3; k++) { const a = rnd() * TAU, r = 17 + rnd() * 12, cx = x + Math.sin(a) * r, cz = z + Math.cos(a) * r;
    for (let i = 0; i < 6; i++) { const px = cx + (rnd() - .5) * 5, pz = cz + (rnd() - .5) * 5, hh = 2 + rnd() * 3.2, c = new THREE.Mesh(new THREE.OctahedronGeometry(1, 0), MK.crystal);
      c.scale.set(.55 + rnd() * .3, hh, .55 + rnd() * .3); c.position.set(px, heightAt(px, pz) + hh * .55, pz); c.rotation.set((rnd() - .5) * .7, rnd() * TAU, (rnd() - .5) * .7); loose.add(c); } }
  bakeStatic(loose);
  const o = addProp('wreck', x, z, 13, 7, 1e9, [ship], { y: gy, solid: true, hex: '#2b2540', mark: 'Nave caída' });
  LMARKS.smoke.push({ p: smokeA, rate: 5, size: 1.4, fire: true, o }, { p: smokeB, rate: 2.5, size: 1, o });
  return o;
}
function buildArch(x, z, yaw, sc) {
  const R0 = 11 * sc, tube = 3 * sc, geo = new THREE.TorusGeometry(R0, tube, 8, 20, Math.PI), p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) { const vx = p.getX(i), vy = p.getY(i), vz = p.getZ(i), t = Math.atan2(vy, vx), cx = Math.cos(t) * R0, cy = Math.sin(t) * R0;
    const n = 1 + (vnoise(vx * .3 + 17, vy * .3 + vz * .4) - .5) * .8; p.setXYZ(i, cx + (vx - cx) * n, cy + (vy - cy) * n, vz * n); }
  geo.computeVertexNormals();
  const ca = Math.cos(yaw), sa = Math.sin(yaw), l1 = [x + ca * R0, z - sa * R0], l2 = [x - ca * R0, z + sa * R0];
  const y = Math.min(heightAt(...l1), heightAt(...l2)) - 1.4 * sc;
  const m = new THREE.Mesh(geo, MK.rock); m.position.set(x, y, z); m.rotation.y = yaw; m.castShadow = true; m.receiveShadow = true; world.add(m);
  clearEnv(x, z, R0 + tube + 3);
  for (const [lx, lz] of [l1, l2]) addProp('arch', lx, lz, tube * 1.15, 14 * sc, 1e9, [], { y: heightAt(lx, lz), solid: true, hex: '#7a6a5c' });
  LMARKS.list.push({ kind: 'Arco de pedra', x, z, yaw, sc, gap: y + 4.4 * sc, gapR: 8 * sc }); return m;
}
function buildWreck(x, z, yaw, rnd, smoke) {
  const gy = heightAt(x, z), g = new THREE.Group();
  g.add(box(5.6, 1.6, 8, rnd() < .5 ? MK.rust : MK.char, 0, 1.1, 0)); g.add(box(4.6, .5, 2.4, MK.char2, 0, 2, -2.6)); // casco e grade do motor
  for (const sx of [-1, 1]) { g.add(box(1.2, 1.4, 8.6, MK.char2, sx * 3.3, .75, 0));
    for (let k = 0; k < 5; k++) { const w = cyl(.55, .55, .3, 10, MK.char, sx * 3.95, .6, -3.2 + k * 1.6); w.rotation.z = Math.PI / 2; g.add(w); } } // rodas da esteira
  const blown = rnd() < .35, tu = new THREE.Group(); tu.add(box(3.3, 1.2, 3.8, MK.rust, 0, 0, 0)); tu.add(cyl(.5, .5, .4, 10, MK.char2, .7, .75, -.6));
  const br = cyl(.26, .3, 7, 8, MK.char, 0, -.35, 4.6); br.rotation.x = Math.PI / 2 + .12; tu.add(br);
  if (blown) { tu.position.set(rnd() < .5 ? 5.5 : -5.5, .5, rnd() * 3); tu.rotation.set(rnd() * .8, rnd() * TAU, 2.6); } else { tu.position.set(0, 2.5, -.4); tu.rotation.set(.08, rnd() * TAU, .1); }
  g.add(tu);
  const n = normalAt(x, z, _a); g.position.set(x, gy - .35, z); g.quaternion.setFromUnitVectors(_b.set(0, 1, 0), n); g.rotateY(yaw); g.rotateZ((rnd() - .5) * .25);
  const baked = bakeStatic(g);
  clearEnv(x, z, 6); groundDecal(x + (rnd() - .5) * 4, z + (rnd() - .5) * 4, 11 + rnd() * 5);
  const o = addProp('wreck', x, z, 4.4, 3, 420, [baked], { y: gy, solid: true, hex: '#2a2622' });
  if (smoke) LMARKS.smoke.push({ p: V3(x, gy + 2.6, z), rate: 1.6, size: .8, o });
  return o;
}
function buildLandmarks(R) {
  LMARKS.beacons.length = 0; LMARKS.smoke.length = 0; LMARKS.list.length = 0;
  const rnd = mulberry(R.seed * 911 + 3), taken = [...RAMPS.map(r => [r.cx, r.cz, 70])];
  const free = (x, z, r) => !taken.some(([tx, tz, tr]) => Math.hypot(tx - x, tz - z) < tr + r) && !buildings.some(b => Math.hypot(b.pos.x - x, b.pos.z - z) < b.radius + r + 20) && !nearBaseB(x, z, 235 + r);
  // 1) torre no ponto mais alto (380–900 m), sem penhasco
  let top = null;
  for (let x = -900; x <= 900; x += 25) for (let z = -900; z <= 900; z += 25) { const d = Math.hypot(x, z); if (d < 380 || d > 900) continue; const h = heightAt(x, z); if (!top || h > top.h) { if (normalAt(x, z, _a).y > .8) top = { x, z, h }; } }
  if (top) { const o = buildMast(top.x, top.z); LMARKS.list.push({ kind: 'Torre de rádio', x: top.x, z: top.z }); taken.push([top.x, top.z, 60]); }
  // 2) nave caída: o vale mais baixo e plano entre 430 e 760 m, longe da rota dos inimigos
  let best = null;
  for (let i = 0; i < 260; i++) { const a = rnd() * TAU, d = 430 + rnd() * 330, x = Math.sin(a) * d, z = Math.cos(a) * d, h = heightAt(x, z);
    if (h < R.water + 3 || Math.abs(angDiff(a, (R.spawnAz || 0) * DEG)) < 50 * DEG || !free(x, z, 40)) continue;
    let flat = true; for (let k = 0; k < 6; k++) { const ka = k / 6 * TAU; if (Math.abs(heightAt(x + Math.sin(ka) * 15, z + Math.cos(ka) * 15) - h) > 3) { flat = false; break; } }
    if (!flat) continue; if (!best || h < best.h) best = { x, z, h }; }
  if (best) { let by = 0, bv = Infinity; for (let k = 0; k < 8; k++) { const ya = k / 8 * TAU; let v = 0; for (let t = 10; t < 80; t += 10) v += Math.abs(heightAt(best.x - Math.sin(ya) * t, best.z - Math.cos(ya) * t) - best.h); if (v < bv) { bv = v; by = ya; } }
    buildCrash(best.x, best.z, by, rnd); LMARKS.list.push({ kind: 'Nave caída', x: best.x, z: best.z }); taken.push([best.x, best.z, 90]); }
  // 3) três arcos de pedra
  for (let i = 0, n = 0; i < 400 && n < 3; i++) { const a = rnd() * TAU, d = 260 + rnd() * 560, x = Math.sin(a) * d, z = Math.cos(a) * d, yaw = rnd() * Math.PI, sc = 1.8 + rnd() * .4, R0 = 11 * sc; // vão de 14–18 m: o Bigfoot e o disco passam por dentro
    if (heightAt(x, z) < R.water + 2 || !free(x, z, R0 + 20)) continue;
    const h1 = heightAt(x + Math.cos(yaw) * R0, z - Math.sin(yaw) * R0), h2 = heightAt(x - Math.cos(yaw) * R0, z + Math.sin(yaw) * R0);
    if (Math.abs(h1 - h2) > 4 || normalAt(x, z, _a).y < .9 || heightAt(x, z) - Math.min(h1, h2) > 4) continue;
    buildArch(x, z, yaw, sc); taken.push([x, z, R0 + 40]); n++; }
  // 4) rota de batalha no caminho dos inimigos: carcaças, crateras e árvores queimadas
  const az = (R.spawnAz || 0) * DEG, ux = Math.sin(az), uz = Math.cos(az);
  [230, 310, 400, 480, 570, 660].forEach((d, i) => { const sd0 = (i % 2 ? 1 : -1) * (10 + rnd() * 16), yw = az + Math.PI + (rnd() - .5) * 1.2;
    for (let k = 0; k < 8; k++) { const sd = k % 2 ? -sd0 - k * 6 : sd0 + k * 6, dd = d + k * 9, x = ux * dd + uz * sd, z = uz * dd - ux * sd; // na água? tenta mais para o lado
      if (heightAt(x, z) < R.water + 1.5 || normalAt(x, z, _a).y < .8) continue; buildWreck(x, z, yw, rnd, i === 1 || i === 4); break; } });
  for (let d = 200; d < 720; d += 24) { const sd = (rnd() - .5) * 50; const x = ux * d + uz * sd, z = uz * d - ux * sd; burnTrees(x, z, 16, .7, rnd); if (rnd() < .35 && heightAt(x, z) > R.water + 1) groundDecal(x, z, 6 + rnd() * 7); }
  flushDecals();
}
function updateLandmarks(dt) {
  LMARKS.t += dt; const on = (LMARKS.t % 1.4) < .6;
  for (const o of LMARKS.beacons) if (o.alive) for (const m of o.glow) m.visible = on;
  if (!(S.particles > 0) || G.paused) return;
  for (const s of LMARKS.smoke) { if (s.o && !s.o.alive) continue; s.acc = (s.acc || 0) + dt * s.rate * S.particles;
    while (s.acc > 1) { s.acc -= 1; const z = s.size;
      SMOKE.spawn(s.p.x + rand(-1, 1) * z, s.p.y, s.p.z + rand(-1, 1) * z, rand(-.5, .5) + .8, rand(2.5, 4.5), rand(-.5, .5), rand(5, 8), 2 * z, 9 * z, .12, .11, .11, .34, .32, .32, .5, .4, -.15);
      if (s.fire && Math.random() < .5) FIRE.spawn(s.p.x + rand(-1, 1), s.p.y, s.p.z + rand(-1, 1), rand(-.5, .5), rand(1.5, 3), rand(-.5, .5), rand(.3, .6), rand(1.5, 2.5), .4, 5, 2.2, .5, 1.2, .2, .05, 1, .5, -2); } }
}

// ============================================================ MOBA (fase de testes): pista até a base inimiga
// A base inimiga (B) é uma cópia espelhada da base A (girada de frente para ela) num platô igual, a ~570 m, e uma pista
// (lane) liga uma das 4 saídas da base A à saída da base B virada para ela. O caminho sai do próprio relevo (A* numa
// grade de 10 m): sem água, sem encosta íngreme, desviando de rampas, marcos e peças do cenário; depois é suavizado.
// As duas bordas são marcadas por luzinhas que piscam em sequência (pisca-pisca em degradê): a "onda" de luz corre pela
// pista no sentido da base inimiga. A base B é cercada por um anel de luzes vermelhas girando, aberto onde a pista entra.
// Desenho barato: postes, lâmpadas e estrelas são 3 malhas instanciadas.
// As estrelas seguem as regras das outras luzes: base grossa e pontas finas, giram com o ângulo e a distância de
// visão, aparecem e somem em degradê, fraca/longe = 4 pontas curtas, perto = pontas longas; nunca quadradas.
const LANE = { want: false, on: false, paths: [], pts: [], len: 0, halfW: 18, ringR: 140, exit: 0, site: null, lights: [], t: 0, posts: null, bulbs: null, stars: null };
// cor de cada pista, vista da base A para a B: azul à esquerda, vermelha no meio, verde à direita (no de alianças, 5 cores pela ordem)
const LANE_CORES = [{ nome: 'azul', hex: '#2f6bff', luz: 2.2 }, { nome: 'vermelha', hex: '#ff2a1c', luz: 1.25 }, { nome: 'verde', hex: '#1dff4a', luz: 1 }, { nome: 'amarela', hex: '#ffc21f', luz: 1 }, { nome: 'lilás', hex: '#b65cff', luz: 1.5 }];
function laneCor(paths, lb) { // 3 pistas: lado pelo desvio médio em relação à reta A–B
  if (TEAM.on) return paths.map((_, i) => LANE_CORES[i % 5]);
  const side = pa => { let t = 0; for (const p of pa.pts) t += p.x * lb.z - p.z * lb.x; return t / pa.pts.length; };
  const ord = paths.slice().sort((a, b) => side(b) - side(a)); return paths.map(pa => LANE_CORES[paths.length === 1 ? 1 : paths.length === 2 ? (pa === paths[0] ? 1 : side(pa) > side(paths[0]) ? 0 : 2) : ord.indexOf(pa)]);
}
const LANE_STEP = 10, LANE_WAVE = 48, LANE_T = 1.2, RING_T = 1.6, LANE_DUTY = .5;
const LANE_POST_GEO = (() => { const g = new THREE.CylinderGeometry(.045, .07, .56, 6); g.translate(0, .28, 0); g.userData.shared = true; return g; })();
const LANE_BULB_GEO = (() => { const g = new THREE.SphereGeometry(.12, 10, 8); g.userData.shared = true; return g; })();
const LANE_BULB_MAT = new THREE.MeshBasicMaterial({ color: '#ffffff', fog: true }); LANE_BULB_MAT.userData.shared = true;
// desenho da estrela das luzinhas: as MESMAS pontas principais nos 3 níveis (fraca = 4 delas, curtas; média = 6; forte = 6 longas
// + raios finos + fios de difração + leve arco-íris). Subir de nível só alonga as pontas e acrescenta detalhes: o degradê entre
// níveis não vira um "sol" de muitas pontas, como aconteceria misturando dois desenhos diferentes.
function makeLaneStarCanvas(seed, tier) {
  let s1 = seed * 9301 + 49297, s2 = seed * 4253 + 7411;
  const r1 = () => ((s1 = (s1 * 9301 + 49297) % 233280) / 233280), r2 = () => ((s2 = (s2 * 9301 + 49297) % 233280) / 233280);
  const N = 512, c = document.createElement('canvas'); c.width = c.height = N; const g = c.getContext('2d'), C0 = N / 2;
  g.globalCompositeOperation = 'lighter';
  const L0 = [.32, .55, .72][tier], L1 = [.18, .45, .28][tier], rot = r1() * TAU;
  for (let k = 0; k < 6; k++) {
    const ang = rot + k * TAU / 6 + (r1() - .5) * 26 * DEG, u = r1(), w = r1(), a0 = .7 + r1() * .15;     // ângulos livres, não retos
    const p = r2(), da = (r2() - .5) * 8 * DEG, l2 = .25 + r2() * .2, w2 = 5 + r2() * 3;
    if (tier === 0 && (k === 2 || k === 5)) continue;
    flareRay(g, C0, tier, ang, C0 * (L0 + u * L1), (tier === 0 ? 9 : 13) + w * 8, a0);
    if (tier > 0 && p < (tier === 2 ? .9 : .5)) flareRay(g, C0, tier, ang + da, C0 * l2, w2, .35);       // raio fino secundário
  }
  for (let k = 0; k < 14; k++) { const a = r2() * TAU, l = .15 + r2() * .3, w = 1.5 + r2() * 1.5; if (tier === 2) flareRay(g, C0, tier, a, C0 * l, w, .22); } // fios
  flareCore(g, C0);
  return c;
}
// atlas: 4 desenhos (colunas) × 3 níveis (linhas: fraca em cima, média no meio, forte embaixo)
const LANE_STAR_TEX = (() => { const C = 256, c = document.createElement('canvas'); c.width = C * 4; c.height = C * 3; const g = c.getContext('2d');
  for (let tr = 0; tr < 3; tr++) for (let v = 0; v < 4; v++) g.drawImage(makeLaneStarCanvas(v * 7 + 3, tr), v * C + C * .03, tr * C + C * .03, C * .94, C * .94);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; })();
const LANE_STAR_MAT = new THREE.ShaderMaterial({
  uniforms: { uMap: { value: LANE_STAR_TEX }, uT: { value: 0 }, uSize: { value: .14 }, uStr: { value: .6 }, uSpin: { value: 1 }, uFogD: { value: .001 }, uDuty: { value: LANE_DUTY }, uPxK: { value: 500 }, uMinPx: { value: 30 } },
  vertexShader: `attribute vec3 iPos; attribute vec4 iDat; attribute vec3 iCol;
    uniform float uT, uSize, uStr, uSpin, uFogD, uDuty, uPxK, uMinPx;
    varying vec2 vUv; varying vec3 vCol; varying float vA, vW1, vW2, vVar;
    void main(){
      vec3 toC = cameraPosition - iPos; float dist = max(length(toC), .01); toC /= dist;
      float f = fract(uT / iDat.w - iDat.x);
      float k = smoothstep(0., .06, f) * (1. - smoothstep(uDuty - .06, uDuty, f));        // pisca em degradê (igual à lâmpada)
      float df = clamp(sqrt(90. / max(dist, 1.)), .3, 1.3);                                // menor com a distância (piso legível)
      vW1 = smoothstep(.5, .95, k * 1.2 * df);                                             // brilho na lente escolhe o desenho
      vW2 = smoothstep(.9, 1.6, k * 12. / max(dist, 1.));                                  // perto (< ~13 m): estrela forte
      vA = clamp(k * 1.2 * uStr * (1. + .35 * vW2), 0., .85) * exp(-uFogD * uFogD * dist * dist);
      vCol = iCol; vVar = iDat.z; vUv = position.xy + .5;
      float s = uSize * df * (.75 + .25 * k);
      s = max(s, min(2.4 / dist, .5) * (.75 + .25 * k));                                   // de perto: as pontas passam do brilho da lâmpada
      float grow = max(1., uMinPx / max(s * uPxK, .001)); s *= grow; vA *= clamp(1. / grow, .3, 1.); // de longe: nunca um pontinho (vira quadrado no bloom); maior e mais fraca
      float rot = iDat.y + (atan(toC.x, toC.z) * .9 + asin(clamp(toC.y, -1., 1.)) * 1.3 + log(1. + dist) * .45) * uSpin;
      float cr = cos(rot), sr = sin(rot);
      vec4 mv = modelViewMatrix * vec4(iPos + toC * min(dist * .4, .35 + max(0., 14. - dist) * .15), 1.); // à frente da lâmpada (de perto, mais: o chão não corta as pontas de baixo)
      vec2 q = vec2(cr * position.x - sr * position.y, sr * position.x + cr * position.y) * s * (-mv.z);
      mv.xy += k < .01 ? vec2(0.) : q;                                                      // apagada: some (quad degenerado)
      gl_Position = projectionMatrix * mv; }`,
  fragmentShader: `uniform sampler2D uMap; varying vec2 vUv; varying vec3 vCol; varying float vA, vW1, vW2, vVar;
    void main(){
      vec2 u = clamp(vUv, 0., 1.); float x = (vVar + u.x) * .25;
      vec4 t = mix(mix(texture2D(uMap, vec2(x, (2. + u.y) / 3.)), texture2D(uMap, vec2(x, (1. + u.y) / 3.)), vW1), texture2D(uMap, vec2(x, u.y / 3.)), vW2);
      float a = t.a * vA; if (a < .003) discard;
      gl_FragColor = vec4(vCol * t.rgb * 1.8, a); }`,
  transparent: true, depthWrite: false, depthTest: true, blending: THREE.AdditiveBlending
}); LANE_STAR_MAT.userData.shared = true;
function laneBlink(t, ph, T) { const f = ((t / T - ph) % 1 + 1) % 1; return smooth(0, .06, f) * (1 - smooth(LANE_DUTY - .06, LANE_DUTY, f)); } // mesma conta do shader
// local da base B: platô igual ao da base A (plano até 116 m, rampa até 215 m) a 540–600 m, numa das direções das saídas da
// base A (antes das serras, que sobem a partir de 820 m), onde o relevo natural já fica perto da altura do platô e longe da
// água. A base B é a base A girada para ficar de frente (espelhada): a saída da B que corresponde à saída da A por onde a
// pista sai aponta exatamente para a base A (BASE_B.gate).
function baseBSite(R) {
  BASE_B.on = false; let best = null;
  for (const e of BASE_EXITS) for (let off = -24; off <= 24; off += 8) for (let d = 540; d <= 600; d += 30) { if (LANE.forca !== undefined && BASE_EXITS[LANE.forca] !== e) continue;
    const a = e + off * DEG, x = Math.cos(a) * d, z = Math.sin(a) * d;
    let dev = 0, wet = 0, n = 0;
    for (const rr of [0, 60, 110, 160, 210]) for (let k = 0; k < (rr ? 16 : 1); k++) {
      const b = k / 16 * TAU, h = heightAt(x + Math.cos(b) * rr, z + Math.sin(b) * rr);
      dev += Math.abs(h - R.baseH); if (h < R.water + 1) wet++; n++; }
    let ruim = 0; for (const t of [.25, .5, .75]) for (const o of [100, 160, 220, 280, -100, -160, -220, -280]) { // campo dos dois lados para as pistas laterais: lago e serra íngreme contam contra
      const fx = x * t - z / d * o, fz = z * t + x / d * o, h = heightAt(fx, fz); if (h < R.water + 2 || Math.hypot(heightAt(fx + 10, fz) - h, heightAt(fx, fz + 10) - h) > 4) ruim++; }
    const sc = dev / n + wet / n * 80 + Math.abs(off) * .08 + ruim / 24 * 14;
    if (!best || sc < best.sc) best = { x, z, e, a, sc };
  }
  LANE.sc = best && best.sc; if (!best) return null;
  Object.assign(BASE_B, { on: true, x: best.x, z: best.z, rot: Math.PI + best.a - best.e, gate: Math.atan2(-best.z, -best.x), eA: best.e });
  return BASE_B;
}
// MOBA de alianças: B, C e D ficam nas 3 saídas da base A com o relevo mais plano (a 4ª saída fica sem base). Em volta da A,
// na ordem B, C, D: C fica no meio. Pistas A–B, A–C, A–D e o anel B–C e C–D (B e D só se encontram passando por C ou pela A).
function baseSiteAt(R, e) {
  let best = null;
  for (let off = -24; off <= 24; off += 8) for (let d = 540; d <= 600; d += 30) {
    const a = e + off * DEG, x = Math.cos(a) * d, z = Math.sin(a) * d;
    let dev = 0, wet = 0, n = 0;
    for (const rr of [0, 60, 110, 160, 210]) for (let k = 0; k < (rr ? 16 : 1); k++) {
      const b = k / 16 * TAU, h = heightAt(x + Math.cos(b) * rr, z + Math.sin(b) * rr);
      dev += Math.abs(h - R.baseH); if (h < R.water + 1) wet++; n++; }
    const sc = dev / n + wet / n * 80 + Math.abs(off) * .08;
    if (!best || sc < best.sc) best = { x, z, e, a, sc };
  }
  return best;
}
function baseSites4(R) {
  const got = BASE_EXITS.map((e, i) => ({ i, s: baseSiteAt(R, e) })).filter(g => g.s), n = BASE_EXITS.length;
  if (got.length < 3) { baseBSite(R); return; }
  const have = new Set(got.map(g => g.i)), skip = got.length > 3 ? got.reduce((w, g) => g.s.sc > w.s.sc ? g : w).i : [...Array(n).keys()].find(i => !have.has(i));
  const order = []; for (let k = 1; k < n; k++) { const g = got.find(q => q.i === (skip + k) % n); if (g) order.push(g.s); }
  [BASE_B, BASE_C, BASE_D].forEach((T, k) => { const b = order[k]; if (!b) return;
    Object.assign(T, { on: true, x: b.x, z: b.z, rot: Math.PI + b.a - b.e, gate: Math.atan2(-b.z, -b.x), eA: b.e }); });
}
// pista: A* numa grade de 10 m, de uma saída da base A até a saída da base B virada para ela (BASE_B.gate)
function lanePlan(R) {
  if (!BASE_B.on) return null;
  const C = 10, E = 760, N = Math.floor(2 * E / C) + 1, NN = N * N, H = new Float32Array(NN), cost = new Float32Array(NN), nearWet = new Uint8Array(NN);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) H[j * N + i] = heightAt(-E + i * C, -E + j * C);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = j * N + i, x = -E + i * C, z = -E + j * C, r = Math.hypot(x, z);
    if (i === 0 || j === 0 || i === N - 1 || j === N - 1 || r < 126 || r > E - 15 || H[k] < R.water + 2 || nearBaseB(x, z, 126)) { cost[k] = Infinity; continue; }
    const gx = (H[k + 1] - H[k - 1]) / (2 * C), gz = (H[k + N] - H[k - N]) / (2 * C), g2 = gx * gx + gz * gz;
    cost[k] = 30 * g2 + (g2 > .16 ? 6 : 0);                                     // encosta lateral: as bordas ficariam em alturas diferentes
  }
  for (let k = 0; k < NN; k++) if (H[k] < R.water + 2) { const i0 = k % N, j0 = (k / N) | 0; // margem seca: as bordas (18 m do eixo) não caem no lago
    for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) { const i = i0 + di, j = j0 + dj; if (i >= 0 && j >= 0 && i < N && j < N) nearWet[j * N + i] = 1; } }
  for (let k = 0; k < NN; k++) if (nearWet[k]) cost[k] += 5;
  const pen = (x, z, rad, add) => { const i0 = Math.round((x + E) / C), j0 = Math.round((z + E) / C), n = Math.ceil(rad / C);
    for (let dj = -n; dj <= n; dj++) for (let di = -n; di <= n; di++) { const i = i0 + di, j = j0 + dj; if (i < 0 || j < 0 || i >= N || j >= N || Math.hypot(di, dj) * C > rad) continue; cost[j * N + i] += add; } };
  for (const o of ENV.list) if (o.prop && o.alive && o.type !== 'barrier' && Math.hypot(o.x, o.z) > 126) pen(o.x, o.z, (o.r || 2) + 10, 6); // entulho das barricadas é sorteado: fora da conta, a pista sai sempre igual
  for (const r of RAMPS) pen(r.cx ?? r.sx, r.cz ?? r.sz, 36, 12);
  for (const l of LMARKS.list) pen(l.x, l.z, 60, 20);
  const D = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
  const astar = (sx, sz, tx, tz) => {
    const idx = (x, z) => Math.round((z + E) / C) * N + Math.round((x + E) / C), s = idx(sx, sz), goal = idx(tx, tz), gi = goal % N, gj = (goal / N) | 0;
    if (cost[goal] === Infinity) return null;
    const g = new Float32Array(NN).fill(Infinity), came = new Int32Array(NN).fill(-1), done = new Uint8Array(NN), hk = [], hf = [];
    const push = (k, pr) => { let i = hk.length; hk.push(k); hf.push(pr); while (i > 0) { const p = (i - 1) >> 1; if (hf[p] <= pr) break; hk[i] = hk[p]; hf[i] = hf[p]; i = p; } hk[i] = k; hf[i] = pr; };
    const pop = () => { const top = hk[0], lk = hk.pop(), lf = hf.pop(), n = hk.length;
      if (n) { let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i, fm = lf; if (l < n && hf[l] < fm) { m = l; fm = hf[l]; } if (r < n && hf[r] < fm) { m = r; fm = hf[r]; } if (m === i) break; hk[i] = hk[m]; hf[i] = hf[m]; i = m; } hk[i] = lk; hf[i] = lf; }
      return top; };
    g[s] = 0; push(s, 0);
    while (hk.length) {
      const k = pop(); if (done[k]) continue; done[k] = 1; if (k === goal) break;
      const i = k % N, j = (k / N) | 0;
      for (const [di, dj, dl] of D) {
        const ni = i + di, nj = j + dj; if (ni < 0 || nj < 0 || ni >= N || nj >= N) continue;
        const q = nj * N + ni; if (done[q] || cost[q] === Infinity) continue;
        const L = dl * C, gr = Math.abs(H[q] - H[k]) / L; if (gr > .42) continue; // rampa máxima ~23°
        const ng = g[k] + L * (1 + cost[q] + 25 * gr * gr);
        if (ng < g[q]) { g[q] = ng; came[q] = k; push(q, ng + Math.hypot(ni - gi, nj - gj) * C); }
      }
    }
    if (!done[goal]) return null;
    const path = []; for (let k = goal; k >= 0; k = came[k]) { path.push([-E + (k % N) * C, -E + ((k / N) | 0) * C]); if (k === s) break; }
    return { path: path.reverse(), cost: g[goal] };
  };
  if (LANE.teams > 2) return lanePlan4(astar, cost, C, E, N);
  let best = null;
  const mouthB = a => [BASE_B.x + Math.cos(a) * 142, BASE_B.z + Math.sin(a) * 142]; // boca de uma saída da base B
  { const [gx, gz] = mouthB(BASE_B.gate);
    for (const e of BASE_EXITS) {
      const sx = Math.cos(e) * 142, sz = Math.sin(e) * 142, res = astar(sx, sz, gx, gz); if (!res) continue;
      const score = res.cost * (e === BASE_B.eA ? .8 : 1); // custo total (o destino é o mesmo); de preferência a saída de frente para a base B
      if (!best || score < best.score) best = { e, be: BASE_B.gate, path: res.path, score };
    } }
  if (!best) return null;
  // pistas laterais (MOBA 1→2→3 pistas): saem pelas saídas vizinhas da A e entram pela saída da B virada para o mesmo lado.
  // As três são traçadas juntas: cada pista traçada vira parede (W metros para cada lado) para as seguintes, então nenhuma
  // cruza nem encosta em outra. Testa as 6 ordens e fica com a de menor custo total, da parede mais larga para a mais
  // estreita; se não couberem as três, fica com a melhor de duas (meio + uma lateral) e avisa no console.
  const iE = BASE_EXITS.indexOf(best.e), bEx = BASE_EXITS.map(a => a + BASE_B.rot); // direções das saídas da B no mundo
  const specs = [{ e: best.e, be: BASE_B.gate }];
  for (const dI of [1, BASE_EXITS.length - 1]) {
    const eS = BASE_EXITS[(iE + dI) % BASE_EXITS.length]; let be = null, bd = Infinity;
    for (const a of bEx) { if (Math.abs(angDiff(a, BASE_B.gate)) < .3) continue; const d = Math.abs(angDiff(a, eS)); if (d < bd) { bd = d; be = a; } }
    if (be != null) specs.push({ e: eS, be });
  }
  const cost0 = cost.slice(), maxLen = 2.4 * Math.hypot(BASE_B.x, BASE_B.z); // sem dar a volta por trás das bases
  const wall = (path, rad) => { const n = Math.ceil(rad / C);
    for (const [px, pz] of path) { const i0 = Math.round((px + E) / C), j0 = Math.round((pz + E) / C);
      for (let dj = -n; dj <= n; dj++) for (let di = -n; di <= n; di++) { const i = i0 + di, j = j0 + dj; if (i < 0 || j < 0 || i >= N || j >= N || Math.hypot(di, dj) * C > rad) continue;
        cost[j * N + i] = Infinity; } } };
  const perms = a => a.length < 2 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map(q => [x, ...q]));
  const solve = set => {
    for (const W of [90, 60, 45]) { let top = null;
      for (const ord of perms(set)) { cost.set(cost0); const got = []; let tot = 0;
        for (const n of ord) { const sp = specs[n], [gx, gz] = mouthB(sp.be), res = astar(Math.cos(sp.e) * 142, Math.sin(sp.e) * 142, gx, gz);
          if (!res || res.path.length * C > maxLen) { tot = Infinity; break; }
          got[n] = res; tot += res.cost; wall(res.path, W); }
        if (tot < Infinity && (!top || tot < top.tot)) top = { tot, got, W, ord }; }
      if (top) return top; }
    return null; };
  // FLANCOS LARGOS (15/12): a pista do meio vai direta e vira uma parede em forma de lente, estreita perto das bases (onde as
  // saídas ficam lado a lado) e larga no meio do campo. Cada lateral se afasta dela até 320 m, o quanto o relevo deixar.
  const wide = () => { const [sx, sz] = [Math.cos(best.e) * 142, Math.sin(best.e) * 142], [gx, gz] = mouthB(BASE_B.gate), bl = Math.hypot(BASE_B.x, BASE_B.z);
    for (let k = 0; k < NN; k++) if (cost[k] < Infinity) cost[k] += Math.abs((-E + (k % N) * C) * BASE_B.z - (-E + ((k / N) | 0) * C) * BASE_B.x) / bl / 100 * .6; // meio perto da reta entre as bases: sobra campo dos dois lados
    const got = [astar(sx, sz, gx, gz) || best], far = new Float32Array(NN), dmB = (x, z) => Math.min(Math.hypot(x, z), Math.hypot(x - BASE_B.x, z - BASE_B.z));
    const away = (paths, R0) => { cost.set(cost0); for (let k = 0; k < NN; k++) { if (cost[k] === Infinity) continue; const x = -E + (k % N) * C, z = -E + ((k / N) | 0) * C; let d = 1e9; for (const pt of paths) for (const q of pt) d = Math.min(d, Math.hypot(q[0] - x, q[1] - z));
      far[k] = 6 * Math.max(0, 1 - d / R0) * smooth(150, 260, dmB(x, z)); cost[k] += far[k]; } }; // quanto mais perto da outra pista, mais caro (menos junto das bases, onde as saídas são vizinhas)
    const lens = (path, F) => { for (const q of path) wall([q], clamp(45 + (dmB(q[0], q[1]) - 142) * 1.1, 45, F)); };
    for (const n of [1, 2]) { const sp = specs[n], [hx, hz] = mouthB(sp.be);
      for (const F of [280, 240, 200, 170, 140, 115, 90, 65, 45]) { away([got[0].path], 320); for (const g of got) lens(g.path, F);
        const res = astar(Math.cos(sp.e) * 142, Math.sin(sp.e) * 142, hx, hz); if (res && res.path.length * C <= 1.9 * bl) { got[n] = res; break; } }
      if (!got[n]) return null; }
    away([got[1].path, got[2].path], 260); lens(got[1].path, 60); lens(got[2].path, 60); { const r = astar(sx, sz, gx, gz); if (r && r.path.length * C < 1.7 * bl) got[0] = r; } // recentra a do meio entre as duas laterais já traçadas
    return { got, W: 'flancos' }; };
  let sol = specs.length === 3 ? wide() || solve([0, 1, 2]) : null;
  if (!sol) for (let n = 1; n < specs.length; n++) { const s2 = solve([0, n]); if (s2 && (!sol || s2.tot < sol.tot)) sol = s2; }
  cost.set(cost0);
  const lanes = sol ? specs.map((sp, n) => sol.got[n] && { e: sp.e, be: sp.be, path: sol.got[n].path, wall: sol.W }).filter(Boolean) : [best];
  if (lanes.length < specs.length) console.warn('[MOBA] só ' + lanes.length + ' de ' + specs.length + ' pistas couberam separadas umas das outras');
  LANE.W = sol && sol.W; return { e: best.e, site: BASE_B, lanes };
}
// MOBA de alianças: uma pista da A para cada base (pela saída da A virada para ela) e o anel entre bases vizinhas (B–C, C–D),
// pelas saídas viradas uma para a outra. Traçadas em ordem; cada pista vira parede (45 m) para as seguintes: nenhuma cruza.
function lanePlan4(astar, cost, C, E, N) {
  const A = { x: 0, z: 0, rot: 0, team: 'A' }, sites = XBASES.filter(T => T.on);
  const used = new Map([[A, sites.map(T => T.eA)], ...sites.map(T => [T, [T.gate]])]);
  const free = T => BASE_EXITS.map(a0 => a0 + T.rot).filter(a => !used.get(T).some(u => Math.abs(angDiff(u, a)) < .3)); // saídas ainda sem pista
  const specs = sites.map(T => ({ a: A, ea: T.eA, b: T, eb: T.gate }));
  for (let k = 0; k + 1 < sites.length; k++) specs.push({ a: sites[k], b: sites[k + 1], ring: true }); // anel: as saídas são escolhidas na hora (as viradas uma para a outra primeiro)
  const mouth = (T, a) => [T.x + Math.cos(a) * 142, T.z + Math.sin(a) * 142];
  const wall = (path, rad) => { const n = Math.ceil(rad / C);
    for (const [px, pz] of path) { const i0 = Math.round((px + E) / C), j0 = Math.round((pz + E) / C);
      for (let dj = -n; dj <= n; dj++) for (let di = -n; di <= n; di++) { const i = i0 + di, j = j0 + dj; if (i < 0 || j < 0 || i >= N || j >= N || Math.hypot(di, dj) * C > rad) continue; cost[j * N + i] = Infinity; } } };
  const lanes = [];
  const tryLane = sp => { let cands = [{ ea: sp.ea, eb: sp.eb }];
    if (sp.ring) { const w = Math.atan2(sp.b.z - sp.a.z, sp.b.x - sp.a.x); cands = []; // todas as combinações livres, da mais direta para a mais torta (até 6)
      for (const ea of free(sp.a)) for (const eb of free(sp.b)) cands.push({ ea, eb, s: Math.abs(angDiff(ea, w)) + Math.abs(angDiff(eb, w + Math.PI)) });
      cands = cands.sort((p, q) => p.s - q.s).slice(0, 6); }
    let ok = null, shortest = Infinity; const maxL = (sp.ring ? 3 : 2.4) * Math.hypot(sp.b.x - sp.a.x, sp.b.z - sp.a.z); // anel pode contornar lago
    for (const c of cands) { const [sx, sz] = mouth(sp.a, c.ea), [gx, gz] = mouth(sp.b, c.eb), res = astar(sx, sz, gx, gz); if (!res) continue;
      const L = res.path.length * C; if (L <= maxL) { ok = { ea: c.ea, eb: c.eb, res }; break; } shortest = Math.min(shortest, L); }
    if (!ok) { console.warn('[MOBA] a pista ' + sp.a.team + '–' + sp.b.team + ' não coube' + (shortest < Infinity ? ' (desvio de ' + Math.round(shortest) + ' m; limite ' + Math.round(maxL) + ' m)' : ' (sem caminho)')); return false; }
    if (sp.ring) { used.get(sp.a).push(ok.ea); used.get(sp.b).push(ok.eb); }
    lanes.push({ a: sp.a, ea: ok.ea, b: sp.b, eb: ok.eb, path: ok.res.path, ta: sp.a.team, tb: sp.b.team }); wall(ok.res.path, 45); return true; };
  const got = specs.map(tryLane);
  if (sites.length === 3 && got.slice(3).some(g => !g)) tryLane({ a: sites[0], b: sites[2], ring: true }); // um anel não coube: liga as pontas (B–D)
  return lanes.length ? { e: lanes[0].ea, site: BASE_B, lanes } : null;
}
function laneClear() {
  for (const k of ['posts', 'bulbs']) if (LANE[k]) { if (LANE[k].parent) LANE[k].parent.remove(LANE[k]); LANE[k].dispose(); LANE[k] = null; }
  if (LANE.stars) { if (LANE.stars.parent) LANE.stars.parent.remove(LANE.stars); LANE.stars.geometry.dispose(); LANE.stars = null; }
  LANE.on = false; LANE.lights = []; LANE.paths = []; LANE.pts = []; LANE.site = null; LANE.len = 0;
}
function buildLane(R) {
  laneClear();
  const plan = lanePlan(R); if (!plan) { console.warn('[MOBA] não achei caminho para a pista'); return; }
  const site = plan.site, paths = [], lights = [], bases = [{ x: 0, z: 0 }, ...XBASES.filter(T => T.on)];
  const red = new THREE.Color('#ff3426');
  for (const ln of plan.lanes) { const e = ln.ea ?? ln.e, la = ln.a || { x: 0, z: 0 }, lb = ln.b || site, eb = ln.eb ?? ln.be;
  // eixo: boca da saída → caminho do A* (1 ponto a cada 30 m) → 3 passadas de Chaikin (curvas suaves) → pontos a cada 2 m
  let P = [[la.x + Math.cos(e) * 124, la.z + Math.sin(e) * 124], ...ln.path, [lb.x + Math.cos(eb) * 124, lb.z + Math.sin(eb) * 124]]; // da boca de uma saída à boca da outra base
  P = P.filter((p, i) => i === 0 || i % 3 === 0 || i === P.length - 1);
  for (let it = 0; it < 3; it++) { const Q = [P[0]]; for (let i = 0; i < P.length - 1; i++) { const a = P[i], b = P[i + 1]; Q.push([a[0] * .75 + b[0] * .25, a[1] * .75 + b[1] * .25], [a[0] * .25 + b[0] * .75, a[1] * .25 + b[1] * .75]); } Q.push(P[P.length - 1]); P = Q; }
  const pts = [{ x: P[0][0], z: P[0][1], s: 0 }]; let sAcc = 0, next = 2;
  for (let i = 1; i < P.length; i++) { const a = P[i - 1], b = P[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 1e-6) continue;
    while (next <= sAcc + L) { const u = (next - sAcc) / L; pts.push({ x: a[0] + (b[0] - a[0]) * u, z: a[1] + (b[1] - a[1]) * u, s: next }); next += 2; }
    sAcc += L; }
  // luzinhas nas duas bordas, a cada 10 m; a fase de cada uma é a distância pela pista (a onda corre rumo à base B)
  const last = {};
  for (let s = 0; s <= sAcc; s += LANE_STEP) {
    const i = Math.min(pts.length - 1, Math.round(s / 2)), p = pts[i], pa = pts[Math.max(0, i - 2)], pb = pts[Math.min(pts.length - 1, i + 2)];
    let tx = pb.x - pa.x, tz = pb.z - pa.z; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
    for (const sd of [-1, 1]) {
      const x = p.x - tz * LANE.halfW * sd, z = p.z + tx * LANE.halfW * sd;
      if (bases.some(T => Math.hypot(x - T.x, z - T.z) < 128)) continue; // dentro das barricadas de uma base
      const gy = heightAt(x, z); if (gy < R.water + .4) continue;
      const lp = last[sd]; if (lp && Math.hypot(lp[0] - x, lp[1] - z) < 6) continue; last[sd] = [x, z]; // curva fechada: não amontoa na borda de dentro
      lights.push({ x, y: gy, z, ph: s / LANE_WAVE, T: LANE_T, col: null, pa: paths.length });
    }
  }
  paths.push({ pts, len: sAcc, e, be: eb, ta: ln.ta || 'A', tb: ln.tb || 'B' }); // ta: equipe na ponta s=0; tb: na outra ponta
  }
  laneCor(paths, site).forEach((c, i) => { const pa = paths[i]; pa.nome = c.nome; pa.hex = c.hex; pa.cor = new THREE.Color(c.hex); pa.luz = c.luz; });
  for (const o of lights) { o.col = paths[o.pa].cor; o.luz = paths[o.pa].luz; }
  // anel vermelho no local da base B, aberto onde cada pista entra; duas "ondas" girando
  for (const T of XBASES) { if (!T.on) continue; const col = TEAM.on ? new THREE.Color(TEAM.hex[T.team]) : red; // anel na cor de cada equipe (2 equipes: vermelho, como antes)
    const ins = paths.filter(pa => pa.ta === T.team || pa.tb === T.team).map(pa => { let cross = pa.pts[0], bd = Infinity;
      for (const p of pa.pts) { const dd = Math.abs(Math.hypot(p.x - T.x, p.z - T.z) - LANE.ringR); if (dd < bd) { bd = dd; cross = p; } } return Math.atan2(cross.z - T.z, cross.x - T.x); });
    const nR = Math.round(TAU * LANE.ringR / 9);
    for (let k = 0; k < nR; k++) { const a = k / nR * TAU; if (ins.some(inA => Math.abs(angDiff(a, inA)) < (LANE.halfW + 2) / LANE.ringR)) continue;
      const x = T.x + Math.cos(a) * LANE.ringR, z = T.z + Math.sin(a) * LANE.ringR, gy = heightAt(x, z); if (gy < R.water + .4) continue;
      lights.push({ x, y: gy, z, ph: k / nR * 2, T: RING_T, col }); } }
  // pista e anel limpos: árvores e pedras saem (peças do cenário ficam)
  for (const pa of paths) for (let i = 0; i < pa.pts.length; i += 2) envQuery(pa.pts[i].x, pa.pts[i].z, LANE.halfW + 3, o => { if (!o.prop) hideEnv(o); });
  for (const T of XBASES) if (T.on) envQuery(T.x, T.z, LANE.ringR + 6, o => { if (!o.prop) hideEnv(o); });
  // 3 malhas instanciadas: postinho escuro, lâmpada (cor muda a cada quadro) e estrela (pisca na GPU, mesma conta)
  const n = lights.length, m4 = new THREE.Matrix4();
  const posts = new THREE.InstancedMesh(LANE_POST_GEO, M.dark, n), bulbs = new THREE.InstancedMesh(LANE_BULB_GEO, LANE_BULB_MAT, n);
  posts.castShadow = false; posts.receiveShadow = true; bulbs.castShadow = bulbs.receiveShadow = false; posts.frustumCulled = bulbs.frustumCulled = false;
  posts.userData.noShadow = bulbs.userData.noShadow = true;
  const sg = new THREE.InstancedBufferGeometry(), q = new THREE.PlaneGeometry(1, 1); sg.index = q.index; sg.setAttribute('position', q.getAttribute('position'));
  const aP = new Float32Array(n * 3), aD = new Float32Array(n * 4), aC = new Float32Array(n * 3);
  lights.forEach((o, i) => {
    m4.makeTranslation(o.x, o.y - .08, o.z); posts.setMatrixAt(i, m4);
    m4.makeTranslation(o.x, o.y + .56, o.z); bulbs.setMatrixAt(i, m4); bulbs.setColorAt(i, o.col);
    aP[i * 3] = o.x; aP[i * 3 + 1] = o.y + .56; aP[i * 3 + 2] = o.z;
    aD[i * 4] = o.ph; aD[i * 4 + 1] = (i * 2.399) % TAU; aD[i * 4 + 2] = i % 4; aD[i * 4 + 3] = o.T; // giro e desenho próprios de cada luz
    aC[i * 3] = o.col.r; aC[i * 3 + 1] = o.col.g; aC[i * 3 + 2] = o.col.b;
  });
  sg.setAttribute('iPos', new THREE.InstancedBufferAttribute(aP, 3)); sg.setAttribute('iDat', new THREE.InstancedBufferAttribute(aD, 4)); sg.setAttribute('iCol', new THREE.InstancedBufferAttribute(aC, 3));
  sg.instanceCount = n;
  const stars = new THREE.Mesh(sg, LANE_STAR_MAT); stars.frustumCulled = false; stars.renderOrder = 5; stars.layers.set(1); stars.userData.noShadow = true; // camada 1: fora do GTAO
  world.add(posts, bulbs, stars);
  Object.assign(LANE, { on: true, paths, pts: paths[0].pts, len: paths[0].len, exit: paths[0].e, site, lights, posts, bulbs, stars, t: 0 });
  updateLane(0);
}
function updateLane(dt) {
  if (!LANE.on || !LANE.bulbs) return; if (dt > 0) mobStep(dt);
  LANE.t = (LANE.t + dt) % 3840; // múltiplo de 1,2 s e de 1,6 s: a sequência não pula ao dar a volta
  const t = LANE.t, L = LANE.lights, a = LANE.bulbs.instanceColor.array;
  for (let i = 0; i < L.length; i++) { const o = L[i], m = .07 + laneBlink(t, o.ph, o.T) * 5.5; // acesa: brilho alto (pega no bloom); apagada: vidro escuro
    a[i * 3] = o.col.r * m; a[i * 3 + 1] = o.col.g * m; a[i * 3 + 2] = o.col.b * m; }
  LANE.bulbs.instanceColor.needsUpdate = true;
  const u = LANE_STAR_MAT.uniforms; u.uT.value = t; u.uSize.value = .14 * (S.flareSize ?? 1); u.uStr.value = S.flareStrength ?? .6; u.uSpin.value = S.flareSpin ?? 1;
  u.uPxK.value = camera.projectionMatrix.elements[5] * (renderer.domElement.clientHeight || innerHeight) / 2; // tamanho do quad em px = s × uPxK
  u.uFogD.value = scene.fog && scene.fog.density ? scene.fog.density : 0;
  LANE.stars.visible = S.flares !== false;
  laneGroundLights();
}
// Luz real no chão: as luzinhas mais perto da câmera ganham uma das luzes dinâmicas (LIGHTS) que estiverem paradas. O conjunto
// é fixo (10 luzes criadas na carga): nenhuma luz nova entra na cena e nada recompila. Explosão e míssil têm prioridade:
// grabLight escolhe primeiro justamente a luz parada e a toma de volta na hora. Sem sombra: o orçamento de sombras está cheio.
const LANE_GL = { max: 6, int: 22, used: [], near: [] }, _lgF = V3(); // int: conferido com lupa (14 fica discreto; 30 ainda não estoura)
function laneGroundLights() {
  for (const L of LANE_GL.used) if (L.lane) { L.lane = false; L.l.distance = 160; if (!L.follow && L.t >= L.dur) L.l.intensity = 0; }
  LANE_GL.used.length = 0;
  if (!LANE.on || !S.dynLights) return;
  const cam = camera.position, near = LANE_GL.near, K = LANE_GL.max + 1; near.length = 0;
  camera.getWorldDirection(_lgF); _lgF.y = 0; if (_lgF.lengthSq() < 1e-6) _lgF.set(0, 0, 1); _lgF.normalize();
  const fx = cam.x + _lgF.x * 25, fz = cam.z + _lgF.z * 25; // foco 25 m à frente da câmera: as poças de luz que aparecem na tela (as de trás da câmera não se veem)
  for (const o of LANE.lights) { const dc = Math.hypot(o.x - cam.x, o.y - cam.y, o.z - cam.z); if (dc > 120) continue; const d = Math.hypot(o.x - fx, o.z - fz);
    if (near.length < K) { near.push({ o, d, dc }); near.sort((a, b) => a.d - b.d); } else if (d < near[K - 1].d) { near[K - 1] = { o, d, dc }; near.sort((a, b) => a.d - b.d); } }
  const dK = near.length >= K ? near[K - 1].d : 150; let j = 0;
  for (let i = 0; i < Math.min(LANE_GL.max, near.length); i++) {
    while (j < LIGHTS.length && (LIGHTS[j].follow || LIGHTS[j].t < LIGHTS[j].dur)) j++;
    if (j >= LIGHTS.length) break;
    const L = LIGHTS[j++], { o, d, dc } = near[i], f = clamp((dK - d) / 8, 0, 1) * (1 - smooth(70, 120, dc)); // degradê: a que vai sair da lista apaga antes
    L.lane = true; L.l.distance = 28; L.l.color.copy(o.col); L.l.position.set(o.x, o.y + .9, o.z);
    L.l.intensity = LANE_GL.int * (o.luz || 1) * laneBlink(LANE.t, o.ph, o.T) * f; // azul e vermelho parecem mais escuros ao olho: compensados
    LANE_GL.used.push(L);
  }
}

// ============================================================ MOBA: ondas pelas pistas, torres e defesa da base B
// A cada LW_EVERY s, cada pista recebe uma onda dos dois lados: robôs aliados (A) saem da sua base e Saqueadores/Rastejadores
// Ossari (B) saem da base inimiga, um atrás do outro. Andam pelo eixo da pista (cada um com um desvio lateral fixo) e param
// para atirar no que estiver ao alcance, nesta ordem: unidade inimiga > torre > veículo > prédio. Na boca da base inimiga,
// seguem até o prédio mais perto. As duas forças têm o mesmo dano e alcance (as torres inimigas têm 30% da vida desde 14/12): sozinhas, travam no meio da pista; quem
// decide é o jogador. Duas torres por lado em cada pista (uma só nas curtas) guardam o caminho. Tiros dos aliados e das
// torres A são do dono 'p' com src 'lane' (não contam como acerto/abate do jogador nem ferem a base A); os da B são do dono
// 'e' e não ferem a própria base B. Nada aqui cria luz nem material novo durante a missão: modelos e materiais entram na
// cena na carga (antes do compileAll).
const LW_EVERY = 35, LW_MAX = 36, LW_UNIT = {
  light: { hp: 50, spd: 9, range: 60, dmg: 5, rate: .55, vel: 230, r: 2.6 },
  heavy: { hp: 150, spd: 6.5, range: 105, dmg: 26, rate: 2.4, splash: 5, lob: true, r: 3.8 }
};
const LW_TOWER = { hp: 1800, hpB: 540, range: 125, dmg: 30, rate: 1.5, splash: 4, vel: 170, r: 3.2, h: 11 };
const LW = { on: false, t: 0, n: 0, time: 0, q: [], allies: [], towers: [], tplA: {}, tplB: {}, warm: null };
const LW_MAT = { cyan: glow(.35, 2.1, 3.2), green: glow(.45, 3.2, .6), violet: glow(2.2, .55, 3.2) }; for (const k in LW_MAT) LW_MAT[k].userData.shared = true; // usado por todas as torres A e robôs: o disposeDeep de um destroço não o descarta // luz de identificação dos aliados (MeshBasic, o mesmo programa das outras luzes)
const _lwa = V3(), _lwb = V3(), _lwc = V3(), _lwe = V3();
// robô aliado: casco camuflado em esteiras, torre com cano e uma luz ciano em cima; uma malha por material
function mkLaneBot(heavy, lamp = LW_MAT.cyan, hull = M.camo) { // C (Mercenários): casco cáqui e luz verde
  const g = new THREE.Group(), k = heavy ? 1.35 : 1;
  g.add(box(2.2 * k, .9 * k, 3.2 * k, hull, 0, 1.05 * k, 0));
  for (const sx of [-1, 1]) g.add(box(.55 * k, .9 * k, 3.4 * k, M.track, sx * 1.32 * k, .5 * k, 0));
  g.add(box(1.25 * k, .62 * k, 1.35 * k, M.dark, 0, 1.82 * k, -.2 * k));
  const c = cyl(.12 * k, .12 * k, 1.9 * k, 6, M.metal, 0, 1.86 * k, .95 * k); c.rotation.x = Math.PI / 2; g.add(c);
  g.add(mesh(new THREE.SphereGeometry(.2 * k, 10, 6), lamp, 0, 2.2 * k, -.55 * k)); // farol redondo (luz nunca quadrada)
  const m = mergeByMat(g); shadowAll(m); return m;
}
// torre da pista: o corpo e a cabeça com o canhão ficam no 1º filho (nunca se soltam); plataforma, antena e luz se soltam
// com o dano, como as peças dos prédios
function mkLaneTower(team) {
  const g = new THREE.Group(), core = new THREE.Group(), B = team === 'B';
  core.add(cyl(2.4, 3.2, 9.2, 12, M.concrete, 0, 4.6, 0));
  const head = new THREE.Group(); head.position.y = 10.2; core.add(head);
  head.add(box(2.3, 1.4, 2.7, M.dark, 0, 0, 0));
  const cano = cyl(.22, .22, 3.2, 8, M.metal, 0, .1, 2.3); cano.rotation.x = Math.PI / 2; head.add(cano);
  g.add(core);
  g.add(cyl(3.3, 3.3, .6, 14, M.metal, 0, 9.4, 0));
  g.add(cyl(.07, .07, 3.4, 5, M.metal, 1.4, 12.4, -1));
  const lamp = mesh(new THREE.SphereGeometry(.34, 12, 8), B ? M.redLamp : team === 'C' ? LW_MAT.green : team === 'D' ? LW_MAT.violet : LW_MAT.cyan, -1.2, 11.2, -1.1); g.add(lamp);
  g.userData.head = head; g.userData.lamp = lamp; return g;
}
// ponto do eixo da pista a s metros da boca da base A (os pontos ficam a cada 2 m) e a direção dela ali
function lwAt(P, s, L) {
  const pts = P.pts, i = clamp(Math.floor(s / 2), 0, pts.length - 2), a = pts[i], b = pts[i + 1];
  const f = clamp((s - a.s) / Math.max(1e-3, b.s - a.s), 0, 1), dx = b.x - a.x, dz = b.z - a.z, dl = Math.hypot(dx, dz) || 1;
  L.px = a.x + dx * f; L.pz = a.z + dz * f; L.tx = dx / dl; L.tz = dz / dl;
}
function lwTower(team, P, s, side) {
  const L = {}; lwAt(P, s, L);
  const x = L.px - L.tz * side * 12, z = L.pz + L.tx * side * 12, T = LW_TOWER;
  envQuery(x, z, T.r + 3, o => { if (!o.cargo) destroyEnv(o, _lwa.set(x, 0, z)); });
  const b = addBuilding('Torre' + (P.nome ? ' ' + P.nome : ''), x, z, team === 'A' ? T.hp : T.hpB, T.r, T.h, () => mkLaneTower(team), { team, y: heightAt(x, z) - .3, res: 1.3 });
  b.lane = true; b.tw = { P, s, ext: team === (P.ta || 'A') ? s > 40 : P.len - s > 40, cd: rand(.3, 1.2), tT: 0, tgt: null, yaw: Math.atan2(L.tx, L.tz) + (team === (P.ta || 'A') ? 0 : Math.PI) }; // olha pela pista, para o lado inimigo
  smallStar(b.mesh.userData.lamp, TEAM.hex[team] || '#5fe8ff', 2.4, 10, () => (b.alive ? 1 : 0), 0);
  LW.towers.push(b); return b;
}
function lwSetup(m) {
  LW.allies.length = 0; LW.towers.length = 0; LW.q.length = 0; LW.n = 0; LW.time = 0; LW.t = 15;
  LW.on = !!(m.moba && LANE.on && LANE.paths.length);
  if (!LW.on) return;
  // modelos: aliados (2 tamanhos) e Ossari da pista numa malha por material; uma cópia escondida de cada fica na cena para o
  // compileAll compilar tudo na carga (nada compila quando a 1ª onda sai)
  LW.tplA.light = mkLaneBot(false); LW.tplA.heavy = mkLaneBot(true);
  for (const k of ['buggy', 'crawler']) { const t = mergeByMat(TEMPL[k]); shadowAll(t); LW.tplB[k] = t; }
  if (TEAM.on) { // C: robôs de casco cáqui e luz verde; D: Ossari tingidos de roxo (materiais próprios, compilados na carga pelo LW.warm)
    if (!LW_MAT.hullC) { const m = LW_MAT.hullC = cloneMat(M.camo); _ca.copy(m.color); _cb.set('#9a7a48'); m.color.copy(_ca.lerp(_cb, .65)); m.userData.shared = true; }
    LW.tplC = { light: mkLaneBot(false, LW_MAT.green, LW_MAT.hullC), heavy: mkLaneBot(true, LW_MAT.green, LW_MAT.hullC) };
    LW.dMat ||= new Map(); LW.tplD = {};
    for (const k of ['buggy', 'crawler']) { const t = LW.tplB[k].clone(); t.traverse(o => { if (!o.isMesh || Array.isArray(o.material) || !o.material.color) return;
      let m = LW.dMat.get(o.material); if (!m) { m = cloneMat(o.material); _ca.copy(m.color); _cb.set('#a050ff'); m.color.copy(_ca.lerp(_cb, .55)); m.userData.shared = true; LW.dMat.set(o.material, m); } o.material = m; });
      LW.tplD[k] = t; } }
  LW.warm = new THREE.Group(); LW.warm.visible = false; world.add(LW.warm);
  for (const t of [LW.tplA.light, LW.tplA.heavy, LW.tplB.buggy, LW.tplB.crawler, ...(TEAM.on ? [LW.tplC.light, LW.tplC.heavy, LW.tplD.buggy, LW.tplD.crawler] : [])]) LW.warm.add(t.clone());
  // torres: a 35 m da boca de cada base e, nas pistas com 300 m ou mais, outra a 30% do caminho (no máximo 140 m)
  for (const P of LANE.paths) {
    const ss = [35]; if (P.len >= 300) ss.push(Math.min(140, P.len * .3));
    ss.forEach((s, i) => { const side = i % 2 ? -1 : 1; lwTower(P.ta || 'A', P, s, side); lwTower(P.tb || 'B', P, P.len - s, -side); });
  }
  // defesa da base B: a torreta capturada no lugar da torreta (centro da base), alcance de 240 m (na missão 16 são 430)
  for (const T of XBASES) { if (!T.on) continue; // uma torreta no centro de cada base da IA
    const def = ENEMY.eturret, e = spawnEnemy('eturret', { pos: V3(T.x, heightAt(T.x, T.z) + def.hh, T.z) });
    e.mxDef = true; e.mx = { yaw: rand(0, TAU), cd: rand(1, 2.5), rk: rand(2, 4), tT: 0 }; e.target = null; e.mxRange = 240; e.team = T.team; e.hostile = hostile('A', T.team); }
  mobReset();
}
function lwSpawn(P, kind, team, off) {
  const st = LW_UNIT[kind], A = team === 'A', fwd = team === (P.ta || 'A'), L = { team, st, path: P, s: fwd ? 0 : P.len, dir: fwd ? 1 : -1, off, cd: rand(.4, 1.2), tT: 0, tgt: null, free: false, bot: team === 'A' || team === 'C' };
  lwAt(P, L.s, L);
  const x = L.px - L.tz * off, z = L.pz + L.tx * off, y = heightAt(x, z);
  if (A) {
    const m = LW.tplA[kind].clone(); m.position.set(x, y, z); world.add(m);
    LW.allies.push({ team, mesh: m, pos: m.position, vel: V3(), hp: st.hp, maxHp: st.hp, radius: st.r, alive: true, laneUnit: true, lane: L });
  } else {
    const k = kind === 'heavy' ? 'crawler' : 'buggy', tpl = team === 'C' ? LW.tplC[kind] : team === 'D' ? LW.tplD[k] : LW.tplB[k];
    const e = spawnEnemy(k, { pos: V3(x, y + (L.bot ? 0 : 1), z), mesh: tpl.clone() });
    e.lane = L; e.role = 'lane'; e.hostile = hostile('A', team);
  }
}
function lwHurt(u, d) {
  if (!u.alive || d <= 0 || NET.ghost || NET.guest) return;
  u.hp -= d; if (u.hp > 0) return;
  u.alive = false; if (NET.host) netKilled(u, 1); if (TEAM.on) dipKill(G.curTeam, 'A'); explode(u.pos, u.lane.st.lob ? 1.6 : 1.1, { debris: true }); paperBurst(u.pos, 8, '#4c5a3a', 1.2, 1.2, .5);
  world.remove(u.mesh);
}
// linha de tiro livre do relevo entre dois pontos (6 amostras): sem ela a unidade não para; segue até enxergar o alvo
function lwLos(a, b) {
  for (let k = 1; k < 7; k++) { const t = k / 7, x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t; if (a.y + (b.y - a.y) * t < heightAt(x, z) + .3) return false; }
  return true;
}
// ponto do alvo para onde se atira (e se confere a linha de tiro): meio do prédio, centro do veículo, casco da unidade
function lwAim(o, out) { return o.isBuilding ? out.set(o.pos.x, bY(o) + Math.min(o.height * .5, 4), o.pos.z) : o.laneUnit ? out.set(o.pos.x, o.pos.y + 1.2, o.pos.z) : centerOf(o, out); }
// alvo de uma unidade: o mais perto ao alcance e à vista, por ordem de prioridade (o tiro em arco não precisa de vista)
function lwTarget(u) {
  const L = u.lane, A = L.team === 'A', x = u.pos.x, z = u.pos.z, eye = _lwe.set(x, u.pos.y + (L.st.lob ? 2.6 : 1.9), z); let best = null, bd = L.st.range * 1.15;
  const see = (o, r) => { if (!o || o.alive === false || o.dying) return; const d = Math.hypot(o.pos.x - x, o.pos.z - z) - (r || 0); if (d >= bd) return;
    if (!L.st.lob && !lwLos(eye, lwAim(o, _lwb))) return; bd = d; best = o; };
  const my = L.team; // qualquer equipe inimiga da minha (no MOBA de alianças a IA também briga entre si)
  for (const e of enemies) if (e.alive && !e.dying && e.kind !== 'power' && (e.lane || e.hostile || e.team) && hostile(my, tmE(e))) see(e, e.radius);
  if (hostile(my, 'A')) for (const a of LW.allies) see(a, a.radius);
  if (best) return best;
  for (const b of LW.towers) if (b.alive && hostile(my, tmB(b))) see(b, b.radius);
  if (best) return best;
  if (hostile(my, 'A')) { if (player && player.alive) see(player, player.radius); for (const v of aiVehicles()) see(v, v.radius); }
  if (best) return best;
  for (const b of buildings) if (b.alive && !b.civil && !b.lane && hostile(my, tmB(b))) see(b, b.radius);
  return best;
}
function lwFire(u, T) {
  const L = u.lane, st = L.st, A = L.team === 'A', from = _lwa.copy(u.pos); from.y += st.lob ? 2.6 : 1.9;
  const tc = lwAim(T, _lwb); if (T.isBuilding) tc.y += rand(-1, 2);
  if (st.lob) { // arco, como o do Rastejador
    _lwc.set(tc.x - from.x, 0, tc.z - from.z); const flat = Math.max(10, _lwc.length() - (T.isBuilding ? T.radius * .7 : 0)); _lwc.normalize();
    const vh = 55, tt = flat / vh, vy = ((tc.y - from.y) + .5 * 20 * tt * tt) / tt;
    spawnProjectile({ pos: from.clone(), vel: V3(_lwc.x * vh, vy, _lwc.z * vh), owner: A ? 'p' : 'e', kind: (L.bot ?? A) ? 'shell' : 'lob', dmg: st.dmg, splash: st.splash, life: 6, gravity: 20 / 9.8, src: 'lane', team: L.team });
  } else {
    const dist = from.distanceTo(tc); if (T.vel && !T.isBuilding) tc.addScaledVector(T.vel, dist / st.vel * rand(.7, 1));
    const dir = tc.sub(from).normalize(), sp = .015 * (1 + dist / 150); dir.x += rand(-sp, sp); dir.y += rand(-sp, sp); dir.z += rand(-sp, sp); dir.normalize();
    spawnProjectile({ pos: from.clone().addScaledVector(dir, u.radius * .8), vel: dir.multiplyScalar(st.vel), owner: A ? 'p' : 'e', kind: (L.bot ?? A) ? 'bullet' : 'plasma', dmg: st.dmg, life: 2.5, src: 'lane', team: L.team });
  }
  if (camera.position.distanceTo(u.pos) < 160) sfx(st.lob ? 'lob' : (L.bot ?? A) ? 'gun' : 'plasma', st.lob ? .45 : .22, u.pos.clone());
}
// passo de uma unidade da pista (aliado ou Ossari): anda pelo eixo, para e atira; na base inimiga vai até o prédio mais perto
function lwStep(u, dt) {
  const L = u.lane, st = L.st, A = L.team === 'A'; L.cd -= dt; L.tT -= dt;
  _lwc.copy(u.pos);
  if (L.tT <= 0) { L.tT = rand(.35, .55); L.tgt = lwTarget(u);
    if (L.free) { let gd = Infinity; L.goal = null; for (const b of buildings) if (b.alive && !b.civil && hostile(L.team, tmB(b))) { const d = Math.hypot(b.pos.x - u.pos.x, b.pos.z - u.pos.z); if (d < gd) { gd = d; L.goal = b; } } } }
  let T = L.tgt; if (T && (T.alive === false || T.dying)) T = L.tgt = null;
  const dT = T ? Math.hypot(T.pos.x - u.pos.x, T.pos.z - u.pos.z) - (T.radius || 0) : Infinity, fight = dT < st.range;
  let fx = 0, fz = 0;
  if (!L.free) {
    if (!fight) L.s += L.dir * st.spd * dt;
    if (L.s <= 0 || L.s >= L.path.len) { L.s = clamp(L.s, 0, L.path.len); L.free = true; L.tT = 0; }
    lwAt(L.path, L.s, L); u.pos.x = L.px - L.tz * L.off; u.pos.z = L.pz + L.tx * L.off; fx = L.tx * L.dir; fz = L.tz * L.dir;
  } else if (!fight && L.goal && L.goal.alive) {
    const dx = L.goal.pos.x - u.pos.x, dz = L.goal.pos.z - u.pos.z, d = Math.hypot(dx, dz) || 1; fx = dx / d; fz = dz / d;
    u.pos.x += fx * st.spd * dt; u.pos.z += fz * st.spd * dt;
    for (const b of buildings) if (b.alive) { const ex = u.pos.x - b.pos.x, ez = u.pos.z - b.pos.z, e = Math.hypot(ex, ez), mm = b.radius + u.radius * .8; if (e < mm && e > 0) { u.pos.x = b.pos.x + ex / e * mm; u.pos.z = b.pos.z + ez / e * mm; } }
  }
  if (fight) { fx = T.pos.x - u.pos.x; fz = T.pos.z - u.pos.z; }
  u.pos.y = Math.max(heightAt(u.pos.x, u.pos.z), region.water - .3) + ((L.bot ?? A) ? 0 : 1);
  if (fx || fz) { const want = Math.atan2(fx, fz); L.yaw = followAngle(L.yaw ?? want, want, 4, 3, 0, dt); u.mesh.rotation.y = L.yaw; }
  u.vel.set((u.pos.x - _lwc.x) / Math.max(dt, 1e-3), 0, (u.pos.z - _lwc.z) / Math.max(dt, 1e-3));
  if (fight && L.cd <= 0) { L.cd = st.rate * rand(.85, 1.15); lwFire(u, T); }
}
// ============================================================ MOBA: IA que aprende a jogar com o jogador (15/12)
// OBSERVA (sempre que você joga MOBA): a ordem em que derruba as torres (cor da pista, de fora ou de dentro), em que pista
// passa o tempo, se ataca a torre junto com os robôs ou sozinho, de que distância atira e se joga mais no ataque ou na defesa.
// DECIDE (jogo solo, a cada 6 s, para os veículos de apoio): qual torre atacar, qual pista defender e quando recuar.
// PLANOS: juntos (mesma pista que você), dividir (outra pista, para abrir dois flancos) e defender. A cada 60 s mede quanto as
// torres inimigas perderam contra as nossas e reforça o plano que rendeu. A memória fica no navegador ('ch_moba_ai', < 2 KB).
// O comando Ossari também aprende: concentra os pesados na pista em que você menos aparece.
const MOB = { mem: null, t: 0, tick: 0, fallen: 0, plan: 'juntos', planT: 0, s0: 0, lane: null, dead: null, lastSay: -99, txt: '', foco: null, agora: {} };
const MOB_PLANOS = { juntos: 'atacar junto com você', dividir: 'abrir outra pista', defender: 'segurar as nossas torres' };
function mobMem() {
  if (MOB.mem) return MOB.mem; const z = { v: 1, n: 0, ord: {}, pista: {}, junto: [2, 1], dist: 100, lado: [1, 1], arm: { juntos: [1, 2], dividir: [1, 2], defender: [1, 2] } };
  const g = store.get('ch_moba_ai', null); return (MOB.mem = g && g.v === 1 && g.arm && g.ord ? Object.assign(z, g) : z);
}
function mobSave() { const m = mobMem(); for (const k in m.ord) if (m.ord[k] < .05) delete m.ord[k]; store.set('ch_moba_ai', m); }
const mobNome = b => b.tw.P.nome + (b.tw.ext ? '' : ' de dentro'), mobKey = (k, b) => Math.min(2, k) + '|' + b.tw.P.nome + '|' + (b.tw.ext ? 'fora' : 'dentro');
function mobReset() {
  const m = mobMem(); Object.assign(MOB, { t: 3, tick: 0, fallen: 0, plan: 'juntos', planT: 60, lane: null, dead: new Set(), lastSay: -99, txt: '', foco: null, agora: {}, novo: true }); MOB.s0 = mobSaldo();
  const f = mobFirst(0); MOB.dica = m.n >= 1 && f ? 'A IA lembra das suas partidas: você costuma começar pela torre ' + f + '. O apoio vai te acompanhar.' : 'A IA está observando como você joga: qual torre ataca primeiro, por qual pista e com quem.';
}
function mobFirst(k) { const m = mobMem(); let b = null, bv = .6; for (const q in m.ord) { const [i, nome, pos] = q.split('|'); if (+i === k && m.ord[q] > bv) { bv = m.ord[q]; b = nome + (pos === 'fora' ? '' : ' de dentro'); } } return b; }
function mobSaldo() { let d = 0; for (const b of LW.towers) { const f = Math.max(0, b.hp) / b.maxHp, t = tmB(b); if (t === 'A') d += f; else if (hostile('A', t)) d -= f; } return d; } // sobe quando a torre deles perde vida; desce quando a nossa perde
// pista mais perto de um ponto: { P, i, d } (i = índice do ponto; s = i × 2 m)
function mobNear(x, z) { let o = null, bd = 1e9; for (const P of LANE.paths) if (P.ta === 'A') for (let i = 0; i < P.pts.length; i += 5) { const d = Math.hypot(P.pts[i].x - x, P.pts[i].z - z); if (d < bd) { bd = d; o = { P, i, d }; } } return o; }
function mobHit(b, d) { // tiro do próprio jogador numa torre inimiga (antes de aplicar o dano)
  if (!b.tw || !b.tw.P || !b.alive || G.bot || !player || tmB(b) === 'A' || G.curOwner !== 'p' || (G.curSrc && G.curSrc !== null)) return;
  if (!b.byP) { const m = mobMem(), D = Math.hypot(player.pos.x - b.pos.x, player.pos.z - b.pos.z), w = LW.allies.some(u => u.alive && Math.hypot(u.pos.x - b.pos.x, u.pos.z - b.pos.z) < 100);
    m.junto[0] = m.junto[0] * .9 + (w ? 1 : 0); m.junto[1] = m.junto[1] * .9 + (w ? 0 : 1); m.dist = lerp(m.dist, clamp(D, 50, 240), .25); }
  b.byP = (b.byP || 0) + d;
}
function mobStep(dt) { // em todo quadro do MOBA, em qualquer PC
  if (!LW.on || G.state !== 'play' || G.ended || (G.paused && !NET.on)) return;
  if (MOB.novo && G.time > 6) { MOB.novo = false; radio(MOB.dica); }
  if ((MOB.tick += dt) >= 1) { const sec = MOB.tick; MOB.tick = 0; const m = mobMem();
    for (const b of LW.towers) if (!b.alive && !MOB.dead.has(b)) { MOB.dead.add(b); if (tmB(b) === 'A') continue;
      if ((b.byP || 0) > .2 * b.maxHp && !G.bot) { const pre = Math.min(2, MOB.fallen) + '|'; for (const q in m.ord) if (q.startsWith(pre)) m.ord[q] *= .85; const k = mobKey(MOB.fallen, b); m.ord[k] = (m.ord[k] || 0) + 1; if (!MOB.fallen) m.n++; mobSave(); }
      MOB.fallen++; MOB.t = 0; }
    if (player && player.alive && player.cls !== 'turret' && !G.bot) { const q = mobNear(player.pos.x, player.pos.z);
      if (q && q.d < 80 && Math.hypot(player.pos.x, player.pos.z) > 135) { MOB.lane = q.P; const n = q.P.nome; for (const k in m.pista) m.pista[k] *= 1 - sec / 900; m.pista[n] = (m.pista[n] || 0) + sec; MOB.agora[n] = (MOB.agora[n] || 0) + sec;
        const h = q.i * 2 > q.P.len * .5 ? 0 : 1; m.lado[h] += sec / 30; if (m.lado[0] + m.lado[1] > 40) { m.lado[0] *= .5; m.lado[1] *= .5; } } }
    if ((MOB.sv = (MOB.sv || 0) + sec) > 30) { MOB.sv = 0; mobSave(); } }
  if (NET.on) return; // na sala, os companheiros são pessoas
  MOB.planT -= dt; if (MOB.planT <= 0) { const m = mobMem(), s = mobSaldo(), r = clamp(.5 + (s - MOB.s0) * 1.2, 0, 1), a = m.arm[MOB.plan]; a[0] += r; a[1]++; if (a[1] > 40) { a[0] *= .5; a[1] *= .5; } MOB.s0 = s; MOB.planT = 60; MOB.plan = mobPick(); mobSave(); }
  if ((MOB.t -= dt) <= 0) { MOB.t = 6; mobThink(); }
}
// plano: o que rendeu mais (com um pouco de sorteio para experimentar) + o seu jeito de jogar
function mobPick() {
  const m = mobMem(), def = m.lado[1] / (m.lado[0] + m.lado[1]); let best = 'juntos', bv = -1;
  for (const k in m.arm) { const [w, n] = m.arm[k], v = w / n + (Math.random() - .5) / Math.sqrt(n) * .6 + (k === 'juntos' ? .12 : k === 'defender' ? (def - .5) * .3 : 0); if (v > bv) { bv = v; best = k; } }
  return best;
}
// nota de cada torre inimiga que já dá para atacar (a de fora vem antes da de dentro)
function mobScore(b, near) {
  const m = mobMem(), P = b.tw.P; let tot = 0; const pre = Math.min(2, MOB.fallen) + '|'; for (const q in m.ord) if (q.startsWith(pre)) tot += m.ord[q];
  const gosto = tot ? (m.ord[mobKey(MOB.fallen, b)] || 0) / (tot + .5) : 0;                            // por onde VOCÊ costuma ir neste momento da partida
  let onda = 0; for (const u of LW.allies) if (u.alive && u.lane.path === P) onda += Math.min(1, u.lane.s / Math.max(1, b.tw.s)); // robôs nossos já perto dela
  return gosto * 1.4 + (1 - b.hp / b.maxHp) * 1.1 + Math.min(1, onda / 4) * .5 - P.len / 1400 * .5 + (near === P ? .25 : 0);
}
function mobThink() {
  const V = aiVehicles().filter(v => v.cls === 'tank' || v.cls === 'heli'); if (!V.length) return;
  const open = []; for (const P of LANE.paths) { if (P.ta !== 'A' || !hostile('A', P.tb)) continue; const L = LW.towers.filter(b => b.alive && b.tw.P === P && tmB(b) === P.tb).sort((a, b) => a.tw.s - b.tw.s); if (L[0]) open.push(L[0]); }
  // perigo: robôs deles passando do meio de cada pista, e nossas torres feridas
  let pior = null, pv = .9; for (const P of LANE.paths) { if (P.ta !== 'A') continue; let r = 0; for (const e of enemies) if (e.alive && e.lane && e.lane.path === P && e.lane.team !== 'A' && hostile('A', e.lane.team)) r += Math.max(0, 1 - e.lane.s / (P.len * .5)) * (e.lane.st.lob ? 2 : 1);
    for (const b of LW.towers) if (b.tw.P === P && b.alive && tmB(b) === 'A') r += (1 - b.hp / b.maxHp) * .8; if (r > pv) { pv = r; pior = P; } }
  const urg = baseIntegrity() < .5 || pv > 3.2, plan = urg && pior ? 'defender' : MOB.plan;
  const mine = MOB.lane, rank = open.slice().sort((a, b) => mobScore(b, mine) - mobScore(a, mine)), usada = {};
  V.forEach((v, i) => { let T = null, D = null, frac = v.hp / v.maxHp;
    if (v.mobRec ? frac < .85 : frac < .35) { v.mobRec = true; v.mob = { k: 'recuar', P: (v.mob && v.mob.P) || mine || LANE.paths[0], txt: 'recuando p/ reparo' }; return; } v.mobRec = false;
    if (plan === 'defender' && pior && (i % 2 === 0 || urg)) D = pior;
    else if (plan === 'juntos' && mine) T = open.find(b => b.tw.P === mine) || rank[0];
    else if (plan === 'dividir') T = rank.find(b => b.tw.P !== mine && !usada[b.tw.P.nome]) || rank.find(b => b.tw.P !== mine) || rank[0];
    else T = rank[0];
    if (D) v.mob = { k: 'defender', P: D, txt: 'defende ' + D.nome };
    else if (T) { usada[T.tw.P.nome] = 1; v.mob = { k: 'torre', P: T.tw.P, b: T, txt: 'torre ' + T.tw.P.nome }; }
    else v.mob = { k: 'final', P: mine || LANE.paths[0], txt: 'base inimiga' }; });
  const t0 = V.find(v => v.mob.k === 'torre'), foco = plan === 'defender' ? 'd' + (pior ? pior.nome : '') : t0 ? t0.mob.b : 'final', txt = plan === 'defender' && pior ? 'Apoio: segurando a pista ' + pior.nome + '.' : t0 ? 'Apoio: ' + (plan === 'juntos' ? 'com você na torre ' : plan === 'dividir' ? 'abrindo outro flanco, torre ' : 'indo na torre ') + mobNome(t0.mob.b) + '.' : 'Apoio: torres abertas. Vá à base inimiga que a gente acompanha!';
  if (foco !== MOB.foco && G.time - MOB.lastSay > 25 && G.time > 12) { MOB.foco = foco; MOB.lastSay = G.time; radio(txt); } MOB.txt = txt; renderVehPanel();
}
// até onde ir na pista (metros a partir da nossa base)
function mobWant(v) {
  const o = v.mob, P = o.P, m = mobMem(); if (o.k === 'recuar') return 0;
  if (o.k === 'defender') { let s = P.len * .3; for (const e of enemies) if (e.alive && e.lane && e.lane.path === P && hostile('A', e.lane.team)) s = Math.min(s, e.lane.s - 55); return Math.max(20, s); }
  if (o.k === 'torre' && o.b.alive) { const stand = clamp(m.dist, 70, 108), esc = LW.allies.some(u => u.alive && u.lane.path === P && u.lane.s > o.b.tw.s - 115), perto = player && player.alive && Math.hypot(player.pos.x - o.b.pos.x, player.pos.z - o.b.pos.z) < 170;
    return Math.max(10, o.b.tw.s - (esc || perto || m.junto[1] > m.junto[0] * 2 ? stand : 160)); } // sem robôs na frente, espera fora do alcance da torre (125 m), a não ser que você seja de atacar sozinho
  const T = baseOf(P.tb), junto = T && player && player.alive && Math.hypot(player.pos.x - T.x, player.pos.z - T.z) < 300; return junto ? P.len : P.len * .7; // base inimiga: só entra com você
}
function mobDrive(v, s, dt) { // veículos de chão: base → boca da pista → pelo eixo da pista; troca de pista dando a volta por fora da base
  if (!LW.on || NET.on || !v.mob || AIM.on) return false;
  const P = v.mob.P, r = Math.hypot(v.pos.x, v.pos.z), nav = v.mobN || (v.mobN = { P: null, s: 0, side: 0 }); let gx, gz;
  if (r < 112 && v.hp < v.maxHp && (G.time - (v.hitT ?? -9)) > 4) v.hp = Math.min(v.maxHp, v.hp + v.maxHp * .03 * dt); // reparo dentro da base
  if (!nav.P) { const a = P.pts[0]; gx = a.x; gz = a.z; if (Math.hypot(v.pos.x - a.x, v.pos.z - a.z) < 14) { nav.P = P; nav.s = 0; } }
  else if (nav.P !== P) { if (nav.s > 4) { nav.s = Math.max(0, nav.s - 12 * dt); const a = nav.P.pts[clamp(Math.round((nav.s - 10) / 2), 0, nav.P.pts.length - 1)]; gx = a.x; gz = a.z; }
    else { const a0 = Math.atan2(v.pos.z, v.pos.x), a1 = Math.atan2(P.pts[0].z, P.pts[0].x), da = angDiff(a1, a0); if (Math.abs(da) < .12) { nav.P = P; nav.s = 0; gx = P.pts[0].x; gz = P.pts[0].z; } else { const a = a0 + clamp(da, -.2, .2); gx = Math.cos(a) * 136; gz = Math.sin(a) * 136; } } }
  else { const want = v.mob.k === 'recuar' ? 0 : mobWant(v); if (v.mob.k === 'recuar' && nav.s < 6) { gx = P.pts[0].x * .72; gz = P.pts[0].z * .72; if (r < 100) return true; }
    else { const L = {}; nav.s = clamp(nav.s + clamp(want - nav.s, -12 * dt, 12 * dt), 0, P.len); lwAt(P, nav.s, L); const off = ((vehicles.indexOf(v) % 3) - 1) * 4; gx = L.px - L.tz * off; gz = L.pz + L.tx * off; const back = Math.hypot(gx - v.pos.x, gz - v.pos.z); if (back > 26) nav.s -= clamp(want - nav.s, -1, 1) * 12 * dt; } } // o ponto guia espera o veículo
  const dx = gx - v.pos.x, dz = gz - v.pos.z, d = Math.hypot(dx, dz); if (d > 2.5) {
    const want = Math.atan2(dx, dz) + nav.side; v.yaw = followAngle(v.yaw, want, 3, 1.8, 0, dt); const sp = Math.min(13, d * 1.5) * Math.max(0, Math.cos(angDiff(want, v.yaw))), nx = v.pos.x + Math.sin(v.yaw) * sp * dt, nz = v.pos.z + Math.cos(v.yaw) * sp * dt;
    if (!buildings.some(b => b.alive && Math.hypot(nx - b.pos.x, nz - b.pos.z) < b.radius + v.radius && Math.hypot(nx - b.pos.x, nz - b.pos.z) < Math.hypot(v.pos.x - b.pos.x, v.pos.z - b.pos.z))) { v.pos.x = nx; v.pos.z = nz; nav.side *= Math.max(0, 1 - dt * .8); }
    else nav.side = clamp(nav.side + (nav.side < 0 ? -1 : 1) * 2.4 * dt, -2, 2); }
  v.pos.y = heightAt(v.pos.x, v.pos.z); aiHull(v, dt); if (!v.def.waterproof) floodStep(v, region.water - v.pos.y, dt); return true;
}
function mobHome(v, home) { // helicóptero: mesma decisão, voando direto
  if (!LW.on || NET.on || !v.mob || AIM.on) return false; if (v.mob.k === 'recuar') { home.x = home.z = 0; home.x = 60; if (Math.hypot(v.pos.x, v.pos.z) < 130 && (G.time - (v.hitT ?? -9)) > 4) v.hp = Math.min(v.maxHp, v.hp + v.maxHp * .002); return true; }
  const L = {}; lwAt(v.mob.P, clamp(mobWant(v), 0, v.mob.P.len), L); const dx = L.px - v.pos.x, dz = L.pz - v.pos.z, d = Math.hypot(dx, dz) || 1, k = Math.min(1, 60 / d); home.x = v.pos.x + dx * k; home.z = v.pos.z + dz * k; return true;
}
// torre (ou prédio da base inimiga) como alvo dos canhões de apoio, quando não há robô inimigo em cima
function mobTarget(v, cur, gp) {
  if (!LW.on || NET.on || !v.mob || (v.mob.k !== 'torre' && v.mob.k !== 'final') || (cur && cur.alive && !cur.torre && cur.pos.distanceTo(gp) < 90)) return cur;
  let b = v.mob.b; if (v.mob.k === 'final') { let bd = 150; b = null; for (const q of buildings) if (q.alive && !q.civil && !q.lane && tmB(q) === v.mob.P.tb) { const d = Math.hypot(q.pos.x - gp.x, q.pos.z - gp.z); if (d < bd) { bd = d; b = q; } } }
  if (!b || !b.alive) return cur && cur.torre ? null : cur; const D = Math.hypot(b.pos.x - gp.x, b.pos.z - gp.z); if (D > 150) return cur && cur.torre ? null : cur;
  const a = b.alvo || (b.alvo = { torre: b, get alive() { return b.alive; }, dying: false, hostile: true, mxDef: true, kind: 'torre', def: { air: false, name: b.name }, pos: V3(b.pos.x, bY(b) + Math.min(6, b.height * .5), b.pos.z), vel: V3(), radius: b.radius, maxHp: b.maxHp });
  return lwLos(gp, a.pos) ? a : cur && cur.torre ? null : cur;
}
// comando Ossari: onda de pesados. Em vez de 1 por pista, 2 vão para a pista em que você menos aparece e nenhum para a sua preferida
function mobHeavy() {
  if (NET.on || TEAM.on || LANE.paths.length < 3) return null; const m = mobMem(), pres = P => (m.pista[P.nome] || 0) / 300 + (MOB.agora[P.nome] || 0) / 60, t = P => LW.towers.filter(b => b.tw.P === P && b.alive && tmB(b) === 'A').reduce((s, b) => s + b.hp / b.maxHp, 0);
  const L = LANE.paths.slice().sort((a, b) => pres(a) + t(a) * .4 - pres(b) - t(b) * .4); if (pres(L[2]) - pres(L[0]) < .3) return null; // ainda não conhece você: espalha
  radio('Inteligência: os Ossari viram a pista ' + L[0].nome + ' com pouca defesa e mandam pesados para lá.'); return new Map([[L[0], 2], [L[1], 1], [L[2], 0]]);
}

function lwTowerStep(b, dt) {
  const W = b.tw, my = tmB(b), A = my === 'A', T0 = LW_TOWER; W.cd -= dt; W.tT -= dt;
  if (W.tT <= 0) { W.tT = .5; W.tgt = null; let bd = T0.range; const x = b.pos.x, z = b.pos.z, eye = _lwe.set(x, bY(b) + T0.h - .6, z);
    const see = o => { if (!o || o.alive === false || o.dying) return; const d = Math.hypot(o.pos.x - x, o.pos.z - z) - (o.radius || 0); if (d >= bd || !lwLos(eye, lwAim(o, _lwc))) return; bd = d; W.tgt = o; };
    for (const e of enemies) if (e.alive && !e.dying && e.kind !== 'power' && (e.lane || e.hostile || e.team) && hostile(my, tmE(e))) see(e);
    if (hostile(my, 'A')) { for (const a of LW.allies) see(a); if (!W.tgt) { if (player && player.alive) see(player); for (const v of aiVehicles()) see(v); } } }
  const T = W.tgt, head = b.mesh.userData.head; if (!T || T.alive === false || T.dying) return;
  const want = Math.atan2(T.pos.x - b.pos.x, T.pos.z - b.pos.z) - b.mesh.rotation.y;
  W.yaw = followAngle(W.yaw, want, 5, 2.2, 0, dt); head.rotation.y = W.yaw;
  if (W.cd > 0 || Math.abs(angDiff(want, W.yaw)) > .2) return;
  W.cd = T0.rate * rand(.9, 1.1);
  const from = _lwa.set(b.pos.x, bY(b) + T0.h - .6, b.pos.z), tc = lwAim(T, _lwb), dist = from.distanceTo(tc);
  if (T.vel) tc.addScaledVector(T.vel, dist / T0.vel * rand(.8, 1));
  const dir = tc.sub(from).normalize(); dir.x += rand(-.012, .012); dir.y += rand(-.012, .012); dir.z += rand(-.012, .012); dir.normalize();
  spawnProjectile({ pos: from.clone().addScaledVector(dir, 3), vel: dir.multiplyScalar(T0.vel), owner: A ? 'p' : 'e', kind: 'shell', dmg: T0.dmg, splash: T0.splash, life: 2, src: 'lane', team: my });
  if (camera.position.distanceTo(b.pos) < 220) sfx('lob', .5, b.pos.clone());
}
function updateLaneWaves(dt) {
  if (!LW.on) return;
  LW.time += dt; LW.t -= dt;
  if (LW.t <= 0) {
    LW.t = LW_EVERY; LW.n++;
    const kinds = TEAM.on ? ['light', 'light'] : ['light', 'light', 'light']; if (LW.n % 3 === 0) kinds.push('heavy'); // 4 equipes: ondas menores (5 pistas)
    const ok = {}; for (const t of TEAM.on ? TEAM.ids : ['A', 'B']) ok[t] = t === 'A' ? baseIntegrity() > .03 : !!baseOf(t) && teamIntegrity(t) > .03;
    const hv = LW.n % 3 === 0 ? mobHeavy() : null; if (hv) for (const [P, n] of hv) if (ok[P.tb]) for (let i = 0; i < n; i++) LW.q.push({ at: LW.time + 5 + i * 2, P, k: 'heavy', team: P.tb, off: i ? 5 : -5 });
    for (const P of LANE.paths) kinds.forEach((k, i) => { const off = ((i % 3) - 1) * 5;
      if (ok[P.ta]) LW.q.push({ at: LW.time + i * 1.6, P, k, team: P.ta, off });
      if (ok[P.tb] && !(hv && k === 'heavy')) LW.q.push({ at: LW.time + i * 1.6, P, k, team: P.tb, off: -off }); });
    if (TEAM.on) for (const t of ['B', 'C', 'D']) if (ok[t] && DIP.res[t] >= 220) { // equipe rica (renda ou presente) compra um pesado a mais
      const Ps = LANE.paths.filter(P => P.ta === t || P.tb === t); if (Ps.length) { LW.q.push({ at: LW.time + 5, P: pick(Ps), k: 'heavy', team: t, off: 0 }); DIP.res[t] -= 90; } }
    if (LW.n === 1) radio(TEAM.on ? 'Ondas nas pistas: cada equipe manda robôs pelas pistas dela, e as da IA também brigam entre si. J abre as alianças.' : 'Ondas nas pistas: robôs aliados saem da sua base, Ossari saem da base B. Pista azul à esquerda, vermelha no meio, verde à direita: ajude a que estiver perdendo.');
  }
  if (LW.q.length) {
    const nT = { A: 0, B: 0, C: 0, D: 0 }, cap = TEAM.on ? 22 : LW_MAX; for (const a of LW.allies) if (a.alive) nT.A++; for (const e of enemies) if (e.lane && e.alive) nT[e.lane.team]++;
    for (let i = LW.q.length - 1; i >= 0; i--) { const q = LW.q[i]; if (q.at > LW.time) continue; LW.q.splice(i, 1);
      if (nT[q.team]++ < cap) lwSpawn(q.P, q.k, q.team, q.off); }
  }
  for (const u of LW.allies) if (u.alive) lwStep(u, dt);
  for (let i = LW.allies.length - 1; i >= 0; i--) if (!LW.allies[i].alive) LW.allies.splice(i, 1);
  for (const b of LW.towers) if (b.alive) lwTowerStep(b, dt);
}

// ---- tecnologias (P210) e versões blindadas (P226): compradas com os 4 recursos da base, valem até o fim da missão. Tecla T.
const TECHS = [
  { id: 'blind', nome: 'Blindagem', desc: '+35% de vida e placas de aço visíveis no casco de todos os seus veículos', custo: { minerio: 250, energia: 60 } },
  { id: 'perf', nome: 'Munição perfurante', desc: '+25% de dano nos tiros do seu exército', custo: { minerio: 200, municao: 120 } },
  { id: 'rep', nome: 'Reparo de campo', desc: 'veículos se consertam sozinhos (1% por segundo) depois de 5 s sem levar tiro', custo: { minerio: 180, energia: 100 } },
  { id: 'ger', nome: 'Gerador reforçado', desc: '+60% de energia', custo: { minerio: 150 } },
  { id: 'min', nome: 'Mineração profunda', desc: '+50% de minério', custo: { minerio: 120, energia: 80 } },
  { id: 'torre', nome: 'Torres reforçadas', desc: '+50% de vida nas suas torres das pistas (só no MOBA)', custo: { minerio: 220, energia: 60 }, moba: true } ];
const TECH = { open: false, el: null };
const _armM = new THREE.Matrix4(), _armN = new THREE.Matrix4(), _armV = V3(), _armC = V3(), _armP = V3();
function armorPlates(v) { // P226: saias laterais e chapa inclinada na frente, em aço escuro (material já compilado: nada trava)
  const m = v.m; if (!m || v.armorG || v.cls === 'turret' || !(m.body || m.hull)) return;
  const host = m.body || m.hull, skip = new Set([m.turret, m.rotor, m.trot, m.rws, m.disc, m.blades, ...(m.wheels || [])].filter(o => o && o.isObject3D));
  host.updateMatrixWorld(true); const inv = _armM.copy(host.matrixWorld).invert(), bb = new THREE.Box3(), tb = new THREE.Box3(), air = !!(m.rotor || m.trot); let vol = 0;
  host.traverse(o => { if (!o.isMesh || !o.geometry || !o.visible) return; const mt = o.material; // só peça sólida: fachos e brilhos dos faróis ficam de fora
    if (Array.isArray(mt) || mt.transparent || mt.isMeshBasicMaterial || mt === M.lampLens || o.userData.noShadow) return;
    for (let q = o; q && q !== host; q = q.parent) if (skip.has(q)) return;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox(); tb.copy(o.geometry.boundingBox).applyMatrix4(_armN.multiplyMatrices(inv, o.matrixWorld));
    if (!air) { bb.union(tb); return; } // carro e tanque: o contorno do casco inteiro (saias por fora das rodas/esteiras)
    const z = tb.getSize(_armV), q = z.x * z.y * z.z; if (q > vol) { vol = q; bb.copy(tb); } }); // aeronave: só a maior peça, a fuselagem (asinhas e pods ficam de fora)
  if (bb.isEmpty()) return;
  const sz = bb.getSize(_armV), c = bb.getCenter(_armC), t = .14, L = sz.z * (air ? .8 : .78), H = air ? clamp(sz.y * .45, .3, 1.1) : clamp(sz.y * .3, .35, 1.2), y = air ? c.y - sz.y * .08 : bb.min.y + sz.y * .42;
  let fz = 1; const mz = (m.muzzles || []).flat(3).find(o => o && o.isObject3D); // a frente é o lado do cano
  if (mz) { mz.getWorldPosition(_armP).applyMatrix4(inv); if (_armP.z < c.z - .2) fz = -1; }
  const g = new THREE.Group();
  for (const sd of [-1, 1]) { g.add(box(t, H, L, M.dark, c.x + sd * (sz.x / 2 + t / 2), y, c.z));
    for (const k of [-1, 0, 1]) g.add(box(.07, .07, .07, M.metal, c.x + sd * (sz.x / 2 + t + .03), y + H * .28, c.z + k * L * .36)); } // rebites
  const f = box(sz.x * .74, H * .9, t, M.dark, c.x, y + H * .12, fz > 0 ? bb.max.z + t / 2 : bb.min.z - t / 2); f.rotation.x = -.38 * fz; g.add(f);
  const gm = mergeByMat(g); gm.userData.armor = true; shadowAll(gm); host.add(gm); v.armorG = gm;
}
function techArmor(v) { if (v.techArmor) return; v.techArmor = true; const hp0 = v.maxHp; v.maxHp = Math.round(v.maxHp * 1.35); if (v.alive) v.hp = Math.min(v.maxHp, v.hp + v.maxHp - hp0); armorPlates(v); }
function techBuy(id) {
  const T = TECHS.find(q => q.id === id); if (!T || !G.tech || G.tech[id] || G.state !== 'play') return false;
  if (T.moba && NET.guest) { radio('Só o dono da sala pode reforçar as torres.'); return false; }
  if (T.moba && !LW.on) { radio('Torres reforçadas só valem no MOBA.'); return false; }
  if (!canPay(T.custo)) { radio('Recursos insuficientes para ' + T.nome + ': ' + costTxt(T.custo) + '.'); sfx('alarm', .3); return false; }
  pay(T.custo); G.tech[id] = true;
  if (id === 'blind') for (const v of vehicles) if (!v.net) techArmor(v);
  if (id === 'torre') for (const b of LW.towers) if (tmB(b) === 'A') { b.maxHp *= 1.5; if (b.alive) b.hp *= 1.5; }
  radio('Tecnologia pronta: ' + T.nome + '.'); sfx('power', .5); if (TECH.open) techDraw(); drawResources(); return true;
}
function techEl() {
  if (TECH.el) return TECH.el;
  const d = document.createElement('div'); d.id = 'techPanel';
  d.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:60;width:min(640px,94vw);background:rgba(8,14,20,.95);border:1px solid #3b5b6b;border-radius:10px;padding:14px 18px 12px;color:#dfe9ee;font:14px/1.35 system-ui,sans-serif;display:none;box-shadow:0 12px 40px rgba(0,0,0,.6)';
  const stop = ev => ev.stopPropagation(); d.addEventListener('mousedown', stop); d.addEventListener('mouseup', stop);
  d.addEventListener('click', ev => { ev.stopPropagation(); const b = ev.target.closest('[data-tech]'); if (!b) return; if (b.dataset.tech === 'fechar') techToggle(false); else techBuy(b.dataset.tech); });
  document.body.appendChild(d); return TECH.el = d;
}
function techDraw() {
  const d = techEl(), r = G.res || {};
  let h = `<div style="display:flex;justify-content:space-between;align-items:baseline"><b style="font-size:16px">Tecnologias</b><span style="opacity:.75">${Object.keys(RES_NAME).map(k => RES_NAME[k] + ' ' + Math.floor(r[k] || 0)).join(' · ')} · T ou Esc fecha</span></div><table style="width:100%;border-collapse:collapse;margin-top:8px">`;
  for (const T of TECHS) { const has = G.tech && G.tech[T.id], off = T.moba && !LW.on, can = !has && !off && canPay(T.custo);
    h += `<tr style="border-top:1px solid #20323c"><td style="padding:6px 4px"><b>${T.nome}</b>${has ? ' <span style="color:#7dffa8">✔ comprada</span>' : ''}<br><small style="opacity:.75">${T.desc}</small></td>`
      + `<td style="padding:6px 0;text-align:right;white-space:nowrap"><small style="opacity:.8;margin-right:6px">${costTxt(T.custo)}</small><button data-tech="${T.id}" ${can ? '' : 'disabled'} style="padding:4px 10px;border-radius:6px;border:1px solid #4a6a7a;background:${can ? '#18303c' : '#111a20'};color:${can ? '#e6f6ff' : '#55656e'};cursor:${can ? 'pointer' : 'default'};font:12px system-ui">${has ? 'Comprada' : off ? 'Só no MOBA' : 'Comprar'}</button></td></tr>`; }
  h += `</table><div style="margin-top:8px;font-size:12px;opacity:.65">Os recursos vêm dos prédios da sua base (Mineração, Gerador, Munição, Combustível). As tecnologias valem até o fim da missão.</div><div style="text-align:right"><button data-tech="fechar" style="margin-top:6px;padding:4px 10px;border-radius:6px;border:1px solid #4a6a7a;background:#18303c;color:#e6f6ff;cursor:pointer;font:12px system-ui">Voltar ao jogo</button></div>`;
  d.innerHTML = h;
}
function techToggle(on = !TECH.open) {
  if (G.state !== 'play' || !G.res) on = false;
  if (on === TECH.open) { if (on) techDraw(); return; }
  if (on && DIP.open) dipToggle(false);
  TECH.open = on; const d = techEl(); d.style.display = on ? 'block' : 'none';
  if (on) { G.paused = true; mouse.b0 = mouse.b2 = false; G.holding = false; if (player) player.secHeld = false; if (document.exitPointerLock) document.exitPointerLock(); techDraw(); }
  else if (G.state === 'play' && $('sPause').classList.contains('hidden') && !G.guide && !DIP.open) { G.paused = false; lockPointer(); }
}

// ---- alianças (P212–P214): as equipes da IA (B, C, D) começam separadas e se aliam ou rompem conforme ajuda e ataques.
// Simpatia (−100…100) de cada equipe por cada outra: sobe com minério recebido e quando alguém mata o inimigo dela; cai a cada
// tiro que ela leva (o aliado também). A cada 6 s a IA decide: rompe com quem já não suporta, trai quando os inimigos do bloco
// estão quase no chão, alia-se entre si quando a simpatia é mútua, e propõe aliança a você ou pede ajuda (resposta no painel J).
// Quem fica forte demais vira alvo: as outras passam a gostar umas das outras e menos dele. A aliança é um bloco.
const DIP = { att: {}, res: {}, t: 0, tick: 0, n: 0, ask: null, lastAsk: {}, open: false, el: null, log: [] };
function dipReset() {
  for (const a of TEAM.ids) { DIP.att[a] = {}; for (const b of TEAM.ids) DIP.att[a][b] = a === b || a === 'A' ? 0 : rand(-8, 8); DIP.res[a] = 150; DIP.lastAsk[a] = -99; }
  DIP.att.B.D += -25; DIP.att.D.B += -25; // Dissidentes são Ossari rebeldes: começam brigados com o império (B)
  DIP.att.B.A += -10; DIP.att.D.A += 6; DIP.att.C.A += 3; // Ossari odeiam você; os rebeldes querem ajuda; os mercenários querem pagamento
  DIP.base = JSON.parse(JSON.stringify(DIP.att)); // o jeito de cada equipe: com o tempo a simpatia volta para cá (presentes e ataques vão sendo esquecidos)
  TEAM.grp = { A: 0, B: 1, C: 2, D: 3 }; DIP.t = DIP.tick = DIP.n = 0; DIP.ask = null; DIP.log.length = 0; DIP.opened = false;
}
function dipFeel(t, of, d) { if (!TEAM.on || !t || !of || t === of || t === 'A' || !DIP.att[t]) return; DIP.att[t][of] = clamp(DIP.att[t][of] + d, -100, 100); }
function dipHit(atk, vic, dmg, auto) { // apanhar azeda (até de aliado); a briga automática das pistas pesa 10% e não conta contra você
  if (!atk || !vic || atk === vic || (auto && atk === 'A')) return; dipFeel(vic, atk, -Math.min(5, dmg * .04) * (auto ? .1 : 1)); }
function dipKill(killer, dead) { // o inimigo do meu inimigo: quem está em guerra com a equipe abatida gosta um pouco de quem abateu
  if (!TEAM.on || !killer || !dead || killer === dead) return; if (killer !== 'A') DIP.res[killer] = Math.min(900, DIP.res[killer] + 4);
  for (const t of TEAM.ids) if (t !== killer && t !== dead && hostile(t, dead)) dipFeel(t, killer, .5);
}
const dipMates = t => TEAM.ids.filter(x => x !== t && !hostile(t, x));
const dipLastFoe = t => !TEAM.ids.some(x => x !== 'A' && x !== t && hostile('A', x) && dipAlive(x)); // t é a última equipe viva contra você
const dipAlive = t => t === 'A' ? baseIntegrity() > .03 : !!baseOf(t) && teamIntegrity(t) > .03;
function dipPower(t) { let u = 0; if (t === 'A') { for (const a of LW.allies) if (a.alive) u++; if (player && player.alive) u += 6; } else for (const e of enemies) if (e.alive && e.lane && e.lane.team === t) u++;
  return teamIntegrity(t) * 100 + u * 2; }
function dipSay(txt) { radio(txt); DIP.log.unshift(txt); if (DIP.log.length > 5) DIP.log.pop(); if (DIP.open) dipDraw(); }
function dipSync() { // a aliança mudou: mira, radar e IA de apoio passam a tratar cada um pelo lado certo
  for (const e of enemies) if (e.lane || e.team) e.hostile = hostile('A', tmE(e));
  if (G.lock && G.lock.hostile === false) { G.lock = null; G.locked = false; G.lockP = 0; }
  if (G.autoTgt && G.autoTgt.hostile === false) { G.autoAim = false; G.autoTgt = null; }
  if (DIP.open) dipDraw();
}
function dipLeave(t) { const used = new Set(Object.values(TEAM.grp)); let g = 0; while (used.has(g)) g++; TEAM.grp[t] = g; dipSync(); }
function dipJoinA(t) { // t passa para o seu bloco (deixa o bloco antigo, que não gosta)
  const old = dipMates(t); for (const u of old) dipFeel(u, t, -25);
  TEAM.grp[t] = TEAM.grp.A; dipFeel(t, 'A', 10); if (DIP.ask && DIP.ask.t === t) DIP.ask = null; dipSync();
  dipSay('Aliança fechada com os ' + TEAM.nome[t] + '!' + (old.length ? ' Eles deixaram os ' + old.map(u => TEAM.nome[u]).join(' e os ') + '.' : '')); sfx('power', .6);
}
function updateDiplomacy(dt) {
  if (!TEAM.on || G.state !== 'play') return;
  DIP.t += dt; DIP.tick -= dt; if (DIP.tick > 0) return; DIP.tick = 1;
  for (const t of TEAM.ids) { if (t === 'A') continue; if (dipAlive(t)) DIP.res[t] = clamp(DIP.res[t] + 2.6 * teamIntegrity(t) - 1.8, 0, 900); // renda da base menos a manutenção
    for (const u of TEAM.ids) if (u !== t) { const b0 = DIP.base[t][u]; DIP.att[t][u] = b0 + (DIP.att[t][u] - b0) * .985 + (hostile(t, u) ? 0 : .25); } } // volta devagar ao jeito da equipe; paz entre aliados soma
  if (DIP.ask && G.time > DIP.ask.until) { const a = DIP.ask; DIP.ask = null; dipFeel(a.t, 'A', a.type === 'pedido' ? -18 : -8); dipSay('Os ' + TEAM.nome[a.t] + ' ficaram sem resposta' + (a.type === 'pedido' ? ' ao pedido de ajuda.' : ' à proposta.')); }
  if (++DIP.n % 6) { if (DIP.open) dipDraw(); return; } // decisões a cada 6 s
  const live = TEAM.ids.filter(dipAlive), pw = {}; for (const t of live) pw[t] = dipPower(t);
  if (live.length > 2) { const lead = live.reduce((w, t) => pw[t] > pw[w] ? t : w), rest = live.filter(t => t !== lead), avg = rest.reduce((q, t) => q + pw[t], 0) / rest.length;
    if (pw[lead] > 1.5 * avg) for (const t of rest) { dipFeel(t, lead, -4); for (const u of rest) if (u !== t) dipFeel(t, u, 3); } } // forte demais vira alvo de todos
  for (const t of live) { if (t === 'A') continue; const mates = dipMates(t).filter(dipAlive);
    const bad = mates.find(u => DIP.att[t][u] < -20);
    if (bad) { dipLeave(t); dipSay('Os ' + TEAM.nome[t] + ' romperam com ' + (bad === 'A' ? 'você!' : 'os ' + TEAM.nome[bad] + '!')); sfx('alarm', .4); continue; }
    const foes = live.filter(u => hostile(t, u));
    if (mates.length && foes.length && foes.every(u => pw[u] < 25) && mates.every(u => pw[t] >= pw[u]) && Math.random() < .35) { // traição: o inimigo comum quase caiu e ela é a mais forte do bloco
      for (const u of mates) dipFeel(t, u, -30); dipLeave(t); dipSay('Traição! Os ' + TEAM.nome[t] + ' abandonaram a aliança.'); sfx('alarm', .5); } }
  for (const t of live) for (const u of live) { if (t >= u || t === 'A' || u === 'A' || !hostile(t, u)) continue; // aliança entre equipes da IA (sem você no meio)
    const bt = [t, ...dipMates(t)], bu = [u, ...dipMates(u)]; if (bt.includes('A') || bu.includes('A')) continue;
    if (bt.every(x => bu.every(y => DIP.att[x][y] > 25 && DIP.att[y][x] > 25))) { for (const x of bt) TEAM.grp[x] = TEAM.grp[u]; dipSync(); dipSay('Os ' + TEAM.nome[t] + ' e os ' + TEAM.nome[u] + ' se aliaram!'); } }
  if (!DIP.ask && !DIP.opened && DIP.t > 45) { DIP.opened = true; // abertura: a equipe que mais gosta de você propõe a primeira aliança (mostra o sistema logo no começo)
    const t = live.filter(x => x !== 'A' && hostile('A', x) && DIP.att[x].A >= 5 && !dipLastFoe(x)).sort((a, b) => DIP.att[b].A - DIP.att[a].A)[0];
    if (t) { const foe = live.filter(x => x !== 'A' && x !== t && hostile(t, x)).sort((a, b) => DIP.att[t][a] - DIP.att[t][b])[0];
      DIP.lastAsk[t] = G.time; DIP.ask = { type: 'alianca', t, until: G.time + 25 }; dipSay('Os ' + TEAM.nome[t] + ' propõem aliança' + (foe ? ' contra os ' + TEAM.nome[foe] : '') + '. Aperte J para responder.'); sfx('beep', .5); } }
  if (!DIP.ask) { const t = live.find(x => x !== 'A' && hostile('A', x) && DIP.att[x].A > 30 && !dipLastFoe(x) && G.time - DIP.lastAsk[x] > 40);
    if (t) { DIP.lastAsk[t] = G.time; DIP.ask = { type: 'alianca', t, until: G.time + 20 }; dipSay('Os ' + TEAM.nome[t] + ' propõem aliança. Aperte J para responder.'); sfx('beep', .5); }
    else { const t2 = live.find(x => x !== 'A' && !hostile('A', x) && DIP.res[x] < 60 && G.time - DIP.lastAsk[x] > 70);
      if (t2) { DIP.lastAsk[t2] = G.time; DIP.ask = { type: 'pedido', t: t2, amt: 100, until: G.time + 20 }; dipSay('Os ' + TEAM.nome[t2] + ' pedem 100 de minério para manter a aliança. Aperte J.'); sfx('beep', .5); } } }
  if (DIP.open) dipDraw();
}
function dipAct(kind, t) { // botões do painel J (os testes chamam direto)
  if (!TEAM.on) return;
  const a = DIP.ask;
  if (kind === 'aceitar' && a) { DIP.ask = null; if (a.type === 'alianca') { if (dipLastFoe(a.t)) dipSay('Tarde demais: os ' + TEAM.nome[a.t] + ' já são a última equipe contra você.'); else dipJoinA(a.t); } else dipAct('enviar', a.t); return; }
  if (kind === 'recusar' && a) { DIP.ask = null; dipFeel(a.t, 'A', a.type === 'pedido' ? -15 : -6); dipSay('Você recusou o pedido dos ' + TEAM.nome[a.t] + '.'); return; }
  if (!t || t === 'A' || !DIP.att[t]) return;
  if (kind === 'propor') { if (!hostile('A', t)) return;
    if (dipLastFoe(t)) { dipSay('Os ' + TEAM.nome[t] + ' recusaram: se aliar agora deixaria todo mundo do mesmo lado. Alguém tem que cair.'); return; }
    if (DIP.att[t].A >= 15) dipJoinA(t); else { dipFeel(t, 'A', -2); dipSay('Os ' + TEAM.nome[t] + ' recusaram: ainda não confiam em você (simpatia ' + Math.round(DIP.att[t].A) + '; precisa de 15).'); } }
  else if (kind === 'enviar') { const c = { minerio: 100 }; if (!G.res || !canPay(c)) { dipSay('Minério insuficiente: precisa de 100.'); return; }
    pay(c); DIP.res[t] = Math.min(900, DIP.res[t] + 100); dipFeel(t, 'A', t === 'C' ? 26 : 18); if (a && a.type === 'pedido' && a.t === t) DIP.ask = null; dipSay('Você mandou 100 de minério aos ' + TEAM.nome[t] + '.'); }
  else if (kind === 'romper') { if (hostile('A', t)) return; for (const u of dipMates('A')) if (u !== t) dipFeel(u, 'A', -12); dipLeave(t); dipFeel(t, 'A', -45); dipSay('Você rompeu com os ' + TEAM.nome[t] + '.'); }
  if (DIP.open) dipDraw();
}
const dipMood = v => v > 30 ? 'gosta de você' : v > 10 ? 'simpatia' : v < -30 ? 'odeia você' : v < -10 ? 'desconfia' : 'neutro';
function dipEl() {
  if (DIP.el) return DIP.el;
  const d = document.createElement('div'); d.id = 'dipPanel';
  d.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:60;width:min(660px,94vw);background:rgba(8,14,20,.95);border:1px solid #3b5b6b;border-radius:10px;padding:14px 18px 12px;color:#dfe9ee;font:14px/1.35 system-ui,sans-serif;display:none;box-shadow:0 12px 40px rgba(0,0,0,.6)';
  const stop = ev => ev.stopPropagation(); d.addEventListener('mousedown', stop); d.addEventListener('mouseup', stop);
  d.addEventListener('click', ev => { ev.stopPropagation(); const b = ev.target.closest('[data-dip]'); if (!b) return; if (b.dataset.dip === 'fechar') dipToggle(false); else dipAct(b.dataset.dip, b.dataset.t); });
  document.body.appendChild(d); return DIP.el = d;
}
function dipDraw() {
  const d = dipEl(), mine = G.res ? Math.floor(G.res.minerio) : 0, a = DIP.ask;
  const btn = (k, t, txt, on = true) => `<button data-dip="${k}" data-t="${t || ''}" ${on ? '' : 'disabled'} style="margin:2px 4px 2px 0;padding:4px 9px;border-radius:6px;border:1px solid #4a6a7a;background:${on ? '#18303c' : '#111a20'};color:${on ? '#e6f6ff' : '#55656e'};cursor:${on ? 'pointer' : 'default'};font:12px system-ui">${txt}</button>`;
  let h = `<div style="display:flex;justify-content:space-between;align-items:baseline"><b style="font-size:16px">Alianças</b><span style="opacity:.75">Seu minério: ${mine} · J ou Esc fecha</span></div>`;
  if (a) h += `<div style="margin:8px 0;padding:8px;border-radius:8px;background:#2a2410;border:1px solid #7a6420"><b style="color:${TEAM.hex[a.t]}">${TEAM.nome[a.t]}</b> ${a.type === 'alianca' ? 'propõem aliança.' : 'pedem ' + a.amt + ' de minério para manter a aliança.'} (${Math.max(0, Math.ceil(a.until - G.time))} s)<br>${btn('aceitar', a.t, 'Aceitar', a.type === 'alianca' || mine >= a.amt)}${btn('recusar', a.t, 'Recusar')}</div>`;
  h += '<table style="width:100%;border-collapse:collapse;margin-top:6px">';
  for (const t of TEAM.ids) { if (t === 'A') continue; const ally = !hostile('A', t), alive = dipAlive(t), v = DIP.att[t].A, mates = dipMates(t).filter(x => x !== 'A');
    h += `<tr style="border-top:1px solid #20323c"><td style="padding:6px 4px;white-space:nowrap"><span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${TEAM.hex[t]};margin-right:6px"></span><b>${TEAM.nome[t]}</b> (${t})</td>`
      + `<td style="padding:6px 4px">${alive ? (ally ? '<span style="color:#7dffa8">aliados</span>' : '<span style="color:#ff8a7a">inimigos</span>') : '<span style="opacity:.5">base destruída</span>'}<br><small style="opacity:.75">base ${Math.round(teamIntegrity(t) * 100)}% · ${dipMood(v)} (${Math.round(v)})${mates.length ? ' · aliados dos ' + mates.map(x => TEAM.nome[x]).join(', ') : ''}</small></td>`
      + `<td style="padding:6px 0;text-align:right;white-space:nowrap">${ally ? btn('romper', t, 'Romper', alive) : btn('propor', t, 'Propor aliança', alive)}${btn('enviar', t, 'Mandar 100 ⛏', alive && mine >= 100)}</td></tr>`; }
  h += '</table>';
  if (DIP.log.length) h += `<div style="margin-top:8px;opacity:.8;font-size:12px">${DIP.log.slice(0, 4).map(q => '• ' + q).join('<br>')}</div>`;
  h += `<div style="margin-top:8px;font-size:12px;opacity:.65">Ajudar (minério, matar o inimigo deles) aumenta a simpatia; atirar neles diminui. Quem fica forte demais vira alvo de todos.</div><div style="text-align:right">${btn('fechar', '', 'Voltar ao jogo')}</div>`;
  d.innerHTML = h;
}
function dipToggle(on = !DIP.open) {
  if (!TEAM.on || G.state !== 'play') on = false;
  if (on === DIP.open) { if (on) dipDraw(); return; }
  if (on && TECH.open) techToggle(false);
  DIP.open = on; const d = dipEl(); d.style.display = on ? 'block' : 'none';
  if (on) { G.paused = true; mouse.b0 = mouse.b2 = false; G.holding = false; if (player) player.secHeld = false; if (document.exitPointerLock) document.exitPointerLock(); dipDraw(); }
  else if (G.state === 'play' && $('sPause').classList.contains('hidden') && !G.guide && !TECH.open) { G.paused = false; lockPointer(); }
}

// ============================================================ base
// resistência do material: >1 aguenta mais (concreto armado), <1 cede fácil (madeira/tijolo)
const RES = { 'Centro de comando': 3, 'Hangar': 1.6, 'Gerador': 1.4, 'Radar': 1.1, 'Combustível': .7, 'Munição': 1.2, 'Mineração': 1.4, 'Casa': .3 };
const bY = b => b.baseY ?? region.baseH;
function addBuilding(name, x, z, hp, radius, height, build, opt = {}) {
  const g = build(); const y = opt.y ?? region.baseH;
  g.position.set(x, y, z); shadowAll(g); world.add(g);
  const blob = mesh(new THREE.PlaneGeometry(1, 1), M.blob, x, y + .12, z); blob.rotation.x = -Math.PI / 2; blob.scale.set(radius * 2.9, radius * 2.9, 1); blob.renderOrder = 1; world.add(blob);
  const b = { name, mesh: g, blob, pos: V3(x, y + height * .5, z), vel: V3(), radius, height, hp, maxHp: hp, alive: true, isBuilding: true, baseY: y, res: opt.res ?? RES[name] ?? 1, civil: !!opt.civil, team: opt.team || 'A' };
  buildings.push(b); prepBuilding(b); return b;
}
const PADS = { corisco: [-38, 20, Math.PI * .5], turret: [0, 0, 0], tank: [-38, 34, Math.PI * .5], heli: [28, 24, -Math.PI * .1], hover: [-38, -4, Math.PI * .5], bigfoot: [-38, 8, Math.PI * .5], heavy: [-38, 46, Math.PI * .5], aadrone: [0, 0, 0], jet: [40, -30, -Math.PI * .7], drone: [14, 40, 0], saucer: [0, 58, Math.PI] };
// vila de casas civis na rota do tanque: madeira e tijolo (resistência 0,3) — cedem fácil num atropelamento
const HOUSE_MATS = ['#c9b08a', '#b98a6a', '#d8cfbf', '#a9b8a0'].map(c => new THREE.MeshStandardMaterial({ color: c, roughness: .9 }));
const ROOF_MAT = new THREE.MeshStandardMaterial({ color: '#7a3a2a', roughness: .8 });
function buildVillage(R) {
  const spots = [[10, 182, .2], [34, 170, -.4], [-6, 206, .9], [52, 214, .1], [26, 236, -.8], [74, 190, 1.3], [-18, 178, -.2]];
  for (const [x, z, rot] of spots) {
    const gy = heightAt(x, z) - .3;
    // limpa árvores/pedras do terreno da casa (sem efeitos)
    envQuery(x, z, 7, o => { if (o.prop || !o.alive) return; o.alive = false; for (const [m, i] of o.parts) { m.setMatrixAt(i, ZERO); m.instanceMatrix.needsUpdate = true; } });
    const w = rand(7, 9), d = rand(6, 7.5), h = 3.6, mat = pick(HOUSE_MATS);
    const b = addBuilding('Casa', x, z, 140, Math.max(w, d) * .55, h + 2.4, () => {
      const g = new THREE.Group();
      g.add(box(w, h, d, mat, 0, h / 2, 0));
      const roof = mesh(new THREE.ConeGeometry(Math.hypot(w, d) * .55, 2.6, 4), ROOF_MAT, 0, h + 1.3, 0); roof.rotation.y = Math.PI / 4; roof.scale.set(w / Math.hypot(w, d) * 1.414, 1, d / Math.hypot(w, d) * 1.414); g.add(roof);
      g.add(box(1.1, 2, .15, M.dark, 0, 1, d / 2 + .05));                    // porta
      for (const s of [-1, 1]) g.add(box(1.2, 1, .12, M.glass, s * w * .3, 2.2, d / 2 + .05)); // janelas
      g.rotation.y = rot; return g;
    }, { y: gy, civil: true, res: .3 });
    const L = []; wallSeg(L, -w / 2 + .3, 0, w / 2 - .3, 0, h - .3, 1.2); wallSeg(L, 0, -d / 2 + .3, 0, 0, h - .3, 1); // 3 cômodos
    addRooms(b, L);
  }
}


// ===================== DESGASTE DO CHÃO (calculado pelo uso, permanente por fase) =====================
// Mapa de 512×512 texels cobrindo 1024 m × 1024 m em volta da base (2 m por texel), canais:
//  R = trilha (terra batida): cresce onde veículos de chão passam, proporcional ao peso e à velocidade; o pedregulho
//      e a grama vão virando terra clara e compactada, com borda em degradê (o filtro linear + carimbo suave).
//  G = queimado/cratera: explosões, naves caindo e tiros pesados escurecem e marcam o chão.
// Fica salvo no navegador por fase: o que acontece numa partida continua lá na próxima.
const WEAR = { N: 512, EXT: 1024, data: null, tex: null, dirty: false, upT: 0, saveT: 0, key: '' };
WEAR.data = new Uint8Array(WEAR.N * WEAR.N * 2); WEAR.acc = new Float32Array(WEAR.N * WEAR.N * 2); // acumulador fino (o desgaste cresce aos poucos)
WEAR.tex = new THREE.DataTexture(WEAR.data, WEAR.N, WEAR.N, THREE.RGFormat, THREE.UnsignedByteType);
WEAR.tex.magFilter = WEAR.tex.minFilter = THREE.LinearFilter; WEAR.tex.needsUpdate = true;
const WEAR_U = { value: WEAR.tex };
setTimeout(() => wearMigrate(), 0); // na carga da página: libera logo o espaço dos mapas antigos
function wearStamp(x, z, r, amt, ch = 0) {
  if (G.state !== 'play') return; // menu, tela de resultado e aquecimento (warmFx) não marcam o chão da fase
  const N = WEAR.N, k = N / WEAR.EXT, cx = (x + WEAR.EXT / 2) * k, cz = (z + WEAR.EXT / 2) * k, rr = Math.max(.8, r * k);
  const x0 = Math.max(0, Math.floor(cx - rr)), x1 = Math.min(N - 1, Math.ceil(cx + rr)), z0 = Math.max(0, Math.floor(cz - rr)), z1 = Math.min(N - 1, Math.ceil(cz + rr));
  if (x0 > x1 || z0 > z1) return;
  for (let j = z0; j <= z1; j++) for (let i = x0; i <= x1; i++) {
    const d = Math.hypot(i - cx, j - cz) / rr; if (d >= 1) continue;
    const f = (1 - d * d) * (1 - d * d), q = (j * N + i) * 2 + ch;           // queda suave = degradê nas bordas
    const A = WEAR.acc; A[q] = Math.min(255, A[q] + amt * f * (1 - A[q] / 300)); WEAR.data[q] = A[q]; // satura devagar
  }
  WEAR.dirty = true;
}
function wearLoad(id) {
  wearMigrate();
  WEAR.key = 'ch_wear_' + id; WEAR.data.fill(0); WEAR.acc.fill(0);
  try { const t = localStorage.getItem(WEAR.key);
    if (t && t.startsWith('z1:')) wearUnpack(atob(t.slice(3)), WEAR.data);
    else if (t) { const b = atob(t); const n = Math.min(b.length, WEAR.data.length); for (let i = 0; i < n; i++) WEAR.data[i] = b.charCodeAt(i); }
    WEAR.acc.set(WEAR.data); } catch (e) { }
  WEAR.tex.needsUpdate = true;
}
// Gravação compacta: o mapa é quase todo zero, então cada sequência de zeros vira [0, tamanho]; fase sem marca não ocupa espaço.
// (o endereço do site é dividido com os outros apps do GitHub Pages: o desgaste não pode encher o armazenamento do navegador)
function wearPack(D) { // canal por canal (todo o R, depois todo o G): a trilha só pinta o R e vira uma sequência contínua
  const B = WEAR.pack ||= new Uint8Array(D.length * 2 + 16), H = D.length >> 1, at = k => D[k < H ? k * 2 : (k - H) * 2 + 1]; let o = 0;
  for (let k = 0; k < D.length;) {
    const c = at(k); if (c) { B[o++] = c; k++; continue; }
    let n = 0; while (k < D.length && !at(k)) { n++; k++; }
    B[o++] = 0; while (n >= 128) { B[o++] = (n & 127) | 128; n = Math.floor(n / 128); } B[o++] = n;
  }
  let s = ''; for (let i = 0; i < o; i += 8192) s += String.fromCharCode.apply(null, B.subarray(i, Math.min(o, i + 8192)));
  return s;
}
function wearUnpack(s, D) {
  const H = D.length >> 1;
  for (let i = 0, k = 0; i < s.length && k < D.length;) {
    const c = s.charCodeAt(i++); if (c) { D[k < H ? k * 2 : (k - H) * 2 + 1] = c; k++; continue; }
    let n = 0, m = 1, b; do { b = s.charCodeAt(i++); n += (b & 127) * m; m *= 128; } while ((b & 128) && i < s.length);
    k += n;
  }
}
function wearMigrate() { // mapas no formato antigo (0,7 MB cada) viram compactos e mapas vazios saem; roda na carga e a cada fase (uma aba antiga aberta ainda pode gravar no formato velho)
  try { const tmp = new Uint8Array(WEAR.data.length);
    for (const k of Object.keys(localStorage)) { if (!k.startsWith('ch_wear_')) continue; const t = localStorage.getItem(k); if (!t || t.startsWith('z1:')) continue;
      try { const b = atob(t), n = Math.min(b.length, tmp.length); let any = false; tmp.fill(0); for (let i = 0; i < n; i++) if ((tmp[i] = b.charCodeAt(i))) any = true;
        if (any) localStorage.setItem(k, 'z1:' + btoa(wearPack(tmp))); else localStorage.removeItem(k); } catch (e) { try { localStorage.removeItem(k); } catch (e2) { } } } } catch (e) { }
}
function wearSave() {
  if (!WEAR.key) return;
  try {
    const D = WEAR.data; let any = false; for (let i = 0; i < D.length; i++) if (D[i]) { any = true; break; }
    if (!any) { localStorage.removeItem(WEAR.key); return; }
    const t = 'z1:' + btoa(wearPack(D));
    try { localStorage.setItem(WEAR.key, t); }
    catch (e) { for (const k of Object.keys(localStorage)) if (k.startsWith('ch_wear_') && k !== WEAR.key) localStorage.removeItem(k); localStorage.setItem(WEAR.key, t); } // cheio: sai o desgaste das outras fases
  } catch (e) { }
}
function updateWear(dt) {
  const tread = (v, r, w) => { const sp = Math.abs(v.speed ?? (v.vel ? Math.hypot(v.vel.x, v.vel.z) : 0)); if (sp < .8) return;
    let sx, sz; // duas trilhas (rodas/esteiras) separadas pela largura; inimigos não têm yaw: o lado sai da velocidade
    if (v.yaw !== undefined) { sx = Math.cos(v.yaw); sz = -Math.sin(v.yaw); } else { const h = v.vel ? Math.hypot(v.vel.x, v.vel.z) : 0; if (h > .1) { sx = v.vel.z / h; sz = -v.vel.x / h; } else { const y = v.mesh ? v.mesh.rotation.y : 0; sx = Math.cos(y); sz = -Math.sin(y); } }
    for (const s of [-1, 1]) wearStamp(v.pos.x + sx * s * r * .55, v.pos.z + sz * s * r * .55, r * .5, 4 * w * Math.min(sp, 25) * dt, 0); };
  for (const v of vehicles) if (v.alive && v.cls === 'tank' && v.pos.y - heightAt(v.pos.x, v.pos.z) < 3) tread(v, v.radius, (v.def.tune && v.def.tune.hover ? .25 : 1) * Math.sqrt((v.def.mass || 20000) / 20000) * 1.6);
  for (const e of enemies) if (e.alive && !e.dying && !e.def.air && e.vel) tread(e, e.radius, Math.sqrt((e.def.mass || 20000) / 20000) * 1.2);
  WEAR.upT -= dt; if (WEAR.dirty && WEAR.upT <= 0) { WEAR.upT = .4; WEAR.dirty = false; WEAR.tex.needsUpdate = true; }
  WEAR.saveT -= dt; if (WEAR.saveT <= 0) { WEAR.saveT = 10; wearSave(); }
}
// injeta o desgaste num material de chão (terreno e piso da base)
function injectWear(sh, concrete) {
  sh.uniforms.uWear = WEAR_U;
  sh.vertexShader = 'varying vec2 vWearUv;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n vWearUv = (modelMatrix * vec4(transformed, 1.0)).xz / ' + WEAR.EXT.toFixed(1) + ' + .5;');
  sh.fragmentShader = 'uniform sampler2D uWear; varying vec2 vWearUv;\n' + sh.fragmentShader.replace('#include <alphamap_fragment>', `#include <alphamap_fragment>
    { vec2 wv = texture2D(uWear, vWearUv).rg * step(abs(vWearUv.x - .5), .5) * step(abs(vWearUv.y - .5), .5); float tr = smoothstep(.02, .7, wv.r), bu = smoothstep(.02, .8, wv.g);
      vec3 dirt = vec3(.50, .40, .29) * (${concrete ? '1.15' : '.95'} + .25 * fract(sin(dot(floor(vWearUv * 4096.0), vec2(12.9898, 78.233))) * 43758.5));
      diffuseColor.rgb = mix(diffuseColor.rgb, mix(diffuseColor.rgb, dirt, .85), tr * ${concrete ? '.55' : '.8'});
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(.18, .16, .15), bu * .85); }`);
}
// ESTACIONAMENTOS em frente aos 2 hangares (vagas pintadas com as unidades iniciais) e ESTRADAS guiando até as saídas
// trilha de TERRA BATIDA (estilo Mad Max): marcas de uso, sulcos de pneu, pedrinhas; bordas se desfazem no chão (sem tinta)
const ROAD_TEX = canvasTex(256, (g, s) => {
  const im = g.createImageData(s, s);
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    const u = x / s, edge = Math.min(u, 1 - u) * 2;                                   // 0 na borda, 1 no meio
    const rut = Math.exp(-Math.pow((u - .3) / .06, 2)) + Math.exp(-Math.pow((u - .7) / .06, 2)); // dois sulcos de pneu
    const n = Math.random(), tread = (Math.sin(y / s * TAU * 24 + (u > .5 ? 1.3 : 0)) > .55 ? 1 : 0) * rut;
    const v = 118 + n * 34 - rut * 34 - tread * 14 + (n > .985 ? 50 : 0);                 // terra clara, sulcos escuros, pedrinhas
    const q = (y * s + x) * 4; im.data[q] = v * 1.0; im.data[q + 1] = v * .86; im.data[q + 2] = v * .66;
    im.data[q + 3] = 255 * Math.min(1, Math.max(0, (edge - .05 + (n - .5) * .35) * 2.2)) * .92; }
  g.putImageData(im, 0, 0);
});
ROAD_TEX.wrapS = ROAD_TEX.wrapT = THREE.RepeatWrapping;
const ROAD_MAT = new THREE.MeshStandardMaterial({ map: ROAD_TEX, roughness: 1, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }); ROAD_MAT.userData.shared = true;
const LOT_MAT = new THREE.MeshStandardMaterial({ map: canvasTex(256, (g, s) => { noiseFill(g, s, 40, 56); g.strokeStyle = '#e8e2c8'; g.lineWidth = 6; g.strokeRect(10, 10, s - 20, s - 20);
  g.beginPath(); g.moveTo(10, s / 2); g.lineTo(s - 10, s / 2); g.stroke(); g.fillStyle = '#e0b42a'; for (let i = 0; i < 6; i++) g.fillRect(s - 40, 22 + i * 40, 22, 12); }), roughness: .85, polygonOffset: true, polygonOffsetFactor: -2 });
LOT_MAT.userData.shared = true;
function roadRibbon(pts, w, y0) { // fita que segue o chão (dentro da base: piso; fora: relevo)
  const curve = new THREE.CatmullRomCurve3(pts.map(p => V3(p[0], 0, p[1]))), L = curve.getLength(), N = Math.max(8, Math.ceil(L / 3));
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= N; i++) { const t = i / N, p = curve.getPointAt(t), tg = curve.getTangentAt(t), nx = -tg.z, nz = tg.x;
    for (const sd of [-1, 1]) { const x = p.x + nx * w / 2 * sd, z = p.z + nz * w / 2 * sd, r = Math.hypot(x, z); pos.push(x, Math.max(heightAt(x, z), r < 112 ? y0 : -1e9) + .14, z); uv.push(sd < 0 ? 0 : 1, t * L / 10); }
    if (i) { const a = (i - 1) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  const m = new THREE.Mesh(g, ROAD_MAT); m.receiveShadow = true; return m;
}
function buildLotsAndRoads(y, root = world) {
  const ex = a => [Math.cos(a) * 132, Math.sin(a) * 132];
  for (const hz of [2, 40]) { // estacionamento de 2 vagas na frente de cada hangar
    const lot = mesh(new THREE.PlaneGeometry(16, 26), LOT_MAT, -40, y + .12, hz); lot.rotation.x = -Math.PI / 2; lot.receiveShadow = true; root.add(lot);
    for (const s of [-1, 1]) root.add(box(.4, .5, .4, M.glowO, -32.2, y + .35, hz + s * 12.6)); // balizas nos cantos
  }
  const roads = [
    [[-31, 2], [-48, -16], [-78, -38], ex(3.6)],          // hangar 1 → saída oeste
    [[-31, 40], [-38, 64], [-48, 86], ex(2.05)],          // hangar 2 → saída norte
    [[-31, 2], [-31, 40]],                                // liga os dois estacionamentos
    [[-31, 2], [-8, -13], [22, -7], [42, 1], [84, 7], ex(.45)], // → saída leste (desvia da torre, do heliponto e dos tanques)
    [[-31, 2], [-14, -22], [20, -48], [46, -82], ex(5.1)] // → saída sul
  ];
  // (estradas desenhadas removidas: as trilhas agora nascem do uso — ver DESGASTE DO CHÃO)
}
const BASE_FLOOR = { fm: null, dm: null }; // piso da base A, reaproveitado na base B (o alfa em manchas custa caro para gerar)
// T (MOBA): base espelhada — centro (x, z), giro (rot, no sentido dos ângulos das saídas) e time ('B'). Sem T: a base A, na origem.
// O visual vai num grupo girado (coordenadas locais iguais às da base A); prédios, barricadas, caixas e caminhões vão em
// coordenadas do mundo (colisão, dano e efeitos usam a posição deles).
function buildBase(R, T = null) {
  const y = R.baseH, B = !!T;
  const root = B ? new THREE.Group() : world; if (B) { root.position.set(T.x, 0, T.z); root.rotation.y = -T.rot; world.add(root); T.root = root; }
  const cR = B ? Math.cos(T.rot) : 1, sR = B ? Math.sin(T.rot) : 0, W = (x, z) => B ? [T.x + x * cR - z * sR, T.z + x * sR + z * cR] : [x, z];
  const AB = (name, x, z, hp, radius, height, build) => { const [wx, wz] = W(x, z);
    return addBuilding(name, wx, wz, hp, radius, height, () => { const g = build(); if (B) g.rotation.y -= T.rot; return g; }, B ? { team: T.team } : {}); };
  // piso da base sem círculo: um disco só, com alfa em MANCHAS (ruído fractal). O concreto é inteiro perto dos prédios,
  // vai rachando em placas e ilhas no meio do caminho e some no relevo de pedregulhos brilhantes antes das barricadas.
  let ground;
  if (B && BASE_FLOOR.fm) { ground = mesh(new THREE.CircleGeometry(118, 96), BASE_FLOOR.fm, 0, y + .06, 0); ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true;
    const dust = mesh(new THREE.CircleGeometry(120, 96), BASE_FLOOR.dm, 0, y + .04, 0); dust.rotation.x = -Math.PI / 2; dust.scale.setScalar(1.04); dust.receiveShadow = true; root.add(dust);
    ground.userData.lodKeep = dust.userData.lodKeep = true; }
  else { const S2 = 1024, c = document.createElement('canvas'); c.width = c.height = S2; const g2 = c.getContext('2d'), im = g2.createImageData(S2, S2);
    const P = new Float32Array(64 * 64).map(() => Math.random());
    const vn = (x, z) => { const xi = Math.floor(x), zi = Math.floor(z), fx = x - xi, fz = z - zi, a = (i, j) => P[((zi + j) & 63) * 64 + ((xi + i) & 63)];
      const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz); return (a(0, 0) * (1 - sx) + a(1, 0) * sx) * (1 - sz) + (a(0, 1) * (1 - sx) + a(1, 1) * sx) * sz; };
    const fbm = (x, z) => vn(x, z) * .5 + vn(x * 2.1, z * 2.1) * .27 + vn(x * 4.3, z * 4.3) * .15 + vn(x * 9.1, z * 9.1) * .08;
    for (let yy = 0; yy < S2; yy++) for (let xx = 0; xx < S2; xx++) { const wx = (xx / S2 * 2 - 1) * 118, wz = (yy / S2 * 2 - 1) * 118, r = Math.hypot(wx, wz);
      const n = fbm(wx / 22 + 50, wz / 22 + 50), crack = Math.abs(vn(wx / 6 + 9, wz / 6 + 3) - .5);
      // concreto inteiro até ~78 m (nenhuma pedra dentro da base); depois DEGRADÊ suave até sumir no pedregulho (~114 m)
      let a = 1 - smooth(78, 114, r + (n - .5) * 14); a = clamp(a * (.92 + n * .16), 0, 1);
      const q = (yy * S2 + xx) * 4; im.data[q] = im.data[q + 1] = im.data[q + 2] = 255 * clamp(a, 0, 1); im.data[q + 3] = 255; }
    g2.putImageData(im, 0, 0); const am = new THREE.CanvasTexture(c);
    const fm = M.base.clone(); fm.alphaMap = am; fm.transparent = true; fm.depthWrite = false; fm.userData.shared = true; { const prev = fm.onBeforeCompile; fm.onBeforeCompile = (sh, r) => { prev && prev.call(fm, sh, r); injectWear(sh, true); }; fm.customProgramCacheKey = () => 'wearC'; } // transparência real: degradê concreto → pedras
    ground = mesh(new THREE.CircleGeometry(118, 96), fm, 0, y + .06, 0); ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true;
    // CircleGeometry: UV planar 0..1 sobre o diâmetro -> bate com o canvas
    // poeira/cascalho por cima da borda: anel translúcido do mesmo pó para suavizar a junção concreto→pedregulho
    const dm = new THREE.MeshStandardMaterial({ color: '#7a6a55', roughness: 1, transparent: true, depthWrite: false, alphaMap: am, opacity: .35 }); dm.userData.shared = true;
    const dust = mesh(new THREE.CircleGeometry(120, 96), dm, 0, y + .04, 0); dust.rotation.x = -Math.PI / 2; dust.scale.setScalar(1.04); dust.receiveShadow = true; root.add(dust); BASE_FLOOR.fm = fm; BASE_FLOOR.dm = dm; }
  TEX.concrete.repeat.set(1, 1);
  root.add(ground);
  // heliponto e pátio do tanque
  buildLotsAndRoads(y, root);
  const hp = mesh(new THREE.CircleGeometry(11, 48), M.pad, PADS.heli[0], y + .1, PADS.heli[1]); hp.rotation.x = -Math.PI / 2; hp.receiveShadow = true; root.add(hp);
  { // pontinhos coloridos em volta do heliponto, piscando em sequência (luzes de balizamento)
    const cols = ['#ffd23a', '#3aff7a', '#3ac8ff', '#ff4a3a'], dots = [], GEO = new THREE.SphereGeometry(.22, 8, 6); GEO.userData = { shared: true };
    for (let i = 0; i < 24; i++) { const a = i / 24 * TAU, lx = Math.cos(a) * 10.2, lz = Math.sin(a) * 10.2; // em cima do heliponto, na borda do círculo
      const c = new THREE.Color(cols[i % 4]), mt = new THREE.MeshBasicMaterial({ color: c.clone().multiplyScalar(4) });
      const d = new THREE.Mesh(GEO, mt); d.position.set(PADS.heli[0] + lx, y + .2, PADS.heli[1] + lz); d.scale.y = .6; root.add(d); dots.push([d, mt, c, i]);
      smallStar(d, cols[i % 4], 2.6, 10, () => d.userData.k || 0, .12); } // estrela da luzinha: acende e apaga junto com ela
    let tt = 0; animators.push(dt => { tt += dt; const pw = B ? 1 : G.powK ?? 1; /* base A: apagam com o gerador */ for (const [d, mt, c, i] of dots) { const k = .5 + .5 * Math.sin(tt * 5 - i * .55); const on = k > .35; mt.color.copy(c).multiplyScalar((on ? 1 + 3.5 * k : .15) * pw); d.scale.set(on ? 1 : .7, on ? .6 : .4, on ? 1 : .7); d.userData.k = smooth(.3, .5, k) * k * pw; } });
  }
  const tp = mesh(new THREE.PlaneGeometry(14, 18), M.concrete, PADS.tank[0], y + .1, PADS.tank[1]); tp.rotation.x = -Math.PI / 2; tp.receiveShadow = true; root.add(tp);
  if (!B) { // luzes coloridas de verdade (com sombra): só na base A
  COLOR_LIGHTS.forEach((l, i) => { const p = COLOR_POS[i]; l.position.set(p[0], y + p[1], p[2]); l.userData.dead = false; l.userData.wear = 0; l.visible = true; l.intensity = l.userData.base = S.colorLights ? Math.max(150, S.colorLightInt) * 14 : 0; /* poste novo nasce aceso mesmo se o antigo morreu antes de um applyGfx */ l.shadow.autoUpdate = false; l.shadow.needsUpdate = true; }); // sombra: uma luz por quadro (frame), nunca as 4 juntas
  COLOR_HALOS.length = 0;
  COLOR_POS.forEach((p, i) => {
    const pg = new THREE.Group(); pg.position.set(p[0], y, p[2]);
    pg.add(shadowAll(cyl(.4, .6, p[1], 8, M.dark, 0, p[1] / 2, 0), false, false)); // sem sombra: a luz em cima projetaria o octógono da haste
    const bulb = mesh(new THREE.SphereGeometry(.5, 16, 12), new THREE.MeshBasicMaterial({ color: '#fff' }), 0, p[1] + .6, 0);
    const h = halo(new THREE.Color('#fff'), 16, 0, p[1] + .6, 0); // brilho só no ar, em volta da lâmpada
    // luz no chão com queda física: E(r) = I·cosθ/d² = I·h/(h²+r²)^1.5 — mancha deitada no piso, sem atravessar o relevo
    const pool = new THREE.Mesh(new THREE.CircleGeometry(1, 48), new THREE.MeshBasicMaterial({ map: LIGHT_POOL_TEX, color: '#fff', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, fog: true }));
    pool.rotation.x = -Math.PI / 2; pool.position.set(0, .12, 0); pool.scale.setScalar(p[1] * 4.5); pool.renderOrder = 1; pool.userData.noShadow = true; pool.visible = false; h.userData.pool = null; // luz real ilumina o chão (com sombras); sem mancha pintada
    const st = starSprite('#ffffff', 6, 0, p[1] + .6, 0); st.material = st.material.clone(); st.material.userData.shared = false;
    st.visible = false; pg.add(bulb, h); world.add(pg); COLOR_HALOS.push([bulb, h, null]);
    addProp('pole', p[0], p[2], .8, p[1], 35, [pg], { glow: [bulb, h], light: COLOR_LIGHTS[i] });
  });
  updateHalos(); }
  // plataforma da torreta
  root.add(shadowAll(cyl(6, 7, 1.4, 20, M.concrete, 0, y + .7, 0)));
  // centro de comando (bunker abobadado com torre)
  addRooms(AB('Centro de comando', -8, -55, 1000, 17, 14, () => {
    const g = new THREE.Group();
    const d = lathe([[0, 0], [18, 0], [18, 3], [16.5, 7.5], [12, 11.5], [5, 13.3], [0, 13.6]], 40, M.concrete); d.scale.z = .62; g.add(d);
    const w = mesh(new THREE.TorusGeometry(17.2, .35, 6, 48), M.win, 0, 5, 0); w.rotation.x = Math.PI / 2; w.scale.y = .62; g.add(w);
    g.add(rbox(7, 5, 3, 1.2, M.dark, 0, 2.5, 10.4));
    const t = lathe([[0, 0], [3.6, 0], [2.4, 19], [4.6, 21], [4.8, 24], [3, 25.5], [0, 26]], 24, M.concrete, -11, 0, -3); g.add(t);
    // anel do topo, mastro, lâmpada e halo são filhos da torre: caem e apagam junto com ela (antes ficavam no ar ou voavam acesos)
    t.add(mesh(new THREE.TorusGeometry(4.75, .4, 6, 32), M.win, 0, 22.6, 0).rotateX(Math.PI / 2));
    t.add(cyl(.2, .2, 10, 6, M.metal, 0, 31, 0), mesh(new THREE.SphereGeometry(.45, 10, 8), M.redLamp, 0, 36.2, 0), Object.assign(halo(new THREE.Color(.9, .08, .05), 22, 0, 36.2, 0), { userData: { flareOmni: '#ff4a30' } }));
    return g;
  }), ccRooms());
  // radar
  AB('Radar', 46, -34, 450, 8, 14, () => {
    const g = new THREE.Group();
    g.add(lathe([[0, 0], [3.6, 0], [3.2, 1.2], [1.8, 3], [1.5, 10], [2.4, 11], [0, 11.2]], 20, M.white));
    const dish = new THREE.Group(); dish.position.y = 11.5;
    // antena parabólica com espessura (perfil girado): face côncava, borda grossa e costas; receptor preso por 3 hastes
    const R0 = 5.6, f = 3.2, prof = [];
    for (let i = 0; i <= 10; i++) { const r = R0 * i / 10; prof.push([r, r * r / (4 * f)]); } // face interna (parábola)
    const yr = R0 * R0 / (4 * f); prof.push([R0 + .25, yr + .05], [R0 + .25, yr - .35]); // borda
    for (let i = 10; i >= 0; i--) { const r = R0 * i / 10; prof.push([r * .98, r * r / (4 * f) - .35 - (1 - i / 10) * .25]); } // costas
    const dg = new THREE.LatheGeometry(prof.map(([x, y]) => new THREE.Vector2(Math.max(.001, x), y)), 40); dg.computeVertexNormals();
    const dm = M.white.clone(); dm.side = THREE.DoubleSide; dm.userData.shared = true;
    const d = new THREE.Mesh(dg, dm); const dd = new THREE.Group(); dd.add(d); dd.rotation.x = Math.PI / 2 - .5; dish.add(dd); // parábola virada para a frente, inclinada p/ cima
    d.add(cyl(.9, 1.3, 1.2, 12, M.metal, 0, -.9, 0)); // cubo traseiro / motor
    for (let k = 0; k < 6; k++) { const a = k / 6 * TAU, rb = box(.12, .12, R0 * .95, M.metal, Math.cos(a) * R0 * .45, -.55, Math.sin(a) * R0 * .45); rb.rotation.y = -a + Math.PI / 2; d.add(rb); } // nervuras
    const fy = f * .95; for (let k = 0; k < 3; k++) { const a = k / 3 * TAU + .5, x = Math.cos(a) * R0 * .85, z = Math.sin(a) * R0 * .85, y0 = R0 * R0 * .72 / (4 * f);
      const L = Math.hypot(x, fy - y0, z), st = cyl(.06, .06, L, 5, M.metal, x / 2, (fy + y0) / 2, z / 2); st.lookAt(st.position.clone().add(V3(x, y0 - fy, z))); st.rotateX(Math.PI / 2); d.add(st); }
    const rcv = mesh(new THREE.SphereGeometry(.3, 10, 8), M.glowG, 0, fy + .4, 0); d.add(cyl(.35, .25, .8, 10, M.dark, 0, fy, 0), rcv); // receptor
    let rb = null; smallStar(rcv, '#7dffa8', 2.4, 10, () => { rb ||= buildings.find(x => x.mesh === g); return rb && rb.alive && dish.parent === g && dish.visible ? .8 * (rb.pw ?? 1) : 0; }); // apaga com ESTE radar destruído (não o da outra base) ou com a antena solta
    dish.add(box(1.4, 1.6, 1.4, M.metal, 0, -.4, 0)); // junta de elevação
    g.add(dish); animators.push(dt => { dish.rotation.y += dt * .9; });
    return g;
  });
  // hangares abobadados com nervuras
  for (const hz of [2, 40]) addRooms(AB('Hangar', -64, hz, 650, 15, 9, () => {
    const g = new THREE.Group();
    const geo = new THREE.CylinderGeometry(9, 9, 30, 28, 1, false, 0, Math.PI); geo.rotateZ(Math.PI / 2);
    g.add(mesh(geo, M.metal));
    for (let i = -2; i <= 2; i++) { const r = mesh(new THREE.TorusGeometry(9.15, .28, 6, 24, Math.PI), M.dark, i * 6.5, 0, 0); r.rotation.y = Math.PI / 2; g.add(r); }
    g.add(rbox(.6, 7, 12, .3, M.dark, 15.1, 3.5, 0), rbox(.3, .5, 11, .2, M.win, 15.45, 6.6, 0));
    return g;
  }), hangarRooms());
  // tanques de combustível arredondados
  { // laje TRIANGULAR de concreto sob as 3 torres de combustível (cantos arredondados, faixa amarela na borda)
    const T = [[56, 30], [69, 40], [55, 47]], cx = (56 + 69 + 55) / 3, cz = (30 + 40 + 47) / 3;
    const V = T.map(([x, z]) => { const dx = x - cx, dz = z - cz, l = Math.hypot(dx, dz); return [x + dx / l * 17, z + dz / l * 17]; }); // folga grande em volta dos tanques
    const sh = new THREE.Shape(); sh.moveTo(V[0][0], -V[0][1]); sh.lineTo(V[1][0], -V[1][1]); sh.lineTo(V[2][0], -V[2][1]); sh.closePath();
    const geo = new THREE.ExtrudeGeometry(sh, { depth: .7, bevelEnabled: true, bevelThickness: .15, bevelSize: 1.2, bevelSegments: 3 }); geo.rotateX(-Math.PI / 2);
    const slab = new THREE.Mesh(geo, M.concrete); slab.position.y = y - .1; slab.receiveShadow = true; root.add(slab);
    for (let k = 0; k < 3; k++) { const a = V[k], b = V[(k + 1) % 3], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const st = box(L, .08, .5, M.glowO, (a[0] + b[0]) / 2, y + .62, (a[1] + b[1]) / 2); st.rotation.y = -Math.atan2(b[1] - a[1], b[0] - a[0]); root.add(st); } }
  for (const [fx, fz] of [[56, 30], [69, 40], [55, 47]]) AB('Combustível', fx, fz, 320, 6, 10, () => {
    const g = new THREE.Group();
    g.add(lathe([[0, 0], [5, 0], [5.2, .5], [5.2, 8], [4.2, 10], [2, 11], [0, 11.2]], 28, M.white));
    g.add(mesh(new THREE.TorusGeometry(5.25, .3, 6, 32), M.red, 0, 6, 0).rotateX(Math.PI / 2));
    return g;
  });
  // depósito de munição: bunker semienterrado com portão blindado e caixas — sem ele não há rearme
  // centro de mineração: sonda com broca giratória, esteira e pilha de minério — produz minério sem parar
  AB('Mineração', 30, -78, 480, 9, 16, () => {
    const g = new THREE.Group();
    g.add(rbox(10, 1.2, 10, .3, M.dark, 0, .6, 0));
    for (const [x, z] of [[-3.5, -3.5], [3.5, -3.5], [-3.5, 3.5], [3.5, 3.5]]) { const l = box(.5, 15, .5, M.metal, x * .55, 8, z * .55); l.rotation.set(z * .03, 0, -x * .03); g.add(l); } // torre treliçada
    for (let k = 0; k < 5; k++) g.add(box(4.2 - k * .3, .18, 4.2 - k * .3, M.metal, 0, 3 + k * 3, 0));
    const head = new THREE.Group(); head.position.set(0, 2.2, 0); g.add(head); // broca
    head.add(cyl(.9, .2, 2.6, 10, M.dark, 0, -.4, 0)); for (let k = 0; k < 4; k++) { const f = box(.15, 2.2, .6, M.rust || M.metal, 0, -.3, 0); f.rotation.y = k * Math.PI / 2; f.position.x = Math.cos(k * Math.PI / 2) * .5; f.position.z = Math.sin(k * Math.PI / 2) * .5; head.add(f); }
    head.add(cyl(.5, .5, 12, 8, M.metal, 0, 7, 0));
    g.add(box(2.4, .5, 9, M.dark, 6.5, 2.6, 0)); const cv = box(2, .12, 9, M.glowO || M.dark, 6.5, 2.9, 0); g.add(cv); // esteira
    const pile = mesh(new THREE.ConeGeometry(3, 2.4, 9), new THREE.MeshStandardMaterial({ color: '#4d6b8a', roughness: .5, metalness: .6, emissive: '#1b3f66', emissiveIntensity: .6 }), 7, 1.2, 5.5); g.add(pile);
    g.add(box(10.2, .1, .1, M.glowG, 0, 1.25, 5.05), box(.1, .1, 10.2, M.glowG, -5.05, 1.25, 0));
    g.userData.drill = head; return g;
  });
  AB('Munição', -48, -36, 420, 8, 6, () => {
    const g = new THREE.Group();
    g.add(rbox(13, 4.6, 9, .8, M.concrete, 0, 2.3, 0), rbox(13.6, .7, 9.6, .3, M.dark, 0, 4.8, 0));
    g.add(box(5, 3.4, .3, M.metal, 0, 1.7, 4.55), box(5.2, .25, .35, M.glowO || M.dark, 0, 3.55, 4.6));
    for (let i = 0; i < 6; i++) g.add(rbox(1.3, 1.0, 1.0, .1, M.camo, -5.5 + (i % 3) * 1.4, .5 + Math.floor(i / 3) * 1.02, 5.6));
    g.add(cyl(.5, .5, 1.3, 12, M.red || M.dark, 5.3, .65, 5.6), cyl(.5, .5, 1.3, 12, M.red || M.dark, 4.1, .65, 5.8));
    return g;
  });
  // gerador: torre de resfriamento hiperboloide
  AB('Gerador', 18, 64, 520, 9, 8, () => {
    const g = new THREE.Group();
    const t = lathe([[7.5, 0], [6, 3], [4.8, 6.5], [5.2, 9.5], [5.8, 11]], 32, M.concrete); t.material = M.concrete; g.add(t);
    g.add(mesh(new THREE.CircleGeometry(5.6, 24), M.glowG, 0, 10.6, 0).rotateX(-Math.PI / 2));
    g.add(mesh(new THREE.TorusGeometry(6.6, .3, 6, 36), M.glowG, 0, 2.6, 0).rotateX(Math.PI / 2));
    return g;
  });
  // postes de luz e barreiras
  if (!B) { LAMPS.length = 0; LAMP_HEADS.length = 0; }
  // (postes brancos do perímetro removidos a pedido: a base é iluminada pelas luzes coloridas)
  buildBarricades(y, T);
  netReseed(T ? 12 + T.x : 11);
  // caixas e caminhões
  for (let i = 0; i < 14; i++) { const c = shadowAll(rbox(2.4, 2.4, 2.4, .35, M.camo, rand(-40, 40), y + 1.2, rand(70, 88))); const [cx, cz] = W(c.position.x, c.position.z);
    c.position.x = cx; c.position.z = cz; if (B) c.rotation.y = -T.rot; world.add(c); addProp('crate', cx, cz, 1.4, 2.4, 15, [c], { hex: '#6b6a45' }); }
  for (let i = 0; i < 3; i++) {
    const t = new THREE.Group(); t.add(rbox(2.6, 2.2, 3, .6, M.camo, 0, 1.6, 2.6), rbox(2.6, 2.8, 5.5, .5, M.camo, 0, 1.9, -1.6));
    for (const wz of [2.6, -.4, -2.8]) for (const wx of [-1.3, 1.3]) { const w = cyl(.55, .55, .4, 10, M.track, wx, .55, wz); w.rotation.z = Math.PI / 2; t.add(w); }
    { const [tx, tz] = W(-30 + i * 8, -18); t.position.set(tx, y, tz); } t.rotation.y = .2 - (B ? T.rot : 0); world.add(shadowAll(t));
    addProp('truck', t.position.x, t.position.z, 3.2, 3, 60, [t], { hex: '#5d5f3e' });
  }
}
function updateHalos() {
  COLOR_HALOS.forEach(([b, h], i) => {
    const c = new THREE.Color(S['cl' + (i + 1)]);
    const L0 = COLOR_LIGHTS[i], pr = L0 && L0.userData.base > 0 && !L0.userData.dead ? clamp(L0.intensity / L0.userData.base, 0, 1) : 1;
    b.material.color.copy(c).multiplyScalar((S.colorLights ? 1.6 : .15) * Math.max(.08, pr)); // a lâmpada segue a luz (gerador fraco)
    h.material.color.copy(c).multiplyScalar(S.colorLights ? S.haloStrength * .45 : 0); h.scale.setScalar(Math.min(9, S.haloSize * .07)); // brilho pequeno só no ar
    const pool = h.userData.pool; if (pool) { pool.material.color.copy(c).multiplyScalar(S.colorLights ? S.haloStrength * 1.6 : 0); pool.scale.setScalar(COLOR_POS[i][1] * 4.5 * S.haloSize / 120); }
    const dead = COLOR_LIGHTS[i] && COLOR_LIGHTS[i].userData.dead;
    h.visible = S.colorLights && !dead; b.visible = !dead; if (h.userData.pool) h.userData.pool.visible = h.visible;
    if (COLOR_HALOS[i][2]) { COLOR_HALOS[i][2].material.color.copy(c); COLOR_HALOS[i][2].visible = S.colorLights && !dead; }
  });
}
// coração da base: cada prédio tem função vital (base para o futuro MOBA com 2 bases e lanes)
// Combustível -> reabastece veículos (sem ele, ficam a seco); Munição -> rearme; Hangar/Centro -> reparo
// recursos da base (como num RTS): minério e energia -> fortalecer/comprar tecnologias (futuro);
// munição e energia -> vitais para as máquinas; combustível -> veículos. Cada prédio produz enquanto estiver de pé.
const RES_CAP = { minerio: 2000, energia: 500, municao: 500, combustivel: 500 };
const RES_NAME = { minerio: '⛏ Minério', energia: '⚡ Energia', municao: '🎯 Munição', combustivel: '⛽ Combustível' };
function resetResources() { G.res = { minerio: 0, energia: 150, municao: 250, combustivel: 250 }; }
function updateResources(dt) {
  if (!G.res) resetResources();
  const r = G.res, en = baseSupply('Gerador'), mine = baseSupply('Mineração'), am = baseSupply('Munição'), fu = baseSupply('Combustível');
  const tg = G.tech || {}; r.energia = Math.min(RES_CAP.energia, r.energia + 4 * en * (tg.ger ? 1.6 : 1) * dt);
  const pw = r.energia > 1 ? 1 : .25; // sem energia, as fábricas quase param
  r.minerio = Math.min(RES_CAP.minerio, r.minerio + 3 * mine * pw * (tg.min ? 1.5 : 1) * dt); r.energia = Math.max(0, r.energia - .8 * mine * dt);
  r.municao = Math.min(RES_CAP.municao, r.municao + 2.5 * am * pw * dt); r.energia = Math.max(0, r.energia - .6 * am * dt);
  r.combustivel = Math.min(RES_CAP.combustivel, r.combustivel + 2 * fu * dt);
  const mb = buildings.find(b => b.name === 'Mineração' && tmB(b) === 'A'); if (mb && mb.alive && mb.mesh.userData.drill) { const d = mb.mesh.userData.drill; d.rotation.y += dt * 4 * pw; d.position.y = 2.2 + Math.sin(G.time * 1.3) * .35; }
  if (tg.rep) for (const v of vehicles) if (!v.net && v.alive && v.hp < v.maxHp && G.time - (v.hitT ?? -99) > 5) v.hp = Math.min(v.maxHp, v.hp + v.maxHp * .01 * dt); // reparo de campo
  if ((G.resT = (G.resT || 0) - dt) <= 0) { G.resT = .5; drawResources(); if (TECH.open) techDraw(); }
}
function drawResources() {
  let el = $('resBar'); if (!el) { el = document.createElement('div'); el.id = 'resBar'; el.style.cssText = 'margin-top:6px;font-size:12px;line-height:1.5;opacity:.92'; const o = $('obj'); if (!o) return; o.appendChild(el); }
  const army = armyCount();
  el.innerHTML = `<span style="color:#7dffa8;margin-right:9px">🪖 Exército ${army.ativos}/${army.total} em combate${army.espera ? ' · ' + army.espera + ' em espera' : ''}</span><span style="color:#ff8a7a">☠ Inimigos ${army.ini} (✈ ${army.ar} · ⛟ ${army.chao})</span><br><span style="color:#ffd27a;margin-right:9px">👷 Técnicos ${G.techs || 0}/${TECH_MAX}${JOBS.length ? ' · ' + JOBS.length + ' em serviço' : ''} <small>(B: contratar ${costTxt(TECH_COST)})</small></span><span style="color:#9fd8ff;margin-right:9px">🔧 T: tecnologias ${G.tech ? Object.keys(G.tech).length : 0}/${TECHS.length}${TEAM.on ? ' · J: alianças' : ''}</span><br>` + Object.keys(RES_NAME).map(k => { const v = G.res[k], low = k !== 'minerio' && v < 30; return `<span style="color:${low ? '#ff7a6a' : '#cfe'};margin-right:9px">${RES_NAME[k]} ${Math.floor(v)}</span>`; }).join('');
}
function baseSupply(name) { let a = 0, n = 0; for (const b of buildings) if (b.name === name && tmB(b) === 'A') { n++; if (b.alive) a += Math.max(0, b.hp) / b.maxHp; } return n ? a / n : 1; }
function baseIntegrity() {
  let h = 0, m = 0; for (const b of buildings) { if (b.civil || tmB(b) !== 'A' || b.lane) continue; h += Math.max(0, b.hp); m += b.maxHp; }
  return m ? h / m : 1;
}
// MOBA: o que resta da base inimiga (B)
function baseBIntegrity() {
  let h = 0, m = 0; for (const b of buildings) { if (tmB(b) !== 'B' || b.lane) continue; h += Math.max(0, b.hp); m += b.maxHp; }
  return m ? h / m : 0;
}
function teamIntegrity(t) { // MOBA de alianças: o que resta da base de cada equipe (sem as torres da pista)
  if (t === 'A') return baseIntegrity();
  let h = 0, m = 0; for (const b of buildings) { if (tmB(b) !== t || b.lane || b.civil) continue; h += Math.max(0, b.hp); m += b.maxHp; }
  return m ? h / m : 0;
}

// ============================================================ veículos do jogador
const VEH = {
  turret: { name: 'Torreta AA Tupã', mass: Infinity, hp: 650, radius: 4.2, cam: { dist: 13, height: 6.5, pivot: 4 },
    weapons: [{ name: 'Canhão 35mm', rate: 9, speed: 560, dmg: 14, spread: .5, kind: 'bullet' },
              { name: 'Mísseis SAM', rate: 1.4, speed: 170, dmg: 160, splash: 9, ammo: 8, reload: 3.2, kind: 'missile' }] },
  tank: { name: 'Tanque Jaguar', mass: 55000, armor: .5, hp: 560, radius: 4.6, cam: { dist: 15, height: 5, pivot: 3 },
    weapons: [{ name: 'Metralhadora .50', rate: 11, speed: 440, dmg: 8, spread: 1.0, kind: 'bullet' },
              { name: 'Míssil perseguidor (canhão)', rate: .9, speed: 210, dmg: 150, splash: 11, ammo: 6, reload: 2.6, kind: 'missile', fromBarrel: true }] },
  heavy: { name: 'Tanque Pesado Mamute', cls: 'tank', mass: 95000, armor: .32, hp: 1150, radius: 5.4, cam: { dist: 18, height: 6, pivot: 3.4 },
    tune: { fwd: 15, back: 7, hullRate: 38 * DEG, hullRateClassic: 32 * DEG, turretRate: 42 * DEG, cannonRate: 30 * DEG, rwsRate: 120 * DEG },
    weapons: [{ name: 'Canhão de impacto (explode na mira)', rate: .45, dmg: 260, splash: 36, blastR: 36, range: 3200, spread: .175, aimCone: 14, selCone: 40, kind: 'blast' },
              { name: 'Onda sônica', rate: .75, speed: 130, dmg: 190, splash: 28, ammo: 6, reload: 3, range: 3200, aimCone: 14, selCone: 40, kind: 'sonic' }] }, // mira do Mamute (13/12): o dobro de cone e de alcance — o mais destrutivo com pouco esforço
  heli: { name: 'Helicóptero Harpia', mass: 7000, hp: 364, rotorTough: 1.3, radius: 5, cam: { dist: 19, height: 5, pivot: 1 }, // 30% mais resistente (casco 280→364 e hélice) — continua frágil
    weapons: [{ name: 'Canhão 30mm', rate: 11, speed: 480, dmg: 11, spread: .9, kind: 'bullet' },
              { name: 'Foguetes perseguidores', rate: 3, speed: 200, dmg: 105, splash: 9, ammo: 16, reload: 2.2, kind: 'missile', seek: true }] },
  aadrone: { name: 'Torre Antidrone Guará', cls: 'turret', mass: Infinity, hp: 600, radius: 4.2, cam: { dist: 13, height: 6.5, pivot: 4 },
    weapons: [{ name: 'Canhão 30mm (estilhaço)', rate: 10, speed: 600, dmg: 9, splash: 2.5, spread: .45, kind: 'bullet' },
              { name: 'Mini-interceptores', rate: 5, speed: 240, dmg: 45, splash: 4, ammo: 24, reload: .9, kind: 'missile', seek: true, turn: 9 }] },
  // ---- veículos extras (capturados dos Ossari / protótipos) — usam a física de uma classe base com ajustes
  bigfoot: { waterproof: true, jumps: true, name: 'Bigfoot de Guerra Mapinguari', cls: 'tank', mass: 40000, armor: .38, hp: 820, radius: 3.8, cam: { dist: 17, height: 7, pivot: 6 },
    tune: { fwd: 26, back: 11, hullRate: 95 * DEG, hullRateClassic: 80 * DEG, turretRate: 160 * DEG, cannonRate: 110 * DEG, rwsRate: 200 * DEG },
    weapons: [{ name: 'Metralhadora de sucata', rate: 10, speed: 420, dmg: 9, spread: 1.3, kind: 'bullet' },
              { name: 'Rajada de 4 morteiros', rate: .8, speed: 150, dmg: 120, splash: 12, ammo: 4, reload: 2.8, volley: 4, kind: 'shell' }] },
  corisco: { waterproof: true, jumps: true, name: 'Buggy Corisco', cls: 'tank', mass: 2400, armor: .16, hp: 260, radius: 2.4, cam: { dist: 11, height: 4, pivot: 2.2 },
    tune: { fwd: 40, back: 15, hullRate: 150 * DEG, hullRateClassic: 130 * DEG, revAng: 115 * DEG, turretRate: 260 * DEG, cannonRate: 160 * DEG, rwsRate: 260 * DEG, grip: 2.4, drift: true },
    weapons: [{ name: 'Metralhadora giratória', rate: 16, speed: 460, dmg: 6, spread: 1.4, kind: 'bullet' },
              { name: 'Bolas de energia perseguidoras', rate: 3, speed: 105, dmg: 75, splash: 7, ammo: 6, reload: 1.5, kind: 'missile', seek: true, turn: 7.5, orb: true }] },
  hover: { waterproof: true, name: 'Aerodeslizador Sucuri', cls: 'tank', mass: 9000, armor: .2, hp: 300, radius: 3.4, cam: { dist: 13, height: 4.5, pivot: 2 },
    tune: { hullRate: 120 * DEG, hullRateClassic: 100 * DEG, revAng: 120 * DEG, turretRate: 200 * DEG, cannonRate: 120 * DEG, rwsRate: 200 * DEG, fwd: 38, back: 16, grip: 1.6, hover: true },
    weapons: [{ name: 'Metralhadora dupla', rate: 14, speed: 480, dmg: 6, spread: 1.1, kind: 'bullet' },
              { name: 'Foguetes perseguidores', rate: 2.5, speed: 210, dmg: 90, splash: 8, ammo: 10, reload: 2.4, kind: 'missile', seek: true }] },
  jet: { name: 'Caça Lâmina (capturado)', cls: 'heli', mass: 12000, hp: 230, radius: 5.5, cam: { dist: 22, height: 5, pivot: 1 },
    tune: { step: 10, minAgl: 10, maxAgl: 220, climb: 45, sink: 35, fwd: 95, back: 25, side: 35, acc: 34, brake: 26, boost: 1.5, yawMax: 140 * DEG, yawMaxEasy: 190 * DEG, dead: 1.5 * DEG, gunYaw: 12 * DEG, spin: 0 },
    weapons: [{ name: 'Canhões de plasma', rate: 10, speed: 720, dmg: 13, spread: .5, kind: 'bullet' },
              { name: 'Mísseis ar-ar', rate: 2, speed: 260, dmg: 120, splash: 8, ammo: 8, reload: 2.6, kind: 'missile', seek: true }] },
  drone: { name: 'Drone Vespa', cls: 'heli', mass: 600, hp: 150, radius: 2.4, cam: { dist: 9, height: 2.5, pivot: .5 },
    tune: { step: 6, minAgl: 2, maxAgl: 120, climb: 35, sink: 30, fwd: 55, back: 35, side: 45, acc: 40, brake: 45, boost: 1.4, yawMax: 220 * DEG, yawMaxEasy: 280 * DEG, dead: 1 * DEG, gunYaw: 60 * DEG, spin: 60 },
    weapons: [{ name: 'Metralhadora leve', rate: 12, speed: 520, dmg: 5, spread: .8, kind: 'bullet' },
              { name: 'Mini-mísseis', rate: 3, speed: 230, dmg: 60, splash: 6, ammo: 8, reload: 1.8, kind: 'missile', seek: true }] },
  saucer: { name: 'Disco Voador Ossari', cls: 'heli', mass: 30000, hp: 900, radius: 7, yOff: 1.5, cam: { dist: 26, height: 7, pivot: 1 },
    tune: { step: 8, minAgl: 6, maxAgl: 180, climb: 30, sink: 25, fwd: 52, back: 45, side: 52, acc: 24, brake: 26, boost: 1.3, yawMax: 200 * DEG, yawMaxEasy: 260 * DEG, dead: 1 * DEG, gunYaw: 180 * DEG, spin: 3 },
    weapons: [{ name: 'Raio perseguidor', rate: 2.2, dmg: 95, range: 800, chain: 2, kind: 'bolt' },
              { name: 'Raio abdutor', rate: 99, dmg: 0, ammo: 100, reload: .09, kind: 'tractor' },
              { name: 'Onda de choque (R)', rate: .5, dmg: 650, radius: 75, ammo: 2, reload: 14, kind: 'nova' }] }
};
function mkTurret() {
  // Torreta AA Tupã: tudo quadrado e funcional; só o canhão de luz é redondo, num pedestal no topo.
  // Slots p/ modelo externo futuro (ver MODEL_SLOTS): base, yaw (corpo), pitch (armas), sl (holofote), muzzles.
  const g = new THREE.Group();
  // plataforma quadrada com frisos de luz e caixas de munição nos cantos
  g.add(rbox(8.4, 1.0, 8.4, .25, M.dark, 0, .5, 0), rbox(7.6, .3, 7.6, .12, M.metal, 0, 1.15, 0));
  for (const s of [-1, 1]) { g.add(box(8.5, .09, .09, M.glowG, 0, .95, s * 4.22), box(.09, .09, 8.5, M.glowG, s * 4.22, .95, 0)); }
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    g.add(rbox(1.2, 1.0, 1.2, .1, M.camo, sx * 3.55, 1.8, sz * 3.55), box(1.24, .12, 1.24, M.dark, sx * 3.55, 2.05, sz * 3.55)); // caixa de munição + tampa
    g.add(box(.5, .18, .06, M.glowO, sx * 3.55, 1.7, sz * 3.55 + sz * .62)); // etiqueta luminosa
  }
  // corpo giratório quadrado
  const yaw = new THREE.Group(); yaw.position.y = 1.3; g.add(yaw);
  yaw.add(cyl(2.6, 2.8, .4, 24, M.dark, 0, .2, 0)); // rolamento
  yaw.add(rbox(5.2, 2.2, 5.6, .35, M.camo, 0, 1.5, -.3));
  for (const s of [-1, 1]) { const pl = rbox(.3, 1.7, 4.6, .1, M.dark, s * 2.78, 1.45, -.3); pl.rotation.z = s * -.12; yaw.add(pl); } // blindagem lateral inclinada
  yaw.add(rbox(4.2, 1.4, 1.4, .2, M.metal, 0, 1.4, -3.45)); // carregador de munição traseiro
  for (let k = 0; k < 3; k++) yaw.add(box(3.6, .1, .05, M.dark, 0, 1.0 + k * .35, -4.17)); // aletas do carregador
  yaw.add(cyl(.8, .8, .15, 16, M.dark, -1.4, 2.66, -1.5), cyl(.04, .04, 2.2, 4, M.dark, 1.9, 3.7, -2.4)); // escotilha e antena
  yaw.add(box(4.6, .07, .07, M.glowG, 0, 2.2, 2.52)); // friso frontal
  // armas: eixo de inclinação no centro do corpo (em volta do pedestal do holofote);
  // metralhadora centralizada na frente, 1 lançador de mísseis de cada lado (disparam alternados)
  const pitch = new THREE.Group(); pitch.position.set(0, 1.75, -.3); yaw.add(pitch);
  const gun = new THREE.Group(); pitch.add(gun); // metralhadora (cai aos 10% de vida)
  gun.add(rbox(2.0, 1.3, 1.1, .2, M.dark, 0, 0, 2.5)); // mantelete
  gun.add(rbox(.9, .8, 1.8, .12, M.metal, 0, 0, 3.6)); // caixa da culatra
  const jacket = cyl(.22, .22, 3.2, 12, M.dark, 0, 0, 5.8); jacket.rotation.x = Math.PI / 2; gun.add(jacket);
  for (let k = 0; k < 5; k++) { const r = cyl(.27, .27, .1, 12, M.metal, 0, 0, 4.6 + k * .55); r.rotation.x = Math.PI / 2; gun.add(r); } // cano perfurado
  const brake = cyl(.3, .25, .55, 10, M.metal, 0, 0, 7.55); brake.rotation.x = Math.PI / 2; gun.add(brake); // freio de boca
  gun.add(box(.3, .22, 2.4, M.metal, .62, -.15, 1.7)); // esteira de munição
  const muzzles = [];
  for (const s of [-1, 1]) { const m = new THREE.Object3D(); m.position.set(s * .05, 0, 7.85); pitch.add(m); muzzles.push(m); } // tiro sai do cano central
  // radar da torre: antena giratória atrás do corpo (cai aos 30% de vida)
  const tRadar = new THREE.Group(); tRadar.position.set(-1.6, 2.65, -2.6); yaw.add(tRadar);
  tRadar.add(cyl(.12, .16, .9, 8, M.metal, 0, .45, 0)); const rdish = new THREE.Group(); rdish.position.y = 1.0; tRadar.add(rdish);
  rdish.add(box(2.2, .5, .08, M.metal, 0, 0, 0), box(2.0, .06, .3, M.dark, 0, .27, -.12), box(.3, .3, .3, M.dark, 0, 0, -.2));
  const pods = [], podParts = [];
  for (const s of [-1, 1]) {
    const pg = new THREE.Group(); pitch.add(pg); podParts.push(pg);
    pitch.add(box(.9, .45, .7, M.dark, s * 2.95, .2, .1)); // munhão (braço lateral)
    pg.add(rbox(1.5, 1.5, 2.4, .15, M.camo, s * 3.45, .35, .2));
    pg.add(box(1.56, .1, 2.0, M.dark, s * 3.45, 1.12, .2));
    for (let k = 0; k < 4; k++) { const x = s * 3.45 + (k % 2 - .5) * .7, y = .35 + ((k >> 1) - .5) * .7;
      const tb = cyl(.27, .27, .15, 12, M.dark, x, y, 1.43); tb.rotation.x = Math.PI / 2; pg.add(tb);
      const gl = cyl(.18, .18, .04, 12, M.glowO, x, y, 1.5); gl.rotation.x = Math.PI / 2; pg.add(gl); }
    const m = new THREE.Object3D(); m.position.set(s * 3.45, .35, 1.65); pitch.add(m); pods.push(m); // míssil sai do lançador (alternando lados)
  }
  // canhão de luz: holofote militar baixo, num pedestal curto no centro (o corpo gira em volta dele)
  g.add(cyl(.95, 1.1, .6, 16, M.dark, 0, 4.15, 0), cyl(1.0, 1.0, .1, 16, M.glowG, 0, 4.5, 0)); // pedestal curto
  // garfo gira para os lados (slYaw); o farol só inclina dentro dele (sl) e fica alto o bastante para nunca tocar a base
  const slYaw = new THREE.Group(); slYaw.position.set(0, 4.55, 0); g.add(slYaw);
  slYaw.add(cyl(.7, .8, .2, 16, M.metal, 0, .05, 0)); // prato giratório
  for (const s of [-1, 1]) slYaw.add(box(.18, 1.55, .6, M.metal, s * 1.05, .85, 0)); // braços do garfo
  const sl = new THREE.Group(); sl.position.set(0, 1.4, 0); slYaw.add(sl);
  const hs = cyl(.72, .8, 1.2, 20, M.dark, 0, 0, -.15); hs.rotation.x = Math.PI / 2; sl.add(hs); // corpo curto do holofote
  for (let k = 0; k < 3; k++) sl.add(box(1.2, .05, .6, M.metal, 0, .82 - k * .1, -.35)); // aletas de refrigeração
  const rim = cyl(.86, .86, .16, 20, M.metal, 0, 0, .48); rim.rotation.x = Math.PI / 2; sl.add(rim);
  for (const s of [-1, 1]) { const ax = cyl(.14, .14, .2, 8, M.dark, s * .88, 0, 0); ax.rotation.z = Math.PI / 2; sl.add(ax); } // eixo
  sl.add(mesh(new THREE.CircleGeometry(.72, 22), M.lampLens, 0, 0, .57));
  const lights = [mkHeadlight(sl, 0, 0, .8, { dist: 900, angle: .13, pen: .35, beam: 260, r0: .8, halo: 10, kind: 'tower' })];
  return { g, yaw, pitch, sl, slYaw, tRadar, rdish, podParts, gun, muzzles: [muzzles, pods], lights };
}
function mkTank() {
  const g = new THREE.Group(), hull = new THREE.Group(); g.add(hull);
  hull.add(rbox(5.4, 1.6, 8.2, .5, M.camo, 0, 1.7, -.1));
  const fr = rbox(5.2, 1.1, 2.6, .5, M.camo, 0, 1.55, 4.0); fr.rotation.x = .42; hull.add(fr);
  hull.add(rbox(5.0, .5, 1.6, .2, M.dark, 0, 2.25, -4.0));
  for (const s of [-1, 1]) {
    hull.add(rbox(1.35, 1.4, 8.9, .45, M.track, s * 2.95, .85, 0));
    hull.add(rbox(.35, 1.0, 7.6, .17, M.camo, s * 3.7, 1.25, .1));
    for (let i = 0; i < 2; i++) { const w = cyl(.65, .65, .5, 16, M.dark, s * 2.95, .8, i ? -4 : 4); w.rotation.z = Math.PI / 2; hull.add(w); }
    hull.add(mesh(new THREE.SphereGeometry(.22, 10, 8), M.lampLens, s * 2.2, 1.95, 4.95));
  }
  const turret = new THREE.Group(); turret.position.set(0, 2.45, -.5); hull.add(turret);
  const dome = lathe([[0, 0], [2.7, 0], [2.85, .35], [2.6, 1.0], [1.7, 1.45], [0, 1.55]], 28, M.camo); dome.scale.set(1, 1, 1.35); turret.add(dome);
  turret.add(rbox(3.2, 1.1, 2, .45, M.camo, 0, .6, -3.1));
  turret.add(mesh(new THREE.SphereGeometry(.5, 14, 10), M.glass, 1.2, 1.5, .4), cyl(.05, .05, 2.4, 4, M.dark, -1.1, 2.4, -2.4));
  const pitch = new THREE.Group(); pitch.position.set(0, .75, 2.7); turret.add(pitch);
  pitch.add(rbox(1.5, 1.0, 1.4, .4, M.dark, 0, 0, .1));
  const br = cyl(.2, .25, 6.4, 14, M.dark, 0, 0, 3.6); br.rotation.x = Math.PI / 2; pitch.add(br);
  const fe = mesh(new THREE.CapsuleGeometry(.34, 1.2, 4, 14), M.dark, 0, 0, 3.4); fe.rotation.x = Math.PI / 2; pitch.add(fe);
  const mb = cyl(.34, .3, .8, 14, M.metal, 0, 0, 6.8); mb.rotation.x = Math.PI / 2; pitch.add(mb);
  const mz = new THREE.Object3D(); mz.position.set(0, 0, 7.3); pitch.add(mz);
  // braço mecânico da metralhadora rotativa: anel 360° no teto → coluna com pistão → garfo de elevação → canhão de 6 canos
  const rwsYaw = new THREE.Group(); rwsYaw.position.set(-.9, 1.45, -1.0); turret.add(rwsYaw);
  rwsYaw.add(cyl(.75, .82, .22, 20, M.dark, 0, 0, 0), cyl(.55, .55, .05, 20, M.glowG, 0, .13, 0)); // anel giratório
  for (let k = 0; k < 8; k++) { const a = k / 8 * TAU; rwsYaw.add(box(.1, .1, .1, M.metal, Math.cos(a) * .7, .1, Math.sin(a) * .7)); } // parafusos do anel
  rwsYaw.add(rbox(.5, 1.0, .5, .08, M.metal, 0, .6, -.15)); // coluna (ombro)
  const pist = cyl(.07, .07, .9, 8, M.white, .32, .6, .1); pist.rotation.x = .35; rwsYaw.add(pist); // pistão hidráulico
  rwsYaw.add(cyl(.11, .11, .4, 8, M.dark, .32, .35, .0));
  rwsYaw.add(rbox(.55, .45, .5, .06, M.camo, -.45, .45, -.25)); // caixa de munição presa ao anel (gira junto)
  rwsYaw.add(box(.12, .5, .12, M.metal, -.2, .85, -.25)); // calha da esteira
  for (const s of [-1, 1]) rwsYaw.add(box(.1, .55, .45, M.metal, s * .38, 1.15, -.1)); // garfo (orelhas)
  const rws = new THREE.Group(); rws.position.set(0, 1.25, -.1); rwsYaw.add(rws); // eixo de elevação (cotovelo)
  const ax = cyl(.13, .13, .9, 10, M.dark, 0, 0, 0); ax.rotation.z = Math.PI / 2; rws.add(ax);
  rws.add(rbox(.5, .38, 1.0, .08, M.dark, 0, 0, .3)); // carcaça do motor dos canos
  rws.add(box(.22, .2, .25, M.dark, 0, .3, .2), mesh(new THREE.CircleGeometry(.07, 10), M.glass, 0, .3, .33)); // câmera de mira
  const gat = new THREE.Group(); gat.position.set(0, 0, .8); rws.add(gat);
  for (let k = 0; k < 6; k++) { const a = k / 6 * TAU, b = cyl(.045, .045, 1.4, 6, M.dark, Math.cos(a) * .12, Math.sin(a) * .12, .7); b.rotation.x = Math.PI / 2; gat.add(b); }
  for (const z of [.2, 1.25]) { const c = cyl(.19, .19, .1, 12, M.metal, 0, 0, z); c.rotation.x = Math.PI / 2; gat.add(c); }
  const mgz = new THREE.Object3D(); mgz.position.set(0, 0, 2.3); rws.add(mgz);
  const lights = [mkHeadlight(hull, -2.2, 1.95, 5.05, { dist: 150, angle: .48, dy: -3.2, beam: 26, halo: 2.2 }), mkHeadlight(hull, 2.2, 1.95, 5.05, { dist: 150, angle: .48, dy: -3.2, beam: 26, halo: 2.2 })];
  lights[1].noShadow = true;
  return { g, hull, turret, pitch, rws, rwsYaw, gat, muzzles: [[mgz], [mz]], lights };
}
// tanque pesado: casco mais largo e baixo, saias de blindagem grossas aparafusadas, placas reativas na torre,
// lâmina frontal, canhão duplo curto de grosso calibre e emissor sônico (corneta) em cima da torre
function mkHeavy() {
  const T = mkTank(), { hull, turret, pitch } = T;
  hull.scale.set(1.22, 1.05, 1.15);
  const armorM = M.dark;
  for (const s of [-1, 1]) {
    hull.add(rbox(.5, 1.5, 9.4, .12, armorM, s * 3.85, 1.2, 0)); // saia lateral grossa
    for (let i = 0; i < 6; i++) hull.add(cyl(.12, .12, .1, 6, M.metal, s * 4.12, 1.6, -3.6 + i * 1.45)).children; // parafusos
    for (let i = 0; i < 6; i++) { const b = cyl(.12, .12, .1, 6, M.metal, s * 4.12, 1.6, -3.6 + i * 1.45); b.rotation.z = Math.PI / 2; hull.add(b); }
  }
  const plow = rbox(6.0, 1.2, .5, .15, M.metal, 0, 1.0, 5.2); plow.rotation.x = -.35; hull.add(plow); // lâmina frontal
  for (let i = -2; i <= 2; i++) hull.add(box(.18, 1.0, .25, armorM, i * 1.2, 1.0, 5.45));
  // placas reativas na torre (blocos em escama)
  for (const s of [-1, 1]) for (let k = 0; k < 4; k++) { const b = rbox(.45, .7, 1.1, .08, M.camo, s * 2.75, .55, 1.6 - k * 1.15); b.rotation.z = -s * .25; turret.add(b); }
  turret.add(rbox(3.8, .9, 1.2, .1, armorM, 0, .6, -3.6)); // contrapeso traseiro
  // canhão duplo: some com o cano fino original e põe dois tubos grossos com freio de boca
  for (const c of [...pitch.children]) if (c.isMesh && c.geometry.type !== 'BoxGeometry' && c.position.z > 2) pitch.remove(c);
  const mz = [];
  for (const s of [-1, 1]) {
    const br = cyl(.36, .42, 5.2, 16, M.dark, s * .55, 0, 3.0); br.rotation.x = Math.PI / 2; pitch.add(br);
    const fb = rbox(.95, .7, .9, .08, M.metal, s * .55, 0, 5.7); pitch.add(fb); // freio de boca
    const o = new THREE.Object3D(); o.position.set(s * .55, 0, 6.3); pitch.add(o); mz.push(o);
  }
  pitch.add(rbox(2.2, 1.3, 1.6, .3, armorM, 0, 0, .3)); // mantelete grosso
  // emissor sônico: corneta em cima da torre com anéis brilhantes
  const horn = new THREE.Group(); horn.position.set(.9, 1.75, .6); turret.add(horn);
  const hb = lathe([[0, -1.2], [.35, -1.2], [.4, -.2], [.75, .6], [1.15, 1.1], [1.1, 1.15], [.3, 0], [0, 0]], 24, M.metal); hb.rotation.x = Math.PI / 2; horn.add(hb);
  for (const z of [.2, .65]) { const r = new THREE.Mesh(new THREE.TorusGeometry(.55 + z * .5, .05, 6, 24), M.glowG); r.position.z = z; horn.add(r); }
  horn.add(box(.5, .6, .9, M.dark, 0, -.55, -.6));
  const hz = new THREE.Object3D(); hz.position.set(0, 0, 1.4); horn.add(hz);
  T.muzzles = [mz, [hz]]; T.horn = horn;
  return T;
}
const BLADE_L = 5.75; // comprimento de cada pá do Harpia (raio do rotor)
function mkHeli() {
  const g = new THREE.Group(), body = new THREE.Group(); g.add(body);
  const fus = lathe([[0, -4.8], [.55, -4.4], [1.25, -2.8], [1.55, -1], [1.55, 1], [1.3, 2.6], [.85, 3.8], [0, 4.5]], 24, M.camo); fus.rotation.x = Math.PI / 2; fus.scale.set(.95, 1, 1.12); body.add(fus);
  const ck = mesh(new THREE.SphereGeometry(1.1, 18, 12), M.glass, 0, .65, 2.4); ck.scale.set(.95, .8, 1.7); body.add(ck);
  const tb = lathe([[0, 0], [.6, 0], [.42, 4], [.28, 7.4], [0, 7.6]], 14, M.camo); tb.rotation.x = -Math.PI / 2; tb.position.set(0, .35, -3.6); body.add(tb);
  const fin = rbox(.22, 2.6, 1.6, .1, M.camo, 0, 1.3, -10.4); fin.rotation.x = -.25; body.add(fin);
  body.add(rbox(3.2, .16, .9, .07, M.camo, 0, .45, -9.4));
  for (const s of [-1, 1]) { const n = mesh(new THREE.CapsuleGeometry(.48, 2.2, 4, 12), M.camo, s * .9, 1.55, -.6); n.rotation.x = Math.PI / 2; body.add(n); body.add(mesh(new THREE.SphereGeometry(.3, 10, 8), M.glowO, s * .9, 1.55, -2.2)); }
  const rotor = new THREE.Group(); rotor.position.y = 2.25; body.add(rotor);
  rotor.add(cyl(.35, .45, .6, 12, M.dark, 0, -.2, 0));
  const blades = []; // 4 pás separadas, do cubo para fora: cada uma pode quebrar (em 1/3 ou pela metade)
  for (let i = 0; i < 4; i++) { const pv = new THREE.Group(); pv.rotation.y = i * Math.PI / 2; rotor.add(pv); const b = rbox(.55, .08, BLADE_L, .04, M.dark, 0, 0, BLADE_L / 2); pv.add(b); blades.push(b); }
  const disc = mesh(new THREE.CircleGeometry(5.8, 32), new THREE.MeshBasicMaterial({ color: '#111', transparent: true, opacity: .16, depthWrite: false, side: THREE.DoubleSide })); disc.rotation.x = -Math.PI / 2; rotor.add(disc);
  const trot = new THREE.Group(); trot.position.set(.3, 1.5, -10.6); body.add(trot);
  trot.add(rbox(.08, 2.6, .25, .03, M.dark, 0, 0, 0), rbox(.08, .25, 2.6, .03, M.dark, 0, 0, 0));
  for (const s of [-1, 1]) { const sk = mesh(new THREE.CapsuleGeometry(.1, 4.6, 4, 8), M.dark, s * 1.3, -1.75, .3); sk.rotation.x = Math.PI / 2; body.add(sk); body.add(cyl(.08, .08, .9, 6, M.dark, s * 1.2, -1.3, 1.5), cyl(.08, .08, .9, 6, M.dark, s * 1.2, -1.3, -.9)); }
  body.add(rbox(4.8, .2, 1.1, .1, M.camo, 0, -.25, .4));
  const pods = [];
  for (const s of [-1, 1]) { const p = mesh(new THREE.CapsuleGeometry(.4, 1.6, 4, 12), M.dark, s * 2.4, -.55, .5); p.rotation.x = Math.PI / 2; body.add(p); const m = new THREE.Object3D(); m.position.set(s * 2.4, -.55, 1.8); body.add(m); pods.push(m); }
  body.add(mesh(new THREE.SphereGeometry(.45, 12, 10), M.dark, 0, -1.0, 3.2));
  const gun = cyl(.07, .09, 1.4, 6, M.dark, 0, -1.15, 3.9); gun.rotation.x = Math.PI / 2; body.add(gun);
  const gz = new THREE.Object3D(); gz.position.set(0, -1.15, 4.7); body.add(gz);
  body.add(mesh(new THREE.SphereGeometry(.25, 10, 8), M.lampLens, 0, -.6, 4.25));
  const lights = [mkHeadlight(body, 0, -.6, 4.4, { dist: 260, angle: .32, dy: -14, beam: 60, halo: 5 })];
  return { g, body, rotor, trot, disc, blades, muzzles: [[gz], pods], lights };
}
// modelos dos veículos extras: partes vazias onde a física espera (casco/torre/rotor)
function mkHover() {
  const g = new THREE.Group(), hull = new THREE.Group(); g.add(hull);
  const b = mkBuggy(); b.scale.setScalar(1.9); b.children.forEach(c => { if (c.geometry && c.geometry.type === 'CylinderGeometry' && Math.abs(c.position.y - .65) < .01) c.visible = false; if (c.material === M.glowM) c.visible = false; }); hull.add(b);
  const skirt = mesh(new THREE.TorusGeometry(3.2, .55, 8, 28), M.dark, 0, .55, 0); skirt.rotation.x = Math.PI / 2; skirt.scale.set(.85, 1.3, 1); hull.add(skirt);
  const glowR = mesh(new THREE.TorusGeometry(3.3, .12, 6, 28), M.glowG, 0, .25, 0); glowR.rotation.x = Math.PI / 2; glowR.scale.set(.85, 1.3, 1); hull.add(glowR);
  const turret = new THREE.Group(); turret.position.y = 3.2; hull.add(turret);
  const pitch = new THREE.Group(); turret.add(pitch); const rws = new THREE.Group(); turret.add(rws);
  rws.add(rbox(1.1, .5, 1.2, .15, M.dark, 0, 0, 0)); const mz = [];
  for (const s of [-1, 1]) { const gb = cyl(.07, .07, 1.8, 6, M.dark, s * .35, 0, 1); gb.rotation.x = Math.PI / 2; rws.add(gb); const o = new THREE.Object3D(); o.position.set(s * .35, 0, 2); rws.add(o); mz.push(o); }
  const pods = []; for (const s of [-1, 1]) { const o = new THREE.Object3D(); o.position.set(s * 2.2, 2.2, 1); hull.add(o); pods.push(o); }
  const lights = [mkHeadlight(hull, 0, 2.2, 4.2, { dist: 140, angle: .5, dy: -3, beam: 22, halo: 2 })];
  return { g, hull, turret, pitch, rws, muzzles: [mz, pods], lights };
}
function mkJet() {
  const g = new THREE.Group(), body = new THREE.Group(); g.add(body);
  const f = mkFighter(); f.scale.setScalar(1.1); f.rotation.y = Math.PI; body.add(f); // o modelo inimigo aponta para -Z
  const rotor = new THREE.Object3D(), trot = new THREE.Object3D(); body.add(rotor, trot);
  const gz = []; for (const s of [-1, 1]) { const o = new THREE.Object3D(); o.position.set(s * 1.6, -.3, 4); body.add(o); gz.push(o); }
  const pods = []; for (const s of [-1, 1]) { const o = new THREE.Object3D(); o.position.set(s * 4.5, -.5, 1); body.add(o); pods.push(o); }
  return { g, body, rotor, trot, muzzles: [gz, pods], lights: [] };
}
function mkPlayerDrone() {
  const g = new THREE.Group(), body = new THREE.Group(); g.add(body);
  const d = mkDrone(); d.scale.setScalar(1.15); body.add(d);
  const rotor = d.children[1] || new THREE.Object3D(), trot = new THREE.Object3D(); body.add(trot);
  const gz = new THREE.Object3D(); gz.position.set(0, -.6, 2); body.add(gz);
  const pods = []; for (const s of [-1, 1]) { const o = new THREE.Object3D(); o.position.set(s * 2, 0, .8); body.add(o); pods.push(o); }
  return { g, body, rotor, trot, muzzles: [[gz], pods], lights: [] };
}
function mkSaucer() {
  const g = new THREE.Group(), body = new THREE.Group(); g.add(body);
  body.add(lathe([[0, -1.4], [3, -1.3], [6.5, -.6], [7.4, 0], [6.5, .5], [3.2, 1], [0, 1.1]], 40, M.hull));
  const dome = mesh(new THREE.SphereGeometry(2.6, 24, 14, 0, TAU, 0, Math.PI / 2), M.glass, 0, 1, 0); dome.scale.y = .75; body.add(dome);
  const rotor = new THREE.Group(); body.add(rotor); // anel de luzes que gira
  for (let i = 0; i < 12; i++) { const a = i / 12 * TAU; rotor.add(mesh(new THREE.SphereGeometry(.32, 8, 6), i % 2 ? M.glowG : M.glowM, Math.cos(a) * 6.6, 0, Math.sin(a) * 6.6)); }
  const core = mesh(new THREE.SphereGeometry(1.1, 16, 10), M.glowG, 0, -1.4, 0); core.scale.y = .5; body.add(core);
  const trot = new THREE.Object3D(); body.add(trot);
  const gz = new THREE.Object3D(); gz.position.set(0, -1.6, 0); body.add(gz);
  return { g, body, rotor, trot, muzzles: [[gz], [gz], [gz]], lights: [] };
}
// BIGFOOT DE GUERRA MAPINGUARI: monster truck de sucata, linguagem visual pós-apocalíptica (criação própria):
// pneus gigantes com garras, suspensão exposta que trabalha, picape antiga rebaixada, motor com compressor saindo do capô,
// escapamentos verticais com chama, aríete de dentes, gaiola na caçamba, espinhos, latas de combustível e totem peludo no capô.
const RUST_TEX = canvasTex(256, (g, s) => {
  noiseFill(g, s, 70, 110, [1.15, .78, .55]);
  for (let i = 0; i < 260; i++) { const x = Math.random() * s, y = Math.random() * s, r = 2 + Math.random() * 14;
    const gr = g.createRadialGradient(x, y, 0, x, y, r); const c = Math.random() < .55 ? '120,58,26' : Math.random() < .5 ? '60,52,44' : '150,140,120';
    gr.addColorStop(0, `rgba(${c},.55)`); gr.addColorStop(1, `rgba(${c},0)`); g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2); }
  g.strokeStyle = 'rgba(30,22,16,.5)'; for (let i = 0; i < 40; i++) { g.lineWidth = 1 + Math.random() * 2; const y = Math.random() * s; g.beginPath(); g.moveTo(0, y); g.lineTo(s, y + (Math.random() - .5) * 20); g.stroke(); } // emendas soldadas
});
const RUST = new THREE.MeshStandardMaterial({ color: '#c08a60', map: RUST_TEX, bumpMap: RUST_TEX, bumpScale: 1.5, roughness: .8, metalness: .55 });
const RUST2 = new THREE.MeshStandardMaterial({ color: '#7d8c7a', map: RUST_TEX, roughness: .75, metalness: .5 }); // porta de outra cor
const TIRE = new THREE.MeshStandardMaterial({ color: '#1c1a18', roughness: .95 });
const CHROME = new THREE.MeshStandardMaterial({ color: '#d8d4cc', roughness: .25, metalness: 1 });
const FUR_M = new THREE.MeshStandardMaterial({ color: '#5a4630', roughness: 1, flatShading: true });
function mkBigfoot() {
  const g = new THREE.Group(), hull = new THREE.Group(); g.add(hull);
  const body = new THREE.Group(); body.position.y = 2.45; hull.add(body); // carroceria (sobe e desce na suspensão)
  // chassi tubular e eixos
  for (const s of [-1, 1]) body.add(box(.3, .35, 7.2, M.dark, s * 1.1, -.55, 0));
  for (const z of [-2.6, 2.6]) { const ax = cyl(.16, .16, 4.0, 8, M.dark, 0, -1.15, z); ax.rotation.z = Math.PI / 2; hull.add(ax); hull.add(furBallish(.36, M.dark, 0, 1.3, z)); }
  // rodas gigantes com garras + aros + suspensão
  const wheels = [], shocks = [];
  const lugGeo = new RoundedBoxGeometry(1.05, .16, .26, 2, .06);
  for (const sx of [-1, 1]) for (const z of [-2.6, 2.6]) {
    const w = new THREE.Group(); w.position.set(sx * 2.15, 1.3, z); hull.add(w);
    const t = cyl(1.22, 1.22, 1.0, 30, TIRE, 0, 0, 0); t.rotation.z = Math.PI / 2; w.add(t);
    for (const e of [-.5, .5]) { const tr = new THREE.Mesh(new THREE.TorusGeometry(1.12, .16, 10, 30), TIRE); tr.rotation.y = Math.PI / 2; tr.position.x = e; w.add(tr); }
    const lugs = new THREE.InstancedMesh(lugGeo, TIRE, 28), o = new THREE.Object3D();
    for (let k = 0; k < 28; k++) { const a = k / 28 * TAU; o.position.set(0, Math.cos(a) * 1.26, Math.sin(a) * 1.26); o.rotation.set(a, 0, 0); o.rotateY(k % 2 ? .3 : -.3); o.updateMatrix(); lugs.setMatrixAt(k, o.matrix); }
    w.add(lugs);
    const rim = cyl(.58, .58, 1.04, 20, CHROME, 0, 0, 0); rim.rotation.z = Math.PI / 2; w.add(rim);
    for (let k = 0; k < 6; k++) { const sp = box(.08, 1.0, .12, M.dark, sx * .53, 0, 0); sp.rotation.x = k / 6 * Math.PI; w.add(sp); }
    const nut = mesh(new THREE.ConeGeometry(.2, .36, 8), CHROME, sx * .62, 0, 0); nut.rotation.z = -sx * Math.PI / 2; w.add(nut);
    // amortecedor longo + mola (toros empilhados) entre o eixo e a carroceria
    const sh = new THREE.Group(); sh.position.set(sx * 1.4, 1.3, z); hull.add(sh);
    sh.add(cyl(.1, .1, 1.2, 10, CHROME, 0, .6, 0), cyl(.16, .16, .7, 10, M.glowO, 0, 1.05, 0));
    for (let k = 0; k < 5; k++) sh.add(mesh(new THREE.TorusGeometry(.22, .045, 6, 14), M.red, 0, .25 + k * .2, 0).rotateX(Math.PI / 2));
    wheels.push(w); shocks.push(sh);
  }
  // picape antiga rebaixada: cabine, capô, caçamba, para-lamas
  body.add(rbox(3.4, 1.0, 7.0, .45, RUST, 0, .25, 0));                                   // assoalho/caixa
  { const cab = lathe([[0, 0], [1.55, 0], [1.6, .3], [1.45, .8], [1.05, 1.1], [0, 1.15]], 24, RUST, 0, .75, -.2); cab.scale.set(1, 1, .72); body.add(cab); } // cabine arredondada                               // cabine (teto rebaixado)
  { const gl = lathe([[1.5, 0], [1.42, .42]], 24, M.glass, 0, 1.12, -.2); gl.scale.set(1.01, 1, .73); body.add(gl); }
  body.add(rbox(.1, .7, 1.4, .05, RUST2, 1.6, .55, -.2));                              // porta de outra cor
  { const hood = mesh(new THREE.CapsuleGeometry(1.25, 1.6, 6, 16), RUST, 0, .95, 2.25); hood.rotation.x = Math.PI / 2; hood.scale.set(1.15, 1, .55); body.add(hood); } // capô abaulado                                // capô
  for (const sx of [-1, 1]) for (const z of [-2.6, 2.6]) { const f = new THREE.Mesh(new THREE.CylinderGeometry(1.45, 1.45, 1.15, 20, 1, true, 0, Math.PI), RUST); f.rotation.z = Math.PI / 2; f.rotation.y = 0; f.position.set(sx * 2.15, -1.15, z); f.material.side = THREE.DoubleSide; body.add(f); }
  // motor exposto com compressor (blower), admissões em sino e correia
  const eng = new THREE.Group(); eng.position.set(0, 1.45, 2.3); body.add(eng);
  eng.add(rbox(1.4, .6, 1.4, .1, M.dark, 0, .2, 0), rbox(1.0, .5, .9, .08, CHROME, 0, .7, 0));
  for (let k = 0; k < 5; k++) eng.add(box(1.04, .04, .06, M.dark, 0, .7, -.36 + k * .18));
  for (const s of [-1, 1]) { eng.add(cyl(.16, .16, .5, 10, CHROME, s * .22, 1.15, 0)); eng.add(mesh(new THREE.ConeGeometry(.28, .3, 12, 1, true), CHROME, s * .22, 1.5, 0).rotateX(Math.PI)); }
  eng.add(mesh(new THREE.TorusGeometry(.32, .05, 6, 14), M.dark, .55, .45, .5).rotateY(Math.PI / 2));
  // escapamentos verticais atrás da cabine, com bico de chama
  const flames = [];
  for (const s of [-1, 1]) { const ex = cyl(.17, .17, 2.2, 10, CHROME, s * 1.2, 2.3, -1.4); body.add(ex);
    const fl = mesh(new THREE.ConeGeometry(.2, .9, 8), M.glowO, s * 1.2, 3.8, -1.4); fl.visible = false; body.add(fl); flames.push(fl); }
  // aríete frontal com dentes
  body.add(rbox(4.0, .8, .5, .1, M.dark, 0, -.1, 3.75));
  for (let k = 0; k < 7; k++) { const c = mesh(new THREE.ConeGeometry(.17, .7, 6), CHROME, -1.8 + k * .6, -.1, 4.25); c.rotation.x = Math.PI / 2; body.add(c); }
  for (const s of [-1, 1]) { const st = cyl(.08, .08, 1.2, 6, M.dark, s * 1.2, 0, 3.3); st.rotation.x = Math.PI / 2; body.add(st); }
  // gaiola sobre cabine e caçamba
  for (const z of [-3.2, -2.2, -1.2]) { body.add(cyl(.07, .07, 1.8, 6, M.dark, -1.45, 1.6, z), cyl(.07, .07, 1.8, 6, M.dark, 1.45, 1.6, z)); const tp = cyl(.07, .07, 2.9, 6, M.dark, 0, 2.5, z); tp.rotation.z = Math.PI / 2; body.add(tp); }
  for (const s of [-1, 1]) { const lt = cyl(.07, .07, 2.0, 6, M.dark, s * 1.45, 2.5, -2.2); lt.rotation.x = Math.PI / 2; body.add(lt); }
  // espinhos nos para-lamas traseiros e latas de combustível, pneu reserva
  for (const s of [-1, 1]) for (let k = 0; k < 4; k++) { const sp = mesh(new THREE.ConeGeometry(.12, .55, 5), CHROME, s * 3.0, -.3 + k * .05, -3.4 + k * .45); sp.rotation.z = -s * Math.PI / 2; body.add(sp); }
  for (const s of [-1, 1]) { body.add(cyl(.3, .3, .8, 10, M.red, s * .9, 1.15, -3.0)); body.add(mesh(new THREE.TorusGeometry(.12, .03, 4, 8), M.dark, s * .9, 1.6, -3.0)); }
  const spare = cyl(.9, .9, .5, 16, TIRE, 0, 1.2, -3.55); spare.rotation.x = Math.PI / 2; body.add(spare);
  // totem peludo "Mapinguari" no capô, com olhos acesos
  const tot = new THREE.Group(); tot.position.set(0, 1.55, 3.3); body.add(tot);
  tot.add(mesh(new THREE.IcosahedronGeometry(.45, 1), FUR_M, 0, .3, 0)); for (const s of [-1, 1]) tot.add(mesh(new THREE.SphereGeometry(.07, 6, 4), M.glowO, s * .16, .38, .38));
  for (const s of [-1, 1]) { const h = mesh(new THREE.ConeGeometry(.08, .55, 6), M.white, s * .42, .55, 0); h.rotation.z = -s * .9; tot.add(h); }
  // barra de faróis no teto
  for (let k = 0; k < 4; k++) { const l = cyl(.16, .16, .22, 10, M.dark, -.75 + k * .5, 1.92, .55); l.rotation.x = Math.PI / 2; body.add(l, mesh(new THREE.CircleGeometry(.13, 10), M.lampLens, -.75 + k * .5, 1.92, .67)); }
  // torre giratória no teto: metralhadora + lançador de 4 morteiros (sobe e desce com a mira)
  const turret = new THREE.Group(); turret.position.set(0, 4.3, -2.3); hull.add(turret);
  turret.add(cyl(.7, .8, .25, 16, M.dark, 0, 0, 0));
  const rws = new THREE.Group(); rws.position.set(-.5, .55, 0); turret.add(rws);
  rws.add(rbox(.5, .4, 1.0, .06, M.dark, 0, 0, .2)); for (const s of [-1, 1]) { const b = cyl(.06, .06, 1.6, 6, M.dark, s * .12, 0, 1.2); b.rotation.x = Math.PI / 2; rws.add(b); }
  const mg = [new THREE.Object3D()]; mg[0].position.set(0, 0, 2.1); rws.add(mg[0]);
  const pitch = new THREE.Group(); pitch.position.set(.55, .6, 0); turret.add(pitch);
  pitch.add(rbox(1.0, .9, 1.1, .1, RUST, 0, 0, 0)); const pods = [];
  for (let k = 0; k < 4; k++) { const x = (k % 2 ? .22 : -.22), y = k < 2 ? .2 : -.2; const t = cyl(.15, .15, 1.3, 10, M.dark, x, y, .5); t.rotation.x = Math.PI / 2; pitch.add(t); const o = new THREE.Object3D(); o.position.set(x, y, 1.2); pitch.add(o); pods.push(o); }
  const lights = [mkHeadlight(body, -1.0, .5, 3.4, { dist: 150, angle: .5, dy: -3, beam: 24, halo: 2 }), mkHeadlight(body, 1.0, .5, 3.4, { dist: 150, angle: .5, dy: -3, beam: 24, halo: 2 })];
  lights[1].noShadow = true;
  return { g, hull, body, turret, pitch, rws, wheels, shocks, flames, truck: true, muzzles: [mg, pods], lights };
}
function furBallish(r, mat, x, y, z) { return mesh(new THREE.SphereGeometry(r, 10, 8), mat, x, y, z); }
// pneus giram com a velocidade, carroceria balança na suspensão (inclina ao acelerar/frear), chama no escapamento ao acelerar
function walkAnim(v, dt) {
  const m = v.m, sp = v.speed || 0;
  for (const w of m.wheels) w.rotation.x += sp / (m.wheelR || 1.25) * dt;
  v.sOld ??= sp; const acc = (sp - v.sOld) / Math.max(dt, 1e-3); v.sOld = sp;
  v.pitchB = lerp(v.pitchB || 0, clamp(-acc * .006, -.08, .08), Math.min(1, 6 * dt));
  v.bob = (v.bob || 0) + dt * (4 + Math.abs(sp) * .4);
  const rough = Math.min(1, Math.abs(sp) / 15) * .12;
  v.squash = Math.max(0, (v.squash || 0) - dt * 2.2); const sq = Math.sin(Math.min(1, v.squash) * Math.PI / 2), air = v.air ? 1 : 0;
  v.airLeg = lerp(v.airLeg || 0, air, Math.min(1, dt * 6)); // no ar a suspensão estica; no pouso afunda e volta
  const rr = v.air ? 0 : rough;
  const ks = m.susp || 1; m.body.rotation.x = v.pitchB; m.body.position.y = (m.bodyY || 2.45) + (Math.sin(v.bob * 2.3) * rr - sq * .6 + v.airLeg * .32) * ks; m.body.rotation.z = Math.sin(v.bob * 1.3) * rr * .4 + (v.lean || 0);
  for (const sh of m.shocks) sh.scale.y = 1 - Math.sin(v.bob * 2.3) * rr * 1.5 - sq * .4 + v.airLeg * .25;
  const fire = v === player && acc > 4 && sp > 3; for (const f of m.flames) { f.visible = fire && Math.random() < .8; f.scale.setScalar(rand(.7, 1.3)); }
}
// BUGGY CORISCO (P180): buggy de dunas leve que derrapa — gaiola tubular, motor traseiro com reator Ossari aproveitado (anel ciano),
// aerofólio, metralhadora giratória e emissor de bolas de energia no teto
const SAND = new THREE.MeshStandardMaterial({ color: '#d29a2e', roughness: .5, metalness: .35 }), CYAN_GLOW = glow(.25, 2.4, 3.4); SAND.userData.shared = CYAN_GLOW.userData.shared = true;
function mkCorisco() {
  const g = new THREE.Group(), hull = new THREE.Group(); g.add(hull);
  const body = new THREE.Group(); body.position.y = 1.25; hull.add(body);
  const wheels = [], shocks = [];
  for (const sx of [-1, 1]) for (const z of [-1.55, 1.6]) {
    const big = z < 0, r = big ? .8 : .7, w = new THREE.Group(); w.position.set(sx * 1.38, r, z); hull.add(w);
    const t = cyl(r, r, big ? .62 : .5, 22, TIRE, 0, 0, 0); t.rotation.z = Math.PI / 2; w.add(t);
    for (let k = 0; k < 10; k++) { const lug = box(big ? .64 : .52, .1, .2, TIRE, 0, 0, 0); const a = k / 10 * TAU; lug.position.set(0, Math.cos(a) * r, Math.sin(a) * r); lug.rotation.x = a; w.add(lug); }
    const rim = cyl(r * .52, r * .52, (big ? .62 : .5) + .04, 14, CHROME, 0, 0, 0); rim.rotation.z = Math.PI / 2; w.add(rim);
    const sh = new THREE.Group(); sh.position.set(sx * .95, r, z); hull.add(sh); sh.add(cyl(.06, .06, .8, 8, CHROME, 0, .4, 0), cyl(.11, .11, .4, 8, M.red, 0, .55, 0));
    wheels.push(w); shocks.push(sh);
  }
  body.add(rbox(1.9, .45, 3.9, .18, SAND, 0, 0, 0));                                   // banheira
  { const nose = rbox(1.6, .36, 1.25, .14, SAND, 0, -.02, 2.35); nose.rotation.x = .2; body.add(nose); // bico baixo, inclinado para a frente
    const bar = cyl(.07, .07, 1.9, 8, M.dark, 0, -.22, 3.05); bar.rotation.z = Math.PI / 2; body.add(bar); // para-choque tubular
    for (const sx of [-1, 1]) { const st = cyl(.06, .06, .7, 6, M.dark, sx * .7, -.16, 2.75); st.rotation.x = Math.PI / 2; body.add(st); } }
  for (const sx of [-1, 1]) { body.add(rbox(.35, .35, 2.2, .12, SAND, sx * 1.05, .05, .1)); body.add(box(.08, .5, .9, M.dark, sx * 1.05, .25, 1.6)); } // laterais e para-lamas
  for (const sx of [-1, 1]) body.add(rbox(.55, .5, .6, .15, M.dark, sx * .4, .45, -.2)); // bancos
  // gaiola tubular
  const tube = (a, b) => { const d = V3().subVectors(b, a), c = cyl(.06, .06, d.length(), 6, M.dark, (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2); c.quaternion.setFromUnitVectors(V3(0, 1, 0), d.normalize()); body.add(c); };
  const P = (x, y, z) => V3(x, y, z);
  for (const sx of [-1, 1]) { tube(P(sx * .85, .2, .9), P(sx * .7, 1.35, .2)); tube(P(sx * .7, 1.35, .2), P(sx * .7, 1.35, -.9)); tube(P(sx * .7, 1.35, -.9), P(sx * .85, .2, -1.5)); tube(P(sx * .85, .2, 1.8), P(sx * .7, 1.35, .2)); }
  tube(P(-.7, 1.35, .2), P(.7, 1.35, .2)); tube(P(-.7, 1.35, -.9), P(.7, 1.35, -.9)); tube(P(-.7, 1.35, .2), P(.7, 1.35, -.9));
  // motor traseiro + reator Ossari aproveitado
  const eng = new THREE.Group(); eng.position.set(0, .45, -1.75); body.add(eng);
  eng.add(rbox(1.2, .55, .9, .1, M.dark, 0, 0, 0), rbox(.8, .3, .6, .06, CHROME, 0, .38, 0));
  const ring = mesh(new THREE.TorusGeometry(.42, .09, 8, 22), CYAN_GLOW, 0, .25, -.55); eng.add(ring, mesh(new THREE.SphereGeometry(.22, 12, 8), CYAN_GLOW, 0, .25, -.55));
  const flames = []; for (const sx of [-1, 1]) { const ex = cyl(.09, .09, .9, 8, CHROME, sx * .5, .1, -.7); ex.rotation.x = Math.PI / 2 - .4; eng.add(ex); const fl = mesh(new THREE.ConeGeometry(.12, .6, 8), M.glowO, sx * .5, .28, -1.2); fl.rotation.x = -Math.PI / 2 - .4; fl.visible = false; eng.add(fl); flames.push(fl); }
  // aerofólio
  for (const sx of [-1, 1]) body.add(box(.06, .6, .12, M.dark, sx * .7, 1.0, -2.05)); body.add(rbox(1.9, .08, .5, .03, SAND, 0, 1.32, -2.1));
  // faróis redondos no santo-antônio
  for (const sx of [-1, 1]) { const l = cyl(.14, .14, .18, 10, M.dark, sx * .45, 1.48, .28); l.rotation.x = Math.PI / 2; body.add(l, mesh(new THREE.CircleGeometry(.11, 10), M.lampLens, sx * .45, 1.48, .38)); }
  // torre no teto: metralhadora giratória (6 canos) + emissor de bolas de energia
  const turret = new THREE.Group(); turret.position.set(0, 2.75, -.35); hull.add(turret);
  turret.add(cyl(.38, .44, .16, 14, M.dark, 0, 0, 0));
  const rws = new THREE.Group(); rws.position.set(-.32, .3, 0); turret.add(rws);
  rws.add(rbox(.34, .3, .6, .05, M.dark, 0, 0, .05)); const gat = new THREE.Group(); gat.position.set(0, 0, .75); rws.add(gat);
  for (let k = 0; k < 6; k++) { const a = k / 6 * TAU, b = cyl(.035, .035, 1.0, 5, M.dark, Math.cos(a) * .08, Math.sin(a) * .08, 0); b.rotation.x = Math.PI / 2; gat.add(b); }
  const mg = [new THREE.Object3D()]; mg[0].position.set(0, 0, 1.3); rws.add(mg[0]);
  const pitch = new THREE.Group(); pitch.position.set(.32, .32, 0); turret.add(pitch);
  { const c = cyl(.16, .2, .9, 10, M.dark, 0, 0, .35); c.rotation.x = Math.PI / 2; pitch.add(c); for (let k = 0; k < 3; k++) pitch.add(mesh(new THREE.TorusGeometry(.2, .035, 6, 14), CYAN_GLOW, 0, 0, .1 + k * .22)); pitch.add(mesh(new THREE.SphereGeometry(.17, 12, 8), CYAN_GLOW, 0, 0, .85)); }
  const om = [new THREE.Object3D()]; om[0].position.set(0, 0, 1.05); pitch.add(om[0]);
  const lights = [mkHeadlight(body, -.45, 1.48, .4, { dist: 120, angle: .45, dy: -3, beam: 20, halo: 1.6 }), mkHeadlight(body, .45, 1.48, .4, { dist: 120, angle: .45, dy: -3, beam: 20, halo: 1.6 })];
  lights[1].noShadow = true;
  return { g, hull, body, turret, pitch, rws, gat, wheels, shocks, flames, truck: true, bodyY: 1.25, wheelR: .75, susp: .5, muzzles: [mg, om], lights };
}
// MODELOS EXTERNOS (P172): assets/models/<slot>.glb troca o visual procedural do veículo, se o arquivo existir.
// assets/models/slots.json diz quais existem (gerado por tools/gerar-slots.js), para o jogo não pedir arquivo que não há.
// Partes com nome no .glb seguem as juntas do jogo: torre, canhao, metralhadora, rotor, rotor_cauda, roda_*, muzzle_<arma>*.
const MODEL_SLOTS = { turret: 'torreta', tank: 'tanque', heavy: 'tanque_pesado', heli: 'heli', hover: 'aerodeslizador', jet: 'caca', saucer: 'disco',
  corisco: 'carro_deslizante', bigfoot: 'bigfoot', drone: 'drone', aadrone: 'torre_antidrone' };
const EXT = { list: null, gltf: {} };
const MAKE = { corisco: mkCorisco, bigfoot: mkBigfoot, aadrone: mkTurret, turret: mkTurret, tank: mkTank, heavy: mkHeavy, heli: mkHeli, hover: mkHover, jet: mkJet, drone: mkPlayerDrone, saucer: mkSaucer };

let player = null;
const vehicles = [];
// altura da torre: alguns metros acima da construção mais alta da base (visão livre sobre o mapa)
// campo de visão livre: tira árvores e pedras altas dos corredores por onde os inimigos de chão chegam
// (±9° até 560 m) e de perto dos heliportos/pátios, para que nada fique entre a mira e o alvo
const _hz = new THREE.Matrix4().makeScale(0, 0, 0);
function hideEnv(o) { for (const [im, idx] of o.parts || []) { im.setMatrixAt(idx, _hz); im.instanceMatrix.needsUpdate = true; } for (const g of o.objs || []) g.visible = false; if (o.glow) for (const g of o.glow) g.visible = false; o.alive = false; } // nunca deixa objeto visível e 'morto' (fantasma que o tiro atravessa)
function clearSightlines() {
  const dirs = (G.groundDirs || []).map(a => a * DEG); let n = 0;
  for (const o of ENV.list) {
    if (!o.alive || (o.h || 0) < 1.2) continue;
    const d = Math.hypot(o.x, o.z); let hit = false;
    if (d > 90 && d < 560) { const az = Math.atan2(o.x, o.z); for (const a of dirs) if (Math.abs(angDiff(az, a)) < 9 * DEG + 6 / d) { hit = true; break; } }
    if (!hit) for (const k in PADS) { const pd = PADS[k]; if (Math.hypot(o.x - pd[0], o.z - pd[1]) < (o.prop ? (o.r || 2) + 6 : 26)) { hit = true; break; } } // objetos da base (caminhões, caixas, postes) só saem se estiverem EM CIMA da área do veículo
    if (hit) { hideEnv(o); n++; }
  }
  return n;
}
function towerHeight() { let top = 0; for (const b of buildings) top = Math.max(top, (b.height || 0) * (b.mesh ? b.mesh.scale.y : 1)); return clamp(top - 3, 6, 18); }
function createVehicle(kind) {
  FLARES_DIRTY = true;
  const m = MAKE[kind](); shadowAll(m.g);
  const [px, pz, yaw] = PADS[kind];
  const def0 = VEH[kind], cls = def0.cls || kind;
  const tower = cls === 'turret' ? towerHeight() : 0;
  const y = region.baseH + (cls === 'turret' ? 1.4 : cls === 'heli' ? 2.0 : 0) + (def0.yOff || 0) + tower;
  if (tower) { // pedestal de concreto com escada de serviço: a torre fica acima de todos os prédios
    const ped = rbox(7.6, tower + 1.4, 7.6, .3, M.concrete || M.dark, 0, -(tower + 1.4) / 2, 0); m.g.add(ped); // pedestal quadrado
    for (const s of [-1, 1]) { m.g.add(box(7.7, .16, .16, M.glowG, 0, -tower * .5, s * 3.86), box(.16, .16, 7.7, M.glowG, s * 3.86, -tower * .5, 0)); }
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) m.g.add(box(.5, tower + 1.4, .5, M.dark, sx * 3.7, -(tower + 1.4) / 2, sz * 3.7)); // colunas de canto
    for (let i = 0; i < Math.floor(tower / 1.2); i++) m.g.add(box(1.2, .1, .3, M.dark, 0, -tower - 1 + i * 1.2, 3.95));
  }
  m.g.position.set(px, y, pz);
  if (cls === 'tank' && m.hull) m.hull.rotation.y = yaw; // já nasce virado para a vaga (o veículo em espera não roda o update; senão ficava de lado, com os faróis cruzando a vaga vizinha)
  const def = VEH[kind];
  const v = { kind, cls, def, m, group: m.g, pos: m.g.position, vel: V3(), hp: def.hp, maxHp: def.hp, radius: def.radius, yaw, aimYaw: yaw, aimPitch: .12,
    speed: 0, cool: def.weapons.map(() => 0), ammo: def.weapons.map(w => w.ammo ?? Infinity), reloadT: def.weapons.map(() => 0), alive: true, mi: def.weapons.map(() => 0), rapid: 0 };
  world.add(m.g); vehicles.push(v); if (G.tech && G.tech.blind) techArmor(v);
  for (const hl of m.lights || []) { hl.v = v; VEH_LIGHTS.push(hl); }
  applyVehLights(); applyExternalModel(v); return v;
}
async function extSlots() {
  if (!EXT.list) EXT.list = fetch('assets/models/slots.json', { cache: 'no-cache' }).then(r => r.ok ? r.json() : {}).catch(() => ({}));
  return EXT.list;
}
async function applyExternalModel(v) {
  const slot = MODEL_SLOTS[v.kind]; if (!slot) return;
  let info; try { info = (await extSlots())[slot]; } catch (e) { return; }
  if (!info) return; if (typeof info === 'string') info = { arquivo: info };
  try {
    EXT.gltf[slot] ||= import('three/addons/loaders/GLTFLoader.js').then(({ GLTFLoader }) => new GLTFLoader().loadAsync('assets/models/' + (info.arquivo || slot + '.glb')));
    const gltf = await EXT.gltf[slot]; if (!v.alive || !vehicles.includes(v)) return;
    const m = v.m, root = m.hull || m.g, ext = gltf.scene.clone(true);
    // pose de repouso: veículo na origem, sem giro, juntas zeradas (as medidas e os encaixes saem no referencial do modelo, frente em +Z)
    const joints = [m.turret, m.yaw, m.pitch, m.rws, m.rotor, m.trot, ...(m.wheels || [])].filter(Boolean), saved = joints.map(j => j.rotation.clone());
    const gp = m.g.position.clone(), gq = m.g.quaternion.clone(), hq = m.hull ? m.hull.quaternion.clone() : null;
    m.g.position.set(0, 0, 0); m.g.quaternion.identity(); if (m.hull) m.hull.quaternion.identity(); joints.forEach(j => j.rotation.set(0, 0, 0)); m.g.updateMatrixWorld(true);
    const box = new THREE.Box3(), procMeshes = [], skip = new Set();
    for (const h of m.lights || []) { skip.add(h.halo); skip.add(h.beam); } // halo e feixe de luz não contam no tamanho e não somem
    m.g.traverse(o => { if ((o.isMesh || o.isInstancedMesh) && o.visible && o.material !== M.lampLens && !skip.has(o)) { procMeshes.push(o); box.expandByObject(o); } });
    const eb = new THREE.Box3().setFromObject(ext), es = eb.getSize(V3()), ps = box.getSize(V3());
    const k = info.escala || Math.max(ps.x, ps.z) / Math.max(es.x, es.z, 1e-3); // sem escala própria: ocupa o mesmo tamanho do modelo do jogo
    ext.scale.setScalar(k); if (info.giro) ext.rotation.y = info.giro * DEG;
    const pc = box.getCenter(V3()), ec = eb.getCenter(V3());
    ext.position.set(pc.x - ec.x * k, box.min.y - eb.min.y * k + (info.y || 0), pc.z - ec.z * k);
    root.add(ext); ext.updateMatrixWorld(true);
    // partes móveis: passam para a junta do jogo mantendo a posição
    const named = []; ext.traverse(o => { if (o !== ext && o.name) named.push(o); });
    const mz = {};
    for (const o of named) {
      const n = o.name.toLowerCase();
      const J = /^(torre|turret)/.test(n) ? m.turret || m.yaw : /^(canhao|canhão|pitch)/.test(n) ? m.pitch : /^(metralhadora|rws)/.test(n) ? m.rws || m.pitch
        : /^rotor_cauda/.test(n) ? m.trot : /^rotor/.test(n) ? m.rotor : null;
      if (J) J.attach(o);
      else if (/^(roda|wheel)/.test(n) && m.wheels) { root.attach(o); m.wheels.push(o); }
      const mm = /^muzzle_(\d)/.exec(n); if (mm) (mz[mm[1]] ||= []).push(o);
    }
    for (const i in mz) if (m.muzzles[i]) m.muzzles[i] = mz[i];
    ext.traverse(o => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; } });
    for (const o of procMeshes) o.visible = false; // some o modelo procedural (luzes e bocas de tiro continuam)
    if (m.flames) m.flames.length = 0;
    m.g.position.copy(gp); m.g.quaternion.copy(gq); if (m.hull) m.hull.quaternion.copy(hq); joints.forEach((j, i) => j.rotation.copy(saved[i])); m.g.updateMatrixWorld(true);
    m.ext = ext; FLARES_DIRTY = true;
  } catch (e) { console.warn('Modelo externo ' + slot + ' não carregado:', e && e.message || e); }
}

// ============================================================ inimigos
const ENEMY = {
  fighter: { name: 'Caça Lâmina', mass: 12000, hp: 50, atk: 35,  radius: 5.5, size: 1.6, score: 100, air: true },
  bomber: { name: 'Colosso', mass: 90000, hp: 320, atk: 170,  radius: 13, size: 3.2, score: 400, air: true },
  crawler: { name: 'Rastejador', mass: 35000, hp: 150, atk: 32,  radius: 3.8, size: 1.8, score: 150, air: false },
  buggy: { name: 'Saqueador', mass: 5000, hp: 50, atk: 9,  radius: 2.6, size: 1.1, score: 90, air: false },
  dropship: { name: 'Nave-matriz', mass: 2000000, hp: 4000, atk: 260,  radius: 26, size: 6, score: 3000, air: true },
  drone: { name: 'Drone explosivo', mass: 400, hp: 22, atk: 130,  radius: 2.4, size: .9, score: 60, air: true },
  saucer: { name: 'Disco Ossari', mass: 30000, hp: 620, atk: 85,  radius: 8, size: 2.4, score: 700, air: true },
  power: { name: 'Bônus', mass: 50, hp: 1, radius: 3, size: .5, score: 0, air: true }
};
// asa aerodinâmica: planta enflechada e afilada (bordo de ataque/fuga entre raiz e ponta), espessura com bordas arredondadas (bevel)
// le/te = [[x_raiz, z], [x_ponta, z]] no plano da asa; s = lado (+1/-1)
function wingGeo(s, le, te, th) {
  const sh = new THREE.Shape();
  sh.moveTo(s * le[0][0], le[0][1]); sh.quadraticCurveTo(s * (le[0][0] + le[1][0]) * .5, (le[0][1] + le[1][1]) * .5 + .25, s * le[1][0], le[1][1]);
  sh.quadraticCurveTo(s * (le[1][0] + .25), (le[1][1] + te[1][1]) * .5, s * te[1][0], te[1][1]); // ponta arredondada
  sh.lineTo(s * te[0][0], te[0][1]); sh.closePath();
  const ge = new THREE.ExtrudeGeometry(sh, { depth: th, bevelEnabled: true, bevelThickness: th * .9, bevelSize: Math.min(.12, th * 1.4), bevelSegments: 3, curveSegments: 8 });
  ge.translate(0, 0, -th / 2); ge.rotateX(Math.PI / 2); // forma XY -> plano XZ (y do desenho vira z da nave)
  ge.computeVertexNormals(); return ge;
}
function mkFighter() {
  const g = new THREE.Group();
  const b = mesh(new THREE.OctahedronGeometry(1.6, 0), M.hull); b.scale.set(1, .55, 3.2); g.add(b);
  for (const s of [-1, 1]) {
    const w = mesh(wingGeo(s, [[.9, 1.6], [6.3, -2.5]], [[.9, -2.9], [6.3, -3.7]], .1), M.hull2); w.rotation.z = s * -.07; g.add(w); // asa enflechada e afilada
    const wl = mesh(wingGeo(1, [[0, .5], [1.1, -.2]], [[0, -.6], [1.1, -.55]], .05), M.hull2, s * 6.3, -.2, -3.1); wl.rotation.z = s * Math.PI / 2 - s * .25; g.add(wl); // winglet
    const fin = mesh(wingGeo(1, [[0, -1.6], [1.5, -3.6]], [[0, -4.1], [1.5, -4.5]], .05), M.hull2, s * .7, .25, 0); fin.rotation.z = s * Math.PI / 2 - s * .45; g.add(fin); // deriva inclinada
    const cn = mesh(wingGeo(s, [[.5, 3.2], [1.9, 2.2]], [[.5, 2.2], [1.9, 1.9]], .05), M.hull2, 0, .05, 0); g.add(cn); // canard
    const tip = cyl(.12, .12, 1.6, 8, M.dark, s * 6.1, -.5, -3.1); tip.rotation.x = Math.PI / 2; g.add(tip);
    g.add(starSprite('#ff5ad8', 5, s * 6.1, -.5, -3.9)); // luz de navegação na ponta da asa
  }
  const eng = mesh(new THREE.SphereGeometry(.7, 16, 12), M.glowG, 0, 0, -4.7); eng.scale.z = 1.5; g.add(eng);
  g.add(starSprite('#7dffb0', 9, 0, 0, -5.6));
  g.add(starSprite('#ff7ae0', 3.5, 0, .55, 2.4));
  return g;
}
function mkBomber() {
  const g = new THREE.Group();
  const h = cyl(10, 14, 4, 6, M.hull); g.add(h);
  g.add(mesh(new THREE.SphereGeometry(6.5, 16, 8, 0, TAU, 0, Math.PI / 2), M.hull2, 0, 2, 0));
  const ring = mesh(new THREE.TorusGeometry(12.5, .6, 6, 30), M.glowM, 0, -1.5, 0); ring.rotation.x = Math.PI / 2; g.add(ring);
  for (let i = 0; i < 6; i++) { const a = i / 6 * TAU; g.add(mesh(new THREE.SphereGeometry(1.4, 10, 8), M.glowG, Math.cos(a) * 8, -2.6, Math.sin(a) * 8)); }
  for (const s of [-1, 1]) { const sp = box(1.2, 1.2, 10, M.hull2, s * 4, 0, 11); sp.rotation.y = s * -.2; g.add(sp); }
  return g;
}
function mkCrawler() {
  const g = new THREE.Group();
  const b = mesh(new THREE.DodecahedronGeometry(2.6, 0), M.hull); b.scale.set(1.3, .6, 1.6); b.position.y = 1.5; g.add(b);
  const u = cyl(2.6, 1.8, .4, 16, M.glowG, 0, .2, 0); g.add(u);
  for (const s of [-1, 1]) { const f = box(.5, .6, 3.6, M.hull2, s * 2.9, 1.1, .4); f.rotation.y = s * .25; g.add(f); }
  const t = mesh(new THREE.SphereGeometry(.8, 10, 8), M.glowM, 0, 2.5, 2.6); g.add(t);
  g.add(box(.5, 2.4, .5, M.hull2, 0, 3, -1.6));
  return g;
}
// Saqueador: veículo terrestre leve e rápido (4 rodas, canhão de plasma no teto)
function mkBuggy() {
  const g = new THREE.Group();
  const b = mesh(new THREE.OctahedronGeometry(1.6, 0), M.hull); b.scale.set(1.2, .45, 2.1); b.position.y = 1.2; g.add(b);
  for (const sx of [-1.5, 1.5]) for (const sz of [-1.5, 1.6]) { const w = cyl(.65, .65, .5, 10, M.dark, sx, .65, sz); w.rotation.z = Math.PI / 2; g.add(w); }
  g.add(cyl(.18, .18, 1.8, 6, M.hull2, 0, 1.9, .4).rotateX(Math.PI / 2));
  g.add(mesh(new THREE.SphereGeometry(.35, 10, 8), M.glowM, 0, 1.75, -.6));
  return g;
}
function mkDropship() {
  const g = new THREE.Group();
  const core = cyl(14, 18, 50, 6, M.hull); core.rotation.x = Math.PI / 2; g.add(core);
  const nose = mesh(new THREE.ConeGeometry(14, 22, 6), M.hull2, 0, 0, 36); nose.rotation.x = Math.PI / 2; g.add(nose);
  const ring = mesh(new THREE.TorusGeometry(26, 1.6, 8, 40), M.glowM, 0, 0, -4); g.add(ring);
  g.userData.ring = ring;
  for (let i = 0; i < 6; i++) { const a = i / 6 * TAU; const v = box(3, 3, 14, M.glowG, Math.cos(a) * 15, Math.sin(a) * 15, -18); g.add(v); }
  for (let i = 0; i < 8; i++) { const a = i / 8 * TAU; const sp = box(2, 2, 22, M.hull2, Math.cos(a) * 17, Math.sin(a) * 17, 6); sp.rotation.set(Math.sin(a) * .2, Math.cos(a) * .2, 0); g.add(sp); }
  g.add(mesh(new THREE.SphereGeometry(6, 16, 12), M.glowM, 0, -12, 4));
  return g;
}
function mkDrone() {
  const g = new THREE.Group();
  g.add(mesh(new THREE.SphereGeometry(1.5, 14, 10), M.drone));
  const r = mesh(new THREE.TorusGeometry(2.4, .2, 6, 20), M.glowO); r.rotation.x = Math.PI / 2; g.add(r);
  g.add(box(4, .2, .4, M.dark));
  g.add(starSprite('#ffb050', 7)); // luz que pisca (índice 3)
  return g;
}
const POWERS = { repair: { col: [.6, 5, 1], txt: 'Reparo +35%' }, ammo: { col: [.6, 1.6, 5], txt: 'Mísseis recarregados' }, rapid: { col: [5, 3.6, .4], txt: 'Cadência dupla por 15 s' } };
const TEMPL = {};
// disco inimigo: o mesmo casco do disco Ossari, com luzes vermelho-violeta e núcleo que carrega o raio
function mkEnemySaucer() {
  const g = mkSaucer().g; g.scale.setScalar(1.15);
  g.traverse(o => { if (o.isMesh && o.material && o.material.emissive !== undefined || (o.isMesh && o.material && o.material.color && o.material.type === 'MeshBasicMaterial')) {
    const m = o.material.clone(); if (m.type === 'MeshBasicMaterial') m.color.setRGB(2.4, .45, 1.6); o.material = m; } });
  return g;
}
// inimigos sofrem só ~55% da neblina: continuam visíveis de longe (silhueta escurecida em vez de sumir no horizonte)
const ENEMY_FOG = .55;
function enemyFogMat(m, mm) {
  if (!m || m.isShaderMaterial) return m;
  if (mm.has(m)) return mm.get(m);
  const c = m.clone(); c.userData = Object.assign({}, m.userData);
  c.onBeforeCompile = sh => { sh.fragmentShader = sh.fragmentShader.replace('#include <fog_fragment>', `#ifdef USE_FOG
  #ifdef FOG_EXP2
    float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
  #else
    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
  #endif
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor * ${ENEMY_FOG.toFixed(2)} );
#endif`); };
  c.customProgramCacheKey = () => 'enemyFog';
  mm.set(m, c); return c;
}
function templates() {
  for (const [k, f] of Object.entries({ fighter: mkFighter, bomber: mkBomber, crawler: mkCrawler, buggy: mkBuggy, dropship: mkDropship, drone: mkDrone, saucer: mkEnemySaucer })) {
    const t = f(), mm = new Map();
    t.traverse(o => { if (o.isMesh) { o.castShadow = true; o.geometry.userData = {}; o.userData.shared = true; o.material = Array.isArray(o.material) ? o.material.map(m => enemyFogMat(m, mm)) : enemyFogMat(o.material, mm); } }); TEMPL[k] = t;
  }
}
templates();
const enemies = [];
const MISSILE_RANGE = 2000, RADAR_RANGE = 2000, LOCK_RANGE = 1100; // mísseis perseguidores e radar: 2 km; travar míssil: até 1,1 km
// míssil de chão (Jaguar, Sucuri): sai reto pela mira até 400 m com linha livre; sobe (15° a 400 m → 37° a 900 m) se o alvo estiver longe ou atrás de morro
const MSL_PERTO = 400, MSL_LIVRE = .6, MSL_MAX = 60 * DEG, MSL_LONGE0 = 15 * DEG, MSL_LONGE1 = Math.atan(.75), MSL_BASE = Math.atan(.9);
const mslFolga = d => clamp(3 + d * .06, 3, 12); // folga sobre a crista: 3 m junto da boca, 12 m a partir de 150 m
// raio de nascimento: ~1 km além do que a névoa deixa ver (ar até 2,5 km; chão até a borda do mapa)
function visRange() { return clamp(1.6 / Math.max(S.fogDensity || .001, .0003), 500, 1500); }
function spawnR(ground) { const r = visRange() + 1000; return ground ? Math.min(1240, r) : Math.min(2500, r); }
function spawnEnemy(kind, opt = {}) {
  const def = ENEMY[kind];
  let mesh3;
  if (kind === 'power') {
    const P = POWERS[opt.ptype];
    mesh3 = new THREE.Mesh(new THREE.IcosahedronGeometry(1.7, 0), new THREE.MeshBasicMaterial({ color: new THREE.Color(...P.col), wireframe: false }));
  } else { mesh3 = opt.mesh || (ENEMY[kind].mk ? ENEMY[kind].mk() : TEMPL[kind].clone()); // luzes da nave: material próprio p/ apagar de longe sem afetar as outras
    mesh3.userData.stars = []; mesh3.traverse(o => { if (o.isSprite && o.userData.star) { o.material = o.material.clone(); o.material.userData.shared = false; o.userData.op0 = o.material.opacity; o.userData.s0 = o.scale.x; mesh3.userData.stars.push(o); } }); }
  if (kind === 'dropship') mesh3.userData.ring = mesh3.children.find(c => c.geometry && c.geometry.type === 'TorusGeometry');
  const e = { kind, def, mesh: mesh3, pos: mesh3.position, vel: V3(), hp: def.hp, maxHp: def.hp, radius: def.radius, alive: true, dying: false, t: 0, cd: rand(.5, 2), state: 'attack', hostile: kind !== 'power', ptype: opt.ptype };
  if (kind === 'dropship' && G.mission && G.mission.bossHp) e.hp = e.maxHp = Math.round(def.hp * G.mission.bossHp);
  const ground = kind === 'crawler' || kind === 'buggy';
  const az = (ground ? (Math.random() < .65 && G.waveGround !== undefined ? G.waveGround : pick(G.groundDirs || [region.spawnAz])) + rand(-7, 7)
    : pick(G.airDirs || [region.spawnAz]) + (G.waveRot || 0) + (G.wavePincer && Math.random() < .5 ? 180 : 0) + rand(-30, 30)) * DEG;
  if (opt.pos) e.pos.copy(opt.pos);
  else if (kind === 'drone' && opt.stream) { // FILA: vêm de longe, um atrás do outro, direto na torre, a velocidade constante
    const S0 = opt.stream, spd = (S0.kmh || 70) / 3.6, i = opt.idx || 0, tw = vehicles.find(v => v.cls === 'turret' && v.alive) || player;
    const a = (G.streamAz ?? (pick(G.airDirs || [region.spawnAz]) * DEG)), d = (S0.dist || 800) + i * (S0.gap || 1) * spd;
    e.pos.set(Math.sin(a) * d, 0, Math.cos(a) * d); e.pos.y = Math.max(heightAt(e.pos.x, e.pos.z), region.baseH) + (S0.alt || 45);
    e.diving = true; e.fixedSpd = spd; e.spd = spd; e.target = tw; e.center = e.pos.clone(); e.alt = S0.alt || 45; e.diveT = 0; e.orbitR = 0; e.orbitS = 0; e.phase = 0;
    e.vel.set(-Math.sin(a) * spd, 0, -Math.cos(a) * spd);
  } else if (kind === 'drone' && opt.far) {
    const r = spawnR(true) * rand(.88, 1); e.center = V3(Math.sin(az) * r, 0, Math.cos(az) * r); e.alt = rand(60, 120); e.orbitR = 20; e.orbitS = .6; e.phase = 0; e.diveT = opt.dive ?? rand(0, 3);
    e.pos.set(e.center.x, heightAt(e.center.x, e.center.z) + e.alt, e.center.z);
  } else if (kind === 'drone') {
    const r = rand(...(opt.r || [80, 200])), a = rand(0, TAU);
    e.center = V3(Math.cos(a) * r, 0, Math.sin(a) * r); e.alt = rand(...(opt.alt || [25, 70]));
    e.orbitR = rand(10, 35); e.orbitS = rand(.45, .9) * (Math.random() < .5 ? -1 : 1); e.phase = rand(0, TAU);
    e.diveT = opt.dive ?? rand(9, 20) * (1.5 - .5 * Math.min(1, heat()));
    e.pos.set(e.center.x, heightAt(e.center.x, e.center.z) + e.alt, e.center.z);
  } else if (kind === 'crawler' || kind === 'buggy') {
    const r = spawnR(true) * rand(.9, 1); e.pos.set(Math.sin(az) * r, 0, Math.cos(az) * r); e.pos.y = heightAt(e.pos.x, e.pos.z) + 1;
  } else if (kind === 'dropship') {
    const r = spawnR(false) * .85; e.pos.set(Math.sin(az) * r, 320, Math.cos(az) * r);
    e.hover = V3(Math.sin(az) * 280, 0, Math.cos(az) * 280); e.hover.y = heightAt(e.hover.x, e.hover.z) + 85;
  } else {
    const r = spawnR(false) * rand(.9, 1); e.pos.set(Math.sin(az) * r, rand(150, 260), Math.cos(az) * r);
    if (kind === 'bomber') e.pos.y = 150;
  }
  // nasce acima do relevo (longe da base as serras passam de 300 m: antes nasciam dentro do morro e morriam na hora)
  if (def.air && !def.ai && kind !== 'drone' && kind !== 'power') e.pos.y = Math.max(e.pos.y, heightAt(e.pos.x, e.pos.z) + (kind === 'dropship' ? 140 : kind === 'bomber' ? 100 : 70));
  if (def.air && !def.ai && kind !== 'drone' && kind !== 'power' && kind !== 'dropship') {
    _a.set(-e.pos.x, 0, -e.pos.z).normalize();
    e.vel.copy(_a).multiplyScalar(kind === 'bomber' ? 26 : 75);
  }
  if (kind === 'power') { e.life = 25; e.vel.set(0, 0, 0); }
  e.target = null;
  world.add(mesh3); enemies.push(e);
  return e;
}
// corredores de chegada: direções (graus; 0 = frente da torreta, +z) com linha livre de prédios até a torreta.
// Fases mais difíceis abrem mais corredores (o jogador precisa vigiar mais lados), sem aumentar tanto a quantidade.
function corridorClear(az, r0 = 90, r1 = 650) {
  const ux = Math.sin(az * DEG), uz = Math.cos(az * DEG);
  for (const b of buildings) {
    if (!b.alive || tmB(b) !== 'A') continue;
    const along = b.pos.x * ux + b.pos.z * uz; if (along < r0 - b.radius - 20 || along > r1) continue;
    if (Math.abs(b.pos.x * uz - b.pos.z * ux) < b.radius + 14) return false;
  }
  return true;
}
function setupCorridors(m) {
  const n = m.dirs || 1, free = [];
  G.gates = m.gates ? openGates(n) : null; // portões: o chão só entra pelas partes vazias da base (ver openGates)
  if (G.gates && G.gates.length) { G.groundDirs = G.gates.slice(); G.airDirs = G.gates.slice(); return; }
  G.gates = null;
  for (let a = -180; a < 180; a += 5) if (corridorClear(a)) free.push(a);
  const want = [0, 75, -75, 150, -150].slice(0, Math.max(n, 1));
  const g = [];
  for (const w of want) { let best = null, bd = 1e9; for (const a of free) { const d = Math.abs(((a - w + 540) % 360) - 180); if (d < bd && !g.some(x => Math.abs(((x - a + 540) % 360) - 180) < 30)) { bd = d; best = a; } } if (best !== null) g.push(best); }
  G.groundDirs = g.length ? g : [region.spawnAz];
  G.airDirs = want.slice(0, Math.max(1, m.airDirs || n)).map(a => a);
}
// PORTÕES (missão com gates: true): os inimigos de chão só chegam pelas partes VAZIAS da base, para o jogador acertá-los
// sem acertar os prédios. Portão = linha reta do centro até 650 m sem prédio a menos de 14 m (conta o anel de dentro:
// gerador, combustível, hangares — o corridorClear ignora), nunca por trás (|ângulo| ≤ 115°), de preferência numa saída
// das barricadas. Na base de hoje sobram 2: a saída de −27° (entre o hangar e o gerador) e o vão de ~90° (entre o
// combustível e o radar).
function gateClearance(az) { // folga (m) entre a linha do portão e a parede do prédio mais perto dela
  const ux = Math.sin(az * DEG), uz = Math.cos(az * DEG); let c = 1e9;
  for (const b of buildings) { if (!b.alive) continue; const along = b.pos.x * ux + b.pos.z * uz; if (along < -b.radius || along > 650) continue;
    c = Math.min(c, Math.abs(b.pos.x * uz - b.pos.z * ux) - b.radius); }
  return c;
}
function openGates(n) {
  const exits = BASE_EXITS.map(a => 90 - a / DEG), cand = []; // saídas das barricadas no ângulo dos corredores (0 = +z)
  for (let a = -115; a <= 115; a += 2.5) { const c = gateClearance(a); if (c < 14) continue;
    const ex = exits.some(x => Math.abs(angDiff(a * DEG, x * DEG)) < 4 * DEG);
    cand.push({ a, s: Math.min(c, 40) + (ex ? 12 : 0) - Math.abs(a) * .04 }); }
  cand.sort((p, q) => q.s - p.s);
  const out = []; for (const { a } of cand) { if (out.length >= n) break; if (out.every(x => Math.abs(x - a) >= 45)) out.push(a); }
  return out;
}
// para onde o inimigo de chão anda com portões: pela linha do portão até ficar do lado de fora dos prédios (rastejador
// para a ~108 m do centro; saqueador vai e volta entre ~128 e ~178 m) e atira de lá. Fora da linha (nasceu de lado,
// foi empurrado), contorna a base por fora, a 200 m ou mais. Jogador longe da base e perto dele: persegue direto (campo
// aberto, sem prédio no meio) — devolve null e vale a regra antiga.
function gateWay(e, fast) {
  const g = e.gw || (e.gw = { pos: V3(), stop: 3 }), ae = Math.atan2(e.pos.x, e.pos.z), de = Math.hypot(e.pos.x, e.pos.z);
  if (e.gate === undefined) { let bd = 1e9; for (const a of G.gates) { const d = Math.abs(angDiff(ae, a * DEG)); if (d < bd) { bd = d; e.gate = a * DEG; } } }
  if (player && player.alive && de > 170 && Math.hypot(player.pos.x, player.pos.z) > 230 && Math.hypot(player.pos.x - e.pos.x, player.pos.z - e.pos.z) < 300) return null;
  const off = angDiff(e.gate, ae), hold = fast ? 128 : 108;
  let a = e.gate, r;
  if (Math.abs(off) > (de < 190 ? 25 : 12) * DEG) { a = ae + clamp(off, -.45, .45); r = Math.max(de, 200); }
  else { let to = hold;
    if (fast) { if (de < hold + 3) e.gdir = 1; else if (de > hold + 50 || e.gdir === undefined) e.gdir = -1; to = e.gdir > 0 ? hold + 50 : hold; }
    r = to < de ? Math.max(to, de - 60) : Math.min(to, de + 60); } // ponto 60 m à frente NA linha: o caminho converge para ela
  g.pos.set(Math.sin(a) * r, e.pos.y, Math.cos(a) * r);
  return g;
}
// alvo com portões: o jogador se estiver ao alcance (papel 'player'); senão o prédio mais perto ao alcance da arma
function gateShot(e, fast) {
  const R = fast ? 170 : 110, pd = player && player.alive ? Math.hypot(player.pos.x - e.pos.x, player.pos.z - e.pos.z) : 1e9;
  if (e.role !== 'base' && pd < R) return player;
  let nb = null, nd = R; for (const b of buildings) if (b.alive && !b.civil && tmB(b) === 'A') { const d = Math.hypot(b.pos.x - e.pos.x, b.pos.z - e.pos.z) - b.radius; if (d < nd) { nd = d; nb = b; } }
  return nb || (pd < R ? player : null);
}
function hostiles() { let n = 0; for (const e of enemies) if (e.alive && !e.dying && e.hostile) n++; return n; }
// cada inimigo recebe um papel fixo: caçar o jogador ou destruir a base.
// No Arcade e com a torreta, ~70% priorizam o jogador e ~30% vêm atrás da base (nas outras, metade/metade).
// ===================== COMANDANTE INIMIGO =====================
// A cada 5 s decide a estratégia da frota: CERCO À BASE, CAÇA AOS VEÍCULOS ou ATAQUE MISTO, pelo caminho que está
// mais perto da vitória (base perto do mínimo × veículos com pouca vida), pela ameaça do jogador (abates/min, veículo
// frágil) e pela memória de partidas anteriores nesta fase. Uma parte da frota muda de papel a cada decisão.
const EMEM = store.get('ch_enemy_ai', {});
const ECMD = { t: 0, pBase: .5, mode: '', sum: 0, n: 0 };
function enemyPrior(m) { const mem = EMEM[m.id]; if (mem && mem.pBase != null) return mem.pBase; const prot = (m.objectives || []).some(o => o.type === 'protect'); return m.arcade || !prot ? .3 : .55; }
function commanderReset(m) { ECMD.pBase = enemyPrior(m); ECMD.t = 4; ECMD.mode = ''; ECMD.sum = 0; ECMD.n = 0; }
function fleetHpFrac() { let h = 0, mx = 0; for (const v of vehicles) { mx += v.maxHp; if (v.alive) h += Math.max(0, v.hp); } return mx ? h / mx : 1; }
function enemyCommander(dt) {
  const m = G.mission; if (!m || G.state !== 'play' || m.trials) return; // desafios: treino, sem comandante inimigo
  ECMD.t -= dt; if (ECMD.t > 0) return; ECMD.t = 5;
  const prot = (m.objectives || []).find(o => o.type === 'protect');
  const bi = baseIntegrity(), baseWin = prot ? clamp(1 - (bi - prot.min) / Math.max(.1, 1 - prot.min), 0, 1) : 0;
  const pHp = player && player.alive ? player.hp / player.maxHp : 0, vehWin = clamp(1 - (pHp * .6 + fleetHpFrac() * .4), 0, 1);
  const kpm = G.kills / Math.max(.5, G.time / 60);
  let want = .5 + (baseWin - vehWin) * .9                       // aperta o caminho mais perto de vencer
    - (kpm > 8 ? .12 : 0)                                        // jogador matando muito: tirar ele de combate
    - (player && player.cls === 'heli' ? .08 : 0) + (player && player.cls === 'turret' ? .08 : 0) // heli é frágil; torreta é dura
    + (enemyPrior(m) - .5) * .6;                                 // o que funcionou antes nesta fase
  if (!prot) want = Math.min(want, .3);
  if (G.time < 25) want = lerp(want, .5, .5);                    // começo: sondagem mista
  ECMD.pBase = lerp(ECMD.pBase, clamp(want, .12, .88), .5); ECMD.sum += ECMD.pBase; ECMD.n++;
  const mode = ECMD.pBase > .62 ? 'cerco' : ECMD.pBase < .38 ? 'caca' : 'misto';
  if (mode !== ECMD.mode && ECMD.mode) radio(mode === 'cerco' ? 'Inteligência: os Ossari estão concentrando fogo na BASE!' : mode === 'caca' ? 'Inteligência: os Ossari estão caçando NOSSOS VEÍCULOS!' : 'Inteligência: ataque misto — base e veículos.');
  ECMD.mode = mode;
  for (const e of enemies) {
    if (!e.alive || e.dying || !e.hostile || e.diving || e.task || e.lane || e.def.ai || Math.random() > .35) continue;
    const r = e.kind === 'bomber' ? 'base' : Math.random() < ECMD.pBase ? 'base' : 'player';
    if (r !== e.role) { e.role = r; e.target = pickTarget(e); }
  }
}
function commanderLearn(enemiesWon) { // fim de fase: reforça a estratégia que venceu, afasta a que perdeu
  const m = G.mission; if (!m || !ECMD.n) return;
  const used = ECMD.sum / ECMD.n, mem = EMEM[m.id] || { pBase: enemyPrior(m), w: 0, l: 0 };
  mem.pBase = clamp(lerp(mem.pBase, enemiesWon ? used : 1 - used, .3), .15, .85); mem[enemiesWon ? 'w' : 'l']++;
  EMEM[m.id] = mem; store.set('ch_enemy_ai', EMEM);
}
// caça aos veículos: escolhe entre o jogador e os veículos com IA, preferindo quem está mais fraco
function huntTarget() {
  let best = null, bs = -1;
  for (const v of vehicles) { if (!v.alive) continue; const s = (v === player ? 1.4 : 1) * (1.3 - v.hp / v.maxHp) * Math.random(); if (s > bs) { bs = s; best = v; } }
  return best || player;
}
function pickTarget(e) {
  const alive = buildings.filter(b => b.alive && !b.civil && tmB(b) === 'A');
  if (G.state === 'menu') return menuAiPick(); // tela inicial: seguem a estratégia da rodada
  if (e && e.task && MX && MX.on) { const t = mxTaskTarget(e); if (t) return t; } // missões 10+: caça o comboio / guarda o local
  if (e && !e.role) e.role = Math.random() < ECMD.pBase ? 'base' : 'player';
  const wantBase = e && e.role === 'base';
  // prioridade: radar e veículo do jogador; depois estruturas vitais (gerador, combustível, munição, comando)
  if (wantBase) { const radar = alive.find(b => b.name === 'Radar'); if (radar && Math.random() < .7) return radar;
    for (const n of ['Gerador', 'Combustível', 'Munição', 'Centro de comando']) { const c = alive.filter(b => b.name === n); if (c.length && Math.random() < .75) return pick(c); } }
  if (player && player.alive && (!wantBase || !alive.length)) return huntTarget();
  if (!alive.length) return player;
  // atacantes da base preferem o prédio mais próximo (e de vez em quando outro, para espalhar o dano)
  if (e && Math.random() < .7) { let b0 = null, bd = 1e9; for (const b of alive) { const d = b.pos.distanceTo(e.pos); if (d < bd) { bd = d; b0 = b; } } return b0; }
  return pick(alive);
}
function centerOf(t, out) {
  out.copy(t.pos);
  if (t.def && t.def.cam) out.y += t.def.cam.pivot * .6 + 1;
  return out;
}
// tela inicial = campo de teste da IA atacando a base: o tiro causa dano de verdade (prédios, postes, cerca)
// energia da base: a iluminação depende do GERADOR. Gerador ferido = luzes mais fracas e piscando; destruído = quase escuro.
function updateBasePower(dt) {
  const gen = baseSupply('Gerador'), f = .12 + .88 * smooth(.05, .7, gen);
  G.basePower = f;
  for (const l of COLOR_LIGHTS) { if (l.userData.dead || l.userData.base === undefined) continue;
    let k = f; if (gen < .6 && Math.random() < (.6 - gen) * dt * 6) k *= rand(0, .4); if (l.userData.wear && Math.random() < l.userData.wear * dt * 2.5) k *= rand(.05, .5); // piscadas de queda de tensão; poste ferido: a lâmpada falha
    l.intensity = l.userData.base * k; }
  COLOR_HALOS.forEach(([bulb, h], i) => { const l = COLOR_LIGHTS[i], r = l && l.userData.base > 0 ? clamp(l.intensity / l.userData.base, 0, 1) : f;
    if (h && h.visible) h.material.opacity = .9 * r; // o halo acompanha a luz dele (gerador, lâmpada falhando)
    if (bulb && bulb.visible && l && !l.userData.dead) bulb.material.color.copy(_cb.set(S['cl' + (i + 1)])).multiplyScalar((S.colorLights ? 1.6 : .15) * Math.max(.08, r)); }); // a lâmpada também
  if (Math.abs((G.powK ?? 1) - f) > .015) { G.powK = f; // gerador caindo: janelas, faixas, halo do farol e estrelas da base A escurecem juntos (só cor e opacidade)
    for (const b of buildings) { if (tmB(b) !== 'A' || b.lane || !b.glows) continue; b.pw = f;
      for (const m of b.glows) { if (m.userData.darkened) continue; if (m.isSprite) { m.material.opacity = m.userData.op0 * f; m.userData.pw = f; } else m.material.color.copy(m.userData.g0).multiplyScalar((b.glowK ?? 1) * f); } } }
}
function menuHit(at, b) {
  if (G.state !== 'menu' || G.clearing) return;
  if (b && b.pole) { hitEnv(b.pole, 12, at); return; }
  if (b && b.alive) damageBuilding(b, 15, at.clone());
  envQuery(at.x, at.z, 2.5, o => hitEnv(o, 10, at));
}
// rodadas de teste: cada rodada uma estratégia; mede quanto tempo a base leva para cair e guarda o resultado
const MENU_STRATS = {
  apagar: { nome: 'Apagar as luzes', ordem: ['POSTES', 'Gerador', 'Radar'] },
  foco: { nome: 'Foco no gerador', ordem: ['Gerador', 'Combustível', 'Munição', 'Radar', 'Centro de comando'] },
  defesas: { nome: 'Cegar a defesa', ordem: ['Radar', 'Centro de comando', 'Gerador'] },
  suprimentos: { nome: 'Cortar suprimentos', ordem: ['Combustível', 'Munição', 'Mineração', 'Hangar'] },
  espalhado: { nome: 'Ataque espalhado', ordem: [] }
};
const MAI = { strat: null, t: 0, done: false, wait: 0 };
// poste como alvo de nave (mesma interface de um prédio: pos, raio, vivo)
function poleTarget(o) { return { pos: V3(o.x, o.y + o.h * .8, o.z), vel: V3(), radius: 1.5, height: o.h, baseY: o.y, isBuilding: true, pole: o, get alive() { return o.alive; }, name: 'Poste' }; }
function menuAiPick() {
  const alive = buildings.filter(b => b.alive && !b.civil && tmB(b) === 'A'); if (!alive.length) return null;
  const S1 = MENU_STRATS[MAI.strat] || MENU_STRATS.espalhado;
  // em toda rodada o primeiro objetivo é apagar a base: derrubar os postes; depois segue a estratégia
  { const ps = ENV.list.filter(o => o.type === 'pole' && o.alive && Math.hypot(o.x, o.z) < 250); if (ps.length && Math.random() < .8) return poleTarget(pick(ps)); } // só os postes da base (a torre de rádio da serra fica fora da câmera)
  for (const n of S1.ordem) {
    if (n === 'POSTES') { const ps = ENV.list.filter(o => o.type === 'pole' && o.alive && Math.hypot(o.x, o.z) < 250); if (ps.length) return poleTarget(pick(ps)); continue; }
    const c = alive.filter(b => b.name === n); if (c.length) return Math.random() < .8 ? pick(c) : pick(alive); }
  return pick(alive);
}
function menuAi(dt) {
  if (!MAI.strat) { const ks = Object.keys(MENU_STRATS), hist = store.get('ch_menu_ai') || []; MAI.strat = ks[hist.length % ks.length]; MAI.t = 0; MAI.done = false; }
  MAI.t += dt;
  const ib = baseIntegrity(), el = $('menuAi');
  if (el) el.textContent = `Teste de IA · ${MENU_STRATS[MAI.strat].nome} · base ${Math.round(ib * 100)}% · ${Math.round(MAI.t)} s`;
  if (!MAI.done && (ib < .3 || MAI.t > 240)) { MAI.done = true; MAI.wait = 5;
    const hist = store.get('ch_menu_ai') || []; hist.push({ estrategia: MAI.strat, segundos: Math.round(MAI.t), base: Math.round(ib * 100) }); store.set('ch_menu_ai', hist.slice(-40));
    console.log('[teste IA]', MAI.strat, Math.round(MAI.t) + ' s', 'base ' + Math.round(ib * 100) + '%'); }
  if (MAI.done && (MAI.wait -= dt) <= 0) { MAI.strat = null; clearEntities(); buildWorld(REGIONS[0]); } // reconstrói a base e começa outra rodada
}
// tela inicial: rajada só visual (traçante + faíscas onde bate), sem projétil nem dano
function menuTracer(e) {
  _a.copy(e.vel).normalize(); e.gun = ((e.gun || 0) + 1) % 2;
  _c.set(-_a.z, 0, _a.x).normalize().multiplyScalar(e.gun ? 2.2 : -2.2);
  const from = e.pos.clone().addScaledVector(_a, e.radius + 1).add(_c), dir = _a.clone(); dir.x += rand(-.02, .02); dir.y += rand(-.02, .02); dir.z += rand(-.02, .02); dir.normalize();
  let hit = null, hb = null;
  for (let d = 6; d < 420; d += 4) { const x = from.x + dir.x * d, y = from.y + dir.y * d, z = from.z + dir.z * d;
    for (const b of buildings) if (b.alive && Math.hypot(x - b.pos.x, z - b.pos.z) < b.radius && y < b.baseY + b.height) { hb = b; break; }
    if (!hb) envQuery(x, z, 1.2, o => { if (!hb && o.type === 'pole' && y < o.y + o.h + 1.2) hb = { pole: o }; });
    if (hb) { hit = V3(x, y, z); break; }
    if (y <= heightAt(x, z) + .3) { hit = V3(x, heightAt(x, z) + .3, z); break; } }
  const L = hit ? hit.distanceTo(from) : 120;
  // UM projétil de plasma: cabeça brilhante que viaja do canhão até o impacto (sem rastro de vários tiros)
  FIRE.spawn(from.x, from.y, from.z, 0, 0, 0, .07, 4.5, 2, 6, 2, 5, 3, 1, 4, 1, 0, 0); // clarão na asa
  const sp = 460, T = L / sp, P0 = from.clone(), H = hit ? hit.clone() : null, bolt = { pos: from.clone() }; const Lt = grabLight(bolt, '#ff70d0', 260, T + .05);
  fx.push({ t: 0, dur: Math.max(.05, T), update(k) { bolt.pos.copy(P0).addScaledVector(dir, L * k); const p = bolt.pos;
      FIRE.spawn(p.x, p.y, p.z, 0, 0, 0, .03, 2.4, 2.0, 6, 1.6, 4.5, 6, 1.6, 4.5, 1, 0, 0); },
    end() { if (Lt && Lt.follow === bolt) Lt.follow = null; if (!H) return; menuHit(H, hb); for (let i = 0; i < 8; i++) FIRE.spawn(H.x, H.y, H.z, rand(-9, 9), rand(2, 12), rand(-9, 9), rand(.15, .35), .7, .1, 6, 1.6, 4.5, 3, .6, 3, 1, 1, 18);
      if (Math.random() < .5) SMOKE.spawn(H.x, H.y, H.z, rand(-1, 1), rand(1, 3), rand(-1, 1), rand(.6, 1.2), .6, 2.6, .55, .48, .38, .6, .55, .48, .6, 2, 1); grabLight({ pos: H }, '#ff70d0', 400, .12); } });
  sfx('plasma', .25, from);
}
function fireForward(e, speed, dmg) {
  if (G.state === 'menu') { menuTracer(e); return; }
  if (G.state !== 'play') return;
  _a.copy(e.vel).normalize();
  e.gun = ((e.gun || 0) + 1) % 2;
  _c.set(-_a.z, 0, _a.x).normalize().multiplyScalar(e.gun ? 2.2 : -2.2);   // canhões nas asas, alternando
  const from = e.pos.clone().addScaledVector(_a, e.radius + 1).add(_c);
  // pontaria pela dificuldade: Recruta espalha ~3×, Pesadelo quase tudo no alvo (DIFF.enemy de .5 a 1.6)
  const s = (.012 + .012 * (1.2 - Math.min(1.2, heat()))) * clamp(1.9 - DIFF.enemy, .45, 1.6);
  const dir = _a.clone(); dir.x += rand(-s, s); dir.y += rand(-s, s); dir.z += rand(-s, s); dir.normalize();
  spawnProjectile({ pos: from, vel: dir.multiplyScalar(speed).add(e.vel), owner: 'e', kind: 'plasma', dmg, life: 1.8 });
  FIRE.spawn(from.x, from.y, from.z, 0, 0, 0, .07, 3, 1, 5, .6, 3.6, 1, .1, .7, 1, 0, 0);
  if (player && e.pos.distanceTo(player.pos) < 300) hitPitched(() => sfx('plasma', .9, from.clone())); else sfx('plasma', .9, from.clone());
}
// curva de dificuldade: começa calma e esquenta com a missão, o tempo e as ondas (0,3 = calmo; 1,2 = inferno)
function heat() {
  const m = G.mission; if (!m) return .5;
  const k = DIFF.enemy;
  if (m.arcade) return clamp((.3 + (G.wave - 1) * .08 + G.time / 600) * k, .15, 1.25 * k);
  const idx = Math.max(0, MISSIONS.findIndex(x => x.id === m.id));
  return clamp(((m.heat ?? .3 + idx * .1) + G.time / 420) * k, .15, 1.15 * k);
}
function enemyFire(e, target, speed, dmg, kind = 'plasma') {
  if (G.state !== 'play') return;
  const from = e.pos;
  const dist = from.distanceTo(target.pos);
  const tt = dist / speed, h = Math.min(1.2, heat());
  // o atirador inimigo erra a antecipação (60–105%) e espalha mais de longe e contra alvo em movimento
  const tv = target.vel || _b.set(0, 0, 0), mv = Math.min(1, tv.length() / 25);
  centerOf(target, _d).addScaledVector(tv, tt * rand(.6, 1.05));
  if (target.isBuilding) _d.y = target.pos.y + rand(-2, 4);
  const dir = _d.sub(from).normalize();
  const sp = target.isBuilding ? .012 : (.016 + .02 * (1.2 - h)) * (1 + dist / 260) * (1 + mv * .8);
  dir.x += rand(-sp, sp); dir.y += rand(-sp, sp); dir.z += rand(-sp, sp); dir.normalize();
  spawnProjectile({ pos: from.clone().addScaledVector(dir, e.radius), vel: dir.multiplyScalar(speed), owner: 'e', kind, dmg, life: 4 });
  if (target === player) hitPitched(() => sfx('plasma', .9, from.clone())); else sfx('plasma', .9, from.clone()); // tiros em você sobem de tom na sequência
}
function netDying(e, dt) { // queda em chamas da nave abatida
  const def = e.def;
    e.deadT = (e.deadT || 0) + dt; // as estrelas da nave apagam em 0,4 s (updateShipStars)
    e.vel.y -= 25 * dt; e.pos.addScaledVector(e.vel, dt);
    e.mesh.rotation.z += e.spin * dt; e.mesh.rotation.x += e.spin * .3 * dt;
    if (Math.random() < .9) {
      FIRE.spawn(e.pos.x, e.pos.y, e.pos.z, rand(-2, 2), rand(-2, 2), rand(-2, 2), rand(.3, .6), def.size * 2.2, def.size * .6, 6, 3, 1, 1.5, .3, .05, 1, 1, -2);
      SMOKE.spawn(e.pos.x, e.pos.y, e.pos.z, rand(-1, 1), rand(1, 3), rand(-1, 1), rand(1.5, 3), def.size * 2, def.size * 8, .08, .07, .06, .3, .29, .28, .7, .5, -1);
    }
    let crash = e.pos.y <= heightAt(e.pos.x, e.pos.z) + 1 || e.t > 8;
    for (const v of vehicles) if (!crash && v.alive && e.pos.distanceTo(centerOf(v, _e)) < v.radius + def.radius * .6) crash = true;
    for (const b of buildings) if (!crash && b.alive && Math.hypot(e.pos.x - b.pos.x, e.pos.z - b.pos.z) < b.radius + def.radius * .4 && e.pos.y < b.pos.y + b.height * .5) crash = true;
    if (crash) { explode(e.pos, def.size * 1.4, { debris: true, hurt: true }); wreckDamage(e, e.pos, 0, e.vel.length()); paperBurst(e.pos, 16, '#3a3d44', def.radius * .4, 2, .6); removeEnemy(e); }
}
function updateEnemy(e, dt) {
  if (e.netV) return;
  if (NET.guest) { // convidado: quem simula é o anfitrião
    if (e.dying) { e.t += dt; NET.ghost = true; try { netDying(e, dt); } finally { NET.ghost = false; } } else if (e.kind === 'power') e.mesh.rotation.y += dt * 2;
    return; }
  e.t += dt;
  const def = e.def;
  if (e.convoy && !e.dying) { // comboio bônus: atravessa o mapa em linha reta sem atirar
    e.pos.addScaledVector(e.vel, dt); e.pos.y = Math.max(heightAt(e.pos.x, e.pos.z), region.water - .3) + 1;
    e.mesh.rotation.y = Math.atan2(e.vel.x, e.vel.z);
    envQuery(e.pos.x, e.pos.z, 2.5, o => { if (!o.cargo) destroyEnv(o, e.pos); });
    if (e.t > 40 || Math.hypot(e.pos.x, e.pos.z) > 1100) { if (e.icp) mxEscape(e); else if (G.convoyLeft > 0) { G.convoyLeft = 0; radio('O comboio escapou.'); } removeEnemy(e); }
    return;
  }
  if (e.dying) { netDying(e, dt); return; }
  if (e.lane) { lwStep(e, dt); return; } // MOBA: Ossari da pista
  if (def.ai) { def.ai(e, dt); return; } // defensores da base Ossari e torres de interferência (missões 16 e 19)
  const ground = heightAt(e.pos.x, e.pos.z);
  if (e.abduct !== undefined && abductStep(e, dt, ground)) return;
  if (e.kind === 'drone' && (e.diving || e.t > e.diveT)) {
    // drone kamikaze: mergulha no alvo e detona
    if (!e.diving) { e.diving = true; e.target = pickTarget(e); radio('Drone explosivo em rota de colisão!'); sfx('alarm', .7); e.spd = 40; }
    if (!e.target || e.target.alive === false) e.target = player && player.alive ? player : pickTarget(e);
    const tc = centerOf(e.target, V3());
    e.spd = e.fixedSpd || Math.min(e.spd + 60 * dt, 105); // fila da fase 1: velocidade constante (~70 km/h)
    const hd = Math.hypot(tc.x - e.pos.x, tc.z - e.pos.z);
    steer(e, hd > 50 ? _c.set(tc.x, Math.max(tc.y, heightAt(e.pos.x, e.pos.z) + 25), tc.z) : tc, 3.2, e.spd, dt, hd > 50 ? heightAt(e.pos.x, e.pos.z) + 12 : -1e9);
    FIRE.spawn(e.pos.x, e.pos.y, e.pos.z, 0, 0, 0, .22, 2.2, .4, 5, 1, .2, 1.2, .2, .05, 1, 0, 0);
    if (Math.random() < .5) SMOKE.spawn(e.pos.x, e.pos.y, e.pos.z, 0, 1, 0, 1.2, 1, 4, .15, .14, .13, .3, .3, .3, .5, .5, 0);
    const hitR = (e.target.isBuilding ? e.target.radius : e.target.radius || 4) + 3;
    if (e.pos.distanceTo(tc) < hitR || e.pos.y < heightAt(e.pos.x, e.pos.z) + .5) detonateDrone(e);
    return;
  }
  if (e.kind === 'saucer') { saucerEnemy(e, dt, ground); return; }
  if (e.kind === 'drone') {
    const blink = (Math.sin(e.t * (e.t > e.diveT - 3 ? 30 : 8)) > 0);
    if (e.mesh.children[1]) e.mesh.children[1].visible = blink;
    if (e.mesh.children[3]) e.mesh.children[3].visible = blink;
    const a = e.phase + e.t * e.orbitS;
    e.pos.set(e.center.x + Math.cos(a) * e.orbitR, 0, e.center.z + Math.sin(a) * e.orbitR);
    e.pos.y = Math.max(heightAt(e.pos.x, e.pos.z), region.baseH) + e.alt + Math.sin(e.t * 1.5) * 2;
    e.vel.set(-Math.sin(a) * e.orbitR * e.orbitS, 0, Math.cos(a) * e.orbitR * e.orbitS);
    e.mesh.rotation.y += dt;
    return;
  }
  if (e.kind === 'power') {
    e.life -= dt; e.mesh.rotation.y += dt * 2; e.mesh.rotation.x += dt;
    e.pos.y += Math.sin(e.t * 2) * dt * 1.5;
    if (e.life <= 0) removeEnemy(e);
    if (player && player.alive && e.pos.distanceTo(player.pos) < 9) collectPower(e);
    return;
  }
  if (!e.target || (e.target.alive === false)) e.target = pickTarget(e);
  const tgt = e.target;
  if (e.kind === 'fighter') {
    // IA de piloto: armas fixas no nariz; precisa alinhar a nave com o ponto de interceptação para acertar
    if (!e.skill) { e.skill = rand(.75, 1.15); e.turn = rand(1.6, 2.3) * e.skill; }
    const boltSpeed = 460; // metralhadora de plasma: projétil rápido, rajadas longas (mesma base da tela inicial)
    let dest, speed = 82;
    if (e.state === 'attack' && tgt) {
      const tc = centerOf(tgt, _d);
      const dist = e.pos.distanceTo(tc);
      const tt = dist / (boltSpeed + 80);
      if (tgt.vel) tc.addScaledVector(tgt.vel, tt);        // mira à frente de alvos que se movem
      dest = tc;
      _a.copy(e.vel).normalize(); _b.copy(tc).sub(e.pos).normalize();
      const ang = Math.acos(clamp(_a.dot(_b), -1, 1));
      speed = dist < 600 ? 66 : 84;                        // reduz para estabilizar a mira
      e.cd -= dt * (G.eRate || 1);
      const h = heat();
      const cone = ((tgt.isBuilding ? .06 : .028) / e.skill + 2.2 / Math.max(dist, 30)) * (.5 + .5 * Math.min(1, h)) * (G.state === 'menu' ? 4 : 1);  // ângulo aceitável cresce de perto (menu: atiram mais, para o show)
      if (dist < 520 && ang < cone && e.cd <= 0) {
        fireForward(e, boltSpeed, 3);
        e.cd = .15; e.burst = (e.burst || 0) + 1;
        if (e.burst >= (G.state === 'menu' ? 8 : Math.max(5, Math.round(5 + 3 * h)))) { e.burst = 0; e.cd = G.state === 'menu' ? 1.1 : 1.4 + (1.2 - Math.min(1.2, h)) * 3; }
      }
      const lowT = !tgt.def || !tgt.def.air || tgt.isBuilding; // alvo no chão: arremete mais cedo para não bater
      if (dist < (lowT ? 130 : 70) || (dist < 160 && ang > 1.2)) {      // passou do alvo: arremete e se afasta
        e.state = 'break'; e.tb = 0; e.burst = 0;
        _a.copy(e.vel).normalize(); _a.y = 0; _a.normalize();
        e.wp = e.pos.clone().addScaledVector(_a, rand(350, 500)).add(_b.set(rand(-220, 220), 0, rand(-220, 220)));
        e.wp.y = heightAt(e.wp.x, e.wp.z) + rand(120, 220);
      }
    } else {
      dest = e.wp; e.tb += dt; speed = 92;
      if (!dest || e.pos.distanceTo(dest) < 70 || e.tb > 6) { e.state = 'attack'; e.target = pickTarget(e); dest = e.pos.clone().add(e.vel); }
    }
    steer(e, dest, e.turn, speed, dt, ground + (e.state === 'attack' ? 14 : 40));
    airCollide(e, ground);
    const cd = e.pos.distanceTo(camera.position); if (cd < 75 && G.time - (e.flyT || -9) > 4) { e.flyT = G.time; sfx('flyby', 1.3, e.pos); }
  } else if (e.kind === 'bomber') {
    if (!e.bt || !e.bt.alive) e.bt = buildings.find(b => b.alive && tmB(b) === 'A') ? pick(buildings.filter(b => b.alive && tmB(b) === 'A')) : player;
    const dest = _d.copy(e.bt.pos); dest.y = Math.max(150, heightAt(e.pos.x, e.pos.z) + 90);
    const hd = Math.hypot(e.pos.x - e.bt.pos.x, e.pos.z - e.bt.pos.z);
    if (e.pass) { dest.copy(e.passPt); if (e.pos.distanceTo(e.passPt) < 80) { e.pass = false; e.bt = null; } }
    else if (hd < 6) { e.pass = true; _a.copy(e.vel).normalize(); e.passPt = e.pos.clone().addScaledVector(_a, 450); e.passPt.y = Math.max(150, heightAt(e.passPt.x, e.passPt.z) + 90); }
    e.cd -= dt * (G.eRate || 1);
    if (!e.pass && hd < 30 && e.cd <= 0) { spawnProjectile({ pos: e.pos.clone().add(_a.set(0, -4, 0)), vel: e.vel.clone().multiplyScalar(.6), owner: 'e', kind: 'bomb', dmg: 170, splash: 18, life: 12, gravity: 1 }); e.cd = .45; sfx('whistle', 1, e.pos); }
    steer(e, dest, .45, 26, dt, ground + 80);
    airCollide(e, ground);
    e.mesh.rotation.y += dt * .2;
    // Colosso também é disco: descarrega raios no alvo ao se aproximar (clarão, trovão e fogo)
    e.zapT = (e.zapT ?? rand(2, 4)) - dt * (G.eRate || 1);
    if (e.zapT <= 0) { e.zapT = rand(5, 7.5); if (e.bt && e.bt.alive !== false && hd < 450 && !e.pass) enemyZap(e, e.bt, e.def.atk * .45, 3.5); }
    if (tgt && tgt === player && e.pos.distanceTo(player.pos) < 260) { e.cd2 = (e.cd2 || 0) - dt; if (e.cd2 <= 0) { enemyFire(e, player, 180, 9); e.cd2 = .8 / Math.max(.35, heat()); } }
  } else if (e.kind === 'crawler' || e.kind === 'buggy') {
    groundAI(e, dt);
    if (Math.random() < .3) FIRE.spawn(e.pos.x, e.pos.y + .1, e.pos.z, rand(-1, 1), -.5, rand(-1, 1), .25, 1.6, .4, .3, 2.5, .8, .1, .6, .2, .6, 1, 0);
  } else if (e.kind === 'dropship') {
    e.pos.lerp(e.hover, Math.min(1, dt * .12));
    e.mesh.lookAt(_a.set(0, e.pos.y, 0));
    if (e.mesh.userData.ring) e.mesh.userData.ring.rotation.z += dt * .8;
    e.cd -= dt * (G.eRate || 1);
    if (e.cd <= 0 && player && player.alive && e.pos.distanceTo(player.pos) < 650) { enemyFire(e, player, 210, 16); e.cd = .5; }
    // nave-matriz: raio pesado num prédio da base de tempos em tempos
    e.zapT = (e.zapT ?? rand(6, 10)) - dt * (G.eRate || 1);
    if (e.zapT <= 0) { e.zapT = rand(8, 12); const bs = buildings.filter(b => b.alive && !b.civil && tmB(b) === 'A' && b.pos.distanceTo(e.pos) < 700); if (bs.length) enemyZap(e, pick(bs), 120, 13); }
    e.spawnT = (e.spawnT || 6) - dt;
    if (e.spawnT <= 0 && e.pos.distanceTo(e.hover) < 40 && hostiles() < 22) {
      for (let i = 0; i < 2; i++) { const c = spawnEnemy('crawler', { pos: V3(e.pos.x + rand(-20, 20), 0, e.pos.z + rand(-20, 20)) }); c.pos.y = heightAt(c.pos.x, c.pos.z) + 1; }
      radio('A nave-matriz desembarcou rastejadores!'); e.spawnT = 16;
    }
    if (Math.random() < .5) { _a.set(rand(-1, 1), -1, rand(-1, 1)); FIRE.spawn(e.pos.x + rand(-12, 12), e.pos.y - 14, e.pos.z + rand(-12, 12), 0, -12, 0, .5, 4, 1, .5, 3, 1, .1, .6, .2, .5, .5, 0); }
  }
}
// ---------- IA terrestre: vem em linha reta para o jogador, ataca o que estiver no caminho e contorna obstáculos
function pathBlocker(e, goal, maxD) {
  // primeiro prédio vivo que cruza o segmento inimigo→objetivo (corredor de raio+3 m)
  const dx = goal.x - e.pos.x, dz = goal.z - e.pos.z, L = Math.hypot(dx, dz) || 1, ux = dx / L, uz = dz / L;
  let best = null, bt = Math.min(L, maxD);
  for (const b of buildings) {
    if (!b.alive) continue;
    const rx = b.pos.x - e.pos.x, rz = b.pos.z - e.pos.z, along = rx * ux + rz * uz;
    if (along < 0 || along > bt) continue;
    const lat = Math.abs(rx * uz - rz * ux);
    if (lat < b.radius + 3) { bt = along; best = b; }
  }
  return best;
}
function groundAI(e, dt) {
  const fast = e.kind === 'buggy';
  const goalT = (e.task && MX && MX.on && mxTaskTarget(e)) || (player && player.alive ? player : pickTarget(e));
  if (!goalT) return;
  const gw = G.gates && G.state === 'play' ? gateWay(e, fast) : null; // portões: anda pela parte vazia da base
  e.retarget = (e.retarget || 0) - dt;
  // escolhe o que atacar (revisto a cada 0,4 s): prédio no caminho > prédio da missão (papel 'base') > jogador ao alcance > prédio ao lado
  if (e.retarget <= 0) {
    e.retarget = .4;
    const blk = pathBlocker(e, (gw || goalT).pos, 60);
    let shoot = null;
    if (blk && blk.pos.distanceTo(e.pos) < blk.radius + 50) shoot = blk;
    else if (gw) shoot = gateShot(e, fast);
    else if (e.role === 'base') { let nb = null, nd = 70; for (const b of buildings) if (b.alive && !b.civil && tmB(b) === 'A') { const d = Math.hypot(b.pos.x - e.pos.x, b.pos.z - e.pos.z) - b.radius; if (d < nd) { nd = d; nb = b; } } shoot = nb; }
    if (!shoot && goalT.isTruck && e.pos.distanceTo(goalT.pos) < (fast ? 160 : 110)) shoot = goalT; // escolta: atira no caminhão
    if (!shoot && player && player.alive && e.pos.distanceTo(player.pos) < (fast ? 190 : 125)) shoot = player;
    if (!shoot) { for (const b of buildings) if (b.alive && tmB(b) === 'A' && Math.hypot(b.pos.x - e.pos.x, b.pos.z - e.pos.z) < b.radius + 30) { shoot = b; break; } }
    e.shoot = shoot; e.blk = blk;
  }
  const sh = e.shoot && e.shoot.alive !== false ? e.shoot : null;
  // para onde andar: direto ao objetivo; prédio do papel 'base' vira o destino até cair
  const dest = gw || (sh && sh.isBuilding && e.role === 'base' && sh !== e.blk ? sh : goalT);
  const dist = Math.hypot(dest.pos.x - e.pos.x, dest.pos.z - e.pos.z);
  _a.set(dest.pos.x - e.pos.x, 0, dest.pos.z - e.pos.z).normalize();
  // contorno: se um prédio está logo à frente, desliza pela tangente (lado escolhido uma vez, pelo menor desvio)
  const b0 = e.blk && e.blk.alive ? e.blk : null;
  if (b0) {
    const rx = b0.pos.x - e.pos.x, rz = b0.pos.z - e.pos.z, d0 = Math.hypot(rx, rz);
    if (d0 < b0.radius + 16) {
      if (!e.side || e.sideFor !== b0) { e.side = (rx * _a.z - rz * _a.x) > 0 ? 1 : -1; e.sideFor = b0; }
      _b.set(-rz / d0 * e.side, 0, rx / d0 * e.side);
      _a.lerp(_b, clamp(1.3 - (d0 - b0.radius) / 16, 0, 1)).normalize();
    }
  }
  // Saqueador: zigue-zague longe; perto do alvo circula a ~60 m em vez de parar
  const near = (dest === player || dest.isTruck) && dist < 90;
  if (fast && near) _a.set(-_a.z, 0, _a.x).multiplyScalar(e.orbit || (e.orbit = Math.random() < .5 ? 1 : -1)).addScaledVector(_b.set(dest.pos.x - e.pos.x, 0, dest.pos.z - e.pos.z).normalize(), dist < 50 ? -.5 : .2).normalize();
  else if (fast) _a.applyAxisAngle(_b.set(0, 1, 0), Math.sin(e.t * 1.7) * .3);
  const stopAt = dest.stop ?? (dest.isBuilding ? dest.radius + 30 : 70);
  const sp = (fast ? 22 : (dist > stopAt ? 9 : 0)) * (e.bumpSlow > 0 ? .55 : 1);
  e.bumpSlow = (e.bumpSlow || 0) - dt;
  e.vel.lerp(_b.copy(_a).multiplyScalar(sp), Math.min(1, dt * 1.5));
  e.pos.addScaledVector(e.vel, dt);
  // colisão com prédios: empurra para fora, desliza e leva dano (casas/grandes machucam mais que árvores)
  e.bumpT = (e.bumpT || 0) - dt;
  for (const b of buildings) if (b.alive) {
    const dx = e.pos.x - b.pos.x, dz = e.pos.z - b.pos.z, d = Math.hypot(dx, dz), m = b.radius + e.radius * .8;
    if (d < m && d > 0) {
      const nx = dx / d, nz = dz / d, vn = e.vel.x * nx + e.vel.z * nz;
      e.pos.x = b.pos.x + nx * m; e.pos.z = b.pos.z + nz * m;
      if (vn < 0) { e.vel.x -= vn * nx; e.vel.z -= vn * nz; }           // tira só a componente contra a parede: desliza
      const spd = Math.max(0, -vn); // só a velocidade de encontro com a parede (raspar de lado não machuca)
      if (e.bumpT <= 0 && spd > 5) {
        e.bumpT = .8;
        const big = clamp(b.radius / 6, .8, 2.5);                         // casa ~1, hangar ~2,5
        hurtEnemy(e, Math.min(e.maxHp * .06, (1 + spd * .15) * big * (b.civil ? 1.2 : 1))); // casa > árvore, mas nunca mais de 6% da vida por batida
        G.dmgTag = 'colisao_inimigo_chao'; damageBuilding(b, spd * 1.6 * (e.def.mass || 8000) / 5000, e.pos.clone()); G.dmgTag = null;
        paperBurst(_d.set(b.pos.x + nx * b.radius, e.pos.y + 1, b.pos.z + nz * b.radius), 4, b.hex || '#888888', 1, 1);
        e.bumpSlow = .6; if (!e.alive) return;
      }
      if (!e.side || e.sideFor !== b) { e.side = (dz * _a.x - dx * _a.z) > 0 ? -1 : 1; e.sideFor = b; }
    }
  }
  // atropela árvores e objetos pequenos: dano mínimo e perde um pouco de velocidade
  envQuery(e.pos.x, e.pos.z, e.radius, o => {
    if (o.solid || o.cargo) { pushOut(e.pos, e.vel, o, e.radius * .7); hitEnv(o, 160 * Math.pow((e.def.mass || 5000) / 55000, 1.5) * (1 / 60) * 3, e.pos); return; }
    const dmg = o.type === 'tree' ? .6 : o.type === 'rock' ? 2.5 : (o.h || 2) > 3 ? 2 : 1.2;
    destroyEnv(o, e.pos); hurtEnemy(e, dmg); e.vel.multiplyScalar(o.type === 'rock' ? .6 : .92);
  });
  if (!e.alive) return;
  e.pos.y = Math.max(heightAt(e.pos.x, e.pos.z), region.water - .3) + 1 + Math.sin(e.t * 3) * .25; // na água: boia (antes afundava e nenhum tiro alcançava)
  if (e.vel.lengthSq() > .5) e.mesh.rotation.y = Math.atan2(e.vel.x, e.vel.z);
  e.cd -= dt * (G.eRate || 1);
  if (!sh) return;
  const sd = Math.hypot(sh.pos.x - e.pos.x, sh.pos.z - e.pos.z);
  _c.set(sh.pos.x - e.pos.x, 0, sh.pos.z - e.pos.z).normalize();
  if (fast) { if (sd < 170 + (sh.radius || 0) && e.cd <= 0) { enemyFire(e, sh, 190, e.def.atk); e.cd = rand(.7, 1.3) / Math.max(.5, heat()); } }
  else if (sd < 110 + (sh.radius || 0) && e.cd <= 0) { // projétil em arco
    const from = e.pos.clone().add(_b.set(0, 2.6, 0));
    const flat = Math.max(10, sd - (sh.isBuilding ? sh.radius * .7 : 0)), vh = 55, tt = flat / vh;
    const ty = sh.isBuilding ? sh.pos.y + 3 : sh.pos.y;
    const vy = ((ty - from.y) + .5 * 20 * tt * tt) / tt;
    spawnProjectile({ pos: from, vel: V3(_c.x * vh, vy, _c.z * vh), owner: 'e', kind: 'lob', dmg: 32, splash: 6, life: 6, gravity: 20 / 9.8 });
    sfx('lob', .9, from); e.cd = rand(2.2, 3) / Math.max(.4, heat());
  }
}
// aeronave inimiga raspando no cenário: copa de árvore/poste = dano mínimo; atravessar prédio = dano pesado nos dois
function airCollide(e, ground) {
  if (!e.alive || e.dying || e.pos.y - ground > 30) return;
  e.bumpT = (e.bumpT || 0) - 1 / 60;
  if (e.bumpT > 0) return;
  for (const b of buildings) {
    if (!b.alive) continue;
    const top = bY(b) + b.height * b.mesh.scale.y;
    if (e.pos.y < top + e.radius * .3 && Math.hypot(e.pos.x - b.pos.x, e.pos.z - b.pos.z) < b.radius + e.radius * .5) {
      e.bumpT = .6;
      const spd = e.vel.length(), big = clamp(b.radius / 6, .8, 2.5);
      G.dmgTag = 'colisao_inimigo_ar'; damageBuilding(b, spd * 2.2 * big, e.pos.clone()); G.dmgTag = null;
      hurtEnemy(e, e.maxHp * clamp(.15 * big + spd / 400, .2, .9));
      explode(e.pos, 1.1, { debris: true });
      if (e.alive && !e.dying) { e.vel.y = Math.abs(e.vel.y) + 12; e.state = 'break'; e.tb = 0; e.wp = e.pos.clone().add(_a.set(rand(-200, 200), 160, rand(-200, 200))); }
      return;
    }
  }
  envQuery(e.pos.x, e.pos.z, e.radius * .6, o => {
    if (e.pos.y > ground + (o.h || 6) + 1 || o.cargo) return;
    destroyEnv(o, e.pos); hurtEnemy(e, o.type === 'tree' ? 3 : 6); e.bumpT = .3;
  });
}
function steer(e, dest, turn, speed, dt, minY) {
  _a.copy(e.vel).normalize();
  _b.copy(dest).sub(e.pos).normalize();
  // piloto olha o relevo à frente (1,2 s e 2,5 s) e arremete antes de bater no morro
  if (minY > -1e8) {
    const m = minY - heightAt(e.pos.x, e.pos.z);
    const la = Math.max(heightAt(e.pos.x + e.vel.x * 1.2, e.pos.z + e.vel.z * 1.2), heightAt(e.pos.x + e.vel.x * 2.5, e.pos.z + e.vel.z * 2.5));
    minY = Math.max(minY, la + m * .8);
  }
  const low = minY - Math.min(e.pos.y, e.pos.y + e.vel.y * 1.2);
  if (low > 0) { _b.y = Math.max(_b.y, .45 + Math.min(.45, low / 40)); turn *= 1 + Math.min(1, low / 25); }
  const prev = _c.copy(_a);
  _a.lerp(_b, Math.min(1, turn * dt)).normalize();
  e.vel.copy(_a).multiplyScalar(speed);
  e.pos.addScaledVector(e.vel, dt);
  if (e.kind !== 'bomber') {
    const roll = clamp((prev.x * _a.z - prev.z * _a.x) / Math.max(dt, 1e-3) * .6, -1.2, 1.2);
    e.roll = lerp(e.roll || 0, roll, Math.min(1, dt * 4));
    e.mesh.lookAt(_d.copy(e.pos).add(_a));
    e.mesh.rotateZ(-e.roll);
  }
}
function removeEnemy(e) { e.alive = false; world && world.remove(e.mesh); const i = enemies.indexOf(e); if (i >= 0) enemies.splice(i, 1); if (G.lock === e) { G.lock = null; G.locked = false; G.lockP = 0; } if (G.autoTgt === e) { G.autoTgt = null; G.autoAim = false; } }
const BOSS_FLOOR = .3;
// escudo da matriz ligado = existe nave-matriz viva e alguma escolta (caça/bombardeiro) viva; cacheado por quadro
function shieldOn() {
  if (G._shT === G.time) return G._sh; G._shT = G.time; let ds = false, esc = false;
  for (const o of enemies) { if (!o.alive || o.dying) continue; if (o.kind === 'dropship') ds = true; else if (o.kind === 'fighter' || o.kind === 'bomber') esc = true; if (ds && esc) break; }
  return (G._sh = ds && esc);
}
function bossFloor(e) { return (e.kind === 'dropship' || e.boss) && e.hp <= e.maxHp * BOSS_FLOOR + 1; }
function damageEnemy(e, dmg, src) {
  if (!e.alive || e.dying || NET.ghost) return;
  if (NET.on && e.netV) { if (NET.apply || (G.curSrc === 'lane' && NET.guest)) return; netHurt(e.netV, dmg * (e.netV.def.armor ?? 1)); if (!G.curSrc) { G.hits++; hitMarker(); } return; }
  if (NET.guest && e.kind !== 'power') { if (NET.apply || !e.nid) return; netEv('d', e.nid, Math.round(dmg * 10) / 10); G.hits++; hitMarker(); return; }
  if (e.kind === 'power') { collectPower(e); return; }
  if (NET.host && NC.on) dmg = coopDmg(e, dmg);
  // escudo da nave-matriz: enquanto houver caças/bombardeiros de escolta, só 15% do dano passa
  if (e.kind === 'dropship') {
    if (G.mission && G.mission.bossTake) dmg *= G.mission.bossTake; // multiplicador de dano da fase (t5: 2×)
    let esc = 0; for (const o of enemies) if (o.alive && !o.dying && (o.kind === 'fighter' || o.kind === 'bomber')) esc++;
    if (esc && !(NC.on && G.mission.coop.baterias)) { dmg *= .15; if (G.time - (G.shieldMsg || -99) > 20) { G.shieldMsg = G.time; radio('A matriz está com escudo! Derrube a escolta (' + esc + ' aeronaves) para desligá-lo.'); } }
  }
  // o apoio enfraquece a matriz/chefe, mas não a derruba: até 30% da vida; o resto é com o jogador
  if ((e.kind === 'dropship' || e.boss) && G.curSrc === 'sup' && player && player.alive) {
    const fl = e.maxHp * BOSS_FLOOR; if (e.hp - dmg < fl) { dmg = Math.max(0, e.hp - fl);
      if (!G.bossFloorMsg) { G.bossFloorMsg = true; radio('O apoio deixou a matriz em ' + Math.round(BOSS_FLOOR * 100) + '%. O golpe final é seu!'); } }
    if (dmg <= 0) return;
  }
  e.lastSrc = G.curSrc; e.lastSrcV = G.curSrcV; e.lastTeam = G.curSrc === 'lane' ? G.curTeam : 'A'; if (TEAM.on) dipHit(e.lastTeam, tmE(e), dmg, G.curSrc === 'lane'); if (G.curSrc === 'sup' && G.ai && G.ai[G.curSrcV] && !e.hitBy?.[G.curSrcV + G.time.toFixed(1)]) G.ai[G.curSrcV].hits++; e.hp -= dmg; if (G.curSrc !== 'sup' && G.curSrc !== 'lane' && G.curSrc !== 'net') { G.hits++; if (player && !G.bot) { const vs = vstat(player.kind); vs.hits++; vs.engSum += e.pos.distanceTo(player.pos); vs.engN++; } }
  if (G.curSrc !== 'lane' && G.curSrc !== 'net') hitMarker();
  if (e.hp <= 0) killEnemy(e);
}
// nave abatida: os brilhos (MeshBasic opaco) viram carcaça; troca o material de cada malha (o original é de todas as naves do tipo).
// Transparente fica (disco do rotor). M.ruin já está compilado: nada recompila
function enemyGlowOff(e) { if (e.mesh) e.mesh.traverse(o => { if (o.isMesh && o.material && o.material.isMeshBasicMaterial && !o.material.transparent && o.material !== BEAM_MAT) o.material = M.ruin; }); }
function killEnemy(e) {
  if (NET.host) { netKilled(e, 0); if (e.lastSrc !== 'lane' && e.lastSrc !== 'sup') { const k = e.lastSrc === 'net' ? e.lastSrcV : Rede.R.eu; NET.pl[k] = (NET.pl[k] || 0) + 1; } }
  const lane = e.lastSrc === 'lane'; // MOBA: abate de robô aliado ou torre da pista não dá pontos nem conta para o jogador
  if (!lane) { G.score += e.def.score; G.kills++; } if (lane) { } else if (e.lastSrc === 'sup') { G.supKills = (G.supKills || 0) + 1; if (G.ai && G.ai[e.lastSrcV]) G.ai[e.lastSrcV].kills++; } else if (e.lastSrc === 'net') { } else if (player && !G.bot) vstat(player.kind).kills++; else if (G.bot) G.botKills = (G.botKills || 0) + 1;
  if (e.convoy && G.convoyLeft > 0 && --G.convoyLeft === 0) { G.score += 1500; radio('Comboio inteiro destruído! +1500 pontos e um bônus.'); sfx('power', 1); spawnEnemy('power', { pos: e.pos.clone().setY(heightAt(e.pos.x, e.pos.z) + 8), ptype: pick(Object.keys(POWERS)) }); }
  onKill(e); if (TEAM.on && e.lane) dipKill(e.lastTeam, e.lane.team);
  if (G.lock === e) { G.lock = null; G.locked = false; G.lockP = 0; }
  if (e.def.air && e.kind !== 'drone' && e.kind !== 'dropship') {
    e.dying = true; e.hostile = false; e.t = 0; e.spin = rand(-4, 4); enemyGlowOff(e);
    explode(e.pos, e.def.size * .7, {});
  } else if (e.kind === 'dropship') {
    for (let i = 0; i < 8; i++) setTimeout(() => explode(_a.copy(e.pos).add(_b.set(rand(-25, 25), rand(-10, 10), rand(-25, 25))), rand(3, 5), { debris: true }), i * 180);
    setTimeout(() => { explode(e.pos, 9, { debris: true, hurt: true }); wreckDamage(e, e.pos, 20); removeEnemy(e); }, 1600);
    e.dying = true; e.hostile = false; e.vel.set(0, 0, 0); e.spin = .3; e.t = -10; enemyGlowOff(e);
  } else { explode(e.pos, e.def.size, { debris: true, hurt: true }); wreckDamage(e, e.pos); removeEnemy(e); }
  const chance = G.mode === 'arcade' ? .16 : .07;
  if (e.kind !== 'drone' && !e.lane && Math.random() < chance) spawnEnemy('power', { pos: e.pos.clone().setY(Math.max(e.pos.y, heightAt(e.pos.x, e.pos.z) + 8)), ptype: pick(Object.keys(POWERS)) });
}
function collectPower(e) {
  if (!e.alive) return;
  if (NET.guest && e.nid) { netEv('q', e.nid); NET.map.delete(e.nid); }
  const p = player;
  if (e.ptype === 'repair' && p) p.hp = Math.min(p.maxHp, p.hp + p.maxHp * .35);
  if (e.ptype === 'ammo' && p) p.ammo = p.def.weapons.map(w => w.ammo ?? Infinity);
  if (e.ptype === 'rapid' && p) p.rapid = 15;
  radio('Bônus: ' + POWERS[e.ptype].txt); sfx('power', 1);
  for (let i = 0; i < 30; i++) { const c = POWERS[e.ptype].col; FIRE.spawn(e.pos.x, e.pos.y, e.pos.z, rand(-12, 12), rand(-12, 12), rand(-12, 12), rand(.4, .8), 1.5, .2, c[0], c[1], c[2], c[0] * .3, c[1] * .3, c[2] * .3, 1, 2, 0); }
  removeEnemy(e);
}

// ============================================================ projéteis
const projectiles = [];
const ORB_GEO = new THREE.IcosahedronGeometry(.55, 2);
const PGEO = { bullet: new THREE.BoxGeometry(.16, .16, 3.4), shell: new THREE.SphereGeometry(.35, 8, 6), missile: new THREE.CylinderGeometry(.18, .18, 2.2, 8).rotateX(Math.PI / 2), plasma: new THREE.SphereGeometry(.4, 8, 6), lob: new THREE.SphereGeometry(.8, 10, 8), bomb: new THREE.CapsuleGeometry(.45, 1.3, 4, 8) };
const PMAT = { bullet: glow(5, 3.6, 1.2), bulletE: glow(5, 3.6, 1.2), shell: glow(5, 2.6, .8), missile: M.white, plasma: glow(2.6, .35, 1.9), lob: glow(.8, 5, 1.4), bomb: M.dark };
// ---------- estrela em TODOS os tiros (metralhadora, canhão, foguetes e os tiros das naves)
// Mesma estrela das luzes: base grossa e pontas finas, ângulos irregulares, gira com o ângulo e a distância de visão;
// perto = estrela forte (pontas longas, fios, leve arco-íris), longe = 4 pontas curtas. Nunca vira pontinho nem quadrado:
// tem tamanho mínimo na tela e fica mais fraca de longe; nasce e some em degradê. Uma malha instanciada desenha todos
// os tiros de uma vez (antes era um sprite por bala, um desenho por bala por quadro).
const STAR_ATLAS = (() => { const C = 256, c = document.createElement('canvas'); c.width = C * 4; c.height = C * 3; const g = c.getContext('2d');
  for (let tr = 0; tr < 3; tr++) for (let v = 0; v < 4; v++) g.drawImage(FLARE_TIERS[tr][v].image, v * C + C * .03, tr * C + C * .03, C * .94, C * .94);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; })();
const SHOT_STAR_MAT = new THREE.ShaderMaterial({
  uniforms: { uMap: { value: STAR_ATLAS }, uPxK: { value: 500 }, uSpin: { value: 1 }, uFogD: { value: .001 }, uStr: { value: .6 }, uSize: { value: 1 } },
  vertexShader: `attribute vec3 iPos; attribute vec4 iDat; attribute vec4 iCol;
    uniform float uPxK, uSpin, uFogD, uStr, uSize;
    varying vec2 vUv; varying vec3 vCol; varying float vA, vW1, vW2, vVar;
    void main(){
      vec3 toC = cameraPosition - iPos; float dist = max(length(toC), .01); toC /= dist;
      float s = iDat.z * uSize, px = s * uPxK / dist;                                   // tamanho na tela (px) no tamanho real
      float grow = max(1., iCol.w / max(px, .001)); px *= grow;                        // piso legível: de longe não vira ponto
      vW1 = smoothstep(16., 30., px); vW2 = smoothstep(70., 130., px);                 // 4 pontas curtas -> média -> forte
      vA = iDat.w * clamp(uStr * 1.5, 0., 1.) * clamp(1. / grow, .3, 1.) * exp(-uFogD * uFogD * dist * dist);
      vCol = iCol.rgb; vVar = iDat.y; vUv = position.xy + .5;
      float rot = iDat.x + (atan(toC.x, toC.z) * .9 + asin(clamp(toC.y, -1., 1.)) * 1.3 + log(1. + dist) * .45) * uSpin;
      float cr = cos(rot), sr = sin(rot);
      vec4 mv = modelViewMatrix * vec4(iPos, 1.);
      mv.xy += vec2(cr * position.x - sr * position.y, sr * position.x + cr * position.y) * (px / uPxK) * (-mv.z);
      gl_Position = projectionMatrix * mv; }`,
  fragmentShader: `uniform sampler2D uMap; varying vec2 vUv; varying vec3 vCol; varying float vA, vW1, vW2, vVar;
    void main(){
      vec2 u = clamp(vUv, 0., 1.); float x = (vVar + u.x) * .25;
      vec4 t = mix(mix(texture2D(uMap, vec2(x, (2. + u.y) / 3.)), texture2D(uMap, vec2(x, (1. + u.y) / 3.)), vW1), texture2D(uMap, vec2(x, u.y / 3.)), vW2);
      float a = t.a * vA; if (a < .003) discard;
      gl_FragColor = vec4(vCol * t.rgb * 1.8, a); }`,
  transparent: true, depthWrite: false, depthTest: true, blending: THREE.AdditiveBlending
}); SHOT_STAR_MAT.userData.shared = true;
const SHOT_STARS = { cap: 0, mesh: null, aP: null, aD: null, aC: null }, SHOT_COLS = new Map();
function shotStarsCap(n) {
  if (SHOT_STARS.cap >= n && SHOT_STARS.mesh) return;
  const cap = Math.max(256, 2 ** Math.ceil(Math.log2(Math.max(1, n)))), g = new THREE.InstancedBufferGeometry(), q = new THREE.PlaneGeometry(1, 1);
  g.index = q.index; g.setAttribute('position', q.getAttribute('position'));
  const at = k => new THREE.InstancedBufferAttribute(new Float32Array(cap * k), k).setUsage(THREE.DynamicDrawUsage);
  const aP = at(3), aD = at(4), aC = at(4); g.setAttribute('iPos', aP); g.setAttribute('iDat', aD); g.setAttribute('iCol', aC); g.instanceCount = 0;
  if (SHOT_STARS.mesh) { scene.remove(SHOT_STARS.mesh); SHOT_STARS.mesh.geometry.dispose(); }
  const m = new THREE.Mesh(g, SHOT_STAR_MAT); m.frustumCulled = false; m.renderOrder = 5; m.layers.set(1); m.userData.noShadow = true; scene.add(m); // camada 1: fora do GTAO
  Object.assign(SHOT_STARS, { cap, mesh: m, aP, aD, aC });
}
// cor, tamanho (m) e piso na tela (px) de cada tipo de tiro
function shotShine(o) {
  const SC = o.orb ? ['#38dcff', 4.5, 22] : { plasma: ['#ff6ae0', 3.6, 20], lob: ['#8aff6a', 6, 22], bullet: [o.owner === 'p' ? '#ffd27a' : '#ff9a5a', 2.2, 13], missile: ['#ffc080', 4.5, 20], shell: ['#ffb060', 3, 16], bomb: ['#ff70d0', 2.4, 16] }[o.kind];
  if (!SC) return null;
  let c = SHOT_COLS.get(SC[0]); if (!c) SHOT_COLS.set(SC[0], c = new THREE.Color(SC[0]));
  return { c, s: SC[1] * 1.3, min: SC[2], rot: Math.random() * TAU, v: Math.floor(Math.random() * 4) };
}
// luzinhas pequenas do cenário (balizamento do heliponto etc.): também ganham estrela, que acende e apaga junto com elas
const SMALL_STARS = []; // { obj, c, s, min, k: () => brilho 0..1 } — refeita a cada buildWorld
const _ssw = new THREE.Vector3();
function updateShotStars() {
  let n = SMALL_STARS.length; for (const p of projectiles) if (p.shine) n++;
  shotStarsCap(n);
  const { aP, aD, aC, mesh } = SHOT_STARS, P = aP.array, D = aD.array, Cc = aC.array; let i = 0;
  const put = (x, y, z, sh, a) => { P[i * 3] = x; P[i * 3 + 1] = y; P[i * 3 + 2] = z; D[i * 4] = sh.rot; D[i * 4 + 1] = sh.v; D[i * 4 + 2] = sh.s; D[i * 4 + 3] = a;
    Cc[i * 4] = sh.c.r; Cc[i * 4 + 1] = sh.c.g; Cc[i * 4 + 2] = sh.c.b; Cc[i * 4 + 3] = sh.min; i++; };
  if (S.flares !== false) {
    for (const p of projectiles) { const sh = p.shine; if (!sh) continue;
      put(p.pos.x, p.pos.y, p.pos.z, sh, Math.min(1, p.age / .05) * (p.life !== undefined ? clamp(p.life / .12, 0, 1) : 1)); } // nasce e some em degradê
    for (const sh of SMALL_STARS) { if (!lightShown(sh.obj)) continue; // peça arrancada, escondida ou dentro de algo invisível: sem estrela
      const a = sh.k(); if (a < .02) continue;
      sh.obj.getWorldPosition(_ssw); _ssw.y += sh.dy || 0;
      // luz rente ao chão: a estrela vem um pouco para a frente (rumo à câmera), senão a metade de baixo some atrás do piso
      const tx = camera.position.x - _ssw.x, ty = camera.position.y - _ssw.y, tz = camera.position.z - _ssw.z, td = Math.hypot(tx, ty, tz) || 1, push = clamp(td * .12, .3, 2.5) / td;
      put(_ssw.x + tx * push, _ssw.y + ty * push, _ssw.z + tz * push, sh, a); }
  }
  mesh.geometry.instanceCount = i;
  if (i) for (const [A, k] of [[aP, 3], [aD, 4], [aC, 4]]) { A.clearUpdateRanges(); A.addUpdateRange(0, i * k); A.needsUpdate = true; }
  const u = SHOT_STAR_MAT.uniforms; u.uSize.value = S.flareSize ?? 1; u.uStr.value = S.flareStrength ?? .6; u.uSpin.value = S.flareSpin ?? 1;
  u.uPxK.value = camera.projectionMatrix.elements[5] * (renderer.domElement.clientHeight || innerHeight) / 2;
  u.uFogD.value = scene.fog && scene.fog.density ? scene.fog.density : 0;
}
function smallStar(obj, color, s, min, k, dy) {
  let c = SHOT_COLS.get(color); if (!c) SHOT_COLS.set(color, c = new THREE.Color(color));
  SMALL_STARS.push({ obj, c, s, min, k, dy, rot: Math.random() * TAU, v: Math.floor(Math.random() * 4) });
}
function spawnProjectile(o) {
  if (o.owner === 'e' && G.eDmg) o.dmg *= G.eDmg;
  if (o.owner === 'p' && o.src !== 'lane' && G.tech && G.tech.perf) o.dmg *= 1.25; // tecnologia: munição perfurante
  const m = o.orb ? new THREE.Mesh(ORB_GEO, CYAN_GLOW) : new THREE.Mesh(PGEO[o.kind], PMAT[o.kind]);
  if (o.kind === 'plasma') m.scale.set(1, 1, 3);
  m.position.copy(o.pos); scene.add(m);
  const p = Object.assign({ mesh: m, pos: m.position, prev: o.pos.clone(), age: 0, gravity: 0, splash: 0 }, o);
  p.pos = m.position;
  if (o.vel) p.vel = o.vel.clone(); // cópia própria: enemyFire/mxShoot passavam um vetor temporário compartilhado (_d/_mxu), e todos os tiros
  // em voo andavam com o último valor dele (muitas vezes uma posição: 300–600 m/s, para longe do alvo): Saqueador, Colosso, nave-matriz,
  // defensores das missões 10+ e robôs/torres da pista do MOBA quase nunca acertavam
  if (o.kind === 'missile') { p.light = grabLight(p, o.orb ? '#6ff2ff' : '#ffb070', 900); }
  p.shine = shotShine(o); // estrela do tiro (desenhada junto com as outras em updateShotStars)
  projectiles.push(p); if (NET.on) netShot(p, o); return p;
}
function removeProjectile(p, i) { scene.remove(p.mesh); if (p.light && p.light.follow === p) { p.light.follow = null; p.light.t = 0; p.light.dur = .15; } p.light = null; projectiles.splice(i, 1); } // a luz do míssil apaga em 0,15 s no impacto (antes ficava ~99 s parada no ar); só mexe na luz se ela ainda for dele
function laneProjHit(p) { // MOBA de alianças: tiro de unidade/torre da pista acerta quem é inimigo da equipe dela (a IA contra a IA também)
  const t = p.team;
  for (const e of enemies) { if (!e.alive || e.dying || e.kind === 'power' || !hostile(t, tmE(e))) continue;
    if (segSphere(p.prev, p.pos, e.pos, e.radius + (p.kind === 'bullet' ? .6 : 1))) { impact(p, p.pos.clone()); damageEnemy(e, p.dmg); return true; } }
  if (!hostile(t, 'A')) return false;
  if (player && player.alive && segSphere(p.prev, p.pos, centerOf(player, _d), player.radius)) { const hr = hitRate(); AU.rate = hr; impact(p, p.pos.clone()); AU.rate = 1; damagePlayer(p.dmg, hr);
    if (!p.ghost && player.alive && AIR_SHAPE[player.kind] && AIR_SHAPE[player.kind].rotor) rotorHitTest(player, p); return true; } // igual ao tiro inimigo comum: o rotor também apanha
  for (const sv of aiVehicles()) if (segSphere(p.prev, p.pos, centerOf(sv, _d), sv.radius)) { impact(p, p.pos.clone()); hurtVehicle(sv, p.dmg); return true; }
  for (const u of LW.allies) if (u.alive && segSphere(p.prev, p.pos, _d.set(u.pos.x, u.pos.y + 1.2, u.pos.z), u.radius)) { impact(p, p.pos.clone()); lwHurt(u, p.dmg); return true; }
  return false;
}
function updateProjectiles(dt) {
  for (let i = projectiles.length - 1; i >= 0; i--) {
    const p = projectiles[i]; NET.ghost = !!p.ghost;
    p.prev.copy(p.pos); p.age += dt; p.life -= dt; G.curSrc = p.src || null; G.curSrcV = p.srcV || null; G.curOwner = p.owner; G.curTeam = p.team || null; G.curKind = p.kind; tierBurst(p);
    if (p.gravity) p.vel.y -= 9.8 * p.gravity * dt;
    if (p.gseek) { const T = p.gseek; if (!T.alive || T.dying) p.gseek = null; else {
      const sp = p.vel.length(); _ga.copy(p.vel).divideScalar(sp); centerOf(T, _gb); if (T.vel) _gb.addScaledVector(T.vel, Math.min(1, _gb.distanceTo(p.pos) / sp));
      _gb.sub(p.pos).normalize(); if (_ga.dot(_gb) > .9) { _ga.lerp(_gb, Math.min(1, S.gunSeek * dt)).normalize(); p.vel.copy(_ga).multiplyScalar(sp); } else p.gseek = null; } }
    if (p.kind === 'missile') {
      const sp = Math.min(p.maxSpeed, p.vel.length() + 220 * dt);
      // todo míssil do jogador é perseguidor: sem alvo (ou alvo morto), procura outro em voo
      if (p.owner === 'p' && (!p.target || !p.target.alive || p.target.dying)) {
        p.seekT = (p.seekT || 0) - dt;
        if (p.seekT <= 0) { p.seekT = .15; p.target = acquireMissileTarget(p.pos, _c.copy(p.vel).normalize(), (p.orb ? 130 : p.aimPt ? 20 : 70) * DEG, MISSILE_RANGE); if (p.direct && p.target && p.target.pos.distanceTo(p.pos) > MSL_PERTO) p.direct = false; } // com ponto mirado (chão, torre): só desvia para inimigo quase na frente
      }
      const T = p.target && p.target.alive && !p.target.dying ? p.target : null;
      if ((T || p.aimPt) && p.age > (p.boost || .12)) {
        // mira no ponto de interceptação (onde o alvo vai estar), como os atiradores inimigos; sem inimigo, no ponto que a mira marcou (chão, torre)
        const tc = T ? centerOf(T, _e) : _e.copy(p.aimPt), dist = tc.distanceTo(p.pos);
        const tgo = Math.min(3, dist / Math.max(60, sp));
        if (T && T.vel) tc.addScaledVector(T.vel, tgo * .95);
        missileRoute(p, tc, dt); // morro no caminho: mira acima da crista antes de descer no alvo
        _a.copy(p.vel).normalize(); _b.copy(tc).sub(p.pos).normalize();
        const pE = p.owner === 'e'; // míssil inimigo (guiagem leve): curva constante e espoleta curta, dá para fugir com uma curva fechada
        const turn = (p.turn || 6.5) * (pE ? 1 : dist < 160 ? 2.4 : dist < 320 ? 1.4 : 1);   // o do jogador vira mais forte na aproximação final
        _a.lerp(_b, Math.min(1, turn * dt)).normalize(); p.vel.copy(_a);
        // espoleta de proximidade: explode ao passar perto (não precisa acertar em cheio)
        if (T && centerOf(T, _d).distanceTo(p.pos) < (T.radius || 3) + (pE ? 2.5 : T.def && T.def.air ? 4.5 : 6.5)) { p.prox = T; }
      } else p.vel.normalize();
      terrainPullUp(p, sp, dt); // radar de terreno: nunca entra no morro
      p.vel.multiplyScalar(sp);
      _a.copy(p.vel).normalize();
      if (p.orb) { // bola de energia: rastro de faíscas ciano que somem rápido, sem fumaça; pulsa
        p.mesh.scale.setScalar(1 + Math.sin(p.age * 30) * .18);
        for (let k = 0; k < 2; k++) FIRE.spawn(p.pos.x - _a.x * .6 + rand(-.3, .3), p.pos.y - _a.y * .6 + rand(-.3, .3), p.pos.z - _a.z * .6 + rand(-.3, .3), rand(-1.5, 1.5), rand(-1.5, 1.5), rand(-1.5, 1.5), rand(.18, .38), 1.1, .2, .15, 2.2, 3.2, .05, .7, 1.6, 1, .5, 0);
      } else {
      SMOKE.spawn(p.pos.x - _a.x * 1.2, p.pos.y - _a.y * 1.2, p.pos.z - _a.z * 1.2, rand(-.5, .5), rand(.3, 1), rand(-.5, .5), rand(1.2, 2), .8, 4.5, .55, .55, .55, .5, .5, .5, .45, .8, -.4);
      FIRE.spawn(p.pos.x - _a.x * 1.3, p.pos.y - _a.y * 1.3, p.pos.z - _a.z * 1.3, 0, 0, 0, .08, 2.4, .8, 6, 4, 1.6, 3, 1, .2, 1, 0, 0); }
    } else if (p.kind === 'lob' || p.kind === 'plasma') {
      if (Math.random() < .5) FIRE.spawn(p.pos.x, p.pos.y, p.pos.z, 0, 0, 0, .18, p.kind === 'lob' ? 2.4 : 1.6, .2, p.kind === 'lob' ? .6 : 4, p.kind === 'lob' ? 4 : .5, p.kind === 'lob' ? 1 : 3, .1, .3, .2, .8, 0, 0);
    } else if (p.kind === 'shell') {
      if (Math.random() < .6) SMOKE.spawn(p.pos.x, p.pos.y, p.pos.z, 0, .5, 0, .8, .5, 2, .6, .6, .6, .6, .6, .6, .3, 1, 0);
    }
    p.pos.addScaledVector(p.vel, dt);
    _a.copy(p.pos).add(p.vel); p.mesh.lookAt(_a);
    let hit = false;
    if (p.prox && p.prox.alive && !p.prox.dying) { const T = p.prox;
      if (p.owner === 'p') { impact(p, p.pos.clone()); damageEnemy(T, p.dmg); }
      else if (T === player) { const hr = hitRate(); AU.rate = hr; impact(p, p.pos.clone()); AU.rate = 1; damagePlayer(p.dmg, hr); } // míssil inimigo guiado (defensores das missões 10+)
      else if (TEAM.on && enemies.includes(T)) { impact(p, p.pos.clone()); damageEnemy(T, p.dmg); } // MOBA de alianças: torreta de uma equipe contra unidade de outra
      else if (TEAM.on && LW.allies.includes(T)) { impact(p, p.pos.clone()); lwHurt(T, p.dmg); }
      else { impact(p, p.pos.clone()); hurtVehicle(T, p.dmg); }
      hit = true; }
    else if (TEAM.on && p.src === 'lane' && p.team) hit = laneProjHit(p); // MOBA de alianças: acerta quem é inimigo da equipe que atirou
    else if (p.owner === 'p') {
      for (const e of enemies) {
        if (!e.alive || e.dying || (TEAM.on && !hostile('A', tmE(e)))) continue; // aliado: o tiro passa
        if (segSphere(p.prev, p.pos, e.pos, (e.radius + (p.kind === 'bullet' ? .6 : 1)) * (p.pl && p.kind === 'bullet' ? 1.25 : 1))) { // bala do jogador: raio 25% maior (ajuda de pontaria)
          impact(p, p.pos.clone()); damageEnemy(e, p.dmg); hit = true; break;
        }
      }
    } else {
      if (player && player.alive && segSphere(p.prev, p.pos, centerOf(player, _d), player.radius)) { const hr = hitRate(); AU.rate = hr; impact(p, p.pos.clone()); AU.rate = 1; damagePlayer(p.dmg, hr); hit = true;
        if (!p.ghost && player.alive && AIR_SHAPE[player.kind] && AIR_SHAPE[player.kind].rotor) rotorHitTest(player, p); }
      else for (const sv of aiVehicles()) if (segSphere(p.prev, p.pos, centerOf(sv, _d), sv.radius)) { impact(p, p.pos.clone()); hurtVehicle(sv, p.dmg); hit = true; break; }
      if (!hit && LW.allies.length) for (const u of LW.allies) if (u.alive && segSphere(p.prev, p.pos, _d.set(u.pos.x, u.pos.y + 1.2, u.pos.z), u.radius)) { impact(p, p.pos.clone()); lwHurt(u, p.dmg); hit = true; break; } // MOBA: robôs aliados
      if (!hit && MX && MX.trucks.length && mxProjHit(p)) hit = true; // caminhões da escolta
    }
    // prédios (os do jogador causam 35% do dano na própria base) e ruínas com paredes internas
    if (!hit) for (const b of buildings) {
      if (!b.alive && !(b.walls && b.walls.length)) continue;
      if (p.src === 'lane' ? !hostile(p.team || (p.owner === 'p' ? 'A' : 'B'), tmB(b)) : p.owner === 'e' && !hostile(p.team || 'B', tmB(b))) continue; // MOBA: cada lado atravessa a própria base (e a dos aliados)
      // cilindro do prédio (raio horizontal, até o telhado real) — não uma esfera que passa do telhado
      const top = bY(b) + (b.alive ? b.height * b.mesh.scale.y : 5.5);
      if (p.pos.y > top + 1 && p.prev.y > top + 1) continue;
      if (segSphere(p.prev, p.pos, _e.set(b.pos.x, Math.min(p.pos.y, top), b.pos.z), b.radius * (b.alive ? .9 : .8))) { impact(p, p.pos.clone()); damageBuilding(b, p.dmg * (p.owner === 'p' && b.alive && !hostile('A', tmB(b)) ? .35 : 1), p.prev); if (p.owner === 'p' && b.alive && tmB(b) === 'A') { const k = p.src === 'sup' ? 'ai_' + p.srcV : 'jogador'; (G.ff ||= {})[k] = (G.ff[k] || 0) + p.dmg * .35; } hit = true; break; }
    }
    // árvores, pedras, postes, barreiras, caixas, caminhões
    if (!hit) { const o = envHitSeg(p.prev, p.pos); if (o) { impact(p, p.pos.clone(), true); hitEnv(o, p.dmg, p.prev); hit = true; } }
    if (!hit) {
      const gh = heightAt(p.pos.x, p.pos.z);
      if (p.pos.y < gh) { p.pos.y = gh + .3; impact(p, p.pos.clone(), true); hit = true; }
      else if (p.pos.y < region.water) { splashWater(p.pos); if (p.splash) { p.pos.y = region.water; impact(p, p.pos.clone(), true); } hit = true; } // explosivo na água ainda fere quem está perto
    }
    if (!hit && p.aimPt && !(p.target && p.target.alive) && !(p.aimB && p.aimB.alive) && p.age > (p.boost || .12) && segSphere(p.prev, p.pos, p.aimPt, 3)) { impact(p, p.pos.clone(), true); hit = true; } // chegou no ponto mirado (o prédio já caiu): explode ali
    if (hit || p.life <= 0) {
      if (!hit && (p.kind === 'missile' || p.kind === 'shell')) impact(p, p.pos.clone());
      removeProjectile(p, i);
    } else if (p.mesh.material === PMAT.missile) { }
  }
  G.curSrc = null; G.curOwner = null; G.curTeam = null; NET.ghost = false; tierBurst(null);
}
// direção para onde o impacto "espirra": no chão, a normal do relevo somada ao ricochete do tiro; num alvo, de volta para quem atirou e para cima
function impactDir(p, at, ground) {
  const v = p.vel && p.vel.lengthSq() > 1e-4 ? V3().copy(p.vel).normalize() : V3(0, -1, 0);
  if (ground) { const n = normalAt(at.x, at.z, V3()); const r = v.clone().addScaledVector(n, -2 * v.dot(n)); return n.addScaledVector(r, .7).normalize(); }
  return v.multiplyScalar(-.8).add(V3(0, .5, 0)).normalize();
}
function impact(p, at, ground = false) {
  const dir = impactDir(p, at, ground);
  if (p.kind === 'bullet') {
    for (let i = 0; i < 5; i++) { _a.randomDirection().addScaledVector(dir, 1.8).normalize(); const sp = rand(6, 15); FIRE.spawn(at.x, at.y, at.z, _a.x * sp, _a.y * sp, _a.z * sp, rand(.15, .35), .6, .1, 6, 4, 1.5, 2, .5, .1, 1, 1, 18); }
    if (ground) for (let i = 0; i < 2; i++) SMOKE.spawn(at.x, at.y, at.z, rand(-1, 1), rand(1, 3), rand(-1, 1), rand(.6, 1.2), .6, 2.6, .55, .48, .38, .6, .55, .48, .6, 2, 1);
  } else if (p.kind === 'plasma') {
    if (ground) plasmaDisc(at, heightAt(at.x, at.z), .35, EXQ.n);
    for (let i = 0; i < 8; i++) { _a.randomDirection().addScaledVector(dir, 1.2).normalize(); const sp = rand(4, 11); FIRE.spawn(at.x, at.y, at.z, _a.x * sp, _a.y * sp, _a.z * sp, rand(.2, .4), 1.2, .2, 4, .6, 3, 1, .1, .8, 1, 2, 0); }
    grabLight({ pos: at }, '#ff60d0', 300, .12);
  } else {
    const size = p.kind === 'bomb' ? 2.6 : p.kind === 'shell' ? 1.6 : p.kind === 'lob' ? 1.0 : 1.3;
    explode(at, p.orb ? 1.1 : size, { debris: p.kind === 'shell' || p.kind === 'bomb', tint: p.orb ? [1, 3.4, 4.2] : p.kind === 'lob' ? [.6, 4, 1.2] : null, dir });
    if (p.splash) splash(at, p.splash, p.dmg, p.owner);
  }
}
function splash(at, r, dmg, owner) {
  if (NET.ghost) return; // tiro de outro jogador: quem atirou já calcula o dano
  const lt = TEAM.on && G.curSrc === 'lane' ? G.curTeam : null; // MOBA de alianças: estilhaço da pista fere só quem é inimigo da equipe que atirou
  if (lt || owner === 'p') { for (const e of enemies.slice()) { if (!e.alive || e.dying || (TEAM.on && !hostile(lt || 'A', tmE(e)))) continue; const d = e.pos.distanceTo(at); if (d < r + e.radius) damageEnemy(e, dmg * clamp(1 - d / (r + e.radius), .3, 1) * .6); } }
  if (lt ? hostile(lt, 'A') : owner !== 'p') {
    if (player && player.alive) { const d = player.pos.distanceTo(at); if (d < r + player.radius) damagePlayer(dmg * clamp(1 - d / (r + player.radius), .2, 1)); }
    for (const sv of aiVehicles()) { const d = sv.pos.distanceTo(at); if (d < r + sv.radius) hurtVehicle(sv, dmg * clamp(1 - d / (r + sv.radius), .2, 1)); }
    if (MX && MX.trucks.length) mxSplash(at, r, dmg);
    for (const u of LW.allies) if (u.alive) { const d = u.pos.distanceTo(at); if (d < r + u.radius) lwHurt(u, dmg * clamp(1 - d / (r + u.radius), .2, 1)); }
  }
  const fb = owner === 'p' ? .35 : 1, lane = G.curSrc === 'lane';
  if (G.state === 'play') {
    for (const b of buildings) { if (at.y > bY(b) + b.height + r) continue; if (lane ? !hostile(G.curTeam || (owner === 'p' ? 'A' : 'B'), tmB(b)) : owner === 'e' && !hostile(G.curTeam || 'B', tmB(b))) continue; const d = Math.hypot(b.pos.x - at.x, b.pos.z - at.z); if (d < r + b.radius) { const dd = dmg * (hostile('A', tmB(b)) ? 1 : fb) * clamp(1 - d / (r + b.radius), .3, 1); if (owner === 'p' && b.alive && tmB(b) === 'A') { const k = G.curSrc === 'sup' ? 'ai_' + G.curSrcV : 'jogador'; (G.ff ||= {})[k] = (G.ff[k] || 0) + dd; } damageBuilding(b, dd, at); } }
    envSplash(at, r * 1.3, dmg); rampSplash(at, r * 1.3, dmg);
    if (RESC.on) for (const u of INF.units) if (u.role === 'civil' && u.civ.st === 'wait' && u.m.position.distanceTo(at) < r * .7 + 1) civDie(u, owner === 'p' ? 'Fogo amigo! Um civil foi atingido.' : 'Um civil foi atingido pelos Ossari!');
  }
}
// destroços: tudo que cai sobre um alvo causa dano de explosão (30% do ataque da nave abatida)
const WRECK_FRAC = .3;
function wreckDamage(e, at, extraR = 0, spd = 0) {
  // nave caindo: dano da explosão + energia do choque (massa × velocidade²)
  const dmg = (e.def.atk || 30) * WRECK_FRAC + (spd ? impactEnergy(e.def.mass || 5000, Infinity, spd) / J_PER_HP * 1.6 : 0), r = e.def.radius * .8 + 7 + extraR;
  envSplash(at, r, dmg * 1.5);
  if (player && player.alive) { const d = Math.max(0, at.distanceTo(centerOf(player, _f)) - player.radius); if (d < r) damagePlayer(dmg * clamp(1 - d / r, .5, 1)); }
  G.dmgTag = 'destroco_caindo'; for (const b of buildings) { const d = b.pos.distanceTo(at); if (d < r + b.radius) damageBuilding(b, .25 * dmg * clamp(1 - d / (r + b.radius), .4, 1), at); } G.dmgTag = null;
}
function splashWater(at) {
  for (let i = 0; i < 14; i++) SMOKE.spawn(at.x, region.water, at.z, rand(-3, 3), rand(6, 16), rand(-3, 3), rand(.6, 1.2), 1, 3, .8, .85, .9, .7, .75, .8, .8, .5, 14);
}

// ============================================================ efeitos
const fx = [], debris = [];
const DGEO = [new THREE.BoxGeometry(.8, .5, 1.2), new THREE.TetrahedronGeometry(.8), new THREE.BoxGeometry(1.6, .3, .6)];
let scorchList = [];
function grabLight(follow, color, peak, dur = 99) {
  if (!S.dynLights) return null;
  let best = null, bv = Infinity; // luz presa a míssil ou solda (dur 99) não é roubada; das curtas, rouba a que acaba antes
  for (const L of LIGHTS) { const rem = L.follow ? (L.dur >= 99 ? Infinity : 1e6 + (L.dur - L.t) * L.peak) : (L.dur - L.t) * L.peak; if (rem < bv) { bv = rem; best = L; } }
  if (!best) return null; // todas ocupadas: o novo fica sem luz (como com luzes dinâmicas desligadas)
  best.t = 0; best.dur = dur; best.peak = peak; best.follow = follow; best.l.color.set(color); best.lane = false; best.l.distance = 160; // (pode estar emprestada a uma luzinha da pista)
  best.l.position.copy(follow.pos);
  return best;
}
function updateLights(dt) {
  for (const L of LIGHTS) {
    L.t += dt;
    if (L.follow) {
      if (L.follow.pos) L.l.position.copy(L.follow.pos);
      if (L.follow.life !== undefined && L.follow.life <= 0) { L.follow = null; L.t = 0; L.dur = Math.min(L.dur, .15); } // dono acabou: apaga rápido
      else if (L.t > L.dur) L.follow = null;
    }
    const k = L.t < L.dur ? Math.pow(1 - L.t / L.dur, 2) : 0;
    L.l.intensity = (L.follow && L.dur >= 99) ? L.peak * S.explLight : L.peak * k * S.explLight;
    if (!S.dynLights) L.l.intensity = 0;
  }
}
const FB_MAT = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  uniforms: { t: { value: 0 }, fade: { value: 1 }, col: { value: new THREE.Color() }, seed: { value: 0 } },
  vertexShader: `uniform float t; uniform float seed; varying float vN; varying vec3 vNorm; varying vec3 vView;
    vec3 hash3(vec3 p){ p = vec3(dot(p,vec3(127.1,311.7,74.7)), dot(p,vec3(269.5,183.3,246.1)), dot(p,vec3(113.5,271.9,124.6))); return fract(sin(p)*43758.5453)*2.0-1.0; }
    float noise(vec3 p){ vec3 i=floor(p), f=fract(p); vec3 u=f*f*(3.0-2.0*f);
      return mix(mix(mix(dot(hash3(i),f), dot(hash3(i+vec3(1,0,0)),f-vec3(1,0,0)),u.x), mix(dot(hash3(i+vec3(0,1,0)),f-vec3(0,1,0)), dot(hash3(i+vec3(1,1,0)),f-vec3(1,1,0)),u.x),u.y),
                 mix(mix(dot(hash3(i+vec3(0,0,1)),f-vec3(0,0,1)), dot(hash3(i+vec3(1,0,1)),f-vec3(1,0,1)),u.x), mix(dot(hash3(i+vec3(0,1,1)),f-vec3(0,1,1)), dot(hash3(i+vec3(1,1,1)),f-vec3(1,1,1)),u.x),u.y),u.z); }
    void main(){ vec3 p = position;
      float n = noise(p * 1.6 + seed + t * 1.5) * 0.6 + noise(p * 3.7 - t * 2.0) * 0.3;
      vN = n; p += normal * n * 0.55;
      vec4 mv = modelViewMatrix * vec4(p, 1.0); vNorm = normalize(normalMatrix * normal); vView = normalize(-mv.xyz);
      gl_Position = projectionMatrix * mv; }`,
  fragmentShader: `uniform float fade; uniform vec3 col; varying float vN; varying vec3 vNorm; varying vec3 vView;
    void main(){ float rim = clamp(dot(vNorm, vView), 0.0, 1.0);
      float heat = clamp(vN * 1.4 + 0.55, 0.0, 1.0) * (0.35 + rim * 0.9);
      vec3 c = mix(col * 0.15, col * 1.5 + vec3(0.5, 0.35, 0.18) * heat * heat, heat);
      gl_FragColor = vec4(c * fade * 0.8, fade * heat); }`
});
const FB_GEO = new THREE.IcosahedronGeometry(1, 4);
// bolas de fogo, anéis de choque e marcas são REAPROVEITADOS: descartar o material apagava o shader
// e a explosão seguinte recompilava (engasgo em vídeo integrado)
const FB_POOL = [], RING_POOL = [], RING_GEO = new THREE.PlaneGeometry(2, 2), SCORCH_GEO = new THREE.PlaneGeometry(1, 1);
// anel de choque = onda de POEIRA: degradê radial (frente densa, rastro esfumaçado para dentro, borda externa suave)
const DUST_RING_TEX = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
  const gr = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(.45, 'rgba(255,255,255,.05)'); gr.addColorStop(.72, 'rgba(255,255,255,.35)');
  gr.addColorStop(.86, 'rgba(255,255,255,.75)'); gr.addColorStop(.93, 'rgba(255,255,255,.4)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  // granulado de poeira
  const im = g.getImageData(0, 0, 256, 256), d = im.data;
  for (let i = 0; i < d.length; i += 4) d[i + 3] *= .7 + Math.random() * .3;
  g.putImageData(im, 0, 0);
  const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace; return tx;
})();
const DUST_RING_MAT = new THREE.MeshBasicMaterial({ map: DUST_RING_TEX, color: '#9a8466', transparent: true, depthWrite: false, opacity: .8, fog: true });
// orçamento de explosões: muitas juntas dividem a quantidade de efeitos (o dano não muda)
const EXQ = { n: 0 };
function fireball(at, size, colHex) {
  const m = FB_POOL.pop() || new THREE.Mesh(FB_GEO, FB_MAT.clone());
  m.material.uniforms.col.value.set(colHex); m.material.uniforms.seed.value = Math.random() * 50;
  m.position.copy(at); m.rotation.set(rand(0, 3), rand(0, 3), rand(0, 3)); scene.add(m);
  const R = size * 2.4;
  fx.push({ t: 0, dur: .55 + size * .1, update(t) { const e = 1 - Math.pow(1 - t, 3); m.scale.setScalar(R * (.25 + e)); m.material.uniforms.t.value = t * 2; m.material.uniforms.fade.value = Math.pow(1 - t, 1.6); m.position.y += .04 * size; }, end() { scene.remove(m); FB_POOL.push(m); } });
}
// encaixa um disco plano no relevo: inclina pela declividade média num raio R (não só no ponto), levanta um pouco
const _gz = new THREE.Vector3(0, 0, 1), _gn = new THREE.Vector3(), _gqq = new THREE.Quaternion();
function groundAlign(m, x, z, gh, R, lift) {
  R = Math.max(2, R);
  _gn.set(heightAt(x - R, z) - heightAt(x + R, z), 2 * R, heightAt(x, z - R) - heightAt(x, z + R)).normalize();
  m.position.set(x, gh + lift + R * .04, z); m.quaternion.setFromUnitVectors(_gz, _gn); _gqq.setFromAxisAngle(_gn, rand(0, TAU)); m.quaternion.premultiply(_gqq);
}
// DISCO DE PLASMA ROXO: onda de luz plana e rápida que abre no chão (e fagulhas roxas correndo rente ao relevo)
const PLASMA_TEX = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(.55, 'rgba(190,120,255,.15)'); gr.addColorStop(.8, 'rgba(225,170,255,.9)'); gr.addColorStop(.9, 'rgba(160,80,255,.5)'); gr.addColorStop(1, 'rgba(120,40,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c); })();
const PLASMA_POOL = [];
function plasmaDisc(at, gh, size, load = 0) {
  if (S.plasmaFx === false || load > 5) return;
  const m = PLASMA_POOL.pop() || new THREE.Mesh(RING_GEO, new THREE.MeshBasicMaterial({ map: PLASMA_TEX, color: '#c48cff', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, fog: false }));
  const R1 = 6 + 7 * Math.sqrt(size);
  groundAlign(m, at.x, at.z, gh, R1 * .5, .5); scene.add(m);
  m.material.color.set('#c48cff').multiplyScalar(2.2);
  fx.push({ t: 0, dur: .55, update(k) { const e = 1 - Math.pow(1 - k, 3), s = 1 + e * R1; m.scale.set(s, s, s); m.material.opacity = (1 - k) * (1 - k); },
    end() { scene.remove(m); PLASMA_POOL.push(m); } });
  if (load < 3) { PFLOOR = gh; const n = Math.round(10 * Math.min(2, size) * S.particles);
    for (let i = 0; i < n; i++) { const a = rand(0, TAU), sp = rand(14, 30) * Math.sqrt(size);
      FIRE.spawn(at.x, gh + .8, at.z, Math.cos(a) * sp, rand(1, 4), Math.sin(a) * sp, rand(.35, .7), .9 * Math.sqrt(size), .2, 3.2, 1.6, 6, 1.4, .4, 4, 1, 2.2, 3); }
    PFLOOR = -1e9; }
  if (load < 4) grabLight({ pos: at }, '#b070ff', 900 * size, .18);
}
const BOOM_POOL = [];
function boomStar(at, size, load) {
  if (!(S.flareBoom > 0) || load > 6) return;
  const sp = BOOM_POOL.pop() || new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, depthTest: true, blending: THREE.AdditiveBlending, sizeAttenuation: false, fog: false }));
  sp.material.map = FLARE_TEX[Math.floor(Math.random() * FLARE_TEX.length)]; sp.material.color.set('#ffd9a0').multiplyScalar(5.5);
  sp.material.rotation = Math.random() * TAU; sp.renderOrder = 6; sp.layers.set(1); sp.position.copy(at); scene.add(sp);
  const dist = Math.max(8, at.distanceTo(camera.position)), base = clamp(.24 * Math.sqrt(size) * Math.sqrt(160 / dist), .12, .75) * S.flareBoom, r0 = sp.material.rotation, spin = (Math.random() - .5) * .8;
  fx.push({ t: 0, dur: .65, update(k) { // pico rápido, raios esticam e somem enquanto a bola de fogo assume
    const a = k < .1 ? smooth(0, 1, k / .1) : Math.pow(1 - (k - .1) / .9, 1.5), s = base * (.7 + k * .9); // entra e sai em degradê
    sp.scale.set(s, s, 1); sp.material.opacity = a; sp.material.rotation = r0 + k * spin; },
    end() { scene.remove(sp); BOOM_POOL.push(sp); } });
}
function explode(pos, size, opt = {}) {
  const load = EXQ.n; EXQ.n += 1;
  boomStar(pos, size, load);
  { const g0 = heightAt(pos.x, pos.z); if (pos.y - g0 < size * 2 + 4) wearStamp(pos.x, pos.z, 2 + size * 1.4, 60 + size * 35, 1); } // marca permanente no chão
  { const g0 = heightAt(pos.x, pos.z); if (pos.y - g0 < 8) { PFLOOR = g0; pos = pos.clone(); pos.y = Math.max(pos.y, g0 + .6 + size * .5); } } // nasce acima do relevo
  const q = 1 / (1 + load * .45);           // 1ª explosão: 100%; 5 juntas: ~35% dos efeitos cada
  const k = S.particles * q, at = pos.clone();
  const gameSize = size;
  // visual menor quando explode perto da câmera (sobretudo na torreta, que não sai do lugar)
  { const dc = at.distanceTo(camera.position), turret = player && player.cls === 'turret' && G.state === 'play';
    size *= clamp(dc / (turret ? 55 : 28), turret ? .3 : .5, 1); }
  const base = new THREE.Color(S.explColor);
  const tint = opt.tint;
  const hr = tint ? tint[0] : base.r * 2.6, hg = tint ? tint[1] : base.g * 2.6, hb = tint ? tint[2] : base.b * 2.6;
  const nF = Math.round(22 * size * k), nS = Math.round(12 * size * k), nSp = Math.round(16 * Math.sqrt(size) * k);
  const dir = opt.dir; // P136: com direção, o fogo e as faíscas saem para onde o impacto aponta
  for (let i = 0; i < nF; i++) {
    _a.randomDirection(); if (dir) _a.addScaledVector(dir, 1.1).normalize(); const sp = rand(3, 13) * Math.sqrt(size);
    FIRE.spawn(at.x + _a.x * rand(0, size), at.y + _a.y * rand(0, size), at.z + _a.z * rand(0, size), _a.x * sp, _a.y * sp + 2, _a.z * sp,
      rand(.35, .85) * (.8 + size * .12), size * rand(2.5, 4.5), size * rand(6, 10), hr, hg, hb, hr * .25, hg * .08, hb * .05, 1, 3, -3);
  }
  for (let i = 0; i < nS; i++) {
    _a.randomDirection(); if (dir) _a.addScaledVector(dir, .6).normalize(); _a.y = Math.abs(_a.y) * .8 + .2; const sp = rand(2, 7) * Math.sqrt(size);
    const g = rand(.07, .16);
    SMOKE.spawn(at.x + _a.x * size, at.y + _a.y * size, at.z + _a.z * size, _a.x * sp, _a.y * sp, _a.z * sp, rand(2, 4.5) * (.7 + size * .15), size * 4, size * rand(12, 18), g, g * .95, g * .9, .34, .33, .32, .75, 1.3, -2.5);
  }
  for (let i = 0; i < nSp; i++) {
    _a.randomDirection(); if (dir) _a.addScaledVector(dir, 2).normalize(); else _a.y = Math.abs(_a.y); const sp = rand(20, 60);
    FIRE.spawn(at.x, at.y, at.z, _a.x * sp, _a.y * sp, _a.z * sp, rand(.5, 1.3), .7, .3, 7, 4.5, 1.5, 2, .5, .1, 1, .4, 22);
  }
  if (load < 4) grabLight({ pos: at }, tint ? '#80ff90' : S.explColor, 2600 * size, .25 + .14 * size);
  if (size >= 1 && load < 3) fireball(at, size, tint ? '#40ff70' : S.explColor);
  const gh = heightAt(at.x, at.z);
  if (at.y - gh < 6) plasmaDisc(at, gh, size, load);
  if (at.y - gh < 6 && gameSize >= 1.2) {
    if (load < 3) {
      const ring = RING_POOL.pop() || new THREE.Mesh(RING_GEO, DUST_RING_MAT.clone()); groundAlign(ring, at.x, at.z, gh, 15 * size, .8); scene.add(ring);
      if (!ring.material.polygonOffset) { ring.material.polygonOffset = true; ring.material.polygonOffsetFactor = -4; ring.material.polygonOffsetUnits = -4; }
      // a onda corre rápido no começo e desacelera; a poeira fica ~5 s, abrindo e sumindo devagar
      const R1 = 30 * size;
      fx.push({ t: 0, dur: 5, update(t) { const e = 1 - Math.pow(1 - Math.min(1, t * 5), 3); const s = 2 + e * R1 + t * 6 * size; ring.scale.set(s, s, s); ring.material.opacity = .85 * (t < .1 ? 1 : Math.pow(1 - (t - .1) / .9, 1.6)); }, end() { scene.remove(ring); RING_POOL.push(ring); } });
      // nuvem de poeira baixa que fica pairando ~5 s no rastro do anel
      const nD = Math.round(10 * Math.min(2.5, gameSize) * S.particles * q);
      PFLOOR = gh;
      for (let i = 0; i < nD; i++) {
        const a = rand(0, TAU), r = rand(.3, 1) * R1 * .7, sp = rand(3, 9);
        const g2 = rand(.32, .42);
        SMOKE.spawn(at.x + Math.cos(a) * r * .3, gh + rand(.5, 2), at.z + Math.sin(a) * r * .3, Math.cos(a) * sp, rand(.2, 1.2), Math.sin(a) * sp,
          rand(4.2, 5.5), size * 3, size * rand(9, 14), g2 * 1.15, g2, g2 * .78, g2 * 1.2, g2 * 1.08, g2 * .88, .32, .5, -.6);
      }
      PFLOOR = -1e9;
    }
    addScorch(at.x, gh, at.z, gameSize * 3.2);
    if (G.state === 'play') envQuery(at.x, at.z, gameSize * 3.5, o => destroyEnv(o, at));
  }
  PFLOOR = -1e9;
  if (opt.debris) {
    const n = Math.round(size * 3 * k);
    for (let i = 0; i < n && debris.length < 60; i++) {
      const d = new THREE.Mesh(pick(DGEO), Math.random() < .5 ? M.ruin : M.dark); d.castShadow = i < 2;
      d.position.copy(at); _a.randomDirection(); _a.y = Math.abs(_a.y) + .4;
      const sp = rand(12, 32) * Math.sqrt(size) * .8;
      debris.push({ m: d, v: _a.clone().multiplyScalar(sp), w: V3(rand(-8, 8), rand(-8, 8), rand(-8, 8)), life: rand(2.5, 5), burn: Math.random() < .6, hurt: opt.hurt ? 4 * Math.min(2, size) : 0 });
      d.scale.setScalar(rand(.6, 1.6) * Math.min(2, size * .7)); scene.add(d);
    }
  }
  if (load < 5) sfx('boom', size, at);
  if (G.state === 'play') G.shake = Math.min(4, G.shake + size * .9 / (1 + camDist(at) / 35));
}
function addScorch(x, y, z, r) {
  const m = mesh(SCORCH_GEO, M.scorch, x, y + .25, z); m.userData.shared = true;
  m.rotation.x = -Math.PI / 2; m.rotation.z = rand(0, TAU); m.scale.set(r * 2, r * 2, 1);
  normalAt(x, z, _a); m.quaternion.setFromUnitVectors(_b.set(0, 0, 1), _a); m.rotateZ(rand(0, TAU));
  scene.add(m); scorchList.push(m);
  if (scorchList.length > 70) { const o = scorchList.shift(); scene.remove(o); }
}
// aquecimento: desenha UMA explosão completa (fogo, fumaça, destroços, papel, anel, marca, sombras) num alvo interno,
// fora da tela, e limpa tudo em seguida — o navegador compila os shaders agora e não na primeira bomba do combate
function warmFx() {
  const nFx = fx.length, nDb = debris.length, nSh = sheets.length, nSc = scorchList.length, keep = G.state;
  camera.getWorldDirection(_e); const at = camera.position.clone().addScaledVector(_e, 30);
  G.mute = true; G.state = 'warm';
  try {
    const nCh = scene.children.length, gy = heightAt(at.x, at.z);
    explode(at, 2.6, { debris: true }); explode(V3(at.x, gy + 1, at.z), 2.6, {}); paperBurst(at, 6, '#888888', 1, 1, 1); fireball(at, 1.5, '#ffaa55');
    addScorch(at.x, gy, at.z, 3);
    for (const o of scene.children.slice(nCh)) if (o.isMesh) o.position.copy(at); // anel e marca do chão também na frente da câmera
    const d0 = new THREE.Mesh(pick(DGEO), M.ruin); d0.castShadow = true; d0.position.copy(at); scene.add(d0);
    for (const d of debris.slice(nDb)) d.m.castShadow = true;
    renderer.shadowMap.needsUpdate = true;
    renderer.setRenderTarget(rt); renderer.render(scene, camera); renderer.setRenderTarget(null);
    scene.remove(d0);
  } catch (err) { console.warn('warmFx', err); }
  finally {
    G.mute = false; G.state = keep;
    for (const f of fx.splice(nFx)) { try { f.end && f.end(); } catch (e) { } }
    for (const d of debris.splice(nDb)) scene.remove(d.m);
    for (const s of sheets.splice(nSh)) scene.remove(s.m);
    for (const s of scorchList.splice(nSc)) scene.remove(s);
    FIRE.clear(); SMOKE.clear(); for (const L of LIGHTS) { L.t = L.dur = 1; L.peak = 0; L.follow = null; if (L.l) L.l.intensity = 0; }
    EXQ.n = 0;
  }
}
function updateFx(dt) {
  updateLens(dt); updateBolts(dt);
  EXQ.n *= Math.exp(-dt * 2.2);
  for (let i = fx.length - 1; i >= 0; i--) { const f = fx[i]; f.t += dt; const t = f.t / f.dur; if (t >= 1) { f.end(); fx.splice(i, 1); } else f.update(t, dt); }
  for (let i = debris.length - 1; i >= 0; i--) {
    const d = debris[i]; d.life -= dt;
    d.v.y -= 22 * dt; d.m.position.addScaledVector(d.v, dt);
    d.m.rotation.x += d.w.x * dt; d.m.rotation.y += d.w.y * dt; d.m.rotation.z += d.w.z * dt;
    const roof = roofAt(d.m.position.x, d.m.position.z, d.m.position.y + 1.5);
    // bateu na parede de um prédio abaixo do telhado: quica para fora (não atravessa)
    if (roof < -1e8 && d.big) for (const b of buildings) if (b.alive) { const dx = d.m.position.x - b.pos.x, dz = d.m.position.z - b.pos.z, r = b.radius * .85, dd = Math.hypot(dx, dz); if (dd < r && d.m.position.y < bY(b) + b.height * b.mesh.scale.y) { d.m.position.x = b.pos.x + dx / dd * r; d.m.position.z = b.pos.z + dz / dd * r; const vn = (d.v.x * dx + d.v.z * dz) / dd; if (vn < 0) { d.v.x -= 1.5 * vn * dx / dd; d.v.z -= 1.5 * vn * dz / dd; } } }
    const gh = Math.max(heightAt(d.m.position.x, d.m.position.z), roof);
    if (d.m.position.y < gh + .3) { if (d.v.y < -6) sfx('clink', Math.min(1, -d.v.y / 20), d.m.position); d.m.position.y = gh + .3; d.v.y = Math.abs(d.v.y) * .35; d.v.x *= .6; d.v.z *= .6; d.w.multiplyScalar(.6); }
    if (d.burn && Math.random() < .2) {
      const p = d.m.position;
      SMOKE.spawn(p.x, p.y, p.z, rand(-.3, .3), rand(.5, 2), rand(-.3, .3), rand(.8, 1.6), .6, 3.5, .1, .09, .08, .3, .3, .3, .55, .5, -1);
      if (d.life > 1.5) FIRE.spawn(p.x, p.y, p.z, 0, 1, 0, .2, 1.4, .5, 5, 2.4, .6, 1, .2, .05, 1, 0, -2);
    }
    if (d.hurt && d.v.lengthSq() > 25) { // pedaço em alta velocidade acertando veículo ou prédio
      const p = d.m.position;
      if (player && player.alive && p.distanceTo(centerOf(player, _e)) < player.radius + .8) { damagePlayer(d.hurt); d.hurt = 0; }
      else for (const b of buildings) if (b.alive && Math.hypot(p.x - b.pos.x, p.z - b.pos.z) < b.radius && p.y < b.pos.y + b.height * .5) { G.dmgTag = 'estilhaco'; damageBuilding(b, d.hurt, p.clone()); G.dmgTag = null; d.hurt = 0; break; }
    }
    if (d.life <= 0) { scene.remove(d.m); if (d.own) disposeDeep(d.m); debris.splice(i, 1); }
  }
  updateSheets(dt);
  // prédios danificados (ainda de pé) soltam fumaça; do estágio 2 em diante, fogo
  for (const b of buildings) if (b.alive && b.stage > 0 && b.holes && Math.random() < .2 * b.stage * S.particles) {
    _d.copy(b.holes[Math.floor(Math.random() * b.holes.length)]);
    SMOKE.spawn(_d.x, _d.y, _d.z, rand(-1, 1), rand(2, 5), rand(-1, 1), rand(2, 4), 2, 10 + b.stage * 3, .1, .09, .08, .3, .29, .28, .5, .4, -1);
    if (b.stage >= 2 && Math.random() < .5) FIRE.spawn(_d.x, _d.y, _d.z, rand(-1, 1), rand(2, 4), rand(-1, 1), rand(.4, .8), rand(1.5, 3), .5, 5, 2.2, .5, 1.2, .2, .05, 1, .5, -3);
  }
  // incêndios de prédios destruídos
  for (const b of buildings) if (!b.alive && b.fire > 0) {
    b.fire -= dt;
    if (Math.random() < .7 * S.particles) {
      const x = b.pos.x + rand(-b.radius * .6, b.radius * .6), z = b.pos.z + rand(-b.radius * .6, b.radius * .6), y = bY(b) + rand(1, 4);
      FIRE.spawn(x, y, z, rand(-1, 1), rand(2, 5), rand(-1, 1), rand(.4, .9), rand(2, 4), .5, 5, 2.2, .5, 1.2, .2, .05, 1, .5, -3);
      SMOKE.spawn(x, y + 3, z, rand(-1, 1), rand(3, 6), rand(-1, 1), rand(3, 6), 3, 16, .06, .055, .05, .25, .24, .23, .7, .3, -1);
    }
  }
}

// ============================================================ dano
// sinais de dano: fumaça clara, fumaça preta com faíscas, fogo e carcaça queimando
// água: atola e inunda veículos terrestres (exceto o aerodeslizador). Dano contínuo, sem fogo; no fim, o veículo fica inutilizado
function floodStep(v, depth, dt) {
  if (v.def.waterproof) { v.wet = false; return; } // resistente à água: aerodeslizador e bigfoot (no futuro também o carro deslizante)
  v.wet = depth > .9;
  if (!v.wet) { v.floodWarn = false; return; }
  const k = clamp((depth - .9) / 2.2, .15, 1);
  v.speed *= 1 - Math.min(.9, dt * 2.2 * k); // a água freia
  if (Math.random() < .35 * S.particles) SMOKE.spawn(v.pos.x + rand(-2, 2), region.water + .2, v.pos.z + rand(-2, 2), rand(-1, 1), rand(.5, 1.5), rand(-1, 1), rand(.4, .8), .8, 1.5, .8, .85, .9, .7, .75, .8, .5, .4, 3);
  if (v === player && !v.floodWarn) { v.floodWarn = true; radio('ÁGUA NO MOTOR! Saia da água ou o veículo vai pifar.'); sfx('alarm', .7); }
  const dmg = v.maxHp * .06 * k * dt;
  if (v === player) { player.hp -= dmg; G.dmgFlash = Math.min(1, G.dmgFlash + dmg / 60); if (player.hp <= 0) floodKill(player); }
  else { v.hp -= dmg; if (v.hp <= 0) floodKill(v); }
}
function floodKill(v) {
  if (!v.alive) return;
  v.alive = false; v.hp = 0; v.flooded = true;
  wreckVehicle(v); v.burnT = 0; // inundado: sem fogo, sem explosão
  for (let i = 0; i < 20; i++) SMOKE.spawn(v.pos.x + rand(-3, 3), region.water + .3, v.pos.z + rand(-3, 3), rand(-1, 1), rand(1, 3), rand(-1, 1), rand(.6, 1.2), 1, 2, .8, .85, .9, .7, .75, .8, .6, .5, 4);
  if (v !== player) return;
  radio('Veículo inundado e inutilizado!'); sfx('alarm', 1);
  const other = vehicles.find(o => o.alive && o !== player);
  if (G.mission.vehicles.length > 1 && other) { setTimeout(() => { if (G.state === 'play' && vehicles.includes(other) && other.alive) { switchTo(other); radio('Assumindo ' + other.def.name + '.'); } }, 1800); }
  else G.failT = 3, G.failReason = 'Seu veículo afundou e ficou inutilizado.';
}
function wreckVehicle(v) {
  v.burnT = 40;
  const GLOWS = [M.lampLens, M.glowG, M.glowM, M.glowO, CYAN_GLOW]; // lista fixa: o disco do rotor também é MeshBasic (transparente) e viraria um disco preto
  v.group.traverse(o => { if (o.isSprite && o.userData.star) { o.visible = false; return; } // estrelas das asas e do motor apagam com a carcaça
    if (o.isMesh && GLOWS.includes(o.material)) { o.material = M.ruin; return; } // lente, frisos e núcleo acesos viram carcaça
    if (o.isMesh && !o.userData.noShadow && o.material !== BEAM_MAT && o.material.type !== 'MeshBasicMaterial') o.material = M.ruin; });
  for (const f of v.m.flames || []) f.visible = false; // chama do escapamento não fica congelada acesa
  for (const h of VEH_LIGHTS) if (h.v === v) { killLight(h.L); h.halo.visible = h.beam.visible = false; h.dead = true; }
  v.group.rotation.z = rand(-.12, .12); if (v.m.pitch) v.m.pitch.rotation.x = .25;
  startWreckFall(v); // aeronave: cai até o chão (updateWrecks)
}
function updateVehDamage(dt) {
  for (const v of vehicles) {
    const f = v.alive ? v.hp / v.maxHp : 0, k = S.particles;
    if ((f > .7 && v.alive) || v.flooded || v.wet) continue; // na água: sem fumaça/fogo
    const c = centerOf(v, _e); if (v.cls !== 'heli') c.y += v.cls === 'turret' ? 1.5 : .8;
    if (!v.alive) { if (v.burnT <= 0) { if (Math.random() < .15 * k) SMOKE.spawn(c.x, c.y, c.z, rand(-.5, .5), rand(1, 2), rand(-.5, .5), rand(2, 4), 1.5, 8, .07, .065, .06, .2, .2, .2, .45, .4, -1); continue; } v.burnT -= dt; }
    const sev = v.alive ? clamp((.7 - f) / .7, 0, 1) : 1;
    // veículo do jogador: fumaça e fogo mais transparentes, menores e soprados para trás (não tapam a visão)
    const own = v === player && v.alive, op = own ? S.ownFx * (G.cockpit ? .5 : 1) : 1, sz = own ? .65 : 1, rate = own ? .55 : 1;
    if (own) { const back = v.cls === 'heli' ? 3.5 : 2; c.x -= Math.sin(v.yaw) * back; c.z -= Math.cos(v.yaw) * back; if (v.cls === 'heli') c.y -= 1.2; }
    const blow = own ? 1.6 : .3; // o rotor e o deslocamento empurram a fumaça para trás
    // fumaça: clara no começo, preta e densa perto da destruição
    if (Math.random() < (.35 + sev * .9) * k * rate) {
      const g = lerp(.5, .06, sev);
      SMOKE.spawn(c.x + rand(-1, 1), c.y, c.z + rand(-1, 1), rand(-.6, .6) - v.vel.x * blow, rand(2, 4) + sev * 2, rand(-.6, .6) - v.vel.z * blow, rand(1.5, 3) * (own ? .7 : 1), (1 + sev * 1.5) * sz, (6 + sev * 10) * sz, g, g * .95, g * .9, g + .1, g + .1, g + .1, (.5 + sev * .3) * op, .4, -1);
    }
    if (f < .45 && Math.random() < .25 * k * rate) for (let i = 0; i < 3; i++) FIRE.spawn(c.x, c.y, c.z, rand(-6, 6), rand(2, 9), rand(-6, 6), rand(.15, .35), .35 * sz, .1, 7, 5, 2, 3, 1, .2, op, 0, 14);
    if (f < .25 && Math.random() < (v.alive ? .8 : 1) * k * rate) {
      FIRE.spawn(c.x + rand(-1.2, 1.2), c.y + rand(0, .8), c.z + rand(-1.2, 1.2), rand(-1, 1) - v.vel.x * (own ? .4 : 0), rand(2, 5), rand(-1, 1) - v.vel.z * (own ? .4 : 0), rand(.4, .8), rand(1.8, 3.2) * (v.alive ? 1 : 1.4) * sz, .5, 5, 2.2, .5, 1.2, .2, .05, op, .5, -3);
      if (Math.random() < .03) grabLight({ pos: c.clone() }, '#ff7a2a', 500, .3);
    }
  }
}
// tiros tomados em sequência (até 0,8 s entre eles): cada um sobe 1 semitom, até 1 oitava
function hitRate() {
  const now = performance.now();
  if (now - (G.hitLast || 0) > 30) { G.hitSeq = now - (G.hitLast || 0) < 800 ? Math.min(12, (G.hitSeq || 0) + 1) : 0; G.hitLast = now; }
  return Math.pow(2, G.hitSeq / 12);
}
function damagePlayer(d, hr) {
  if (!player || !player.alive || G.state !== 'play' || NET.ghost) return;
  player.hp -= d; player.hitT = G.time; G.dmgFlash = Math.min(1, G.dmgFlash + d / 40);
  AU.rate = hr || hitRate(); sfx('hit', .6); (G.hitLog || (G.hitLog = [])).push(+AU.rate.toFixed(3)); if (G.hitLog.length > 30) G.hitLog.shift(); AU.rate = 1;
  if (player.hp < player.maxHp * .25 && !G.alarmT) G.alarmT = .01;
  if (player.hp <= 0) {
    player.alive = false; player.hp = 0;
    explode(player.pos, 3.2, { debris: true });
    wreckVehicle(player);
    radio('Veículo destruído!');
    const dead = player; // o abatido: se o jogador já trocou de veículo durante a queda, o pouso não fracassa a missão nem troca de novo
    const go = () => { if (NET.on) return; if (player !== dead && !G.crashFail) return;
      const other = vehicles.find(v => v.alive && v !== dead);
      if (G.mission.vehicles.length > 1 && other && !G.crashFail) { setTimeout(() => { if (G.state === 'play' && player === dead && vehicles.includes(other) && other.alive) { switchTo(other); radio('Assumindo ' + other.def.name + '.'); } }, 1800); }
      else if (!G.ended && G.state === 'play') G.failT = 3, G.failReason = G.crashFail || 'Seu veículo foi destruído.'; };
    if (player.wreckFall) player.wreckFall.onLand = go; else go(); // aeronave: troca de veículo (ou fim) só depois da queda e da onda
  }
}
// ============================================================ destruição do cenário
// Tudo se desmancha como "papel": placas finas que voam, giram e planam até o chão.
// Prédios têm 4 estágios de dano (peças soltam, escurecem, inclinam, fumaçam) e, ao cair, a casca
// externa se desfaz e revela as paredes internas (cômodos), que continuam destrutíveis.
const SHEET_GEO = new THREE.PlaneGeometry(1, 1);
const SHEET_MATS = new Map();
// folha de papel com borda queimada irregular (o alfa recorta a borda)
const PAPER_TEX = new THREE.TextureLoader().load('assets/tex/paper_edge.png'); PAPER_TEX.colorSpace = THREE.SRGBColorSpace;
function sheetMat(hex) {
  // cores quantizadas (16 níveis) para não criar um material por tom escurecido
  _ca.set(hex); hex = '#' + _ca.setRGB(Math.round(_ca.r * 15) / 15, Math.round(_ca.g * 15) / 15, Math.round(_ca.b * 15) / 15).getHexString();
  let m = SHEET_MATS.get(hex);
  if (!m) { m = new THREE.MeshStandardMaterial({ color: hex, roughness: .9, metalness: .05, side: THREE.DoubleSide, map: PAPER_TEX, alphaTest: .4 }); SHEET_MATS.set(hex, m); }
  return m;
}
const sheets = [];
const EMBER_MAT = new THREE.MeshStandardMaterial({ color: '#3a2a1e', emissive: '#ff5a14', emissiveIntensity: 1.6, roughness: .9, side: THREE.DoubleSide, map: PAPER_TEX, alphaTest: .4 }); // placa em brasa
// topo do que estiver sob (x,z): telhado de prédio de pé ou laje das ruínas, se o ponto estiver acima dele
function roofAt(x, z, y) {
  let top = -1e9;
  for (const b of buildings) {
    const dx = x - b.pos.x, dz = z - b.pos.z; if (dx * dx + dz * dz > b.radius * b.radius * .72) continue;
    const h = bY(b) + (b.alive ? b.height * b.mesh.scale.y : 1.2);
    if (y >= h - .5 && h > top) top = h;
  }
  return top;
}
// solta n folhas a partir de 'at' (espalhadas em 'spread' metros), com a cor do material de origem
function paperBurst(at, n, hex, spread = 2, power = 1, burnChance = .35) {
  n = Math.round(n * Math.max(.4, S.particles));
  for (let i = 0; i < n; i++) {
    if (sheets.length >= 260) { const o = sheets.shift(); scene.remove(o.m); }
    const burnt = Math.random() < Math.max(burnChance, .55); // o que é destruído pega fogo
    const m = new THREE.Mesh(SHEET_GEO, burnt ? EMBER_MAT : sheetMat(hex));
    m.position.set(at.x + rand(-spread, spread), at.y + rand(-spread * .5, spread * .8), at.z + rand(-spread, spread));
    const s = rand(.6, 2.4) * Math.min(1.8, .7 + power * .3); m.scale.set(s, s * rand(.4, 1), 1);
    m.rotation.set(rand(0, TAU), rand(0, TAU), rand(0, TAU));
    _a.randomDirection(); _a.y = Math.abs(_a.y) * .9 + .3;
    const sp = rand(4, 14) * Math.sqrt(power);
    scene.add(m);
    sheets.push({ m, v: _a.clone().multiplyScalar(sp), w: V3(rand(-6, 6), rand(-6, 6), rand(-6, 6)), ph: rand(0, TAU), fr: rand(2, 4.5), life: rand(6, 10), land: false, burn: burnt, burnT: burnt ? rand(2.5, 5.5) : 0, hex });
  }
}
function updateSheets(dt) {
  for (let i = sheets.length - 1; i >= 0; i--) {
    const s = sheets[i]; s.life -= dt;
    if (!s.land) {
      // placas: caem mais rápido (gravidade maior, pouco arrasto), balançam pouco e giram
      s.v.y -= 16 * dt; s.v.multiplyScalar(Math.exp(-1.0 * dt));
      s.ph += s.fr * dt;
      s.v.x += Math.sin(s.ph) * 3 * dt; s.v.z += Math.cos(s.ph * .8) * 3 * dt;
      s.m.position.addScaledVector(s.v, dt);
      s.m.rotation.x += s.w.x * dt; s.m.rotation.y += s.w.y * dt; s.m.rotation.z += s.w.z * dt;
      const gh = Math.max(heightAt(s.m.position.x, s.m.position.z), region.water, roofAt(s.m.position.x, s.m.position.z, s.m.position.y));
      if (s.m.position.y < gh + .15) { s.land = true; s.m.position.y = gh + .08 + Math.random() * .05; s.m.rotation.set(-Math.PI / 2 + rand(-.15, .15), 0, rand(0, TAU)); }
    }
    if (s.burn) { // queimando: chama + fumacinha; acabou o fogo, vira carvão (escuro)
      s.burnT -= dt;
      if (Math.random() < .55) FIRE.spawn(s.m.position.x, s.m.position.y + .1, s.m.position.z, rand(-.3, .3), rand(1, 2.2), rand(-.3, .3), rand(.25, .5), rand(.8, 1.4), .3, 5, 2.4, .6, 1, .2, .05, 1, 0, -2);
      if (Math.random() < .08) SMOKE.spawn(s.m.position.x, s.m.position.y + .3, s.m.position.z, rand(-.2, .2), rand(.8, 1.6), rand(-.2, .2), rand(1, 2), .5, 2.2, .1, .09, .08, .25, .24, .23, .45, .4, -1);
      if (s.burnT <= 0) { s.burn = false; s.m.material = sheetMat('#1e1b18'); }
    }
    if (s.life < .6) s.m.scale.multiplyScalar(Math.exp(-4 * dt));
    if (s.life <= 0) { scene.remove(s.m); sheets.splice(i, 1); }
  }
}
// cor dominante de um objeto (para as folhas terem a cor do que quebrou)
function hexOf(o) { let h = '#9a968c'; o.traverse(c => { if (h === '#9a968c' && c.isMesh && c.material && c.material.color && c.material.isMeshStandardMaterial) h = '#' + c.material.color.getHexString(); }); return h; }

// ---------- prédios
// ---------- dano localizado: rombos (furos esféricos no shader) onde o tiro/explosão realmente acertou
const MAX_HOLES = 12;
const HOLE_FRAG = `
  float holeBurn = 0.0;
  for (int i = 0; i < ${MAX_HOLES}; i++) { vec4 hh = uHoles[i]; if (hh.w > 0.0) { float dd = distance(vHWPos, hh.xyz); if (dd < hh.w) discard; holeBurn = max(holeBurn, 1.0 - smoothstep(hh.w, hh.w * 1.5, dd)); } }`;
function holeMaterial(mat, U) {
  mat.side = THREE.DoubleSide; // pelo rombo se vê o lado de dentro das outras paredes
  mat.onBeforeCompile = sh => {
    sh.uniforms.uHoles = U;
    sh.vertexShader = 'varying vec3 vHWPos;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n vHWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = 'varying vec3 vHWPos; uniform vec4 uHoles[' + MAX_HOLES + '];\n' + sh.fragmentShader
      .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>' + HOLE_FRAG)
      .replace('#include <fog_fragment>', 'gl_FragColor.rgb = gl_FragColor.rgb * (1.0 - holeBurn * 0.85) + vec3(1.0, 0.35, 0.06) * smoothstep(0.82, 1.0, holeBurn) * 0.35;\n#include <fog_fragment>');
  };
  mat.customProgramCacheKey = () => 'holes' + MAX_HOLES;
}
// esqueleto estrutural (pilares + vigas de aço) dentro da casca: aparece pelos rombos e fica de pé depois que as paredes caem
const FRAME_MAT = new THREE.MeshStandardMaterial({ color: '#3a3430', roughness: .7, metalness: .55 });
function buildFrame(b) {
  if (b.name === 'Combustível' || b.name === 'Radar') return; // tanques e mastro não têm paredes
  const g = b.mesh; g.updateMatrixWorld(true);
  const inv = g.matrixWorld.clone().invert(), bb = new THREE.Box3(), tb = new THREE.Box3();
  // mede só o corpo principal (a peça mais alta e larga), não anéis, antenas ou toldos
  let body = null, bestV = 0;
  g.traverse(o => { if (o.isMesh && !o.userData.inner) { o.geometry.computeBoundingBox(); tb.copy(o.geometry.boundingBox).applyMatrix4(_m4.multiplyMatrices(inv, o.matrixWorld)); const hh = tb.max.y - tb.min.y, v = (tb.max.x - tb.min.x) * (tb.max.z - tb.min.z); if (hh > b.height * .45 && tb.min.y < 1.5 && v > bestV) { bestV = v; bb.copy(tb); body = o; } } });
  if (!body) return;
  const inset = .7;
  const lim = b.radius * .78, sx = Math.min(lim, (bb.max.x - bb.min.x) / 2 - inset), sz = Math.min(lim, (bb.max.z - bb.min.z) / 2 - inset), cx = (bb.max.x + bb.min.x) / 2, cz = (bb.max.z + bb.min.z) / 2;
  const H = Math.min(b.height, bb.max.y) - .2; if (sx < 1 || sz < 1 || H < 2) return;
  const round = b.name === 'Centro de comando' || b.name === 'Hangar';
  const pts = [];
  if (round) { const n = Math.max(8, Math.round(Math.PI * (sx + sz) / 4.5)); for (let i = 0; i < n; i++) { const a = i / n * TAU; pts.push([cx + Math.cos(a) * sx, cz + Math.sin(a) * sz]); } }
  else { const nx = Math.max(1, Math.round(sx * 2 / 4)), nz = Math.max(1, Math.round(sz * 2 / 4));
    for (let i = 0; i <= nx; i++) { const x = cx - sx + i / nx * sx * 2; pts.push([x, cz - sz], [x, cz + sz]); }
    for (let j = 1; j < nz; j++) { const z = cz - sz + j / nz * sz * 2; pts.push([cx - sx, z], [cx + sx, z]); } }
  const parts = [], th = .35;
  const add = (w, h, d, x, y, z, ry = 0) => { const gg = new THREE.BoxGeometry(w, h, d); gg.rotateY(ry); gg.translate(x, y, z); parts.push(gg.toNonIndexed()); };
  for (const [x, z] of pts) add(th, H, th, x, H / 2, z);                         // pilares
  const levels = []; for (let y = 3.6; y < H - .5; y += 3.6) levels.push(y); levels.push(H - .15);
  const ring = round ? pts.concat([pts[0]]) : null;
  const edges = [];
  if (round) for (let i = 0; i < pts.length; i++) edges.push([pts[i], pts[(i + 1) % pts.length]]);
  else edges.push([[cx - sx, cz - sz], [cx + sx, cz - sz]], [[cx + sx, cz - sz], [cx + sx, cz + sz]], [[cx + sx, cz + sz], [cx - sx, cz + sz]], [[cx - sx, cz + sz], [cx - sx, cz - sz]]);
  for (const y of levels) for (const [p0, p1] of edges) { const dx = p1[0] - p0[0], dz = p1[1] - p0[1], L = Math.hypot(dx, dz); add(L, .3, .3, (p0[0] + p1[0]) / 2, y, (p0[1] + p1[1]) / 2, -Math.atan2(dz, dx)); } // vigas
  // vigas de cobertura atravessando o vão
  const top = H - .15; for (let i = 0; i < pts.length / 2; i += round ? 2 : 1) { const p0 = pts[i], p1 = round ? pts[(i + pts.length / 2 | 0) % pts.length] : pts[i + 1]; if (!p1) continue; const dx = p1[0] - p0[0], dz = p1[1] - p0[1], L = Math.hypot(dx, dz); if (L > 1) add(L, .25, .25, (p0[0] + p1[0]) / 2, top, (p0[1] + p1[1]) / 2, -Math.atan2(dz, dx)); }
  // junta tudo numa malha só (1 draw call por prédio)
  let n = 0; for (const q of parts) n += q.attributes.position.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3); let o = 0;
  for (const q of parts) { pos.set(q.attributes.position.array, o * 3); nor.set(q.attributes.normal.array, o * 3); o += q.attributes.position.count; q.dispose(); }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  const fm = new THREE.Mesh(geo, FRAME_MAT); fm.castShadow = fm.receiveShadow = true; fm.userData.frame = true; fm.userData.inner = true;
  g.add(fm); b.frame = fm;
}
const _m4 = new THREE.Matrix4();
function prepBuilding(b) {
  // materiais próprios (para escurecer só este prédio) e lista de peças que podem se soltar
  b.holeU = { value: Array.from({ length: MAX_HOLES }, () => new THREE.Vector4(0, 0, 0, 0)) };
  b.glows = [];
  b.mesh.traverse(o => { if (o.userData.inner) return;
    if (o.isSprite) { if (!o.material.userData.shared) { o.userData.op0 = o.material.opacity; b.glows.push(o); } return; } // halo: acompanha o gerador da base
    if (!o.isMesh || !o.material) return;
    if (o.material.isMeshStandardMaterial) { o.material = o.material.clone(); o.userData.c0 = o.material.color.clone(); if (o.material.emissiveIntensity > 0 && o.material.emissive.getHex()) o.userData.e0 = o.material.emissiveIntensity; holeMaterial(o.material, b.holeU); }
    else if (o.material.isMeshBasicMaterial && !o.material.transparent) { o.material = o.material.clone(); o.userData.g0 = o.material.color.clone(); holeMaterial(o.material, b.holeU); b.glows.push(o); } }); // brilho (janela, faixa, lâmpada): cópia própria que respeita os rombos e escurece com o dano
  b.loose = b.mesh.children.filter((c, i) => i > 0 && !c.userData.inner);
  b.stage = 0; b.hex = hexOf(b.mesh); b.holeList = [];
  buildFrame(b);
}
// ponto de impacto na casca: se a explosão foi do lado de fora, projeta no contorno do prédio
function hitPointOn(b, from) {
  if (!from) return surfacePoint(b, V3());
  const dx = from.x - b.pos.x, dz = from.z - b.pos.z, d = Math.hypot(dx, dz) || 1;
  const r = Math.min(d, b.radius * .92), y = clamp(from.y, bY(b) + .5, bY(b) + b.height * b.mesh.scale.y - .3);
  return V3(b.pos.x + dx / d * r, y, b.pos.z + dz / d * r);
}
// abre ou alarga um rombo no ponto atingido (proporcional ao dano e inverso à resistência)
function punchHole(b, d, from) {
  if (!b.holeU || b.shellGone) return;
  const p = hitPointOn(b, from);
  // área do rombo ∝ fração do dano × área das paredes (π r² ≈ f · 2πRH · 0,45)
  const dr = clamp(Math.sqrt(d / b.maxHp * b.radius * b.height * .9), .35, b.radius * .6);
  let best = null, bd = 1e9;
  for (const h of b.holeList) { const dd = h.p.distanceTo(p) - h.r; if (dd < bd) { bd = dd; best = h; } }
  let h;
  if (best && (bd < 1.5 || b.holeList.length >= MAX_HOLES)) { h = best; h.r = Math.min(b.radius * .9, Math.hypot(h.r, dr)); h.p.lerp(p, .15); }
  else { h = { p: p.clone(), r: Math.max(.6, dr) }; b.holeList.push(h); }
  b.holeList.forEach((q, i) => b.holeU.value[i].set(q.p.x, q.p.y, q.p.z, q.r));
  if (b.inner && !b.inner.visible) b.inner.visible = true; // o interior aparece pelos rombos
  paperBurst(p, Math.round(3 + dr * 6), b.hex, dr * 1.2, 1 + dr * .5, .15);
  // o total aberto nas paredes acompanha a vida perdida (tiros fracos também despedaçam): Σr² ≈ (1−vida)·R·H·0,9
  const f = Math.max(0, b.hp) / b.maxHp, want = (1 - f) * b.radius * b.height * .9;
  let have = b.holeList.reduce((s, q) => s + q.r * q.r, 0), guard = 0;
  while (have < want && guard++ < 4) {
    const need = Math.sqrt(want - have);
    if (b.holeList.length < MAX_HOLES) { const q = { p: surfacePoint(b, V3()), r: clamp(need, .6, b.radius * .55) }; q.p.y = Math.min(q.p.y, bY(b) + b.height * b.mesh.scale.y - .4); b.holeList.push(q);
      paperBurst(q.p, Math.round(4 + q.r * 5), b.hex, q.r, 1.2, .3); have += q.r * q.r; }
    else { const q = b.holeList.reduce((a, c) => c.r < a.r ? c : a); const r1 = Math.min(b.radius * .9, Math.hypot(q.r, need)); have += r1 * r1 - q.r * q.r; q.r = r1; if (r1 >= b.radius * .9) break; }
  }
  b.holeList.forEach((q, i) => b.holeU.value[i].set(q.p.x, q.p.y, q.p.z, q.r));
  b.holes = b.holeList.map(q => q.p);
}
// paredes caídas: a casca desmancha e fica de pé só o esqueleto (que aguenta o resto da vida do prédio)
function collapseShell(b, from) {
  b.shellGone = true; sfx('collapse', .9, b.pos); sfx('tear', 1, b.pos);
  for (let i = 0; i < 5; i++) { surfacePoint(b, _d); paperBurst(_d, 12, b.hex, b.radius * .5, 2.2, .4); }
  for (let i = 0; i < 3; i++) { surfacePoint(b, _d); _d.y = bY(b) + .5; burnSpot(_d, b.radius * .35, rand(12, 20)); } // escombros em chamas
  while (b.loose.length && debris.length < 60) breakPiece(b, from);
  const outer = b.mesh.children.filter(c => !c.userData.inner); // depois do laço: só o que ainda está preso (o que voou não vira risco achatado)
  for (const c of outer) darkenPiece(c); // a casca cai: janelas, faixas, farol e halo apagam juntos (a estrela some pelo lightShown)
  if (b.inner) b.inner.visible = true;
  const H = b.height;
  fx.push({ t: 0, dur: 1.2, update(t) { const e = t * t; for (const c of outer) { c.scale.y = Math.max(.02, 1 - e * .95); c.position.y = (c.userData.y0 ??= c.position.y) * (1 - e * .9); }
    if (Math.random() < .5) { surfacePoint(b, _d); _d.y = bY(b) + H * (1 - e) * rand(.3, 1); paperBurst(_d, 3, b.hex, 2, 1.2, .5); } },
    end() { for (const c of outer) c.visible = false; } });
  if (!b.civil && !b.lane) radio(b.name + ': paredes no chão, só a estrutura de aço segura!');
}
function surfacePoint(b, out) {
  const a = rand(0, TAU);
  return out.set(b.pos.x + Math.cos(a) * b.radius * .85, bY(b) + rand(.2, 1) * b.height, b.pos.z + Math.sin(a) * b.radius * .85);
}
function tintBuilding(b, k) {
  const dark = _ca.setRGB(.1, .09, .08); // cor (o _c é vetor: dava NaN)
  b.glowK = 1 - Math.min(.85, k * 1.5); // brilhos (janelas, faixas, lâmpada, minério) apagam aos poucos com o dano
  b.mesh.traverse(o => { if (o.userData.inner) return; if (o.userData.c0) o.material.color.copy(o.userData.c0).lerp(dark, k);
    if (o.userData.darkened) return;
    if (o.userData.e0 !== undefined) o.material.emissiveIntensity = o.userData.e0 * b.glowK;
    if (o.userData.g0) o.material.color.copy(o.userData.g0).multiplyScalar(b.glowK * (b.pw ?? 1)); });
}
function breakPiece(b, from) {
  if (!b.loose.length) return;
  const piece = b.loose.splice(Math.floor(Math.random() * b.loose.length), 1)[0];
  darkenPiece(piece); // peça que voa não brilha (janela, faixa, lâmpada, halo): a estrela dela some junto
  piece.getWorldPosition(_d);
  if (debris.length > 90) { paperBurst(_d, 10, hexOf(piece), 1.5, 1.2); piece.visible = false; return; }
  paperBurst(_d, 10, hexOf(piece), 1.5, 1.2);
  scene.attach(piece);
  _a.copy(_d).sub(from || b.pos).setY(0).normalize(); _a.y = .8;
  debris.push({ m: piece, v: _a.multiplyScalar(rand(5, 10)), w: V3(rand(-2, 2), rand(-2, 2), rand(-2, 2)), life: rand(5, 8), burn: true, hurt: 0, big: true, own: true });
}
function buildingStage(b, from) {
  b.stage++;
  const sp = hitPointOn(b, from);
  if (!b.holes || !b.holes.length) b.holes = [sp.clone()];
  explode(sp, .6 + b.stage * .15, { debris: b.stage >= 2 });
  paperBurst(sp, 10 + b.stage * 5, b.hex, 2.5, 1 + b.stage * .4);
  sfx('tear', .8, sp);
  breakPiece(b, from); if (b.stage >= 2) breakPiece(b, from); if (b.stage >= 3) breakPiece(b, from); // perde pedaços desde o 1º estágio
  tintBuilding(b, b.stage * .17);
  b.mesh.rotation.x += rand(-.025, .025) * b.stage; b.mesh.rotation.z += rand(-.025, .025) * b.stage;
  b.mesh.scale.y *= .97;
  addScorch(sp.x, bY(b), sp.z, 2 + b.stage);
  if (!b.civil && !b.lane) radio((tmB(b) !== 'A' ? (TEAM.on ? 'Base dos ' + TEAM.nome[tmB(b)] + ': ' : 'Base inimiga: ') : '') + b.name + (b.stage === 1 ? ' atingido.' : b.stage === 2 ? ' muito danificado!' : ' prestes a desabar!'));
}
function collapseBuilding(b, from) {
  sfx('collapse', 1.2, b.pos);
  b.alive = false; b.hp = 0; b.fire = 60;
  if (b.lane && G.state === 'play') { if (!TEAM.on || tmB(b) === 'A' || (player && b.pos.distanceTo(player.pos) < 400)) { radio(tmB(b) === 'A' ? 'Perdemos uma torre na pista!' : TEAM.on ? 'Torre dos ' + TEAM.nome[tmB(b)] + ' derrubada na pista!' : 'Torre inimiga derrubada na pista!'); sfx(tmB(b) === 'A' ? 'alarm' : 'beep', .8); } }
  else if (tmB(b) !== 'A' && G.state === 'play') { radio((TEAM.on ? 'Base dos ' + TEAM.nome[tmB(b)] : 'Base inimiga') + ': ' + b.name + ' destruído!'); sfx('beep'); }
  if (b.name === 'Combustível' && tmB(b) === 'A' && G.state === 'play') { const k = baseSupply('Combustível'); radio(k > 0 ? 'Tanque de combustível destruído! Reabastecimento mais lento.' : 'TODO O COMBUSTÍVEL DA BASE FOI DESTRUÍDO! Os veículos não reabastecem mais.'); sfx('alarm', 1); }
  if (b.name === 'Munição' && tmB(b) === 'A' && G.state === 'play') { radio('DEPÓSITO DE MUNIÇÃO DESTRUÍDO! Sem rearme na base.'); sfx('alarm', 1); }
  explode(b.pos, b.name === 'Combustível' ? 4.5 : 3.2, { debris: true });
  const H = b.height;
  // a casca externa se desmancha em dezenas de folhas
  for (let i = 0; i < 6; i++) { surfacePoint(b, _d); paperBurst(_d, 12, b.hex, b.radius * .5, 2.5, .5); }
  while (b.loose.length) breakPiece(b, from);
  const outer = b.mesh.children.filter(c => !c.userData.inner || c.userData.frame);
  darkenPiece(b.mesh); // prédio no chão: tudo que brilhava nele apaga (janelas, lâmpadas, faixas, estrelas)
  for (const q of b.holeU ? b.holeU.value : []) q.w = 0; // a casca some: furos não importam mais
  if (b.inner) {
    b.inner.visible = true;
    // paredes internas em ruína: escurecem um pouco e perdem altura aos poucos
    b.inner.traverse(o => { if (o.isMesh && !o.userData.frame) { o.material = cloneMat(o.material); o.material.color.lerp(_ca.setRGB(.25, .23, .21), .45); } });
  }
  const g = b.mesh, sy = g.scale.y, tw = rand(-.15, .15);
  fx.push({ t: 0, dur: 1.4, update(t) {
    const e = t * t;
    for (const c of outer) { c.scale.y = Math.max(.02, 1 - e * .95); c.position.y = (c.userData.y0 ??= c.position.y) * (1 - e * .9); c.rotation.y += tw * .05; }
    if (Math.random() < .5) { surfacePoint(b, _d); _d.y = bY(b) + H * (1 - e) * rand(.3, 1); paperBurst(_d, 3, b.hex, 2, 1.2, .5); }
  }, end() { for (const c of outer) { c.visible = false; } g.scale.y = sy; } });
  // escombros planos no chão
  const rub = mesh(new THREE.CylinderGeometry(b.radius * .9, b.radius, 1.4, 14), M.ruin, b.pos.x, bY(b) + .5, b.pos.z); rub.receiveShadow = true; world.add(rub);
  if (tmB(b) === 'A' && !b.lane) { radio(b.name + ' destruído!'); sfx('alarm', 1); }
}
function damageBuilding(b, d, from, raw) {
  if (d <= 0 || NET.ghost) return; if (b.lane && !NET.apply) mobHit(b, d);
  if (NET.guest && !NET.apply) { if (b.alive) { const f = from || b.pos; netEv('b', buildings.indexOf(b), Math.round(d * 10) / 10, Math.round(f.x), Math.round(f.y), Math.round(f.z), raw ? 1 : 0); } else knockWalls(b, from || b.pos, d); return; }
  if (!raw) d /= Math.sqrt(b.res || 1);
  if (!b.alive) { knockWalls(b, from || b.pos, d); return; }
  if (TEAM.on && b.team) dipHit(G.curSrc === 'lane' || G.curOwner === 'e' ? G.curTeam : 'A', tmB(b), d, G.curSrc === 'lane'); // MOBA de alianças: quem bate na base perde a simpatia do dono
  if (!b.civil && tmB(b) === 'A' && (G.curSrc === 'sup' || /_ia_batendo$/.test(G.dmgTag || ''))) d *= .15; // aliados com IA: quase não ferem a própria base
  if (b.lane && G.curSrc === 'sup' && tmB(b) !== 'A') { d *= .35; if (!b.byP) d = Math.min(d, Math.max(0, b.hp - b.maxHp * .2)); if (d <= 0) return; } // o apoio enfraquece a torre até 20%; dali em diante só depois de você acertá-la também
  { const k = G.curSrc === 'sup' ? 'ia_' + G.curSrcV + '_' + G.curKind : G.curOwner === 'e' ? 'inimigo' : G.curOwner === 'p' ? 'jogador' : (G.dmgTag || 'outro'); (G.bdmg ||= {})[k] = Math.round(((G.bdmg[k] || 0) + Math.min(d, b.hp)) * 10) / 10; }
  if (!b.stage && b.stage !== 0) prepBuilding(b);
  b.hp -= d;
  if (b.hp > 0) punchHole(b, d, from);
  if (b.shellGone && from) knockWalls(b, from, d);
  const f = b.hp / b.maxHp, want = f < .25 ? 3 : f < .5 ? 2 : f < .75 ? 1 : 0;
  while (b.alive && b.stage < want && b.hp > 0) buildingStage(b, from);
  // ~65% da vida está nas paredes; o resto é o esqueleto
  if (b.alive && b.hp > 0 && b.frame && !b.shellGone && f < .35) collapseShell(b, from);
  if (b.hp <= 0) collapseBuilding(b, from);
}
// ruínas: cada golpe derruba paredes internas próximas do ponto de impacto (viram papel)
function knockWalls(b, at, d) {
  if (!b.walls || !b.walls.length) return;
  b.wallDmg = (b.wallDmg || 0) + d;
  while (b.wallDmg > 18 && b.walls.length) {
    b.wallDmg -= 18;
    let bi = 0, bd = Infinity;
    for (let i = 0; i < b.walls.length; i++) { b.walls[i].getWorldPosition(_d); const dd = _d.distanceTo(at); if (dd < bd) { bd = dd; bi = i; } }
    const w = b.walls.splice(bi, 1)[0]; w.getWorldPosition(_d);
    paperBurst(_d, 12, '#' + w.material.color.getHexString(), 1.5, 1.4, .4);
    w.visible = false;
  }
}
// paredes internas (cômodos). 'rooms' = lista de [x, z, largura, profundidade, altura, rotY] relativos ao prédio
function addRooms(b, rooms, floorY = .2) {
  const g = new THREE.Group(); g.userData.inner = true; g.visible = false;
  const mat = M.concrete.clone(); mat.color.set('#cfcac0');
  b.walls = [];
  for (const [x, z, w, dd, h, ry] of rooms) {
    const m = box(w, h, dd, mat, x, floorY + h / 2, z); m.rotation.y = ry || 0; m.userData.inner = true; m.castShadow = m.receiveShadow = true;
    g.add(m); b.walls.push(m);
  }
  // piso e restos de laje
  const fl = box(b.radius * 1.6, .3, b.radius * 1.1, mat, 0, floorY, 0); fl.userData.inner = true; fl.receiveShadow = true; g.add(fl);
  b.mesh.add(g); b.inner = g;
}
// paredes com vão de porta: segmento de (x0,z0) a (x1,z1), espessura .35
function wallSeg(list, x0, z0, x1, z1, h, door = 1.6) {
  const L = Math.hypot(x1 - x0, z1 - z0), ang = Math.atan2(x1 - x0, z1 - z0);
  const half = (L - door) / 2; if (half < .4) { list.push([(x0 + x1) / 2, (z0 + z1) / 2, .35, L, h, ang]); return; }
  const ux = (x1 - x0) / L, uz = (z1 - z0) / L;
  list.push([x0 + ux * half / 2, z0 + uz * half / 2, .35, half, h, ang]);
  list.push([x1 - ux * half / 2, z1 - uz * half / 2, .35, half, h, ang]);
}

// ---------- objetos menores e natureza (árvores, pedras, postes, barreiras, caixas, caminhões)
function hitEnv(o, d, from) {
  if (!o.alive || d <= 0 || o.invuln || NET.ghost) return;
  if (o.hp === undefined) o.hp = o.maxHp = o.type === 'tree' ? 10 * o.s : o.type === 'rock' ? 14 * o.r : 20;
  o.hp -= d;
  if (o.type === 'tree' && !o.bare && o.hp < o.maxHp * .5 && o.parts.length > 1) {
    // perde a copa primeiro (vira um tronco pelado), folhas voam como papel
    o.bare = true;
    for (const [m, i] of o.parts.slice(1)) { m.setMatrixAt(i, ZERO); m.instanceMatrix.needsUpdate = true; }
    o.parts = o.parts.slice(0, 1);
    paperBurst(_d.set(o.x, o.y + o.h + 1, o.z), 12, leafHex(o), 1.5 * o.s, 1, .1);
  } else if (o.type === 'rock' && o.hp > 0) {
    // pedra lascando: encolhe a cada golpe
    const [m, i] = o.parts[0];
    if (!o.m0) { o.m0 = new THREE.Matrix4(); m.getMatrixAt(i, o.m0); }
    const pq = new THREE.Quaternion(), ps = V3(), pp = V3(); o.m0.decompose(pp, pq, ps);
    ps.multiplyScalar(.45 + .55 * o.hp / o.maxHp); m.setMatrixAt(i, _m4b.compose(pp, pq, ps)); m.instanceMatrix.needsUpdate = true;
    for (let k = 0; k < 4; k++) SMOKE.spawn(o.x, o.y + o.h * .5, o.z, rand(-2, 2), rand(1, 3), rand(-2, 2), rand(.6, 1.2), 1, 3, .45, .42, .38, .5, .48, .45, .5, 1, -1);
  }
  else if (o.prop && o.hp > 0 && o.objs && o.objs[0]) propWear(o, from);
  if (o.hp <= 0) destroyEnv(o, from);
}
// objetos da base (caminhões, caixas, barricadas) se desmancham aos poucos, como papel: amassam, escurecem, perdem pedaços
function propWear(o, from) {
  const f = o.hp / o.maxHp, want = f < .3 ? 3 : f < .55 ? 2 : f < .8 ? 1 : 0;
  const g = o.objs[0];
  while ((o.wear || 0) < want) {
    o.wear = (o.wear || 0) + 1;
    if (!o.wornMats) { o.wornMats = true; g.traverse(m => { if (m.isMesh && m.material && m.material.color && !(o.glow && o.glow.includes(m))) { m.material = cloneMat(m.material); m.userData.w0 = m.material.color.clone(); } }); }
    g.traverse(m => { if (m.userData.w0) m.material.color.copy(m.userData.w0).lerp(_ca.setRGB(.07, .065, .06), o.wear * .2); }); // _ca é cor (o _c é vetor: dava NaN e a peça ficava preta de uma vez)
    // amassa e inclina para o lado oposto ao golpe
    const ax = from ? Math.sign(o.x - from.x) || 1 : 1, az = from ? Math.sign(o.z - from.z) || 1 : 1;
    g.rotation.z += .05 * ax * o.wear; g.rotation.x += .04 * az * o.wear; g.scale.y *= .9; g.scale.x *= rand(.93, 1.02);
    // arranca pedaços (peças filhas) e espalha como folhas
    if (g.userData.pieces) { // barricada numa malha só: a peça arrancada some recolhendo os vértices dela num ponto
      const me = g.userData.barMesh, P = me.geometry.attributes.position, left = g.userData.pieces.filter(p => !p.lost && !p.keep);
      const n = Math.min(left.length - 1, o.wear === 3 ? 3 : 1); me.updateWorldMatrix(true, false);
      for (let i = 0; i < n; i++) { const p = left.splice(Math.floor(Math.random() * left.length), 1)[0]; p.lost = true;
        let cx = 0, cy = 0, cz = 0; for (let k = p.s; k < p.s + p.n; k++) { cx += P.getX(k); cy += P.getY(k); cz += P.getZ(k); }
        _d.set(cx / p.n, cy / p.n, cz / p.n); me.localToWorld(_d);
        const x0 = P.getX(p.s), y0 = P.getY(p.s), z0 = P.getZ(p.s); for (let k = p.s; k < p.s + p.n; k++) P.setXYZ(k, x0, y0, z0);
        P.needsUpdate = true; paperBurst(_d, 10, p.hex || o.hex || '#6b6a45', 1.2, 1.2, .4); }
    } else if (o.light || o.type === 'pole' || o.type === 'lamp') { if (o.glow) o.glow[0].getWorldPosition(_d); else _d.set(o.x, o.y + o.h, o.z); for (let i = 0; i < 4 + o.wear * 2; i++) FIRE.spawn(_d.x, _d.y, _d.z, rand(-5, 5), rand(0, 5), rand(-5, 5), rand(.15, .3), .45, .1, 7, 5, 2, 3, 1, .2, 1, 0, 16); } else { // postes (com luz ou a torre de rádio) só entortam e soltam faísca // poste com luz: entorta e amassa inteiro, sem perder a haste ou a lâmpada separadas (a luz, o brilho e a estrela ficavam no ar); a lâmpada solta faíscas
      const body = g.isMesh ? null : g.children.find(c => c.isMesh); // o corpo (1ª malha) nunca some, nem farol/brilho: nada fica flutuando no ar
      const kids = []; g.traverse(m => { if (m.isMesh && m.visible && m !== g && m !== body && !m.userData.keep && m !== o.beacon && !(o.glow && o.glow.includes(m))) kids.push(m); });
      const n = Math.min(kids.length - (body ? 0 : 1), o.wear === 3 ? 3 : 1);
      for (let i = 0; i < n; i++) { const k = kids.splice(Math.floor(Math.random() * kids.length), 1)[0]; if (!k) break; k.getWorldPosition(_d); k.visible = false;
        paperBurst(_d, 10, o.hex || '#6b6a45', 1.2, 1.2, .4); }
    }
    paperBurst(_d.set(o.x, o.y + o.h * .6, o.z), 8 + o.wear * 4, o.hex || '#6b6a45', o.r * .8, 1, .3);
    for (let k = 0; k < 3 + o.wear * 2; k++) SMOKE.spawn(o.x, o.y + o.h * .6, o.z, rand(-1, 1), rand(1, 3), rand(-1, 1), rand(.6, 1.2), 1.2, 3, .2, .19, .18, .3, .28, .26, .6, 1, -1);
  }
  if (o.light && !o.light.userData.dead) { o.light.userData.wear = o.wear; g.updateMatrixWorld(true); o.light.position.set(0, o.h, 0).applyMatrix4(g.matrixWorld); o.light.shadow.needsUpdate = true; } } // a luz real (e a estrela dela) acompanha a lâmpada do poste entortado
const _m4b = new THREE.Matrix4();
function propDestroy(o, from) {
  const at = _d.set(o.x, o.y + o.h * .5, o.z);
  const hex = o.hex || '#8a8a80';
  if (o.type === 'lamp' || o.type === 'pole') {
    // poste tomba como uma árvore e a luz apaga
    if (o.light) killLight(o.light);
    if (o.glow) for (const g of o.glow) g.visible = false;
    const g = o.objs[0], ax = from ? V3(from.z - o.z, 0, o.x - from.x).normalize().negate() : V3(1, 0, 0);
    if (ax.lengthSq() < .1) ax.set(1, 0, 0);
    paperBurst(at, 6, hex, 1, .8, .2);
    for (let i = 0; i < 10; i++) FIRE.spawn(o.x, o.y + o.h, o.z, rand(-6, 6), rand(0, 8), rand(-6, 6), rand(.2, .4), .5, .1, 7, 5, 2, 3, 1, .2, 1, 0, 16);
    const q0 = g.quaternion.clone();
    fx.push({ t: 0, dur: 1.2, update(t) { const a = Math.min(1, t * 1.6); g.quaternion.copy(q0).premultiply(_qd.setFromAxisAngle(ax, -a * a * 1.5)); }, end() { } });
    return;
  }
  for (const ob of o.objs || []) ob.visible = false;
  for (const [m, i] of o.parts || []) { m.setMatrixAt(i, ZERO); m.instanceMatrix.needsUpdate = true; }
  burnSpot(at, Math.max(1.5, (o.r || 2) * .9), o.type === 'truck' ? 14 : 8); // o que foi destruído fica pegando fogo
  if (o.type === 'truck' || o.type === 'wreck') { explode(at, 1.6, { debris: true }); paperBurst(at, 26, hex, 2, 2, .6); }
  else if (o.type === 'crate') paperBurst(at, 14, hex, 1.2, 1.3, .25);
  else paperBurst(at, 10, hex, 1.5, 1.2, .15); // barreira de concreto
  for (let i = 0; i < 6 * S.particles; i++) SMOKE.spawn(at.x, at.y, at.z, rand(-2, 2), rand(1, 3), rand(-2, 2), rand(.8, 1.6), 1, 4, .4, .38, .35, .5, .48, .45, .5, 1, -1);
}
const _qd = new THREE.Quaternion();
// barricadas pós-apocalípticas com toques futuristas: cada trecho do perímetro é de um estilo
const BAR_M = {};
function barMats() {
  if (BAR_M.rust) return BAR_M;
  BAR_M.rust = new THREE.MeshStandardMaterial({ color: '#7a4424', roughness: .85, metalness: .55 });
  BAR_M.rust2 = new THREE.MeshStandardMaterial({ color: '#5b5048', roughness: .7, metalness: .7 });
  BAR_M.tire = new THREE.MeshStandardMaterial({ color: '#161514', roughness: .95 });
  BAR_M.sand = new THREE.MeshStandardMaterial({ color: '#8c7b56', roughness: 1 });
  BAR_M.paint = new THREE.MeshStandardMaterial({ color: '#a88a3a', roughness: .7, metalness: .3 });
  BAR_M.cyan = new THREE.MeshStandardMaterial({ color: '#0d2a33', emissive: '#38e0ff', emissiveIntensity: 2.2 });
  BAR_M.rust3 = new THREE.MeshStandardMaterial({ color: '#4a2c1c', roughness: .95, metalness: .35 }); // ferrugem escura
  BAR_M.galv = new THREE.MeshStandardMaterial({ color: '#4e4b44', roughness: .85, metalness: .55 });     // chapa galvanizada fosca
  BAR_M.faded = new THREE.MeshStandardMaterial({ color: '#55604f', roughness: .95, metalness: .25 });    // tinta de carro desbotada
  BAR_M.faded2 = new THREE.MeshStandardMaterial({ color: '#6a5040', roughness: .95, metalness: .25 });
  BAR_M.black = new THREE.MeshStandardMaterial({ color: '#0b0b0b', roughness: .4, metalness: .2 });   // vidro quebrado/escuro
  BAR_M.bone = new THREE.MeshStandardMaterial({ color: '#cfc4a8', roughness: .8 });
  BAR_M.dirt = new THREE.MeshStandardMaterial({ color: '#6e5a40', roughness: 1 });
  BAR_M.conc = new THREE.MeshStandardMaterial({ color: '#6d6a62', roughness: .95 }); // concreto encardido
  for (const m of Object.values(BAR_M)) m.userData.shared = true;
  return BAR_M;
}
// peças de barricada estilo Mad Max (escala real depois do ×1.3): concreto com vergalhão, muralha de pneus em estacas,
// sacos de areia, muro de chapa remendada, ouriço tcheco com concertina, carcaças de carro empilhadas, paliçada de canos
// pontudos e painel blindado futurista enferrujado. Tudo desalinhado, com monte de terra na base.
// carro destruído em escala real (×1.55 dá ~4,6 m): lateral em perfil de sedã (capô, para-brisa inclinado, teto, porta-malas),
// vértices amassados, janelas escuras, para-choque solto, pneus murchos sumindo na terra. capotado=true: de rodas para cima.
function wreckCar(B, flipped) {
  const c = new THREE.Group();
  const sh = new THREE.Shape(); // x = comprimento (−1.5..1.5), y = altura
  sh.moveTo(-1.5, .18); sh.lineTo(1.5, .18); sh.lineTo(1.52, .5); sh.lineTo(1.0, .62); sh.lineTo(.45, .66); sh.lineTo(.05, 1.02); sh.lineTo(-.75, 1.02); sh.lineTo(-1.12, .7); sh.lineTo(-1.5, .62); sh.closePath();
  const ge = new THREE.ExtrudeGeometry(sh, { depth: 1.15, bevelEnabled: true, bevelSize: .05, bevelThickness: .05, bevelSegments: 1, steps: 3 }); ge.translate(0, 0, -.575);
  const pos = ge.attributes.position; for (let i = 0; i < pos.count; i++) { const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    pos.setY(i, y - Math.max(0, Math.sin(x * 3.1 + 1) * .08) * (y > .6 ? 1 : .3)); pos.setZ(i, z * (1 - Math.max(0, Math.sin(x * 2.3 + z * 4) * .06))); } // amassados
  ge.computeVertexNormals();
  const paint = [B.faded, B.faded2, B.rust, B.rust3][(Math.random() * 4) | 0];
  c.add(new THREE.Mesh(ge, paint));
  for (const s of [-1, 1]) { const w = new THREE.Shape(); w.moveTo(.4, .66); w.lineTo(.03, .97); w.lineTo(-.72, .97); w.lineTo(-1.05, .69); w.closePath();
    const wm = new THREE.Mesh(new THREE.ShapeGeometry(w), B.black); wm.position.z = s * .64; if (s < 0) wm.rotation.y = Math.PI, wm.scale.x = -1; c.add(wm); }
  const ws = box(.02, .38, 1.0, B.black, .27, .83, 0); ws.rotation.z = .85; c.add(ws); // para-brisa
  for (const x of [-1.0, 1.0]) for (const s of [-1, 1]) { const tw = cyl(.3, .3, .2, 12, B.tire, x, .18, s * .5); tw.rotation.x = Math.PI / 2; tw.scale.set(1, 1, .75); c.add(tw); } // pneus murchos
  const bp = box(.08, .14, 1.1, B.rust3, 1.56, .3, 0); bp.rotation.z = rand(-.3, .1); bp.rotation.y = rand(-.2, .2); c.add(bp); // para-choque solto
  c.position.y = -.08;
  if (flipped) { c.rotation.z = Math.PI + rand(-.08, .08); c.position.y = 1.0; }
  else c.rotation.z = rand(-.05, .05);
  c.rotation.y = rand(-.2, .2);
  return c;
}
function barricadePiece(style, B) {
  if (style === 5) style = 6; else if (style === 7) style = 2; // sem carros: entulho e sacos de areia no lugar
  const g = new THREE.Group(), r = rand;
  const dirt = mesh(new THREE.SphereGeometry(1, 10, 6, 0, TAU, 0, Math.PI / 2), B.dirt, r(-.3, .3), -.05, r(-.2, .2)); dirt.scale.set(r(1.2, 1.7), r(.15, .25), r(.45, .7)); dirt.userData.mound = true; g.add(dirt);
  if (style === 0) { // jersey de concreto lascado, vergalhão saindo, mancha de tinta de aviso
    const sh = new THREE.Shape(); sh.moveTo(-.45, 0); sh.lineTo(.45, 0); sh.lineTo(.2, .35); sh.lineTo(.13, 1.15); sh.lineTo(-.13, 1.15); sh.lineTo(-.2, .35); sh.closePath();
    for (const [x, ry] of [[r(-.3, .3), r(-.25, .25)]]) { const ge = new THREE.ExtrudeGeometry(sh, { depth: 1.7, bevelEnabled: true, bevelSize: .04, bevelThickness: .04, bevelSegments: 1 }); ge.translate(0, 0, -.85);
      const m = mesh(ge, B.conc, x, 0, 0); m.rotation.y = Math.PI / 2 + ry; m.scale.y = .8; g.add(m); }
    g.add(box(.7, .12, .02, B.paint, r(-.4, .2), .55, .17));
    for (let k = 0; k < 4; k++) { const v = cyl(.02, .02, r(.5, 1.1), 4, B.rust3, r(-1.6, 1.6), 1.2, r(-.08, .08)); v.rotation.set(r(-.6, .6), 0, r(-.7, .7)); g.add(v); }
  } else if (style === 1) { // pneus velhos jogados e empilhados (no máximo 2–3)
    for (let k = 0; k < 5; k++) { const tr = mesh(new THREE.TorusGeometry(.42, .2, 8, 16), B.tire, r(-1.2, 1.2), .2, r(-.5, .5)); tr.rotation.x = Math.PI / 2 + r(-.2, .2); g.add(tr);
      if (k < 2) { const t2 = tr.clone(); t2.position.y = .57; t2.position.x += r(-.1, .1); g.add(t2); } }
  } else if (style === 2) { // sacos de areia desencontrados em meio arco, topo irregular
    for (let i = 0; i < 4; i++) for (let j = 0; j < 6 - i; j++) { if (i === 3 && Math.random() < .4) continue; const a = (-1.4 + j * .58 + i * .29) / 2.2;
      const s = rbox(.6, .2, .36, .09, B.sand, Math.sin(a) * 2.2, .1 + i * .2 + r(-.02, .02), (1 - Math.cos(a)) * 1.6 + r(-.04, .04)); s.rotation.y = a + r(-.15, .15); s.scale.y = r(.8, 1.15); s.material = Math.random() < .3 ? B.dirt : B.sand; g.add(s); }
  } else if (style === 3) { // grupo de tambores de óleo (um tombado, um amassado)
    const mats = [B.rust, B.rust3, B.faded2, B.faded];
    for (let k = 0; k < 4; k++) { const d = cyl(.3, .3, .88, 14, mats[k % 4], r(-.9, .9), .44, r(-.5, .5)); d.scale.y = k === 2 ? .8 : 1; g.add(d); g.add(cyl(.31, .31, .05, 14, M.dark, d.position.x, .7 * d.scale.y, d.position.z)); }
    const t1 = cyl(.3, .3, .88, 14, B.rust, 1.1, .3, .3); t1.rotation.set(Math.PI / 2, 0, r(0, 1)); g.add(t1);
  } else if (style === 4) { // ouriço tcheco baixo e grosso, sozinho
    const hh = new THREE.Group();
    for (let i = 0; i < 3; i++) { const b = box(.18, r(1.6, 1.9), .18, Math.random() < .5 ? B.rust3 : B.rust2, 0, 0, 0); b.rotation.set(i === 0 ? .95 : 0, i * 2.1, i === 1 ? .95 : i === 2 ? -.95 : 0); hh.add(b); }
    hh.add(box(.32, .32, .32, B.rust3, 0, 0, 0)); hh.position.set(0, .62, 0); hh.rotation.y = r(0, TAU); g.add(hh);
  } else if (style === 5 || style === 7) { // carcaça de carro realista: perfil de sedã extrudado, amassado, sem rodas, afundado
    g.add(wreckCar(B, style === 7));
  } else { // entulho de concreto: blocos quebrados com vergalhão
    for (let k = 0; k < 5; k++) { const b = box(r(.6, 1.3), r(.35, .8), r(.5, 1), B.conc, r(-1.2, 1.2), .2, r(-.5, .5)); b.rotation.set(r(-.3, .3), r(0, TAU), r(-.3, .3)); g.add(b); }
    for (let k = 0; k < 3; k++) { const v = cyl(.02, .02, r(.6, 1.2), 4, B.rust3, r(-1, 1), .6, r(-.3, .3)); v.rotation.set(r(-.8, .8), 0, r(-.8, .8)); g.add(v); }
  }
  const s = r(.88, 1.15); g.scale.set(s, r(.9, 1.15), s);
  return g;
}
// junta as partes de uma peça por material (1 malha por material): muitas peças sem explodir as chamadas de desenho
function mergeGeometries(list) { // geometrias não indexadas com position/normal/uv
  const out = new THREE.BufferGeometry();
  for (const [k, n] of [['position', 3], ['normal', 3], ['uv', 2]]) {
    let len = 0; for (const g of list) len += g.attributes[k].array.length;
    const arr = new Float32Array(len); let o = 0; for (const g of list) { arr.set(g.attributes[k].array, o); o += g.attributes[k].array.length; }
    out.setAttribute(k, new THREE.BufferAttribute(arr, n)); }
  out.computeBoundingSphere(); return out;
}
function mergeByMat(g) {
  g.updateMatrixWorld(true); const by = new Map();
  g.traverse(o => { if (!o.isMesh) return; let gg = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone(); gg.applyMatrix4(o.matrixWorld);
    for (const k of Object.keys(gg.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') gg.deleteAttribute(k);
    if (!gg.attributes.uv) gg.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(gg.attributes.position.count * 2), 2));
    gg.clearGroups(); (by.get(o.material) || by.set(o.material, []).get(o.material)).push(gg); });
  const out = new THREE.Group(); out.rotation.copy(g.rotation);
  for (const [m, list] of by) { const mg = mergeGeometries(list); if (mg) out.add(new THREE.Mesh(mg, m)); }
  out.rotation.set(0, 0, 0); return out;
}
// barricada numa malha só: 1 chamada de desenho por barricada em vez de uma por material (eram ~3,4). As ~140 barricadas da base
// custavam ~700 chamadas por quadro (tela + sombra do sol + farol), quase metade do jogo. A cor e a rugosidade/metal de cada
// peça vão para os vértices; as peças continuam endereçáveis (faixas de vértices) para o desgaste arrancar pedaços.
let BAR_ONE = null;
function barOneMat() {
  if (BAR_ONE) return BAR_ONE;
  BAR_ONE = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });
  BAR_ONE.onBeforeCompile = sh => {
    sh.vertexShader = 'attribute vec2 barRM;\nvarying vec2 vBarRM;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvBarRM = barRM;');
    sh.fragmentShader = 'varying vec2 vBarRM;\n' + sh.fragmentShader.replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vBarRM.x;').replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vBarRM.y;');
  };
  BAR_ONE.customProgramCacheKey = () => 'barOne';
  BAR_ONE.userData.shared = true;
  return BAR_ONE;
}
function mergeBarricade(g) {
  g.updateMatrixWorld(true);
  const parts = [], rest = [];
  g.traverse(o => { if (!o.isMesh) return; const m = o.material; // só material simples (cor, rugosidade, metal) entra na malha única
    if (Array.isArray(m) || !m.isMeshStandardMaterial || m.map || m.transparent || (m.emissive && m.emissive.getHex() !== 0)) rest.push(o); else parts.push(o); });
  const geos = parts.map(o => { const gg = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone(); gg.applyMatrix4(o.matrixWorld); return gg; });
  const nv = geos.reduce((a, gg) => a + gg.attributes.position.count, 0);
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), col = new Float32Array(nv * 3), rm = new Float32Array(nv * 2), pieces = [];
  let v = 0;
  parts.forEach((o, i) => { const gg = geos[i], n = gg.attributes.position.count, m = o.material, c = m.color;
    pos.set(gg.attributes.position.array, v * 3); if (gg.attributes.normal) nor.set(gg.attributes.normal.array, v * 3);
    for (let k = v; k < v + n; k++) { col[k * 3] = c.r; col[k * 3 + 1] = c.g; col[k * 3 + 2] = c.b; rm[k * 2] = m.roughness; rm[k * 2 + 1] = m.metalness; }
    pieces.push({ s: v, n, hex: '#' + c.getHexString(), keep: !!o.userData.mound }); v += n; gg.dispose(); });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); geo.setAttribute('barRM', new THREE.BufferAttribute(rm, 2));
  geo.computeBoundingSphere();
  const out = new THREE.Group(), me = new THREE.Mesh(geo, barOneMat()); out.add(me);
  for (const o of rest) { const gg = o.geometry.clone(); gg.applyMatrix4(o.matrixWorld); out.add(new THREE.Mesh(gg, o.material)); } // peça especial (brilho, textura): fica à parte
  out.userData.pieces = pieces; out.userData.barMesh = me;
  return out;
}
// clona o material SEM perder o shader extra (o clone do three esquece onBeforeCompile e a chave do programa: viraria
// outro programa, compilado na hora — ~0,5 s parado — e sem o efeito)
function cloneMat(m) {
  const c = m.clone();
  if (Object.prototype.hasOwnProperty.call(m, 'onBeforeCompile')) c.onBeforeCompile = m.onBeforeCompile;
  if (Object.prototype.hasOwnProperty.call(m, 'customProgramCacheKey')) c.customProgramCacheKey = m.customProgramCacheKey;
  return c;
}
const BASE_EXITS = [.45, 2.05, 3.6, 5.1]; // ângulos das saídas da base (futuras lanes)
function barR(a) { return 108 + Math.sin(a * 3 + .7) * 3 + Math.sin(a * 7 + 2.1) * 1.6 + Math.sin(a * 13) * .8; }
function buildBarricades(y, T = null) {
  // labirinto pós-apocalíptico: 3 anéis irregulares e desalinhados; as brechas de um anel NÃO ficam em frente às do próximo
  // (obriga a contornar), paredes radiais criam becos, e blocos soltos espalhados por fora. As saídas (lanes) cortam tudo.
  const B = barMats(); netReseed(T ? 22 + T.x : 21); // mesmas barricadas em todos os PCs da partida
  const HP = 520, cR = T ? Math.cos(T.rot) : 1, sR = T ? Math.sin(T.rot) : 0;
  const place = (style, lx, lz, ry) => {
    const x = T ? T.x + lx * cR - lz * sR : lx, z = T ? T.z + lx * sR + lz * cR : lz; if (T) ry -= T.rot; // base B: coordenadas locais → mundo
    // fora do platô o chão desce: acompanha o relevo e não põe nada dentro do lago (antes ficavam boiando na água)
    const gh = heightAt(x, z); if (gh < region.water + 1.2) return;
    const g = mergeBarricade(barricadePiece(style, B)); g.scale.set(1.55, 1.6, 1.55); g.position.set(x, Math.abs(gh - y) < .05 ? y : gh - .35, z); g.rotation.y = ry; shadowAll(g); world.add(g);
    addProp('barrier', x, z, 2.4, 1.8, HP, [g], { hex: style === 1 ? '#222222' : style === 2 ? '#8c7b56' : style >= 3 && style <= 6 ? '#7a4424' : '#b5b2a8', y: g.position.y, solid: true }); }; // o.y = onde a peça está (fora do platô o chão desce)
  const exitClear = (a, w) => BASE_EXITS.some(x => Math.abs(angDiff(a, x)) < w);
  const RINGS = [ // raio, cobertura (fração de parede), deslocamento das brechas
    { r: 98, wall: .5, ph: 1.3, seg: 7 }, { r: 112, wall: .75, ph: 0, seg: 11 }, { r: 128, wall: .35, ph: 2.4, seg: 6 }];
  for (const R0 of RINGS) {
    const step = 6.5 / R0.r, N = Math.floor(TAU / step);
    for (let i = 0; i < N; i++) {
      const a = i * step + rand(-.006, .006);
      if (exitClear(a, 22 / R0.r)) continue;
      const segPos = ((a / TAU * R0.seg + R0.ph / TAU * R0.seg) % 1 + 1) % 1; if (segPos > R0.wall) continue; // brecha do anel
      const rr = R0.r - 108 + barR(a) + Math.sin(a * 5 + R0.ph) * 4 + Math.sin(a * 2 + R0.ph * 2) * 7 + rand(-2.5, 2.5);
      const style = (Math.floor(i / 3) * 5 + (i % 3 === 1 ? 2 : 0) + R0.seg) % 8;
      place(style, Math.cos(a) * rr, Math.sin(a) * rr, -a + Math.PI / 2 + rand(-.35, .35));
    }
  }
  // paredes radiais (becos) ligando anéis
  for (let k = 0; k < 8; k++) { const a = k / 16 * TAU + rand(-.1, .1); if (exitClear(a, .2)) continue;
    const r0 = Math.random() < .5 ? 101 : 115, n = 3 + (Math.random() * 2 | 0), st = (Math.random() * 8) | 0;
    for (let i = 0; i < n; i++) { const r = r0 + i * 3.6 + 1.5; place((st + i) % 8, Math.cos(a) * r, Math.sin(a) * r, -a + rand(-.25, .25)); } }
  // funis nas saídas e destroços soltos espalhados por fora
  for (const ex of BASE_EXITS) for (const s of [-1, 1]) for (const rd of [0, 16]) { const a = ex + s * (22 / 112) * 1.3, r = barR(a) + 5 + rd; place((Math.random() * 8) | 0, Math.cos(a) * r, Math.sin(a) * r, -a + Math.PI / 2 + s * .7); }
  for (let i = 0; i < 26; i++) { const a = rand(0, TAU); if (exitClear(a, .12)) continue; const r = rand(134, 160);
    place((Math.random() * 8) | 0, Math.cos(a) * r, Math.sin(a) * r, rand(0, TAU)); }
}
// barricadas sólidas: seguram o veículo; quebrar exige peso E velocidade (pequeno ou devagar = demora)
// colisão com o cenário por veículo (14/12): o Bigfoot passa por cima do que é baixo; o jipe (Buggy Corisco) empurra caixas e caminhões;
// árvores seguram os leves (Buggy, Aerodeslizador) como as barricadas; e bater forte em obstáculo que não cede tira vida do veículo
const ENV_CRASH = { corisco: 1, hover: .9, bigfoot: .35, tank: .45, heavy: .3 }; // quanto a batida forte machuca cada veículo
const PUSH_MASS = { crate: 900, truck: 8000 }, PUSH_POWER = { corisco: 9000 }; // kg; o jipe empurra com a tração, não só com a massa
const SLIDE = []; // caixas e caminhões empurrados ainda deslizando
const envLight = v => (v.def.mass || 9000) < 30000; // Buggy e Aerodeslizador
const cargoLike = o => o.cargo || o.supply || o.trialCrate || o.locked || o.invuln;
const solidFor = (v, o) => o.solid || (envLight(v) && o.type === 'tree'); // árvore segura os leves; os pesados esmagam (P050)
const bfOver = (v, o) => v.kind === 'bigfoot' && !cargoLike(o) && (o.type === 'barrier' || o.type === 'crate' || o.type === 'truck') && o.h <= 3.2;
const ramOver = (v, o) => (v.kind === 'tank' || v.kind === 'heavy') && o.type === 'barrier' && !cargoLike(o); // tanque de 55 t: a barricada se desfaz no choque e quase não freia
const _ckF = V3(), _ckN = V3();
function crashHit(v, o, vn, nx, nz, k = 1) { // batida forte em obstáculo que não cede: tira vida a partir de ~43 km/h (12 m/s); os pesados, de ~65 km/h
  const v0 = envLight(v) ? 12 : 18; if (vn < v0 || (v.envCd || 0) > 0) return; // tanque no máximo (~15 m/s) encostando numa barricada não pisca dano
  const f = clamp((vn - v0) / 28, 0, 1), E = .5 * (v.def.mass || 9000) * vn * vn, dmg = v.maxHp * .3 * (ENV_CRASH[v.kind] ?? .5) * f * f * k;
  v.envCd = .6;
  collisionFx(_ckF.set(v.pos.x - nx * 2, v.pos.y + 1, v.pos.z - nz * 2), Math.min(E, 3e6), _ckN.set(nx, 0, nz)); // teto de energia: sem explode(), que destruiria o próprio obstáculo
  if (dmg > .5) { if (v === player) { damagePlayer(dmg); if (dmg > 15) radio('Batida a ' + Math.round(vn * 3.6) + ' km/h: ' + Math.round(dmg) + ' de dano.'); } else hurtVehicle(v, dmg / (v.def.armor ?? 1)); }
  if (o.type === 'tree') hitEnv(o, E / J_PER_HP * .5 * k, v.pos); // a pancada forte arranca a copa ou derruba a árvore pequena
  v.speed *= 1 - .75 * k; if (v === player) G.shake += .3 + f;
}
function slideStop(v, nx, nz) { if (!v.slide) return; const s = v.slide.x * nx + v.slide.z * nz; if (s < 0) { v.slide.x -= s * nx; v.slide.z -= s * nz; } } // Buggy/Aerodeslizador andam pelo slide: tira a parte que entra no obstáculo
function bigfootOver(v, o) { // Bigfoot: os pneus gigantes sobem e esmagam (barricada, caixa, caminhão), com um pulinho do tamanho do obstáculo
  destroyEnv(o, _d.copy(v.pos).addScaledVector(_b.set(Math.sin(v.yaw), 0, Math.cos(v.yaw)), -5), true);
  if (!v.air) { v.air = true; v.airT = 0; v.vy = (v.vy || 0) + Math.sqrt(2 * 13 * clamp(o.h * .5, .35, 1.4)); v.jumpFrom = null; } // soma ao subir/descer do relevo: o pulinho tem o mesmo tamanho em qualquer encosta // pulinho do obstáculo não conta como salto de rampa
  v.speed *= .98; v.squash = Math.max(v.squash || 0, .35); G.shake += .25; sfx('hit', .7, v.pos);
}
function propMove(o, dx, dz, dep = 0) { // move caixa/caminhão no chão (grade do cenário junto); não entra em prédio nem na água
  const nx = o.x + dx, nz = o.z + dz;
  for (const b of buildings) if (b.alive && Math.hypot(nx - b.pos.x, nz - b.pos.z) < b.radius + o.r) return false;
  const gh = heightAt(nx, nz); if (gh < region.water + .3) return false;
  const hit = []; envQuery(nx, nz, o.r, q => { if (q === o || !q.alive || q.carried) return; // outra peça do cenário no caminho: só conta se a peça se aproxima dela (afastar sempre pode)
    const rr = (q.type === 'tree' ? .45 * (q.s || 1) : q.r) + o.r * .8, dn = Math.hypot(nx - q.x, nz - q.z); if (dn < rr && dn < Math.hypot(o.x - q.x, o.z - q.z)) hit.push(q); });
  for (const q of hit) if (!(dep < 2 && PUSH_MASS[q.type] && !cargoLike(q) && propMove(q, dx, dz, dep + 1))) return false; // caixa/caminhão na frente: vai junto (até 3 em fila); barricada, árvore, pedra e destroço seguram
  const g0 = heightAt(o.x, o.z); envUngrid(o); o.x = nx; o.z = nz; const g = o.objs && o.objs[0];
  if (g) { g.position.x += dx; g.position.z += dz; g.position.y += gh - g0; } o.y = gh; envRegrid(o); if (NET.on && !NET.apply && o.ni !== undefined) NET.moved.set(o.ni, o); return true; // sobe/desce com o chão (o.y da base B não é o do platô A)
}
function pushProp(v, o, dt) { // jipe empurra caixa/caminhão: o obstáculo desliza; a caixa quase não freia o carro, o caminhão (8 t) freia bastante
  const dx = o.x - v.pos.x, dz = o.z - v.pos.z, d = Math.hypot(dx, dz) || .01, pen = o.r + 2.6 - d; if (pen <= 0) return;
  const nx = dx / d, nz = dz / d, pm = PUSH_POWER[v.kind], w = pm / (pm + PUSH_MASS[o.type]), vn = v.vel.x * nx + v.vel.z * nz;
  if (!propMove(o, nx * pen * w, nz * pen * w)) { pushOut(v.pos, v.vel, o, 2.6); v.speed *= Math.pow(.02, dt); slideStop(v, -nx, -nz); return; } // encostado num prédio: não cede
  v.pos.x -= nx * pen * (1 - w); v.pos.z -= nz * pen * (1 - w);
  if (vn > 0) { o.svx = nx * vn * w; o.svz = nz * vn * w; if (!SLIDE.includes(o)) SLIDE.push(o); }
  v.speed *= Math.pow(w, 3 * dt);
  if (vn > 15 && !(o.pushCd > G.time)) { o.pushCd = G.time + .4; hitEnv(o, (vn - 15) * (o.type === 'truck' ? 1.5 : .8), v.pos); crashHit(v, o, vn, -nx, -nz, 1 - w); } // pancada: amassa o obstáculo e o caminhão machuca o jipe
  if (Math.random() < dt * 3) sfx('hit', .3, v.pos);
}
function updateSlides(dt) {
  for (let i = SLIDE.length - 1; i >= 0; i--) { const o = SLIDE[i], k = Math.exp(-5 * dt); o.svx *= k; o.svz *= k;
    if (!o.alive || o.carried || o.carriedBy || o.falling || Math.hypot(o.svx, o.svz) < .2 || !propMove(o, o.svx * dt, o.svz * dt)) SLIDE.splice(i, 1); }
}
function pushOut(pos, vel, o, rad, orr = o.r) {
  const dx = pos.x - o.x, dz = pos.z - o.z, d = Math.hypot(dx, dz) || .01, min = orr + rad;
  if (d >= min) return false;
  const nx = dx / d, nz = dz / d; pos.x = o.x + nx * min; pos.z = o.z + nz * min;
  if (vel) { const vn = vel.x * nx + vel.z * nz; if (vn < 0) { vel.x -= vn * nx; vel.z -= vn * nz; } }
  return true;
}
function barrierBlock(v, rad, dt) {
  v.envCd = (v.envCd || 0) - dt;
  envQuery(v.pos.x, v.pos.z, rad, o => {
    if (!o.alive) return;
    if (v.air && v.pos.y > o.y + o.h + .3) return; // no ar, por cima (rampa, pulo): não bate nem esmaga
    if (bfOver(v, o) && Math.abs(v.speed) > 1.2) { if (Math.hypot(v.pos.x - o.x, v.pos.z - o.z) < o.r + rad * .75) bigfootOver(v, o); return; } // Bigfoot: passa por cima
    if (ramOver(v, o) && Math.abs(v.speed) > .8) { if (Math.hypot(v.pos.x - o.x, v.pos.z - o.z) < o.r + rad * .75) {
      destroyEnv(o, _d.copy(v.pos).addScaledVector(_b.set(Math.sin(v.yaw), 0, Math.cos(v.yaw)), -5), true); v.speed *= v.kind === 'heavy' ? .97 : .95; if (v === player) G.shake += .3; sfx('hit', .8, v.pos); } return; }
    if (!solidFor(v, o)) return;
    const tree = o.type === 'tree', sp = Math.abs(v.speed || v.vel.length());
    const ex = v.pos.x - o.x, ez = v.pos.z - o.z, ed = Math.hypot(ex, ez) || .01, nx = ex / ed, nz = ez / ed, vn = -(v.vel.x * nx + v.vel.z * nz); // aproximação (v.vel do quadro anterior)
    if (!pushOut(v.pos, v.vel, o, rad * .75, tree ? .45 * (o.s || 1) : o.r)) return; // árvore: o tronco, não a copa
    slideStop(v, nx, nz); crashHit(v, o, vn, nx, nz);
    if (!o.alive) return;
    const mf = Math.pow((v.def.mass || 9000) / 55000, 1.5);
    hitEnv(o, tree ? 2 * dt : 600 * mf * Math.max(0, (sp - 3) / 10) * dt + 4 * dt, v.pos); // árvore cede devagar ao leve que a empurra (4–8 s)
    if (o.alive) { v.speed *= Math.pow(.02, dt); if (Math.random() < dt * 4) { sfx('hit', .35, v.pos); SMOKE.spawn(o.x, o.y + 1, o.z, rand(-1, 1), 1.5, rand(-1, 1), rand(.6, 1), 1, 3, .55, .5, .42, .6, .56, .5, .5, 1.5, 1); } }
  });
}
function addProp(type, x, z, r, h, hp, objs, extra = {}) {
  const o = Object.assign({ type, x, z, y: region.baseH, r, h, hp, maxHp: hp, alive: true, parts: [], objs, prop: true }, extra);
  if (objs && objs[0]) o.hex = hexOf(objs[0]);
  envAdd(o); return o;
}
// dano em área a tudo do cenário (prédios ficam com a regra deles)
function envSplash(at, r, dmg) {
  envQuery(at.x, at.z, r, o => { const d = Math.hypot(o.x - at.x, o.z - at.z); if (Math.abs(at.y - o.y) < r + o.h + 3) hitEnv(o, dmg * clamp(1 - d / (r + o.r), .3, 1), at); });
}
// projétil atravessando o cenário (árvores, pedras, postes...): devolve o objeto atingido
function envHitSeg(p0, p1) {
  const mx = (p0.x + p1.x) / 2, mz = (p0.z + p1.z) / 2, L = p0.distanceTo(p1) / 2 + 2;
  let hit = null;
  envQuery(mx, mz, L, o => {
    if (hit || o.invuln) return; // Mamute preso (invulnerável): o tiro passa, senão ele vira escudo da torreta Ossari
    _e.set(o.x, o.y + o.h * .55, o.z);
    if (segSphere(p0, p1, _e, Math.max(o.r, o.h * .55))) hit = o;
  });
  return hit;
}
// cômodos do centro de comando: anel externo baixo + corredor central + salas
function ccRooms() {
  const L = [], H = 5;
  const N = 12; for (let i = 0; i < N; i++) {
    const a0 = i / N * TAU, a1 = (i + 1) / N * TAU;
    wallSeg(L, Math.cos(a0) * 16.5, Math.sin(a0) * 10, Math.cos(a1) * 16.5, Math.sin(a1) * 10, H, i % 3 === 0 ? 1.8 : 0);
  }
  wallSeg(L, -14, 1.5, 14, 1.5, H, 2); wallSeg(L, -14, -1.5, 14, -1.5, H, 2); // corredor
  for (const x of [-9, -3, 3, 9]) { const zz = 10 * Math.sqrt(1 - (x / 16.5) ** 2) - .3; wallSeg(L, x, 1.5, x, zz, H, 0); wallSeg(L, x, -1.5, x, -zz, H, 0); }
  return L;
}
// hangar: paredes laterais baixas, escritórios no fundo
function hangarRooms() {
  const L = [], H = 4;
  wallSeg(L, -15, -8.4, 15, -8.4, H, 3); wallSeg(L, -15, 8.4, 15, 8.4, H, 3); wallSeg(L, -15, -8.4, -15, 8.4, H, 0);
  wallSeg(L, -7, -8.4, -7, 8.4, H, 2.4); wallSeg(L, -15, 0, -7, 0, H, 1.4); wallSeg(L, -11, -8.4, -11, 0, H, 1.2); wallSeg(L, -11, 0, -11, 8.4, H, 1.2);
  return L;
}

// ============================================================ entrada
const keys = {};
const mouse = { b0: false, b2: false };
addEventListener('keydown', e => {
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) return;
  keys[e.code] = true;
  if (e.code === 'KeyG') toggleGfx();
  if (e.code === 'KeyB') buyTech(); // B: contratar técnico de reparo
  if (e.code === 'F8') { setAiMode(!AIM.on); e.preventDefault(); }
  if (e.code === 'F9') { exportTele(); e.preventDefault(); }
  if (G.state !== 'play') return;
  // guia aberto: só Enter/Espaço/Esc fecham; nada mais muda o jogo
  if (G.guide) { if (e.code === 'Enter' || e.code === 'Space' || e.code === 'Escape') { closeGuide(); e.preventDefault(); } return; }
  if (DIP.open) { if (e.code === 'KeyJ' || e.code === 'Escape') { dipToggle(false); e.preventDefault(); } return; } // painel de alianças aberto
  if (TECH.open) { if (e.code === 'KeyT' || e.code === 'Escape') { techToggle(false); e.preventDefault(); } return; } // painel de tecnologias aberto
  // Esc pausa/continua (no modo cursor não há trava de ponteiro para soltar)
  if (e.code === 'Escape' && !gfxOpen) { if (G.paused) resumeGame(); else pauseGame(); return; }
  if (G.paused && e.code !== 'KeyP') return;
  if (e.code === 'KeyV') G.cockpit = !G.cockpit;
  if (e.code === 'KeyF') trySwitch();
  if (/^(Digit|Numpad)[0-9]$/.test(e.code)) { const d = +e.code.slice(-1); switchByKey(d || 10); e.preventDefault(); } // 1…9 e 0 = 10º veículo (teclado numérico também)
  if (e.code === 'Tab') { toggleVehPanel(); e.preventDefault(); }
  if (e.code === 'KeyL') { S.searchlight = !S.searchlight; applyGfx(); refreshGui(); }
  if (e.code === 'KeyP') { if (G.paused) resumeGame(); else pauseGame(); }
  if (e.code === 'KeyZ') cycleZoom(1);
  if (e.code === 'KeyQ' && player && player.cls === 'tank') {
    const t = G.autoAim ? null : (G.aimEnemy || G.lock || G.leadT);
    G.autoAim = !!t; G.autoTgt = t;
    radio(t ? 'Mira automática em ' + t.def.name + ' (Q desliga).' : 'Mira automática desligada.'); sfx('beep');
  }
  if (e.code === 'KeyH') showGuide(player && player.kind, true);
  if (e.code === 'KeyJ' && TEAM.on) { if (NET.guest) radio('Só o dono da sala negocia as alianças.'); else dipToggle(true); } // MOBA de alianças: painel
  if (e.code === 'KeyT' && G.state === 'play') techToggle(true); // tecnologias
  if (['Space', 'KeyC', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) e.preventDefault();
});
addEventListener('keyup', e => { keys[e.code] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; mouse.b0 = mouse.b2 = false; mouse.inside = false; });
// botão de tiro: escuta no documento inteiro (um painel do HUD por baixo do cursor não "engole" o clique) e,
// se o jogo estava pausado porque o navegador soltou o mouse, o mesmo clique despausa E já começa a atirar
const UI_CLICK = '[data-k],[data-ai],button,input,select,textarea,a,label,.col,#vehPanel,#aiPanel,.screen:not(.hidden)';
document.addEventListener('mousedown', e => {
  if (e.target !== canvas && e.target.closest && e.target.closest(UI_CLICK)) return;
  PAD.active = false;
  if (G.state === 'play' && !G.guide && !DIP.open && !TECH.open) {
    if (G.paused) resumeGame();
    if (!document.pointerLockElement) lockPointer();
    if (e.button === 0) mouse.b0 = true; if (e.button === 2) mouse.b2 = true;
  }
}, true);
addEventListener('mouseup', e => { if (e.button === 0) mouse.b0 = false; if (e.button === 2) mouse.b2 = false; });
// zoom: Z alterna; nos veículos sem roda de altitude, a roda também dá zoom
const ZOOMS = { heli: [1, 2.5], tank: [1, 3, 6], turret: [1, 2.5] };
function cycleZoom(d, wrap = true) {
  if (!player) return; const zs = ZOOMS[player.kind] || [1]; let i = zs.indexOf(G.zoom); if (i < 0) i = 0;
  i += d; if (wrap) i = (i + zs.length) % zs.length; else i = clamp(i, 0, zs.length - 1);
  G.zoom = zs[i];
}
addEventListener('contextmenu', e => { if (G.state === 'play') e.preventDefault(); });
// MIRA NO CURSOR (padrão): a mira, a metralhadora e a câmera seguem o cursor do mouse.
// A mira fica exatamente sob o cursor; quanto mais longe do centro, mais rápido a câmera gira até ele.
// No modo "Travado (centro)" o cursor some e a mira é o centro da tela (estilo FPS).
mouse.x = innerWidth / 2; mouse.y = innerHeight / 2; mouse.inside = false;
// no modo "bordas" da torreta, se o cursor sair da janela por uma borda a câmera continua girando para aquele lado
document.addEventListener('mouseleave', () => { if (edgeMode() && player && G.state === 'play') { mouse.leftEdge = true; return; } mouse.inside = false; });
document.addEventListener('mouseenter', () => { mouse.leftEdge = false; });
const edgeMode = () => S.turretEdge && player && player.cls === 'turret';
const cursorMode = () => S.mouseMode !== 'Travado (centro)' && !PAD.active;
// posição do cursor em -1..1 (centro = 0)
function cursorNdc(out) { return out.set(clamp(mouse.x / innerWidth * 2 - 1, -1, 1), clamp(1 - mouse.y / innerHeight * 2, -1, 1)); }
const _n2 = new THREE.Vector2();
// brilho suave na borda para onde a câmera está girando
function edgeGlow(x, y) {
  let el = $('edgeGlow');
  if (!el) { el = document.createElement('div'); el.id = 'edgeGlow'; el.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:4;transition:opacity .15s'; document.body.appendChild(el); }
  const a = Math.min(1, Math.hypot(x, y)); el.style.opacity = a ? (.35 + .65 * a).toFixed(2) : '0';
  if (a) el.style.background = `radial-gradient(ellipse 60% 60% at ${50 + Math.sign(x) * 52}% ${50 - Math.sign(y) * 52}%, rgba(140,255,225,.22), transparent 70%)`;
}
function edgeTurn(dt) {
  const off = () => { if (G.edgeV) { G.edgeV = 0; edgeGlow(0, 0); } };
  if (G.state !== 'play' || G.paused || !player || !player.alive) return off();
  if (G.bot || !cursorMode() || document.pointerLockElement || !mouse.inside || mouse.overUi || gfxOpen) return off();
  cursorNdc(_n2);
  if (edgeMode()) { // MODO BORDAS: o cursor mira livre na tela; só na faixa das bordas (e cantos/diagonais) a câmera gira
    const e = 1 - S.edgeBand * 2, g = v => Math.abs(v) < e ? 0 : Math.sign(v) * Math.pow(Math.min(1, (Math.abs(v) - e) / (1 - e) + (mouse.leftEdge ? .35 : 0)), 1.15);
    let gx = g(_n2.x), gy = g(_n2.y); const corner = gx && gy ? 1.2 : 1; // diagonal: gira nos dois eixos, um pouco mais rápido
    const k = 2.6 * S.edgeSpeed * corner / (G.zoom || 1);
    G.edgeV = lerp(G.edgeV || 0, Math.hypot(gx, gy), Math.min(1, dt * 8)); // suaviza partida e parada
    player.aimYaw -= gx * k * dt * (.35 + .65 * G.edgeV);
    player.aimPitch += gy * k * .7 * dt * (.35 + .65 * G.edgeV) * (S.invertY ? -1 : 1);
    edgeGlow(gx, gy); return;
  }
  edgeGlow(0, 0);
  // zona morta perto do centro; depois a câmera gira proporcional à distância (curva suave)
  const dzn = .06, f = v => Math.abs(v) < dzn ? 0 : Math.sign(v) * Math.pow((Math.abs(v) - dzn) / (1 - dzn), 1.35);
  const k = 2.4 * S.cursorTurn / (G.zoom || 1);
  player.aimYaw -= f(_n2.x) * k * dt;
  player.aimPitch += f(_n2.y) * k * .75 * dt * (S.invertY ? -1 : 1);
}
addEventListener('mousemove', e => {
  if (G.bot && G.state === 'play') return; // piloto IA no controle: o mouse real não mexe na mira
  mouse.x = e.clientX; mouse.y = e.clientY; mouse.inside = true; PAD.active = false;
  mouse.overUi = !!(e.target && e.target.closest && e.target.closest('.lil-gui,.screen,#guide'));
  if (G.state !== 'play' || G.paused || !player || !player.alive) return;
  if (cursorMode() && !document.pointerLockElement) return; // no modo cursor, quem gira a câmera é edgeTurn
  // a câmera acompanha o mouse sempre, com ou sem cursor travado (no painel embutido a trava pode falhar)
  // com zoom a sensibilidade cai (1/zoom); no modo Fácil, sobre um alvo, a mira desacelera (0,65×)
  const s = S.sens / (G.zoom || 1) * (easy() && G.aimEnemy && S.aimAssist > 0 ? .65 : 1);
  player.aimYaw -= e.movementX * s;
  player.aimPitch -= e.movementY * s * (S.invertY ? -1 : 1);
});
// roda do mouse: no helicóptero muda a ALTITUDE-ALVO (8 m por clique × força); nos outros veículos, zoom
let wheelAcc = 0;
addEventListener('wheel', e => {
  if (e.target && e.target.closest && e.target.closest('.lil-gui,.screen,#guide')) return; // deixa rolar o editor e os menus
  if (G.state !== 'play' || G.paused || !player) return;
  e.preventDefault();
  const steps = e.deltaMode === 1 ? -e.deltaY / 3 : e.deltaMode === 2 ? -e.deltaY : -e.deltaY / 100; // 1 clique = 1 degrau; touchpad proporcional
  if (player.cls === 'heli') {
    const agl = player.pos.y - heliGround(player);
    // abaixo do mínimo de voo (6 m) descer = POUSAR (alvo 0); subir de pousado vai direto a um degrau
    let na = clamp((player.altT ?? agl) + steps * HELI.step * S.wheelSens, 0, HELI.maxAgl);
    if (na > 0 && na < HELI.minAgl) na = steps < 0 ? 0 : HELI.minAgl;
    player.altT = na;
    G.altFlash = 1.2;
  } else { wheelAcc += steps; if (Math.abs(wheelAcc) >= 1) { cycleZoom(Math.sign(wheelAcc), false); wheelAcc = 0; } }
}, { passive: false });
function lockPointer() {
  if (cursorMode()) return; // modo cursor: o cursor fica livre e vira a mira
  try { const r = canvas.requestPointerLock(); if (r && r.catch) r.catch(() => { }); } catch (e) { }
}
// controle de videogame (Gamepad API, layout padrão Xbox):
// analógico esq. move · analógico dir. mira · RT atira · LT/RB arma secundária
// A sobe · B desce (helicóptero) · Y troca de veículo · X câmera · Start pausa
const PAD = { lx: 0, ly: 0, rx: 0, ry: 0, rt: false, lt: false, a: false, b: false, prev: {}, active: false };
const dz = (x, d = .16) => Math.abs(x) < d ? 0 : (x - Math.sign(x) * d) / (1 - d);
function pollPad(dt) {
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  const p = pads && [...pads].find(g => g && g.connected);
  if (!p) { PAD.active = false; PAD.lx = PAD.ly = PAD.rx = PAD.ry = 0; PAD.rt = PAD.lt = PAD.a = PAD.b = false; return; }
  const btn = i => !!(p.buttons[i] && (p.buttons[i].pressed || p.buttons[i].value > .35));
  PAD.lx = dz(p.axes[0] || 0); PAD.ly = dz(p.axes[1] || 0); PAD.rx = dz(p.axes[2] || 0); PAD.ry = dz(p.axes[3] || 0);
  PAD.rt = btn(7); PAD.lt = btn(6) || btn(5); PAD.a = btn(0); PAD.b = btn(1);
  if (PAD.lx || PAD.ly || PAD.rx || PAD.ry || PAD.rt || PAD.lt || PAD.a || PAD.b) PAD.active = true;
  const edge = i => { const now = btn(i), was = PAD.prev[i]; PAD.prev[i] = now; return now && !was; };
  const eY = edge(3), eX = edge(2), eStart = edge(9);
  if (G.state !== 'play') return;
  if (G.guide) { if (eStart || edge(0)) closeGuide(); return; }
  if (eStart) { if (G.paused) resumeGame(); else pauseGame(); return; }
  if (G.paused || !player || !player.alive) return;
  if (eY) trySwitch();
  if (eX) G.cockpit = !G.cockpit;
  // mira pelo analógico direito (curva quadrática: precisão perto do centro)
  const k = 2.6 * S.padSens * dt;
  player.aimYaw -= Math.sign(PAD.rx) * PAD.rx * PAD.rx * k;
  player.aimPitch -= Math.sign(PAD.ry) * PAD.ry * PAD.ry * k * .75 * (S.invertY ? -1 : 1);
}
// leitura unificada: teclado + controle
function readMove() {
  const kf = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0), ks = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0);
  return { f: clamp(kf - PAD.ly, -1, 1), s: clamp(ks + PAD.lx, -1, 1) };
}
const fire0 = () => mouse.b0 || PAD.rt;
const fire1 = () => mouse.b2 || keys.KeyE || PAD.lt; // E (não Ctrl: Ctrl+W fecharia a aba)
// ângulo mais curto entre dois rumos
const angDiff = (a, b) => { let d = (a - b) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };
document.addEventListener('pointerlockchange', () => {
  if (!document.pointerLockElement && G.state === 'play' && !G.paused && !cursorMode()) {
    // o navegador soltou o mouse sem Esc (janela/painel perdeu o foco por um instante): não pausa, segue atirando;
    // só pausa de verdade com Esc (tecla tratada no keydown) ou com o menu de gráficos aberto
    if (gfxOpen) { G.paused = true; $('pauseHint').textContent = 'Editor aberto, jogo pausado. Clique na cena para voltar a jogar (G fecha o editor).'; $('pauseHint').style.display = 'block'; }
    else { mouse.b0 = mouse.b2 = false; $('pauseHint').textContent = 'Mouse solto: clique na cena para voltar a mirar (já atira). Esc pausa.'; $('pauseHint').style.display = 'block'; } // mouse livre: Esc de novo pausa; clicar volta a mirar e já atira
  }
  if (document.pointerLockElement) $('pauseHint').style.display = 'none';
});

// ============================================================ estado do jogo
const G = { state: 'menu', paused: false, time: 0, shake: 0, dmgFlash: 0, score: 0, kills: 0, shots: 0, hits: 0, lock: null, locked: false, lockP: 0, holding: false, zoom: 1, autoAim: false, autoTgt: null, cockpit: false, aimPoint: V3(), camDir: V3(0, 0, 1), leadPt: V3(), leadT: null, altFlash: 0, menuT: 0 };
const prog = store.get('ch_prog', { done: {} });
// campanha refeita em 13/12 (missões 10+ novas): o progresso antigo da 10 em diante não vale mais; quem já tinha passado da 9 fica com tudo liberado
if (!prog.v2) { const old = Object.keys(prog.done).some(k => /^t1[0-8]$/.test(k)); for (let i = 10; i <= 22; i++) delete prog.done['t' + i]; if (old) prog.free = true; prog.v2 = true; store.set('ch_prog', prog); }
function camDist(p) { return camera.position.distanceTo(p); }

// ---------- troca rápida de veículo (fases 11+: de qualquer lugar; antes: só perto, como o F)
const VKEY = { 1: 'heli', 2: 'turret', 3: 'tank', 4: 'hover', 5: 'jet', 6: 'drone', 7: 'saucer', 8: 'aadrone', 9: 'heavy' };
// teclas 1, 2, 3… 9, 0 = veículos da missão NA ORDEM da missão (sempre, de qualquer lugar). No máximo 10 (a tecla 0 é o 10º).
const VEH_MAX = 10;
const keyLabel = n => n % 10; // 10º veículo = tecla 0
function vehSlots() { const m = G.mission; if (!m) return []; const L = (m.vehicles || []).map(k => vehicles.find(o => o.kind === k)).filter(Boolean); for (const v of vehicles) if (!L.includes(v)) L.push(v); return L.slice(0, VEH_MAX); }
function switchByKey(n) {
  const m = G.mission; if (!m || !player) return;
  if (NET.on) { radio('No multijogador o veículo é escolhido na sala.'); return; }
  if (player.alive && player.rotorDead) { radio('Sem a hélice o helicóptero está caindo: não dá para trocar agora.'); return; }
  const v = vehSlots()[n - 1];
  if (!v) { radio('Não há veículo ' + keyLabel(n) + ' nesta fase.'); return; }
  if (v === player) return;
  if (!v.alive) { radio(v.def.name + ' foi destruído.'); return; }
  switchTo(v); radio('Assumindo ' + v.def.name + ' (' + keyLabel(n) + ').'); sfx('beep'); renderVehPanel();
}
const VEH_HELP = { corisco: 'WASD acelera · Espaço = freio de mão (derrapa) · esq. metralhadora giratória · dir. bolas de energia perseguidoras · atravessa a água e pula rampas', bigfoot: 'WASD acelera · mouse mira · esq. metralhadora · dir. rajada de 4 morteiros · atravessa a água', aadrone: 'Mouse mira (bordas giram) · esq. canhão estilhaço · dir. mini-interceptores', hover: 'WASD desliza · mouse mira · esq. metralhadora · dir. foguetes', jet: 'W acelera · mouse aponta · Shift turbo · esq. plasma · dir. mísseis', drone: 'WASD voa · roda altura · esq. metralhadora · dir. mini-mísseis', saucer: 'WASD voa · esq. raio · segurar dir. raio abdutor (transporte) · R onda de choque (fere aliados!)', heli: 'Roda/PgUp·PgDn altura · WASD move · clique esq. canhão · dir. foguetes', turret: 'Mouse mira · clique esq. canhão 35 mm · segure dir. para travar SAM', tank: 'WASD anda · mouse mira · esq. metralhadora · dir. míssil · Q mira auto' };
const VEH_SHORT = { turret: 'Torreta', tank: 'Tanque', heavy: 'Mamute', heli: 'Helicóptero', aadrone: 'Antidrone', bigfoot: 'Bigfoot', corisco: 'Buggy', hover: 'Aerodeslizador', jet: 'Caça', drone: 'Drone', saucer: 'Disco' };
function vehPanelEl() {
  let el = $('vehPanel'); if (el) return el;
  el = document.createElement('div'); el.id = 'vehPanel';
  el.style.cssText = 'position:fixed;left:10px;top:150px;display:none;flex-direction:column;align-items:flex-start;gap:4px;z-index:6;font:12px system-ui;color:#dff;';
  document.body.appendChild(el);
  el.addEventListener('mousedown', e => { const b = e.target.closest('[data-k]'); if (b) { switchByKey(+b.dataset.k); e.stopPropagation(); e.preventDefault(); } });
  return el;
}
function renderVehPanel() {
  const el = vehPanelEl(), m = G.mission;
  const show = G.state === 'play' && m && vehicles.length > 1;
  el.style.display = show ? 'flex' : 'none'; if (!show) return;
  const full = !!G.vehPanel, slots = NET.on ? vehicles.filter(v => (v.team || 'A') === 'A') : vehSlots(), many = slots.length > 5;
  // muitos veículos (até 10): duas colunas e nomes curtos, para caber em 720p
  el.style.display = many ? 'grid' : 'flex'; el.style.gridTemplateColumns = many ? `repeat(2, ${full ? 'minmax(150px, 190px)' : 'auto'})` : '';
  el.innerHTML = slots.map((v, i) => { const n = i + 1, nm = NET.on && v.nick ? v.nick.replace(/[&<>"']/g, '') + ' · ' + (VEH_SHORT[v.kind] || '') : many ? (VEH_SHORT[v.kind] || v.def.name) : v.def.name;
    const f = v.alive ? v.hp / v.maxHp : 0, me = v === player, ai = !me && v.alive && !v.nick && supportOn(v);
    const st = !v.alive ? 'DESTRUÍDO' : me ? 'PILOTANDO' : ai ? (LW.on && v.mob && !NET.on ? 'IA: ' + v.mob.txt : 'IA de apoio') : NET.on ? v.nick ? 'jogador' : 'IA de apoio' : 'em espera';
    const col = f > .5 ? '#6f6' : f > .25 ? '#fc4' : '#f54';
    return `<div data-k="${n}" style="cursor:pointer;min-width:${full ? 150 : many ? 104 : 92}px;max-width:${full ? 210 : many ? 124 : 118}px;padding:${many ? '4px 7px' : '6px 9px'};background:${me ? '#0b3a2acc' : '#071418cc'};border:1px solid ${me ? '#6fe' : '#3a6a70'};border-radius:6px">
      <b style="color:#ffd66b">${keyLabel(n)}</b> <b>${nm}</b> <span style="float:right;color:${col}">${Math.ceil(f * 100)}%</span><div style="font-size:10px;opacity:.8">${st}</div>
      <div style="height:4px;background:#0008;margin:3px 0"><div style="height:100%;width:${f * 100}%;background:${col}"></div></div>
      ${full ? `<div style="font-size:10px;opacity:.85">${v.def.weapons.map(w => w.name).join(' · ')}</div><div style="font-size:10px;opacity:.7;margin-top:2px">${VEH_HELP[v.kind]}</div>` : ''}</div>`;
  }).join('') + (full ? '' : `<div style="align-self:center;${many ? 'grid-column:1 / -1;' : ''}font-size:10px;opacity:.6">Tab: detalhes${many ? ' · teclas 1–9 e 0' : ''}</div>`);
  placeVehPanel();
}
function placeVehPanel() { const vp = $('vehPanel'), ob = $('obj'); if (vp && ob && vp.style.display !== 'none') vp.style.top = Math.max(110, Math.round(ob.getBoundingClientRect().bottom + 8)) + 'px'; }
function toggleVehPanel() { G.vehPanel = !G.vehPanel; renderVehPanel(); }
function trySwitch() {
  if (NET.on) { radio('No multijogador o veículo é escolhido na sala.'); return; }
  if (!player || vehicles.length < 2) return;
  if (player.alive && player.rotorDead) { radio('Sem a hélice o helicóptero está caindo: não dá para trocar agora.'); return; }
  let best = null, bd = Infinity;
  for (const v of vehicles) {
    if (v === player || !v.alive || (G.mission && G.mission.support === v.kind && !G.mission.remote)) continue;
    const d = v.pos.distanceTo(player.pos);
    const lim = (player.cls === 'turret' || v.cls === 'turret') ? 60 : 22;
    if (d < lim && d < bd) { bd = d; best = v; }
  }
  if (best) { switchTo(best); radio('Assumindo ' + best.def.name + '.'); sfx('beep'); }
  else radio('Nenhum veículo por perto. Volte à base para trocar.');
}
function switchTo(v) {
  if (NET.on) return; // multijogador: cada um fica no veículo que escolheu na sala
  if (player) { player.speed = 0; if (player.cls === 'heli') player.vel.multiplyScalar(.3); if (player.air || player.vy) { player.air = false; player.vy = 0; player.airT = 0; player.jumpFrom = null; } }
  if (player && player.group && player.group.userData.hid_cabine) hidePart(player.group, 'cabine', false);
  setTimeout(() => showGuide(v.kind), 0);
  player = v; G.camInit = false; G.lock = null; G.locked = false; G.zoom = 1; G.autoAim = false; G.autoTgt = null; applyVehLights();
  if (v.cls === 'heli') { v.altT = undefined; v.gref = undefined; }
  v.turYaw = undefined;
  camera.position.copy(v.pos).add(_a.set(0, 8, -15));
}

// ============================================================ física dos veículos
// Controles (docs/PESQUISA-CONTROLES.md): o mouse é sempre câmera + mira; cada veículo segue a mira com seus limites.
// ============================================================ colisões reais das aeronaves (helicóptero, caça, drone, disco)
// Pontos do casco e da hélice são testados contra o chão/água/prédios/árvores a cada quadro. O que manda é a
// velocidade contra a superfície: até 4 m/s é pouso; de 4 a 12 m/s o dano cresce rápido; acima de 12 m/s (43 km/h) é fatal.
// A hélice que encosta no chão ou num prédio se despedaça: sem sustentação a aeronave cai e não voa mais (fim da partida).
// Galhos e tiros na hélice danificam o rotor ("Hélice danificada!"): menos subida, menos velocidade, vibração e fumaça.
const CRASH = { soft: 4, fatal: 12 };
const AIR_SHAPE = {
  heli: { hull: [[0, -1.85, 2.6], [1.3, -1.85, 2.6], [-1.3, -1.85, 2.6], [1.3, -1.85, -2.0], [-1.3, -1.85, -2.0], [0, -.6, 4.7], [0, -1.2, 1], [0, .3, -11.2], [0, 2.6, -10.9], [1.6, .45, -9.4], [-1.6, .45, -9.4]],
    rotor: { y: 2.25, r: 5.75 }, tail: { x: .3, y: 1.5, z: -10.6, r: 1.3 } },
  jet: { hull: [[0, 0, 5.8], [0, .3, -5.5], [5, 0, -1.5], [-5, 0, -1.5], [0, -.8, 0], [0, 1.8, -4.8]] },
  drone: { hull: [[2.2, 0, 2.2], [-2.2, 0, 2.2], [2.2, 0, -2.2], [-2.2, 0, -2.2], [0, -.9, 0]] },
  saucer: { hull: [...Array.from({ length: 12 }, (_, i) => [Math.cos(i / 12 * TAU) * 7.2, 0, Math.sin(i / 12 * TAU) * 7.2]), [0, -1.95, 0]] }
};
const _ac = V3(), _an = V3();
// plano das esteiras: alturas do terreno nos 4 cantos do casco → normal e altura de apoio
const _tcr = { y: 0 }, _tcn = V3();
function trackContact(v, out) {
  const L = v.radius * .8, W = v.radius * .5, fx = Math.sin(v.yaw), fz = Math.cos(v.yaw), sx = fz, sz = -fx;
  const h = (a, b) => groundAt(v.pos.x + fx * a + sx * b, v.pos.z + fz * a + sz * b);
  const hFA = h(L, W), hFB = h(L, -W), hTA = h(-L, W), hTB = h(-L, -W);
  const dF = ((hFA + hFB) - (hTA + hTB)) / (4 * L), dS = ((hFA + hTA) - (hFB + hTB)) / (4 * W);
  out.set(-dF * fx - dS * sx, 1, -dF * fz - dS * sz).normalize();
  _tcr.y = (hFA + hFB + hTA + hTB) / 4; return _tcr;
}
function hurtAircraft(v, d) { if (v === player) damagePlayer(d); else hurtVehicle(v, d); }
function aircraftContact(v, dt) { // devolve true se a aeronave foi destruída
  const S = AIR_SHAPE[v.kind]; if (!S) return false;
  const g = v.m.g; g.updateMatrixWorld(true);
  let pen = 0, hitP = null;
  for (const lp of S.hull) {
    const p = g.localToWorld(_ac.set(lp[0], lp[1], lp[2])), gy = Math.max(heightAt(p.x, p.z), region.water);
    if (p.y < gy && gy - p.y > pen) { pen = gy - p.y; hitP = (hitP || V3()).copy(p); }
  }
  const gc = heliGround(v); if (v.pos.y < gc && gc - v.pos.y > pen) { pen = gc - v.pos.y; hitP = (hitP || V3()).set(v.pos.x, gc - 2, v.pos.z); } // trem de pouso
  v.crashCd = (v.crashCd || 0) - dt;
  if (hitP) {
    const n = hitP.y <= region.water + .01 ? _an.set(0, 1, 0) : normalAt(hitP.x, hitP.z, _an);
    const vn = -v.vel.dot(n), vt = Math.sqrt(Math.max(0, v.vel.lengthSq() - vn * vn));
    const sev = Math.max(0, vn) + .25 * Math.max(0, vt - 12); // velocidade contra o chão (+ raspar em alta velocidade)
    v.pos.y += pen;
    if (vn > 0) v.vel.addScaledVector(n, vn * (sev > CRASH.soft ? 1.3 : 1)); // tira a parte que entra no chão (quica nos impactos)
    v.vel.x *= Math.max(0, 1 - 3 * dt); v.vel.z *= Math.max(0, 1 - 3 * dt); // atrito do chão
    if (sev > CRASH.soft && v.crashCd <= 0) {
      v.crashCd = .4; const kmh = Math.round(sev * 3.6);
      collisionFx(hitP, impactEnergy(v.def.mass, Infinity, sev), n); G.shake += 1 + Math.min(4, sev / 4);
      if (sev >= CRASH.fatal) { crashAircraft(v, 'Colisão com o solo a ' + kmh + ' km/h: a aeronave se despedaçou.'); return true; }
      const k = Math.pow((sev - CRASH.soft) / (CRASH.fatal - CRASH.soft), 1.6);
      if (v === player) radio('Impacto no solo a ' + kmh + ' km/h!'); hurtAircraft(v, v.maxHp * k);
      if (!v.alive) return true;
    }
  }
  if (S.rotor && !v.rotorDead) { // hélice principal: amostra a ponta das pás (o disco inclina junto com o corpo)
    const R = S.rotor; let strike = null, tree = null;
    for (let i = 0; i < 16 && !strike; i++) {
      const a = i / 16 * TAU, p = g.localToWorld(_ac.set(Math.cos(a) * R.r, R.y, Math.sin(a) * R.r));
      if (p.y < Math.max(heightAt(p.x, p.z), region.water) + .05) { strike = { why: 'chão', at: p.clone() }; break; }
      for (const b of buildings) { const top = bY(b) + (b.alive ? b.height * (b.mesh ? b.mesh.scale.y : 1) : 1.2);
        if (p.y < top && p.y > bY(b) - 1 && Math.hypot(p.x - b.pos.x, p.z - b.pos.z) < b.radius * .85) { strike = { why: 'prédio', at: p.clone() }; break; } }
      if (!tree && !strike) envQuery(p.x, p.z, 1.6, o => { if (!tree && !o.dead && p.y < o.y + o.h + .5 && p.y > o.y + o.h * .25) tree = { o, at: p.clone() }; });
    }
    if (!strike && S.tail) for (const [dy, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { // rotor de cauda
      const p = g.localToWorld(_ac.set(S.tail.x, S.tail.y + dy * S.tail.r, S.tail.z + dz * S.tail.r));
      if (p.y < Math.max(heightAt(p.x, p.z), region.water) + .05) { strike = { why: 'cauda', at: p.clone() }; break; } }
    if (strike) rotorLost(v, strike.at, strike.why);
    else if (tree) { destroyEnv(tree.o, v.pos); rotorDamage(v, tree.o.type === 'tree' ? .3 : .45, tree.at); }
  }
  return false;
}
// Tiro na hélice: só conta quando o tiro CRUZA o plano do rotor dentro do disco (fora do cubo) ou passa rente a ele, e as pás,
// finas, cobrem só parte do disco girando (45% de chance). Dano por tiro 25% menor que antes e, no Harpia, a hélice ainda é 30%
// mais resistente (rotorTough). Bem mais difícil de quebrar a tiros — mas, quando uma pá quebra, o voo fica quase impossível.
function rotorHitTest(v, p) {
  const RS = AIR_SHAPE[v.kind].rotor, a = v.m.g.worldToLocal(_rh1.copy(p.prev || p.pos)), b = v.m.g.worldToLocal(_rh2.copy(p.pos));
  const ya = a.y - RS.y, yb = b.y - RS.y; let hx, hz;
  if (ya * yb <= 0 && ya !== yb) { const t = ya / (ya - yb); hx = a.x + (b.x - a.x) * t; hz = a.z + (b.z - a.z) * t; } // cruzou o disco
  else if (Math.min(Math.abs(ya), Math.abs(yb)) < .5) { const c = Math.abs(ya) < Math.abs(yb) ? a : b; hx = c.x; hz = c.z; } // passou rente
  else return;
  const rr = Math.hypot(hx, hz); if (rr < .7 || rr > RS.r || Math.random() > .45) return;
  rotorDamage(v, clamp(p.dmg / 200, .04, .4) * .75, p.pos);
}
const _rh1 = new THREE.Vector3(), _rh2 = new THREE.Vector3();
function rotorDamage(v, k, at) {
  if (v.rotorDead) return;
  v.rotorHp = Math.max(0, (v.rotorHp ?? 1) - k / (v.def.rotorTough || 1));
  if (at) for (let i = 0; i < 14; i++) FIRE.spawn(at.x, at.y, at.z, rand(-9, 9), rand(-2, 8), rand(-9, 9), rand(.2, .45), .3, .08, 7, 5, 2, 3, 1, .2, 1, 0, 14); // faíscas nas pás
  if (v.rotorHp <= 0) { rotorLost(v, at, 'danos'); return; }
  const broke = bladeBreak(v);
  if (v === player && (broke || !(G.rotorMsgT > 0))) { G.rotorMsgT = 1.5;
    if (broke) { radio(broke); sfx('alarm', .9); G.shake += 1.2; } else { radio('Hélice danificada! (' + Math.round(v.rotorHp * 100) + '%)'); sfx('alarm', .5); } }
}
// Pás quebradas, em estágios conforme a hélice perde vida: abaixo de 66% uma pá perde 1/3; abaixo de 40% ela fica pela metade
// ou uma 2ª pá, vizinha (a 90°), perde 1/3; abaixo de 18% duas pás vizinhas ficam pela metade. O pedaço que solta voa longe.
// Pesquisa (pesquisas/contato-hostil-helice-danificada.md): a sustentação de cada pá cresce com o quadrado da velocidade, então o
// terço de fora faz ~70% da força dela (∝ r³); o desequilíbrio de massa/aerodinâmica gera vibração 1 vez por volta (1/rev), que
// sacode rolagem e arfagem por igual, tira a autoridade do cíclico e faz o empuxo "passear"; o torque desigual faz o nariz escapar.
const BLADE_STAGES = [.66, .4, .18];
function bladeBreak(v) {
  if (!AIR_SHAPE[v.kind] || !AIR_SHAPE[v.kind].rotor) return null;
  const cut = v.bladeCut || (v.bladeCut = [1, 1, 1, 1]), n = cut.length, want = BLADE_STAGES.filter(s => (v.rotorHp ?? 1) < s).length;
  let msg = null;
  while ((v.bladeStage || 0) < want) {
    const st = v.bladeStage = (v.bladeStage || 0) + 1, i = cut.findIndex(f => f < 1);
    if (i < 0) { bladeCutTo(v, Math.floor(Math.random() * n), 2 / 3); msg = 'Uma pá da hélice quebrou! O helicóptero vibra, afunda e foge do controle.'; continue; }
    const j = cut.findIndex((f, k) => k !== i && f < 1), nb = (i + (Math.random() < .5 ? 1 : n - 1)) % n; // a vizinha: desequilíbrio maior
    if (st === 2) { if (Math.random() < .5) bladeCutTo(v, i, .5); else bladeCutTo(v, nb, 2 / 3); }
    else { bladeCutTo(v, i, .5); bladeCutTo(v, j >= 0 ? j : nb, .5); }
    msg = 'Mais uma pá quebrada! O helicóptero está quase sem controle — pouse!';
  }
  return msg;
}
function bladeCutTo(v, i, f) {
  const cut = v.bladeCut, f0 = cut[i]; if (f0 <= f) return; cut[i] = f;
  const b = v.m && v.m.blades && v.m.blades[i]; if (!b) return; // modelo externo (.glb): só a física
  b.scale.z = f; b.position.z = BLADE_L * f / 2;
  let tip = b.userData.tip; // ponta lascada na quebra: lascas de metal claro tortas (lê como pá QUEBRADA, não só curta)
  if (!tip) { tip = b.userData.tip = new THREE.Group(); b.parent.add(tip);
    const s1 = rbox(.24, .07, .5, .02, M.metal, -.13, 0, .18), s2 = rbox(.2, .06, .32, .02, M.metal, .14, .01, .12), s3 = rbox(.52, .05, .12, .02, M.metal, 0, -.01, 0);
    s1.rotation.y = .35; s2.rotation.y = -.5; tip.add(s1, s2, s3); }
  tip.position.z = BLADE_L * f;
  v.m.g.updateMatrixWorld(true);
  const pv = b.parent, P = pv.localToWorld(V3(0, 0, BLADE_L * (f + f0) / 2)), out = pv.localToWorld(V3(0, 0, 1)).sub(pv.localToWorld(V3(0, 0, 0))).normalize();
  const pc = rbox(.55, .08, BLADE_L * (f0 - f), .04, M.dark, 0, 0, 0); pc.position.copy(P); b.getWorldQuaternion(pc.quaternion); world.add(pc);
  const vel = out.multiplyScalar(rand(22, 34)).add(V3(rand(-4, 4), rand(4, 10), rand(-4, 4))).add(v.vel || V3()), w = V3(rand(-15, 15), rand(-25, 25), rand(-15, 15));
  fx.push({ t: 0, dur: 3.5, update(k, dt2) { const d = dt2 || 1 / 60; vel.y -= 20 * d; pc.position.addScaledVector(vel, d); pc.rotation.x += w.x * d; pc.rotation.y += w.y * d; pc.rotation.z += w.z * d;
      const gy = heightAt(pc.position.x, pc.position.z); if (pc.position.y < gy + .1) { pc.position.y = gy + .1; vel.multiplyScalar(.3); vel.y = Math.abs(vel.y) * .3; w.multiplyScalar(.5); } },
    end() { world.remove(pc); pc.geometry.dispose(); } });
  for (let k = 0; k < 22; k++) FIRE.spawn(P.x, P.y, P.z, rand(-12, 12), rand(-2, 10), rand(-12, 12), rand(.2, .5), .3, .08, 7, 5, 2, 3, 1, .2, 1, 0, 14);
  sfx('crash', .7, P.clone());
}
// sustentação e desequilíbrio do rotor pelas pás: cada pá sustenta ∝ (fração que sobrou)³; o desequilíbrio é a soma vetorial
// do que falta em cada pá (duas pás vizinhas quebradas desequilibram muito; opostas se compensam em parte)
const _bs0 = { lift: 1, imb: 0 }, _bs = { lift: 1, imb: 0 };
function bladeState(v) {
  const c = v.bladeCut; if (!c) return _bs0;
  let s = 0, x = 0, z = 0; for (let i = 0; i < c.length; i++) { const f3 = c[i] * c[i] * c[i], a = i / c.length * TAU; s += f3; x += Math.cos(a) * (1 - f3); z += Math.sin(a) * (1 - f3); }
  _bs.lift = s / c.length; _bs.imb = Math.hypot(x, z); return _bs;
}
function rotorLost(v, at, why) {
  if (v.rotorDead) return; v.rotorDead = true; v.rotorHp = 0;
  const msg = why === 'chão' ? 'A hélice tocou o chão' : why === 'prédio' ? 'A hélice bateu num prédio' : why === 'cauda' ? 'O rotor de cauda bateu no chão' : 'A hélice se despedaçou';
  if (v === player) { radio(msg + '! O helicóptero não voa mais.'); sfx('alarm', 1); G.crashFail = msg + ': o helicóptero não voa mais.'; G.shake += 3; }
  const P = at || V3().copy(v.pos);
  explode(P, 1.3, { debris: true }); sfx('crash', 1.5, P.clone());
  flingBlades(v, P);
}
function flingBlades(v, P) { // as pás voam longe e o rotor fica parado, só o mastro
  if (!v.m.rotor || v.bladesGone) return; v.bladesGone = true;
  for (const c of v.m.rotor.children) if (c.geometry && c.geometry.type !== 'CylinderGeometry') c.visible = false;
  if (v.m.blades) for (const b of v.m.blades) { b.visible = false; if (b.userData.tip) b.userData.tip.visible = false; }
  for (let i = 0; i < 4; i++) { const bl = rbox(.5, .08, rand(3, 5.5), .04, M.dark, 0, 0, 0); bl.position.copy(P); world.add(bl);
    const vel = V3(rand(-1, 1), rand(.3, 1), rand(-1, 1)).normalize().multiplyScalar(rand(14, 30)), w = V3(rand(-12, 12), rand(-12, 12), rand(-12, 12));
    fx.push({ t: 0, dur: 3, update(k, dt2) { const d = dt2 || 1 / 60; vel.y -= 20 * d; bl.position.addScaledVector(vel, d); bl.rotation.x += w.x * d; bl.rotation.y += w.y * d; bl.rotation.z += w.z * d;
        const gy = heightAt(bl.position.x, bl.position.z); if (bl.position.y < gy + .1) { bl.position.y = gy + .1; vel.multiplyScalar(.3); vel.y = Math.abs(vel.y) * .3; w.multiplyScalar(.5); } }, end() { world.remove(bl); } }); }
}
function crashAircraft(v, why) {
  if (v === player) G.crashFail = why;
  explode(v.pos, 3.2, { debris: true, hurt: true }); fireball(v.pos, 2.4, '#ff8a3a');
  hurtAircraft(v, v.hp + v.maxHp + 1);
}
// Aeronave abatida SEMPRE cai (13/12): sem sustentação, gira cada vez mais (sem o rotor de cauda), embica e despenca soltando
// fumaça e fogo (updateVehDamage). No chão: explosão, pás em pedaços e a onda de energia roxa com poeira do tiro 1 do Mamute.
// Vale para o seu helicóptero e para o do apoio (e para as outras aeronaves). Antes a carcaça ficava parada no ar.
function airShape(v) { return AIR_SHAPE[v.kind] || (v.cls === 'heli' ? AIR_SHAPE.heli : null); }
function startWreckFall(v) {
  const S = airShape(v); if (!S || v.flooded) return;
  const sg = () => Math.random() < .5 ? -1 : 1;
  v.wreckFall = { t: 0, y0: v.pos.y, spin: sg() * rand(.6, 1.2), rx: sg() * rand(.25, .6), rz: sg() * rand(.3, .8) };
  v.vel.y = Math.min(v.vel.y, 2);
}
function updateWrecks(dt) {
  for (const v of vehicles) {
    const W = v.wreckFall; if (!W || v.alive) continue;
    W.t += dt;
    const S = airShape(v), rest = S.rest ?? (S.rest = -Math.min(...S.hull.map(p => p[1]))); // altura do casco ao chão
    v.vel.y -= 11 * dt; v.vel.x *= 1 - .35 * dt; v.vel.z *= 1 - .35 * dt;
    v.pos.addScaledVector(v.vel, dt);
    W.spin = clamp(W.spin + Math.sign(W.spin) * 1.4 * dt, -3, 3); v.yaw += W.spin * dt;
    const g = v.group; g.rotation.order = 'YXZ'; g.rotation.y = v.yaw;
    g.rotation.x = lerp(g.rotation.x, W.rx, Math.min(1, dt * 1.5)); g.rotation.z = lerp(g.rotation.z, W.rz, Math.min(1, dt * 1.5));
    if (v.m.rotor && !v.bladesGone) v.m.rotor.rotation.y += dt * 30 * Math.max(0, 1 - W.t / 2.5); // o rotor perde o giro
    const gy = heightAt(v.pos.x, v.pos.z), gs = Math.max(gy, region.water);
    if (v.pos.y > gs + rest && W.t < 15) continue;
    // bateu no chão
    v.pos.y = gs + rest; v.vel.set(0, 0, 0); v.wreckFall = null;
    const at = V3(v.pos.x, gs + .5, v.pos.z), near = camDist(at) < 150;
    if (W.y0 - v.pos.y > 3) { explode(at, 3.2, { debris: true }); fireball(at, 2.4, '#ff8a3a'); sfx('crash', 1.5, at.clone()); } // já no chão: a explosão foi a da morte
    blastFlash(at, gy, gs, near ? 1.2 : .25);
    flingBlades(v, at.clone().setY(v.pos.y + 2));
    g.rotation.x = clamp(W.rx, -.3, .3); g.rotation.z = clamp(W.rz, -.45, .45); // fica deitado torto
    if (W.onLand) W.onLand();
  }
}
// frente e lados com o dobro da velocidade (e da aceleração/freio) de antes, para dar para desviar dos tiros (13/12)
const HELI = { step: 8, minAgl: 6, maxAgl: 150, climb: 30, sink: 20, fwd: 80, back: 18, side: 50, acc: 32, brake: 40, boost: 1.4,
  yawMax: 110 * DEG, yawMaxEasy: 160 * DEG, dead: 1.5 * DEG, gunYaw: 45 * DEG };
const TANK = { hullRate: 60 * DEG, hullRateClassic: 50 * DEG, revAng: 110 * DEG, turretRate: 70 * DEG, cannonRate: 35 * DEG, rwsRate: 70 * DEG, fwd: 21, back: 9 };
const AA = { yawRate: 150 * DEG, pitchRate: 100 * DEG, heatMax: 6, cool: 2 };
function heliGround(v) { return Math.max(heightAt(v.pos.x, v.pos.z), region.water) + 2.0; }
// segue um ângulo com ganho k, taxa máxima e zona morta (não treme perto do alvo)
function followAngle(cur, tgt, k, maxRate, dead, dt) {
  let err = angDiff(tgt, cur);
  if (Math.abs(err) < dead) return cur;
  err -= Math.sign(err) * dead;
  return cur + clamp(err * k, -maxRate, maxRate) * dt;
}
const chase = (cur, tgt, rate, dt) => cur + clamp(tgt - cur, -rate * dt, rate * dt);
// rumo/elevação de 'from' até 'to'
function anglesTo(from, to) { const dx = to.x - from.x, dy = to.y - from.y, dzz = to.z - from.z; return [Math.atan2(dx, dzz), Math.atan2(dy, Math.hypot(dx, dzz))]; }
// ponto de interceptação (antecipação) de um alvo para um projétil de velocidade spd saindo de 'from'
function leadPoint(e, from, spd, shooterVel, out) {
  out.copy(e.pos); if (!(spd > 0)) return out; // laser (velocidade 0 = instantâneo): mira direto no alvo
  for (let i = 0; i < 3; i++) { const t = out.distanceTo(from) / spd; out.copy(e.pos).addScaledVector(e.vel, t); if (shooterVel) out.addScaledVector(shooterVel, -t); }
  return out;
}
const m4 = new THREE.Matrix4(), qTmp = new THREE.Quaternion();
// ============================================================ piloto automático de teste
// joga usando os MESMOS controles do jogador: gira a mira (aimYaw/aimPitch), aperta teclas e botões do mouse.
const BOT = { t: 0, burst: 0, tgt: null, retarget: 0 };
const _bp = new THREE.Vector3();
const _bl = V3();
const _bd = new THREE.Vector3(), _bd2 = new THREE.Vector3(), _upB = new THREE.Vector3(0, 1, 0);
// "canhão de luz" da IA: um feixe fino de cada unidade com IA até o alvo que ela está perseguindo
const AIB_MAT = new THREE.MeshBasicMaterial({ color: '#ffcf70', transparent: true, opacity: .4, blending: THREE.AdditiveBlending, depthWrite: false });
const AIB = [];
function updateAiBeams() {
  let n = 0; const on = AIM.on && G.state === 'play';
  const put = (from, to) => { const b = AIB[n] || (AIB[n] = new THREE.Mesh(LASER_GEO, AIB_MAT)); if (!b.parent) scene.add(b); b.visible = true; b.position.copy(from); b.lookAt(to); b.scale.set(1, 1, from.distanceTo(to)); n++; };
  if (on) {
    if (G.bot && player && player.alive && BOT.tgt && BOT.tgt.alive) put(_ab1.copy(player.pos).setY(player.pos.y + player.def.cam.pivot), BOT.tgt.pos);
    for (const v of aiVehicles()) if (v.sup && v.sup.tgt && v.sup.tgt.alive) put(_ab1.copy(v.pos).setY(v.pos.y + v.def.cam.pivot), v.sup.tgt.pos);
  }
  for (let i = n; i < AIB.length; i++) AIB[i].visible = false;
}
const _ab1 = new THREE.Vector3();
function botStep(dt) {
  const v = player; if (!v || !v.alive || G.state !== 'play' || G.paused) return;
  mouse.inside = false; BOT.t += dt; BOT.retarget -= dt;
  for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'PageUp', 'PageDown']) keys[k] = false;
  const st = AIM.style ? styleOf(v.cls) : null; // Modo IA imitando o jogador (P092)
  const w0 = v.def.weapons[0], range = st && st.range ? clamp(st.range * 1.2, 150, 1000) : v.cls === 'turret' ? 900 : 650;
  // alvo: drone mergulhando > mais perto da base/do jogador
  if (BOT.retarget <= 0 || !BOT.tgt || !BOT.tgt.alive || BOT.tgt.dying) {
    BOT.retarget = .5; let best = null, bs = 1e9;
    for (const e of enemies) {
      if (!e.alive || e.dying || !e.hostile) continue;
      const d = e.pos.distanceTo(v.pos); if (d > 1200) continue;
      let s = d; if (e.kind === 'drone' && e.diving) s *= .3; if (e.kind === 'dropship') s *= shieldOn() ? 2.5 : .6;
      else if (shieldOn() && (e.kind === 'fighter' || e.kind === 'bomber')) s *= .7;
      if (s < bs) { bs = s; best = e; }
    }
    BOT.tgt = best;
  }
  const e = BOT.tgt, reach = curReach();
  let aimAt = null, fight = false;
  if (e) { const d = e.pos.distanceTo(v.pos); fight = d < range || !reach; if (fight) aimAt = leadPoint(e, v.pos, w0.kind === 'laser' || w0.kind === 'bolt' ? 1e6 : (w0.speed || 400), v.vel, _bl); }
  // movimento: rota de marcadores quando não há luta perto
  if (reach && v.cls !== 'turret') {
    const p = reachPoint(reach), dist = Math.hypot(p.x - v.pos.x, p.z - v.pos.z);
    if (!fight || dist < 60) {
      if (!aimAt) aimAt = _bl.copy(p).setY(v.cls === 'heli' ? p.y : v.pos.y + 2);
      keys.KeyW = true;
      if (v.cls === 'heli') { v.altT = clamp(p.y - heliGround(v), HELI.minAgl, HELI.maxAgl); }
    }
  } else if (v.cls === 'heli') {
    // em combate o heli não fica parado: sobe para 45 m e faz "strafe" de um lado para o outro
    v.altT = st && st.alt ? clamp(st.alt, 15, 90) : 45; if (fight) keys[(BOT.t % 6) < 3 ? 'KeyA' : 'KeyD'] = true;
    if (v.hp < v.maxHp * .35 && PADS.heli) { const pd = V3(PADS.heli[0], 0, PADS.heli[1]); if (Math.hypot(pd.x - v.pos.x, pd.z - v.pos.z) > 8) { keys.KeyW = true; aimAt = _bl.set(pd.x, v.pos.y - 6, pd.z); fight = false; } else v.altT = 0; } // volta para reparar
  }
  if (fight && st && (st.strafe || 0) > .35 && v.cls === 'tank' && !keys.KeyW) keys[(BOT.t % 5) < 2.5 ? 'KeyA' : 'KeyD'] = true; // você anda atirando: a IA também
  // desvio: tiro inimigo vindo na direção do veículo → passo para o lado oposto por 0,5 s
  if (v.cls !== 'turret') {
    BOT.dodgeT = Math.max(0, (BOT.dodgeT || 0) - dt);
    if (BOT.dodgeT <= 0) for (const p of projectiles) {
      if (p.owner !== 'e' || !p.alive) continue;
      const rel = _bd.copy(v.pos).sub(p.pos), sp2 = p.vel.lengthSq(); if (sp2 < 1) continue;
      const tca = rel.dot(p.vel) / sp2; if (tca < 0 || tca > 1.6) continue;
      const cp = _bd2.copy(p.pos).addScaledVector(p.vel, tca); if (cp.distanceTo(v.pos) > v.radius + 5) continue;
      const side = _bd.copy(p.vel).cross(_upB).dot(_bd2.set(Math.cos(v.aimYaw), 0, -Math.sin(v.aimYaw)));
      BOT.dodgeK = side > 0 ? 'KeyA' : 'KeyD'; BOT.dodgeT = .5; break;
    }
    if (BOT.dodgeT > 0 && BOT.dodgeK) keys[BOT.dodgeK] = true;
  }
  if (!aimAt) { mouse.b0 = mouse.b2 = false; return; }
  // o cursor (a cruz) desliza até o inimigo na tela, como uma mão no mouse (~1600 px/s)
  if (cursorMode()) {
    _bp.copy(aimAt).project(camera);
    if (_bp.z < 1) {
      const tx = clamp((_bp.x * .5 + .5) * innerWidth, 20, innerWidth - 20), ty2 = clamp((.5 - _bp.y * .5) * innerHeight, 20, innerHeight - 20);
      const dx = tx - mouse.x, dy = ty2 - mouse.y, dd = Math.hypot(dx, dy), mv = Math.min(dd, 1600 * dt);
      if (dd > .5) { mouse.x += dx / dd * mv; mouse.y += dy / dd * mv; }
    }
  }
  // gira a mira com velocidade limitada (como uma mão no mouse: até 220°/s)
  const [ty, tp] = anglesTo(camera.position, aimAt), mx = (st && st.aim ? clamp(st.aim, 60, 400) : 220) * DEG * dt;
  v.aimYaw += clamp(angDiff(ty, v.aimYaw), -mx, mx); v.aimPitch += clamp(tp - v.aimPitch, -mx, mx);
  const err = Math.abs(angDiff(ty, v.aimYaw)) + Math.abs(tp - v.aimPitch);
  // tiro primário em rajadas (respeita o superaquecimento da torreta)
  const bOn = st && st.burst ? clamp(st.burst, .15, 3) : 1.2, bOff = st && st.pause !== undefined ? clamp(st.pause, .1, 2) : .4;
  BOT.burst = (BOT.burst + dt) % (bOn + bOff);
  const hot = v.cls === 'turret' && (v.heat || 0) > AA.heatMax * .75;
  const w0b = v.def.weapons[0], nukeNear = w0b.kind === 'blast' && e && nearBase(e.pos, (w0b.blastR || 36) + 4); // Mamute: não detona em cima da base
  mouse.b0 = !!(fight && e && err < 4 * DEG && BOT.burst < bOn && !hot && !nukeNear);
  // mísseis: segura até TRAVAR e solta (alvos grandes ou longe)
  const want = fight && e && (e.kind === 'bomber' || e.kind === 'dropship' || e.kind === 'fighter' || e.pos.distanceTo(v.pos) > (st && st.msl ? clamp(st.msl * .9, 60, 900) : 300));
  if (want && !G.locked && err < 6 * DEG) mouse.b2 = true; else if (G.locked && mouse.b2) mouse.b2 = false; else if (!want) mouse.b2 = false;
  // disco: a onda de choque fere a própria base — só longe dos prédios e com 2+ inimigos dentro do raio
  if (v.kind === 'saucer') {
    const w2 = v.def.weapons[2], R0 = (w2 && w2.radius) || 75; let ne = 0;
    const nearB = buildings.some(b => b.alive && tmB(b) === 'A' && Math.hypot(b.pos.x - v.pos.x, b.pos.z - v.pos.z) < R0 + b.radius + 10);
    for (const q of enemies) if (q.alive && !q.dying && q.hostile && q.pos.distanceTo(v.pos) < R0) ne++;
    BOT.nova = !nearB && ne >= 2; // onda de choque (tecla R); o botão direito agora é o raio
  }
}
// ============================================================ MODO IA (testes): botão na tela de jogo
// Liga a IA pilotando o seu veículo + todos os outros veículos da fase. "Meta de abates" escolhe quantos % dos inimigos
// a IA mata (10% = segura o fogo e deixa o resto para você; 100% = caçadora rápida, alcance e reflexos acima do humano).
const AIM = Object.assign({ on: false, target: 1, pilot: true, speed: 1, style: true }, store.get('ch_aimode', {}), { on: false });
function saveAim() { store.set('ch_aimode', { target: AIM.target, pilot: AIM.pilot, speed: AIM.speed, style: AIM.style }); }
// ESTILO DO JOGADOR (P092): o jogo anota como VOCÊ joga — só dentro do jogo, a partir dos comandos que ele já lê
// (nada fora da página) — e o Modo IA pode imitar: distância de combate, rajadas, velocidade da mira, distância do míssil,
// altura do helicóptero em combate e se anda enquanto atira. Fica no navegador (ch_estilo) e pode ser baixado em JSON.
const STYLE = { key: 'ch_estilo', d: null, dirty: false, saveT: 5, cur: { fireT: 0, gapT: 9, win: 0, winMax: 0, sampT: 0, ay: 0, ap: 0 } }, _sty = V3();
function styleData() { return STYLE.d ||= store.get(STYLE.key, {}) || {}; }
function styleOf(cls) { const s = styleData()[cls]; return s && s.n >= 20 ? s : null; } // só imita com 20+ amostras de combate
function styleAdd(cls, f, x) { // média corrida: as primeiras ~30 amostras contam por igual, depois pesa mais o jogo recente
  const s = styleData()[cls] ||= { n: 0 }; s[f + 'N'] = (s[f + 'N'] || 0) + 1;
  const a = Math.max(1 / s[f + 'N'], .03); s[f] = s[f] === undefined ? x : s[f] + (x - s[f]) * a;
  if (f === 'range') s.n++; STYLE.dirty = true;
}
function styleSave() { if (STYLE.dirty) { store.set(STYLE.key, styleData()); STYLE.dirty = false; } }
addEventListener('pagehide', () => { styleSave(); wearSave(); });
function styleTarget(v) { // alvo travado/selecionado, ou o inimigo mais alinhado com a mira (até 12°)
  if (G.lock && G.lock.alive && !G.lock.dying) return G.lock;
  if (G.sel && G.sel.alive && !G.sel.dying) return G.sel;
  let best = null, ba = 12 * DEG;
  for (const e of enemies) { if (!e.alive || e.dying || !e.hostile) continue; const a = _sty.copy(e.pos).sub(camera.position).normalize().angleTo(G.camDir); if (a < ba) { ba = a; best = e; } }
  return best;
}
function styleStep(dt) {
  const v = player; if (!v || !v.alive || G.bot || G.state !== 'play' || G.paused || !G.camDir) return;
  const c = STYLE.cur, cls = v.cls, firing = fire0();
  // velocidade da mira: o maior giro de cada janela de 0,5 s, só com inimigo a menos de 1,2 km
  const da = Math.abs(angDiff(v.aimYaw, c.ay)) + Math.abs(v.aimPitch - c.ap); c.ay = v.aimYaw; c.ap = v.aimPitch;
  c.winMax = Math.max(c.winMax, da / Math.max(dt, 1e-3)); c.win += dt;
  if (c.win >= .5) { if (c.winMax > 10 * DEG && c.winMax < 900 * DEG && enemies.some(e => e.alive && e.hostile && !e.dying && e.pos.distanceTo(v.pos) < 1200)) styleAdd(cls, 'aim', c.winMax / DEG); c.win = 0; c.winMax = 0; }
  if (firing) {
    if (c.fireT === 0 && c.gapT < 3) styleAdd(cls, 'pause', c.gapT);
    c.fireT += dt; c.gapT = 0; c.sampT -= dt;
    if (c.sampT <= 0) { c.sampT = .25;
      const t = styleTarget(v); if (t) styleAdd(cls, 'range', t.pos.distanceTo(v.pos));
      if (cls !== 'turret') styleAdd(cls, 'strafe', keys.KeyA || keys.KeyD || keys.KeyW || keys.KeyS || keys.ArrowUp || keys.ArrowDown ? 1 : 0);
      if (cls === 'heli') styleAdd(cls, 'alt', v.pos.y - heliGround(v)); }
  } else { if (c.fireT > .05) styleAdd(cls, 'burst', Math.min(c.fireT, 4)); c.fireT = 0; c.gapT += dt; }
  if ((STYLE.saveT -= dt) <= 0) { STYLE.saveT = 5; styleSave(); }
}
function styleText(cls) {
  const s = styleData()[cls]; if (!s || !(s.n >= 20)) return 'Ainda aprendendo com você neste veículo (' + ((s && s.n) || 0) + '/20 amostras de combate).';
  const f = (x, d = 0) => x === undefined ? '—' : x.toFixed(d).replace('.', ',');
  return 'Seu estilo: combate a ~' + f(s.range) + ' m · rajada ' + f(s.burst, 1) + ' s, pausa ' + f(s.pause, 1) + ' s · mira até ' + f(s.aim) + '°/s'
    + (s.msl !== undefined ? ' · míssil a ~' + f(s.msl) + ' m' : '') + (s.alt !== undefined ? ' · altura ' + f(s.alt) + ' m' : '') + (cls !== 'turret' ? ' · anda atirando ' + Math.round((s.strafe || 0) * 100) + '%' : '');
}
function styleDownload() {
  styleSave(); const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(styleData(), null, 2)], { type: 'application/json' }));
  a.download = 'contato-hostil-estilo.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
// DIFICULDADE = quanto os auxiliares (IA) matam sozinhos + habilidade dos inimigos (as duas configuráveis)
const DIFF = Object.assign({ ally: .5, enemy: 1 }, store.get('ch_diff') || {});
function saveDiff() { store.set('ch_diff', { ally: DIFF.ally, enemy: DIFF.enemy }); }
function diffName() { // nota: menos ajuda dos aliados e inimigos melhores = mais difícil
  const x = (1 - DIFF.ally) * .5 + (DIFF.enemy - .5) / 1.1 * .5;
  return x < .3 ? 'Recruta' : x < .45 ? 'Soldado' : x < .6 ? 'Veterano' : x < .75 ? 'Elite' : 'Pesadelo';
}
function renderDiff() { // tela da campanha e opções do Esc (pausa): os mesmos dois ajustes
  const a = Math.round(DIFF.ally * 100), en = Math.round(DIFF.enemy * 100);
  const enTxt = en + '%' + (DIFF.enemy < .8 ? ' (lentos e imprecisos)' : DIFF.enemy > 1.2 ? ' (rápidos e certeiros)' : ' (normal)');
  for (const [r, v] of [['diffAlly', 'diffAllyV'], ['pAlly', 'pAllyV']]) if ($(r)) { $(r).value = a; $(v).textContent = a + '% dos inimigos'; }
  for (const [r, v] of [['diffEnemy', 'diffEnemyV'], ['pEnemy', 'pEnemyV']]) if ($(r)) { $(r).value = en; $(v).textContent = enTxt; }
  if ($('diffLbl')) $('diffLbl').textContent = '· ' + diffName();
  if ($('pDiffLbl')) $('pDiffLbl').textContent = diffName();
}
addEventListener('input', e => {
  const id = e.target.id;
  if (id === 'diffAlly' || id === 'pAlly') DIFF.ally = +e.target.value / 100;
  else if (id === 'diffEnemy' || id === 'pEnemy') DIFF.enemy = +e.target.value / 100; else return;
  saveDiff(); renderDiff();
});
// ---- opções do Esc (pausa): volume, mouse e estrelas — valem na hora e ficam salvas
function renderOpts() {
  if (!$('volR')) return;
  const v = Math.round(SOM.vol * 100); $('volR').value = v; $('volV').textContent = v ? v + '%' : 'mudo';
  $('sensR').value = Math.round(S.sens * 10000); $('sensV').textContent = Math.round(S.sens / .0022 * 100) + '%';
  $('invY').checked = !!S.invertY; $('flaresChk').checked = S.flares !== false;
}
let _volBeep = 0;
addEventListener('input', e => {
  const id = e.target.id;
  if (id === 'volR') { setVolume(+e.target.value / 100); renderOpts(); const t = performance.now(); if (t - _volBeep > 140) { _volBeep = t; sfx('beep', .6); } } // bipe curto: ouve o volume novo
  else if (id === 'sensR') { S.sens = +e.target.value / 10000; store.set('ch_gfx8', S); renderOpts(); try { refreshGui(); } catch (err) { } }
});
addEventListener('change', e => {
  const id = e.target.id; if (id !== 'invY' && id !== 'flaresChk') return;
  if (id === 'invY') S.invertY = e.target.checked; else S.flares = e.target.checked;
  store.set('ch_gfx8', S); renderOpts(); try { refreshGui(); } catch (err) { }
});
setTimeout(renderDiff, 0);
// auxiliares seguram o tiro quando já passaram da meta (a não ser que a base esteja em perigo)
function allyHold(e) { // nunca segura o tiro contra quem ameaça a base (threatensBase), nem com a base abaixo de 60%
  if (AIM.on || G.kills < 4 || baseIntegrity() < .6) return false;
  if (e && (e.mxDef || e.task)) return false; // missões 10+: defensores e quem ataca o comboio
  if (e && threatensBase(e)) return false; // defesa da base vem antes da meta de abates
  return (G.supKills || 0) / G.kills > allyCap() + .04;
}
// apoio ajuda, não termina a missão: no máximo ~30% dos abates no padrão (60% do ajuste 'aliados')
function allyCap() { return DIFF.ally * .6; }
function aiShare() { const k = G.kills || 0; return k ? ((G.supKills || 0) + (G.botKills || 0)) / k : 0; }
function aiHold() { return AIM.on && G.kills >= 3 && aiShare() > AIM.target + .03; }
function setAiMode(on) {
  if (on && NET.on) return;
  AIM.on = !!on; setBot(AIM.on && AIM.pilot);
  for (const v of vehicles) if (v.sup) v.sup.skill = AIM.on ? .4 + AIM.target * 1.6 : playerLevel(v.kind);
  radio(AIM.on ? 'MODO IA ligado: meta ' + Math.round(AIM.target * 100) + '% dos inimigos.' : 'Modo IA desligado.'); renderAiPanel();
}
function aiPanelEl() {
  let el = $('aiPanel'); if (el) return el;
  el = document.createElement('div'); el.id = 'aiPanel';
  el.style.cssText = 'position:fixed;right:10px;top:132px;z-index:7;font:12px system-ui;color:#dff;background:#071418d9;border:1px solid #3a6a70;border-radius:6px;padding:6px 8px;min-width:150px;user-select:none';
  document.body.appendChild(el);
  ['mousedown', 'mouseup', 'click', 'wheel'].forEach(ev => el.addEventListener(ev, e => e.stopPropagation()));
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-ai]'); if (!b) return; const a = b.dataset.ai;
    if (a === 'toggle') setAiMode(!AIM.on);
    if (a === 'pilot') { AIM.pilot = !AIM.pilot; if (AIM.on) setBot(AIM.pilot); saveAim(); }
    if (a === 'style') { AIM.style = !AIM.style; saveAim(); radio(AIM.style ? 'Modo IA imita o seu jeito de jogar (o que o jogo aprendeu com você).' : 'Modo IA no estilo padrão.'); }
    if (a === 'styleDl') styleDownload();
    if (a.startsWith('sp')) { AIM.speed = +a.slice(2); saveAim(); }
    if (a === 'open') G.aiOpen = !G.aiOpen;
    renderAiPanel();
  });
  el.addEventListener('input', e => { if (e.target.id === 'aiTgt') { AIM.target = +e.target.value / 100; saveAim(); for (const v of vehicles) if (v.sup && AIM.on) v.sup.skill = .4 + AIM.target * 1.6; renderAiPanel(true); } });
  return el;
}
function renderAiPanel(onlyStats) {
  const el = aiPanelEl(); const show = G.state === 'play' && !NET.on;
  el.style.display = show ? 'block' : 'none'; if (!show) return;
  const k = G.kills || 0, sup = G.supKills || 0, bot = G.botKills || 0, you = Math.max(0, k - sup - bot), left = enemies.filter(e => e.alive && e.hostile && !e.dying).length;
  const pc = n => k ? Math.round(n / k * 100) + '%' : '—';
  const stats = `<div id="aiStats" style="font-size:11px;margin-top:4px;line-height:1.45">IA matou <b style="color:#6fe">${pc(sup + bot)}</b> (${sup + bot}/${k})<br>apoio ${pc(sup)} · piloto IA ${pc(bot)} · você ${pc(you)}<br>inimigos vivos: ${left}${aiHold() ? '<br><span style="color:#fc4">segurando o fogo (meta atingida)</span>' : ''}</div>`;
  if (onlyStats && $('aiStats')) { $('aiStats').outerHTML = stats; $('aiTgtV').textContent = Math.round(AIM.target * 100) + '%'; return; }
  const btn = (a, txt, on) => `<span data-ai="${a}" style="cursor:pointer;display:inline-block;padding:2px 6px;margin:2px 2px 0 0;border:1px solid ${on ? '#6fe' : '#3a6a70'};border-radius:4px;background:${on ? '#0b3a2a' : 'transparent'}">${txt}</span>`;
  el.innerHTML = `<div>${btn('toggle', AIM.on ? '🤖 MODO IA: LIGADO' : '🤖 Modo IA', AIM.on)}${btn('open', G.aiOpen ? '▲' : '▼', false)}</div>` + (G.aiOpen || AIM.on ? `
    <div style="margin-top:5px">Meta de abates da IA: <b id="aiTgtV">${Math.round(AIM.target * 100)}%</b><br><input id="aiTgt" type="range" min="10" max="100" step="5" value="${Math.round(AIM.target * 100)}" style="width:140px"></div>
    <div>${btn('pilot', 'IA pilota meu veículo', AIM.pilot)}</div>
    <div>${btn('style', 'Imitar meu estilo', AIM.style)}${btn('styleDl', '⬇ JSON', false)}</div>
    <div style="font-size:10.5px;line-height:1.35;max-width:230px;color:#bde;margin-top:2px">${player ? styleText(player.cls) : ''}</div>
    <div>Velocidade: ${btn('sp1', '1×', AIM.speed === 1)}${btn('sp2', '2×', AIM.speed === 2)}${btn('sp4', '4×', AIM.speed === 4)}</div>` + stats : '');
}
function setBot(on) {
  G.bot = !!on; if (!G.bot) { mouse.b0 = mouse.b2 = false; for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD']) keys[k] = false; }
  radio(G.bot ? 'Piloto automático de teste LIGADO (F8 desliga).' : 'Piloto automático desligado.');
}
function updatePlayer(dt) {
  updateWrecks(dt); updateSlides(dt); // aeronaves abatidas caindo; caixas e caminhões empurrados deslizando
  if (G.state === 'play') for (const av of aiVehicles()) if (!av.net) supportStep(av, dt);
  const v = player; if (!v || !v.alive) return;
  if (G.bot) botStep(dt); else styleStep(dt);
  if (!v.gunDir) v.gunDir = V3();
  if (v.turYaw === undefined) { v.turYaw = v.aimYaw; v.gunPitch = v.aimPitch; v.rwsPitch = v.aimPitch; }
  // as armas apontam para o PONTO da mira (sob o cursor), não só para onde a câmera olha
  const gp = _g.copy(v.pos); gp.y += v.def.cam.pivot;
  let [ptYaw, ptPitch] = G.aimPoint.lengthSq() > 0 && G.aimPoint.distanceTo(gp) > 4 ? anglesTo(gp, G.aimPoint) : [v.aimYaw, v.aimPitch];
  if (v.cls === 'turret') {
    // Torreta AA: mira quase direta (150°/s, 100°/s), com leve peso em giros grandes
    // na torreta as setas também miram (ela não anda)
    v.aimYaw += ((keys.ArrowLeft ? 1 : 0) - (keys.ArrowRight ? 1 : 0)) * 1.6 * dt;
    v.aimPitch += ((keys.ArrowUp ? 1 : 0) - (keys.ArrowDown ? 1 : 0)) * 1.2 * dt;
    v.aimPitch = clamp(v.aimPitch, -30 * DEG, 85 * DEG);
    const ys = easy() ? 1.25 : 1;
    v.turYaw = followAngle(v.turYaw, v.maint ?? ptYaw, 14, AA.yawRate * ys, 0, dt); // v.maint: posição de manutenção (técnico subindo)
    v.gunPitch = clamp(v.gunPitch + clamp((clamp(v.maint !== undefined ? 0 : ptPitch, -30 * DEG, 85 * DEG) - v.gunPitch) * 14, -AA.pitchRate * ys, AA.pitchRate * ys) * dt, -30 * DEG, 85 * DEG);
    v.m.yaw.rotation.y = v.turYaw; v.m.pitch.rotation.x = -v.gunPitch;
    v.vel.set(0, 0, 0);
    dirFrom(v.turYaw, v.gunPitch, v.gunDir);
  } else if (v.cls === 'tank') {
    const T = v.def.tune || TANK;
    v.aimPitch = clamp(v.aimPitch, -.25, 1.45); // mira livre: a metralhadora alcança qualquer altura
    const mv = readMove();
    let target = 0, f = mv.f;
    const yaw0 = v.yaw;
    const back = Math.max(T.back, T.fwd * .7); // marcha à ré: um pouco mais lenta que a frente (pedido do Thales, 13/12)
    if (easy()) {
      // T-B: as teclas apontam a direção em relação à câmera e o casco vira sozinho (60°/s).
      // W (e A/D) andam SEMPRE para a frente do casco: com a câmera para trás, ele dá meia-volta em vez de engatar a ré.
      // S é SEMPRE marcha à ré: recua com o nariz virado para onde a câmera olha. (Antes o lado do pedido decidia a marcha,
      // e com a câmera para trás o W virava ré e o S andava para a frente.)
      const cy = v.aimYaw, dx = Math.sin(cy) * mv.f - Math.cos(cy) * mv.s, dzz = Math.cos(cy) * mv.f + Math.sin(cy) * mv.s;
      const mag = Math.min(1, Math.hypot(dx, dzz));
      if (mag > .05) {
        const heading = Math.atan2(dx, dzz), reverse = mv.f < -.05;
        const d = angDiff(reverse ? heading + Math.PI : heading, v.yaw);
        v.yaw = followAngle(v.yaw, v.yaw + d, 3, T.hullRate, 3 * DEG, dt);
        const pivot = Math.abs(d) > 45 * DEG ? .35 : 1; // curva no lugar: anda devagar enquanto vira muito
        target = (reverse ? -back : T.fwd) * mag * pivot;
        f = reverse ? -1 : 1;
      } else f = 0;
    } else {
      // T-A (Clássico): W/S no eixo do casco, A/D giram o casco
      const tr = -mv.s;
      target = f > 0 ? T.fwd * f : f < 0 ? back * f : 0;
      v.yaw += tr * T.hullRateClassic * dt * (v.speed < -.5 ? -1 : 1);
    }
    if (v.air) v.yaw = yaw0 + angDiff(v.yaw, yaw0) * .35; // no ar as rodas não seguram: quase não vira
    const hb = keys.Space && T.drift && Math.abs(v.speed) > 6 && !v.air; // freio de mão do buggy: a traseira solta e o carro gira derrapando
    if (hb) v.yaw += angDiff(v.yaw, yaw0) * .55;
    if (keys.Space) target = 0; // freio de mão
    // ladeira pelo eixo do casco: subir custa velocidade, descer embala um pouco; acima de ~38° patina e escorrega de volta
    if (!T.hover) { const Lh = v.radius * .85, fx = Math.sin(v.yaw), fz = Math.cos(v.yaw), sd = Math.sign(target || v.speed || 1);
      const gr = (groundAt(v.pos.x + fx * Lh, v.pos.z + fz * Lh) - groundAt(v.pos.x - fx * Lh, v.pos.z - fz * Lh)) / (2 * Lh) * sd; v.grade = gr;
      const bf = v.kind === 'bigfoot'; // pneu gigante: sobe encosta mais inclinada e perde menos velocidade
      if (gr > (bf ? 1.15 : .78)) target = -sd * 1.5;
      else if (gr > 0) target *= bf ? Math.max(.4, 1 - gr * .7) : Math.max(.22, 1 - gr * 1.25);
      else target *= 1 + Math.min(.2, -gr * .6); }
    if (!v.air) { const sp0 = v.speed; v.speed = lerp(v.speed, target, Math.min(1, dt * (f && !keys.Space ? 1.4 : hb ? .7 : 2.5)));
      // subindo acelerado: perde velocidade só pelo peso (embalo), não de uma vez; rampa curta quase não freia
      if (f && !keys.Space && (v.grade || 0) > 0 && Math.abs(v.speed) < Math.abs(sp0)) { const drop = 9.8 * Math.sin(Math.atan(v.grade)) * dt * 1.1; v.speed = Math.sign(sp0) * Math.max(Math.abs(v.speed), Math.abs(sp0) - drop); }
    } else v.speed *= Math.pow(.97, dt); // no ar mantém o embalo
    let mvx = Math.sin(v.yaw) * v.speed, mvz = Math.cos(v.yaw) * v.speed;
    if (T.grip) { // aerodeslizador: pouca aderência, o veículo escorrega nas curvas
      v.slide ||= V3(); const kk = Math.min(1, T.grip * (hb ? .22 : 1) * dt); v.slide.x += (mvx - v.slide.x) * kk; v.slide.z += (mvz - v.slide.z) * kk; mvx = v.slide.x; mvz = v.slide.z;
      if (T.drift) { // derrapagem: a carroceria inclina para fora e as rodas de trás levantam poeira
        const rx = Math.cos(v.yaw), rz = -Math.sin(v.yaw), lat = v.slide.x * rx + v.slide.z * rz; v.drift = lat;
        v.lean = lerp(v.lean || 0, clamp(lat * .012, -.12, .12), Math.min(1, 6 * dt));
        if (Math.abs(lat) > 4 && !v.air && S.particles > 0 && Math.random() < .8) for (const sx of [-1, 1])
          SMOKE.spawn(v.pos.x - Math.sin(v.yaw) * 1.6 + rx * sx * 1.3, v.pos.y + .35, v.pos.z - Math.cos(v.yaw) * 1.6 + rz * sx * 1.3, rand(-1, 1) - mvx * .1, rand(.5, 1.6), rand(-1, 1) - mvz * .1, rand(.9, 1.7), .9, 4, .62, .55, .42, .7, .64, .52, .5, 1.2, -.3);
      }
    }
    const nx = v.pos.x + mvx * dt, nz = v.pos.z + mvz * dt;
    const ny = normalAt(nx, nz, _a).y;
    if (v.air || ny > (v.kind === 'bigfoot' ? .4 : .5) || heightAt(nx, nz) < heightAt(v.pos.x, v.pos.z)) { v.pos.x = nx; v.pos.z = nz; } else v.speed = 0; // paredão: para (sem trava-solta)
    collideBuildings(v.pos, 4.5, false, (b, n) => vehBuildingHit(v, b, n));
    vehBlock(v);
    // esteiras esmagam tudo: árvores viram lascas, props e cercas somem; pedras grandes seguram
    barrierBlock(v, 3.4, dt);
    if (Math.abs(v.speed) > .8 && !v.air) envQuery(v.pos.x, v.pos.z, 3.4, o => { if (o.solid || solidFor(v, o)) return;
      // caminhões e caixas amassam aos poucos na batida (dano pela velocidade e massa), em vez de sumirem de uma vez
      if (o.prop && (o.type === 'truck' || o.type === 'crate')) { if (!o.alive) return;
        if (bfOver(v, o) && Math.abs(v.speed) > 1.2) { if (Math.hypot(v.pos.x - o.x, v.pos.z - o.z) < o.r + 2.6) bigfootOver(v, o); return; } // Bigfoot passa por cima
        if (PUSH_POWER[v.kind] && !cargoLike(o)) { pushProp(v, o, dt); return; } // jipe empurra
        pushOut(v.pos, null, o, 2.6); if (o.cargo && Math.abs(v.speed) < 12) { v.speed *= .9; return; } hitEnv(o, (o.type === 'truck' ? 9 : 5) * Math.abs(v.speed) * Math.pow((v.def.mass || 9000) / 55000, .8) * (1 / 30), v.pos); v.speed *= .9; if (Math.random() < .2) sfx('hit', .5, v.pos); return; }
      destroyEnv(o, _d.copy(v.pos).addScaledVector(_b.set(Math.sin(v.yaw), 0, Math.cos(v.yaw)), -5), true); v.speed *= o.type === 'rock' ? (v.kind === 'bigfoot' ? .95 : .6) : o.type === 'tree' ? 1 - .06 * (o.s || 1) : .97; sfx(o.type === 'tree' ? 'tear' : 'hit', .5, v.pos); }); // árvore: certa resistência (freia mais a grande)
    const r = Math.hypot(v.pos.x, v.pos.z); if (r > 1000) { v.pos.x *= 1000 / r; v.pos.z *= 1000 / r; }
    // ruínas: o tanque sobe no entulho e vai derrubando o que sobrou das paredes
    let rub = -1e9;
    for (const b of buildings) if (!b.alive) { const d = Math.hypot(v.pos.x - b.pos.x, v.pos.z - b.pos.z); if (d < b.radius + 2) { rub = Math.max(rub, bY(b) + 1.6 * Math.sqrt(1 - Math.min(1, d / (b.radius + 2)))); if (Math.abs(v.speed) > 2) { damageBuilding(b, Math.abs(v.speed) * dt * 8, v.pos.clone()); v.speed *= 1 - dt * .5; } } }
    const tc = T.hover ? null : trackContact(v, _tcn); // esteiras: plano dos 4 cantos (não treme em pedrinhas, não afunda nem flutua)
    { const th = heightAt(v.pos.x, v.pos.z); // veículo de esteira não flutua: afunda até o leito e a água o estraga
      const gY = Math.max(tc ? Math.max(tc.y, th - .45) : th + .6 + Math.sin(G.time * 3) * .12, T.hover ? region.water + .5 : -1e9, rub);
      if (v.def.jumps) { // Bigfoot: sai do chão na borda da rampa ou na crista do morro, voa em parábola e pousa
        const GJ = 13; v.vy ??= 0;
        if (v.air) { v.vy -= GJ * dt; v.pos.y += v.vy * dt; v.airT += dt; if (v.pos.y <= gY) landJump(v, gY); }
        else { const y0 = v.pos.y, ball = y0 + v.vy * dt - .5 * GJ * dt * dt;
          if (gY < ball - (v.vy > 1.5 ? .12 : 1.2)) { v.air = true; v.airT = 0; v.pos.y = ball; v.vy -= GJ * dt; v.jumpFrom = V3(v.pos.x, v.pos.y, v.pos.z); }
          else { v.vy = clamp((gY - y0) / Math.max(dt, 1e-3), -30, 30); v.pos.y = gY; } }
      } else v.pos.y = gY;
      if (!T.hover) floodStep(v, region.water - th, dt); }
    v.vel.set(mvx, v.air ? v.vy : 0, mvz);
    let n = tc ? _tcn : normalAt(v.pos.x, v.pos.z, _a);
    if (v.air) { const pa = clamp(Math.atan2(v.vy, Math.abs(v.speed) + 1) * .7, -.55, .55) * Math.sign(v.speed || 1); // no ar o nariz acompanha a trajetória
      n = _f.set(-Math.sin(v.yaw) * Math.sin(pa), Math.cos(pa), -Math.cos(v.yaw) * Math.sin(pa)); }
    _b.set(Math.sin(v.yaw), 0, Math.cos(v.yaw)); _b.addScaledVector(n, -_b.dot(n)).normalize();
    _c.crossVectors(n, _b).normalize();
    m4.makeBasis(_c, n, _b); qTmp.setFromRotationMatrix(m4);
    v.m.hull.quaternion.slerp(qTmp, Math.min(1, dt * 8));
    // torre: segue a mira a 70°/s (o "peso" do tanque); Q = mira automática no alvo travado, com antecipação
    let wantYaw = ptYaw, wantPitch = ptPitch;
    if (G.autoAim && G.autoTgt && (!G.autoTgt.alive || G.autoTgt.dying)) { G.autoAim = false; G.autoTgt = null; }
    if (G.autoAim && G.autoTgt) {
      const from = _e.copy(v.pos); from.y += 3;
      [wantYaw, wantPitch] = anglesTo(from, leadPoint(G.autoTgt, from, v.def.weapons[0].speed, v.vel, _f));
    }
    const ts = easy() ? 1.25 : 1;
    v.turYaw = followAngle(v.turYaw, wantYaw, 6, T.turretRate * ts, .3 * DEG, dt);
    v.gunPitch = clamp(chase(v.gunPitch, wantPitch, T.cannonRate * ts, dt), -.25, .55); // o canhão tem limite físico
    v.rwsPitch = clamp(chase(v.rwsPitch, wantPitch, T.rwsRate * ts, dt), -.25, 1.45);
    v.rwsYawW = followAngle(v.rwsYawW ?? v.turYaw, wantYaw, 14, 6.3, .2 * DEG, dt); // braço gira 360° rápido, independente da torre
    v.m.turret.rotation.y = v.turYaw - v.yaw;
    v.m.pitch.rotation.x = -v.gunPitch;
    v.m.rws.rotation.x = -v.rwsPitch;
    if (v.m.rwsYaw) v.m.rwsYaw.rotation.y = v.rwsYawW - v.turYaw;
    if (v.m.gat) v.m.gat.rotation.z += dt * (v.cool[0] > 0 ? 38 : 2); // canos giram ao atirar
    if (v.m.truck) walkAnim(v, dt);
    dirFrom(v.rwsYawW, v.rwsPitch, v.gunDir);
    if (Math.abs(v.speed) > 4 && !v.air && Math.random() < .5 * S.particles) {
      for (const s of [-1, 1]) { const bx = v.pos.x - Math.sin(v.yaw) * 4 + Math.cos(v.yaw) * s * 3, bz = v.pos.z - Math.cos(v.yaw) * 4 - Math.sin(v.yaw) * s * 3; SMOKE.spawn(bx, v.pos.y + .5, bz, rand(-1, 1), rand(.5, 2), rand(-1, 1), rand(1, 2), 1, 5, .55, .47, .36, .6, .55, .46, .45, 1, -.5); }
    }
  } else if (v.cls === 'heli') {
    // H-A: o mouse só mira (a câmera é a mira); a RODA define a altitude-alvo; WASD/setas andam em relação à câmera;
    // sem teclas ele freia e paira, mantendo a altura sozinho; o corpo fica nivelado (inclinação só visual)
    const H = v.def.tune || HELI;
    const cock = G.cockpit;
    v.aimPitch = clamp(v.aimPitch, (cock ? -80 : -75) * DEG, (cock ? 35 : 60) * DEG);
    const gh = heliGround(v);
    v.gref = v.gref === undefined ? gh : lerp(v.gref, gh, Math.min(1, dt / 1.5)); // terreno suavizado (não quica em pedras)
    const agl = v.pos.y - gh;
    if (v.altT === undefined) v.altT = Math.max(0, agl);
    const kUp = ((keys.Space || keys.PageUp || PAD.a) ? 1 : 0) - ((keys.KeyC || keys.PageDown || PAD.b) ? 1 : 0); // alternativa à roda: 12 m/s
    // hélice: as pás quebradas mandam na sustentação (bladeState) e o desequilíbrio (imb) tira o controle; o resto do dano pesa pouco
    const bs = bladeState(v), lift = v.rotorDead ? 0 : bs.lift * (.85 + .15 * (v.rotorHp ?? 1)), imb = v.rotorDead ? 0 : bs.imb;
    if (kUp) { let na = clamp(v.altT + kUp * 12 * dt, 0, H.maxAgl); if (kUp < 0 && na < H.minAgl) na = 0; else if (kUp > 0 && na < H.minAgl) na = H.minAgl; v.altT = na; G.altFlash = .6; }
    const mv = readMove();
    const landed = v.altT < H.minAgl;
    if (landed && agl < 1 && (mv.f || mv.s)) { v.altT = 12; G.altFlash = 1; } // decola sozinho ao pedir movimento
    // rumo do corpo segue o rumo da mira (110°/s; 160°/s no Fácil com desvio > 90°)
    const err = Math.abs(angDiff(v.aimYaw, v.yaw)), hsp = Math.hypot(v.vel.x, v.vel.z);
    const prevYaw = v.yaw;
    const cm = cargoMass(v); // peso da carga no voo (0..1)
    v.yaw = followAngle(v.yaw, v.aimYaw, hsp < 3 ? 3 : 4, (easy() && err > Math.PI / 2 ? H.yawMaxEasy : H.yawMax) * (1 - .3 * cm), cock ? 3 * DEG : H.dead, dt);
    const onGround = v.altT < H.minAgl && agl < 1.5; // pousado: o desequilíbrio só sacode, não arrasta
    if (imb > 0 && !onGround) v.yaw += (Math.sin((v.wob || 0) * 2.3) * 1.2 + .6) * imb * dt; // torque desigual + rotor de cauda brigando: o nariz escapa
    const yawRate = angDiff(v.yaw, prevYaw) / Math.max(dt, 1e-4);
    v.gunOK = Math.abs(angDiff(ptYaw, v.yaw)) <= H.gunYaw; // canhão de queixo gira ±45°
    // movimento horizontal relativo à câmera
    const cy = v.aimYaw, fwx = Math.sin(cy), fwz = Math.cos(cy), rtx = -Math.cos(cy), rtz = Math.sin(cy);
    let fv = mv.f > 0 ? mv.f * H.fwd : mv.f * H.back, sv = mv.s * H.side;
    if ((keys.ShiftLeft || keys.ShiftRight) && mv.f > 0) fv *= H.boost;
    if (mv.f && mv.s) { fv *= .7071; sv *= .7071; }
    if (agl < 1 && landed) fv = sv = 0;
    fv *= .35 + .65 * lift; sv *= .35 + .65 * lift;
    if (cm) { let km = 1 - (v.kind === 'saucer' ? .35 : .3) * cm; if (v.load.some(o => o.isBuilding || o.mamute)) km = Math.min(km, .5); fv *= km; sv *= km; } // carga pesada: mais lento (prédio é volumoso: no máximo metade)
    const tx = fwx * fv + rtx * sv, tz = fwz * fv + rtz * sv;
    let dvx = tx - v.vel.x, dvz = tz - v.vel.z; const dl = Math.hypot(dvx, dvz), amax = ((mv.f || mv.s) ? H.acc : H.brake) * dt * (1 - .4 * cm) * (1 - .75 * Math.min(1, imb * 1.25)); // carga pesada e cíclico sem autoridade (1 pá: 34%)
    if (dl > amax) { dvx *= amax / dl; dvz *= amax / dl; }
    if (!v.rotorDead) { v.vel.x += dvx; v.vel.z += dvz; }
    if (imb > 0 && !v.rotorDead && !onGround) { // disco fora de trilha: o empuxo "passeia" (desequilíbrio 1/rev) e dá trancos que o piloto mal segura
      const w = v.wob = (v.wob || 0) + dt, kx = Math.sin(w * 1.7 + 1) + .6 * Math.sin(w * 4.3), kz = Math.cos(w * 1.3) + .6 * Math.sin(w * 3.7 + 2);
      v.vel.x += kx * imb * 18 * dt; v.vel.z += kz * imb * 18 * dt;
      if ((v.jolt = (v.jolt || 0) - dt) <= 0) { v.jolt = rand(.25, .8) / (.5 + imb); const a = rand(0, TAU), j = imb * rand(4, 9);
        v.vel.x += Math.cos(a) * j; v.vel.z += Math.sin(a) * j; v.vel.y += rand(-1, 1) * j * .6; if (v === player) G.shake += .25 * imb; }
    }
    // altitude: alvo acima do terreno + proteção olhando 1,5 s à frente
    let tgtY = v.gref + v.altT;
    if (!landed) { const ahead = Math.max(heightAt(v.pos.x + v.vel.x * 1.5, v.pos.z + v.vel.z * 1.5), region.water) + 2; tgtY = Math.max(tgtY, ahead + H.minAgl, gh + H.minAgl); }
    if (v.kind === 'saucer' && v.load && v.load.length) tgtY = Math.max(tgtY, Math.max(heightAt(v.pos.x, v.pos.z), region.water) + cargoHang(v) + .2); // a carga encosta no chão: dá para pousá-la ainda presa
    // sustentação: com o rotor inteiro sobra ~25% de força (sobe a 30 m/s); com pás quebradas a sobra some e, abaixo do peso, afunda
    const thr = lift / .8, climbMax = H.climb * clamp((thr - 1) / .25, 0, 1) * (1 - (v.kind === 'saucer' ? .6 : .5) * cm), sinkMin = thr < 1 ? (1 - thr) * 26 + 6 * cm : 0; // sem sustentação a carga puxa para baixo
    let vyCmd = clamp(2.2 * (tgtY - v.pos.y), -H.sink, climbMax); if (sinkMin > 0) vyCmd = Math.min(vyCmd, -sinkMin);
    if (v.rotorDead) { // sem hélice: sem sustentação nem controle — cai girando
      v.vel.y -= 9.8 * dt; v.vel.x *= 1 - .2 * dt; v.vel.z *= 1 - .2 * dt;
      v.spinR = Math.min(2.6, (v.spinR || 0) + dt * 1.1); v.yaw += v.spinR * dt;
      if (v === player) { v.deadT = (v.deadT || 0) + dt; if (v.deadT > 3.5 && !(G.failT > 0) && !G.ended) { G.failT = 3; G.failReason = G.crashFail || 'O helicóptero não voa mais.'; } }
    } else v.vel.y = chase(v.vel.y, vyCmd, 45, dt);
    v.pos.addScaledVector(v.vel, dt);
    collideBuildings(v.pos, 5, true, (b, n) => vehBuildingHit(v, b, n));
    if (aircraftContact(v, dt) || !v.alive) return; // bateu forte demais: destruída
    const gh2 = heliGround(v);
    if (v.pos.y < gh2) { v.pos.y = gh2; v.vel.y = Math.max(0, v.vel.y); } // (o dano do impacto já saiu dos pontos do casco)
    v.pos.y = Math.min(v.pos.y, 420);
    const r = Math.hypot(v.pos.x, v.pos.z); if (r > 1050) { v.pos.x *= 1050 / r; v.pos.z *= 1050 / r; }
    // inclinação visual (só estética): frente/trás até 15°, lado até 18°, mais um pouco nas curvas
    const bfx = Math.sin(v.yaw), bfz = Math.cos(v.yaw);
    const fs = v.vel.x * bfx + v.vel.z * bfz, ss = v.vel.x * -bfz + v.vel.z * bfx;
    const body = v.m.g; body.rotation.order = 'YXZ';
    body.rotation.y = v.yaw;
    body.rotation.x = lerp(body.rotation.x, clamp(fs / H.fwd, -1, 1.4) * 15 * DEG, Math.min(1, dt * 6));
    body.rotation.z = lerp(body.rotation.z, clamp(ss / H.side, -1, 1) * 18 * DEG - clamp(yawRate / H.yawMax, -1, 1) * 10 * DEG, Math.min(1, dt * 6));
    if (lift < 1) { body.rotation.z += Math.sin(G.time * 13) * (1 - lift) * .07; body.rotation.x += Math.sin(G.time * 9.7) * (1 - lift) * .04; // vibração
      if (Math.random() < (1 - lift) * .8) { v.m.rotor.getWorldPosition(_c); SMOKE.spawn(_c.x, _c.y, _c.z, rand(-1, 1), rand(1, 3), rand(-1, 1), rand(1.5, 2.5), .8, 4, .12, .11, .1, .3, .29, .28, .6, .5, -1); } }
    if (imb > 0) { // pá quebrada: vibração 1 vez por volta (1/rev), igual em rolagem e arfagem; o disco "bambeia" fora de trilha
      const ra = v.m.rotor.rotation.y; body.rotation.z += Math.sin(ra) * imb * .06; body.rotation.x += Math.cos(ra) * imb * .06;
      v.m.rotor.rotation.x = Math.cos(ra) * imb * .07; v.m.rotor.rotation.z = Math.sin(ra) * imb * .07;
      if (v === player) G.shake = Math.max(G.shake, imb * .5);
    }
    if (G.rotorMsgT > 0) G.rotorMsgT -= dt;
    v.m.rotor.rotation.y += dt * (H.spin ?? 32) * (v.rotorDead ? 0 : .6 + .4 * lift); v.m.trot.rotation.x += dt * 45 * (v.rotorDead ? 0 : 1);
    const agl2 = v.pos.y - gh2;
    if (agl2 < 6) envQuery(v.pos.x, v.pos.z, 5, o => { if (v.pos.y < o.y + o.h + 4 && !o.cargo) { destroyEnv(o, v.pos); damagePlayer(o.type === 'tree' ? 4 : 8); } });
    if (agl2 < 14 && Math.random() < .6 * S.particles) { const a = rand(0, TAU), rr = rand(3, 9); SMOKE.spawn(v.pos.x + Math.cos(a) * rr, gh2 - 1.5, v.pos.z + Math.sin(a) * rr, Math.cos(a) * 10, 1, Math.sin(a) * 10, .9, 2, 7, .6, .53, .42, .62, .58, .5, .35 * (1 - agl2 / 14), 1.5, 0); }
    // o canhão de queixo aponta para a mira dentro do limite de ±45°
    const gy = v.yaw + clamp(angDiff(ptYaw, v.yaw), -H.gunYaw, H.gunYaw);
    dirFrom(gy, clamp(ptPitch, -85 * DEG, 20 * DEG), v.gunDir);
  }
  // armas
  for (let i = 0; i < v.cool.length; i++) { // todas as armas (a 3ª, a onda de choque do Disco, ficava travada depois do 1º uso)
    v.cool[i] -= dt * (v.rapid > 0 ? 2 : 1);
    const w = v.def.weapons[i];
    if (w.ammo !== undefined && v.ammo[i] < w.ammo) { v.reloadT[i] += dt; if (v.reloadT[i] >= w.reload) { v.reloadT[i] = 0; v.ammo[i]++; } }
  }
  if (v.rapid > 0) v.rapid -= dt;
  // superaquecimento do canhão da torreta: 6 s de tiro contínuo → 2 s esfriando
  if (v.cls === 'turret') {
    if (v.overT > 0) { v.overT -= dt; if (v.overT <= 0) v.heat = 0; }
    else if (fire0()) { v.heat = (v.heat || 0) + dt; if (v.heat >= AA.heatMax) { v.overT = AA.cool; radio('Canhão superaquecido! Esfriando…'); sfx('alarm', .4); } }
    else v.heat = Math.max(0, (v.heat || 0) - dt * 1.5);
  }
  // pontos de rearme/reparo: helicóptero pousado no heliponto, tanque parado no pátio
  G.rearm = false; G.refuel = false;
  // combustível: tudo que anda gasta; parado gasta pouco; aéreo gasta sempre (motor ligado)
  if (v.cls !== 'turret') {
    if (v.fuel === undefined) v.fuel = 1;
    const mv = v.cls === 'heli' ? 1 : Math.min(1, Math.abs(v.speed || 0) / 12);
    const burn = (v.def.fuelBurn || (v.cls === 'heli' ? 1 / 300 : 1 / 420)) * (.15 + .85 * mv) * (easy() ? .7 : 1);
    v.fuel = Math.max(0, v.fuel - burn * dt);
    if (v.fuel <= 0) { // pane seca: tanque se arrasta, aeronave perde sustentação
      if (v.cls === 'heli') { v.vel.y = Math.min(v.vel.y, -3); v.vel.x *= 1 - dt; v.vel.z *= 1 - dt; }
      else v.speed = clamp(v.speed, -2.5, 2.5);
      if (!G.dryWarned) { G.dryWarned = true; radio('SEM COMBUSTÍVEL! Volte ao ponto de reabastecimento.'); sfx('alarm', .8); }
    } else if (v.fuel < .2 && !G.lowFuelWarned) { G.lowFuelWarned = true; radio('Combustível baixo (20%).'); sfx('beep'); }
    if (v.fuel > .3) G.lowFuelWarned = G.dryWarned = false;
  }
  const pad = v.pad || PADS[v.kind];
  if (pad && v.cls !== 'turret') {
    const dpad = Math.hypot(v.pos.x - pad[0], v.pos.z - pad[1]);
    const still = v.cls === 'heli' ? (v.pos.y - heliGround(v) < 1.5 && Math.hypot(v.vel.x, v.vel.z) < 2) : Math.abs(v.speed) < 1;
    if (dpad < (v.cls === 'heli' ? 11 : 9) && still) {
      const fuelK = baseSupply('Combustível'), ammoK = baseSupply('Munição');
      G.rearm = true;
      v.hp = Math.min(v.maxHp, v.hp + v.maxHp * .08 * dt);
      const R0 = G.res || (resetResources(), G.res);
      if (ammoK > 0 && R0.municao > 0 && R0.energia > 0) v.def.weapons.forEach((w, i) => { if (w.ammo !== undefined && v.ammo[i] < w.ammo) { v.reloadT[i] += dt * 4 * ammoK; R0.municao = Math.max(0, R0.municao - 3 * dt); } });
      if (fuelK > 0 && R0.combustivel > 0 && v.fuel !== undefined && v.fuel < 1) { const add = Math.min(1 - v.fuel, dt * .12 * fuelK); v.fuel += add; R0.combustivel = Math.max(0, R0.combustivel - add * 60); G.refuel = true; }
      G.supplyK = [R0.combustivel > 0 ? fuelK : 0, R0.municao > 0 ? ammoK : 0];
    }
  }
  const primaryBlocked = (v.cls === 'turret' && v.overT > 0) || (v.cls === 'heli' && !v.gunOK);
  if (fire0() && !primaryBlocked) fire(v, 0);
  teleStep(v, dt, fire0() && !primaryBlocked); learnFromPlayer(v, dt);
  // secundária (mísseis): segurar = travar no alvo sob a mira; soltar = disparar (toque rápido dispara no mais alinhado)
  const hold = fire1();
  if (v.def.weapons[1].kind === 'tractor') { const on = hold && !(v.wOff && v.wOff[1]); tractorBeam(v, v.def.weapons[1], on, dt); cargoStep(v, dt, on && TR.on > .5); v.secHeld = false; G.holding = false; }
  else {
  if (!hold && v.secHeld) { fire(v, 1); G.locked = false; G.lock = null; G.lockP = 0; }
  v.secHeld = hold; G.holding = hold; }
  // terceira arma (Disco: onda de choque) na tecla R
  if (v.def.weapons[2] && (keys.KeyR || (G.bot && BOT.nova))) fire(v, 2);
}

// ============================================================ veículo de apoio (IA) — a partir da fase 6
// A torreta fica com a IA. A habilidade dela parte do perfil do jogador (precisão e abates por minuto das
// missões anteriores) e se ajusta durante a missão para ficar com ~30–50% dos abates: se o jogador está indo
// muito bem, ela capricha mais; se ela está "jogando sozinha", relaxa. Alcance limitado à área da base, então
// sozinha ela não segura as ondas (a fase só passa com o jogador lutando).
// perfil de jogo SEPARADO por veículo (torreta, tanque, helicóptero), aprendido enquanto o jogador pilota cada um:
// precisão, abates/min, velocidade da mira, distância de combate, rajadas e uso de mísseis. F9 baixa tudo em .json.
const SK0 = () => ({ acc: .25, kpm: 6, aim: 60, engD: 250, burst: 1.2, msl: .3, n: 0 });
const SKILLS = store.get('ch_skill2', { turret: SK0(), tank: SK0(), heli: SK0() });
const TELE = { log: store.get('ch_tele', []) };
function playerLevel(kind = 'turret') { const s = SKILLS[kind] || SK0(); return clamp(.22 + s.acc * 1.0 + s.kpm / 45 + clamp((s.aim - 40) / 400, 0, .15), .3, 1); }
function vstat(kind) { G.vs ||= {}; return G.vs[kind] ||= { t: 0, shots: 0, hits: 0, kills: 0, aimSum: 0, aimN: 0, engSum: 0, engN: 0, bursts: 0, burstT: 0, msl: 0 }; }
function updateSkillProfile() {
  if (!G.mission || G.mission.arcade || G.bot || !G.vs) return;
  const rec = { when: new Date().toISOString(), mission: G.mission.id, win: !!G.lastWin, veh: {} };
  for (const k in G.vs) {
    const v = G.vs[k]; if (v.t < 15) continue; SKILLS[k] ||= SK0();
    const s = SKILLS[k], w = s.n < 3 ? .5 : .25;
    const m = { acc: v.shots ? v.hits / v.shots : s.acc, kpm: v.kills / (v.t / 60), aim: v.aimN ? v.aimSum / v.aimN : s.aim, engD: v.engN ? v.engSum / v.engN : s.engD, burst: v.bursts ? v.burstT / v.bursts : s.burst, msl: v.shots ? v.msl / Math.max(1, v.kills) : s.msl };
    for (const key in m) s[key] = lerp(s[key], clamp(m[key], 0, key === 'engD' ? 1500 : key === 'aim' ? 720 : 60), w);
    s.n++; rec.veh[k] = Object.assign({ seg: Math.round(v.t) }, Object.fromEntries(Object.entries(m).map(([a, b]) => [a, +b.toFixed(3)])));
  }
  store.set('ch_skill2', SKILLS);
  if (Object.keys(rec.veh).length) { TELE.log.push(rec); if (TELE.log.length > 200) TELE.log.shift(); store.set('ch_tele', TELE.log); }
}
// grava a cada quadro do jogador (só dentro do jogo; nada fora da página)
function teleStep(v, dt, firing) {
  if (G.bot || !v) return; const s = vstat(v.kind); s.t += dt;
  const dy = Math.abs(angDiff(v.aimYaw, G.prevYaw ?? v.aimYaw)) + Math.abs(v.aimPitch - (G.prevPitch ?? v.aimPitch)); G.prevYaw = v.aimYaw; G.prevPitch = v.aimPitch;
  if (G.aimEnemy && dy > 0) { s.aimSum += dy / dt / DEG; s.aimN++; }
  if (firing) { if (!G.fireT) s.bursts++; G.fireT = (G.fireT || 0) + dt; s.burstT += dt; } else G.fireT = 0;
}
function exportTele() {
  const blob = new Blob([JSON.stringify({ perfis: SKILLS, partidas: TELE.log }, null, 1)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'contato-hostil-jogabilidade.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  radio('Perfil de jogabilidade exportado (Downloads/contato-hostil-jogabilidade.json).');
}
// veículos com IA: o apoio da missão e, a partir da fase 11, todos os que o jogador não estiver pilotando
const AI_EFF = { turret: 1, tank: .6, heli: .55 }; // a torreta é a melhor defesa da base
// apoio: todos os veículos de apoio começam ATIVOS (13/12: sem o limite de vida/base para entrar, que antes segurava tanque e
// heli até a sua blindagem cair a 70/50% ou a base a 65/50%). Eles atiram de muito longe, mas a prioridade é a defesa da base.
function supportOn(v) { return true; }
function supportGate() { // só anota, para a telemetria (apoioAcionado), quais classes de apoio estão em campo
  if (!player || G.state !== 'play') return; G.supOn ||= {};
  for (const v of vehicles) if (v !== player && v.alive && (v.cls === 'tank' || v.cls === 'heli')) G.supOn[v.cls] = true;
}
// quem ameaça a base: perto dela (<250 m), bombardeiro chegando (<450 m) ou drone mergulhando — o apoio nunca segura o tiro contra eles
function threatensBase(e) { const d = Math.hypot(e.pos.x, e.pos.z); return d < 250 || (e.kind === 'bomber' && d < 450) || (e.kind === 'drone' && !!e.diving); }
function aiVehicles() {
  const m = G.mission; if (!m) return [];
  if (NET.on) return vehicles.filter(v => v !== player && v.alive && (v.team || 'A') === 'A'); // inclui os amigos: são alvo e levam tiro; quem os pilota é o PC deles
  // todo veículo que o jogador não está pilotando luta com IA (defende a base), em qualquer fase com mais de um veículo
  supportGate();
  const L = vehicles.filter(v => v !== player && v.alive && (m.remote || m.support === v.kind || AIM.on || (m.vehicles && m.vehicles.length > 1)) && supportOn(v));
  return MX && MX.allies.length ? L.concat(MX.allies.filter(v => v.alive)) : L; // + comboio aliado (missão 16)
}
function supportVehicle() { const l = aiVehicles(); return l.find(v => v.cls === 'turret') || l[0] || null; }
// a linha de tiro passa por algum prédio da base? (não atira através das próprias construções)
// alvo encostado em algum prédio (a explosão pegaria a base)
function nearBase(pos, r) { for (const bd of buildings) if (bd.alive && tmB(bd) === 'A' && Math.hypot(pos.x - bd.pos.x, pos.z - bd.pos.z) < bd.radius + r && pos.y < bY(bd) + bd.height * bd.mesh.scale.y + r) return true; return false; }
function shotHitsBase(a, b) {
  for (const bd of buildings) {
    if (!bd.alive || tmB(bd) !== 'A') continue;
    const top = bY(bd) + bd.height * bd.mesh.scale.y;
    const dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz || 1;
    const tt = clamp(((bd.pos.x - a.x) * dx + (bd.pos.z - a.z) * dz) / L2, 0, 1);
    const px = a.x + dx * tt, pz = a.z + dz * tt, py = a.y + (b.y - a.y) * tt;
    if (Math.hypot(px - bd.pos.x, pz - bd.pos.z) < bd.radius * 1.15 + 1 && py < top + 1.5 && tt > .02 && tt < .98) return true;
  }
  return false;
}
function supportStep(v, dt) {
  const s = v.sup || (v.sup = { skill: AIM.on ? .4 + AIM.target * 1.6 : clamp(playerLevel(v.kind) * (.5 + DIFF.ally) + DIFF.ally * .6, .25, 2), tgt: null, re: 0, err: V3(), errT: 0, burst: 0, rest: 0, mT: 2, adj: 0 });
  const eff = G.mission && G.mission.remote ? (v.cls === 'turret' ? 1.1 : .9) : (AI_EFF[v.kind] || 1);
  if (v.cls === 'heli') heliEvade(v, s, dt);
  if (v.cls === 'tank') tankGuard(v, s, dt);
  // controle de participação: mira em 40% dos abates
  s.adj -= dt;
  if (s.adj <= 0) { s.adj = 3; const tot = G.kills; if (AIM.on) { if (tot >= 3) s.skill = clamp(s.skill + (AIM.target - aiShare()) * .8, .2, 2.2); }
    else if (tot >= 3) { const share = (G.supKills || 0) / tot; s.skill = clamp(s.skill + (allyCap() - share) * 1.2, baseIntegrity() < .6 ? .8 : .2, .6 + DIFF.ally * 1.2); } }
  const sk = s.skill, skE = Math.min(1, sk);
  const gp = _g.copy(v.pos); gp.y += v.def.cam.pivot;
  // alcance de busca: de MUITO longe (13/12) — no ar ~1 km (o canhão de 35 mm vai a ~1,2 km e o míssil a 2 km), no chão ~600 m
  const rAir = (950 + 250 * Math.min(sk, 1.2)) * (.75 + .25 * eff), rGround = (560 + 160 * Math.min(sk, 1.2)) * (.75 + .25 * eff);
  s.re -= dt;
  if (s.re <= 0 || !s.tgt || !s.tgt.alive || s.tgt.dying) {
    s.re = Math.max(.05, .9 - .55 * sk); // tempo de reação
    let best = null, bs = Infinity;
    for (const e of enemies) {
      if (!e.alive || e.dying || !e.hostile) continue;
      const objT = e.kind === 'dropship' || e.boss, d = e.pos.distanceTo(gp), R0 = (e.def.air ? rAir : rGround) * (objT ? 1.8 : 1); if (d > R0) continue;
      if (e.netV && d > 260) continue; // jogador rival: a IA só atira de perto (a torreta da base A alcançava quem saía da base B)
      if (e.lane && d > 220) continue; // MOBA: robô da pista só de perto (a IA não limpa a pista da base inimiga lá de casa)
      if (e.mxDef && d > 260) continue; // posto Ossari e torres de interferência: ninguém da IA atira de longe (nem de dentro da base); o comboio aliado só abre fogo quando chega
      if (e !== s.tgt && shotHitsBase(gp, e.pos)) continue; // inimigo atrás/dentro da base: a linha de tiro atingiria os prédios
      // ameaça: drone mergulhando > perto da base > bombardeiro > resto
      // foco na DEFESA DA BASE: pesa mais quão perto o inimigo está da base do que quão perto está do próprio apoio
      const dBase = Math.hypot(e.pos.x, e.pos.z);
      let sc = .4 * d / R0 + .6 * Math.min(1.6, dBase / 700); if (e.kind === 'drone' && e.diving) sc -= 1; if (e.kind === 'bomber') sc -= .3; if (e === s.tgt) sc -= .15;
      if (dBase < 250) sc -= .8 * (1 - dBase / 250) + .3; // DEFESA DA BASE primeiro: quem está chegando nos prédios
      if (objT) { if (bossFloor(e)) continue; sc += shieldOn() ? .6 : -.2; } // matriz com escudo: primeiro a escolta
      else if (shieldOn() && (e.kind === 'fighter' || e.kind === 'bomber')) sc -= .3; // objetivo da fase (nave-matriz): alvo até o apoio deixá-la no limite (o golpe final é do jogador)
      if (sc < bs) { bs = sc; best = e; }
    }
    s.tgt = best;
  }
  if (v.mob) s.tgt = mobTarget(v, s.tgt, gp);
  const e = s.tgt;
  v.heat = v.heat || 0; v.overT = v.overT || 0;
  if (v.overT > 0) { v.overT -= dt; if (v.overT <= 0) v.heat = 0; }
  for (let i = 0; i < v.cool.length; i++) { v.cool[i] -= dt; const w = v.def.weapons[i]; if (w.ammo !== undefined && v.ammo[i] < w.ammo) { v.reloadT[i] += dt; if (v.reloadT[i] >= w.reload) { v.reloadT[i] = 0; v.ammo[i]++; } } }
  if (v.maint !== undefined && v.cls === 'turret') { // torre em manutenção: gira para a posição do técnico e não atira
    v.turYaw = followAngle(v.turYaw ?? v.aimYaw, v.maint, 10, AA.yawRate, 0, dt); v.gunPitch = (v.gunPitch || 0) * Math.max(0, 1 - 4 * dt);
    v.m.yaw.rotation.y = v.turYaw; v.m.pitch.rotation.x = -v.gunPitch; return; }
  if (!e) { v.heat = Math.max(0, v.heat - dt * 1.5); return; }
  // mira: antecipação + erro que diminui com a habilidade (renovado a cada 0,5 s, como a mão de um atirador)
  const w0 = v.def.weapons[0];
  const lp = leadPoint(e, gp, w0.speed || 900, null, _e); // Mamute: o canhão de impacto é instantâneo
  s.errT -= dt; if (s.errT <= 0) { s.errT = .5; const d = lp.distanceTo(gp); s.err.randomDirection().multiplyScalar((1 - skE) * d * .03 + Math.max(.2, 1 - (sk - 1)) + (1 - skE) * 3); }
  lp.add(s.err);
  const [ty, tp] = anglesTo(gp, lp);
  const rate = .45 + .55 * sk;
  v.turYaw = followAngle(v.turYaw ?? v.aimYaw, ty, 10, AA.yawRate * rate, 0, dt);
  v.gunPitch = clamp((v.gunPitch ?? 0) + clamp((clamp(tp, -30 * DEG, 85 * DEG) - (v.gunPitch ?? 0)) * 10, -AA.pitchRate * rate, AA.pitchRate * rate) * dt, -30 * DEG, 85 * DEG);
  if (v.cls === 'turret') { v.m.yaw.rotation.y = v.turYaw; v.m.pitch.rotation.x = -v.gunPitch; }
  else if (v.cls === 'tank') { v.m.turret.rotation.y = v.turYaw - v.yaw; if (v.m.rws) v.m.rws.rotation.x = -v.gunPitch; if (v.m.rwsYaw) v.m.rwsYaw.rotation.y = 0; if (v.m.gat) v.m.gat.rotation.z += dt * (v.cool[0] > 0 ? 38 : 2); if (v.m.truck) walkAnim(v, dt); }
  else if (v.cls === 'heli') { v.yaw = followAngle(v.yaw, v.turYaw, 2, 1.2, 0, dt); v.group.rotation.y = v.yaw; }
  if (!v.gunDir) v.gunDir = V3();
  dirFrom(v.turYaw, v.gunPitch, v.gunDir);
  const off = Math.abs(angDiff(ty, v.turYaw)) + Math.abs(tp - v.gunPitch);
  // rajadas: atira enquanto alinhada, respeitando o superaquecimento (pausa antes do limite)
  s.rest -= dt;
  const mz = muzzleWorld(v, 0), w0s = v.def.weapons[0].splash || 0;
  const over = _g2.copy(e.pos).sub(mz).setLength(e.pos.distanceTo(mz) + 45).add(mz);
  const blockedShot = shotHitsBase(mz, e.pos) || (!e.def.air || e.pos.y - heightAt(e.pos.x, e.pos.z) < 25) && shotHitsBase(mz, over) || (w0s > 0 && nearBase(e.pos, w0s + 2)) || (!e.def.air && nearBase(e.pos, 1.5) && mz.y < e.pos.y + 6); s.blocked = blockedShot ? (s.blocked || 0) + dt : 0; s.blockDir = blockedShot ? e.pos : null;
  if (blockedShot) s.re = Math.min(s.re, .1); // procura outro alvo logo
  const firing = off < 3 * DEG && s.rest <= 0 && v.overT <= 0 && !blockedShot && !aiHold() && !allyHold(e);
  if (firing) {
    v.heat += dt; s.burst += dt;
    if (v.cool[0] <= 0) { v.cool[0] = 1 / (w0.rate * (.4 + .5 * sk) * eff); supFire(v, 0, null); }
    if (s.burst > 1.2 + 2.5 * sk || v.heat > AA.heatMax * .8) { s.burst = 0; s.rest = Math.max(.15, 1.4 - .8 * sk); }
  } else v.heat = Math.max(0, v.heat - dt * 1.5);
  // SAM contra alvos aéreos resistentes, drones mergulhando ou qualquer alvo longe (>450 m), onde o canhão já erra muito
  s.mT -= dt;
  if (s.mT <= 0 && !aiHold() && !allyHold(e) && (!blockedShot || s.blocked > .6) && !nearBase(e.pos, (v.def.weapons[1].splash || 0) + 3) && (e.def.air || v.cls !== 'turret') && (e.maxHp >= 60 || e.diving || e.pos.distanceTo(gp) > 450) && v.ammo[1] > 0 && off < 12 * DEG && v.cool[1] <= 0) { supFire(v, 1, e); s.mT = (5.5 - 3 * sk) / eff; v.cool[1] = 1 / v.def.weapons[1].rate; }
}
// ---------- esquiva do helicóptero da IA
// Vê os tiros inimigos que vêm na direção dele, espera um tempo de reação (menor quanto melhor o jogador joga
// de helicóptero) e executa uma SEQUÊNCIA de manobras. As sequências vêm de uma memória que guarda quais deram
// certo (o tiro passou sem acertar) — incluindo as que o próprio jogador usou quando escapou de tiros.
const HMEM = store.get('ch_heli_ai', { seq: { 'L': [1, 2], 'R': [1, 2], 'U': [1, 2], 'D': [1, 2], 'LR': [1, 2], 'RL': [1, 2], 'UL': [1, 2], 'DR': [1, 2] }, dodges: 0, ok: 0 });
const MV = { L: [-1, 0], R: [1, 0], U: [0, 1], D: [0, -1], F: [0, 0], B: [0, 0] };
function pickSeq() { // amostragem de Thompson simples: sucesso/tentativas com ruído
  let best = 'L', bv = -1; for (const k in HMEM.seq) { const [ok, n] = HMEM.seq[k]; const v = (ok + Math.random() * 1.5) / (n + 1); if (v > bv) { bv = v; best = k; } } return best;
}
function learnSeq(k, ok) { const r = HMEM.seq[k] ||= [1, 2]; r[1]++; if (ok) r[0]++; if (r[1] > 60) { r[0] *= .5; r[1] *= .5; } HMEM.dodges++; if (ok) HMEM.ok++; if (HMEM.dodges % 10 === 0) store.set('ch_heli_ai', HMEM); }
// tanque e helicóptero de apoio cobrem lados OPOSTOS da base (e o lado oposto ao jogador, se ele estiver num deles)
function coverAz(cls) {
  if (player && player.alive && player.cls !== cls && (player.cls === 'tank' || player.cls === 'heli') && Math.hypot(player.pos.x, player.pos.z) > 40)
    return Math.atan2(player.pos.x, player.pos.z) / DEG + 180;
  const base = G.coverBase ?? (G.coverBase = pick(G.groundDirs || [0]));
  if (G.gates && cls === 'heli') return G.gates.find(a => a !== base) ?? base; // portões: cada apoio vigia um portão (o lado oposto seria por trás)
  return cls === 'heli' ? base + 180 : base;
}
function tankGuard(v, s, dt) {
  if (v.rescuing) return; // Bigfoot no resgate: quem dirige é o rescueDrive
  if (!v.escort && mobDrive(v, s, dt)) return; // MOBA: vai pela pista que a IA escolheu
  if (v.escort && v.escort.drive) return; // comboio aliado na estrada: quem dirige é o mxDrive
  if (v.escort) s.guard = (s.gEsc ||= V3()).copy(v.escort.goal); // comboio aliado: o ponto vem da fase
  else if (hunting(v) && !v.sup.tgt.def.air) { const e = v.sup.tgt, d = Math.hypot(e.pos.x - v.pos.x, e.pos.z - v.pos.z); if (d > 120) s.guard = V3(e.pos.x - (e.pos.x - v.pos.x) / d * 100, 0, e.pos.z - (e.pos.z - v.pos.z) / d * 100); }
  if (!v.escort && (s.gT = (s.gT || 0) - dt) <= 0 && !hunting(v)) { s.gT = 6; const az = (coverAz('tank') + rand(-12, 12)) * DEG; s.guard = V3(Math.sin(az) * 118, 0, Math.cos(az) * 118); }
  const dx = s.guard.x - v.pos.x, dz = s.guard.z - v.pos.z, d = Math.hypot(dx, dz);
  if (d > 3) {
    const want = Math.atan2(dx, dz); v.yaw = followAngle(v.yaw, want, 3, 1.5, 0, dt);
    const sp = Math.min(9, d) * Math.max(0, Math.cos(angDiff(want, v.yaw)));
    const nx = v.pos.x + Math.sin(v.yaw) * sp * dt, nz = v.pos.z + Math.cos(v.yaw) * sp * dt;
    if (!buildings.some(b => b.alive && Math.hypot(nx - b.pos.x, nz - b.pos.z) < b.radius + v.radius)) { v.pos.x = nx; v.pos.z = nz; }
    else s.guard.applyAxisAngle(_up || V3(0, 1, 0), .3); // prédio no caminho: contorna mudando o ponto de guarda
    v.pos.y = heightAt(v.pos.x, v.pos.z); aiHull(v, dt); // só o casco gira (com o chão); antes girava o grupo e o tanque andava de lado
    if (!v.def.waterproof) floodStep(v, region.water - v.pos.y, dt);
  }
}
const _up = new THREE.Vector3(0, 1, 0);
// o apoio não sai caçando longe: tanque e heli ficam nos pontos de guarda da base e atiram de lá (13/12); só o Modo IA caça
function hunting(v) { return AIM.on && AIM.target >= .7 && v.sup && v.sup.tgt && v.sup.tgt.alive; }
function heliEvade(v, s, dt) {
  const home = v.home || (v.home = v.pos.clone());
  if (v.escort) home.copy(v.escort.goal); // comboio aliado: posição dada pela fase
  else if (mobHome(v, home)) { }
  else if ((s.hT = (s.hT || 0) - dt) <= 0 && !hunting(v)) { s.hT = 6; const az = coverAz('heli') * DEG; home.set(Math.sin(az) * 140, home.y, Math.cos(az) * 140); }
  if (!v.escort && hunting(v)) { const e = v.sup.tgt, d = Math.hypot(e.pos.x - v.pos.x, e.pos.z - v.pos.z); if (d > 140) { const k = Math.min(1, dt * .5); home.x += (e.pos.x - home.x) * k * (1 - 120 / d); home.z += (e.pos.z - home.z) * k * (1 - 120 / d); } }
  let gy = heliGround(v) + 30;
  if (s.blocked > .25 && s.blockDir) { // linha de tiro bloqueada pela base: sobe e contorna pelo lado
    gy += Math.min(28, s.blocked * 18);
    const sx = s.blockDir.z - v.pos.z, sz = -(s.blockDir.x - v.pos.x), L = Math.hypot(sx, sz) || 1, sg = (s.sideSign ||= Math.random() < .5 ? -1 : 1);
    v.vel.x += sx / L * 10 * sg * dt; v.vel.z += sz / L * 10 * sg * dt;
  }
  const sk = clamp(playerLevel('heli') * (G.mission && G.mission.remote ? 1.15 : 1), .3, 1.2);
  const ev = s.ev || (s.ev = { seen: null, t: 0, seq: null, i: 0, st: 0, side: V3(), up: V3(0, 1, 0), hp0: v.hp, watch: 0 });
  // 1) procura o tiro inimigo mais perigoso (vem na direção, passa a menos de 9 m)
  if (!ev.seq) {
    let thr = null, tmin = 3;
    for (const p of projectiles) {
      if (p.owner !== 'e' || !p.alive) continue;
      const rel = _d.copy(v.pos).sub(p.pos), sp = p.vel.length(); if (sp < 1) continue;
      const tca = rel.dot(p.vel) / (sp * sp); if (tca < 0 || tca > tmin) continue;
      const miss = _g2.copy(p.pos).addScaledVector(p.vel, tca).distanceTo(v.pos); if (miss > 9) continue;
      tmin = tca; thr = p;
    }
    if (thr && thr !== ev.seen) { ev.seen = thr; ev.t = 0; }
    if (ev.seen) {
      ev.t += dt;
      const react = .75 - .5 * sk; // tempo para "analisar" o tiro
      if (ev.t >= react) {
        const k = pickSeq(); ev.seq = k; ev.i = 0; ev.st = 0; ev.hp0 = v.hp; ev.watch = 1.6;
        ev.side.copy(ev.seen.vel).cross(ev.up).normalize(); ev.seen = null;
      }
    }
  }
  // 2) executa a sequência (cada passo .45 s), com aceleração e retorno lento para casa
  if (ev.seq) {
    const c = ev.seq[ev.i], m = MV[c] || [0, 0], acc = 34 + 20 * sk;
    v.vel.addScaledVector(ev.side, m[0] * acc * dt); v.vel.y += m[1] * acc * .7 * dt;
    ev.st += dt; if (ev.st > .45) { ev.st = 0; ev.i++; if (ev.i >= ev.seq.length) { ev.done = ev.seq; ev.seq = null; } }
  }
  if (ev.done) { ev.watch -= dt; if (v.hp < ev.hp0 - .5) { learnSeq(ev.done, false); ev.done = null; } else if (ev.watch <= 0) { learnSeq(ev.done, true); ev.done = null; } }
  // volta devagar à posição de guarda; amortece
  v.vel.x += (home.x - v.pos.x) * .6 * dt; v.vel.z += (home.z - v.pos.z) * .6 * dt; v.vel.y += (gy - v.pos.y) * 1.2 * dt;
  v.vel.multiplyScalar(Math.exp(-1.6 * dt)); v.pos.addScaledVector(v.vel, dt);
  v.pos.y = Math.max(v.pos.y, heliGround(v) + 8);
  v.group.rotation.z = clamp(-v.vel.dot(ev.side) * .02, -.4, .4);
  if (v.m.rotor) { v.m.rotor.rotation.y += dt * 32; v.m.trot.rotation.x += dt * 45; }
}
// aprende com o jogador: quando um tiro passa raspando sem acertar o helicóptero do jogador, guarda a sequência de teclas usada
function learnFromPlayer(v, dt) {
  if (G.bot || !v || v.cls !== 'heli') return;
  const k = (keys.KeyA ? 'L' : keys.KeyD ? 'R' : '') + (keys.PageUp || keys.Space ? 'U' : keys.PageDown || keys.KeyC ? 'D' : '');
  G.hSeq ||= ''; G.hSeqT = (G.hSeqT || 0) + dt;
  if (k && G.hSeqT > .35 && G.hSeq.slice(-1) !== k.slice(-1)) { G.hSeq = (G.hSeq + k).slice(-3); G.hSeqT = 0; }
  for (const p of projectiles) {
    if (p.owner !== 'e' || !p.alive || p.nearP) continue;
    const d = p.pos.distanceTo(v.pos); if (d < 10 && d > v.radius + 1.5 && p.vel.dot(_d.copy(v.pos).sub(p.pos)) < 0) { p.nearP = true; if (G.hSeq) { const r = HMEM.seq[G.hSeq] ||= [1, 2]; r[0] += 1; r[1] += 1; } }
  }
}
const _g2 = new THREE.Vector3();
function supFire(v, wi, tgt) {
  const w = v.def.weapons[wi];
  if (v.wOff && v.wOff[wi]) return;
  if (w.kind === 'nova' || w.kind === 'tractor') return; // o feixe é só do jogador (a IA soltava um tiro fantasma com velocidade NaN e um material novo por tiro)
  if (w.kind === 'blast' || w.kind === 'sonic') { mxAiHeavyFire(v, w, wi, tgt); return; } // Mamute da IA (antes não atirava)
  if (w.kind === 'laser') { const as = (G.ai ||= {})[v.kind] ||= { shots: 0, hits: 0, kills: 0 }; as.shots++; G.curSrcV = v.kind; fireLaser(v, w, muzzleWorld(v, wi), v.gunDir.clone(), 'sup'); return; }
  if (w.kind === 'bolt') { if (v.ammo[wi] <= 0) return; v.ammo[wi]--; boltShot(v, w, muzzleWorld(v, wi), 'sup', tgt); return; }
  if (w.ammo !== undefined) { if (v.ammo[wi] <= 0) return; v.ammo[wi]--; }
  const from = muzzleWorld(v, wi), dir = v.gunDir.clone();
  if (w.kind === 'missile' && ((v.sup && v.sup.blocked > 0) || v.cls === 'tank')) { dir.y = Math.max(dir.y, 0) + (w.orb ? .1 : v.cls === 'tank' ? .75 : .9); dir.normalize(); } // lançamento em arco (bola de energia sai rasante)
  if (w.spread) { const s2 = w.spread * DEG; dir.x += rand(-s2, s2); dir.y += rand(-s2, s2); dir.z += rand(-s2, s2); dir.normalize(); }
  const p = spawnProjectile({ pos: from, vel: dir.multiplyScalar(w.kind === 'missile' ? 45 : w.speed), owner: 'p', kind: w.kind, dmg: w.dmg, splash: w.splash || 0, life: w.kind === 'bullet' ? 2.2 : w.kind === 'missile' ? 2.5 + MISSILE_RANGE / w.speed : 7, maxSpeed: w.speed, orb: !!w.orb });
  if (w.seek) p.turn = w.turn || 3.8;
  p.src = 'sup'; p.srcV = v.kind; const as = (G.ai ||= {})[v.kind] ||= { shots: 0, hits: 0, kills: 0 }; as.shots++;
  if (w.kind === 'missile') { p.target = tgt; if (v.cls === 'tank' || (v.sup && v.sup.blocked > 0)) p.boost = w.orb ? .12 : .5; else if (v.cls === 'turret') p.boost = .35; if (w.orb) sfx('power', .35, from); else sfx('missile', .5, from); } else if (Math.random() < .3) sfx('gun', .3, from);
  for (let i = 0; i < 2; i++) FIRE.spawn(from.x, from.y, from.z, rand(-2, 2), rand(-2, 2), rand(-2, 2), .06, 1.4, .4, 7, 4.5, 1.5, 3, 1, .2, 1, 0, 0);
}

// ============================================================ colisões físicas
// dano = energia do choque ½·μ·v² (μ = massa reduzida, v = velocidade de aproximação na normal)
const J_PER_HP = 100000;
const _nC = new THREE.Vector3();
function impactEnergy(mA, mB, vn) { const mu = !isFinite(mA) ? mB : !isFinite(mB) ? mA : mA * mB / (mA + mB); return .5 * mu * vn * vn; }
function hurtEnemy(e, d) { if (!e.alive || e.dying || d <= 0 || e.netV) return; if (NET.guest) { if (e.nid && !NET.apply && !NET.ghost) netEv('d', e.nid, Math.round(d * 10) / 10); return; } e.hp -= d; if (e.hp <= 0) { if (G.dbgDeath) e.deathBy = (new Error().stack.split('\n')[2] || '').replace(/.*main\.js[^:]*:(\d+).*/, 'linha $1'); killEnemy(e); } }
// dano já com a blindagem descontada, no veículo de outro jogador: quem aplica é o PC dele
function netHurt(v, d) { if (!(d > 0) || NET.apply || NET.ghost || v.net === 'fora') return; const x = ['h', v.ni, Math.round(d * 10) / 10]; if (NET.guest) netEv(...x); else Rede.manda({ k: 'e', l: [x] }, false, v.net); }
function hurtVehicle(v, d) { if (d <= 0 || NET.ghost) return; if (v.net) { if (NET.host) netHurt(v, d * (v.def.armor ?? 1)); return; } v.hitT = G.time; d *= v.def.armor ?? 1; /* blindagem absorve parte do choque */ if (v === player) damagePlayer(d); else if (v.alive) { v.hp -= d; if (v.hp <= 0) { v.alive = false; v.hp = 0; explode(v.pos, 3, { debris: true }); wreckVehicle(v); } } }
function collisionFx(at, E, n) {
  const s = clamp(Math.log10(E + 1) - 4.6, .25, 4);
  sfx('crash', s, at.clone());
  const k = Math.round(6 + s * 10);
  for (let i = 0; i < k; i++) FIRE.spawn(at.x, at.y, at.z, (n ? n.x : 0) * 10 + rand(-12, 12), rand(2, 14), (n ? n.z : 0) * 10 + rand(-12, 12), rand(.2, .5), .35, .1, 7, 5, 2, 3, 1, .2, 1, 0, 16);
  for (let i = 0; i < 2 + s * 2; i++) SMOKE.spawn(at.x, at.y, at.z, rand(-2, 2), rand(1, 3), rand(-2, 2), rand(1, 2), 1.5, 5 + s * 3, .3, .3, .3, .5, .5, .5, .5, .5, -1);
  if (s > 2.2) explode(at, s * .6, { debris: true });
  if (camDist(at) < 60) G.shake += Math.min(2, s * .4);
}
function updateCollisions(dt) {
  // 1) veículos x naves e rastejadores
  for (const v of vehicles) {
    if (!v.alive || v.net) continue; // veículo de outro jogador: a batida é calculada no PC dele
    const vc = centerOf(v, V3()), mv = v.def.mass;
    for (const e of enemies) {
      if (!e.alive || e.dying || e.netV || e.kind === 'power' || e.kind === 'drone') continue;
      const r = v.radius + e.def.radius * .6; _a.copy(e.pos).sub(vc); const d = _a.length();
      if (d >= r || d < 1e-3) continue;
      const n = _nC.copy(_a).divideScalar(d), me = e.def.mass;
      const vn = -_b.copy(e.vel).sub(v.vel).dot(n);           // velocidade de aproximação
      const wE = isFinite(mv) ? mv / (mv + me) : 1;            // quanto cada um se move na separação
      e.pos.addScaledVector(n, (r - d) * wE);
      if (v.cls !== 'turret') { v.pos.addScaledVector(n, -(r - d) * (1 - wE)); }
      if (vn > 1) {
        e.vel.addScaledVector(n, vn * 1.3 * wE);
        const crush = v.cls === 'tank' && !e.def.air && Math.abs(v.speed) > 5; // esmagar: o tanque passa por cima
        if (v.cls === 'heli') v.vel.addScaledVector(n, -vn * 1.3 * (1 - wE)); else if (v.cls === 'tank') v.speed *= crush ? .85 : .3;
        const E = impactEnergy(mv, me, vn), dmg = E / J_PER_HP;
        if (crush) { hurtEnemy(e, dmg * 4 + e.maxHp * .35); hurtVehicle(v, dmg * .15); collisionFx(_c.copy(vc).addScaledVector(n, v.radius), E, n); G.shake += .6; if (e.alive && !e.dying) e.pos.addScaledVector(n, 2); }
        else if (dmg > .5) { hurtVehicle(v, dmg); hurtEnemy(e, dmg); collisionFx(_c.copy(vc).addScaledVector(n, v.radius), E, n); if (v === player && dmg > 20) radio('Colisão! ' + Math.round(dmg) + ' de dano.'); }
      }
    }
  }
  if (NET.guest) return;
  // 2) inimigos x inimigos (mesmo meio: ar com ar, chão com chão)
  for (let i = 0; i < enemies.length; i++) {
    const a = enemies[i]; if (!a.alive || a.dying || a.kind === 'power' || a.t < 2 || a.netV) continue;
    for (let j = i + 1; j < enemies.length; j++) {
      const b = enemies[j]; if (!b.alive || b.dying || b.kind === 'power' || b.t < 2 || b.netV || a.def.air !== b.def.air) continue;
      const r = (a.def.radius + b.def.radius) * .5; _a.copy(b.pos).sub(a.pos); const d = _a.length();
      if (d >= r || d < 1e-3) continue;
      const n = _nC.copy(_a).divideScalar(d), ma = a.def.mass, mb = b.def.mass, vn = -_b.copy(b.vel).sub(a.vel).dot(n);
      a.pos.addScaledVector(n, -(r - d) * mb / (ma + mb)); b.pos.addScaledVector(n, (r - d) * ma / (ma + mb));
      if (vn > 2) {
        const J = 1.3 * vn / (1 / ma + 1 / mb); a.vel.addScaledVector(n, -J / ma); b.vel.addScaledVector(n, J / mb);
        const E = impactEnergy(ma, mb, vn), dmg = E / J_PER_HP;
        if (a.kind === 'drone') detonateDrone(a); else hurtEnemy(a, dmg);
        if (b.kind === 'drone') { if (b.alive) detonateDrone(b); } else hurtEnemy(b, dmg);
        collisionFx(_c.copy(a.pos).addScaledVector(n, d * .5), E, n);
        if (!a.alive || a.dying) break;
      }
    }
  }
  // 3) naves x prédios e morros
  for (const e of enemies) {
    if (!e.alive || e.dying || !e.def.air || e.netV || e.kind === 'power' || e.kind === 'drone' || e.kind === 'dropship') continue;
    const er = e.def.radius;
    for (const b of buildings) {
      if (!b.alive) continue;
      const dx = e.pos.x - b.pos.x, dz = e.pos.z - b.pos.z, hd = Math.hypot(dx, dz);
      if (hd > b.radius + er * .5 || e.pos.y > b.pos.y + b.height * .5 + er * .3) continue;
      const vn = Math.max(3, e.vel.length() * .8), E = impactEnergy(Infinity, e.def.mass, vn), dmg = E / J_PER_HP;
      G.dmgTag = 'inimigo_batendo'; damageBuilding(b, dmg, e.pos.clone()); G.dmgTag = null; hurtEnemy(e, dmg);
      collisionFx(_c.copy(e.pos), E, _b.set(dx / (hd || 1), 0, dz / (hd || 1)));
      if (e.alive && !e.dying) { e.pos.x = b.pos.x + dx / (hd || 1) * (b.radius + er * .5 + .5); e.vel.multiplyScalar(-.3); e.vel.y = Math.abs(e.vel.y) + 5; }
      break;
    }
    const gh = heightAt(e.pos.x, e.pos.z);
    if (e.alive && !e.dying && e.pos.y < gh + er * .3) {
      const vn = Math.max(-e.vel.y, e.vel.length() * .5), E = impactEnergy(Infinity, e.def.mass, vn);
      hurtEnemy(e, E / J_PER_HP); collisionFx(_c.set(e.pos.x, gh + 1, e.pos.z), E, null);
      if (e.alive && !e.dying) { e.pos.y = gh + er * .3; e.vel.y = Math.abs(e.vel.y) * .4; }
    }
  }
}
// veículo do jogador batendo em prédio: chamado pelo collideBuildings com a normal de saída
function vehBuildingHit(v, b, n) {
  const vn = -v.vel.dot(n); if (vn < 1.5) return;
  if (v.cls === 'tank') {
    // tanque de 55 t: dano direto na parede de 1% a 100% da estrutura, conforme a velocidade e o material
    const frac = clamp(Math.pow(vn / TANK.fwd, 2) * 1.25 / (b.res || 1), .01, 1);
    const at = _c.copy(v.pos).addScaledVector(n, -v.radius).setY(v.pos.y + 2);
    G.dmgTag = 'tanque_' + (v === player ? 'jogador' : 'ia') + '_batendo'; damageBuilding(b, b.maxHp * frac + .01, at.clone(), true); G.dmgTag = null;
    paperBurst(at, Math.round(6 + frac * 40), b.hex || '#b9b2a4', 2 + frac * 4, 1 + frac * 2, .1);
    const E = impactEnergy(v.def.mass, Infinity, vn);
    collisionFx(at, E, n); G.shake += .4 + frac * 1.6;
    hurtVehicle(v, E / J_PER_HP * .12); // a blindagem aguenta: o tanque leva pouco
    if (!b.alive) { v.speed *= .8; radio(b.name + ' derrubado pelo tanque!'); }   // passou por cima
    else v.speed *= frac > .5 ? .35 : -.2;                                         // parede aguentou: tranco
    return;
  }
  const E = impactEnergy(v.def.mass, Infinity, vn), dmg = E / J_PER_HP;
  hurtVehicle(v, dmg); G.dmgTag = v.kind + (v === player ? '_jogador' : '_ia') + '_batendo'; damageBuilding(b, dmg, v.pos.clone()); G.dmgTag = null;
  collisionFx(_c.copy(v.pos).addScaledVector(n, -v.radius).setY(v.pos.y + 2), E, n);
  if (v.cls === 'tank') v.speed *= -.25; else v.vel.addScaledVector(n, vn * 1.3);
}
function collideBuildings(p, r, air = false, onHit) {
  for (const b of buildings) {
    if (!b.alive || (b.lifted && (!air || p.y < bY(b)))) continue; // prédio no feixe do disco: passa por baixo
    if (air && p.y > b.pos.y + b.height * .6) continue;
    const dx = p.x - b.pos.x, dz = p.z - b.pos.z, d = Math.hypot(dx, dz), m = b.radius + r;
    if (d < m && d > 0.01) { p.x = b.pos.x + dx / d * m; p.z = b.pos.z + dz / d * m; if (onHit) onHit(b, _f.set(dx / d, 0, dz / d)); }
  }
}
// veículo contra veículo no chão: ninguém entra dentro de ninguém. A torreta não sai do lugar (base quadrada); os outros se
// empurram conforme a massa. O casco de quem anda conta como três círculos em fila (frente, meio e trás), para o nariz não furar.
const _hb = new THREE.Box3(), _hb2 = new THREE.Box3(), _hm = new THREE.Matrix4();
function hullHalf(v) { // [meia largura, meio comprimento] do casco, sem torre nem canhão
  if (v.def.hullHalf) return v.def.hullHalf; const root = v.m.hull || v.group; _hb.makeEmpty(); root.updateMatrixWorld(true); const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const go = o => { if (o === v.m.turret || o.isSprite || o.isLight || o.visible === false) return; if (o.isMesh && !(o.material && o.material.transparent)) { o.geometry.boundingBox || o.geometry.computeBoundingBox(); _hb.union(_hb2.copy(o.geometry.boundingBox).applyMatrix4(_hm.multiplyMatrices(inv, o.matrixWorld))); } o.children.forEach(go); }; go(root);
  const w = Math.max(-_hb.min.x, _hb.max.x), l = Math.max(-_hb.min.z, _hb.max.z); return v.def.hullHalf = isFinite(w) && isFinite(l) ? [clamp(w, 1, v.radius), clamp(l, 1.5, v.radius * 1.5)] : [v.radius * .6, v.radius]; }
function vehBlock(v) {
  const [w, l] = hullHalf(v), a = Math.max(0, l - w), fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
  for (const o of vehicles) {
    if (o === v || !o.alive || (o.cls !== 'turret' && o.pos.y - v.pos.y > 4) || v.pos.y - o.pos.y > 4.2) continue; // por cima (salto) ou voando: não encosta
    const dx = v.pos.x - o.pos.x, dz = v.pos.z - o.pos.z; if (dx * dx + dz * dz > 400) continue;
    const fixed = o.cls === 'turret' || o.net, half = 4.25 * o.group.scale.x, c = Math.cos(o.group.rotation.y), s = Math.sin(o.group.rotation.y); let px = 0, pz = 0, pen = 0;
    for (const k of [a, 0, -a]) { const x = dx + fx * k, z = dz + fz * k; let nx, nz, p;
      if (o.cls === 'turret') { const lx = x * c - z * s, lz = x * s + z * c, qx = clamp(lx, -half, half), qz = clamp(lz, -half, half); let ex = lx - qx, ez = lz - qz; const d = Math.hypot(ex, ez);
        if (d > 1e-4) { p = w - d; ex /= d; ez /= d; } else if (Math.abs(lx) > Math.abs(lz)) { p = w + half - Math.abs(lx); ex = Math.sign(lx) || 1; ez = 0; } else { p = w + half - Math.abs(lz); ex = 0; ez = Math.sign(lz) || 1; }
        nx = ex * c + ez * s; nz = -ex * s + ez * c; }
      else { const d = Math.hypot(x, z) || .01; p = w + (o.radius || 3) * .8 - d; nx = x / d; nz = z / d; }
      if (p > pen) { pen = p; px = nx; pz = nz; } }
    if (pen <= 0) continue;
    const mv = v.def.mass || 9000, mo = o.def.mass || 9000, share = fixed ? 1 : mo / (mv + mo), vn = -(v.vel.x * px + v.vel.z * pz);
    v.pos.x += px * pen * share; v.pos.z += pz * pen * share; if (!fixed) { o.pos.x -= px * pen * (1 - share); o.pos.z -= pz * pen * (1 - share); }
    slideStop(v, px, pz);
    if (vn > .5) { const head = Math.abs(fx * px + fz * pz); v.speed *= 1 - head * share * .5; if (vn > 4 && !((v.bumpCd || 0) > G.time)) { v.bumpCd = G.time + .5; sfx('hit', .6, v.pos); if (v === player) G.shake += Math.min(.6, vn * .04); } }
  }
}
// ---------- laser (instantâneo) e onda de choque do disco voador
const LASER_GEO = new THREE.CylinderGeometry(.12, .12, 1, 6, 1, true); LASER_GEO.translate(0, .5, 0); LASER_GEO.rotateX(Math.PI / 2);
const LASER_MAT = new THREE.MeshBasicMaterial({ color: '#7dffb0', transparent: true, opacity: .9, blending: THREE.AdditiveBlending, depthWrite: false });
const LASER_POOL = [];
function fireLaser(v, w, from, dir, src) {
  let best = null, bt = w.range || 900;
  for (const e of enemies) {
    if (!e.alive || e.dying) continue;
    const rel = _e.copy(e.pos).sub(from), tt = rel.dot(dir); if (tt < 0 || tt > bt) continue;
    if (rel.addScaledVector(dir, -tt).length() < e.radius * 1.1) { bt = tt; best = e; }
  }
  for (const b of buildings) { if (!b.alive) continue; const rel = _e.copy(b.pos).sub(from), tt = rel.dot(dir); if (tt > 0 && tt < bt && Math.hypot(rel.x - dir.x * tt, rel.z - dir.z * tt) < b.radius * .8 && from.y + dir.y * tt < bY(b) + b.height) { bt = tt; best = null; } }
  const end = _f.copy(from).addScaledVector(dir, bt);
  if (best) { G.curSrc = src; damageEnemy(best, w.dmg); G.curSrc = null; for (let i = 0; i < 4; i++) FIRE.spawn(end.x, end.y, end.z, rand(-6, 6), rand(-6, 6), rand(-6, 6), .12, 1.4, .3, 1, 6, 3, .4, 2, 1, 1, 0, 0); }
  const L = LASER_POOL.pop() || new THREE.Mesh(LASER_GEO, LASER_MAT.clone()); L.position.copy(from); L.lookAt(end); L.scale.set(1, 1, bt); L.material.opacity = .95; scene.add(L);
  fx.push({ t: 0, dur: .09, update(k) { L.material.opacity = .95 * (1 - k); L.scale.x = L.scale.y = 1 + k * 2; }, end() { scene.remove(L); LASER_POOL.push(L); } });
  if (Math.random() < .5) grabLight({ pos: from.clone() }, '#7dffb0', 300, .06);
  sfx('beep', .25);
}
function novaBlast(v, w) {
  const R0 = w.radius, at = v.pos.clone();
  explode(at, 5, { debris: false }); G.shake += 1.5; radio('ONDA DE CHOQUE!'); sfx('cannon', 1);
  for (const e of enemies.slice()) { if (!e.alive || e.dying) continue; const d = e.pos.distanceTo(at); if (d < R0 + e.radius) damageEnemy(e, w.dmg * clamp(1.2 - d / R0, .25, 1)); }
  // apelão, mas cobra o preço: atinge os próprios veículos e prédios por perto
  let fr = 0;
  for (const o of vehicles) { if (o === v || !o.alive) continue; const d = o.pos.distanceTo(at); if (d < R0) { hurtVehicle(o, w.dmg * .45 * (1 - d / R0)); fr++; } }
  for (const b of buildings) { if (!b.alive) continue; const d = Math.hypot(b.pos.x - at.x, b.pos.z - at.z); if (d < R0 + b.radius) damageBuilding(b, w.dmg * .25 * clamp(1 - d / (R0 + b.radius), .2, 1), at); }
  if (fr) radio('Cuidado: a onda de choque atingiu ' + fr + ' veículo(s) aliado(s)!');
  // anel de choque visível
  const ring = RING_POOL.pop() || new THREE.Mesh(RING_GEO, DUST_RING_MAT.clone()); ring.position.copy(at); ring.rotation.set(-Math.PI / 2, 0, 0); ring.material.color.set('#9dffd0'); scene.add(ring);
  fx.push({ t: 0, dur: .9, update(k) { const s = 2 + k * R0; ring.scale.set(s, s, s); ring.material.opacity = 1 - k; }, end() { ring.material.color.set('#9a8466'); scene.remove(ring); RING_POOL.push(ring); } });
}
// ============================================================ RAIOS: relâmpago com ramificações, clarão, trovão e fogo
// O caminho é uma linha quebrada (desvios maiores no meio) que solta galhos; cada trecho é um cilindro fino
// num InstancedMesh (núcleo branco-azulado + halo largo). O raio pisca: acende, apaga e descarrega de novo por outro caminho.
const BOLT_GEO = new THREE.CylinderGeometry(1, 1, 1, 5, 1, true).translate(0, .5, 0).rotateX(Math.PI / 2);
const BOLT_CORE_MAT = new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 3.3, 5), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false });
const BOLT_GLOW_MAT = new THREE.MeshBasicMaterial({ color: new THREE.Color(.45, .6, 2), transparent: true, opacity: .3, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false });
const BOLT_MAX = 700, BOLTS = [], _boltO = new THREE.Object3D();
const boltCore = new THREE.InstancedMesh(BOLT_GEO, BOLT_CORE_MAT, BOLT_MAX), boltGlow = new THREE.InstancedMesh(BOLT_GEO, BOLT_GLOW_MAT, BOLT_MAX);
for (const m of [boltCore, boltGlow]) { m.count = 0; m.frustumCulled = false; m.layers.set(1); scene.add(m); }
const flashEl = document.createElement('div');
flashEl.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:3;opacity:0;background:radial-gradient(circle at 50% 35%,rgba(235,240,255,.95),rgba(170,190,255,.55) 60%,rgba(120,140,255,.3))';
document.body.appendChild(flashEl);
function boltPath(a, b, w, depth, out) {
  const dir = b.clone().sub(a), L = dir.length(); if (L < 1) return;
  const n = Math.max(3, Math.min(40, Math.round(L / 6)));
  const up = Math.abs(dir.y) / L > .9 ? V3(1, 0, 0) : V3(0, 1, 0);
  const p1 = V3().crossVectors(dir, up).normalize(), p2 = V3().crossVectors(dir, p1).normalize();
  const amp = Math.min(L * .07, 14); let prev = a.clone();
  for (let i = 1; i <= n; i++) {
    const f = i / n, sw = amp * Math.sin(Math.PI * f);
    const p = i === n ? b.clone() : a.clone().addScaledVector(dir, f).addScaledVector(p1, rand(-1, 1) * sw).addScaledVector(p2, rand(-1, 1) * sw);
    out.push([prev, p, w * (1 - f * .35)]);
    if (depth < 2 && i < n - 1 && Math.random() < (depth ? .16 : .3)) { // galho
      const bl = L * rand(.12, .3) * (1 - f * .5), bdir = dir.clone().normalize().addScaledVector(p1, rand(-1, 1)).addScaledVector(p2, rand(-.6, .6)).normalize();
      const end = p.clone().addScaledVector(bdir, bl), gy = heightAt(end.x, end.z); if (end.y < gy) end.y = gy;
      boltPath(p, end, w * .45, depth + 1, out);
    }
    prev = p;
  }
}
function lightning(from, to, opt = {}) {
  const w = opt.w || .35, B = { from: from.clone(), to: to.clone(), t: 0, dur: opt.dur || .45, segs: [], extra: opt.extra || [] };
  B.build = () => { B.segs.length = 0; boltPath(B.from, B.to, w, 0, B.segs); for (const x of B.extra) boltPath(B.to, x, w * .6, 1, B.segs); };
  B.build(); BOLTS.push(B);
  const dc = camera.position.distanceTo(to), L0 = opt.light || 14000;
  grabLight({ pos: to.clone() }, '#cfe0ff', L0, .35);
  grabLight({ pos: from.clone().lerp(to, .5) }, '#b8c8ff', L0 * .5, .25);
  G.flashA = Math.max(G.flashA || 0, clamp(1.4 - dc / 900, .15, .9) * (opt.flash ?? 1)); // clarão na tela e no céu
  if (!opt.quiet) sfx('zap', 1.3, to);
  // trovão: o som chega depois do clarão (343 m/s), mais grave e longo quanto mais longe
  const delay = Math.min(3.5, dc / 343); if (!opt.quiet) setTimeout(() => sfx('thunder', clamp(1.7 - dc / 1500, .5, 1.7), to), delay * 1000 + 60);
  G.shake += clamp(.5 - dc / 1200, 0, .5);
  return B;
}
function updateBolts(dt) {
  let n = 0;
  for (let i = BOLTS.length - 1; i >= 0; i--) {
    const B = BOLTS[i]; B.t += dt; if (B.t >= B.dur) { BOLTS.splice(i, 1); continue; }
    const k = B.t / B.dur;
    if (!B.re && k > .32) { B.re = true; B.build(); if (Math.random() < .7) { G.flashA = Math.max(G.flashA || 0, .25); grabLight({ pos: B.to.clone() }, '#cfe0ff', 8000, .15); } }
    if ((k > .22 && k < .32) || (k > .8 && Math.random() < .5)) continue; // apagado entre as descargas / tremulando no fim
    for (const sg of B.segs) { if (n >= BOLT_MAX) break; const a = sg[0], b = sg[1], ww = sg[2], L = a.distanceTo(b);
      _boltO.position.copy(a); _boltO.lookAt(b); _boltO.scale.set(ww, ww, L); _boltO.updateMatrix(); boltCore.setMatrixAt(n, _boltO.matrix);
      _boltO.scale.set(ww * 4.5, ww * 4.5, L); _boltO.updateMatrix(); boltGlow.setMatrixAt(n, _boltO.matrix); n++; }
  }
  boltCore.count = boltGlow.count = n; if (n) boltCore.instanceMatrix.needsUpdate = boltGlow.instanceMatrix.needsUpdate = true;
  G.flashA = Math.max(0, (G.flashA || 0) - dt * 4.5);
  const fo = (G.flashA * .5).toFixed(3); if (flashEl.style.opacity !== fo) flashEl.style.opacity = fo;
  hemi.intensity = S.hemiInt * (1 - (S.shadowDark || 0) * .85) * (1 + (G.flashA || 0) * 5); // mesmo 'fill' do applyGfx (sem ele a luz do céu ficava 1,6–1,9× mais forte e as sombras lavadas)
}
// fogo no chão onde o raio caiu: queima por 'dur' s e fere o que estiver no raio 'r'
// fogo só visual (sem dano) no lugar de algo destruído: chamas baixas + fumaça, apagando aos poucos
function burnSpot(at, r = 3, dur = 8) {
  const P = at.clone(); P.y = Math.max(heightAt(P.x, P.z), region.water, P.y - 3);
  fx.push({ t: 0, dur, update(k) { const life = 1 - k * .75;
      if (Math.random() < .6 * S.particles + .1) FIRE.spawn(P.x + rand(-r * .5, r * .5), P.y + .3, P.z + rand(-r * .5, r * .5), rand(-.4, .4), rand(1.8, 4), rand(-.4, .4), rand(.35, .7), rand(1, 2.4) * life + .4, .3, 4.5, 1.8, .4, 1.2, .25, .05, .9, .5, -3);
      if (Math.random() < .22) SMOKE.spawn(P.x + rand(-1.5, 1.5), P.y + 1.5, P.z + rand(-1.5, 1.5), rand(-.4, .4), rand(1.6, 2.8), rand(-.4, .4), rand(2.5, 4), 1.6, 6.5, .12, .11, .1, .3, .29, .28, .5, .4, -1);
    }, end() {} });
}
function ignite(at, owner, dps, dur = 6, r = 7) {
  const P = at.clone(); P.y = Math.max(heightAt(P.x, P.z), region.water); let acc = 0;
  fx.push({ t: 0, dur, update(k, dt) {
      const life = 1 - k;
      if (Math.random() < .8) FIRE.spawn(P.x + rand(-r * .4, r * .4), P.y + .3, P.z + rand(-r * .4, r * .4), rand(-.5, .5), rand(2, 5), rand(-.5, .5), rand(.4, .8), rand(1.5, 3) * life + .5, .3, 4.5, 1.8, .4, 1.2, .25, .05, .9, .5, -3);
      if (Math.random() < .25) SMOKE.spawn(P.x + rand(-2, 2), P.y + 2, P.z + rand(-2, 2), rand(-.5, .5), rand(2, 3), rand(-.5, .5), rand(2, 3.5), 2, 7, .12, .11, .1, .3, .29, .28, .5, .4, -1);
      acc += dt || 0; if (acc < .25) return; const q = acc * dps; acc = 0;
      if (owner === 'p') { for (const e of enemies.slice()) if (e.alive && !e.dying && e.hostile && e.pos.distanceTo(P) < r + e.radius) damageEnemy(e, q); }
      else { G.dmgTag = 'fogo_raio';
        for (const b of buildings) if (b.alive && Math.hypot(b.pos.x - P.x, b.pos.z - P.z) < r + b.radius && P.y < bY(b) + b.height + 2) damageBuilding(b, q, P);
        G.dmgTag = null; for (const v of vehicles) if (v.alive && v.pos.distanceTo(P) < r + v.radius) hurtVehicle(v, q); }
    }, end() {} });
}
// raio perseguidor do Disco do jogador: EVOLUI com o uso. Cada abate com o raio dá experiência (salva entre missões);
// a cada nível o raio ganha mais um braço (atinge vários inimigos ao mesmo tempo) e +150 m de alcance.
const RAIO_XP = [0, 12, 35, 75, 140, 240, 380]; // abates para chegar a cada nível (1–7)
const raioSt = store.get('ch_raio', { xp: 0 });
function raioLvl() { let l = 1; while (l < RAIO_XP.length && raioSt.xp >= RAIO_XP[l]) l++; return l; }
function raioXp(n) { const l0 = raioLvl(); raioSt.xp += n; store.set('ch_raio', raioSt); const l1 = raioLvl();
  if (l1 > l0) { radio('Raio do disco evoluiu: nível ' + l1 + ' — ' + (l1 + 1) + ' braços, alcance ' + raioRange({ range: 800 }, l1) + ' m'); sfx('power', 1); } }
const raioRange = (w, l = raioLvl()) => (w.range || 800) + (l - 1) * 150;
function boltShot(v, w, from, src, tgt) {
  const lvl = src === 'sup' ? 1 : raioLvl(), arms = 1 + lvl, range = raioRange(w, lvl);
  const dir = (src === 'sup' ? v.gunDir.clone() : G.aimPoint.clone().sub(from)).normalize();
  // alvos: o travado (ou o mais alinhado com a mira) e mais 'arms-1' dentro de um cone que abre com o nível
  let T = tgt && tgt.alive && !tgt.dying ? tgt : (src !== 'sup' && G.locked && G.lock && G.lock.alive && !G.lock.dying ? G.lock : null);
  if (!T) T = acquireMissileTarget(from, dir, 22 * DEG, range);
  const cone = (25 + lvl * 8) * DEG, list = [];
  if (T) { list.push(T);
    const cand = [];
    for (const e of enemies) { if (e === T || !e.alive || e.dying || !e.hostile) continue; _g.copy(e.pos).sub(from); const d = _g.length(); if (d > range) continue; const a = _g.normalize().angleTo(dir); if (a < cone) cand.push([a + d / range * .3, e]); }
    cand.sort((a, b) => a[0] - b[0]); for (const c of cand) { if (list.length >= arms) break; list.push(c[1]); } }
  if (!list.length) { // nada na mira: descarrega no chão e incendeia
    const to = src === 'sup' ? from.clone().addScaledVector(dir, range * .5) : G.aimPoint.clone();
    if (to.distanceTo(from) > range) to.copy(from).addScaledVector(dir, range);
    const gy = heightAt(to.x, to.z); if (to.y < gy) to.y = gy;
    lightning(from, to, { w: .45 }); ignite(to, 'p', 18, 6, 7); return;
  }
  // um braço por alvo, todos saindo do disco no mesmo instante
  list.forEach((e, i) => lightning(from, centerOf(e, V3()), { w: i ? .32 : .45, flash: i ? .4 : 1, quiet: i > 0 }));
  G.curSrc = src === 'sup' ? 'sup' : null; G.curSrcV = v.kind;
  let kills = 0;
  for (const e of list) { const was = e.alive && !e.dying; damageEnemy(e, w.dmg); if (was && (!e.alive || e.dying)) kills++; if (!e.def.air) ignite(e.pos, 'p', 18, 5, 6); }
  G.curSrc = null;
  if (kills && src !== 'sup') raioXp(kills);
}
// RAIO ABDUTOR do Disco (segurar o botão direito): tubo cônico de luz sob o disco, com anéis de energia subindo.
// Puxa para cima o que estiver dentro do cone (inimigos de terra e de ar), centraliza no eixo e vai desintegrando;
// quem chega ao disco é destruído. Soltar o botão (ou acabar a energia) solta o inimigo, que cai.
const TRACTOR_MAT = new THREE.ShaderMaterial({
  uniforms: { uT: { value: 0 }, uOp: { value: 0 }, uCol: { value: new THREE.Color(.55, 1.6, 1.25) } },
  vertexShader: `varying vec2 vUv; varying vec3 vN; varying vec3 vV; void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(position,1.); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }`,
  fragmentShader: `uniform float uT; uniform float uOp; uniform vec3 uCol; varying vec2 vUv; varying vec3 vN; varying vec3 vV;
    void main(){ float edge = 1. - abs(dot(normalize(vN), normalize(vV)));
      float core = .35 + .65 * pow(edge, 1.6);                       // bordas do tubo mais claras, miolo translúcido
      float bands = .75 + .25 * sin((vUv.y * 26. - uT * 5.) );        // faixas subindo
      float fall = smoothstep(0., .25, vUv.y) * (1. - .45 * vUv.y);   // some perto do chão, mais forte em cima
      float a = core * bands * fall * uOp * .55;
      gl_FragColor = vec4(uCol * (0.6 + edge * 1.4), a); }`,
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide
});
const TRACTOR_GEO = new THREE.CylinderGeometry(1, 1, 1, 40, 1, true).translate(0, -.5, 0); // topo em y=0, base em y=-1
const tractorMesh = new THREE.Mesh(TRACTOR_GEO, TRACTOR_MAT); tractorMesh.visible = false; tractorMesh.layers.set(1); scene.add(tractorMesh);
const TRING_MAT = new THREE.MeshBasicMaterial({ color: new THREE.Color(.8, 2.6, 2), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide });
const TRINGS = []; for (let i = 0; i < 5; i++) { const r = new THREE.Mesh(new THREE.TorusGeometry(1, .035, 6, 48), TRING_MAT.clone()); r.rotation.x = Math.PI / 2; r.visible = false; r.layers.set(1); scene.add(r); TRINGS.push(r); }
const TR = { on: 0, t: 0, top: V3(), H: 0, R0: 2.2, R1: 20, light: null, humT: 0 };
function beamLightOff() { if (TR.light && TR.light.follow === TR.lf) { TR.light.follow = null; TR.light.t = 0; TR.light.dur = .3; } TR.light = null; } // a luz no chão apaga em 0,3 s (antes ficava ~90 s acesa onde o feixe parou)
function beamOff() { TR.on = 0; tractorMesh.visible = false; for (const r of TRINGS) r.visible = false; beamLightOff(); } // trocou de veículo, o Disco caiu ou a missão acabou: o tubo e os anéis não ficam congelados no ar
function tractorBeam(v, w, want, dt) {
  const wi = 1;
  const carrying = !!(v.load && v.load.length); // levando carga o feixe gasta pouco (33–66 s); procurando/abduzindo, ~12 s
  if (want && v.ammo[wi] > 0) { v.ammo[wi] = Math.max(0, v.ammo[wi] - (carrying ? 1.5 * (1 + cargoMass(v)) : 8) * dt); v.reloadT[wi] = 0; } else want = false;
  if (carrying && want && v.ammo[wi] < 15 && !TR.lowTip) { TR.lowTip = true; radio('Energia do feixe acabando: desça e solte a carga antes que ela caia.'); sfx('alarm', .5); } else if (v.ammo[wi] > 50) TR.lowTip = false;
  TR.on = clamp(TR.on + (want ? 6 : -5) * dt, 0, 1); TR.t += dt;
  const vis = TR.on > .01;
  tractorMesh.visible = vis; for (const r of TRINGS) r.visible = vis;
  if (!vis) { beamLightOff(); return; }
  const gy = Math.max(heightAt(v.pos.x, v.pos.z), region.water);
  TR.top.copy(v.pos); TR.top.y -= 1.6;
  TR.H = clamp(TR.top.y - gy, 4, 180); TR.R1 = 6 + TR.H * .32; // cone: estreito no disco, largo no chão
  // cilindro de raios diferentes: reescala por vértice não dá; usa o topo/base pelo shader de cone simples
  tractorMesh.position.copy(TR.top); tractorMesh.scale.set(TR.R1, TR.H, TR.R1);
  if (!tractorMesh.userData.coned) { const pos = TRACTOR_GEO.attributes.position; for (let i = 0; i < pos.count; i++) { const y = pos.getY(i), k = -y; const f = (TR.R0 / 20) + (1 - TR.R0 / 20) * k; pos.setX(i, pos.getX(i) * f); pos.setZ(i, pos.getZ(i) * f); } pos.needsUpdate = true; TRACTOR_GEO.computeVertexNormals(); tractorMesh.userData.coned = true; }
  TRACTOR_MAT.uniforms.uT.value = TR.t; TRACTOR_MAT.uniforms.uOp.value = TR.on;
  TRINGS.forEach((r, i) => { const k = ((TR.t * .45 + i / TRINGS.length) % 1); const y = 1 - k; // sobe do chão até o disco
    const rad = TR.R1 * (TR.R0 / 20 + (1 - TR.R0 / 20) * y) * .98; r.position.set(TR.top.x, TR.top.y - TR.H * y, TR.top.z); r.scale.set(rad, rad, rad);
    r.material.opacity = TR.on * Math.sin(k * Math.PI) * .9; });
  TR.lf ||= { pos: V3() }; TR.lf.pos.set(v.pos.x, gy + 2, v.pos.z); // luz no chão (a vaga pode ser tomada por outra explosão: pega de novo)
  if (!TR.light || TR.light.follow !== TR.lf) TR.light = grabLight(TR.lf, '#7dffd8', 2600, 99);
  if ((TR.humT -= dt) <= 0) { sfx('sonic', .35, v.pos); TR.humT = .55; }
  if (Math.random() < .5) FIRE.spawn(v.pos.x + rand(-TR.R1 * .6, TR.R1 * .6), gy + .5, v.pos.z + rand(-TR.R1 * .6, TR.R1 * .6), 0, rand(6, 14), 0, rand(.6, 1.2), .5, .1, .6, 2.6, 2, .1, .5, .4, .8, 0, -2); // faíscas subindo
  if (!want || TR.on < .5) return; // só pega com o feixe já formado (senão pega e larga no mesmo instante)
  for (const e of enemies) { // drones dentro do cone sobem girando até o disco e se desfazem (abdução)
    if (e.kind !== 'drone' || !e.alive || e.dying || e.abduct > 0) continue; const h = TR.top.y - e.pos.y; if (h < 1 || h > TR.H + 2) continue;
    const rr = TR.R1 * (TR.R0 / 20 + (1 - TR.R0 / 20) * h / TR.H); if (Math.hypot(e.pos.x - TR.top.x, e.pos.z - TR.top.z) > rr * .9) continue;
    e.abduct = 4; e.abBy = v; e.diving = false; if (!TR.abTip) { TR.abTip = true; radio('Drone no feixe! Segure até ele chegar ao disco.'); } }
  if (TR.cargo) return; // pessoa subindo no feixe
  // pessoas (resgate a pé, com infantaria): quem está esperando dentro do cone sobe antes das cargas
  if (RESC.on && !(v.load && v.load.length)) { let bu = null, bd = TR.R1 * .85; for (const u of INF.units) { if (u.role !== 'civil' || u.civ.st !== 'wait') continue; const d = Math.hypot(u.m.position.x - v.pos.x, u.m.position.z - v.pos.z); if (d < bd) { bd = d; bu = u; } } if (bu) { pickPerson(bu, v); return; } }
  beamPick(v, dt); // TRANSPORTE: o que couber no cone (várias cargas; prédio pequeno da base parado em cima)
}
// ---- CARGA (pedido do Thales, 13/12): o feixe do Disco segura VÁRIAS coisas enquanto o botão direito estiver apertado —
// até 3 pesadas (contêiner, cápsula), 1 muito pesada (um prédio pequeno da base) ou várias leves (caixas, tambores) — e larga
// tudo ao soltar. Cheio demais, de vez em quando uma escapa (mais rápido e nas curvas, mais fácil); o peso deixa o disco mais
// lento e ele sobe devagar. Bigfoot, Aerodeslizador e Buggy levam na caçamba (encostar devagar na carga; descarregam sozinhos
// parados no anel de entrega); o Helicóptero leva uma no gancho (pairar baixo em cima; pousar a carga no anel solta o gancho).
const CARGO_TYPES = { crate: true };
// peso (t), vagas no feixe do Disco (12 ao todo) e comprimento na caçamba (m). Pesquisa (13/12): o feixe ficou entre o CH-53K
// (16 t no gancho) e o Mi-26 (20 t); as vagas seguem o Medivac do StarCraft II ("8 pequenas, 4 médias, 2 grandes ou 1 massiva").
const CARGO_CLS = { conteiner: { w: 6, v: 4, len: 3.6 }, capsula: { w: 1.5, v: 4, len: 3.4 }, caixa: { w: .5, v: 1, len: 2.5 }, tambor: { w: .8, v: 1, len: 2.3 }, caixapreta: { w: .05, v: 1, len: 1.8 } };
const BEAM = { cap: 18, slots: 12 }; // feixe: 3 pesadas (contêiner ou cápsula), ou 1 prédio pequeno, ou 12 leves; mistura vale (2 pesadas + 4 leves...)
const BLD_MAX_R = 10.5;              // prédios até este raio cabem no feixe (Radar, Combustível, Mineração, Munição, Gerador)
const CARRY = { saucer: { cap: BEAM.cap }, heli: { cap: 6, sling: 9 },
  bigfoot: { cap: 12, bed: { y: 3.5, z0: 1.1, len: 7.7 } }, hover: { cap: 6, bed: { y: 2.4, z0: 1.4, len: 4.2 } }, corisco: { cap: 1.5, bed: { y: 1.9, z0: .3, len: 2.7 } } };
const CARGO = { zones: [], got: {}, people: 0, lost: 0, falling: [], marks: [], items: [] };
const CARGO_NAME = { caixa: 'caixa de suprimentos', tambor: 'tambores de combustível', caixapreta: 'caixa-preta', conteiner: 'contêiner', capsula: 'cápsula' };
const cargoCls = o => CARGO_CLS[o.cargo] || CARGO_CLS.caixa;
const cargoW = o => o.isBuilding ? BEAM.cap : (o.w ?? cargoCls(o).w);
const cargoV = o => o.isBuilding ? BEAM.slots : cargoCls(o).v;
const cargoLen = o => o.isBuilding ? 99 : cargoCls(o).len;
const cargoH = o => o.isBuilding ? o.height * (o.mesh.scale.y || 1) : (o.h || 2);
const cargoName = o => o.isBuilding ? o.name : o.cargo === 'conteiner' && o.res ? 'contêiner de ' + RES_INFO[o.res].nome : CARGO_NAME[o.cargo] || 'caixa';
const capFirst = t => t[0].toUpperCase() + t.slice(1);
const tons = x => String(+x.toFixed(1)).replace('.', ',');
const loadW = v => (v.load || []).reduce((s, o) => s + cargoW(o), 0);
const loadV = v => (v.load || []).reduce((s, o) => s + cargoV(o), 0);
const loadLen = v => (v.load || []).reduce((s, o) => s + cargoLen(o) + .3, 0);
function cargoMass(v) { const C = CARRY[v.kind]; return C && v.load && v.load.length ? Math.min(1, loadW(v) / C.cap) : 0; } // peso no voo (0..1)
function cargoFill(v) { if (!v.load || !v.load.length) return 0; return v.kind === 'saucer' ? Math.min(1, Math.max(loadW(v) / BEAM.cap, loadV(v) / BEAM.slots)) : cargoMass(v); } // lotação
function cargoZoneAt(x, z) { for (const q of CARGO.zones) if (Math.hypot(x - q.x, z - q.z) < q.r) return q; return null; }
function cargoGround(o) { return Math.max(heightAt(o.x, o.z), region.water); }
function envUngrid(o) { const c = ENV.grid.get(envKey(o.x, o.z)); if (c) { const i = c.indexOf(o); if (i >= 0) c.splice(i, 1); } }
function envRegrid(o) { const k = envKey(o.x, o.z); if (!ENV.grid.has(k)) ENV.grid.set(k, []); const c = ENV.grid.get(k); if (!c.includes(o)) c.push(o); }
function cargoGrab(o, v) {
  if (o.isBuilding) { o.x = o.mesh.position.x; o.z = o.mesh.position.z; o.cy = bY(o); o.lifted = true; if (o.blob) o.blob.visible = false; }
  else { envUngrid(o); const y0 = o.y ?? heightAt(o.x, o.z); o.offs = (o.objs || []).map(m => m.position.clone().sub(V3(o.x, y0, o.z))); o.cy = y0; }
  o.cvy = 0; o.carried = true; o.carriedBy = v; o.falling = false;
  (v.load ||= []).push(o);
}
function cargoPlace(o) { if (o.isBuilding) { bldPlace(o); return; } (o.objs || []).forEach((m, i) => { const f = o.offs[i]; m.position.set(o.x + f.x, o.cy + f.y, o.z + f.z); if (o.rot !== undefined) m.rotation.y = o.rot; }); }
function cargoRelease(v, o, slip) { // solta: cai (escorregou do feixe cheio: o feixe ainda freia a queda)
  const L = v.load || [], i = L.indexOf(o); if (i >= 0) L.splice(i, 1);
  o.carriedBy = null; o.cvy = 0; o.gAcc = o.isBuilding || o.mamute ? 16 : slip ? 12 : 22; o.falling = true; // escorregou: o feixe ainda freia (de até ~20 m não quebra)
  if (!o.isBuilding && o.alive) for (const m of o.objs || []) m.visible = true;
  if (!CARGO.falling.includes(o)) CARGO.falling.push(o);
}
function cargoFallStep(dt) {
  for (let k = CARGO.falling.length - 1; k >= 0; k--) { const o = CARGO.falling[k];
    if (o.carriedBy || (!o.alive && !o.isBuilding)) { CARGO.falling.splice(k, 1); continue; }
    const gy = o.isBuilding ? bldGround(o) : cargoGround(o);
    o.cvy -= o.gAcc * dt; o.cy += o.cvy * dt;
    if (o.cy <= gy) { CARGO.falling.splice(k, 1); cargoLand(o, gy, -o.cvy); } else cargoPlace(o);
  }
}
function cargoLand(o, gy, fall) {
  o.cy = gy; o.falling = false; o.carried = false; o.carriedBy = null;
  if (o.isBuilding) { bldLand(o, fall); return; }
  if (o.mamute) { mxMamLand(o, gy, fall); return; }
  o.y = gy; cargoPlace(o); envRegrid(o);
  const at = V3(o.x, gy, o.z);
  if (fall > 22) { o.hp = 0; destroyEnv(o, at); radio(capFirst(cargoName(o)) + ' caiu de muito alto e quebrou.'); return; }
  if (fall > 2) sfx('crash', .4, at);
  G.cargoDrops = (G.cargoDrops || 0) + 1; G.lastCargo = { x: o.x, z: o.z };
  if (o.trialCrate && TRIAL.on) trialDrop(o);
  if (o.supply && RESC.on && inRescueZone(o.x, o.z)) { o.alive = false; for (const m of o.objs || []) m.visible = false; RESC.crates++; if (G.res) { G.res.municao += 60; G.res.combustivel += 60; }
    radio(`Suprimentos entregues (${RESC.crates})! +60 munição, +60 combustível.`); sfx('beep'); }
  else if (o.cargo && cargoZoneAt(o.x, o.z)) cargoDeliver(o);
}
// entregue no anel: some num brilho verde e conta para o objetivo (recurso vai para o estoque; cápsula salva quem está dentro)
function cargoDeliver(o) {
  if (!o.alive) return; o.alive = false; envUngrid(o); if (o.beacon) o.beacon.visible = false;
  const k = o.cargo || 'caixa'; CARGO.got[k] = (CARGO.got[k] || 0) + 1;
  if (o.fromTruck && MX && MX.esc) MX.esc.saved++; // escolta: contêiner de caminhão destruído salvo
  let msg = `${capFirst(cargoName(o))} entregue`;
  if (o.res && G.res) { G.res[o.res] = (G.res[o.res] || 0) + (o.amt || 120); msg += ` (+${o.amt || 120} ${RES_INFO[o.res].nome})`; }
  if (o.people) { CARGO.people += o.people; msg += `: ${o.people} civis a salvo (${CARGO.people} no total)`; }
  if (o.supply || k === 'caixa') { if (G.res) { G.res.municao += 40; G.res.combustivel += 40; } }
  radio(msg + '.'); sfx('beep');
  const g = o.objs && o.objs[0];
  for (let i = 0; i < 18 * S.particles; i++) FIRE.spawn(o.x + rand(-1.5, 1.5), o.y + rand(0, 2), o.z + rand(-1.5, 1.5), rand(-1, 1), rand(4, 9), rand(-1, 1), rand(.5, .9), .45, .1, .3, 2.6, .9, .1, .8, .4, .6, 0, -3);
  if (g) { const s0 = g.scale.clone(); fx.push({ t: 0, dur: .9, update(t) { const k2 = Math.max(.01, 1 - t / .9); g.scale.set(s0.x * k2, s0.y * k2, s0.z * k2); g.position.y += .05; }, end() { for (const m of o.objs) m.visible = false; } }); }
  else for (const m of o.objs || []) m.visible = false;
}
// carga destruída: cápsula perde quem estava dentro; recurso se perde
function cargoBroken(o) {
  if (o.beacon) o.beacon.visible = false;
  if (o.carriedBy) { const L = o.carriedBy.load || [], i = L.indexOf(o); if (i >= 0) L.splice(i, 1); o.carriedBy = null; }
  if (o.people) { CARGO.lost += o.people; radio(`Cápsula destruída: ${o.people} civis perdidos.`); sfx('alarm', .6); }
  else if (o.cargo === 'caixapreta') radio('A caixa-preta foi destruída!');
}
// ---- Disco: pega o que couber no cone (o mais perto do centro primeiro, uma a cada 0,3 s); prédio só com o feixe vazio, parado em cima
function beamPick(v, dt) {
  const L = (v.load ||= []);
  if (L.some(o => o.isBuilding)) return;
  if ((TR.pickT = (TR.pickT || 0) - dt) > 0) return;
  const freeW = BEAM.cap - loadW(v), freeV = BEAM.slots - loadV(v), R = TR.R1 * .85; let best = null, bd = 1e9, big = null;
  envQuery(v.pos.x, v.pos.z, R, o => { if (!CARGO_TYPES[o.type] || !o.alive || o.carried || o.falling || o.locked) return; const d = Math.hypot(o.x - v.pos.x, o.z - v.pos.z); if (d > R) return;
    if (cargoW(o) > freeW + 1e-6 || cargoV(o) > freeV) { big = o; return; } if (d < bd) { bd = d; best = o; } });
  if (best) {
    cargoGrab(best, v); TR.pickT = .3; TR.slipCd = Math.max(TR.slipCd || 0, 2); sfx('power', .5, v.pos); // 2 s de carência após cada pega
    if (!TR.tipMulti) { TR.tipMulti = true; radio('Carga presa no feixe. Segure o botão direito para levar: dá para juntar até 3 pesadas ou 12 leves; soltar larga tudo.'); }
    else if (cargoFill(v) >= .999) radio(`Feixe lotado: ${L.length} carga${L.length > 1 ? 's' : ''} (${loadV(v)}/${BEAM.slots} vagas, ${tons(loadW(v))}/${BEAM.cap} t). Cheio assim, uma pode escapar: voe baixo e sem pressa.`);
    return;
  }
  if (big && L.length && cargoFill(v) < .999 && (!TR.fullTip || G.time - TR.fullTip > 6)) { TR.fullTip = G.time; radio(`Não cabe mais no feixe (${loadV(v)}/${BEAM.slots} vagas, ${tons(loadW(v))}/${BEAM.cap} t).`); }
  if (L.length) { TR.bldT = 0; return; }
  let b0 = null; for (const b of buildings) { if (!b.alive || b.civil) continue; if (Math.hypot(b.pos.x - v.pos.x, b.pos.z - v.pos.z) < Math.max(4.5, b.radius * .7)) { b0 = b; break; } }
  if (!b0 || Math.hypot(v.vel.x, v.vel.z) > 6) { TR.bldT = 0; return; }
  if (b0.radius > BLD_MAX_R) { if (!TR.bigTip || G.time - TR.bigTip > 8) { TR.bigTip = G.time; radio(`${b0.name}: grande demais para o feixe (só prédios pequenos).`); } return; }
  TR.bldT = (TR.bldT || 0) + dt;
  if (TR.bldT < 1.2) { if (!TR.bldTip) { TR.bldTip = true; radio(`Segure o feixe parado sobre o prédio para erguer: ${b0.name}.`); } return; }
  TR.bldT = 0; cargoGrab(b0, v); sfx('power', .9, v.pos); radio(`${b0.name} no feixe! Leve até o lugar novo e desça até ele encostar no chão antes de soltar.`);
}
function cargoStep(v, dt, holding) { // Disco: a cada quadro (o botão direito segura tudo)
  if (TR.cargo && TR.cargo.person) personCargo(v, TR.cargo, dt, holding); // resgate a pé (infantaria desligada por enquanto)
  const L = v.load; if (!L || !L.length) { TR.warn = null; return; }
  if (!holding) { TR.warn = null; for (const o of L.slice()) cargoRelease(v, o, false); return; }
  const fill = cargoFill(v), n = L.length, H = v.def.tune;
  TR.slipCd = Math.max(0, (TR.slipCd || 0) - dt);
  const yawRate = Math.abs(angDiff(v.yaw, TR.yaw0 ?? v.yaw)) / Math.max(dt, 1e-4); TR.yaw0 = v.yaw;
  // lotado (75% ou mais): de vez em quando uma escapa. Pesquisa: λ = 0,02·f·(1 + 1,5·s² + 3·c²), f = ((L − 0,75)/0,25)²,
  // s = velocidade/máxima, c = giro/máximo → cheio e parado, ~1 a cada 50 s; reto na máxima, ~20 s; na máxima e curvando, ~9 s
  let lam = 0;
  if (n >= 2 && fill >= .75 && !G.noSlip) { const f = Math.pow((fill - .75) / .25, 2), sp = Math.hypot(v.vel.x, v.vel.z) / Math.max(1, H.fwd * (1 - .35 * cargoMass(v))), c = Math.min(1.5, yawRate / H.yawMax);
    lam = .02 * f * (1 + 1.5 * sp * sp + 3 * c * c); }
  if (TR.warn) { // aviso: a carga treme e pisca 0,8 s; frear ou endireitar (taxa cai à metade) segura
    const w = TR.warn; w.t -= dt;
    if (!L.includes(w.o)) TR.warn = null;
    else if (lam < w.lam0 * .5) { TR.warn = null; for (const m of w.o.objs || []) m.visible = true; radio('Segurou a carga.'); }
    else if (w.t <= 0) { TR.warn = null; cargoRelease(v, w.o, true); TR.slipCd = 4; CARGO.slips = (CARGO.slips || 0) + 1; radio(`Carga demais no feixe: ${cargoName(w.o)} escapou!`); sfx('alarm', .4); }
  } else if (lam > 0 && !TR.slipCd && Math.random() < 1 - Math.exp(-lam * dt)) {
    const c = L.filter(o => !o.isBuilding), sw = o => o.cargo === 'conteiner' ? 1 : o.cargo === 'capsula' ? 1.5 : 3; // leves escapam mais
    let r = Math.random() * c.reduce((a, o) => a + sw(o), 0), who = null; for (const o of c) { r -= sw(o); if (r <= 0) { who = o; break; } }
    if (who) { TR.warn = { o: who, t: .8, lam0: lam }; radio(`${capFirst(cargoName(who))} balançando no feixe! Freie ou endireite.`); }
  }
  // posições: um anel girando devagar sob o disco; o prédio vai pendurado no centro
  L.forEach((o, i) => {
    const w = cargoW(o), rise = 14 * (1 - .45 * w / BEAM.cap), shaky = TR.warn && TR.warn.o === o;
    let tx = v.pos.x, tz = v.pos.z;
    if (L.length > 1) { const a = TR.t * .6 + i / L.length * TAU, r = 1.8 + L.length * .5; tx += Math.cos(a) * r; tz += Math.sin(a) * r; }
    o.x += (tx - o.x) * Math.min(1, 3 * dt); o.z += (tz - o.z) * Math.min(1, 3 * dt);
    o.cy += clamp(v.pos.y - 4 - cargoH(o) - o.cy, -20 * dt, rise * dt); o.cvy = 0;
    const gy = o.isBuilding ? bldGround(o) : cargoGround(o); if (o.cy < gy) o.cy = gy; // encostou no chão: pousa ainda presa ao feixe
    if (!o.isBuilding) o.rot = (o.rot ?? (o.objs && o.objs[0] ? o.objs[0].rotation.y : 0)) + dt * .8 / (1 + w / 2);
    if (shaky) { o.x += rand(-.3, .3); o.z += rand(-.3, .3); o.cy += rand(-.2, .2); }
    cargoPlace(o);
    if (shaky) { const vis = Math.floor(TR.warn.t * 12) % 2 === 0; for (const m of o.objs || []) m.visible = vis; }
  });
}
// quanto a carga pendura abaixo do veículo (o disco e o helicóptero não descem mais que isso: ela encosta no chão)
function cargoHang(v) { let h = 0; for (const o of v.load || []) h = Math.max(h, (v.kind === 'heli' ? CARRY.heli.sling : 4) + cargoH(o)); return h; }
// ---- prédio no feixe: move tudo junto (malha, centro, base, sombra no chão, rombos que ficam em coordenadas do mundo)
function moveBuilding(b, dx, dy, dz) {
  if (!dx && !dy && !dz) return;
  b.mesh.position.x += dx; b.mesh.position.y += dy; b.mesh.position.z += dz;
  b.pos.x += dx; b.pos.y += dy; b.pos.z += dz; b.baseY = bY(b) + dy;
  if (b.blob) { b.blob.position.x += dx; b.blob.position.z += dz; }
  const hl = b.holeList || [];
  for (const h of hl) { h.p.x += dx; h.p.y += dy; h.p.z += dz; }
  for (const p of b.holes || []) if (!hl.some(h => h.p === p)) { p.x += dx; p.y += dy; p.z += dz; }
  if (b.holeU) hl.forEach((q, i) => b.holeU.value[i].set(q.p.x, q.p.y, q.p.z, q.r));
}
function bldPlace(b) { moveBuilding(b, b.x - b.mesh.position.x, b.cy - bY(b), b.z - b.mesh.position.z); }
function bldGround(b) { const x = b.x ?? b.pos.x, z = b.z ?? b.pos.z, r = b.radius * .6; let s = heightAt(x, z); for (let k = 0; k < 4; k++) s += heightAt(x + Math.cos(k * Math.PI / 2) * r, z + Math.sin(k * Math.PI / 2) * r); return s / 5; }
function bldLand(b, fall) {
  b.lifted = false; b.carried = false; bldPlace(b);
  const y = bY(b); if (b.blob) { b.blob.position.y = y + .12; b.blob.visible = true; }
  envQuery(b.pos.x, b.pos.z, b.radius * .9, o => { if (!o.cargo && o.alive) destroyEnv(o, b.pos, true); }); // o que estava embaixo é esmagado
  for (let i = 0; i < 16 * S.particles; i++) { const a = rand(0, TAU); SMOKE.spawn(b.pos.x + Math.cos(a) * b.radius, y + .5, b.pos.z + Math.sin(a) * b.radius, Math.cos(a) * 5, rand(.5, 2), Math.sin(a) * 5, rand(1.5, 2.6), 2, 5, .55, .5, .42, .6, .56, .48, .5, 1, -1); }
  if (heightAt(b.pos.x, b.pos.z) < region.water - .4) { damageBuilding(b, b.hp + 1, b.pos, true); radio(`${b.name} afundou no rio.`); return; }
  if (fall > 12) { damageBuilding(b, b.maxHp * Math.min(1, (fall - 12) / 18), V3(b.pos.x, y + 1, b.pos.z), true); radio(`${b.name} caiu com força e ficou avariado.`); sfx('crash', 1, b.pos); }
  else { sfx('crash', .7, b.pos); radio(`${b.name} assentado no lugar novo.`); }
  G.shake = Math.max(G.shake, .25);
  for (const q of objectives) if (q.type === 'move' && !q.done && q.bld === b.name && b.alive && Math.hypot(b.pos.x - q.to[0], b.pos.z - q.to[1]) < (q.r || 30)) q.moved = true;
}
// ---- caçamba (Bigfoot, Aerodeslizador, Buggy): carrega parado ao lado da carga; descarrega parado no anel de entrega
function bedStep(v, C, dt) {
  const L = (v.load ||= []), B = C.bed, slow = Math.abs(v.speed || 0) < 3 && !v.air;
  if (v === player && slow) {
    let best = null, bd = 1e9;
    envQuery(v.pos.x, v.pos.z, v.radius + 9, o => { if (!CARGO_TYPES[o.type] || !o.alive || o.carried || o.falling) return; const d = Math.hypot(o.x - v.pos.x, o.z - v.pos.z) - o.r; if (d < v.radius + 4.5 && d < bd) { bd = d; best = o; } });
    const fitW = best && cargoW(best) + loadW(v) <= C.cap + 1e-6, fitL = best && loadLen(v) + cargoLen(best) <= B.len + .01;
    if (best && fitW && fitL) {
      v.loadT = (v.loadT || 0) + dt;
      if (v.loadT > .7) { v.loadT = 0; cargoGrab(best, v); sfx('power', .4, v.pos);
        radio(`${VEH_SHORT[v.kind]}: ${cargoName(best)} a bordo (${tons(loadW(v))}/${C.cap} t). Leve ao anel verde e pare lá dentro.`); }
    } else { if (best && (!v.fullTip || G.time - v.fullTip > 8)) { v.fullTip = G.time; radio(`${VEH_SHORT[v.kind]}: ${cargoName(best)} ${!fitW ? `pesa ${tons(cargoW(best))} t e ele leva ${C.cap} t` : 'não cabe na caçamba'}${L.length ? ' agora' : ''}.`); } v.loadT = 0; }
  } else v.loadT = 0;
  if (L.length && slow && cargoZoneAt(v.pos.x, v.pos.z)) { v.unT = (v.unT || 0) + dt; if (v.unT > .7) { v.unT = 0; bedUnload(v); } } else v.unT = 0;
  const s = Math.sin(v.yaw), c = Math.cos(v.yaw); let z = B.z0;
  for (const o of L) { const len = cargoLen(o), zc = z - len / 2; z -= len + .3;
    o.x = v.pos.x + s * zc; o.z = v.pos.z + c * zc; o.cy = v.pos.y + B.y; o.rot = v.yaw + (o.cargo === 'conteiner' || o.cargo === 'capsula' ? Math.PI / 2 : 0); cargoPlace(o); }
}
function bedUnload(v) {
  const L = v.load.slice(); v.load.length = 0; const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
  L.forEach((o, i) => { const off = -v.radius - 2.5 - i * 3.8; o.x = v.pos.x + s * off; o.z = v.pos.z + c * off; o.carriedBy = null; o.carried = false; o.falling = false;
    o.cy = o.y = cargoGround(o); cargoPlace(o); envRegrid(o); cargoDeliver(o); });
}
// ---- gancho do Helicóptero: pairar baixo sobre a carga (até 16 m) prende; a carga balança atrás; pousada no anel, solta
const _sl = new Float32Array(6);
function slingLine(v, o) {
  if (!v.sline) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3)); v.sline = new THREE.Line(g, new THREE.LineBasicMaterial({ color: '#2a2a28' })); v.sline.frustumCulled = false; world.add(v.sline); }
  v.sline.visible = !!o; if (!o) return;
  const a = v.sline.geometry.attributes.position; a.setXYZ(0, v.pos.x, v.pos.y - 1.2, v.pos.z); a.setXYZ(1, o.x, o.cy + cargoH(o), o.z); a.needsUpdate = true;
}
function slingStep(v, C, dt) {
  const L = (v.load ||= []), o = L[0], hsp = Math.hypot(v.vel.x, v.vel.z), agl = v.pos.y - Math.max(heightAt(v.pos.x, v.pos.z), region.water);
  if (!o) { slingLine(v, null);
    if (v !== player || agl > C.sling + 7 || hsp > 7) { v.hookT = 0; return; }
    let best = null, bd = 6.5; envQuery(v.pos.x, v.pos.z, 9, q => { if (!CARGO_TYPES[q.type] || !q.alive || q.carried || q.falling) return; const d = Math.hypot(q.x - v.pos.x, q.z - v.pos.z); if (d < bd) { bd = d; best = q; } });
    if (best && cargoW(best) <= C.cap) { v.hookT = (v.hookT || 0) + dt; if (v.hookT > .6) { v.hookT = 0; cargoGrab(best, v); v.hookGrace = 3; sfx('power', .4, v.pos); radio(`Gancho preso: ${cargoName(best)}. Pouse a carga no anel verde para soltar (fora dele, pouse e espere).`); } }
    else { if (best && (!v.fullTip || G.time - v.fullTip > 8)) { v.fullTip = G.time; radio(`O gancho leva ${C.cap} t: ${cargoName(best)} (${cargoW(best)} t) é pesada demais. Use o Disco.`); } v.hookT = 0; }
    return; }
  v.hookGrace = Math.max(0, (v.hookGrace || 0) - dt);
  const k = Math.min(1, 2.2 * dt); o.x += (v.pos.x - o.x) * k; o.z += (v.pos.z - o.z) * k; // pêndulo: a carga vem atrás
  { const dx = o.x - v.pos.x, dz = o.z - v.pos.z, dd = Math.hypot(dx, dz), mx = C.sling + 4; if (dd > mx) { o.x = v.pos.x + dx / dd * mx; o.z = v.pos.z + dz / dd * mx; } } // a corda segura: o Harpia ficou 2× mais rápido e a carga ia a 25–48 m
  const gy = cargoGround(o); o.cy += clamp(v.pos.y - C.sling - cargoH(o) - o.cy, -25 * dt, 12 * dt); if (o.cy < gy) o.cy = gy;
  o.rot = (o.rot ?? 0) + dt * .3; cargoPlace(o); slingLine(v, o);
  const rest = o.cy - gy < .6, z = cargoZoneAt(o.x, o.z);
  if (rest && hsp < 6 && !v.hookGrace) { v.relT = (v.relT || 0) + dt;
    if ((z && v.relT > .5) || v.relT > 2.5) { v.relT = 0; L.length = 0; slingLine(v, null); cargoLand(o, gy, 0); if (!z) radio(`${capFirst(cargoName(o))} pousada fora do anel de entrega.`); } }
  else v.relT = 0;
}
// ---- a cada quadro (missão em andamento): quedas, caçambas, gancho e o anel de entrega
function cargoTick(dt) {
  cargoFallStep(dt);
  for (const v of vehicles) {
    const L = v.load, C = CARRY[v.kind]; if (!C) continue;
    if (v.kind === 'saucer') { if (v !== player || !v.alive) { if (L && L.length) for (const o of L.slice()) cargoRelease(v, o, false); if (TR.on > 0 || tractorMesh.visible) beamOff(); } continue; } // trocou de veículo: o feixe apaga
    if (!v.alive) { if (L && L.length) { for (const o of L.slice()) { cargoRelease(v, o, false); if (!o.isBuilding) { o.hp -= o.maxHp * .5; if (o.hp <= 0) destroyEnv(o, v.pos); } } } if (v.sline) v.sline.visible = false; continue; }
    if (C.sling) slingStep(v, C, dt); else bedStep(v, C, dt);
  }
  for (const m of CARGO.marks) m.rotation.z += dt * .4;
}
function cargoReset() {
  beamOff();
  for (const v of vehicles) { if (v.load) v.load.length = 0; if (v.sline) v.sline.visible = false; }
  CARGO.falling.length = 0; CARGO.zones.length = 0; CARGO.marks.length = 0; CARGO.items.length = 0; CARGO.got = {}; CARGO.people = CARGO.lost = CARGO.slips = 0; CARGO.peopleTotal = 0;
  Object.assign(TR, { pickT: 0, bldT: 0, slipCd: 0, tipMulti: false, bldTip: false });
}
// anel de entrega (verde) no chão
function cargoZone(x, z, r = 15, name = 'heliponto') {
  const y = Math.max(heightAt(x, z), region.water) + .3, q = { x, z, r, name, y };
  const ring = new THREE.Mesh(new THREE.TorusGeometry(r - 1.5, .3, 6, 64), MK.glowG); ring.rotation.x = Math.PI / 2; ring.position.set(x, y, z); world.add(ring);
  const dash = new THREE.Mesh(new THREE.RingGeometry(r - 2.6, r - 2.1, 64, 1, 0, TAU), new THREE.MeshBasicMaterial({ color: '#4dff8a', transparent: true, opacity: .35, side: THREE.DoubleSide, depthWrite: false }));
  dash.rotation.x = -Math.PI / 2; dash.position.set(x, y + .02, z); world.add(dash); CARGO.marks.push(dash);
  CARGO.zones.push(q); return q;
}
// ---- modelos das cargas (uma Group por carga, para girar inteira)
const RES_INFO = { minerio: { nome: 'minério', cor: '#c9772e' }, energia: { nome: 'energia', cor: '#36d6ff' }, municao: { nome: 'munição', cor: '#d8cf45' }, combustivel: { nome: 'combustível', cor: '#e2523a' } };
function mkContainer(res) {
  const g = new THREE.Group(), body = new THREE.MeshStandardMaterial({ color: '#59633d', roughness: .75, metalness: .25 });
  g.add(box(3.4, 2.3, 2.3, body, 0, 1.15, 0));
  for (let i = 0; i < 7; i++) g.add(box(.08, 2.1, 2.36, M.dark, -1.5 + i * .5, 1.15, 0)); // nervuras
  g.add(box(3.46, .38, 2.4, new THREE.MeshStandardMaterial({ color: RES_INFO[res].cor, emissive: RES_INFO[res].cor, emissiveIntensity: .25, roughness: .5 }), 0, 1.85, 0)); // faixa do recurso
  g.add(box(.1, 2.1, 2.2, M.dark, 1.72, 1.15, 0));
  return g;
}
function mkPod() {
  const g = new THREE.Group(), hull = new THREE.MeshStandardMaterial({ color: '#d9d5cb', roughness: .5, metalness: .3 });
  const c = mesh(new THREE.CapsuleGeometry(1.05, 2.2, 6, 16), hull, 0, 1.35, 0); c.rotation.z = Math.PI / 2; g.add(c);
  const band = mesh(new THREE.CylinderGeometry(1.09, 1.09, .5, 16, 1, true), new THREE.MeshStandardMaterial({ color: '#ff7a1a', roughness: .5 }), 0, 1.35, 0); band.rotation.z = Math.PI / 2; g.add(band);
  const win = new THREE.MeshStandardMaterial({ color: '#ffe9a0', emissive: '#ffd36b', emissiveIntensity: 1.4 });
  for (const x of [-.9, .9]) for (const s of [-1, 1]) g.add(box(.5, .32, .06, win, x, 1.55, s * 1.03));
  for (const s of [-1, 1]) g.add(box(3, .12, .14, M.dark, 0, .12, s * .75)); // esquis
  const bea = mesh(new THREE.SphereGeometry(.16, 10, 8), new THREE.MeshBasicMaterial({ color: '#4dff8a' }), 0, 2.48, 0); g.add(bea);
  g.userData.beacon = bea; return g;
}
function mkBlackBox() {
  const g = new THREE.Group(), orange = new THREE.MeshStandardMaterial({ color: '#ff6a00', roughness: .45, metalness: .2, emissive: '#ff4a00', emissiveIntensity: .12 });
  g.add(rbox(1.6, 1.1, 1.2, .12, orange, 0, .55, 0));
  for (const x of [-.45, .45]) g.add(box(.12, 1.12, 1.22, new THREE.MeshStandardMaterial({ color: '#f2f2ea' }), x, .55, 0));
  const bea = mesh(new THREE.SphereGeometry(.13, 10, 8), new THREE.MeshBasicMaterial({ color: '#ff3a2a' }), 0, 1.22, 0); g.add(bea);
  g.userData.beacon = bea; return g;
}
function mkDrums() {
  const g = new THREE.Group(), red = new THREE.MeshStandardMaterial({ color: '#b8402c', roughness: .6, metalness: .3 });
  g.add(box(2.2, .16, 2.2, M.dark, 0, .08, 0));
  for (const [x, z] of [[-.52, -.52], [.52, -.52], [-.52, .52], [.52, .52]]) g.add(mesh(new THREE.CylinderGeometry(.45, .45, 1.3, 12), red, x, .81, z));
  return g;
}
// cria uma carga solta no chão (prop do cenário, tipo 'crate', que o feixe, a caçamba e o gancho reconhecem)
function addCargo(kind, x, z, opt = {}) {
  const y = cargoGround({ x, z });
  const g = kind === 'conteiner' ? mkContainer(opt.res || 'minerio') : kind === 'capsula' ? mkPod() : kind === 'caixapreta' ? mkBlackBox() : kind === 'tambor' ? mkDrums() : rbox(2.4, 2.4, 2.4, .35, M.camo, 0, 1.2, 0);
  const root = g; if (kind === 'caixa') root.position.set(x, y + 1.2, z); else root.position.set(x, y, z);
  root.rotation.y = opt.rot ?? rand(0, TAU); shadowAll(root); world.add(root);
  const dims = { conteiner: [2, 2.3], capsula: [1.9, 2.5], caixapreta: [1, 1.2], tambor: [1.4, 1.5], caixa: [1.4, 2.4] }[kind] || [1.4, 2.4];
  const hp = { conteiner: 160, capsula: 140, caixapreta: 220, tambor: 40, caixa: 30 }[kind] || 30;
  const o = addProp('crate', x, z, dims[0], dims[1], hp, [root], Object.assign({ cargo: kind, y, people: kind === 'capsula' ? 3 : 0 }, opt));
  const bea = root.userData && root.userData.beacon;
  if (bea) { o.beacon = bea; const red = kind === 'caixapreta'; smallStar(bea, red ? '#ff4a3a' : '#5dff9a', red ? 2.2 : 2, 10, () => (o.alive && ((G.time * (red ? 1.6 : 1.1)) % 1) < .45 ? .9 : 0), .1); }
  if (o.people) CARGO.peopleTotal += o.people;
  CARGO.items.push(o);
  return o;
}
// ============================================================ MISSÕES 10+ (pedido do Thales, 13/12)
// Escolta de caminhões, comboio aliado, base inimiga com o Mamute preso, sabotagem (torres de interferência), posição no
// morro e interceptação de coletores. Estado em MX/JAM: são `var` para não dar erro se algo os ler antes desta linha.
var MX = null, JAM = { on: false };
const MXM = {}; // materiais compartilhados das missões (não são descartados com o mundo)
function mxMat(k) {
  if (MXM[k]) return MXM[k];
  const fog = m => enemyFogMat(m, new Map()); // inimigo: a névoa pesa menos, como nas naves
  const m = k === 'purple' ? fog(new THREE.MeshStandardMaterial({ color: '#4a2a78', roughness: .48, metalness: .55 }))
    : k === 'purple2' ? fog(new THREE.MeshStandardMaterial({ color: '#25163c', roughness: .7, metalness: .4 }))
    : k === 'glowV' ? fog(new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, .9, 3.4) }))
    : k === 'dome' ? new THREE.MeshBasicMaterial({ color: '#b46cff', transparent: true, opacity: .16, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
    : k === 'truck' ? new THREE.MeshStandardMaterial({ color: '#56603b', roughness: .75, metalness: .25 })
    : k === 'lamp' ? new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 2.6, 1.6) })
    : k === 'hill' ? new THREE.MeshBasicMaterial({ color: '#ffd84a', transparent: true, opacity: .85, depthWrite: false })
    : k === 'col' ? new THREE.MeshBasicMaterial({ color: '#ffd84a', transparent: true, opacity: .1, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
    : k === 'colV' ? new THREE.MeshBasicMaterial({ color: '#c07aff', transparent: true, opacity: .1, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
    : new THREE.MeshBasicMaterial({ color: '#5dff9a', transparent: true, opacity: .1, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  m.userData.shared = true; return (MXM[k] = m);
}
const _mxp = new THREE.Vector3(), _mxd = new THREE.Vector3(), _mxn = new THREE.Vector3(), _mxb = new THREE.Vector3(), _mxc = new THREE.Vector3();
const _mxt = new THREE.Vector3(), _mxu = new THREE.Vector3(), _mxm = new THREE.Matrix4(), _mxq = new THREE.Quaternion();
function mxReset() {
  if (MX) {
    for (const v of MX.allies) { if (v.group.parent) v.group.parent.remove(v.group); disposeDeep(v.group); }
    const mv = MX.mam && MX.mam.v; if (mv && !vehicles.includes(mv)) { if (mv.group.parent) mv.group.parent.remove(mv.group); disposeDeep(mv.group); }
    for (const e of MX.defs) if (!e.disp) { e.disp = true; if (e.mesh.parent) e.mesh.parent.remove(e.mesh); disposeDeep(e.mesh); }
  }
  for (let i = SMALL_STARS.length - 1; i >= 0; i--) if (SMALL_STARS[i].mx) SMALL_STARS.splice(i, 1);
  MX = { on: false, sites: [], ring: null, route: null, out: null, trucks: [], esc: null, allies: [], conv: null, mam: null, base: null, defs: [], jams: [], flag: {}, icp: null, hill: null, tips: {}, smoke: [] };
  JAM.on = false;
}
mxReset();
// ---------- locais: plano, seco, longe de prédios, rampas, marcos e dos outros locais da missão
function mxFlat(x, z, r) { const h0 = heightAt(x, z); let d = 0; for (let k = 0; k < 8; k++) { const a = k * TAU / 8; d = Math.max(d, Math.abs(heightAt(x + Math.cos(a) * r, z + Math.sin(a) * r) - h0)); } return d; }
function mxDry(x, z, r) { if (heightAt(x, z) < region.water + 2) return false; for (let k = 0; k < 8; k++) { const a = k * TAU / 8; if (heightAt(x + Math.cos(a) * r, z + Math.sin(a) * r) < region.water + 1.2) return false; } return true; }
function mxFree(x, z, pad) {
  for (const b of buildings) if (Math.hypot(b.pos.x - x, b.pos.z - z) < b.radius + pad) return false;
  for (const r of RAMPS) if (Math.hypot((r.cx ?? r.sx) - x, (r.cz ?? r.sz) - z) < 45) return false;
  for (const l of LMARKS.list) if (Math.hypot(l.x - x, l.z - z) < 75) return false;
  for (const s of MX.sites) if (Math.hypot(s.x - x, s.z - z) < s.sep) return false;
  return true;
}
function mxSite(dmin, dmax, o = {}) {
  const R = o.r || 16, sep = o.sep || 120; let best = null, bs = -1e9;
  for (let i = 0; i < 700; i++) {
    const a = o.az !== undefined ? o.az + rand(-(o.spread ?? .7), o.spread ?? .7) : rand(0, TAU), d = rand(dmin, dmax);
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (Math.abs(x) > 1180 || Math.abs(z) > 1180 || !mxDry(x, z, R) || !mxFree(x, z, 35)) continue;
    const fl = mxFlat(x, z, R); if (fl > R * .25) continue;
    const h = heightAt(x, z), s = -fl * 2 + (o.high ? (h - region.baseH) * .3 : 0) + rand(0, 1.5);
    if (s > bs) { bs = s; best = { x, z, y: h, a, d, sep }; }
  }
  if (!best) { const a = o.az ?? rand(0, TAU), d = (dmin + dmax) / 2, x = Math.cos(a) * d, z = Math.sin(a) * d; best = { x, z, y: heightAt(x, z), a, d, sep }; }
  MX.sites.push(best); return best;
}
function mxClear(x, z, r) { envQuery(x, z, r, o => { if (o.alive && !o.cargo && !o.prop) hideEnv(o); }); }
// ---------- anel de entrega na beira da base, do lado do local (entra pela saída mais perto)
function mxExit(a) { let best = BASE_EXITS[0], bd = 9; for (const e of BASE_EXITS) { const d = Math.abs(angDiff(e, a)); if (d < bd) { bd = d; best = e; } } return best; }
function mxBaseRing(a) {
  const e = mxExit(a);
  for (const d of [86, 80, 92, 74, 98]) for (const off of [0, 7, -7, 14, -14]) {
    const b = e + off * DEG, x = Math.cos(b) * d, z = Math.sin(b) * d;
    if (buildings.some(q => Math.hypot(q.pos.x - x, q.pos.z - z) < q.radius + 17)) continue;
    if (Object.values(PADS).some(p => Math.hypot(p[0] - x, p[1] - z) < 19)) continue;
    if (mxFlat(x, z, 12) > 3 || !mxDry(x, z, 10)) continue;
    return { e, x, z, q: cargoZone(x, z, 15, 'base') };
  }
  const x = Math.cos(e) * 86, z = Math.sin(e) * 86; return { e, x, z, q: cargoZone(x, z, 15, 'base') };
}
// ---------- estrada: A* em grade de 10 m (mesma ideia da pista do MOBA, sem mexer nela) da boca da saída até o local
function mxPlan(e, s) {
  const C = 10, sx = Math.cos(e) * 142, sz = Math.sin(e) * 142;
  const x0 = Math.max(-1240, Math.min(sx, s.x) - 260), x1 = Math.min(1240, Math.max(sx, s.x) + 260);
  const z0 = Math.max(-1240, Math.min(sz, s.z) - 260), z1 = Math.min(1240, Math.max(sz, s.z) + 260);
  const NX = Math.floor((x1 - x0) / C) + 1, NZ = Math.floor((z1 - z0) / C) + 1, NN = NX * NZ;
  const H = new Float32Array(NN), cost = new Float32Array(NN);
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) H[j * NX + i] = heightAt(x0 + i * C, z0 + j * C);
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
    const k = j * NX + i, x = x0 + i * C, z = z0 + j * C;
    if (i === 0 || j === 0 || i === NX - 1 || j === NZ - 1 || Math.hypot(x, z) < 126 || H[k] < region.water + 1.5) { cost[k] = Infinity; continue; }
    const gx = (H[k + 1] - H[k - 1]) / (2 * C), gz = (H[k + NX] - H[k - NX]) / (2 * C), g2 = gx * gx + gz * gz;
    cost[k] = 30 * g2 + (g2 > .16 ? 6 : 0);
  }
  const pen = (x, z, rad, add) => { const i0 = Math.round((x - x0) / C), j0 = Math.round((z - z0) / C), n = Math.ceil(rad / C);
    for (let dj = -n; dj <= n; dj++) for (let di = -n; di <= n; di++) { const i = i0 + di, j = j0 + dj; if (i < 0 || j < 0 || i >= NX || j >= NZ || Math.hypot(di, dj) * C > rad) continue; cost[j * NX + i] += add; } };
  for (const o of ENV.list) if (o.prop && o.alive && !o.cargo && o.type !== 'barrier' && Math.hypot(o.x, o.z) > 126) pen(o.x, o.z, (o.r || 2) + 8, 6);
  for (const r of RAMPS) pen(r.cx ?? r.sx, r.cz ?? r.sz, 36, 12);
  for (const l of LMARKS.list) pen(l.x, l.z, 60, 20);
  for (const b of buildings) if (Math.hypot(b.pos.x, b.pos.z) > 126) pen(b.pos.x, b.pos.z, b.radius + 8, 500);
  const cell = (x, z) => clamp(Math.round((z - z0) / C), 1, NZ - 2) * NX + clamp(Math.round((x - x0) / C), 1, NX - 2);
  const st = cell(sx, sz), goal = cell(s.x, s.z), gi = goal % NX, gj = (goal / NX) | 0;
  if (!isFinite(cost[st])) cost[st] = 2; if (!isFinite(cost[goal])) cost[goal] = 2;
  const D = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
  const g = new Float32Array(NN).fill(Infinity), came = new Int32Array(NN).fill(-1), done = new Uint8Array(NN), hk = [], hf = [];
  const push = (k, pr) => { let i = hk.length; hk.push(k); hf.push(pr); while (i > 0) { const p = (i - 1) >> 1; if (hf[p] <= pr) break; hk[i] = hk[p]; hf[i] = hf[p]; i = p; } hk[i] = k; hf[i] = pr; };
  const pop = () => { const top = hk[0], lk = hk.pop(), lf = hf.pop(), n = hk.length;
    if (n) { let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i, fm = lf; if (l < n && hf[l] < fm) { m = l; fm = hf[l]; } if (r < n && hf[r] < fm) { m = r; fm = hf[r]; } if (m === i) break; hk[i] = hk[m]; hf[i] = hf[m]; i = m; } hk[i] = lk; hf[i] = lf; }
    return top; };
  g[st] = 0; push(st, 0);
  while (hk.length) {
    const k = pop(); if (done[k]) continue; done[k] = 1; if (k === goal) break;
    const i = k % NX, j = (k / NX) | 0;
    for (const [di, dj, dl] of D) {
      const ni = i + di, nj = j + dj; if (ni < 0 || nj < 0 || ni >= NX || nj >= NZ) continue;
      const q = nj * NX + ni; if (done[q] || cost[q] === Infinity) continue;
      const L = dl * C, gr = Math.abs(H[q] - H[k]) / L; if (gr > .42) continue; // rampa máxima ~23°
      const ng = g[k] + L * (1 + cost[q] + 25 * gr * gr);
      if (ng < g[q]) { g[q] = ng; came[q] = k; push(q, ng + Math.hypot(ni - gi, nj - gj) * C); }
    }
  }
  if (!done[goal]) return null;
  const path = []; for (let k = goal; k >= 0; k = came[k]) { path.push([x0 + (k % NX) * C, z0 + ((k / NX) | 0) * C]); if (k === st) break; }
  return path.reverse();
}
// pontos → 3 passadas de Chaikin (curvas suaves) → um ponto a cada 2 m; at(s) e dir(s) pela distância percorrida
function mxPath(pts) {
  let P = pts;
  for (let it = 0; it < 3; it++) { const Q = [P[0]]; for (let i = 0; i < P.length - 1; i++) { const a = P[i], b = P[i + 1]; Q.push([a[0] * .75 + b[0] * .25, a[1] * .75 + b[1] * .25], [a[0] * .25 + b[0] * .75, a[1] * .25 + b[1] * .75]); } Q.push(P[P.length - 1]); P = Q; }
  const out = [V3(P[0][0], 0, P[0][1])]; let need = 2;
  for (let i = 1; i < P.length; i++) {
    const ax = P[i - 1][0], az = P[i - 1][1], bx = P[i][0], bz = P[i][1], L = Math.hypot(bx - ax, bz - az); if (L < 1e-6) continue;
    let t0 = 0; while (L - t0 >= need) { t0 += need; const f = t0 / L; out.push(V3(ax + (bx - ax) * f, 0, az + (bz - az) * f)); need = 2; }
    need -= L - t0;
  }
  if (out.length < 2) out.push(V3(P[P.length - 1][0] + .5, 0, P[P.length - 1][1]));
  for (const p of out) p.y = Math.max(heightAt(p.x, p.z), region.water);
  const n = out.length;
  return { pts: out, len: (n - 1) * 2,
    at(s, o) { const f = clamp(s / 2, 0, n - 1.001), i = Math.floor(f); return o.lerpVectors(out[i], out[i + 1], f - i); },
    dir(s, o) { const i = clamp(Math.floor(s / 2), 0, n - 2); return o.subVectors(out[i + 1], out[i]).setY(0).normalize(); } };
}
// estrada da base (anel de entrega) até o local; o caminhão faz o caminho ao contrário
function mxRoad(R, s, back) {
  const mid = [Math.cos(R.e) * 104, Math.sin(R.e) * 104], plan = mxPlan(R.e, s);
  const P = [[R.x, R.z], mid, ...(plan || [[Math.cos(R.e) * 142, Math.sin(R.e) * 142]]), [s.x, s.z]];
  if (!plan) console.warn('[missões] estrada sem A*: linha reta até o local');
  return mxPath(back ? P.reverse() : P);
}
function mxClearRoad(R) { for (let i = 0; i < R.pts.length; i += 3) mxClear(R.pts[i].x, R.pts[i].z, 4.5); }
function mxRouteS(R, p) { // ponto da estrada mais perto de p (em metros desde o começo)
  const P = R.pts; let bi = 0, bd = 1e18;
  for (let i = 0; i < P.length; i += 3) { const d = (P[i].x - p.x) ** 2 + (P[i].z - p.z) ** 2; if (d < bd) { bd = d; bi = i; } }
  for (let i = Math.max(0, bi - 3); i <= Math.min(P.length - 1, bi + 3); i++) { const d = (P[i].x - p.x) ** 2 + (P[i].z - p.z) ** 2; if (d < bd) { bd = d; bi = i; } }
  return bi * 2;
}
// rumo + inclinação do chão → quaternion (a mesma conta do casco do tanque do jogador)
function mxOrient(obj, yaw, x, z, dt, k = 8) {
  const n = normalAt(x, z, _mxn);
  _mxb.set(Math.sin(yaw), 0, Math.cos(yaw)); _mxb.addScaledVector(n, -_mxb.dot(n)).normalize();
  _mxc.crossVectors(n, _mxb).normalize();
  _mxm.makeBasis(_mxc, n, _mxb); _mxq.setFromRotationMatrix(_mxm);
  if (dt === undefined) obj.quaternion.copy(_mxq); else obj.quaternion.slerp(_mxq, Math.min(1, dt * k));
}
// CASCO DA IA (correção 13/12): antes o tankGuard girava o GRUPO e o casco ficava com o giro da vaga — o tanque andava de lado
// e a torre apontava torto. Agora o grupo fica parado em 0 e só o casco gira (rumo + inclinação do chão), como no do jogador.
function aiHull(v, dt) {
  if (!v.m.hull) { v.group.rotation.y = v.yaw; return; }
  if (v.group.rotation.x || v.group.rotation.y || v.group.rotation.z) v.group.rotation.set(0, 0, 0);
  mxOrient(v.m.hull, v.yaw, v.pos.x, v.pos.z, dt);
}
function mxColumn(x, z, mat, h = 170, r = 3) { const y = Math.max(heightAt(x, z), region.water); const c = mesh(new THREE.CylinderGeometry(r, r, h, 12, 1, true), mat, x, y + h / 2, z); c.layers.set(1); world.add(c); return c; }

// ============================================================ montagem de cada missão (m.mx)
function mxSetup(m) {
  G.tier = { slices: [], cur: null }; // notas: as rajadas desta missão
  const X = m.mx; if (!X || m.arcade) return;
  MX.on = true;
  const run = (k, f) => { if (!X[k]) return; try { f(X[k]); } catch (err) { console.error('[missões] montagem ' + k + ':', err); } };
  run('res', mxSetupRes); run('shelters', mxSetupShelters); run('escort', mxSetupEscort); run('crash', mxSetupCrash);
  run('hill', mxSetupHill); run('outpost', mxSetupOutpost); run('jammers', mxSetupJammers);
  if (X.intercept) MX.icp = { kills: 0, esc: 0, spawned: 0 };
  applyVehLights(); mxCaptiveDark();
}
// t10: depósito de recursos (3 contêineres) longe da base
function mxSetupRes(R) {
  const s = mxSite(R.dmin, R.dmax, { r: 18 }); mxClear(s.x, s.z, 26); MX.site = s;
  MX.ring = mxBaseRing(s.a).q;
  const kinds = R.kinds || ['minerio', 'energia', 'combustivel', 'municao'];
  for (let i = 0; i < R.n; i++) { const a = i / R.n * TAU + rand(-.25, .25), r = 7 + rand(0, 2.5); addCargo('conteiner', s.x + Math.cos(a) * r, s.z + Math.sin(a) * r, { res: kinds[i % kinds.length], rot: a + Math.PI / 2 }); }
  mxColumn(s.x, s.z, mxMat('colG'));
}
// t12: abrigos com cápsulas de evacuação (3 civis em cada)
function mxSetupShelters(L) {
  const az = rand(0, TAU); MX.shelters = [];
  L.forEach((n, i) => {
    const s = mxSite(250, 520, { r: 14, az: az + i * TAU / L.length, spread: .55, sep: 170 }); mxClear(s.x, s.z, 24);
    const g = new THREE.Group(); g.position.set(s.x, s.y, s.z); g.rotation.y = rand(0, TAU);
    const dome = mesh(new THREE.SphereGeometry(6, 20, 10, 0, TAU, 0, Math.PI / 2), M.concrete, 0, -.4, 0); dome.scale.y = .6; g.add(dome);
    const ent = box(2.8, 2.6, 2, M.concrete, 0, 1.2, 5.4); ent.userData.keep = true; // a entrada segura a lâmpada: não some no desgaste
    g.add(ent, box(1.6, 2, .12, M.dark, 0, 1.1, 6.42), box(.5, .18, .5, mxMat('lamp'), 0, 2.7, 6.3));
    shadowAll(g); world.add(g);
    addProp('barrier', s.x, s.z, 6.2, 3.4, 900, [g], { y: s.y });
    for (let k = 0; k < n; k++) { const a = g.rotation.y + (k - (n - 1) / 2) * .7, r = 10.5; addCargo('capsula', s.x + Math.sin(a) * r, s.z + Math.cos(a) * r, { rot: a }); }
    MX.smoke.push({ x: s.x, y: s.y + 1, z: s.z, green: true }); MX.shelters.push(s);
  });
  MX.ring = mxBaseRing(MX.shelters[0].a).q;
}
// t13: comboio de 3 caminhões do posto avançado até a base
function mkTruck(res) {
  const g = new THREE.Group(), camo = mxMat('truck');
  g.add(box(2.3, .45, 8.4, M.dark, 0, 1.0, 0)); // chassi
  g.add(rbox(2.5, 2.2, 2.3, .25, camo, 0, 2.15, 2.75)); // cabine
  g.add(box(2.15, .8, .08, M.glass || M.dark, 0, 2.6, 3.92), box(2.7, .32, .5, M.dark, 0, 1.12, 4.1)); // para-brisa e para-choque
  for (const s of [-1, 1]) g.add(box(.34, .2, .1, mxMat('lamp'), s * .85, 1.55, 4.36)); // faróis (sem luz de verdade)
  const cont = mkContainer(res); cont.rotation.y = Math.PI / 2; cont.position.set(0, 1.25, -1.45); g.add(cont);
  const wheels = [], wg = new THREE.CylinderGeometry(.58, .58, .46, 12);
  for (const z of [2.9, -1.0, -2.6]) for (const s of [-1, 1]) { const w = mesh(wg, M.dark, s * 1.22, .58, z); w.rotation.z = Math.PI / 2; g.add(w); wheels.push(w); }
  shadowAll(g); world.add(g);
  return { g, pos: g.position, vel: V3(), radius: 4.2, alive: true, hp: 320, maxHp: 320, s: 0, sp: 0, res, wheels, cont, arrived: false, isTruck: true, yaw: 0, def: { name: 'Caminhão de carga', cam: { pivot: 2.2 } } };
}
function mxSetupEscort(E) {
  const s = mxSite(E.dmin, E.dmax, { r: 20 }); mxClear(s.x, s.z, 34); MX.site = s;
  const R = mxBaseRing(s.a); MX.ring = R.q;
  MX.route = mxRoad(R, s, true); mxClearRoad(MX.route); // do posto até o anel
  MX.esc = { need: E.need, arrived: 0, saved: 0, lost: 0, wait: 0, go: false, drops: [], stopT: 0 };
  const res = ['municao', 'combustivel', 'minerio'];
  for (let i = 0; i < E.n; i++) { const t = mkTruck(res[i % 3]); t.s = (E.n - 1 - i) * 18 + 4; MX.trucks.push(t); mxTruckPlace(t, 0); }
  mxColumn(s.x, s.z, mxMat('colG'));
}
// t14: cargueiro abatido (casco escuro do Colosso, meio enterrado) com a caixa-preta e 2 contêineres
function mxSetupCrash(C) {
  const s = mxSite(C.dmin, C.dmax, { r: 18 }); mxClear(s.x, s.z, 34); MX.site = s;
  MX.ring = mxBaseRing(s.a).q;
  const w = TEMPL.bomber.clone(), drop = [];
  w.traverse(o => { if (o.isSprite || o.isLight || o.isPoints) drop.push(o); else if (o.isMesh) o.material = M.ruin; });
  for (const o of drop) if (o.parent) o.parent.remove(o);
  w.position.set(s.x, s.y + 1.2, s.z); w.rotation.set(.16, rand(0, TAU), .32); world.add(w);
  addProp('wreck', s.x, s.z, 9, 5, 2400, [w], { y: s.y });
  const a = w.rotation.y;
  addCargo('caixapreta', s.x + Math.sin(a + 1.8) * 13, s.z + Math.cos(a + 1.8) * 13);
  addCargo('conteiner', s.x + Math.sin(a - 1.4) * 13, s.z + Math.cos(a - 1.4) * 13, { res: 'municao' });
  addCargo('conteiner', s.x + Math.sin(a + Math.PI) * 15, s.z + Math.cos(a + Math.PI) * 15, { res: 'municao' });
  addCargo('conteiner', s.x + Math.sin(a + .3) * 16, s.z + Math.cos(a + .3) * 16, { res: 'combustivel' });
  MX.smoke.push({ x: s.x, y: s.y + 3, z: s.z, black: true }, { x: s.x + 4, y: s.y + 2, z: s.z - 3, black: true });
}
// t15: morro para o Radar (anel amarelo) + segurar 90 s
function mxSetupHill(H) {
  const s = mxSite(H.dmin, H.dmax, { r: 16, high: true, sep: 90 }); mxClear(s.x, s.z, 26); MX.hill = s;
  const ring = new THREE.Mesh(new THREE.TorusGeometry(22, .45, 6, 72), mxMat('hill')); ring.rotation.x = Math.PI / 2; ring.position.set(s.x, s.y + .5, s.z); world.add(ring); MX.hillRing = ring;
  mxColumn(s.x, s.z, mxMat('col'));
  for (const o of objectives) { if (o.type === 'move') { o.to = [s.x, s.z]; o.r = o.r || 26; } if (o.type === 'hold') o.left = o.t; }
}
// t16: base avançada Ossari (M) com o Mamute preso num campo de força; comboio aliado de 2 tanques e 2 helicópteros
function mxSetupOutpost(P) {
  const s = mxSite(P.dmin, P.dmax, { r: 30, sep: 220 }); mxClear(s.x, s.z, 70); MX.base = s; MX.site = s;
  const R = mxBaseRing(s.a); MX.ring = R.q;
  MX.out = mxRoad(R, s, false); mxClearRoad(MX.out); // da base até a base Ossari
  // pilares roxos e barreiras (destrutíveis, como todo o cenário)
  for (let i = 0; i < 6; i++) {
    const a = i / 6 * TAU + .3, x = s.x + Math.cos(a) * 34, z = s.z + Math.sin(a) * 34, y = heightAt(x, z);
    const g = new THREE.Group(); g.position.set(x, y, z);
    g.add(box(1.5, 10, 1.5, mxMat('purple2'), 0, 5, 0), box(1.9, .5, 1.9, mxMat('purple'), 0, 10.2, 0), mesh(new THREE.OctahedronGeometry(.8, 0), mxMat('glowV'), 0, 11.2, 0));
    shadowAll(g); world.add(g); addProp('barrier', x, z, 1.4, 11, 420, [g], { y });
    const b = new THREE.Group(), a2 = a + TAU / 12, bx = s.x + Math.cos(a2) * 36, bz = s.z + Math.sin(a2) * 36, by = heightAt(bx, bz);
    b.position.set(bx, by, bz); b.rotation.y = -a2; b.add(box(1.2, 2.2, 7, mxMat('purple2'), 0, 1.1, 0)); shadowAll(b); world.add(b);
    addProp('barrier', bx, bz, 3.2, 2.2, 300, [b], { y: by });
  }
  mxCaptive(s);
  const dome = mesh(new THREE.SphereGeometry(15, 28, 14, 0, TAU, 0, Math.PI / 2), mxMat('dome'), s.x, s.y - .5, s.z); dome.layers.set(1); world.add(dome); MX.dome = dome;
  mxColumn(s.x, s.z, mxMat('colV'), 190, 4);
  const T = mxDef('eturret', s.x + 17, s.z - 11), K = mxDef('etank', s.x - 16, s.z + 10), Hh = mxDef('eheli', s.x + 5, s.z + 30);
  for (const e of [T, K, Hh]) e.mx.c = V3(s.x, s.y, s.z);
  MX.conv = { ph: 'wait', s: 0, t: 0 };
  ['tank', 'tank', 'heli', 'heli'].forEach((k, i) => mxAlly(k, i));
}
// o Mamute de verdade (veículo criado já no começo: luz nova no meio da missão recompilaria os shaders), fora da lista de veículos
function mxCaptive(s) {
  const v = createVehicle('heavy'), i = vehicles.indexOf(v); if (i >= 0) vehicles.splice(i, 1);
  v.mx = true; v.captive = true;
  const gy = heightAt(s.x, s.z), yaw = rand(0, TAU);
  v.pos.set(s.x, gy, s.z); v.yaw = v.aimYaw = yaw; v.group.rotation.set(0, 0, 0); if (v.m.hull) v.m.hull.rotation.set(0, yaw, 0);
  const o = addProp('crate', s.x, s.z, 5.4, 4.2, 1e9, [v.group], { cargo: 'mamute', y: gy, h: 4.2, mamute: v, invuln: true, locked: true });
  CARGO.items.push(o);
  MX.mam = { v, o, delivered: false, L: VEH_LIGHTS.filter(h => h.v === v) };
  mxCaptiveDark();
}
// Mamute preso: faróis apagados até a entrega (a luz continua na cena com intensidade 0, então o nº de luzes não muda)
function mxCaptiveDark() {
  const M = MX.mam; if (!M || M.delivered || !M.L) return;
  for (const h of M.L) { if (h.L) h.L.intensity = 0; if (h.halo) h.halo.visible = false; if (h.beam) h.beam.visible = false; }
}
function mxAlly(kind, i) {
  const v = createVehicle(kind), j = vehicles.indexOf(v); if (j >= 0) vehicles.splice(j, 1);
  for (const h of v.m.lights || []) { // sem faróis: 4 luzes a mais pesariam em todos os shaders
    const k = VEH_LIGHTS.indexOf(h); if (k >= 0) VEH_LIGHTS.splice(k, 1);
    if (h.L) { if (h.L.target && h.L.target.parent) h.L.target.parent.remove(h.L.target); if (h.L.parent) h.L.parent.remove(h.L); }
    if (h.halo) h.halo.visible = false; if (h.beam) h.beam.visible = false;
  }
  v.m.lights = []; v.mx = true; v.ally = true;
  v.hp = v.maxHp = Math.round(v.maxHp * 1.5); // blindagem extra: o comboio precisa chegar inteiro
  const R = MX.out; R.at(Math.max(0, 16 - i * 7), v.pos); R.dir(0, _mxd);
  const side = i % 2 ? 1 : -1; v.pos.x += _mxd.z * side * 5; v.pos.z -= _mxd.x * side * 5;
  v.pos.y = heightAt(v.pos.x, v.pos.z) + (v.cls === 'heli' ? 2 : 0);
  v.yaw = v.aimYaw = v.turYaw = Math.atan2(_mxd.x, _mxd.z); v.group.rotation.set(0, 0, 0);
  if (v.m.hull) v.m.hull.rotation.set(0, v.yaw, 0); else if (v.cls === 'heli') v.group.rotation.y = v.yaw;
  v.escort = { goal: v.pos.clone(), drive: v.cls === 'tank', s: 0, lat: side * (v.cls === 'heli' ? 24 : 6), back: v.cls === 'heli' ? 12 : (i % 2) * 16 };
  v.escort.s = mxRouteS(R, v.pos);
  MX.allies.push(v); return v;
}
// t19: 4 torres de interferência nos morros
function mxSetupJammers(J) {
  const az = rand(0, TAU);
  for (let i = 0; i < J.n; i++) {
    const s = mxSite(J.dmin || 280, J.dmax || 620, { r: 10, high: true, az: az + i * TAU / J.n, spread: .55, sep: 240 }); mxClear(s.x, s.z, 16);
    const e = mxDef('jammer', s.x, s.z); MX.jams.push(e);
  }
  JAM.on = true;
}

// ============================================================ inimigos capturados (torreta, tanque, helicóptero) e torre de interferência
Object.assign(ENEMY, {
  eturret: { name: 'Torreta capturada', mass: 1e6, hp: 1800, atk: 40, radius: 5, size: 2, score: 600, air: false, hh: 3.2, mk: () => mxMkDef('turret', 3.2), ai: mxAiTurret },
  etank: { name: 'Tanque capturado', mass: 60000, hp: 1300, atk: 60, radius: 4.8, size: 2, score: 600, air: false, hh: 1.6, mk: () => mxMkDef('tank', 1.6), ai: mxAiTank },
  eheli: { name: 'Helicóptero capturado', mass: 7000, hp: 800, atk: 40, radius: 5.2, size: 1.8, score: 500, air: true, hh: 1.5, mk: () => mxMkDef('heli', 1.5), ai: mxAiHeli },
  jammer: { name: 'Torre de interferência', mass: 1e6, hp: 480, atk: 30, radius: 6.5, size: 2.4, score: 400, air: false, hh: 8, mk: mxMkJammer, ai: mxAiJammer }
});
// modelo do nosso veículo, todo roxo e sem luzes, dentro de um grupo com origem no centro (a esfera de acerto fica no meio dele)
function mxMkDef(kind, hh) {
  const m = MAKE[kind](), W = new THREE.Group(), drop = [];
  for (const h of m.lights || []) { if (h.L) drop.push(h.L, h.L.target); if (h.halo) drop.push(h.halo); if (h.beam) drop.push(h.beam); }
  m.g.traverse(o => { if (o.isLight || o.isSprite || o.isPoints || (o.isMesh && (o.material === BEAM_MAT || o.userData.noShadow))) drop.push(o); });
  for (const o of drop) if (o && o.parent) o.parent.remove(o);
  m.g.traverse(o => { if (!o.isMesh || !o.material) return; const mt = Array.isArray(o.material) ? o.material[0] : o.material;
    if (mt.transparent) return; // disco do rotor, vidros: continuam translúcidos
    const glowy = mt.type === 'MeshBasicMaterial' || (mt.emissive && !mt.emissiveMap && mt.emissiveIntensity > .6 && mt.emissive.getHex() !== 0);
    o.material = glowy ? mxMat('glowV') : (mt.color && mt.color.getHSL({}).l < .18 ? mxMat('purple2') : mxMat('purple')); o.castShadow = true; });
  if (kind === 'turret') { m.g.position.y = -hh + 3; W.add(box(6.4, 3, 6.4, mxMat('purple2'), 0, -hh + 1.5, 0)); } else m.g.position.y = -hh;
  W.add(m.g); W.userData.mm = m; return W;
}
function mxMkJammer() {
  const W = new THREE.Group(), g = new THREE.Group(); g.position.y = -8; W.add(g);
  const P = mxMat('purple'), P2 = mxMat('purple2');
  g.add(box(6.2, .8, 6.2, P2, 0, .4, 0));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) { const leg = box(.34, 15.6, .34, P, sx * 1.65, 7.9, sz * 1.65); leg.rotation.z = sx * .096; leg.rotation.x = -sz * .096; g.add(leg); }
  for (let y = 3; y < 15; y += 3) { const w = 2.4 - 1.5 * y / 15.5; g.add(box(w * 2, .16, .16, P, 0, y, w), box(w * 2, .16, .16, P, 0, y, -w), box(.16, .16, w * 2, P, w, y, 0), box(.16, .16, w * 2, P, -w, y, 0)); }
  const dish = mesh(new THREE.SphereGeometry(2.3, 16, 8, 0, TAU, 0, Math.PI / 2.6), P, 0, 14.6, 0); dish.rotation.x = Math.PI * .72; g.add(dish);
  const core = mesh(new THREE.IcosahedronGeometry(1, 1), mxMat('glowV'), 0, 16.4, 0); g.add(core);
  shadowAll(g); W.userData.dish = dish; W.userData.core = core; return W;
}
function mxDef(kind, x, z) {
  const def = ENEMY[kind], y = kind === 'eheli' ? Math.max(heightAt(x, z), region.water) + 36 : heightAt(x, z) + def.hh;
  const e = spawnEnemy(kind, { pos: V3(x, y, z) });
  e.mxDef = true; e.mx = { yaw: rand(0, TAU), cd: rand(1, 2.5), rk: rand(2, 4), tT: 0 }; e.target = null;
  if (kind === 'jammer') { const u = e.mesh.userData; smallStar(u.core, '#c99aff', 3.2, 10, () => (e.alive ? .55 + .45 * Math.sin(G.time * 5) : 0), 0); SMALL_STARS[SMALL_STARS.length - 1].mx = true; }
  MX.defs.push(e); return e;
}
function mxDefTarget(e, range) { // o mais perto entre o jogador, os veículos de apoio e o comboio aliado (MOBA de alianças: e as unidades das equipes inimigas)
  const X = e.mx; X.tT -= 1 / 60; if (X.tT > 0 && X.tgt && X.tgt.alive && !X.tgt.dying) return X.tgt.pos.distanceTo(e.pos) < range ? X.tgt : null;
  X.tT = .7; let best = null, bd = range;
  const see = v => { if (!v || !v.alive || v.dying || v.captive) return; const d = v.pos.distanceTo(e.pos); if (d < bd) { bd = d; best = v; } };
  if (!TEAM.on || !e.team || hostile(e.team, 'A')) { see(player); for (const v of aiVehicles()) see(v); if (TEAM.on) for (const u of LW.allies) see(u); } // base aliada: não mira você
  if (TEAM.on && e.team) for (const q of enemies) if (q.lane && hostile(e.team, q.lane.team)) see(q);
  return (X.tgt = best);
}
function mxShoot(e, T, kind, speed, dmg, o = {}) {
  const from = _mxt.copy(e.pos); from.y += o.up || 0;
  const tc = centerOf(T, _mxu), dist = tc.distanceTo(from), tt = dist / speed;
  if (T.vel) tc.addScaledVector(T.vel, tt * rand(.7, 1.05));
  const dir = tc.sub(from).normalize();
  if (o.lob) { dir.y += .5 * 9.8 * tt * tt / Math.max(dist, 1); dir.normalize(); }
  const sp = (o.spread ?? .016) * (1 + dist / 300) / Math.max(.5, DIFF.enemy); dir.x += rand(-sp, sp); dir.y += rand(-sp, sp); dir.z += rand(-sp, sp); dir.normalize();
  const sk = o.seek && kind === 'missile' ? { target: T, turn: o.seek * Math.max(.6, Math.min(1.4, DIFF.enemy)), boost: .35 } : null; // guiagem leve: dá para fugir dele
  spawnProjectile(Object.assign({ pos: from.clone().addScaledVector(dir, o.muzzle || 4), vel: dir.multiplyScalar(speed), owner: 'e', team: e.team, src: TEAM.on && e.team ? 'lane' : undefined, kind, dmg, splash: o.splash || 0, life: o.life || 4, gravity: o.lob ? 1 : 0, maxSpeed: speed }, sk));
}
function mxAiTurret(e, dt) {
  const X = e.mx, m = e.mesh.userData.mm; X.cd -= dt; X.rk -= dt;
  if (m.rdish) m.rdish.rotation.y += dt * 2;
  const T = mxDefTarget(e, e.mxRange || 430);
  if (!T) { X.yaw += dt * .3; m.yaw.rotation.y = X.yaw; return; }
  const want = Math.atan2(T.pos.x - e.pos.x, T.pos.z - e.pos.z), el = Math.atan2(centerOf(T, _mxu).y - e.pos.y - 2, Math.hypot(T.pos.x - e.pos.x, T.pos.z - e.pos.z));
  X.yaw = followAngle(X.yaw, want, 4, 1.3 * Math.max(.6, DIFF.enemy), 0, dt); m.yaw.rotation.y = X.yaw; if (m.pitch) m.pitch.rotation.x = -clamp(el, -.15, 1.2);
  if (Math.abs(angDiff(want, X.yaw)) > 8 * DEG) return;
  if (X.rk <= 0) { const air = T.cls === 'heli'; X.rk = (air ? 3.6 : 4.6) / Math.max(.5, DIFF.enemy); mxShoot(e, T, 'missile', air ? 150 : 130, air ? 70 : 85, { up: 2.2, splash: 7, life: 5, spread: .01, seek: .6 }); sfx('missile', .6, e.pos.clone()); } // míssil no helicóptero, foguete no blindado
  if (X.cd <= 0) { X.n = (X.n || 0) + 1; X.cd = X.n % 9 ? .1 : 2.3 / Math.max(.5, DIFF.enemy); mxShoot(e, T, 'bullet', 520, 12, { up: 2.2, spread: .018 }); if (X.n % 3 === 0) sfx('gun', .35, e.pos.clone()); }
}
function mxAiTank(e, dt) {
  const X = e.mx, m = e.mesh.userData.mm; X.cd -= dt; X.rk -= dt;
  X.pa = (X.pa ?? rand(0, TAU)) + dt * .2; // patrulha em volta do Mamute
  const gx = X.c.x + Math.cos(X.pa) * 24, gz = X.c.z + Math.sin(X.pa) * 24, dx = gx - e.pos.x, dz = gz - e.pos.z, d = Math.hypot(dx, dz);
  X.hy ??= Math.atan2(dx, dz);
  if (d > 1) { const want = Math.atan2(dx, dz); X.hy = followAngle(X.hy, want, 3, 1.1, 0, dt); const sp = Math.min(5.5, d) * Math.max(0, Math.cos(angDiff(want, X.hy)));
    e.pos.x += Math.sin(X.hy) * sp * dt; e.pos.z += Math.cos(X.hy) * sp * dt; e.vel.set(Math.sin(X.hy) * sp, 0, Math.cos(X.hy) * sp); }
  e.pos.y = heightAt(e.pos.x, e.pos.z) + e.def.hh; mxOrient(e.mesh, X.hy, e.pos.x, e.pos.z, dt, 5);
  const T = mxDefTarget(e, 340); X.ty ??= X.hy;
  if (!T) { if (m.turret) m.turret.rotation.y = X.ty - X.hy; return; }
  const want = Math.atan2(T.pos.x - e.pos.x, T.pos.z - e.pos.z), dist = T.pos.distanceTo(e.pos);
  X.ty = followAngle(X.ty, want, 4, .9 * Math.max(.6, DIFF.enemy), 0, dt); if (m.turret) m.turret.rotation.y = X.ty - X.hy;
  if (Math.abs(angDiff(want, X.ty)) > 6 * DEG) return;
  if (X.rk <= 0 && T.cls !== 'heli') { X.rk = 3.4 / Math.max(.5, DIFF.enemy); mxShoot(e, T, 'shell', 170, 110, { up: 1.6, splash: 7, lob: true, life: 6, spread: .012 }); sfx('cannon', .8, e.pos.clone()); }
  if (X.cd <= 0 && dist < 200) { X.n = (X.n || 0) + 1; X.cd = X.n % 8 ? .12 : 1.8 / Math.max(.5, DIFF.enemy); mxShoot(e, T, 'bullet', 440, 10, { up: 2, spread: .022 }); if (X.n % 3 === 0) sfx('gun', .3, e.pos.clone()); }
}
function mxAiHeli(e, dt) {
  const X = e.mx, m = e.mesh.userData.mm; X.cd -= dt; X.rk -= dt;
  if (m.rotor) m.rotor.rotation.y += dt * 30; if (m.trot) m.trot.rotation.x += dt * 42;
  X.pa = (X.pa ?? rand(0, TAU)) + dt * .28;
  const gx = X.c.x + Math.cos(X.pa) * 46, gz = X.c.z + Math.sin(X.pa) * 46, gy = Math.max(heightAt(gx, gz), region.water) + 36;
  e.vel.x += (gx - e.pos.x) * .9 * dt; e.vel.z += (gz - e.pos.z) * .9 * dt; e.vel.y += (gy - e.pos.y) * 1.2 * dt;
  e.vel.multiplyScalar(Math.exp(-1.3 * dt)); e.pos.addScaledVector(e.vel, dt);
  e.pos.y = Math.max(e.pos.y, Math.max(heightAt(e.pos.x, e.pos.z), region.water) + 10);
  const T = mxDefTarget(e, 390);
  const face = T ? Math.atan2(T.pos.x - e.pos.x, T.pos.z - e.pos.z) : Math.atan2(e.vel.x, e.vel.z);
  X.yaw = followAngle(X.yaw, face, 2, 1.3, 0, dt); e.mesh.rotation.set(clamp(e.vel.length() * .012, 0, .25), X.yaw, 0, 'YXZ');
  if (!T || Math.abs(angDiff(face, X.yaw)) > 10 * DEG) return;
  if (X.rk <= 0) { X.rk = 4.5 / Math.max(.5, DIFF.enemy); mxShoot(e, T, 'missile', 140, 60, { up: -.5, splash: 6, life: 5, spread: .012, seek: .4 }); sfx('missile', .5, e.pos.clone()); }
  if (X.cd <= 0) { X.n = (X.n || 0) + 1; X.cd = X.n % 8 ? .1 : 2 / Math.max(.5, DIFF.enemy); mxShoot(e, T, 'bullet', 480, 10, { up: -.8, spread: .022 }); if (X.n % 3 === 0) sfx('gun', .3, e.pos.clone()); }
}
function mxAiJammer(e, dt) {
  const X = e.mx, u = e.mesh.userData; X.cd -= dt;
  if (u.dish) u.dish.rotation.y += dt * .9;
  if (u.core) u.core.rotation.y += dt * 2.4;
  if (player && player.alive && X.cd <= 0 && player.pos.distanceTo(e.pos) < 170) { X.cd = 1.7 / Math.max(.5, DIFF.enemy); enemyFire(e, player, 170, 20, 'plasma'); }
}
// abatido: o que era o modelo vira uma carcaça escura no lugar (o grupo do inimigo some com o removeEnemy)
function mxWreck(e) {
  const w = new THREE.Group(); w.position.copy(e.mesh.position); w.quaternion.copy(e.mesh.quaternion);
  while (e.mesh.children.length) w.add(e.mesh.children[0]);
  w.traverse(o => { if (o.isMesh) o.material = M.ruin; });
  w.rotation.z += rand(-.08, .08); world.add(w);
  MX.smoke.push({ x: e.pos.x, y: e.pos.y, z: e.pos.z, black: true, t: 40 });
}
function mxOnKill(e) {
  if (!MX || !MX.on) return;
  if (e.icp && MX.icp) MX.icp.kills++;
  if (e.mxDef && !e.def.air) mxWreck(e);
  if (e.kind === 'jammer') { const left = MX.jams.filter(j => j.alive && j !== e).length; radio(left ? `Torre de interferência derrubada! Faltam ${left}.` : 'Última torre derrubada: radar limpo!'); }
}
function mxEscape(e) { if (!MX || !MX.icp) return; MX.icp.esc++; const o = objectives.find(q => q.type === 'intercept'); radio(`Um coletor escapou com o minério (${MX.icp.esc}${o ? '/' + o.max : ''} fugas).`); sfx('alarm', .4); }

// ============================================================ caminhões (t13)
function mxTruckPlace(t, dt) {
  const R = MX.route; R.at(t.s, t.pos); R.dir(t.s, _mxd); t.yaw = Math.atan2(_mxd.x, _mxd.z); t.vel.copy(_mxd).multiplyScalar(t.sp);
  t.pos.y = Math.max(heightAt(t.pos.x, t.pos.z), region.water - .4);
  mxOrient(t.g, t.yaw, t.pos.x, t.pos.z, dt || undefined, 6);
}
function mxThreat(t) {
  MX.route.dir(t.s, _mxd);
  for (const e of enemies) { if (!e.alive || e.dying || !e.hostile || e.def.air || e.mxDef) continue;
    const dx = e.pos.x - t.pos.x, dz = e.pos.z - t.pos.z, d = Math.hypot(dx, dz); if (d > 60) continue;
    if (dx * _mxd.x + dz * _mxd.z > -12) return e; }
  return null;
}
function mxTrucks(dt) {
  const E = MX.esc, R = MX.route; if (!E || !R) return;
  const live = MX.trucks.filter(t => t.alive && !t.arrived);
  if (!E.go) {
    E.wait += dt; const lead = live[0];
    if (lead && ((player && player.alive && player.pos.distanceTo(lead.pos) < 160) || E.wait > 45)) { E.go = true; radio(E.wait > 45 ? 'O comboio saiu sem você: alcance os caminhões!' : 'Comboio saindo! Vá à frente e limpe a estrada.'); sfx('beep'); }
  }
  let prev = null, stopped = false;
  for (const t of MX.trucks) {
    if (!t.alive) continue;
    let want = E.go && t.s < R.len ? 8 : 0;
    if ((t.thT = (t.thT || 0) - dt) <= 0) { t.thT = .5; t.threat = want ? mxThreat(t) : null; }
    if (t.threat && t.threat.alive) { want = 0; stopped = true; }
    const gap = R.len - t.s < 40 ? 10 : 18;
    if (prev) want = Math.min(want, Math.max(0, (prev.s - t.s - gap) * 1.5));
    t.sp += clamp(want - t.sp, -7 * dt, 2.5 * dt); t.s = Math.min(R.len, t.s + t.sp * dt);
    mxTruckPlace(t, dt);
    for (const w of t.wheels) w.rotation.x += t.sp * dt / .58;
    if (t.sp > .5) envQuery(t.pos.x, t.pos.z, 3.2, o => { if (o.alive && !o.cargo && !o.invuln) destroyEnv(o, t.pos, true); });
    if (!t.arrived && t.s >= R.len - 30) mxTruckArrive(t);
    prev = t;
  }
  if (stopped && G.time - E.stopT > 14) { E.stopT = G.time; radio('Comboio parado: inimigo na estrada à frente!'); }
}
function mxTruckArrive(t) {
  const E = MX.esc; t.arrived = true; E.arrived++;
  if (G.res && t.res) G.res[t.res] = (G.res[t.res] || 0) + 120;
  radio(`Caminhão de ${RES_INFO[t.res].nome} dentro da base (${E.arrived + E.saved}/${E.need} cargas)!`); sfx('beep');
  for (let i = 0; i < 18 * S.particles; i++) FIRE.spawn(t.pos.x + rand(-1.5, 1.5), t.pos.y + rand(1, 3), t.pos.z + rand(-1.5, 1.5), rand(-1, 1), rand(4, 9), rand(-1, 1), rand(.5, .9), .45, .1, .3, 2.6, .9, .1, .8, .4, .6, 0, -3);
}
function mxHurtTruck(t, d) {
  if (!t.alive || d <= 0 || !MX.esc) return; t.hp -= d;
  if (t.hp > 0) { if (!MX.tips.truckHit || G.time - MX.tips.truckHit > 10) { MX.tips.truckHit = G.time; radio(`Caminhão sob fogo! (${Math.round(t.hp / t.maxHp * 100)}%)`); } return; }
  t.alive = false; t.hp = 0; MX.esc.lost++;
  explode(t.pos, 2.6, { debris: true }); t.g.traverse(o => { if (o.isMesh) o.material = M.ruin; }); t.cont.visible = false;
  MX.smoke.push({ x: t.pos.x, y: t.pos.y + 1, z: t.pos.z, black: true, t: 35 });
  if (!t.arrived) { const o = addCargo('conteiner', t.pos.x + Math.cos(t.yaw) * 4, t.pos.z - Math.sin(t.yaw) * 4, { res: t.res, fromTruck: true }); MX.esc.drops.push(o);
    radio('Caminhão destruído! O contêiner caiu na estrada: o Disco (ou o gancho do Harpia) ainda pode levá-lo ao anel verde.'); sfx('alarm', .7); }
}
function mxProjHit(p) { // tiro inimigo × caminhões
  for (const t of MX.trucks) if (t.alive && segSphere(p.prev, p.pos, centerOf(t, _mxt), t.radius)) { impact(p, p.pos.clone()); mxHurtTruck(t, p.dmg); return true; }
  return false;
}
function mxSplash(at, r, dmg) { for (const t of MX.trucks) { if (!t.alive) continue; const d = t.pos.distanceTo(at); if (d < r + t.radius) mxHurtTruck(t, dmg * clamp(1 - d / (r + t.radius), .2, 1)); } }
// alvo de quem tem tarefa: 'comboio' caça os caminhões; 'guarda' fica no local até o jogador chegar perto
function mxTaskTarget(e) {
  if (!MX || !MX.on) return null;
  if (e.task === 'comboio') {
    if (e.tgtT > G.time && e.tgtTruck && e.tgtTruck.alive && !e.tgtTruck.arrived) return e.tgtTruck;
    e.tgtT = G.time + 2; let best = null, bd = 1e9;
    for (const t of MX.trucks) if (t.alive && !t.arrived) { const d = t.pos.distanceTo(e.pos); if (d < bd) { bd = d; best = t; } }
    return (e.tgtTruck = best);
  }
  if (e.task === 'guarda' && e.guard && !e.def.air) {
    if (player && player.alive && Math.hypot(player.pos.x - e.guard.pos.x, player.pos.z - e.guard.pos.z) < 280) return null;
    return e.guard;
  }
  return null;
}
// ondas: tarefa ('comboio'), posição ('site', 'route', 'jam') e comboios de coletores (interceptação)
function mxWave(w, list) {
  if (w.convoy) for (let i = 0; i < w.convoy; i++) { const n0 = enemies.length; spawnConvoy(); for (const e of enemies.slice(n0)) e.icp = true; if (MX.icp) MX.icp.spawned += enemies.length - n0; }
  for (const e of list) {
    if (w.task) e.task = w.task;
    if (!w.near || e.def.air) continue;
    let cx = 0, cz = 0, r0 = 50, r1 = 110;
    if (w.near === 'route' && MX.route) { const lead = MX.trucks.find(t => t.alive && !t.arrived), s = clamp((lead ? lead.s : 0) + rand(140, 260), 40, MX.route.len - 60);
      MX.route.at(s, _mxp); MX.route.dir(s, _mxd); const side = Math.random() < .5 ? -1 : 1, off = rand(35, 75); cx = _mxp.x + _mxd.z * side * off; cz = _mxp.z - _mxd.x * side * off; r0 = 0; r1 = 12; }
    else if (w.near === 'jam') { const J = MX.jams.filter(j => j.alive); if (!J.length) continue; const j = pick(J); cx = j.pos.x; cz = j.pos.z; r0 = 40; r1 = 90; e.task = 'guarda'; }
    else { const s = MX.site || pick(MX.sites); if (!s) continue; cx = s.x; cz = s.z; e.task = e.task || 'guarda'; }
    const a = rand(0, TAU), r = rand(r0, r1), x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
    e.pos.set(x, Math.max(heightAt(x, z), region.water) + 1, z); e.vel.set(0, 0, 0);
    if (e.task === 'guarda') e.guard = { pos: V3(cx, heightAt(cx, cz), cz), alive: true, radius: 6, isGuard: true };
  }
}

// ============================================================ comboio aliado e o Mamute (t16)
function mxDefsDown() { return MX.defs.length && MX.defs.filter(d => d.kind !== 'jammer').every(d => !d.alive || d.dying); }
function mxBaseStep(dt) {
  const B = MX.base, M0 = MX.mam;
  if (MX.dome) { const k = B.down ? Math.max(0, MX.dome.material.opacity - dt * .12) : .13 + .05 * Math.sin(G.time * 2.4); MX.dome.material.opacity = k; if (B.down && k <= 0) MX.dome.visible = false; }
  if (!B.down && mxDefsDown()) {
    B.down = true; MX.flag.def = G.time; if (M0) M0.o.locked = false; // libera as ondas 'def' e, atrás dela, a 'lift'
    radio('Defesas da base Ossari abaixo! O campo de força caiu: Disco, segure o botão direito sobre o Mamute para erguê-lo (ele enche o feixe).'); sfx('power', 1);
  }
  if (M0 && !M0.delivered) {
    const sc = player && player.alive && player.kind === 'saucer' ? player : null;
    if (sc && M0.o.locked && TR.on > .3 && Math.hypot(sc.pos.x - M0.v.pos.x, sc.pos.z - M0.v.pos.z) < 22 && (!MX.tips.lock || G.time - MX.tips.lock > 6)) { MX.tips.lock = G.time; radio('O campo de força prende o Mamute: derrube a torreta, o tanque e o helicóptero primeiro.'); }
    if (M0.o.carriedBy && !MX.flag.lift) { MX.flag.lift = G.time; radio('Mamute no feixe! Volte baixo e devagar: soltar de alto avaria a blindagem.'); }
    if (!M0.o.carriedBy && !M0.o.falling && M0.v.hp > 0 && !M0.o.locked && cargoZoneAt(M0.o.x, M0.o.z) && !M0.o.carried) mxMamDeliver(M0.o);
  }
}
function mxMamLand(o, gy, fall) {
  o.y = gy; cargoPlace(o); envRegrid(o);
  const v = o.mamute;
  if (fall > 14) { const d = v.maxHp * Math.min(.7, (fall - 14) / 25); v.hp -= d; G.shake = Math.max(G.shake, .6); sfx('crash', 1.2, v.pos);
    radio(v.hp > 0 ? `O Mamute caiu a ${Math.round(fall)} m/s: −${Math.round(d / v.maxHp * 100)}% de blindagem.` : 'O Mamute se partiu na queda.');
    if (v.hp <= 0) { v.hp = 0; explode(v.pos, 3, { debris: true }); wreckVehicle(v); o.locked = true; } }
  else sfx('crash', .6, v.pos);
  if (v.hp > 0 && cargoZoneAt(o.x, o.z)) mxMamDeliver(o);
}
function mxMamDeliver(o) {
  const M0 = MX.mam; if (!M0 || M0.delivered) return; M0.delivered = true;
  o.alive = false; envUngrid(o); CARGO.got.mamute = 1;
  const v = M0.v, yaw = (v.group.rotation.y || 0) + (v.m.hull ? v.m.hull.rotation.y : 0);
  v.captive = false; v.mx = false; v.group.rotation.set(0, 0, 0); v.yaw = v.aimYaw = v.turYaw = yaw; if (v.m.hull) v.m.hull.rotation.set(0, yaw, 0);
  v.pos.y = heightAt(v.pos.x, v.pos.z); v.vel.set(0, 0, 0);
  vehicles.push(v); if (G.tech && G.tech.blind) techArmor(v); applyVehLights(); renderVehPanel(); FLARES_DIRTY = true;
  MX.flag.mamute = G.time;
  const key = keyLabel(vehSlots().indexOf(v) + 1);
  radio(`Mamute entregue na base! Ele agora é seu: tecla ${key}. Os Ossari vêm com tudo atrás dele!`); sfx('power', 1);
}
function mxDrive(v, s, dt) { // tanque aliado na estrada: segue a pista (como os caminhões), com deslocamento lateral
  const R = MX.out, E = v.escort, ds = clamp(s - E.s, -9 * dt, 9 * dt); E.s = clamp(E.s + ds, 0, R.len);
  R.at(E.s, _mxp); R.dir(E.s, _mxd); _mxp.x += _mxd.z * E.lat; _mxp.z -= _mxd.x * E.lat;
  const dx = _mxp.x - v.pos.x, dz = _mxp.z - v.pos.z, d = Math.hypot(dx, dz), st = Math.min(d, 11 * dt);
  if (d > .01) { v.pos.x += dx / d * st; v.pos.z += dz / d * st; }
  const fw = ds < -1e-4 ? -1 : 1; if (Math.abs(ds) > 1e-4 || d > .5) v.yaw = followAngle(v.yaw, Math.atan2(_mxd.x * fw, _mxd.z * fw), 3, 1.6, 0, dt);
  v.pos.y = heightAt(v.pos.x, v.pos.z); aiHull(v, dt);
}
function mxConvoyStep(dt) {
  const C = MX.conv, R = MX.out, M0 = MX.mam; C.t += dt;
  const sc = vehicles.find(v => v.kind === 'saucer' && v.alive);
  if (C.ph === 'wait' && ((player && player.alive && Math.hypot(player.pos.x, player.pos.z) > 95) || G.time > 25)) { C.ph = 'go'; radio('Comboio aliado saindo: 2 Jaguar e 2 Harpia vão com você até a base Ossari.'); sfx('beep'); }
  if (C.ph === 'go') {
    const pd = player && player.alive ? mxRouteS(R, player.pos) : C.s, far = player && player.alive && player.pos.distanceTo(R.at(C.s, _mxp)) > 260 && pd < C.s;
    if (!far) C.s += 7 * dt;
    if (C.s >= R.len - 190) { C.s = R.len - 190; C.ph = 'assault'; radio('Comboio em posição: fogo na base Ossari! Derrube a torreta, o tanque e o helicóptero.'); }
  }
  if ((C.ph === 'go' || C.ph === 'assault') && MX.base && MX.base.down) C.ph = 'secure';
  if (C.ph === 'secure' && M0 && M0.o.carriedBy) { C.ph = 'escort'; radio('Comboio cobrindo o Disco na volta para casa!'); }
  if ((C.ph === 'escort' || C.ph === 'secure') && M0 && M0.delivered) { C.ph = 'home'; radio('Comboio aliado voltando para a base.'); }
  for (const v of MX.allies) {
    if (v.alive || v.down) continue;
    if (!v.deadMsg) { v.deadMsg = true; radio(`${v.def.name} do comboio aliado foi abatido.`); }
    if (v.cls !== 'heli') { v.down = true; continue; }
    v.fv = (v.fv || 0) + 9.8 * dt; v.pos.y -= v.fv * dt; v.group.rotation.y += dt * 2.6;
    const gy = Math.max(heightAt(v.pos.x, v.pos.z), region.water);
    if (v.pos.y <= gy + .6) { v.pos.y = gy + .6; v.down = true; explode(v.pos, 2.4, { debris: true }); MX.smoke.push({ x: v.pos.x, y: gy, z: v.pos.z, black: true, t: 30 }); }
  }
  const sS = sc ? mxRouteS(R, sc.pos) : 0;
  MX.allies.forEach((v, i) => {
    if (!v.alive) return;
    const E = v.escort, g = E.goal, tank = v.cls === 'tank';
    let s = 0, off = E.lat;
    if (C.ph === 'wait') s = Math.max(0, 16 - i * 7);
    else if (C.ph === 'go') s = Math.max(0, C.s - E.back);
    else if (C.ph === 'assault') { s = R.len - 190 - E.back * .5; off = E.lat * 2.2; }
    else if (C.ph === 'secure') { s = R.len - 85 - E.back * .5; off = E.lat * 2; }
    else if (C.ph === 'escort') s = clamp(sS + (tank ? 30 + E.back : 0), 0, R.len - 60);
    else s = Math.max(0, 10 + i * 9);
    E.drive = tank && (C.ph === 'go' || C.ph === 'escort' || C.ph === 'home' || C.ph === 'wait');
    if (E.drive) { mxDrive(v, s, dt); return; }
    R.at(s, g); R.dir(s, _mxd); g.x += _mxd.z * off; g.z -= _mxd.x * off;
    if (!tank && C.ph === 'escort' && sc) { g.x = sc.pos.x + _mxd.z * off; g.z = sc.pos.z - _mxd.x * off; }
  });
}

// ============================================================ torres de interferência, posição e interceptação
function mxJamStep() {
  const on = MX.jams.some(e => e.alive && !e.dying);
  if (JAM.on && !on) sfx('beep');
  JAM.on = on;
}
function mxHoldStep(dt, o) {
  const mv = objectives.find(q => q.type === 'move'); if (!mv || !mv.done) return;
  if (!MX.flag.move) { MX.flag.move = G.time; radio('Radar no morro! Segure a posição por ' + o.t + ' segundos.'); }
  const b = buildings.find(q => q.name === mv.bld);
  if (!b || !b.alive) { if (!G.ended) { G.failT = 2.5; G.failReason = 'O radar caiu antes do fim da contagem.'; G.ended = true; } return; }
  if (b.lifted || Math.hypot(b.pos.x - MX.hill.x, b.pos.z - MX.hill.z) > (mv.r || 26) + 4) return; // tirou do morro: o relógio para
  o.left -= dt;
  if (o.left <= 0) { o.left = 0; o.done = true; radio('Objetivo concluído: ' + o.label); sfx('beep'); }
}
function mxStep(dt) {
  if (!MX || !MX.on) return;
  mxCaptiveDark(); // applyVehLights (troca de veículo, opções) reacende tudo
  if (MX.trucks.length) mxTrucks(dt);
  if (MX.base) mxBaseStep(dt);
  if (MX.conv && MX.out) mxConvoyStep(dt);
  if (MX.jams.length) mxJamStep();
  for (const s of MX.smoke) { if (s.t !== undefined && (s.t -= dt) <= 0) continue; if (Math.random() < dt * (s.green ? 6 : 9) * S.particles) {
    if (s.green) SMOKE.spawn(s.x + rand(-1, 1), s.y, s.z + rand(-1, 1), rand(-.5, .5), rand(3, 5), rand(-.5, .5), rand(1.2, 2), 1.2, 7, .25, .9, .4, .3, .7, .35, .6, .8, -1);
    else SMOKE.spawn(s.x + rand(-2, 2), s.y, s.z + rand(-2, 2), rand(-1, 1), rand(3, 6), rand(-1, 1), rand(2, 3.5), 2, 11, .08, .07, .06, .2, .19, .18, .75, .6, -1); } }
  for (const e of enemies) if (e.task === 'comboio' && e.target && e.target.isTruck && (e.target.arrived || !e.target.alive)) e.target = null;
  const sc = vehicles.find(v => v.kind === 'saucer');
  for (const o of objectives) {
    if (o.done) continue;
    let done = false, why = null;
    if (o.type === 'escort' && MX.esc) { const E = MX.esc; done = E.arrived + E.saved >= o.n && MX.trucks.every(t => !t.alive || t.arrived);
      const carrier = vehicles.some(v => v.alive && CARRY[v.kind]); // contêiner no chão só conta se ainda houver quem o busque
      if (E.arrived + E.saved + MX.trucks.filter(t => t.alive && !t.arrived).length + E.drops.filter(q => q.alive && (carrier || q.falling || q.carriedBy)).length < o.n) why = carrier ? 'Cargas demais perdidas.' : 'Cargas demais perdidas: nenhum veículo de carga sobrou.'; }
    if (o.type === 'killdef') done = !!(MX.base && MX.base.down);
    if (o.type === 'cargo' && o.what === 'mamute' && MX.mam && !MX.mam.delivered) { if (MX.mam.v.hp <= 0) why = 'O Mamute se partiu na queda.'; else if (!sc || !sc.alive) why = 'O Disco foi destruído: ninguém mais consegue erguer o Mamute.'; }
    if (o.type === 'intercept' && MX.icp) { done = MX.icp.kills >= o.n; if (MX.icp.esc > o.max) why = 'Coletores demais escaparam.'; }
    if (o.type === 'sabotage' && MX.jams.length) done = MX.jams.filter(e => !e.alive || e.dying).length >= o.n;
    if (o.type === 'hold' && MX.hill) { mxHoldStep(dt, o); continue; }
    if (done) { o.done = true; radio('Objetivo concluído: ' + o.label); sfx('beep'); }
    else if (why && !G.ended) { G.failT = 2.5; G.failReason = why; G.ended = true; }
  }
}
// texto extra de cada objetivo novo no HUD (a lista em si não muda)
function mxObjText(o, li) {
  if (!MX || !MX.on) return '';
  if (o.type === 'escort' && MX.esc) { const E = MX.esc, al = MX.trucks.filter(t => t.alive).length; if (!o.done && E.arrived + E.saved + MX.trucks.filter(t => t.alive && !t.arrived).length + E.drops.filter(q => q.alive).length <= o.n) li.className = 'bad';
    return ` (${E.arrived + E.saved}/${o.n}) · caminhões ${al}/${MX.trucks.length}` + (E.go ? '' : ' · esperando você'); }
  if (o.type === 'killdef' && MX.base) return ` (${MX.defs.filter(d => !d.alive || d.dying).length}/${MX.defs.length})`;
  if (o.type === 'intercept' && MX.icp) { if (MX.icp.esc >= o.max) li.className = 'bad'; return ` (${Math.min(MX.icp.kills, o.n)}/${o.n}) · fugas ${MX.icp.esc}/${o.max}`; }
  if (o.type === 'sabotage') return ` (${MX.jams.filter(e => !e.alive || e.dying).length}/${o.n})`;
  if (o.type === 'hold' && o.left !== undefined && !o.done) return ` · ${Math.ceil(o.left)} s`;
  if (o.type === 'cargo' && o.what === 'mamute' && MX.mam && !MX.mam.delivered) return ` · blindagem ${Math.max(0, Math.round(MX.mam.v.hp / MX.mam.v.maxHp * 100))}%` + (MX.mam.o.locked ? ' · preso no campo de força' : '');
  return '';
}
// radar: estrada, caminhões, base Ossari (M), morro (anel amarelo) e a estática das torres de interferência
function mxRadar(c, toR, K, R) {
  if (!MX || !MX.on) return;
  c.save(); try { mxRadarIn(c, toR, K, R); } finally { c.restore(); }
}
function mxRadarIn(c, toR, K, R) {
  c.textAlign = 'center'; c.font = 'bold ' + (8 * K) + 'px system-ui';
  const road = MX.route || MX.out;
  if (road) { c.beginPath(); for (let i = 0; i < road.pts.length; i += 6) { const [x, y] = toR(road.pts[i]); if (i) c.lineTo(x, y); else c.moveTo(x, y); }
    c.strokeStyle = 'rgba(120,200,255,.35)'; c.lineWidth = 2 * K; c.lineJoin = 'round'; c.stroke(); c.lineJoin = 'miter'; }
  for (const t of MX.trucks) { const [x, y] = toR(t.pos); if (t.alive) { c.fillStyle = t.arrived ? '#4dff8a' : '#6fd0ff'; c.fillRect(x - 3 * K, y - 2 * K, 6 * K, 4 * K); } else { c.strokeStyle = '#776'; c.lineWidth = K; c.beginPath(); c.moveTo(x - 2.5 * K, y - 2.5 * K); c.lineTo(x + 2.5 * K, y + 2.5 * K); c.moveTo(x + 2.5 * K, y - 2.5 * K); c.lineTo(x - 2.5 * K, y + 2.5 * K); c.stroke(); } }
  for (const v of MX.allies) if (v.alive) { const [x, y] = toR(v.pos); c.strokeStyle = '#7dd8ff'; c.lineWidth = 1.3 * K; c.strokeRect(x - 3.5 * K, y - 3.5 * K, 7 * K, 7 * K); }
  if (MX.base) { const [x, y] = toR(MX.base); c.strokeStyle = MX.base.down ? 'rgba(200,140,255,.6)' : '#c07aff'; c.lineWidth = 2 * K; c.beginPath(); c.arc(x, y, 7 * K, 0, TAU); c.stroke(); c.fillStyle = '#e0b8ff'; c.fillText('M', x, y + 3 * K); }
  if (MX.hill) { const [x, y] = toR(MX.hill); c.strokeStyle = '#ffd84a'; c.lineWidth = 2 * K; c.setLineDash([3 * K, 2 * K]); c.beginPath(); c.arc(x, y, 7 * K, 0, TAU); c.stroke(); c.setLineDash([]); }
  if (MX.site && !MX.base && !MX.hill) { const [x, y] = toR(MX.site); c.strokeStyle = 'rgba(93,255,154,.8)'; c.lineWidth = 1.5 * K; c.setLineDash([2 * K, 2 * K]); c.beginPath(); c.arc(x, y, 9 * K, 0, TAU); c.stroke(); c.setLineDash([]); }
  if (JAM.on) {
    for (let k = 0; k < 110; k++) { const a = Math.random() * TAU, r = Math.sqrt(Math.random()) * R; c.fillStyle = `rgba(200,150,255,${Math.random() * .3})`; c.fillRect(Math.cos(a) * r, Math.sin(a) * r, 2 * K, 2 * K); }
    c.fillStyle = 'rgba(210,160,255,.9)'; c.font = 'bold ' + (7 * K) + 'px system-ui'; c.fillText('INTERFERÊNCIA', 0, -R * .78);
  }
}
function mxJamHide(e, d) { return JAM.on && d > 420 && e.kind !== 'jammer' && e !== G.sel; }

// ============================================================ apoio pesado da IA (Mamute): canhão de impacto e onda sônica
function mxAiHeavyFire(v, w, wi, tgt) {
  const T = tgt || (v.sup && v.sup.tgt); if (!T || !T.alive) return;
  if (w.ammo !== undefined) { if (v.ammo[wi] <= 0) return; v.ammo[wi]--; }
  const as = (G.ai ||= {})[v.kind] ||= { shots: 0, hits: 0, kills: 0 }; as.shots++;
  const from = muzzleWorld(v, wi), at = centerOf(T, V3()), sk = v.sup ? Math.min(1, v.sup.skill) : .6;
  if (T.vel) at.addScaledVector(T.vel, .05);
  const err = at.distanceTo(from) * Math.tan((w.spread || .3) * DEG) * (1.6 - sk); at.x += rand(-err, err); at.z += rand(-err, err); at.y = Math.max(at.y, heightAt(at.x, at.z));
  const s0 = G.curSrc, v0 = G.curSrcV; G.curSrc = 'sup'; G.curSrcV = v.kind;
  if (w.kind === 'blast') { sfx('cannon', 1.1, from); nukeDamage(at, w.blastR || 36, w); explode(at, 3.2, { debris: true }); sfx('cannon', 1.4, at); mushroomCloud(at, w.blastR || 36); }
  else { sfx('sonic', .8, from); sonicBurst(at, w); }
  G.curSrc = s0; G.curSrcV = v0;
}

// ============================================================ NOTAS B/A/S (pesquisa de 13/12: pesquisas/contato-hostil-tiers-precisao.md)
// 100 pontos: objetivo 20, base 25, tempo 20, pontaria 20, veículos 15 (parte sem dado sai da conta) + ajuste pela dificuldade.
// B = concluiu · A ≥ 70 · S ≥ 85 com no máximo 1 veículo perdido. Pontaria = RAJADAS certeiras, não balas: cada fatia de até
// 6 balas seguidas vale se tiver 3+ balas com inimigo a até 15° da cruz (1 km); certeira = pelo menos 1 acerto. Desperdiçar
// bala no céu vazio não conta contra. Com a mira automática (Q) em mais da metade das rajadas, a pontaria vale no máximo 10.
CARGO_CLS.mamute = { w: BEAM.cap, v: BEAM.slots, len: 99 }; CARGO_NAME.mamute = 'tanque Mamute';
const TIER_RANK = { B: 1, A: 2, S: 3 };
const _tq = new THREE.Vector3();
function tierAimed() {
  if (!G.camDir) return false;
  for (const e of enemies) { if (!e.alive || e.dying || !e.hostile || e.kind === 'power') continue;
    const c = centerOf(e, _tq), d = c.distanceTo(camera.position); if (d > 1000) continue;
    if (c.sub(camera.position).normalize().angleTo(G.camDir) < 15 * DEG) return true; }
  return false;
}
// rajada certeira: algum dano do jogador (acerto direto ou estilhaço) enquanto esta bala era processada
function tierBurst(p) {
  if (G.curBurst && G.hits > (G.curBurstH || 0)) G.curBurst.hit = true;
  G.curBurst = (p && p.burst) || null; G.curBurstH = G.hits;
}
function tierSlice(v, wi, w) {
  const T = G.tier || (G.tier = { slices: [], cur: null }), key = v.kind + wi, now = G.time, shell = w.kind === 'shell';
  let B = T.cur;
  if (!B || B.k !== key || now - B.last > .35 || B.n >= (shell ? 1 : 6)) { B = T.cur = { k: key, n: 0, last: now, hit: false, ok: false, auto: !!G.autoAim, shell }; T.slices.push(B); }
  B.n++; B.last = now; if (!B.ok) B.ok = tierAimed();
  return B;
}
// AJUDAS DE PONTARIA (pesquisa, itens 1 e 3): rajada nova começa com 40% da dispersão e chega a 100% em ~0,7 s de fogo
// contínuo (volta em ~0,3 s parado); com a cruz vermelha, o erro fica limitado a ~1,2–2× o raio do alvo (mais justo no Recruta).
function tierSpread(v, wi, w, gT, from) {
  let s = w.spread * DEG;
  if (w.kind === 'bullet') {
    const B = v.bloom || (v.bloom = []), BT = v.bloomT || (v.bloomT = []);
    const b = Math.max(0, (B[wi] || 0) - (G.time - (BT[wi] ?? -9)) / .3);
    s *= .4 + .6 * b; B[wi] = Math.min(1, b + (1 / w.rate) / .7); BT[wi] = G.time;
  }
  if (gT) { const d = Math.max(20, centerOf(gT, _tq).distanceTo(from)), k = clamp(1.2 + (DIFF.enemy - .5) * .75, 1.2, 2); s = Math.min(s, Math.atan(k * (gT.radius || 3) / d) / 1.4); }
  return s;
}
function tierPar(m) {
  if (m.par) return m.par;
  const W = m.waves || [], O = m.objectives || [];
  const pace = W.some(w => w.at === 'clear' || typeof w.at === 'string') || O.some(o => ['cargo', 'people', 'move', 'escort', 'reach', 'rescue', 'supply', 'drop', 'abduct', 'killdef', 'sabotage', 'kill', 'intercept', 'hold'].includes(o.type));
  if (!pace) return 0; // duração fixa: o tempo sai da conta
  let last = 0, clr = 0; for (const w of W) { if (typeof w.at === 'number') last = Math.max(last, w.at); else if (w.at === 'clear') clr += (w.after || 40) * 1.1; else clr += 60; }
  return Math.round(last + clr + 90);
}
function tierCalc(m) {
  const P = [], lost = vehicles.filter(v => !v.alive).length;
  // objetivo: fração salva ou entregue
  const fr = [], tx = [];
  const pe = objectives.find(o => o.type === 'people'); if (pe && CARGO.peopleTotal) { fr.push(Math.min(1, CARGO.people / CARGO.peopleTotal)); tx.push(CARGO.people + '/' + CARGO.peopleTotal + ' civis'); }
  if (MX && MX.esc) { fr.push((MX.esc.arrived + MX.esc.saved) / Math.max(1, MX.trucks.length)); tx.push((MX.esc.arrived + MX.esc.saved) + '/' + MX.trucks.length + ' cargas'); }
  for (const o of objectives) if (o.type === 'cargo' && o.what !== 'mamute') { const tot = CARGO.items.filter(q => q.cargo === o.what && !q.fromTruck).length; if (tot) { fr.push(Math.min(1, (CARGO.got[o.what] || 0) / tot)); tx.push((CARGO.got[o.what] || 0) + '/' + tot + ' ' + (CARGO_NAME[o.what] || o.what)); } }
  if (MX && MX.mam && MX.mam.delivered) { fr.push(clamp(MX.mam.v.hp / MX.mam.v.maxHp, 0, 1)); tx.push('Mamute com ' + Math.round(MX.mam.v.hp / MX.mam.v.maxHp * 100) + '%'); }
  if (MX && MX.icp) { const t = MX.icp.kills + MX.icp.esc; if (t) { fr.push(MX.icp.kills / t); tx.push(MX.icp.esc + ' fuga' + (MX.icp.esc === 1 ? '' : 's')); } }
  if (RESC.total && m.rescue) { fr.push(RESC.saved / RESC.total); tx.push(RESC.saved + '/' + RESC.total + ' civis'); }
  P.push({ k: 'obj', n: 'Objetivo', w: 20, f: fr.length ? fr.reduce((a, b) => a + b, 0) / fr.length : 1, txt: tx.join(' · ') || 'concluído' });
  const pr = objectives.find(o => o.type === 'protect');
  if (pr && pr.min > .02) { const ig = baseIntegrity(); P.push({ k: 'base', n: 'Base', w: 25, f: clamp((ig - pr.min) / Math.max(.05, .9 - pr.min), 0, 1), txt: Math.round(ig * 100) + '% (mínimo ' + Math.round(pr.min * 100) + '%)', ig, mn: pr.min }); }
  const par = tierPar(m); if (par) P.push({ k: 'time', n: 'Tempo', w: 20, f: clamp(1 - (G.time - par) / par, 0, 1), txt: fmtTime(G.time) + ' (alvo ' + fmtTime(par) + ')', par });
  const SL = ((G.tier && G.tier.slices) || []).filter(b => b.ok && (b.n >= 3 || b.shell));
  if (SL.length >= 5) { const hit = SL.filter(b => b.hit).length, ba = hit / SL.length, auto = SL.filter(b => b.auto).length > SL.length / 2; let f = clamp((ba - .4) / .45, 0, 1); if (auto) f = Math.min(f, .5);
    P.push({ k: 'aim', n: 'Pontaria', w: 20, f, txt: Math.round(ba * 100) + '% das rajadas certeiras (' + hit + '/' + SL.length + ')' + (auto ? ' · mira automática' : ''), ba, auto }); }
  P.push({ k: 'veh', n: 'Veículos', w: 15, f: [1, 8 / 15, 3 / 15][lost] ?? 0, txt: lost ? lost + ' perdido' + (lost > 1 ? 's' : '') : 'nenhum perdido', lost });
  const W = P.reduce((s, p) => s + p.w, 0), pts = P.reduce((s, p) => s + p.w * p.f, 0);
  const dn = diffName(), adj = { Recruta: -5, Soldado: -2, Veterano: 0, Elite: 3, Pesadelo: 5 }[dn] || 0;
  const score = clamp(Math.round(100 * pts / W + adj), 0, 100);
  return { P, W, score, tier: score >= 85 && lost <= 1 ? 'S' : score >= 70 ? 'A' : 'B', dn, adj, lost };
}
// por quê (a maior perda) e como subir (a meta mais barata para a próxima letra)
function tierWhy(R) {
  const loss = p => p.w * (1 - p.f) * 100 / R.W, P = R.P.slice().sort((a, b) => loss(b) - loss(a)), top = P[0];
  const why = top && loss(top) >= 1 ? `−${Math.round(loss(top))} em ${top.n}: ${top.txt}.` : 'Partida quase perfeita.';
  if (R.tier === 'S') return { why, how: '' };
  if (R.tier === 'A' && R.score >= 85) return { why, how: 'Para o S: perca no máximo 1 veículo.' };
  const need = (R.tier === 'B' ? 70 : 85) - R.score, tips = [];
  let left = need;
  for (const p of P) { if (left <= 0 || tips.length >= 2) break; const room = loss(p); if (room < 1) continue;
    const gain = Math.min(room, left), fN = Math.min(1, p.f + gain * R.W / 100 / p.w); left -= gain;
    if (p.k === 'time') tips.push('termine em até ' + fmtTime(p.par * (2 - fN)));
    else if (p.k === 'base') tips.push('feche com a base em ' + Math.ceil((p.mn + fN * (.9 - p.mn)) * 100) + '%');
    else if (p.k === 'aim') tips.push('acerte ' + Math.ceil((.4 + fN * .45) * 100) + '% das rajadas (curtas, com a cruz vermelha' + (p.auto ? ', sem a mira automática' : '') + ')');
    else if (p.k === 'veh') tips.push('não perca veículos');
    else tips.push('salve ou entregue tudo');
  }
  return { why, how: tips.length ? 'Para o ' + (R.tier === 'B' ? 'A' : 'S') + ': ' + tips.join(' e ') + '.' : '' };
}
function tierFinish(m, win) {
  const box = $('resTier'); if (box) box.style.display = 'none';
  if (!win || m.arcade || m.sandbox || !G.tier) return null;
  const R = tierCalc(m), Y = tierWhy(R);
  prog.tier ||= {}; const old = prog.tier[m.id];
  const best = !old || TIER_RANK[R.tier] > TIER_RANK[old.t] || (R.tier === old.t && R.score > old.s);
  if (best) { prog.tier[m.id] = { t: R.tier, s: R.score, d: R.dn }; store.set('ch_prog', prog); }
  if (box) { box.style.display = 'flex'; const L = $('resTierL'); L.textContent = R.tier; L.className = 'tier ' + R.tier;
    $('resTierW').innerHTML = `<b>${R.score}/100 · ${R.dn}</b>${R.adj ? ` (${R.adj > 0 ? '+' : ''}${R.adj} pela dificuldade)` : ''}${best && old ? ' · <b>nova melhor nota!</b>' : ''}<br>Por quê: ${Y.why}${Y.how ? '<br>' + Y.how : ''}`; }
  const bar = p => `<i style="display:inline-block;width:64px;height:6px;margin-right:8px;vertical-align:middle;background:#0007"><i style="display:block;height:100%;width:${Math.round(p.f * 100)}%;background:${p.f > .75 ? '#7dffb0' : p.f > .4 ? '#ffd84a' : '#ff7a5a'}"></i></i>`;
  return { R, rows: R.P.map(p => ['Nota · ' + p.n, bar(p) + Math.round(p.w * p.f) + '/' + p.w]) };
}
function tierTag(id) { const t = prog.tier && prog.tier[id]; return t ? ' · ' + t.t : ''; }
function tierCount(L) { const n = L.filter(m => prog.tier && prog.tier[m.id] && prog.tier[m.id].t === 'S').length; return n ? ` · S ${n}/${L.length}` : ''; }
function tierGoals(m) {
  const g = [], par = tierPar(m), pr = (m.objectives || []).find(o => o.type === 'protect');
  if (par) g.push('termine em até ' + fmtTime(par));
  if (pr && pr.min > .02) g.push('base acima de ' + Math.round((pr.min + .8 * (.9 - pr.min)) * 100) + '%');
  g.push('70% das rajadas certeiras', 'no máximo 1 veículo perdido');
  const t = prog.tier && prog.tier[m.id];
  return 'Metas para S: ' + g.join(' · ') + '.' + (t ? ` Sua melhor nota: ${t.t} (${t.s}, ${t.d}).` : '');
}
// inimigo dentro do feixe: sobe girando para o disco e vai sendo desintegrado; fora do feixe cai
function abductStep(e, dt, ground) {
  if (e.abduct > 0 && TR.on < .3) e.abduct = 0; // soltou o feixe: larga
  if (e.abduct > 0) {
    e.abduct -= dt; const v = e.abBy, w = v && v.def.weapons[1];
    const ax = TR.top.x, az = TR.top.z;
    e.pos.x += (ax - e.pos.x) * Math.min(1, 1.6 * dt); e.pos.z += (az - e.pos.z) * Math.min(1, 1.6 * dt);
    e.pos.y += (16 + (TR.top.y - e.pos.y) * .4) * dt; e.vel.set(0, 0, 0); e.fallV = 0;
    e.mesh.rotation.y += dt * 4; e.mesh.rotation.z = Math.sin(e.t * 3) * .4;
    if (Math.random() < .5) FIRE.spawn(e.pos.x + rand(-1, 1), e.pos.y, e.pos.z + rand(-1, 1), rand(-2, 2), rand(1, 4), rand(-2, 2), .25, 1.2, .2, .8, 3, 2.4, .1, .6, .5, 1, 0, 0);
    if (w) { G.curSrc = null; damageEnemy(e, w.dmg * dt); }
    if (e.alive && !e.dying && e.pos.distanceTo(TR.top) < 6 + e.radius) { G.curSrc = null; damageEnemy(e, 1e5); }
    return true;
  }
  // solto: inimigo de terra cai; aéreo volta a voar
  if (!e.def.air && e.pos.y > ground + 1.4) { e.fallV = (e.fallV || 0) - 25 * dt; e.pos.y += e.fallV * dt;
    if (e.pos.y <= ground + 1) { e.pos.y = ground + 1; damageEnemy(e, Math.min(e.maxHp * .4, Math.abs(e.fallV) * 3)); explode(e.pos, 1.2, {}); delete e.abduct; }
    return true; }
  delete e.abduct; return false;
}
// DISCO INIMIGO: paira a ~70 m do chão rodeando o alvo a 150–230 m, carrega o núcleo (aviso: brilho e faíscas)
// e solta um raio com clarão e trovão. O raio fere e incendeia prédios e veículos.
function saucerEnemy(e, dt, ground) {
  if (!e.orb) { e.orb = rand(0, TAU); e.orbR = rand(150, 230); e.cd = rand(4, 7); e.alt = rand(60, 85); }
  if (!e.target || e.target.alive === false || (e.retT = (e.retT || 0) - dt) <= 0) { e.target = pickTarget(e); e.retT = rand(10, 16); }
  const T = e.target; if (!T) return;
  const tc = T.isBuilding ? V3(T.pos.x, bY(T) + T.height * .6, T.pos.z) : centerOf(T, V3());
  e.orb += dt * 40 / e.orbR * (e.dirS ||= Math.random() < .5 ? 1 : -1);
  const want = V3(tc.x + Math.cos(e.orb) * e.orbR, 0, tc.z + Math.sin(e.orb) * e.orbR);
  want.y = Math.max(heightAt(want.x, want.z), region.water, ground) + e.alt + Math.sin(e.t * 1.3) * 3;
  const d = want.sub(e.pos), dl = d.length(), spd = Math.min(55, dl * .8);
  e.vel.lerp(d.setLength(spd), Math.min(1, 1.5 * dt)); e.pos.addScaledVector(e.vel, dt);
  e.pos.y = Math.max(e.pos.y, heightAt(e.pos.x, e.pos.z) + 25);
  e.mesh.rotation.y += dt * 2.5; e.mesh.rotation.z = clamp(e.vel.x * .004, -.15, .15);
  const dist = e.pos.distanceTo(tc);
  e.cd -= dt * (G.eRate || 1);
  if (e.cd < 1 && dist < 420) { // carregando
    if (Math.random() < .6) FIRE.spawn(e.pos.x + rand(-2, 2), e.pos.y - 2, e.pos.z + rand(-2, 2), rand(-3, 3), rand(-2, 1), rand(-3, 3), .12, 1.6, .3, 1.5, 1.8, 5, .4, .5, 2, 1, 0, 0);
    if (!e.chg) { e.chg = true; grabLight({ pos: e.pos }, '#9fb4ff', 2500, 1); }
  }
  if (e.cd <= 0) {
    e.chg = false;
    if (dist > 420) { e.cd = .5; return; }
    e.cd = rand(4.5, 6.5);
    enemyZap(e, T, e.def.atk, 2.5);
  }
}
// raio de um inimigo (disco, Colosso, matriz) num alvo: dano, clarão, trovão e fogo no ponto
function enemyZap(e, T, dmg0, below = 2.5) {
  const tc = T.isBuilding ? V3(T.pos.x, bY(T) + T.height * .6, T.pos.z) : centerOf(T, V3());
  const from = e.pos.clone(); from.y -= below;
  const to = tc.add(V3(rand(-3, 3), rand(-2, 2), rand(-3, 3)));
  lightning(from, to, { w: e.kind === 'dropship' ? .9 : .55, light: e.kind === 'dropship' ? 22000 : 14000 });
  const dmg = dmg0 * (G.eDmg || 1);
  G.curOwner = 'e';
  if (T.isBuilding) damageBuilding(T, dmg, from); else if (T === player) damagePlayer(dmg); else hurtVehicle(T, dmg);
  G.curOwner = null;
  ignite(to, 'e', 10, 5, 6);
}
// canhão de impacto: sem projétil — a explosão nasce na hora onde a mira toca (até o alcance), em área
function blastShot(v, w, from) {
  // canhão de impacto: o projétil não aparece — só a detonação no alvo, em forma de cogumelo
  // MIRA AUTOMÁTICA (o tiro é instantâneo, então tem que pegar): travado > inimigo mais perto da cruz (cone de 7°,
  // conta o tamanho do alvo) > quadrado branco (até 20°). No Mamute os cones são w.aimCone/w.selCone (14° e 40°). Com alvo, detona em cima dele, sem dispersão.
  const T = blastTarget(from, w);
  let at;
  if (T) { at = centerOf(T, V3()); if (T.vel) at.addScaledVector(T.vel, .05); }
  else {
    at = G.aimPoint.clone(); { const dd = at.distanceTo(from) * Math.tan(w.spread * DEG); at.x += rand(-dd, dd); at.z += rand(-dd, dd); at.y = Math.max(at.y, heightAt(at.x, at.z)); }
    if (at.distanceTo(from) > w.range) at.copy(from).add(_d.copy(G.aimPoint).sub(from).setLength(w.range));
    firstBuildingHit(from, at); // mira livre atravessando a base: a detonação acontece no primeiro prédio do caminho
  }
  sfx('cannon', 1.2); G.shake += .5;
  for (let i = 0; i < 8; i++) SMOKE.spawn(from.x, from.y, from.z, rand(-3, 3), rand(0, 3), rand(-3, 3), rand(1, 2), 1.2, 6, .5, .5, .5, .6, .6, .6, .5, 2, 1);
  const R = w.blastR || 36;
  nukeDamage(at, R, w);
  explode(at, 3.2, { debris: true }); sfx('cannon', 1.5, at);
  mushroomCloud(at, R);
}
function blastTarget(from, w) {
  const ok = e => e && e.alive && !e.dying && e.hostile && e.pos.distanceTo(from) <= w.range + (e.radius || 3);
  if (G.locked && ok(G.lock)) return G.lock;
  if (G.autoAim && ok(G.autoTgt)) return G.autoTgt; // Q ligado: todo tiro vai no alvo da mira automática
  const cam = camera.position, ad = new THREE.Vector3().copy(G.aimPoint).sub(cam).normalize(), c = new THREE.Vector3(), t = new THREE.Vector3();
  let best = null, ba = (w.aimCone || 7) * DEG;
  for (const e of enemies) { if (!ok(e)) continue; centerOf(e, c); const d = c.distanceTo(cam) || 1;
    const a = t.copy(c).sub(cam).normalize().angleTo(ad) - Math.atan((e.radius || 3) / d); if (a < ba) { ba = a; best = e; } }
  if (!best && ok(G.sel)) { centerOf(G.sel, c); if (t.copy(c).sub(cam).normalize().angleTo(ad) < (w.selCone || 20) * DEG) best = G.sel; }
  return best;
}
// encurta o segmento from→at até o primeiro prédio (cilindro) que ele cruza
function firstBuildingHit(from, at) {
  const dx = at.x - from.x, dy = at.y - from.y, dz = at.z - from.z, L = Math.hypot(dx, dy, dz) || 1;
  let best = 1;
  for (const b of buildings) {
    const top = bY(b) + b.height * (b.mesh ? b.mesh.scale.y : 1), r = b.radius * .85;
    for (let k = 0; k <= 1; k += 2 / L) { // passos de 2 m
      if (k >= best) break;
      const x = from.x + dx * k, y = from.y + dy * k, z = from.z + dz * k;
      if (y < top && Math.hypot(x - b.pos.x, z - b.pos.z) < r) { best = k; break; }
    }
  }
  if (best < 1) at.set(from.x + dx * best, from.y + dy * best, from.z + dz * best);
  return best < 1;
}
// dano da detonação: área enorme. Inimigos levam o dano cheio no centro (35% na borda); estruturas — inclusive as
// da própria base (fogo amigo) — perdem metade da vida no centro e ~35% na borda: caem em 2 ou 3 tiros.
function nukeDamage(at, R, w) {
  for (const e of enemies.slice()) { if (!e.alive || e.dying) continue; const d = e.pos.distanceTo(at); if (d < R + e.radius) damageEnemy(e, w.dmg * clamp(1 - d / (R + e.radius), .35, 1)); }
  if (G.state !== 'play') return;
  for (const b of buildings) {
    if (at.y > bY(b) + b.height + R) continue;
    const d = Math.hypot(b.pos.x - at.x, b.pos.z - at.z); if (d >= R + b.radius) continue;
    const f = 1 - .3 * d / (R + b.radius);
    if (!b.alive) { damageBuilding(b, w.dmg * f, at, true); continue; }
    const dd = b.maxHp * .56 * f;
    if (G.curSrc !== 'sup' && tmB(b) === 'A') { const k = 'jogador'; (G.ff ||= {})[k] = (G.ff[k] || 0) + dd; }
    damageBuilding(b, dd, at, true);
  }
  envSplash(at, R * 1.15, w.dmg * 3);
}
// cogumelo: clarão e bola de fogo no chão, anel de poeira que corre para fora, coluna subindo e o chapéu
// (toro de fumaça que rola e se abre no alto, com fogo por dentro no começo)
// clarão instantâneo do tiro 1 do Mamute: tremida, onda de lente, luz, DUAS ondas de energia roxa no chão, bola de fogo baixa e o
// anel de poeira que corre para fora. Também é o impacto no chão de aeronave abatida (updateWrecks). Só efeito: o dano é à parte.
function blastFlash(at, gy, gh, shake = 1.4) {
  const P = at.clone(), Q = S.particles;
  G.shake += shake; lensWave(at, 1.3, 1.5, 1); setTimeout(() => lensWave(at, 1.2, .9, 1.2), 140);
  grabLight({ pos: P.clone().setY(gh + 8) }, '#ffd090', 9000, .7);
  plasmaDisc(at, gh, 3); setTimeout(() => plasmaDisc(at, gh, 3.8), 120);
  PFLOOR = gy;
  for (let i = 0; i < 40 * Q; i++) FIRE.spawn(P.x + rand(-4, 4), gh + rand(1, 7), P.z + rand(-4, 4), rand(-7, 7), rand(4, 14), rand(-7, 7), rand(.8, 1.5), rand(6, 9), rand(10, 15), 3.2, 1.4, .35, 1, .2, .04, .9, 1.2, -4);
  for (let i = 0; i < 48 * Q; i++) { const a = i / (48 * Q) * TAU + rand(-.05, .05), sp = rand(18, 28);
    SMOKE.spawn(P.x + Math.cos(a) * 4, gh + rand(.5, 2.5), P.z + Math.sin(a) * 4, Math.cos(a) * sp, rand(1, 3), Math.sin(a) * sp, rand(3, 5), rand(4, 6), rand(12, 18), .66, .58, .46, .72, .66, .56, .7, 1.1, -.2); }
  PFLOOR = -1e9;
}
function mushroomCloud(at, R) {
  const gy = heightAt(at.x, at.z), gh = Math.max(gy, at.y - 3), H = R * 1.3, P = at.clone(), Q = S.particles;
  blastFlash(at, gy, gh, 1.4);
  let acc = 0;
  fx.push({ t: 0, dur: 3.2, update(k, dt) {
      acc += dt || .016; if (acc < .05) return; acc = 0;
      const top = gh + H * Math.min(1, k * 1.7 + .15), rr = R * .3 * (.6 + k * .9);
      for (let i = 0; i < 5 * Q; i++) { const y = gh + rand(0, top - gh); // coluna
        SMOKE.spawn(P.x + rand(-2.5, 2.5), y, P.z + rand(-2.5, 2.5), rand(-1, 1), rand(8, 14), rand(-1, 1), rand(3.5, 5.5), rand(5, 7), rand(9, 13), .36, .28, .22, .42, .38, .34, .92, 1.5, -.3); }
      for (let i = 0; i < 9 * Q; i++) { const a = rand(0, TAU), r = rr * rand(.7, 1.1); // chapéu (toro)
        SMOKE.spawn(P.x + Math.cos(a) * r, top + rand(-3, 3), P.z + Math.sin(a) * r, Math.cos(a) * rand(2, 5), rand(1, 4), Math.sin(a) * rand(2, 5), rand(6, 9), rand(10, 13), rand(22, 32), .5, .32, .2, .38, .34, .31, .95, .8, -.15); }
      if (k < .55) for (let i = 0; i < 4 * Q; i++) { const a = rand(0, TAU), r = rand(0, rr * .8);
        FIRE.spawn(P.x + Math.cos(a) * r, top + rand(-4, 2), P.z + Math.sin(a) * r, rand(-2, 2), rand(2, 5), rand(-2, 2), rand(.7, 1.2), rand(8, 12), rand(12, 16), 3, 1.2, .3, 1, .2, .04, .85, 1, -2); }
    }, end() {} });
}
// onda sônica: casca de ar comprimido invisível — só o contorno brilha em ciano (fresnel) e o ar atrás tremula.
// Voa até a mira e estoura em área; dano menor que o canhão de impacto, mas acerta fácil.
const SONIC_MAT = new THREE.ShaderMaterial({
  uniforms: { uOp: { value: 1 }, uCol: { value: new THREE.Color('#5ff4ff') } },
  vertexShader: `varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix * vec4(position,1.); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }`,
  fragmentShader: `uniform float uOp; uniform vec3 uCol; varying vec3 vN; varying vec3 vV;
    void main(){ float f = 1. - abs(dot(normalize(vN), normalize(vV))); float rim = pow(f, 2.2); float band = smoothstep(.35,.7,f) * (1. - smoothstep(.92,1.,f)) * .9;
      float fill = .16; // véu ciano por dentro: a onda é visível, não só o borrão
      gl_FragColor = vec4(uCol * (rim * 3.2 + band * 1.6 + fill), clamp((rim * 1.4 + band + fill) * uOp, 0., 1.)); }`,
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide
});
const SONIC_GEO = new THREE.SphereGeometry(1, 32, 20);
const SONIC_RING_GEO = new THREE.RingGeometry(.86, 1, 64), SONIC_RING_MAT = new THREE.MeshBasicMaterial({ color: new THREE.Color(.6, 3, 3.4), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
function sonicShell(at, R0, R1, dur, sq) { // casca que cresce (sq achata no eixo de voo)
  const m = new THREE.Mesh(SONIC_GEO, SONIC_MAT.clone()); m.position.copy(at); m.layers.set(1); scene.add(m); return m; }
function sonicWave(v, w, from) {
  const T0 = blastTarget(from, w), tgt = T0 ? centerOf(T0, V3()).addScaledVector(T0.vel || _e.set(0, 0, 0), .05) : G.aimPoint.clone();
  const D = tgt.clone().sub(from); const L = Math.min(D.length(), w.range || MISSILE_RANGE); D.normalize(); tgt.copy(from).addScaledVector(D, L);
  sfx('sonic', 1, from); G.shake += .5; lensWave(from.clone().addScaledVector(D, 6), .35, .45, .2);
  const shells = [];
  for (let r = 0; r < 3; r++) { const s = sonicShell(from); s.lookAt(tgt); shells.push(s); }
  const T = .14, O = from.clone(); sonicBurst(tgt, w); // instantânea: o dano acontece no clique; o rastro é só visual
  // a onda também varre o caminho: inimigos dentro do raio da casca (~9 m) ao longo do trajeto levam 60% do dano
  for (const e of enemies.slice()) { if (!e.alive || e.dying || !e.hostile) continue;
    _e.copy(e.pos).sub(O); const k = clamp(_e.dot(D), 0, L); if (k >= L - w.splash) continue; // a ponta já é do estouro
    const dist = _e.addScaledVector(D, -k).length(); if (dist < 9 + e.radius) damageEnemy(e, w.dmg * .6); }
  fx.push({ t: 0, dur: T + .01, update(k) { const d = k * L;
      shells.forEach((s, r) => { const dd = Math.max(0, d - r * 2.2); s.position.copy(O).addScaledVector(D, dd); const sc = 3 + r * .9 + Math.min(6, dd * .04); s.scale.set(sc, sc, sc * .45); s.material.uniforms.uOp.value = .9 - r * .25; });
      if (Math.random() < .4) { const p = shells[0].position, gy = heightAt(p.x, p.z); if (p.y - gy < 4) SMOKE.spawn(p.x + rand(-2, 2), gy + .3, p.z + rand(-2, 2), D.x * 5, 1.2, D.z * 5, rand(.6, 1), 1, 4, .62, .58, .5, .64, .6, .52, .35, 1.5, 1); } },
    end() { for (const s of shells) { scene.remove(s); s.material.dispose(); } } });
}
function sonicBurst(at, w) {
  splash(at, w.splash, w.dmg, 'p'); sfx('sonic', 1.3, at); G.shake += .4; lensWave(at, .8, 1.3, .6); setTimeout(() => lensWave(at, .9, .8, .9), 80);
  for (const e of enemies) { if (!e.alive || e.dying || !e.vel) continue; _e.copy(e.pos).sub(at); const d = _e.length(); if (d < w.splash + e.radius) e.vel.addScaledVector(_e.normalize(), 18 * (1 - d / (w.splash + e.radius))); }
  const gy = heightAt(at.x, at.z);
  for (let r = 0; r < 3; r++) { const s = sonicShell(at); 
    fx.push({ t: -r * .08, dur: .7, update(k) { if (k < 0) { s.visible = false; return; } s.visible = true; const R = .5 + k * w.splash * (1 - r * .15); s.scale.set(R, R * .7, R); s.material.uniforms.uOp.value = (1 - k) * (1 - r * .25); },
      end() { scene.remove(s); s.material.dispose(); } }); }
  // anéis ciano que correm pelo chão (bem visíveis) + clarão
  grabLight({ pos: at.clone() }, '#5ff4ff', 3500, .35);
  for (let r = 0; r < 2; r++) { const ring = new THREE.Mesh(SONIC_RING_GEO, SONIC_RING_MAT.clone()); ring.rotation.x = -Math.PI / 2; ring.position.set(at.x, Math.max(gy, at.y - 3) + .6, at.z); ring.layers.set(1); scene.add(ring);
    fx.push({ t: -r * .12, dur: .65, update(k) { if (k < 0) { ring.visible = false; return; } ring.visible = true; const R = 1 + k * w.splash * 1.1; ring.scale.set(R, R, 1); ring.material.opacity = (1 - k) * .95; },
      end() { scene.remove(ring); ring.material.dispose(); } }); }
  for (let i = 0; i < 24; i++) { const a = i / 24 * TAU; SMOKE.spawn(at.x + Math.cos(a) * 2, Math.max(gy, at.y - 3) + .4, at.z + Math.sin(a) * 2, Math.cos(a) * 14, 1, Math.sin(a) * 14, rand(.6, 1), 1.2, 4, .62, .58, .5, .64, .6, .52, .4, 2.5, 1); }
}
function muzzleWorld(v, wi) {
  const list = v.m.muzzles[wi];
  const m = list[v.mi[wi] % list.length]; v.mi[wi]++;
  return m.getWorldPosition(V3());
}
// alvo para míssil perseguidor: inimigo hostil mais alinhado com 'dir' dentro do cone e do alcance (a distância pesa pouco)
// ---- míssil inteligente: rota por cima do relevo
// verifica a linha míssil→alvo; se o relevo cortar a linha, troca o ponto de mira por um ponto acima da crista
// (a crista mais alta no caminho + folga). Recalcula 10×/s.
function missileRoute(p, tc, dt) {
  p.routeT = (p.routeT || 0) - dt;
  if (p.routeT <= 0) {
    p.routeT = .1; p.via = null;
    const dx = tc.x - p.pos.x, dy = tc.y - p.pos.y, dz = tc.z - p.pos.z, L = Math.hypot(dx, dz);
    if (L > 30) {
      let worst = 0, wi = 0; const N = Math.min(24, Math.ceil(L / 25));
      for (let i = 1; i < N; i++) { const f = i / N, gx = p.pos.x + dx * f, gz = p.pos.z + dz * f;
        const toT = L * (1 - f); if (toT < 45) break; // perto do alvo a folga some: deixa mergulhar
        const over = Math.max(heightAt(gx, gz), region.water) + (p.direct ? .5 : 14 * Math.min(1, toT / 120)) - (p.pos.y + dy * f); if (over > worst) { worst = over; wi = f; } }
      if (worst > 0) { const gx = p.pos.x + dx * wi, gz = p.pos.z + dz * wi; p.via = V3(gx, Math.max(heightAt(gx, gz), region.water) + (p.direct ? 10 : 30), gz); p.viaF = wi; }
    }
  }
  if (p.via) { // ainda antes da crista? então mira no ponto acima dela
    const dTo = Math.hypot(p.via.x - p.pos.x, p.via.z - p.pos.z);
    if (dTo > 15) tc.copy(p.via); else p.via = null;
  }
}
// olha 0,2–1,2 s à frente na direção do voo: se o chão (ou a água) estiver perto, puxa o nariz para cima
function terrainPullUp(p, sp, dt) {
  if (p.age < .15 && p.pos.y - Math.max(heightAt(p.pos.x, p.pos.z), region.water) > 5) return; // saiu rente ao chão (pousado): já corrige desde o disparo
  _c.copy(p.vel).normalize(); let need = 0; const pE = p.owner === 'e'; // míssil inimigo (guiagem leve): folga e puxão menores, senão sobe e passa por cima
  const dT0 = p.target && p.target.alive ? centerOf(p.target, _d).distanceTo(p.pos) : p.aimPt ? p.aimPt.distanceTo(p.pos) : Infinity; // sem inimigo, o ponto mirado também é alvo
  for (const tt of [.2, .45, .75, 1.2]) { if (sp * tt > dT0 - 35) break; // o chão perto/depois do alvo não conta (senão o míssil não desce no alvo de chão)
    const x = p.pos.x + _c.x * sp * tt, z = p.pos.z + _c.z * sp * tt, y = p.pos.y + _c.y * sp * tt;
    const g = Math.max(heightAt(x, z), region.water) + (p.direct ? .3 : pE ? 5 : dT0 > 220 ? 13 : 6); if (y < g) need = Math.max(need, (g - y) / (sp * tt) * 1.8 + .15); } // cruzeiro bem acima do chão: passa POR CIMA dos morros
  if (dT0 < 90) need *= Math.max(0, (dT0 - 25) / 65) * .5; // alvo (ou ponto mirado) perto: deixa mergulhar nele
  if (need > 0) { _c.y += Math.min(need, 1.2) * Math.min(1, 9 * dt) * (pE ? 1.4 : p.direct ? 1.5 : 4); p.vel.copy(_c.normalize()); } // tiro direto: correção suave (não desfaz o tiro reto)
}
// míssil de chão: decide UMA vez, no disparo, entre DIRETO (sai do lançador na direção da mira) e POR CIMA (alvo longe, relevo ou prédio
// da própria base no caminho: sobe só o necessário para passar a crista com folga). Até 23 heightAt, só no disparo (nada por quadro).
const _mlR = V3(), _mlA = V3();
const _mlE = V3();
function envOnLine(a, b, skipAimed) { // peça do cenário cortando a linha de tiro a→b (menos a que está no próprio ponto mirado, se pedido)
  const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2, L = Math.hypot(b.x - a.x, b.z - a.z) / 2 + 2; let blk = false;
  envQuery(mx, mz, L, o => { if (blk || o.invuln || !o.alive) return;
    if (skipAimed && Math.hypot(o.x - b.x, o.z - b.z) < o.r + 1.5) return; // mira na própria peça: tiro direto nela
    _mlE.set(o.x, o.y + o.h * .55, o.z); if (segSphere(a, b, _mlE, Math.max(o.r, o.h * .55))) blk = true; });
  return blk;
}
function groundLaunch(from, aimPt, tgt, dir) { // dir entra apontando para aimPt e sai com a direção final; true = direto
  const R = tgt ? centerOf(tgt, _mlR) : aimPt;
  const dx = R.x - from.x, dz = R.z - from.z, L = Math.hypot(dx, dz);
  const base = shotHitsBase(from, R) || (!!tgt && shotHitsBase(from, aimPt)); let blocked = base, need = -Infinity; // com alvo, o míssil sai rumo à cruz: essa linha também conta
  const N = clamp(Math.ceil(L / 20), 4, 24);
  for (let i = 1; i < N; i++) {
    const f = i / N, d = L * f, dR = L - d; if (dR < 12) break; // o chão junto do alvo não conta
    const g = Math.max(heightAt(from.x + dx * f, from.z + dz * f), region.water);
    if (from.y + (R.y - from.y) * f < g + MSL_LIVRE * Math.min(1, dR / 40)) blocked = true;
    need = Math.max(need, Math.atan2(g + mslFolga(d) - from.y, d));
  }
  if (!blocked && envOnLine(from, R, !tgt)) blocked = true; // barricada, árvore, pedra, caixa ou caminhão no caminho: passa por cima
  const far = !!tgt && L > MSL_PERTO;
  if (!blocked && !far) return true; // DIRETO: dir não muda
  const [ay, ap] = anglesTo(from, aimPt);
  let up = blocked ? need : -Infinity;
  if (base) up = Math.max(up, MSL_BASE); // prédio da própria base na frente: o mesmo arco que a IA usa
  if (far) up = Math.max(up, lerp(MSL_LONGE0, MSL_LONGE1, smooth(MSL_PERTO, 900, L)));
  dirFrom(ay, clamp(Math.max(ap, up), ap, MSL_MAX), dir); // rumo da mira; só a elevação sobe (nunca abaixo da mira)
  return false;
}
// prédio INIMIGO que o raio da mira atravessa (computeAim não testa prédios: a mira numa torre do MOBA caía no chão atrás dela)
function aimBuilding(o, d, maxT) {
  let best = null, bt = maxT;
  for (const b of buildings) { if (!b.alive || !hostile('A', tmB(b))) continue; // só prédio inimigo (base B, torres do MOBA): o da própria base o míssil contorna por cima
    const ox = o.x - b.pos.x, oz = o.z - b.pos.z, A = d.x * d.x + d.z * d.z; if (A < 1e-6) continue;
    const r = b.radius * .9, B = ox * d.x + oz * d.z, C = ox * ox + oz * oz - r * r, D = B * B - A * C; if (D < 0) continue;
    const t = (-B - Math.sqrt(D)) / A; if (t < 2 || t >= bt) continue;
    const y = o.y + d.y * t, y0 = bY(b); if (y < y0 || y > y0 + b.height * b.mesh.scale.y) continue;
    bt = t; best = b; }
  return best ? { b: best, t: bt } : null;
}
function acquireMissileTarget(from, dir, cone, range) {
  let best = null, bs = Infinity;
  for (const e of enemies) {
    if (!e.alive || e.dying || !e.hostile) continue;
    _g.copy(e.pos).sub(from); const d = _g.length(); if (d > range || d < 1) continue;
    const a = _g.normalize().angleTo(dir); if (a > cone) continue;
    const s = a + d / range * .15; if (s < bs) { bs = s; best = e; }
  }
  return best;
}
// METRALHADORA PERSEGUIDORA: se a cruz está perto de um inimigo (cone de S.gunAssist graus), a rajada sai
// para o ponto de interceptação e cada projétil ainda corrige a rota em voo, de leve, até o alvo
const _ga = new THREE.Vector3(), _gb = new THREE.Vector3();
// SETA DO PRÓXIMO ALVO (alto da tela): aponta o inimigo mais urgente — drone mergulhando, depois o mais perto da
// base/do jogador. Para cima = à frente, para baixo = atrás; mostra nome e distância, vermelha quando já dá pra atirar
const _na = new THREE.Vector3(), _nq = new THREE.Quaternion();
function nextTarget() {
  let best = null, bs = 1e9;
  for (const e of enemies) {
    if (!e.alive || e.dying || !e.hostile) continue;
    const db = Math.hypot(e.pos.x, e.pos.z), dp = player ? e.pos.distanceTo(player.pos) : db;
    let s = Math.min(db, dp); if (e.diving) s *= .3; if (e.kind === 'dropship') s *= .6; if (e.boss) s *= .5;
    if (s < bs) { bs = s; best = e; }
  }
  return best;
}
// MARCAÇÃO: colchetes VERDES nos veículos de apoio (apagados quando em espera) e etiqueta AZUL com vida em cada estrutura da base
// (MOBA: etiqueta VERMELHA nos prédios da base inimiga B, quando a câmera está a menos de 340 m deles)
const MARKS = []; const _mk = new THREE.Vector3();
function markEl(i) {
  let el = MARKS[i]; if (el) return el;
  el = document.createElement('div');
  el.style.cssText = 'position:fixed;left:0;top:0;pointer-events:none;z-index:4;font:600 10px system-ui;color:#cfe6ff;text-shadow:0 0 3px #000;text-align:center;white-space:nowrap;will-change:transform';
  el.innerHTML = '<div class="mkBox" style="margin:0 auto;border:2px solid #4aa3ff;border-radius:3px;box-shadow:0 0 6px #2a7fff99"></div><div class="mkTxt" style="margin-top:2px"></div>'
    + '<div style="width:46px;height:3px;margin:1px auto 0;background:#0009"><div class="mkBar" style="height:100%;background:#4aa3ff"></div></div>';
  document.body.appendChild(el); return (MARKS[i] = el);
}
function updateMarks() {
  let n = 0;
  const show = (pos, rad, label, f, isVeh, wait, foe) => {
    _mk.copy(pos).project(camera); if (_mk.z > 1 || Math.abs(_mk.x) > 1.05 || Math.abs(_mk.y) > 1.05) return;
    const d = camera.position.distanceTo(pos); if (d < 6) return;
    const x = (_mk.x * .5 + .5) * innerWidth, y = (.5 - _mk.y * .5) * innerHeight;
    const px = clamp(rad / d * innerHeight * 1.1, isVeh ? 14 : 10, 120);
    const el = markEl(n++), box = el.firstChild;
    el.style.display = ''; el.style.transform = 'translate(' + (x - 40) + 'px,' + (y - px / 2) + 'px)'; el.style.width = '80px';
    box.style.width = px + 'px'; box.style.height = px + 'px'; box.style.display = isVeh ? '' : 'none';
    // veículos de apoio = VERDE; construções = AZUL
    const col = foe ? '#ff5a4a' : isVeh ? '#4cff8a' : '#4aa3ff';
    box.style.borderColor = col; box.style.boxShadow = '0 0 6px ' + (foe ? '#ff3a2a99' : isVeh ? '#1fd86a99' : '#2a7fff99');
    el.style.color = foe ? '#ffd6cf' : isVeh ? '#d4ffe2' : '#cfe6ff'; el.style.opacity = wait ? .55 : 1;
    el.children[1].textContent = label + (wait ? ' · em espera' : ' · ' + Math.ceil(f * 100) + '%');
    const bar = el.children[2].firstChild; bar.style.width = (f * 100) + '%'; bar.style.background = foe || f > .5 ? col : f > .25 ? '#ffc14a' : '#ff5a4a';
  };
  if (G.state === 'play') coopMarks(show);
  if (G.state === 'play' && S.allyMarks !== false) {
    for (const v of vehicles) if (v !== player && v.alive) show(_mk.copy(v.pos).setY(v.pos.y + v.def.cam.pivot * .6), (v.radius || 4) * 1.6, v.nick || v.def.name, v.hp / v.maxHp, true, !v.net && !supportOn(v), !!v.team && v.team !== 'A');
    for (const b of buildings) if (!b.civil && b.alive && tmB(b) === 'A') { const top = bY(b) + b.height * (b.mesh ? b.mesh.scale.y : 1) + 2; show(_mk.set(b.pos.x, top, b.pos.z), b.radius, b.name, Math.max(0, b.hp) / b.maxHp, false); }
    if (BASE_B.on) for (const b of buildings) if (tmB(b) !== 'A' && b.alive && Math.hypot(b.pos.x - camera.position.x, b.pos.z - camera.position.z) < 340) {
      const top = bY(b) + b.height * (b.mesh ? b.mesh.scale.y : 1) + 2; show(_mk.set(b.pos.x, top, b.pos.z), b.radius, b.name, Math.max(0, b.hp) / b.maxHp, false, false, hostile('A', tmB(b))); }
  }
  for (let i = n; i < MARKS.length; i++) MARKS[i].style.display = 'none';
}
function updateNextArrow() {
  let el = $('nextArrow');
  if (!el) {
    el = document.createElement('div'); el.id = 'nextArrow';
    el.style.cssText = 'position:fixed;left:50%;top:64px;transform:translateX(-50%);pointer-events:none;z-index:5;text-align:center;font:700 12px system-ui;color:#bff;text-shadow:0 0 3px #000;display:none';
    el.innerHTML = '<svg width="58" height="58" viewBox="-23 -23 46 46" style="display:block;margin:0 auto;filter:drop-shadow(0 0 3px #000)"><circle r="20" fill="#000a" stroke="currentColor" stroke-opacity=".7" stroke-width="1.5"/>'
      + '<g id="naRot"><path d="M0,-16 L9,6 L0,1 L-9,6 Z" fill="currentColor" stroke="#000" stroke-opacity=".6"/></g></svg><div id="naTxt" style="margin-top:3px;padding:2px 8px;background:#000b;border-radius:9px;white-space:nowrap"></div>';
    document.body.appendChild(el);
  }
  const e = G.state === 'play' && S.nextArrow !== false && !G.radarDown ? nextTarget() : null; // sem radar: sem seta
  if (!e) { el.style.display = 'none'; return; }
  el.style.display = '';
  _nq.copy(camera.quaternion).invert(); _na.copy(centerOf(e, _na)).sub(camera.position).applyQuaternion(_nq);
  const rot = Math.atan2(_na.x, -_na.z), d = player ? e.pos.distanceTo(player.pos) : _na.length();
  $('naRot').setAttribute('transform', 'rotate(' + (rot / DEG).toFixed(1) + ')');
  const inReach = player && d < playerReach(player);
  el.style.color = inReach ? '#ff6a5a' : '#9ff';
  $('naTxt').textContent = e.def.name + ' · ' + (d >= 1000 ? (d / 1000).toFixed(1) + ' km' : Math.round(d) + ' m');
}
function gunAssistTarget(from, speed, vel) {
  if (player && player.radarOff) return null;
  const cone = S.gunAssist * DEG; let best = null, ba = cone;
  for (const e of enemies) {
    if (!e.alive || e.dying || !e.hostile) continue;
    const c = centerOf(e, _gb), d = c.distanceTo(camera.position); if (d > 1000) continue;
    const a = _ga.copy(c).sub(camera.position).normalize().angleTo(G.camDir) - Math.atan((e.radius || 3) / d); // conta o tamanho do alvo
    if (a < ba) { ba = a; best = e; }
  }
  G.gunAssist = best; return best;
}
function fire(v, wi) {
  const w = v.def.weapons[wi];
  if (G.bot && aiHold()) return;
  if (v.cool[wi] > 0) return;
  if (v.wOff && v.wOff[wi]) return; // arma destruída
  if (w.ammo !== undefined && v.ammo[wi] <= 0) return;
  v.cool[wi] = 1 / w.rate;
  if (w.ammo !== undefined) v.ammo[wi]--;
  G.shots++; if (!G.bot) { const vs = vstat(v.kind); vs.shots++; if (w.kind === 'missile') vs.msl++; }
  if (w.kind === 'nova') { novaBlast(v, w); return; }
  const from = muzzleWorld(v, wi);
  if (w.kind === 'blast') { blastShot(v, w, from); return; }
  if (w.kind === 'bolt') { boltShot(v, w, from, 'p'); return; }
  if (w.kind === 'sonic') { sonicWave(v, w, from); return; }
  if (w.kind === 'laser') { fireLaser(v, w, from, _d.copy(G.aimPoint).sub(from).normalize(), null); return; }
  const dir = _d.copy(G.aimPoint).sub(from).normalize();
  // a arma sai para onde ela aponta de fato (torre/canhão ainda girando = tiro vai para a cruz, não para o círculo)
  if (w.kind !== 'missile' && v.gunDir && v.gunDir.lengthSq() > .5 && v.cls !== 'heli' && dir.angleTo(v.gunDir) > 2.5 * DEG) dir.copy(v.gunDir);
  let mTarget = null, mDirect = false, mAim = null, mB = null;
  if (w.kind === 'missile') {
    // todos lançam na direção da MIRA. Lançador de chão (Jaguar, Sucuri): sai reto pela mira e só sobe com alvo longe ou morro no caminho (14/12)
    const gl = v.cls === 'tank' && !w.orb;
    if (v.cls === 'tank' && w.orb) { dir.y = Math.max(dir.y, 0) + .1; dir.normalize(); } // a bola de energia sai rasante
    else if (!gl && from.y - Math.max(heightAt(from.x, from.z), region.water) < 8) { dir.y = Math.max(dir.y, .2); dir.normalize(); } // lançador baixo (helicóptero pousado): sai subindo
    const lock = G.lock && G.locked && G.lock.alive && !G.lock.dying ? G.lock : null;
    const ab = gl && !lock ? aimBuilding(camera.position, G.camDir, G.aimPoint.distanceTo(camera.position)) : null; // mira num prédio (torre do MOBA): o míssil vai nele
    if (ab) { mAim = camera.position.clone().addScaledVector(G.camDir, ab.t + .5); mB = ab.b; }
    mTarget = lock || (ab ? null : G.sel && G.sel.alive && !G.sel.dying ? G.sel : null); // trava > prédio na mira > quadrado branco
    // perseguidor: sem trava, pega o inimigo mais alinhado com a mira (cone de 60°); se não houver, procura em voo
    if (!mTarget && !ab) mTarget = acquireMissileTarget(from, _e.copy(G.aimPoint).sub(from).normalize(), 60 * DEG, MISSILE_RANGE);
    if (!mTarget && !ab) mTarget = acquireMissileTarget(from, dir, (w.orb ? 115 : 60) * DEG, MISSILE_RANGE); // bola de energia procura num leque bem maior
    if (gl) {
      const gh = heightAt(from.x, from.z); if (from.y < gh + .8) from.y = gh + .8; // boca enterrada na ladeira
      let ap = mAim || G.aimPoint;
      if (_mlA.copy(ap).sub(from).dot(G.camDir) < 5) { ap = _mlA.copy(from).addScaledVector(G.camDir, 60); const gA = Math.max(heightAt(ap.x, ap.z), region.water) + 1.5; if (ap.y < gA) ap.y = gA; } // cruz atrás da boca: segue a câmera, mas nunca para dentro do chão // ponto da mira atrás ou colado na boca
      dir.copy(ap).sub(from).normalize();
      mDirect = groundLaunch(from, ap, mTarget, dir);
      if (!mTarget && !mAim && G.aimPoint.y - heightAt(G.aimPoint.x, G.aimPoint.z) < 1.5 && _mlA.copy(G.aimPoint).sub(from).dot(G.camDir) >= 5) mAim = G.aimPoint.clone(); // mira no chão: o míssil desce ali
    }
  }
  let gTarget = null;
  if (w.kind === 'bullet' && S.gunAssist > 0) {
    gTarget = G.sel && G.sel.alive && !G.sel.dying && G.sel.pos.distanceTo(from) < 1000 && _e.copy(G.sel.pos).sub(camera.position).normalize().angleTo(G.camDir) < 30 * DEG ? G.sel : gunAssistTarget(from, w.speed, v.vel); // quadrado branco manda
    if (gTarget) { leadPoint(gTarget, from, w.speed, v.vel, _ga); dir.copy(_ga.sub(from).normalize()); }
  }
  if (w.kind === 'shell') { const dist = G.aimPoint.distanceTo(from), t = dist / w.speed; dir.y += .5 * 9.8 * t * t / Math.max(dist, 1); dir.normalize(); }
  if (w.spread) { const s = G.bot ? w.spread * DEG : tierSpread(v, wi, w, gTarget, from); dir.x += rand(-s, s); dir.y += rand(-s, s); dir.z += rand(-s, s); dir.normalize(); } // rajada começa justa; cruz vermelha segura a dispersão
  const vel = dir.clone().multiplyScalar(w.kind === 'missile' ? 45 : w.speed).add(v.vel);
  if (w.volley) for (let k = 1; k < w.volley; k++) { // rajada: as outras pedras saem dos outros tubos, em leque
    const f2 = muzzleWorld(v, wi), d2 = dir.clone(); d2.applyAxisAngle(V3(0, 1, 0), (k - (w.volley - 1) / 2) * 3.2 * DEG); d2.y += (k % 2 ? .02 : -.01);
    spawnProjectile({ pos: f2, vel: d2.normalize().multiplyScalar(w.speed).add(v.vel), owner: 'p', kind: w.kind, dmg: w.dmg, splash: w.splash || 0, life: 7, gravity: 1, maxSpeed: w.speed, ice: true });
  }
  const p = spawnProjectile({ pos: from, vel, owner: 'p', kind: w.kind, dmg: w.dmg, splash: w.splash || 0, life: w.kind === 'bullet' ? 2.2 : w.kind === 'missile' ? 2.5 + MISSILE_RANGE / w.speed : 7, gravity: w.kind === 'shell' ? 1 : 0, maxSpeed: w.speed, orb: !!w.orb });
  if (gTarget) p.gseek = gTarget;
  if (!G.bot && (w.kind === 'bullet' || w.kind === 'shell')) { p.burst = tierSlice(v, wi, w); p.pl = true; } // nota: rajadas
  if (w.kind === 'missile') { p.target = mTarget; if (v.cls === 'tank') p.boost = w.orb ? .12 : mDirect ? .15 : .5; else if (v.cls === 'turret') p.boost = .45; p.direct = mDirect; if (mAim && !mTarget) { p.aimPt = mAim; p.aimB = mB; } if (w.fromBarrel) p.turn = 3.2; if (w.seek) p.turn = w.turn || 3.8; if (w.turn) p.small = true; if (w.orb) sfx('power', .5, v.pos); else sfx('missile', w.turn ? .45 : .8); if (!G.bot && mTarget) styleAdd(v.cls, 'msl', mTarget.pos.distanceTo(v.pos)); }
  else if (w.kind === 'shell') { sfx('cannon', 1); G.shake += .5; }
  if (w.kind === 'missile' && v.cls === 'tank') G.shake += .35;
  else sfx('gun', .55);
  // clarão no cano
  _a.copy(dir);
  const big = w.kind === 'shell' ? 3 : w.kind === 'missile' ? 1.5 : 1;
  for (let i = 0; i < 3 * big; i++) FIRE.spawn(from.x + _a.x * i * .4, from.y + _a.y * i * .4, from.z + _a.z * i * .4, _a.x * 8 + rand(-2, 2), _a.y * 8 + rand(-2, 2), _a.z * 8 + rand(-2, 2), .06, 1.6 * big, .4, 7, 4.5, 1.5, 3, 1, .2, 1, 0, 0);
  if (w.kind === 'shell') for (let i = 0; i < 10; i++) SMOKE.spawn(from.x, from.y, from.z, _a.x * rand(3, 10) + rand(-2, 2), _a.y * 5 + rand(0, 2), _a.z * rand(3, 10) + rand(-2, 2), rand(1, 2), 1, 6, .5, .5, .5, .6, .6, .6, .5, 2, -.5);
  if (Math.random() < (w.kind === 'bullet' ? .35 : 1)) grabLight({ pos: from.clone() }, '#ffc070', w.kind === 'shell' ? 1600 : 250, .07);
}

// ============================================================ mira e câmera
const ray = new THREE.Ray(), _sph = new THREE.Sphere();
function computeAim(dt) {
  _a.copy(G.camDir); // direção da câmera ANTES do tremor: o tremor nunca mexe na mira
  ray.set(camera.position, _a);
  let bestT = 1400, best = null;
  for (const e of enemies) {
    if (!e.alive || e.dying) continue;
    _sph.center.copy(e.pos); _sph.radius = e.radius * 1.15;
    const t = ray.intersectSphere(_sph, _b);
    if (t) { const d = _b.distanceTo(camera.position); if (d < bestT && d > 3) { bestT = d; best = e; } }
  }
  // terreno por marcha
  const step = 5; let prevAbove = true;
  for (let t = 8; t < bestT; t += step) {
    _b.copy(camera.position).addScaledVector(_a, t);
    if (_a.y > 0 && _b.y > 480) break; // mirando para cima acima do pico mais alto: não há terreno
    if (_b.y < heightAt(_b.x, _b.z)) {
      let lo = t - step, hi = t;
      for (let i = 0; i < 6; i++) { const m = (lo + hi) / 2; _c.copy(camera.position).addScaledVector(_a, m); if (_c.y < heightAt(_c.x, _c.z)) hi = m; else lo = m; }
      bestT = hi; best = null; break;
    }
  }
  G.aimPoint.copy(camera.position).addScaledVector(_a, bestT);
  // assistência de mira (modo Fácil): alvo perto do centro "puxa" o tiro, já com antecipação do movimento
  G.leadOn = false; G.magnet = null;
  if (S.aimAssist > 0 && player && player.alive) {
    // cone de assistência: 10° no Fácil (com assistência 1,0), 3° no Clássico
    const cone = (easy() ? 4 + 6 * S.aimAssist : 3 * S.aimAssist) * DEG;
    let ae = best && best.hostile ? best : null, aa = cone;
    if (!ae) for (const e of enemies) {
      if (!e.alive || e.dying || !e.hostile) continue;
      _b.copy(e.pos).sub(camera.position); const d = _b.length(); if (d > 900 || d < 6) continue;
      const ang = _b.normalize().angleTo(_a); if (ang < aa) { aa = ang; ae = e; }
    }
    const w = player.def.weapons[0];
    if (ae && w && w.kind !== 'missile') {
      const spd = w.speed || 300, from = player.pos;
      _c.copy(ae.pos);
      for (let i = 0; i < 2; i++) { const t = _c.distanceTo(from) / spd; _c.copy(ae.pos).addScaledVector(ae.vel, t).addScaledVector(player.vel, -t); }
      G.aimPoint.copy(_c); best = ae; G.leadOn = true; G.magnet = ae;
      // magnetismo: a câmera "gruda" de leve no ponto de antecipação (mais forte atirando), sem tirar o controle
      if (!G.bot && dt) {
        const [ty, tp] = anglesTo(camera.position, _c), ang = _b.copy(_c).sub(camera.position).normalize().angleTo(_a);
        const k = Math.min(1, (easy() ? 3.2 : 1.6) * S.aimAssist * (fire0() ? 1.6 : .7) * (1 - Math.min(1, ang / cone) * .6) * dt);
        player.aimYaw += angDiff(ty, player.aimYaw) * k; player.aimPitch += (tp - player.aimPitch) * k;
      }
    }
  }
  G.aimEnemy = best;
  // ALVO SELECIONADO (quadrado branco): o travado; senão o inimigo sob a mira (ou a até ~5° dela). Fica selecionado
  // até morrer, sair do radar ou outro ser escolhido. Metralhadora e mísseis atiram nele.
  { let cand = G.lock && G.locked && G.lock.alive && !G.lock.dying ? G.lock : best && best.hostile ? best : null;
    if (!cand) { let ba = 5 * DEG; for (const e of enemies) { if (!e.alive || e.dying || !e.hostile) continue; _b.copy(e.pos).sub(camera.position); const d = _b.length(); if (d > RADAR_RANGE) continue; const a = _b.normalize().angleTo(_a) - Math.atan((e.radius || 3) / d); if (a < ba) { ba = a; cand = e; } } }
    if (cand) G.sel = cand;
    if (G.sel && (!G.sel.alive || G.sel.dying || !player || G.sel.pos.distanceTo(player.pos) > RADAR_RANGE)) G.sel = null; }
  // antecipação (losango): alvo hostil mais perto da mira dentro de 25°
  G.leadT = null;
  if (player && player.alive) {
    let le = null, lb = 25 * DEG;
    for (const e of enemies) {
      if (!e.alive || e.dying || !e.hostile) continue;
      _b.copy(e.pos).sub(camera.position); const d = _b.length(); if (d > 1000 || d < 8) continue;
      const ang = _b.normalize().angleTo(_a); if (ang < lb) { lb = ang; le = e; }
    }
    const w = player.def.weapons[0];
    if (le && w && w.speed && le.vel && le.vel.lengthSq() > 4) { G.leadT = le; leadPoint(le, player.pos, w.speed, player.vel, G.leadPt); }
  }
  // trava de míssil: SEGURAR o botão direito com o alvo no cone (6°; 8° no Fácil) por 0,6 s trava; sai de 12° = perde
  const cone = (easy() ? 8 : 6) * DEG * (S.aimAssist >= 2 ? 1.3 : 1);
  let cand = null, la = cone * (G.holding ? 1 : 2);
  for (const e of enemies) {
    if (!e.alive || e.dying || !e.hostile) continue;
    _b.copy(e.pos).sub(camera.position); const d = _b.length(); if (d > LOCK_RANGE) continue;
    const ang = _b.normalize().angleTo(_a);
    if (ang < la) { la = ang; cand = e; }
  }
  if (G.locked && G.lock) {
    const ok = G.lock.alive && !G.lock.dying && _b.copy(G.lock.pos).sub(camera.position).normalize().angleTo(_a) < 12 * DEG;
    if (!ok) { G.locked = false; G.lock = null; G.lockP = 0; }
  } else if (G.holding && cand) {
    if (cand !== G.lock) { G.lock = cand; G.lockP = 0; }
    G.lockP += dt || 0;
    G.beepT = (G.beepT || 0) - (dt || 0); if (G.beepT <= 0) { sfx('beep', .35); G.beepT = .18; }
    if (G.lockP >= .6) { G.locked = true; sfx('lock', 1); }
  } else if (!G.holding) { G.lock = cand; G.lockP = 0; }
  else { G.lock = null; G.lockP = 0; }
}
const camLook = V3();
function updateCamera(dt) {
  const v = player;
  if (!v) return;
  const c = v.def.cam;
  const dir = dirFrom(v.aimYaw, v.aimPitch, _a);
  const pivot = _b.copy(v.pos); pivot.y += c.pivot;
  let desired;
  if (G.cockpit) {
    desired = _c.copy(pivot).addScaledVector(dir, v.cls === 'heli' ? 4 : 2.5); desired.y += v.cls === 'tank' ? 1.2 : .8;
    camera.position.copy(desired);
  } else if (v.cls === 'heli') {
    // helicóptero: a câmera É a mira. Por cima do ombro (1,2 m à direita, 2,5 m acima); 14 m no horizonte,
    // encurta para 8 m e sobe 4 m ao olhar para baixo, para o próprio helicóptero não tapar a mira
    const down = clamp(-v.aimPitch / (75 * DEG), 0, 1);
    const cd = S.heliCam || 24, dist = lerp(cd, cd * .6, down); // distância ajustável no editor (G → Controles)
    const p0 = _d.copy(v.pos); p0.x += -Math.cos(v.aimYaw) * 1.5; p0.z += Math.sin(v.aimYaw) * 1.5; p0.y += 4 + cd * .08 + down * 5;
    desired = _c.copy(p0).addScaledVector(dir, -dist);
    if (!G.camInit) camera.position.copy(desired); else camera.position.lerp(desired, 1 - Math.exp(-10 * dt));
  } else {
    const flat = _d.set(Math.sin(v.aimYaw), 0, Math.cos(v.aimYaw)); const pz = clamp(v.aimPitch, -.6, .35);
    desired = _c.copy(pivot).addScaledVector(flat, -c.dist * Math.cos(pz)); desired.y += c.height - Math.sin(pz) * c.dist * .8;
    const k = v.cls === 'turret' || !G.camInit ? 1 : 1 - Math.exp(-14 * dt);
    camera.position.lerp(desired, k);
  }
  G.camInit = true;
  const gh = heightAt(camera.position.x, camera.position.z) + 1.5;
  if (camera.position.y < gh) camera.position.y = gh;
  if (v.cls === 'heli') camLook.copy(camera.position).addScaledVector(dir, 200); // olha exatamente na direção da mira
  else { camLook.copy(pivot).addScaledVector(dir, 220); camLook.y += c.height * .6; }
  camera.lookAt(camLook);
  camera.getWorldDirection(G.camDir);
  // modo cursor: a mira é o raio da câmera que passa pelo cursor
  if (cursorMode() && !document.pointerLockElement && mouse.inside) { camera.updateMatrixWorld(); cursorNdc(_n2); _g.set(_n2.x, _n2.y, .5).unproject(camera).sub(camera.position).normalize(); G.camDir.copy(_g); }
  // zoom (Z / roda): o campo de visão diminui
  const fovT = (G.cockpit ? (v.cls === 'tank' ? 45 : 75) : 70) / (G.zoom || 1);
  { const nf = G.cockpit ? 5 : v.cls === 'turret' ? 26 : 10; SMOKE.mat.uniforms.nearF.value = FIRE.mat.uniforms.nearF.value = nf; }
  if (Math.abs(camera.fov - fovT) > .05) { camera.fov = lerp(camera.fov, fovT, 1 - Math.exp(-12 * dt)); camera.updateProjectionMatrix(); const sc = innerHeight * renderer.getPixelRatio() * .5 / Math.tan(camera.fov * DEG / 2); SMOKE.mat.uniforms.scale.value = FIRE.mat.uniforms.scale.value = sc; }
  if (G.shake > 0) {
    const s = Math.min(G.shake, 2.5) * .35;
    camera.rotation.x += rand(-s, s) * .05; camera.rotation.y += rand(-s, s) * .05;
    G.shake = Math.max(0, G.shake - dt * 3.5);
  }
  { const hc = !!(G.cockpit && v.cls !== 'heli'); if (!!player.group.userData.hid_cabine !== hc) hidePart(player.group, 'cabine', hc); } // sem visible = false: faróis continuam contando
}

// ============================================================ missões
// Campanha: 5 fases, todas com a torreta. 1–2 só torreta; 3 tanque + torreta; 4–5 helicóptero + tanque + torreta.
// A quantidade de inimigos quase não sobe; o que cresce é o grau: tipos novos, mais corredores de chegada
// (dirs), inimigos mais certeiros e rápidos (heat) e combinações ar + terra.
const MISSIONS = [
  { id: 't1', title: 'Calibração', vehicles: ['turret'], preset: 'Noite Ossari (retrô)', heat: .3, dirs: 1,
    brief: 'Recruta, bem-vindo à Base Avançada Pico-7. Uma fila de drones explosivos vem de longe, um atrás do outro, a cerca de 70 km/h, direto na torre: os 10 chegam em 10 segundos. Assuma a Torreta AA Tupã e derrube todos antes que acertem.',
    objectives: [{ type: 'kill', what: 'drone', n: 10, label: 'Destrua os 10 drones explosivos' }],
    waves: [{ at: 1, spawn: { drone: { n: 10, stream: { dist: 800, kmh: 70, gap: 1, alt: 45 } } }, msg: 'Fila de drones explosivos a 800 m, vindo direto na torre!' }],
    hints: [{ t: 1, txt: 'Mova o mouse para girar a torreta (ela segue a mira). Clique esquerdo dispara o canhão. Rajadas longas superaquecem: solte de vez em quando.' }, { t: 9, txt: 'Mísseis SAM: SEGURE o clique direito com o alvo na mira (ou a tecla E) com o alvo na mira até o anel fechar e aparecer TRAVADO; solte para disparar.' }, { t: 6, txt: 'Atenção: estes drones são explosivos. Quando piscam rápido, mergulham na torreta. Derrube antes!' }, { t: 18, txt: 'Mísseis recarregam sozinhos. Aperte G a qualquer momento para abrir o editor de gráficos e iluminação.' }] },
  { id: 't2', title: 'Primeiro Contato', vehicles: ['turret'], preset: 'Savana em faixas', heat: .4, dirs: 1,
    brief: 'Não eram meteoros. Naves desconhecidas atravessaram a órbita e mergulham em direção à serra. O comando confirma: são hostis. Segure a base com a torreta até a força aérea se reorganizar.',
    objectives: [{ type: 'waves', label: 'Repila as três ondas de ataque' }, { type: 'protect', min: .4, label: 'Mantenha a base acima de 40%' }],
    waves: [{ at: 3, spawn: { fighter: 3 }, msg: 'Contatos não identificados à frente da torreta! Não são nossos!' },
      { at: 'clear', delay: 4, spawn: { fighter: 3, drone: { n: 3, far: true } }, msg: 'Caças com drones explosivos! Derrube os drones antes que mergulhem.' },
      { at: 'clear', delay: 4, spawn: { fighter: 3, buggy: 3 }, msg: 'Saqueadores por terra, vindo de frente pela estrada!' }],
    hints: [{ t: 2, txt: 'Os caças Lâmina mergulham, atiram e se afastam. Antecipe o movimento: atire um pouco à frente deles.' }, { t: 40, txt: 'Inimigos terrestres atacam o que estiver no caminho até chegar à torreta. Pare-os longe da base.' }] },
  { id: 't3', title: 'Muralha de Aço', vehicles: ['tank', 'turret'], preset: 'Ártico âmbar', heat: .5, dirs: 2,
    brief: 'Os Ossari estão descendo veículos terrestres nos vales. Você vai para o Tanque Jaguar, mas a torreta continua guarnecida: aperte F perto dela para trocar. Detenha as colunas antes que cheguem à base.',
    objectives: [{ type: 'waves', label: 'Detenha as três colunas' }, { type: 'protect', min: .4, label: 'Mantenha a base acima de 40%' }],
    waves: [{ at: 3, spawn: { buggy: 3, crawler: 2 }, msg: 'Saqueadores e Rastejadores vindo por dois lados!' },
      { at: 'clear', delay: 4, spawn: { fighter: 3, drone: { n: 3, far: true } }, msg: 'Cobertura aérea inimiga! Volte para a torreta (F) ou use a metralhadora.' },
      { at: 'clear', delay: 4, spawn: { crawler: 3, buggy: 2, fighter: 2 }, msg: 'Coluna final com caças!' }],
    hints: [{ t: 1, txt: 'W anda para onde a câmera olha e o casco vira sozinho; S dá ré. O mouse mira, e a torre acompanha com um pouco de peso. Q liga a mira automática; Z ou a roda dão zoom.' }, { t: 9, txt: 'Clique esquerdo: metralhadora, que mira em qualquer altura. Clique direito: míssil perseguidor, que sai pelo canhão e persegue o inimigo travado ou o mais alinhado.' }, { t: 18, txt: 'V alterna entre câmera externa e cabine.' }, { t: 30, txt: 'F troca para o veículo mais próximo. A torreta fica no centro da base.' }] },
  { id: 't4', title: 'Céu Pesado', vehicles: ['heli', 'tank', 'turret'], preset: 'Oceano noturno', heat: .65, dirs: 2, airDirs: 3,
    brief: 'O Helicóptero Harpia chegou bem a tempo: bombardeiros Colosso estão a caminho, escoltados por caças, e blindados sobem o vale. Tanque e torreta estão disponíveis na base (F troca).',
    objectives: [{ type: 'waves', label: 'Derrube os bombardeiros e a escolta' }, { type: 'protect', min: .35, label: 'Mantenha a base acima de 35%' }],
    waves: [{ at: 4, spawn: { bomber: 2, fighter: 3, buggy: 2 }, msg: 'Dois Colossos no radar, altitude 150! Saqueadores por terra.' },
      { at: 'clear', delay: 4, spawn: { crawler: 3, fighter: 2, drone: { n: 3, far: true } }, msg: 'Rastejadores e drones por vários lados!' },
      { at: 'clear', delay: 4, spawn: { bomber: 2, fighter: 3, buggy: 3 }, armored: true, msg: 'Ataque total! Bombardeiros blindados!' }],
    hints: [{ t: 1, txt: 'Decolar: roda do mouse para CIMA (cada clique sobe 8 m; ele mantém a altura sozinho). W/A/S/D ou setas andam para onde a câmera olha, e o mouse só mira. Shift dá turbo.' }, { t: 10, txt: 'Foguetes: segure o clique direito sobre o alvo para travar e solte para disparar. Eles perseguem o alvo.' }, { t: 25, txt: 'Bombardeiros aguentam muito dano. Use os foguetes e ataque por trás. F troca de veículo.' }] },
  { id: 't5', title: 'A Matriz', vehicles: ['turret', 'tank', 'heli'], preset: 'Crepúsculo vermelho', heat: .6, bossTake: 2, dirs: 3, airDirs: 3, // bossTake: a matriz toma o dobro de dano (13/12: estava difícil demais)
    brief: 'Uma nave-matriz Ossari pairou sobre o vale e está desembarcando tropas. Todos os veículos da base estão liberados. Troque entre eles com F e derrube a matriz antes do anoitecer.',
    objectives: [{ type: 'kill', what: 'dropship', n: 1, label: 'Destrua a nave-matriz Ossari' }, { type: 'protect', min: .3, label: 'Mantenha a base acima de 30%' }],
    waves: [{ at: 3, spawn: { dropship: 1, fighter: 3 }, sky: 'Invasão violeta', skySec: 14, msg: 'Assinatura gigante entrando na atmosfera!' },
      { at: 35, spawn: { fighter: 4, crawler: 2, buggy: 3, drone: { n: 3, far: true } }, msg: 'Caças, drones e blindados protegendo a matriz.' },
      { at: 75, spawn: { bomber: 2, fighter: 3 }, msg: 'Bombardeiros a caminho da base!' },
      { at: 110, spawn: { fighter: 5, drone: { n: 4, far: true } } }, { at: 150, spawn: { fighter: 5, bomber: 2 } }],
    hints: [{ t: 2, txt: 'F troca para o veículo mais próximo. O helicóptero está no heliponto e o tanque ao lado do hangar.' }, { t: 12, txt: 'A matriz é enorme e muito resistente: use foguetes e o canhão do tanque.' }] },
  // fases 6+: um veículo de apoio com IA (a torreta). ~1,7× mais inimigos, porque agora são dois lutando.
  { id: 't6', title: 'Linha de Apoio', vehicles: ['tank', 'turret'], support: 'turret', preset: 'Inferno verde', heat: .75, dirs: 2, airDirs: 2,
    brief: 'A torreta agora é operada pelo cabo Ribeiro, que segura o perímetro da base. Ela cobre só a área ao redor: o que vier por fora é com você. As colunas Ossari estão maiores.',
    objectives: [{ type: 'waves', label: 'Detenha as três ondas' }, { type: 'protect', min: .45, label: 'Mantenha a base acima de 45%' }],
    waves: [{ at: 3, spawn: { buggy: 5, crawler: 4 }, msg: 'Duas colunas blindadas! A torreta cobre a base; intercepte longe.' },
      { at: 'clear', delay: 4, spawn: { fighter: 6, drone: { n: 5, far: true } }, msg: 'Esquadrilha com drones explosivos!' },
      { at: 'clear', delay: 4, spawn: { crawler: 5, buggy: 4, fighter: 4, bomber: 1 }, msg: 'Ataque combinado, com um Colosso!' }],
    hints: [{ t: 2, txt: 'A torreta (apoio) mira sozinha e se adapta ao seu jeito de jogar. Ela não sai da base: os inimigos de longe são seus.' }] },
  { id: 't7', title: 'Tempestade', vehicles: ['heli', 'turret'], support: 'turret', preset: 'Invasão violeta', heat: .85, dirs: 3, airDirs: 3,
    brief: 'Ataque em três frentes. Você voa o Harpia; a torreta de apoio defende o núcleo da base. Não deixe os bombardeiros chegarem em cima dela.',
    objectives: [{ type: 'waves', label: 'Sobreviva às três ondas' }, { type: 'protect', min: .35, label: 'Mantenha a base acima de 35%' }],
    waves: [{ at: 4, spawn: { bomber: 3, fighter: 6, buggy: 4 }, msg: 'Três Colossos com escolta e Saqueadores!' },
      { at: 'clear', delay: 4, spawn: { crawler: 6, fighter: 4, drone: { n: 6, far: true } }, msg: 'Rastejadores por três lados, drones no céu!' },
      { at: 'clear', delay: 4, spawn: { bomber: 3, fighter: 7, buggy: 5, crawler: 3 }, armored: true, msg: 'Ofensiva final! Blindados!' }],
    hints: [{ t: 2, txt: 'Ataque os bombardeiros longe da base: a torreta de apoio só alcança o que chega perto.' }] },
  { id: 't8', title: 'Vale Fechado', vehicles: ['tank', 'heli', 'turret'], support: 'turret', preset: 'Ártico âmbar', heat: .9, dirs: 3, airDirs: 2,
    brief: 'Os Ossari fecharam o vale por três lados. A torreta de apoio segura o núcleo; você caça as colunas antes que encostem nas muralhas.',
    objectives: [{ type: 'waves', label: 'Rompa o cerco (3 ondas)' }, { type: 'protect', min: .45, label: 'Mantenha a base acima de 45%' }],
    waves: [{ at: 3, spawn: { crawler: 5, buggy: 5 }, msg: 'Blindados pelos três acessos!' },
      { at: 'clear', delay: 4, spawn: { fighter: 6, bomber: 1, drone: { n: 5, far: true } }, msg: 'Cobertura aérea com um Colosso!' },
      { at: 'clear', delay: 4, spawn: { crawler: 6, buggy: 5, fighter: 4 }, armored: true, msg: 'Coluna blindada final!' }],
    hints: [{ t: 2, txt: 'Fique entre o inimigo e a base: a torreta cuida do que passar por você.' }] },
  // t9 mais leve (13/12): respiro entre o Vale Fechado e a Segunda Matriz — menos calor, ondas ~35% menores, sem blindagem extra
  { id: 't9', title: 'Noite de Caça', vehicles: ['heli', 'turret'], support: 'turret', preset: 'Noite Ossari (retrô)', heat: .72, dirs: 3, airDirs: 3, gates: true,
    brief: 'Ataque noturno. Caças em bando e drones em enxame. O Harpia é o único que alcança os grupos longe da base.',
    objectives: [{ type: 'waves', label: 'Sobreviva à noite (3 ondas)' }, { type: 'protect', min: .35, label: 'Mantenha a base acima de 35%' }],
    waves: [{ at: 6, spawn: { fighter: 5, drone: { n: 4, far: true } }, msg: 'Enxame de drones com caças!' },
      { at: 'clear', delay: 6, spawn: { bomber: 2, fighter: 4, buggy: 3 }, msg: 'Colossos na escuridão!' },
      { at: 'clear', delay: 6, spawn: { fighter: 6, drone: { n: 5, far: true }, crawler: 2 }, msg: 'Ofensiva noturna total!' }],
    hints: [{ t: 2, txt: 'L liga o holofote. Os drones piscam rápido antes de mergulhar.' }] },
  // fases 10+ (refeitas em 13/12): o Disco é o 4º veículo (carga); o Mamute volta na 16 e entra na 17; depois Aerodeslizador,
  // Bigfoot, Buggy e Caça, até a Ofensiva Final com os 10 (teclas 1–9 e 0, na ordem da lista). Tipos novos: resgate de
  // recursos e de pessoas, escolta, recuperação, posição, base inimiga, interceptação e sabotagem.
  { id: 't10', title: 'O Disco', vehicles: ['saucer', 'heli', 'tank', 'turret'], support: 'turret', remote: true, preset: 'Invasão violeta', heat: .5, dirs: 2, airDirs: 2, par: 330,
    mx: { res: { n: 4, dmin: 330, dmax: 460 } },
    brief: 'Os engenheiros religaram um disco Ossari intacto: o nosso quarto veículo, feito para carregar. Um depósito com 4 contêineres de recursos ficou isolado a uns 400 m da base (coluna verde no horizonte, anel tracejado no radar). Segure o botão direito sobre eles para erguê-los com o raio abdutor (cabem até 3 de uma vez) e solte dentro do anel verde na beira da base. Disco = 1, Helicóptero = 2, Tanque = 3, Torreta = 4.',
    objectives: [{ type: 'cargo', what: 'conteiner', n: 3, label: 'Traga ao menos 3 dos 4 contêineres ao anel verde' }, { type: 'protect', min: .35, label: 'Mantenha a base acima de 35%' }],
    waves: [{ at: 25, spawn: { drone: { n: 4, far: true }, buggy: 3 }, near: 'site', msg: 'Drones e Saqueadores farejando o depósito!' },
      { at: 'clear', delay: 10, after: 70, spawn: { fighter: 4, buggy: 3 }, msg: 'Caças Ossari: eles miram o disco carregado!' },
      { at: 'clear', delay: 10, after: 80, spawn: { crawler: 4, fighter: 3, saucer: 1 }, msg: 'Um disco Ossari quer a carga de volta!' }],
    hints: [{ t: 2, txt: 'Disco (1): roda do mouse sobe e desce. Clique esquerdo = raio. Segure o direito sobre a carga para erguer; soltar o botão larga tudo, então desça perto do chão antes de soltar. R = onda de choque (arrasa tudo em 75 m, inclusive o que é nosso).' },
      { t: 16, txt: 'Com 3 contêineres o feixe fica lotado: voe devagar e reto, senão um escapa. O anel verde fica na beira da base, do lado do depósito.' }] },
  { id: 't11', title: 'Desafios do Disco', vehicles: ['saucer', 'turret'], support: 'turret', remote: true, preset: 'Ártico âmbar', heat: .2, dirs: 1, airDirs: 1, trials: true, par: 420,
    brief: 'Treino livre com o disco Ossari. Três desafios: o circuito de anéis (passe pelo vão dos arcos de pedra, por cima da torre de rádio e rente à nave caída; o cronômetro começa no primeiro anel), a entrega de precisão (pegue as caixas no depósito ao lado do heliponto com o raio e largue no centro dos alvos vermelhos: quanto mais perto, mais estrelas) e a abdução (suba acima dos drones e segure o raio até eles chegarem ao disco).',
    objectives: [{ type: 'reach', air: true, label: 'Circuito: passe por todos os anéis', pts: [[0, 0, 20]] }, { type: 'drop', n: 3, label: 'Entrega de precisão nos 3 alvos' }, { type: 'abduct', n: 6, label: 'Abduza 6 drones com o raio' }],
    waves: [{ at: 4, spawn: { drone: { n: 6, dive: 999, r: [160, 300], alt: [16, 34] } }, msg: 'Drones-alvo pairando. Fique ACIMA deles e segure o botão direito.' }],
    hints: [{ t: 3, txt: 'Disco: roda do mouse sobe e desce. Raio abdutor = botão direito (ou E). Largue as caixas baixo e parado sobre o centro do alvo.' }] },
  { id: 't12', title: 'Abrigos do Vale', vehicles: ['saucer', 'heli', 'tank', 'turret'], support: 'turret', remote: true, preset: 'Ártico âmbar', heat: .55, dirs: 2, airDirs: 2, par: 420,
    mx: { shelters: [2, 2, 1] },
    brief: 'Três abrigos com fumaça verde guardam 15 civis em cinco cápsulas de evacuação (3 pessoas em cada). O disco ergue até 3 cápsulas por viagem; o Harpia leva uma no gancho (paire baixo em cima dela). Leve todas ao anel verde na beira da base antes que os Ossari cheguem aos abrigos. Disco = 1, Helicóptero = 2, Tanque = 3, Torreta = 4.',
    objectives: [{ type: 'people', n: 12, label: 'Salve ao menos 12 dos 15 civis' }, { type: 'protect', min: .3, label: 'Mantenha a base acima de 30%' }],
    waves: [{ at: 30, spawn: { buggy: 3, drone: { n: 3, far: true } }, near: 'site', msg: 'Saqueadores perto dos abrigos!' },
      { at: 'clear', delay: 15, after: 80, spawn: { buggy: 3, crawler: 2, fighter: 3 }, near: 'site', msg: 'Mais blindados rumo aos abrigos.' },
      { at: 'clear', delay: 15, after: 90, spawn: { crawler: 3, fighter: 4, bomber: 1 }, near: 'site', msg: 'Um Colosso vem bombardear os abrigos!' }],
    hints: [{ t: 3, txt: 'Cápsula destruída = 3 civis perdidos. Pegue primeiro as do abrigo mais exposto; solte as cápsulas baixo, dentro do anel verde.' },
      { t: 20, txt: 'Harpia (2): paire baixo e parado em cima da cápsula para enganchar; pouse a carga no anel para soltar o gancho.' }] },
  { id: 't13', title: 'Comboio da Serra', vehicles: ['tank', 'heli', 'saucer', 'turret'], support: 'turret', remote: true, preset: 'Savana em faixas', heat: .6, dirs: 2, airDirs: 2, par: 300,
    mx: { escort: { n: 3, need: 2, dmin: 520, dmax: 680 } },
    brief: 'Três caminhões de carga esperam no posto avançado (coluna verde) para seguir pela estrada até a base. Eles saem quando você chega perto e param sempre que há inimigo na estrada à frente: vá na frente e limpe o caminho. Se um caminhão cair, o contêiner fica na estrada, e o disco ou o gancho do Harpia ainda podem salvá-lo. Pelo menos 2 cargas precisam chegar. Tanque = 1, Helicóptero = 2, Disco = 3, Torreta = 4.',
    objectives: [{ type: 'escort', n: 2, label: 'Escolte o comboio: 2 de 3 cargas na base' }, { type: 'protect', min: .3, label: 'Mantenha a base acima de 30%' }],
    waves: [{ at: 30, spawn: { buggy: 3, crawler: 2 }, near: 'route', task: 'comboio', msg: 'Emboscada na estrada à frente do comboio!' },
      { at: 'clear', delay: 8, after: 60, spawn: { buggy: 3, fighter: 3 }, near: 'route', task: 'comboio', msg: 'Caças mirando os caminhões!' },
      { at: 'clear', delay: 8, after: 70, spawn: { crawler: 3, buggy: 2, drone: { n: 3, far: true } }, near: 'route', task: 'comboio' },
      { at: 'clear', delay: 8, after: 70, spawn: { crawler: 3, buggy: 3, bomber: 1 }, near: 'route', task: 'comboio', msg: 'Um Colosso caça o comboio!' }],
    hints: [{ t: 2, txt: 'A estrada aparece azul no radar; caminhões são os retângulos azuis. Fique uns 100 m à frente deles: quem para o comboio é o inimigo na estrada.' }] },
  { id: 't14', title: 'Caixa-Preta', vehicles: ['heli', 'saucer', 'tank', 'turret'], support: 'turret', remote: true, preset: 'Oceano noturno', heat: .65, dirs: 2, airDirs: 3, par: 360,
    mx: { crash: { dmin: 380, dmax: 560 } },
    brief: 'Um cargueiro Ossari foi abatido a uns 450 m (fumaça preta no horizonte). A caixa-preta dele, com a luz vermelha piscando, tem as rotas da frota, e três contêineres de munição sobreviveram à queda. A carcaça está cercada: limpe a área e traga a caixa-preta e pelo menos 2 contêineres ao anel verde. A caixa-preta é leve, mas frágil. Helicóptero = 1, Disco = 2, Tanque = 3, Torreta = 4.',
    objectives: [{ type: 'cargo', what: 'caixapreta', n: 1, label: 'Recupere a caixa-preta' }, { type: 'cargo', what: 'conteiner', n: 2, label: 'Traga 2 contêineres de munição' }, { type: 'protect', min: .3, label: 'Mantenha a base acima de 30%' }],
    waves: [{ at: 2, spawn: { buggy: 3, crawler: 3 }, near: 'site', msg: 'Rastejadores guardando a carcaça!' },
      { at: 50, spawn: { fighter: 4, drone: { n: 4, far: true } }, msg: 'Caças vindo buscar a caixa-preta!' },
      { at: 'clear', delay: 10, after: 70, spawn: { crawler: 3, buggy: 3, saucer: 1 }, near: 'site', msg: 'Reforço Ossari na carcaça, com um disco!' },
      { at: 'clear', delay: 10, after: 80, spawn: { fighter: 5, bomber: 2 } }],
    hints: [{ t: 2, txt: 'Harpia (1): limpe a área de cima; o gancho leva um contêiner por vez (paire baixo e parado). O disco (2) leva a caixa-preta e os contêineres juntos.' }] },
  { id: 't15', title: 'Mudança de Base', vehicles: ['saucer', 'tank', 'heli', 'turret'], support: 'turret', remote: true, preset: 'Crepúsculo vermelho', heat: .65, dirs: 2, airDirs: 3, par: 300,
    mx: { hill: { dmin: 150, dmax: 280 } },
    brief: 'O radar precisa de uma posição mais alta para enxergar as matrizes. Erga o prédio do Radar com o disco (pare em cima dele e segure o botão direito), leve até o morro marcado com o anel amarelo e desça até ele encostar no chão antes de soltar. Depois segure o morro por 90 segundos: os Ossari vão tentar derrubá-lo. Disco = 1, Tanque = 2, Helicóptero = 3, Torreta = 4.',
    objectives: [{ type: 'move', bld: 'Radar', label: 'Leve o Radar até o morro (anel amarelo)' }, { type: 'hold', t: 90, label: 'Segure o morro com o Radar de pé' }, { type: 'protect', min: .3, label: 'Mantenha a base acima de 30%' }],
    waves: [{ at: 20, spawn: { fighter: 3, drone: { n: 3, far: true } }, msg: 'Caças sondando a base.' },
      { at: 'move', delay: 4, spawn: { crawler: 4, buggy: 4, fighter: 3 }, msg: 'Eles viram o radar no morro e vêm derrubá-lo!' },
      { at: 'move', delay: 35, spawn: { fighter: 4, bomber: 2, buggy: 3 }, msg: 'Colossos rumo ao morro!' },
      { at: 'move', delay: 65, spawn: { crawler: 4, buggy: 3, saucer: 1 }, msg: 'Último assalto ao morro!' }],
    hints: [{ t: 2, txt: 'Prédio no feixe: o feixe precisa estar vazio e o disco parado em cima. Desça devagar no anel amarelo; soltar de alto avaria o radar.' },
      { t: 40, txt: 'No morro, troque para o Tanque (2) ou o Helicóptero (3) e fique ao lado do radar: a contagem só corre com ele de pé dentro do anel.' }] },
  { id: 't16', title: 'Operação Mamute', vehicles: ['saucer', 'tank', 'heli', 'turret'], support: 'turret', remote: true, preset: 'Noite Ossari (retrô)', heat: .7, dirs: 2, airDirs: 2, par: 480,
    mx: { outpost: { dmin: 520, dmax: 680 } },
    brief: 'Os Ossari capturaram o nosso tanque pesado Mamute e o prenderam num campo de força na base avançada deles (M roxo no radar), defendida por uma torreta, um tanque e um helicóptero que eles também tomaram de nós. Um comboio aliado de 2 tanques Jaguar e 2 Harpia vai com você pela estrada. Derrube as três defesas, erga o Mamute com o disco (ele enche o feixe sozinho) e traga-o ao anel verde na beira da base. Soltar de alto avaria a blindagem dele; se o disco cair, ninguém mais o tira de lá. Vá com o veículo que quiser: Disco = 1, Tanque = 2, Helicóptero = 3, Torreta = 4.',
    objectives: [{ type: 'killdef', label: 'Derrube as defesas da base Ossari' }, { type: 'cargo', what: 'mamute', n: 1, label: 'Traga o Mamute ao anel verde (só o disco ergue)' }, { type: 'protect', min: .3, label: 'Mantenha a base acima de 30%' }],
    waves: [{ at: 40, spawn: { fighter: 3, drone: { n: 3, far: true } }, msg: 'Caças Ossari interceptando o comboio!' },
      { at: 'def', delay: 3, spawn: { fighter: 4, buggy: 4 }, msg: 'A base Ossari pediu reforço: proteja o disco!' },
      { at: 'lift', delay: 6, spawn: { crawler: 3, buggy: 3, fighter: 3, saucer: 1 }, msg: 'Eles viram o Mamute subir: todos atrás do disco!' }],
    hints: [{ t: 2, txt: 'Os aliados (quadrados azuis no radar) saem quando você deixa a base. A estrada azul leva à base Ossari (M). A torreta capturada atira mísseis em quem voa: derrube-a primeiro.' },
      { t: 30, txt: 'Com o Mamute no feixe o disco fica lento: volte baixo, pela estrada, com o comboio em volta. Desça no anel verde até ele encostar no chão e só então solte.' }] },
  { id: 't17', title: 'Segunda Matriz', vehicles: ['heavy', 'tank', 'heli', 'saucer', 'turret'], support: 'turret', remote: true, par: 300, preset: 'Crepúsculo vermelho', heat: .95, bossHp: 1.7, dirs: 3, airDirs: 3,
    brief: 'O Mamute voltou para a linha: lento, com o dobro da blindagem do Jaguar e o canhão de impacto, que detona em cima do alvo como um cogumelo (não dispare perto da base). Uma segunda nave-matriz está desembarcando blindados no vale: derrube a escolta para desligar o escudo e acabe com ela. Mamute = 1, Tanque = 2, Helicóptero = 3, Disco = 4, Torreta = 5.',
    objectives: [{ type: 'kill', what: 'dropship', n: 1, label: 'Destrua a segunda nave-matriz' }, { type: 'protect', min: .35, label: 'Mantenha a base acima de 35%' }],
    waves: [{ at: 3, spawn: { dropship: 1, fighter: 5 }, sky: 'Invasão violeta', skySec: 14, msg: 'Segunda matriz no radar!' },
      { at: 30, spawn: { crawler: 5, buggy: 5, drone: { n: 5, far: true } }, msg: 'Blindados protegendo a matriz.' },
      { at: 70, spawn: { bomber: 3, fighter: 5 }, msg: 'Bombardeiros a caminho!' }, { at: 110, spawn: { fighter: 7, buggy: 5 } }, { at: 150, spawn: { fighter: 7, bomber: 3, crawler: 4 } }],
    hints: [{ t: 2, txt: 'Mamute (1): clique esquerdo = canhão de impacto (detona no alvo, raio de 36 m); clique direito = onda sônica. O escudo da matriz só cai quando a escolta aérea é derrubada.' }] },
  { id: 't18', title: 'Pântano Deslizante', vehicles: ['hover', 'heavy', 'tank', 'heli', 'saucer', 'turret'], support: 'turret', remote: true, preset: 'Ártico âmbar', heat: .9, dirs: 3, airDirs: 2, par: 200,
    mx: { intercept: true },
    brief: 'Coletores Ossari cruzam o vale em comboios de 4, carregados de minério roubado, e não param para lutar. O aerodeslizador Sucuri desliza sobre terra e água e é o mais rápido no chão (escorrega nas curvas): corte os comboios antes que saiam do mapa. Destrua 8 coletores; se 5 escaparem, a missão falha. Aerodeslizador = 1, Mamute = 2, Tanque = 3, Helicóptero = 4, Disco = 5, Torreta = 6.',
    objectives: [{ type: 'intercept', n: 8, max: 4, label: 'Destrua 8 coletores (no máximo 4 fugas)' }, { type: 'protect', min: .35, label: 'Mantenha a base acima de 35%' }],
    waves: [{ at: 6, spawn: {}, convoy: 1, msg: 'Comboio de coletores cruzando o vale! Aerodeslizador = 1.' },
      { at: 30, spawn: { buggy: 4 }, msg: 'Saqueadores escoltando os coletores.' },
      { at: 50, spawn: {}, convoy: 1, msg: 'Outro comboio de coletores!' },
      { at: 85, spawn: { buggy: 3, fighter: 3 }, convoy: 1, msg: 'Mais coletores, agora com caças!' },
      { at: 125, spawn: { crawler: 3, buggy: 3 }, convoy: 1 },
      { at: 165, spawn: { fighter: 4, buggy: 3 }, convoy: 1, msg: 'Último comboio de coletores!' }],
    hints: [{ t: 2, txt: 'Sucuri: solte W antes da curva e deixe deslizar; ele passa sobre a água. Os coletores andam em fila reta: chegue pelo lado e varra a fila.' }] },
  { id: 't19', title: 'Torres de Interferência', vehicles: ['bigfoot', 'hover', 'heavy', 'tank', 'heli', 'saucer', 'turret'], support: 'turret', remote: true, preset: 'Inferno verde', heat: .9, dirs: 3, airDirs: 2, par: 360,
    mx: { jammers: { n: 4, dmin: 280, dmax: 620 } },
    brief: 'Quatro torres de interferência Ossari nos morros embaralham o nosso radar: com elas de pé, o minimapa fica com estática e não mostra inimigos a mais de 420 m (só as torres aparecem). O Bigfoot sobe encostas que nenhum outro veículo sobe e esmaga o que estiver no caminho: derrube as 4 torres. Cada uma tem guardas e atira plasma em quem chega perto. Bigfoot = 1, Aerodeslizador = 2, Mamute = 3, Tanque = 4, Helicóptero = 5, Disco = 6, Torreta = 7.',
    objectives: [{ type: 'sabotage', n: 4, label: 'Derrube as 4 torres de interferência' }, { type: 'protect', min: .3, label: 'Mantenha a base acima de 30%' }],
    waves: [{ at: 3, spawn: { buggy: 4, crawler: 4 }, near: 'jam', msg: 'Guardas nas torres de interferência!' },
      { at: 45, spawn: { fighter: 4, drone: { n: 4, far: true } }, msg: 'Caças aproveitando o radar cego!' },
      { at: 'clear', delay: 10, after: 70, spawn: { buggy: 3, crawler: 3 }, near: 'jam', msg: 'Reforço nas torres.' },
      { at: 'clear', delay: 10, after: 80, spawn: { fighter: 4, bomber: 2, crawler: 3 }, msg: 'Colossos sob a interferência!' }],
    hints: [{ t: 2, txt: 'Bigfoot: pule as rampas e suba os morros de frente. As torres são os pontos vermelhos que o radar ainda mostra; o Mamute (3) derruba uma de longe com o canhão de impacto.' }] },
  { id: 't20', title: 'Corisco nas Trilhas', vehicles: ['corisco', 'bigfoot', 'hover', 'heavy', 'tank', 'heli', 'saucer', 'turret'], support: 'turret', remote: true, par: 240, preset: 'Savana em faixas', heat: .6, dirs: 3, airDirs: 1,
    brief: 'O Buggy Corisco é leve e rápido: derrapa nas curvas (Espaço puxa o freio de mão), pula as rampas de sucata e atravessa os rios. A metralhadora giratória limpa a infantaria mecânica e as bolas de energia fazem curva fechada atrás dos alvos. Cace as colunas nos três vales antes que cheguem à base. Buggy = 1, Bigfoot = 2, Aerodeslizador = 3, Mamute = 4, Tanque = 5, Helicóptero = 6, Disco = 7, Torreta = 8.',
    objectives: [{ type: 'waves', label: 'Pare as colunas (3 ondas)' }, { type: 'protect', min: .4, label: 'Mantenha a base acima de 40%' }],
    waves: [{ at: 5, spawn: { buggy: 8, crawler: 5 }, msg: 'Saqueadores e rastejadores nos três vales! Tecla 1 = Buggy Corisco.' },
      { at: 'clear', delay: 5, spawn: { buggy: 9, crawler: 7, drone: { n: 6, far: true } } },
      { at: 'clear', delay: 5, spawn: { crawler: 10, buggy: 10, fighter: 4 }, armored: true, msg: 'Coluna blindada! Use as bolas de energia.' }],
    hints: [{ t: 2, txt: 'Buggy: entre na curva, puxe o Espaço e solte; ele gira derrapando. Clique direito = bolas de energia perseguidoras.' }] },

  { id: 't21', title: 'Asas Capturadas', vehicles: ['jet', 'corisco', 'bigfoot', 'hover', 'heavy', 'tank', 'heli', 'saucer', 'turret'], support: 'turret', remote: true, par: 260, preset: 'Savana em faixas', heat: .9, dirs: 2, airDirs: 3,
    brief: 'Os engenheiros religaram um caça Lâmina abatido. Ele é rápido e frágil: passe pelos bombardeiros, atire e saia. Tecla 1 = caça; os outros 8 veículos estão no painel (Tab).',
    objectives: [{ type: 'waves', label: 'Intercepte as três esquadrilhas' }, { type: 'protect', min: .35, label: 'Mantenha a base acima de 35%' }],
    waves: [{ at: 4, spawn: { fighter: 10, bomber: 2 }, msg: 'Esquadrilha a caminho! Teste o caça capturado (1).' },
      { at: 'clear', delay: 5, spawn: { fighter: 12, bomber: 3, saucer: 1, drone: { n: 8, far: true } }, msg: 'Disco Ossari na esquadrilha: cuidado com os raios!' },
      { at: 'clear', delay: 5, spawn: { fighter: 14, bomber: 4, buggy: 5 }, armored: true, msg: 'Esquadrilha blindada!' }],
    hints: [{ t: 2, txt: 'Caça: W acelera, Shift turbo; o nariz segue a mira. Ele não para no ar como o helicóptero.' }] },
  { id: 't22', title: 'Ofensiva Final', vehicles: ['turret', 'tank', 'heavy', 'heli', 'hover', 'bigfoot', 'corisco', 'jet', 'saucer', 'drone'], support: 'turret', remote: true, waveMul: 1, preset: 'Invasão violeta', heat: .95, bossHp: 1.3, dirs: 3, airDirs: 3, par: 330,
    brief: 'Tudo o que a Pico-7 tem contra tudo o que os Ossari têm: duas naves-matriz, Colossos, discos e enxames. São 10 veículos, teclas 1 a 9 e 0: Torreta 1, Tanque 2, Mamute 3, Helicóptero 4, Aerodeslizador 5, Bigfoot 6, Buggy 7, Caça 8, Disco 9 e Drone 0. Derrube as escoltas aéreas para desligar os escudos das matrizes.',
    objectives: [{ type: 'kill', what: 'dropship', n: 2, label: 'Destrua as duas naves-matriz' }, { type: 'protect', min: .25, label: 'Mantenha a base acima de 25%' }],
    waves: [{ at: 3, spawn: { dropship: 2, fighter: 10 }, msg: 'Duas matrizes entrando na atmosfera!' },
      { at: 30, spawn: { crawler: 10, buggy: 10, drone: { n: 10, far: true } } },
      { at: 65, spawn: { bomber: 6, fighter: 10, saucer: 2 }, msg: 'Discos Ossari na ofensiva!' },
      { at: 100, spawn: { fighter: 14, buggy: 8, crawler: 7 } },
      { at: 140, spawn: { bomber: 6, fighter: 12, drone: { n: 12, far: true } } }],
    hints: [{ t: 2, txt: 'Tab mostra o painel dos 10 veículos. O que você não pilota luta sozinho. Matriz com escudo: derrube primeiro os caças e Colossos da escolta.' }] },
  // ===== CAMPANHA 2 · Treinamento Antidrone 2026 =====
  // Escola de guerra eletrônica: o recruta passa por módulos curtos, como num curso militar (tiro básico → alvo móvel →
  // ameaça real → operação noturna → exame final). O instrutor fala pelo rádio e cada módulo treina uma habilidade de mira.
  { id: 'd1', cat: 'drone', title: 'Módulo 1 · Alvos Pairando', vehicles: ['aadrone'], preset: 'Savana em faixas', heat: .2, dirs: 1, airDirs: 1,
    brief: 'Centro de Instrução Antidrone, 2026. Recruta, a guerra mudou: hoje o inimigo voa com bateria de celular e custa menos que um pneu. Primeiro módulo: drones-alvo parados no ar. Respire, mire no centro, rajadas curtas.',
    objectives: [{ type: 'kill', what: 'drone', n: 8, label: 'Derrube 8 drones-alvo' }],
    waves: [{ at: 2, spawn: { drone: { n: 4, dive: 999, r: [90, 200], alt: [20, 50] } }, msg: 'Instrutor: alvos no ar. Fogo à vontade.' },
      { at: 'clear', delay: 3, spawn: { drone: { n: 4, dive: 999, r: [150, 260], alt: [30, 70] } }, msg: 'Instrutor: agora mais longe. Use o zoom (Z).' }],
    hints: [{ t: 2, txt: 'Leve o mouse até a borda da tela para girar a torre. A mira fica livre no meio.' }] },
  { id: 'd2', cat: 'drone', title: 'Módulo 2 · Alvos em Movimento', vehicles: ['aadrone'], preset: 'Savana em faixas', heat: .3, dirs: 1, airDirs: 2,
    brief: 'Drones de verdade não esperam. Neste módulo os alvos circulam. Mire no losango de antecipação, não no drone.',
    objectives: [{ type: 'kill', what: 'drone', n: 12, label: 'Derrube 12 drones em movimento' }],
    waves: [{ at: 2, spawn: { drone: { n: 6, dive: 999, r: [100, 220] } }, msg: 'Instrutor: alvos móveis. Antecipe!' },
      { at: 'clear', delay: 3, spawn: { drone: { n: 6, dive: 999, r: [140, 280], alt: [40, 90] } } }],
    hints: [{ t: 2, txt: 'O losango dourado mostra onde atirar. Segure o clique direito para travar um mini-interceptor.' }] },
  { id: 'd3', cat: 'drone', title: 'Módulo 3 · Kamikaze', vehicles: ['aadrone'], preset: 'Ártico âmbar', heat: .45, dirs: 1, airDirs: 2,
    brief: 'Drones explosivos mergulham na torre. Quando piscam rápido, estão para descer. Os mini-interceptores perseguem o alvo sozinhos: use-os nos que já mergulharam.',
    objectives: [{ type: 'kill', what: 'drone', n: 16, label: 'Derrube 16 drones kamikaze' }, { type: 'protect', min: .6, label: 'Base acima de 60%' }],
    waves: [{ at: 2, spawn: { drone: { n: 6, far: true } }, msg: 'Instrutor: ameaça real. Prioridade para os que piscam.' },
      { at: 'clear', delay: 3, spawn: { drone: { n: 10, far: true } }, msg: 'Instrutor: enxame!' }],
    hints: [{ t: 2, txt: 'Mini-interceptores: 24 na torre, recarga rápida. Não economize.' }] },
  { id: 'd4', cat: 'drone', title: 'Módulo 4 · Interceptador FPV', vehicles: ['drone', 'aadrone'], support: 'aadrone', preset: 'Noite Ossari (retrô)', heat: .55, dirs: 1, airDirs: 3,
    brief: 'Operação noturna. Você pilota o drone Vespa e caça o enxame longe da base; a Guará fica na IA e cobre o que passar.',
    objectives: [{ type: 'kill', what: 'drone', n: 22, label: 'Derrube 22 drones' }, { type: 'protect', min: .5, label: 'Base acima de 50%' }],
    waves: [{ at: 2, spawn: { drone: { n: 10, far: true } }, msg: 'Instrutor: decole e intercepte longe da base.' },
      { at: 'clear', delay: 3, spawn: { drone: { n: 14, far: true }, fighter: 2 }, msg: 'Instrutor: enxame com escolta!' }],
    hints: [{ t: 2, txt: 'Drone Vespa: rápido e frágil. Roda = altura. Mini-mísseis perseguem sozinhos.' }] },
  { id: 'd5', cat: 'drone', title: 'Exame Final · Guerra de Drones', vehicles: ['drone', 'aadrone'], support: 'aadrone', preset: 'Crepúsculo vermelho', heat: .55, dirs: 2, airDirs: 3,
    brief: 'Exame de qualificação. Enxames de saturação, caças de escolta e blindados de distração. Aprovação: proteger a base e derrubar o enxame.',
    objectives: [{ type: 'waves', label: 'Resista às três ondas do exame' }, { type: 'protect', min: .4, label: 'Base acima de 40%' }],
    waves: [{ at: 2, spawn: { drone: { n: 10, far: true }, fighter: 2 }, msg: 'Instrutor: começou o exame.' },
      { at: 'clear', delay: 5, spawn: { drone: { n: 13, far: true }, buggy: 3 } },
      { at: 'clear', delay: 5, spawn: { drone: { n: 16, far: true }, fighter: 3 }, msg: 'Instrutor: saturação total!' }],
    hints: [{ t: 2, txt: 'Troque entre o drone e a torre com F quando estiver perto dela.' }] }
];
const ARCADE = { id: 'arcade', title: 'Arcade', arcade: true, objectives: [{ type: 'protect', min: .01, label: 'Proteja a base' }], waves: [] };
// MOBA, fase de testes (botão MOBA do menu): por enquanto a pista com luzinhas e o local da base inimiga (B).
// Teste livre: sem ondas e sem vitória — sai pelo Esc. Vários veículos, troca pelas teclas numéricas.
const MOBA_TEST = { id: 'moba', cat: 'moba', title: 'MOBA · fase de testes', moba: true, sandbox: true, remote: true, preset: 'Noite Ossari (retrô)',
  vehicles: ['tank', 'corisco', 'bigfoot', 'heli', 'turret'],
  objectives: [{ type: 'protect', min: .01, label: 'Sua base (A)' }, { type: 'baseB', label: 'Base inimiga (B): siga as luzes da pista' }], waves: [],
  hints: [{ t: 3, txt: 'MOBA (teste): três pistas saem da sua base: azul à esquerda, vermelha no meio e verde à direita. As luzes piscam no sentido da base inimiga, uma cópia espelhada da sua cercada pelo anel vermelho (B no radar). Destrua os prédios dela. Teclas numéricas trocam de veículo; Esc sai.' }] };

const MOBA_ALI = { id: 'moba4', cat: 'moba', title: 'MOBA · Alianças (4 equipes)', moba: true, teams: 4, sandbox: true, remote: true, preset: 'Noite Ossari (retrô)',
  vehicles: ['tank', 'corisco', 'bigfoot', 'heli', 'turret'],
  objectives: [{ type: 'protect', min: .01, label: 'Sua base (A)' }, { type: 'aliancas', label: 'Vença: só restam você e seus aliados' }], waves: [],
  hints: [{ t: 3, txt: 'Alianças: 4 equipes começam separadas. Você (A) fica no meio, com uma pista para cada base: Ossari (B, vermelho), Mercenários (C, verde) e Dissidentes (D, roxo). Elas também brigam entre si. J abre as alianças: propor, mandar minério, romper. Ajudar aumenta a simpatia; atirar diminui. Quem fica forte demais vira alvo de todos.' }] };

let objectives = [], waveIdx = 0, waveDelay = 0, hintIdx = 0, ringMesh = null;
function startMission(m, arcadeVeh) {
  commanderReset(m);
  audioInit(); DYN.acc = DYN.n = DYN.t = 0;
  setTimeout(() => { if (G.noPreload) try { compileAll(); } catch (e) { } }, 0); // com a tela de carregamento, quem compila é o preloadMission
  setTimeout(() => { if (G.state === 'play') warmFx(); }, 120); // depois que céu, névoa e câmera da missão já estão prontos // pré-compila shaders: evita engasgos na 1ª explosão
  clearEntities(); cargoReset();
  LANE.want = !!m.moba; LANE.teams = m.teams || 2; TEAM.on = LANE.teams > 2; dipReset(); if (DIP.el) { DIP.open = false; DIP.el.style.display = 'none'; } // MOBA: o mundo ganha a pista com luzinhas (e, no de alianças, 4 equipes)
  buildWorld(NET.on ? NET.mapa : REGIONS[0]);
  for (const b of buildings) if (b.alive && b.stage === undefined) prepBuilding(b); // rombos + esqueleto prontos antes do 1º tiro (sem compilar shader no meio do combate)
  G.mission = m; G.mode = m.arcade ? 'arcade' : m.moba ? 'moba' : 'campaign'; wearSave(); wearLoad(m.id || 'arcade');
  if (S.missionLighting) applyPreset(m.arcade ? 'Savana em faixas' : (m.preset || 'Noite Ossari (retrô)'), true);
  const list = m.arcade ? (arcadeVeh === 'all' ? ['turret', 'tank', 'heli', 'bigfoot'] : [arcadeVeh]) : m.vehicles;
  m.vehiclesUsed = list;
  vehicles.length = 0; G.tech = {}; // tecnologias são por missão: zera antes de criar os veículos (senão nasciam blindados)
  for (const k of list.slice(0, VEH_MAX)) createVehicle(k); // no máximo 10 (teclas 1–9 e 0)
  if (m.arcade) G.arcadeVeh = arcadeVeh;
  if (NET.on) netVehicles();
  player = vehicles[NET.on ? NET.me : 0]; G.shake = 0;
  buildFlares();
  setupCorridors(m.arcade ? { dirs: 3 } : m); clearSightlines(); G.vehPanel = false; setTimeout(() => { renderVehPanel(); renderAiPanel(); if (AIM.on) setAiMode(true); }, 0);
  objectives = m.objectives.map(o => Object.assign({}, o, { prog: 0, done: false, idx: 0 }));
  waveIdx = 0; waveDelay = 0; hintIdx = 0;
  G.zoom = 1; G.sel = null; G.locked = false; G.lockP = 0; G.holding = false; G.autoAim = false; G.autoTgt = null; G.camInit = false; G.guide = false; G.eDmg = 1; G.eRate = 1; G.convoyLeft = 0; skyFade = null;
  $('guide').style.display = 'none';
  Object.assign(G, { warnStep: 0, botKills: 0, vs: {}, ai: {}, ff: {}, supKills: 0, curSrc: null, state: 'play', paused: false, time: 0, score: 0, kills: 0, shots: 0, hits: 0, lock: null, failT: 0, winT: 0, dmgFlash: 0, wave: 0, alarmT: 0, ended: false });
  if (m.arcade) G.mission = Object.assign({}, m, { vehicles: list });
  camera.position.copy(player.pos).add(_a.set(0, 10, -20));
  showScreen(null); $('hud').classList.remove('hidden');
  $('misName').textContent = m.arcade ? 'Arcade' : m.moba ? m.title : ((NET.on ? NET.mapa : REGIONS[0]).name + ' · ' + m.title);
  $('radio').textContent = '';
  radio(m.arcade ? 'Arcade: ondas infinitas. Boa sorte.' : m.moba ? (LANE.on ? 'MOBA, fase de testes: ' + LANE.paths.length + (LANE.paths.length > 1 ? ' pistas' : ' pista') + ' com luzinhas até a base inimiga (a do meio tem ' + Math.round(LANE.len) + ' m).' : 'MOBA, fase de testes: não foi possível traçar a pista neste mapa.') : 'Missão: ' + m.title);
  TRIAL.on = false; if (m.trials) setupTrials(m);
  setupRing();
  lockPointer();
  showGuide(player.kind);
  resetResources(); G.tech = {}; if (TECH.el) { TECH.open = false; TECH.el.style.display = 'none'; } hideBanner(); clearRepairs(); G.crashFail = null; G.rotorMsgT = 0; G.techs = 1; G.supOn = {}; G.failReason = ''; G.bossFloorMsg = false; G.coverBase = undefined; G.waveRot = 0; G.wavePincer = false; G.waveGround = undefined; // começa com 1 técnico
  RESC.on = false;
  try { mxSetup(m); } catch (err) { console.error('[missões] mxSetup', err); }
  try { coopSetup(m); } catch (err) { console.error('[cooperativa] coopSetup', err); }
  try { lwSetup(m); } catch (err) { console.error('[MOBA] lwSetup', err); LW.on = false; }
  if (TEAM.on && G.res) G.res.minerio = 200; // alianças: começa com 200 de minério para negociar
  loadInfantry().then(() => { if (NET.guest) return; for (const u of INF.units) world.remove(u.m); INF.units.length = 0; if (G.state === 'play') { spawnInfantry(Math.max(1, G.techs || 1)); if (G.mission && G.mission.rescue) {
    if (INF.ready) setupRescue(G.mission); else { for (const o of objectives) if (o.type === 'rescue') o.done = true; radio('Civis já evacuados pela defesa civil: traga só as caixas.'); } } } });
  preloadMission();
}
// carrega tudo antes de começar: compila os shaders da cena (materiais, luzes, sombras) com a tela de carregamento,
// em vez de travar o primeiro quadro da missão por 3–4 s
// compila os shaders de TUDO que a missão pode mostrar: o cenário e também as naves de todas as ondas (e as versões
// blindadas), tiros e efeitos raros, com as luzes da missão e no alvo de desenho do compositor — é assim que o jogo desenha
// (sem o alvo, o three compila a variante de tela, com tone mapping, que nunca é usada). Sem isso, a 1ª nave de cada tipo
// congelava o jogo ~1 s quando a onda chegava (medido na t5: 1,1 s na matriz e 0,9 s na 2ª onda).
const WARM_GEO = new THREE.BoxGeometry(1, 1, 1);
function warmObj(mat) { return mat.isSpriteMaterial ? new THREE.Sprite(mat) : mat.isPointsMaterial ? new THREE.Points(WARM_GEO, mat) : mat.isLineBasicMaterial ? new THREE.Line(WARM_GEO, mat) : new THREE.Mesh(WARM_GEO, mat); }
function compileAll() {
  const g = new THREE.Group(); g.visible = false; // invisível: o compile do three percorre tudo (luzes só as visíveis); o desenho não
  const mats = new Set([PMAT.bullet, PMAT.bulletE, PMAT.shell, PMAT.missile, PMAT.plasma, PMAT.lob, PMAT.bomb, FB_MAT, AIB_MAT, TRACTOR_MAT, SONIC_MAT, M.ruin, M.rock]);
  for (const k in TEMPL) { const t = TEMPL[k].clone(); g.add(t);
    t.traverse(o => { if (o.isMesh && o.material) for (const m of [].concat(o.material)) if (m.color) mats.add(m.clone()); }); } // armorUp clona o material
  for (const m of mats) if (m && m.isMaterial) g.add(warmObj(m));
  // material de malha instanciada que aparece também numa peça comum (árvore caindo, destroço…): a variante sem instância
  // é outro programa (congelava ~1,2 s na 1ª vez)
  { const seen = new Set(); scene.traverse(o => { if (o.isInstancedMesh && o.material) for (const m of [].concat(o.material)) if (!m.isShaderMaterial && !seen.has(m)) { seen.add(m); g.add(new THREE.Mesh(WARM_GEO, m)); } }); } // shader próprio de instância não compila sem ela
  scene.add(g); const rt0 = renderer.getRenderTarget();
  try { renderer.setRenderTarget(composer.readBuffer); renderer.compile(scene, camera); }
  finally { renderer.setRenderTarget(rt0); scene.remove(g); } // sem dispose: descartar o material soltaria o programa recém-compilado
}
function preloadMission() {
  if (G.noPreload) return;
  let ov = $('loadOv');
  if (!ov) { ov = document.createElement('div'); ov.id = 'loadOv';
    ov.style.cssText = 'position:fixed;inset:0;z-index:60;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;background:radial-gradient(circle,#0b1a14 0%,#020605 75%);color:#a8ffcf;font:600 22px Chakra Petch,system-ui,sans-serif;letter-spacing:.08em';
    ov.innerHTML = '<div>CARREGANDO MISSÃO…</div><div style="width:260px;height:4px;background:#12301f;overflow:hidden"><div id="loadBar" style="width:30%;height:100%;background:#5fffa0;animation:ldmv 1s linear infinite"></div></div><style>@keyframes ldmv{from{transform:translateX(-100%)}to{transform:translateX(340%)}}</style>';
    document.body.appendChild(ov); }
  ov.style.display = 'flex'; G.loading = true;
  const tok = G.loadTok = (G.loadTok || 0) + 1;
  const done = () => { if (tok !== G.loadTok) return; G.loading = false; ov.style.display = 'none'; clock.getDelta(); };
  // espera a tela de carregamento aparecer, então compila tudo de uma vez (compileAsync às vezes não terminava)
  requestAnimationFrame(() => setTimeout(() => {
    if (tok !== G.loadTok) return;
    try { compileAll(); composer.render(); } catch (e) { console.warn('compileAll', e); } // shaders de tudo + 1º quadro (pós + sombras) atrás da tela
    requestAnimationFrame(done);
  }, 30));
}
// guia de controles: aparece na primeira vez com cada veículo (H mostra de novo); o jogo fica pausado enquanto aberto
const GUIDES = {
  turret: { t: 'Torreta AA Tupã', s: 'Defesa fixa antiaérea. Não anda: gira e atira. É a melhor arma para proteger a base.', rows: [
    ['Mouse', 'A mira fica livre na tela. Leve o cursor até a BORDA (ou um canto, na diagonal) e a torre gira para lá'],
    ['Clique esquerdo', 'Canhão 35 mm. Mais de 6 s de rajada superaquece (2 s esfriando): solte de vez em quando'],
    ['Segurar clique direito', 'Míssil SAM: segure com o alvo na mira até TRAVADO e solte'],
    ['Setas', 'Também giram a mira'], ['Z ou roda', 'Zoom'], ['Losango dourado', 'Onde atirar num alvo em movimento'],
    ['Dica', 'Inimigo colado num prédio: espere ele sair, senão o tiro acerta a base']] },
  aadrone: { t: 'Torre Antidrone Guará', s: 'Torre de 2026 feita para enxames: canhão de estilhaço e mini-interceptores que perseguem drones.', rows: [
    ['Mouse', 'Mira livre; borda ou canto da tela gira a torre'],
    ['Clique esquerdo', 'Canhão 30 mm de estilhaço: cada bala estoura perto do alvo (raio 2,5 m)'],
    ['Segurar clique direito', 'Mini-interceptor: trave e solte. 24 na torre, recarga rápida, curva muito fechada'],
    ['Z', 'Zoom para alvos longe'], ['Dica', 'Drone que pisca rápido vai mergulhar: ele é a prioridade']] },
  tank: { t: 'Tanque Jaguar', s: 'Blindado pesado. A torre gira com um pouco de atraso.', rows: [
    ['Mouse', 'A mira e a câmera seguem o cursor; a torre acompanha a 70°/s'],
    ['W A S D ou setas', 'Anda para onde a câmera olha (o casco vira sozinho; para trás ele dá ré)'],
    ['Clique esquerdo', 'Metralhadora .50 (alcança qualquer altura)'],
    ['Segurar clique direito', 'Míssil perseguidor pelo canhão: trave e solte'],
    ['Q', 'Mira automática no alvo sob a mira'], ['Espaço', 'Freio de mão'], ['Z ou roda', 'Zoom 3× / 6×'],
    ['Cruz pequena', 'Para onde o canhão aponta agora (a torre ainda está girando)'],
    ['Dica', 'Saia da base e lute no corredor: assim o que você errar não cai nos prédios']] },
  heavy: { t: 'Tanque Pesado Mamute', s: 'Lento e muito blindado. Aguenta o dobro do tanque comum.', rows: [
    ['Mouse', 'A torre segue a mira devagar'], ['W A S D ou setas', 'Anda devagar; esmaga as barricadas no choque, quase sem frear'],
    ['Clique esquerdo', 'Canhão de impacto: detonação em cogumelo na mira, área enorme (cuidado: derruba a própria base em 2–3 tiros)'],
    ['Clique direito', 'Onda sônica instantânea: varre o caminho e estoura em área na mira (6 cargas)'],
    ['Dica', 'Use a onda sônica quando os inimigos chegarem em grupo']] },
  bigfoot: { t: 'Bigfoot de Guerra Mapinguari', s: 'Monster truck de sucata: pneus gigantes, explora o mapa, passa por cima de tudo e atravessa a água.', rows: [
    ['W A S D ou setas', 'Acelera e vira; a torre do teto segue a mira'], ['Clique esquerdo', 'Metralhadora de sucata no teto'],
    ['Clique direito', 'Rajada de 4 morteiros em leque, em arco (4 cargas)'], ['Obstáculos', 'Passa por cima de barricadas, caixas e caminhões, esmagando'], ['Dica', 'Atravesse o lago para atacar as colunas pelo lado']] },
  corisco: { t: 'Buggy Corisco', s: 'Leve e rápido: derrapa nas curvas, pula rampas e atravessa a água. Bom para caçar colunas no chão.', rows: [
    ['W A S D ou setas', 'Acelera para onde a câmera olha; a traseira solta nas curvas'],
    ['Espaço', 'Freio de mão: trava a traseira e faz o buggy girar derrapando'],
    ['Mouse', 'A torre gira 360° e segue a mira'],
    ['Clique esquerdo', 'Metralhadora giratória (6 canos)'], ['Segurar clique direito', 'Bolas de energia perseguidoras (6): lentas, fazem curva fechada e acham o alvo sozinhas'],
    ['Obstáculos', 'Empurra caixas e caminhões; árvores e barricadas seguram, e bater acima de ~45 km/h tira vida'],
    ['Dica', 'Entre na curva, solte o W e corrija com o volante; use as rampas para fugir pelo alto']] },
  hover: { t: 'Aerodeslizador Sucuri', s: 'O mais rápido no chão. Flutua sobre terra e água, mas escorrega nas curvas.', rows: [
    ['W A S D ou setas', 'Anda para onde a câmera olha; o casco vira rápido'],
    ['Mouse', 'A metralhadora gira 360° e segue a mira'],
    ['Clique esquerdo', 'Metralhadora dupla'], ['Segurar clique direito', 'Foguetes perseguidores (10)'],
    ['Espaço', 'Freio'], ['Obstáculos', 'Árvores e barricadas seguram, e bater acima de ~45 km/h tira vida'], ['Dica', 'Solte o W antes da curva e deixe deslizar; ele passa por cima de rios']] },
  heli: { t: 'Helicóptero Harpia', s: 'Mantém a altura sozinho e para no ar quando você solta as teclas.', rows: [
    ['Roda do mouse', 'Subir ▲ / descer ▼ (cada clique muda 8 m na altitude-alvo)'],
    ['Page Up · Page Down', 'Subir · descer pelo teclado (também Espaço · C)'],
    ['W A S D ou setas', 'Anda para onde a câmera olha (W frente, S ré, A/D para os lados)'],
    ['Mouse', 'A mira e a câmera seguem o cursor; o nariz vira sozinho para lá'],
    ['Clique esquerdo', 'Canhão de queixo 30 mm (gira até 45° para os lados)'],
    ['Segurar clique direito', 'Foguetes perseguidores: trave e solte'],
    ['Shift', 'Turbo para frente'], ['Z', 'Zoom (a roda é a altitude)'],
    ['Dica', 'Nunca fique parado sob fogo: desvie para o lado quando o tiro vier']] },
  jet: { t: 'Caça Lâmina (capturado)', s: 'Muito rápido e frágil. Não para no ar direito: ataque passando e saia.', rows: [
    ['W · S', 'Acelera · freia (até ~95 m/s; Shift = turbo)'], ['Mouse', 'O nariz segue a mira'],
    ['A · D', 'Desliza para os lados'], ['Roda · Espaço · C', 'Altitude'],
    ['Clique esquerdo', 'Canhões de plasma: só atiram para a frente (±12°)'], ['Segurar clique direito', 'Mísseis ar-ar (8)'],
    ['Dica', 'Mire antes de chegar; ao passar do alvo, faça a volta longe dele']] },
  drone: { t: 'Drone Vespa', s: 'Pequeno, ágil e frágil (150 de vida). Ideal para caçar enxames longe da base.', rows: [
    ['W A S D', 'Voa para onde a câmera olha; para no ar ao soltar'], ['Roda · Espaço · C', 'Altura (até 2 m do chão)'],
    ['Mouse', 'A mira segue o cursor; o drone gira muito rápido'],
    ['Clique esquerdo', 'Metralhadora leve'], ['Segurar clique direito', 'Mini-mísseis perseguidores (8)'],
    ['Dica', 'Voe baixo atrás de morros e apareça só para atirar']] },
  saucer: { t: 'Disco Voador Ossari', s: 'Tecnologia alienígena: raios, feixe abdutor e uma onda de choque devastadora.', rows: [
    ['W A S D', 'Voa em qualquer direção (o disco não tem frente)'], ['Roda · Espaço · C', 'Altitude'],
    ['Clique esquerdo', 'Raio perseguidor: relâmpago com vários braços que procura os inimigos perto da mira e incendeia o chão. Evolui com os abates: mais braços e mais alcance'],
    ['Segurar clique direito', 'Raio abdutor: tubo de luz que levanta e carrega objetos (transporte); soltar larga a carga — de muito alto ela quebra'],
    ['R', 'Onda de choque: arrasa tudo em 75 m. 2 cargas, 14 s para recarregar'],
    ['CUIDADO', 'A onda fere os NOSSOS veículos e prédios por perto: use longe da base']] }
};

function showGuide(kind, force = false) {
  const g = GUIDES[kind]; if (!g || G.state !== 'play' || (NET.on && !force)) return;
  const seen = store.get('ch_guide', {});
  if (seen[kind] && !force) return;
  seen[kind] = true; store.set('ch_guide', seen);
  $('guideTitle').textContent = 'Controles · ' + g.t; $('guideSub').textContent = g.s;
  $('guideRows').innerHTML = g.rows.map(r => `<tr><td>${r[0]}</td><td>${r[1]}</td></tr>`).join('');
  $('guide').style.display = 'flex'; G.guide = true; G.paused = true; mouse.b0 = mouse.b2 = false; G.holding = false; if (player) player.secHeld = false;
}
function closeGuide() {
  $('guide').style.display = 'none'; G.guide = false;
  const pauseOpen = !$('sPause').classList.contains('hidden');
  if (G.state === 'play' && !pauseOpen && !gfxOpen) { G.paused = false; lockPointer(); }
}
$('guideOk').onclick = closeGuide;
function clearEntities() {
  mxReset(); // missões 10+: comboio aliado, Mamute preso, defensores
  for (const e of enemies.slice()) removeEnemy(e);
  for (let i = projectiles.length - 1; i >= 0; i--) removeProjectile(projectiles[i], i);
  for (const d of debris) { scene.remove(d.m); if (d.own) disposeDeep(d.m); } debris.length = 0;
  for (const s of sheets) scene.remove(s.m); sheets.length = 0;
  G.clearing = true; try { for (const f of fx) f.end(); } finally { G.clearing = false; } fx.length = 0; // efeito pendente (traçante do menu) não fere o mundo que vai ser descartado
  for (const s of scorchList) scene.remove(s); scorchList = [];
  SMOKE.clear(); FIRE.clear();
  for (const L of LIGHTS) { L.t = L.dur = 1; L.follow = null; L.l.intensity = 0; }
  for (const v of vehicles) { world && world.remove(v.group); disposeDeep(v.group); }
  vehicles.length = 0; player = null; VEH_LIGHTS.length = 0;
  SLIDE.length = 0; // caixa/caminhão deslizando do mundo descartado não volta para a grade do mundo novo
  if (ringMesh) { scene.remove(ringMesh); ringMesh = null; }
}
function spawnWave(w) {
  // cada onda vem de um ângulo diferente (às vezes em pinça, por dois lados) e, nas missões, com ~35% mais inimigos
  G.waveRot = rand(-85, 85); G.wavePincer = Math.random() < .35; G.waveGround = pick(G.groundDirs || [region.spawnAz]);
  if (G.gates) { G.waveRot = 0; G.wavePincer = false; } // portões: o ar também chega pelos lados abertos (±30°), nunca por trás
  const mul = G.mission && !G.mission.arcade ? (G.mission.waveMul || 1.35) : 1, cnt = n => Math.max(n ? 1 : 0, Math.round(n * mul));
  // missão de "abater N de um tipo": nunca nascem mais desse tipo do que faltam para o objetivo (não sobra inimigo no fim)
  const capK = {}; if (G.mission && !G.mission.arcade) for (const o of objectives) if (o.type === 'kill' && !o.done && o.what !== 'any' && o.what !== 'dropship')
    capK[o.what] = Math.max(0, o.n - o.prog - enemies.filter(e => e.alive && !e.dying && e.kind === o.what).length);
  const lim = (k, n) => capK[k] !== undefined ? Math.min(n, capK[k]) : n;
  const n0 = enemies.length;
  for (const [k, n] of Object.entries(w.spawn || {})) {
    if (k === 'drone') { G.streamAz = n.stream ? pick(G.airDirs || [region.spawnAz]) * DEG : undefined; const N = n.stream ? Math.min(n.n, lim('drone', n.n)) : lim('drone', cnt(n.n)); for (let i = 0; i < N; i++) spawnEnemy('drone', n.stream ? Object.assign({ idx: i }, n) : n); }
    else if (k === 'dropship' || k === 'boss') for (let i = 0; i < n; i++) spawnEnemy(k);
    else for (let i = 0; i < lim(k, cnt(n)); i++) spawnEnemy(k);
  }
  if (w.msg) { radio(w.msg); sfx('alarm', 1); }
  if (w.sky && S.missionLighting) skyTransition(w.sky, w.skySec || 8);
  if (w.armored) for (const e of enemies.slice(-Object.values(w.spawn).reduce((s, n) => s + (n.n || n), 0))) armorUp(e);
  if (MX && MX.on) mxWave(w, enemies.slice(n0)); // posição (perto do local/estrada/torre), tarefa e comboios de coletores
}
// variante blindada (ideia do Incoming): vida ×2, metade da velocidade, casco escurecido e um pouco maior
function armorUp(e) {
  if (!e.alive || e.armored || e.kind === 'power') return;
  e.armored = true; e.hp *= 2; e.maxHp *= 2; e.vel.multiplyScalar(.5); e.slow = .5;
  e.mesh.scale.multiplyScalar(1.15);
  e.mesh.traverse(o => { if (o.isMesh && o.material && o.material.color) { o.material = o.material.clone(); o.material.color.multiplyScalar(.55); } });
}
function arcadeWave() {
  G.wave++;
  const w = G.wave;
  // escalada em 3 eixos (como no Incoming): tipos de inimigo, dano das armas e cadência; e variantes blindadas
  const spawn = { fighter: 3 + w, drone: { n: 1 + w, far: true } };
  if (w >= 2) spawn.crawler = Math.floor(w * .8);
  if (w >= 2) spawn.buggy = Math.floor(1 + w * .6);
  if (w >= 3) spawn.bomber = Math.floor(w / 3);
  if (w % 5 === 0) spawn.dropship = 1;
  if (w >= 4) spawn.saucer = Math.floor((w - 2) / 2);
  G.eDmg = 1 + Math.max(0, w - 3) * .08; G.eRate = 1 + Math.max(0, w - 4) * .06;
  const armored = w >= 6 && w % 2 === 0;
  // a cada 4 ondas o céu muda (troca no meio da partida, também ideia do Incoming)
  const skies = ['Foto: Fim de tarde', 'Ártico âmbar', 'Invasão violeta', 'Oceano noturno', 'Foto: Céu limpo', 'Crepúsculo vermelho'];
  const sky = w > 1 && w % 4 === 1 ? skies[Math.floor(w / 4) % skies.length] : null;
  spawnWave({ spawn, sky, armored, msg: 'Onda ' + w + '!' + (armored ? ' Inimigos blindados!' : '') + (G.eDmg > 1.01 ? ' Armas inimigas mais fortes.' : '') });
  if (w > 1 && w % 3 === 0) spawnConvoy();
  if (w > 1 && player) { player.hp = Math.min(player.maxHp, player.hp + player.maxHp * .2); }
}
// comboio bônus (ideia do Incoming): 4 blindados cruzam o vale em linha reta; destruir todos dá bônus
function spawnConvoy() {
  const a = rand(0, TAU), r = 520, dir = V3(Math.cos(a + Math.PI / 2), 0, Math.sin(a + Math.PI / 2));
  G.convoyLeft = 4;
  for (let i = 0; i < 4; i++) {
    const p = V3(Math.cos(a) * r, 0, Math.sin(a) * r).addScaledVector(dir, -420 - i * 16);
    const e = spawnEnemy('crawler', { pos: p }); e.convoy = true; e.vel.copy(dir).multiplyScalar(16); e.t = 0;
  }
  radio('Comboio inimigo cruzando o vale! Destrua todos antes que escape (bônus).'); sfx('alarm', .8);
}
function curReach() { return objectives.find(o => o.type === 'reach' && !o.done); }
function reachPoint(o) {
  const p = o.pts[o.idx];
  const x = p[0], z = p[1];
  const gh = Math.max(heightAt(x, z), region.water);
  return V3(x, o.air ? gh + p[2] : gh + 5, z);
}
function setupRing() {
  if (ringMesh) { scene.remove(ringMesh); ringMesh = null; }
  const o = curReach(); if (!o) return;
  const g = new THREE.Group();
  const t = mesh(new THREE.TorusGeometry(o.air ? (o.pts[o.idx][3] || 11) : 8, .7, 8, 32), M.ring); g.add(t);
  if (!o.air) { const b = mesh(new THREE.CylinderGeometry(3, 3, 140, 12, 1, true), M.beam, 0, 70, 0); g.add(b); }
  g.position.copy(reachPoint(o)); g.userData.t = t;
  scene.add(g); ringMesh = g;
}
function detonateDrone(e) {
  if (NET.guest) return; if (NET.host) netKilled(e, 1);
  explode(e.pos, 2.3, { debris: true });
  splash(e.pos.clone(), 16, 130, 'e');
  if (player && player.alive && e.pos.distanceTo(centerOf(player, V3())) < 12) damagePlayer(75);
  removeEnemy(e);
  // em missões de treino, o drone que detona é reposto para o objetivo continuar possível
  const o = objectives.find(o => o.type === 'kill' && o.what === 'drone' && !o.done);
  if (o && G.state === 'play') { const sp = G.mission.waves.find(w => w.spawn.drone); spawnEnemy('drone', Object.assign({}, sp ? sp.spawn.drone : {}, { dive: rand(12, 22) })); }
}
function onKill(e) {
  mxOnKill(e);
  if (e.abduct > 0) for (const o of objectives) if (o.type === 'abduct' && !o.done) { o.prog++; radio(`Drone abduzido (${Math.min(o.prog, o.n)}/${o.n}).`); }
  for (const o of objectives) if (o.type === 'kill' && !o.done && (o.what === e.kind || o.what === 'any')) { o.prog++; if (o.prog >= o.n) { o.done = true; radio('Objetivo concluído: ' + o.label); sfx('beep'); } }
}
function updateMission(dt) {
  if (NET.guest) { netGuestMission(dt); return; }
  if (NET.host) { netHostMission(); NET.fwd = true; try { missionStep(dt); } finally { NET.fwd = false; } } else missionStep(dt);
}
function missionStep(dt) {
  const m = G.mission;
  G.time += dt; enemyCommander(dt); updateResources(dt); if (m.moba) { updateLaneWaves(dt); updateDiplomacy(dt); }
  // ondas
  if (m.arcade) {
    waveDelay += dt; // onda nova a cada 45 s mesmo com inimigos vivos (ou antes, se limpar o céu)
    if ((hostiles() === 0 && waveDelay > (G.wave ? 5 : 2)) || waveDelay > 45) { waveDelay = 0; arcadeWave(); }
  } else if (!G.noWaves && waveIdx < m.waves.length) { // noWaves: só nos testes locais
    const w = m.waves[waveIdx];
    let go = false;
    if (w.at === 'clear') { // por horário: chega após w.after s (padrão 40) mesmo sem limpar; limpar antecipa
      waveDelay += dt; G.clearT = hostiles() === 0 ? (G.clearT || 0) + dt : 0;
      if (G.clearT >= (w.delay || 3) || waveDelay >= (w.after || 40)) go = true; }
    else if (typeof w.at === 'string') go = !!(MX && MX.flag[w.at] !== undefined && G.time - MX.flag[w.at] >= (w.delay || 0)); // onda por evento da fase ('def', 'lift', 'move'...)
    else if (G.time >= w.at) go = true;
    if (go) { if (w.grupos) coopWave(w); else spawnWave(w); waveIdx++; waveDelay = 0; G.clearT = 0; }
  }
  // dicas
  if (m.hints && hintIdx < m.hints.length && G.time >= m.hints[hintIdx].t) { showHint(m.hints[hintIdx].txt); hintIdx++; }
  // objetivos
  for (const o of objectives) {
    if (o.done) continue;
    if (o.type === 'waves' && waveIdx >= m.waves.length && hostiles() === 0) { o.done = true; radio('Objetivo concluído: ' + o.label); sfx('beep'); }
    if (o.type === 'aliancas' && TEAM.on && TEAM.ids.every(t => t === 'A' || !hostile('A', t) || teamIntegrity(t) < .03)) { o.done = true; radio('VITÓRIA: só restam você e seus aliados!'); showHint('Vitória! As equipes inimigas caíram. As alianças continuam: fique de olho em quem quer trair.'); sfx('power', 1); }
    if (o.type === 'baseB' && BASE_B.on && baseBIntegrity() < .03) { o.done = true; radio('BASE INIMIGA DESTRUÍDA!'); showHint('Base inimiga (B) destruída! Teste livre: continue explorando ou saia pelo Esc.'); sfx('beep'); }
    if ((o.type === 'rescue' && RESC.saved >= o.n) || (o.type === 'supply' && RESC.crates >= o.n) || ((o.type === 'drop' || o.type === 'abduct') && o.prog >= o.n)) { o.done = true; radio('Objetivo concluído: ' + o.label); sfx('beep'); }
    if ((o.type === 'cargo' && (CARGO.got[o.what] || 0) >= o.n) || (o.type === 'people' && CARGO.people >= o.n) || (o.type === 'move' && o.moved)) { o.done = true; radio('Objetivo concluído: ' + o.label); sfx('beep'); }
    if (!G.ended && !o.done) { // carga que não dá mais para completar: falha
      let why = null;
      if (o.type === 'people' && CARGO.peopleTotal - CARGO.lost < o.n) why = 'Civis demais perdidos.';
      if (o.type === 'cargo' && (CARGO.got[o.what] || 0) + CARGO.items.filter(q => q.alive && q.cargo === o.what).length < o.n) why = o.what === 'caixapreta' ? 'A caixa-preta se perdeu.' : 'Carga demais destruída.';
      if (o.type === 'move') { const b = buildings.find(q => q.name === o.bld); if (!b || !b.alive) why = o.bld + ' foi destruído.'; }
      if (!why && !CARGO.falling.length && !vehicles.some(v => v.load && v.load.length)) { // sem quem carregue, a fase não termina nunca: falha (espera a carga presa ou caindo assentar)
        if (((o.type === 'cargo' && o.what !== 'mamute') || o.type === 'people') && !vehicles.some(v => v.alive && CARRY[v.kind])) why = 'Nenhum veículo de carga sobrou.';
        if (o.type === 'move' && !o.moved && !vehicles.some(v => v.alive && v.kind === 'saucer')) why = 'O Disco foi destruído: ninguém mais ergue o ' + o.bld + '.'; }
      if (why) { G.failT = 2.5; G.failReason = why; G.ended = true; } }
    if (o.type === 'reach' && o === curReach() && player && player.alive) {
      const p = reachPoint(o);
      if (player.pos.distanceTo(p) < (o.air ? 14 : 13)) {
        o.idx++; sfx('beep'); if (o.trial) trialRing(o);
        if (o.idx >= o.pts.length) { o.done = true; if (!o.trial) radio('Rota concluída.'); }
        setupRing();
      }
    }
  }
  cargoTick(dt);
  mxStep(dt); if (NC.on) coopStep(dt);
  if (RESC.on) rescueStep(dt, m);
  if (TRIAL.on) trialStep(dt);
  const integ = baseIntegrity();
  const prot = objectives.find(o => o.type === 'protect');
  if (!G.ended && prot && integ < prot.min) { G.failT = 2.5; G.failReason = m.arcade ? 'A base caiu na onda ' + G.wave + '.' : 'A base foi destruída.'; G.ended = true; }
  if (!G.ended && !m.arcade && !m.sandbox && objectives.filter(o => o.type !== 'protect' && o.type !== 'portao').every(o => o.done)) { // teste livre (MOBA): não termina sozinho
    G.ended = true; G.winT = 2.5; showBanner('MISSÃO CUMPRIDA'); sfx('beep'); if (TRIAL.on) trialSummary();
    // objetivo cumprido: o que sobrou do ataque se autodestrói (sem pontos) — não fica inimigo nem quadrado no fim
    let left = 0; for (const e of enemies) if (e.alive && !e.dying) { e.selfDestruct = rand(.15, 1.8); left++; }
    if (left && enemies.some(e => e.selfDestruct && e.hostile)) radio('Sem comando, os invasores restantes se autodestroem.');
  }
  if (G.winT > 0) for (const e of enemies.slice()) if (e.selfDestruct > 0 && e.alive && (e.selfDestruct -= dt) <= 0) {
    if (e.kind !== 'power') explode(e.pos, Math.min(4, (e.def.size || 4) * .5), {});
    removeEnemy(e);
  }
  if (G.failT > 0) { G.failT -= dt; if (!G.bannerFail) { showBanner(m.arcade ? 'FIM DE JOGO' : 'MISSÃO FRACASSADA'); G.bannerFail = true; } if (G.failT <= 0) endMission(false); }
  if (G.winT > 0) { G.winT -= dt; if (G.winT <= 0) endMission(true); }
  if (ringMesh) { ringMesh.userData.t.rotation.y += dt * 1.4; }
}
// contagem do exército (nossos x deles) — base para o equilíbrio
function armyCount() {
  const ours = vehicles.filter(v => v.alive), act = ours.filter(v => v === player || supportOn(v));
  let ar = 0, chao = 0; for (const e of enemies) if (e.alive && !e.dying && e.hostile) { if (e.def.air) ar++; else chao++; }
  return { total: ours.length, ativos: act.length, espera: ours.length - act.length, ini: ar + chao, ar, chao };
}
function logBalance(win) {
  const m = G.mission; if (!m || G.bot) return;
  const k = G.kills || 0, sup = G.supKills || 0;
  const row = { missao: m.id, venceu: !!win, segundos: Math.round(G.time), abates: k, voce: k - sup - (G.botKills || 0), apoio: sup,
    apoioPct: k ? Math.round(sup / k * 100) : 0, base: Math.round(baseIntegrity() * 100), vida: player ? Math.round(player.hp / player.maxHp * 100) : 0,
    perdas: vehicles.filter(v => !v.alive).length, apoioAcionado: Object.keys(G.supOn || {}).join(',') || '-', dificuldade: diffName() };
  const H = store.get('ch_balance') || []; H.push(row); store.set('ch_balance', H.slice(-100)); console.log('[equilíbrio]', row);
}
function endMission(win) {
  if (NET.on) netEnd(win);
  if (!NET.on) { logBalance(win); G.lastWin = !!win; updateSkillProfile(); commanderLearn(!win); }
  G.state = 'result'; G.bannerFail = false; beamOff(); wearSave();
  document.exitPointerLock && document.exitPointerLock();
  $('hud').classList.add('hidden'); hideBanner();
  const m = G.mission;
  const acc = G.shots ? Math.round(G.hits / G.shots * 100) : 0;
  const integ = Math.round(baseIntegrity() * 100);
  let tierRes = null; try { if (!NET.on) tierRes = tierFinish(m, win); } catch (err) { console.error('[notas]', err); }
  let text = '';
  if (m.arcade) {
    const best = store.get('ch_arcade', 0);
    if (G.score > best) store.set('ch_arcade', G.score);
    $('resTitle').textContent = 'Fim de jogo';
    text = G.failReason || '';
  } else if (win) {
    prog.done[m.id] = true; store.set('ch_prog', prog);
    $('resTitle').textContent = 'Missão cumprida';
    const LL = campList(m), idx = LL.indexOf(m);
    text = idx === LL.length - 1 ? 'A campanha tutorial da Serra do Espinhaço terminou. As próximas regiões estão em produção.' : 'O comando registrou o seu desempenho. Próxima missão liberada.';
  } else { $('resTitle').textContent = 'Missão fracassada'; text = G.failReason || ''; }
  $('resText').textContent = text;
  const NM = { turret: 'Torreta', tank: 'Tanque', heavy: 'Mamute', heli: 'Helicóptero', aadrone: 'Torre antidrone', hover: 'Aerodeslizador', jet: 'Caça', drone: 'Drone', saucer: 'Disco', corisco: 'Buggy Corisco', bigfoot: 'Bigfoot' };
  const aiRows = Object.entries(G.ai || {}).map(([k, a]) => ['IA ' + (NM[k] || k), a.kills + ' abates · ' + (a.shots ? Math.round(Math.min(1, a.hits / a.shots) * 100) : 0) + '% precisão']);
  const rows = [['Tempo', fmtTime(G.time)], ['Abates', G.kills], ['Precisão (você)', acc + '%'], ...aiRows, ['Integridade da base', integ + '%'], ['Pontos', G.score]];
  if (m.arcade) rows.splice(1, 0, ['Onda alcançada', G.wave]);
  if (tierRes) rows.push(...tierRes.rows);
  $('resultStats').innerHTML = rows.map(r => `<span>${r[0]}</span><b>${r[1]}</b>`).join('');
  const LN = m.arcade ? [] : campList(m), idx = LN.indexOf(m);
  $('btnNext').classList.toggle('hidden', NET.on || !(win && idx >= 0 && idx < LN.length - 1));
  $('btnRetry').classList.toggle('hidden', NET.on); $('btnResMenu').textContent = NET.on ? 'Voltar para a sala' : 'Menu principal';
  if (NET.on) { $('resTitle').textContent = NET.modo === 'coop' ? (win ? 'Missão cumprida' : 'Missão fracassada') : win ? 'Vitória' : 'Derrota'; $('resText').textContent = win ? (NET.modo === 'coop' ? 'Trabalho em equipe registrado pelo comando.' : 'A base inimiga caiu.') : G.failReason || 'A sua base caiu.';
    for (const [n, k] of Object.entries((NET.pend && NET.pend.pl) || NET.placar || {}).slice(0, 4)) { const a = document.createElement('span'), c = document.createElement('b'); a.textContent = Rede.limpo(n, 16); c.textContent = (+k || 0) + ' abates'; $('resultStats').append(a, c); } NET.pend = null; }
  showScreen('sResult');
}
function fmtTime(t) { const s = Math.floor(t); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }

// ============================================================ HUD
const radioBox = $('radio');
function radio(txt) {
  if (NET.fwd && NET.host) for (const r of NET.rost) if (!r.ai && r.id && r.id !== Rede.R.eu && r.eq === 'A') Rede.manda({ k: 'rd', txt }, false, r.id); // avisos da missão valem para a equipe toda
  const d = document.createElement('div'); d.textContent = txt; radioBox.appendChild(d);
  while (radioBox.children.length > 3) radioBox.removeChild(radioBox.firstChild);
  setTimeout(() => { d.style.opacity = '0'; setTimeout(() => d.remove(), 1000); }, 5000);
}
let hintTimer = 0;
function showHint(t) { const h = $('hint'); h.textContent = t; h.style.display = 'block'; clearTimeout(hintTimer); hintTimer = setTimeout(() => h.style.display = 'none', 8000); }
function showBanner(t) { const b = $('banner'); b.textContent = t; b.style.display = 'block'; }
function hideBanner() { $('banner').style.display = 'none'; $('hint').style.display = 'none'; }
let hitT = 0;
function hitMarker() { sfx('tick', .7); $('cross').classList.add('hit'); clearTimeout(hitT); hitT = setTimeout(() => $('cross').classList.remove('hit'), 90); }
// marcadores de inimigos: todo contato que o radar vê ganha um quadrado tracejado na tela; ele cresce conforme
// o inimigo se aproxima (12 px a 2 km → 52 px colado) e fica cheio quando entra no alcance da arma atual.
const emkBox = document.createElement('div'); emkBox.id = 'emk'; document.body.appendChild(emkBox);
const emkPool = [];
function updEnemyMarks(v) {
  let n = 0;
  if (G.state === 'play' && !G.ended && v && v.alive) {
    // radar destruído: só o que está à vista (600 m) continua marcado
    const reach = playerReach(v), W2 = innerWidth / 2, H2 = innerHeight / 2, lim = RADAR_RANGE;
    if (G.radarDown) { for (const el of emkPool) el.style.display = 'none'; return; } // sem radar: nenhum quadrado, só o olho
    for (const e of enemies) {
      if (!e.alive || e.dying) continue;
      const d = e.pos.distanceTo(v.pos); if (d > lim && e !== G.sel) continue;
      if (JAM.on && mxJamHide(e, d)) continue;
      _a.copy(e.pos).project(camera); if (_a.z >= 1 || Math.abs(_a.x) > 1 || Math.abs(_a.y) > 1) continue;
      let el = emkPool[n]; if (!el) { el = document.createElement('div'); emkBox.appendChild(el); emkPool.push(el); }
      n++;
      // tamanho: cresce com a proximidade (12 px a 2 km → 52 px perto) e nunca fica menor que o próprio inimigo na tela
      const pxR = (e.radius || 3) / (Math.max(1, e.pos.distanceTo(camera.position)) * Math.tan(camera.fov * DEG / 2)) * H2;
      const sz = Math.round(Math.min(260, Math.max(12 + 40 * (1 - Math.sqrt(d / RADAR_RANGE)), pxR * 2.6)));
      // marrom = detectado; vermelho = dentro do alcance de travar míssil (1,1 km) ou, sem míssil, da arma principal
      const w1 = v.def.weapons[1], hot = w1 && w1.kind === 'missile' ? e.pos.distanceTo(camera.position) <= LOCK_RANGE : d <= reach;
      const cls = 'emk' + (e === G.sel ? ' sel' : e.kind === 'power' ? ' pw' : hot ? ' hot' : '') + (d <= reach ? ' in' : '');
      if (el.className !== cls) el.className = cls;
      if (el._sz !== sz) { el._sz = sz; el.style.width = el.style.height = sz + 'px'; }
      el.style.transform = `translate(${((_a.x + 1) * W2 - sz / 2).toFixed(1)}px,${((1 - _a.y) * H2 - sz / 2).toFixed(1)}px)`;
      if (el.style.display !== 'block') el.style.display = 'block';
    }
  }
  for (let i = n; i < emkPool.length; i++) if (emkPool[i].style.display !== 'none') emkPool[i].style.display = 'none';
}
let hudT = 0;
const radarCv = $('radar'), rctx = radarCv.getContext('2d');
function updateHud(dt) {
  const v = player;
  $('dmg').style.opacity = G.dmgFlash.toFixed(2); G.dmgFlash = Math.max(0, G.dmgFlash - dt * 1.5);
  // trava: tracejada = candidato; dourada = travando (segurando o botão direito); vermelha cheia = travado
  const lk = $('lock');
  const scr = (p, el) => { _a.copy(p).project(camera); if (_a.z >= 1 || Math.abs(_a.x) > 1.2 || Math.abs(_a.y) > 1.2) { el.style.display = 'none'; return false; } el.style.display = 'block'; el.style.left = ((_a.x + 1) / 2 * innerWidth) + 'px'; el.style.top = ((1 - _a.y) / 2 * innerHeight) + 'px'; return true; };
  if (G.lock && v && v.alive && G.lock.alive) {
    if (scr(G.lock.pos, lk)) {
      lk.className = G.locked ? '' : G.holding ? 'prog' : 'soft';
      $('lockTxt').textContent = G.locked ? 'TRAVADO · solte para disparar' : G.holding ? 'TRAVANDO ' + Math.round(Math.min(1, G.lockP / .6) * 100) + '%' : G.lock.def.name + ' ' + Math.round(G.lock.pos.distanceTo(v.pos)) + ' m';
    }
  } else lk.style.display = 'none';
  updEnemyMarks(v);
  // mira sob o cursor (modo cursor) ou no centro (modo travado)
  { const cm = cursorMode() && !document.pointerLockElement && G.state === 'play' && !G.paused;
    const cx = cm ? mouse.x + 'px' : '50%', cy = cm ? mouse.y + 'px' : '50%';
    const cr = $('cross'); cr.style.left = cx; cr.style.top = cy;
    const an = $('aimNote'); an.style.left = cx; an.style.top = cm ? (mouse.y + 34) + 'px' : 'calc(50% + 34px)';
  }
  if ((G.vpT = (G.vpT || 0) + 1) % 15 === 0) renderVehPanel();
  // vida do inimigo sob a mira (ou travado)
  { let hb = $('tgtHp');
    if (!hb) { hb = document.createElement('div'); hb.id = 'tgtHp'; hb.style.cssText = 'position:fixed;transform:translate(-50%,-100%);pointer-events:none;font:600 11px system-ui;color:#e8fff0;text-shadow:0 1px 2px #000;text-align:center;z-index:5;display:none';
      hb.innerHTML = '<div id="tgtHpN"></div><div style="width:90px;height:5px;background:#0008;border:1px solid #fff5;margin-top:2px"><div id="tgtHpB" style="height:100%;background:#6f6;width:100%"></div></div>'; document.body.appendChild(hb); }
    const te = (G.lock && G.lock.alive && !G.lock.dying) ? G.lock : G.sel && G.sel.alive && !G.sel.dying ? G.sel : (G.aimEnemy && G.aimEnemy.alive && !G.aimEnemy.dying ? G.aimEnemy : null);
    if (te && te.hostile && G.state === 'play') {
      const cm = cursorMode() && !document.pointerLockElement && !G.paused;
      hb.style.left = cm ? mouse.x + 'px' : '50%'; hb.style.top = cm ? (mouse.y - 22) + 'px' : 'calc(50% - 22px)';
      const f = clamp(te.hp / te.maxHp, 0, 1);
      $('tgtHpN').textContent = te.def.name + ' · ' + Math.ceil(f * 100) + '%';
      const bar = $('tgtHpB'); bar.style.width = (f * 100) + '%'; bar.style.background = f > .5 ? '#6f6' : f > .25 ? '#fc4' : '#f54';
      hb.style.display = 'block';
    } else hb.style.display = 'none';
  }
  // cruz da arma (para onde ela aponta agora) e losango de antecipação
  const gm = $('gunMark'), ld = $('leadMark'), note = $('aimNote');
  let msg = '', bad = false;
  if (v && v.alive && v.gunDir && v.gunDir.lengthSq() > .5) {
    const from = _e.copy(v.pos); from.y += v.def.cam.pivot * .6;
    const dist = Math.max(30, G.aimPoint.distanceTo(from));
    const off = _g.copy(G.aimPoint).sub(from).normalize().angleTo(v.gunDir);
    const blocked = (v.cls === 'heli' && !v.gunOK) || (v.cls === 'turret' && v.overT > 0);
    if (off > 1.2 * DEG || blocked) { scr(_f.copy(from).addScaledVector(v.gunDir, dist), gm); gm.className = blocked ? 'bad' : ''; }
    else gm.style.display = 'none';
    if (v.cls === 'heli' && !v.gunOK) { msg = 'FORA DO ÂNGULO · o nariz está virando'; bad = true; }
    if (v.cls === 'turret' && v.overT > 0) { msg = 'SUPERAQUECIDO ' + v.overT.toFixed(1) + ' s'; bad = true; }
    else if (v.cls === 'turret' && v.heat > AA.heatMax * .6) msg = 'CANHÃO QUENTE ' + Math.round(v.heat / AA.heatMax * 100) + '%';
  } else gm.style.display = 'none';
  if (G.leadT && G.leadT.alive && v && v.alive) scr(G.leadPt, ld); else ld.style.display = 'none';
  if (v && v.cls === 'heli' && v.alive && G.altFlash > 0 && !msg) { msg = 'ALTITUDE ALVO ' + Math.round(v.altT) + ' m' + (v.altT <= HELI.minAgl + .1 ? ' (mínima)' : v.altT >= HELI.maxAgl - .1 ? ' (máxima)' : ''); }
  if (v && v.alive && AIR_SHAPE[v.kind] && AIR_SHAPE[v.kind].rotor && (v.rotorHp ?? 1) < 1) { const nb = v.bladeCut ? v.bladeCut.filter(f => f < 1).length : 0;
    msg = v.rotorDead ? 'HÉLICE DESTRUÍDA · o helicóptero não voa mais' : 'HÉLICE DANIFICADA · ' + Math.round(v.rotorHp * 100) + '%' + (nb ? ' · ' + nb + (nb > 1 ? ' PÁS QUEBRADAS' : ' PÁ QUEBRADA') + ' — POUSE' : ''); bad = true; }
  if (G.altFlash > 0) G.altFlash -= dt;
  if (G.rearm && !msg) { const k = G.supplyK || [1, 1];
    msg = (k[1] > 0 ? 'REARMANDO' : 'SEM MUNIÇÃO NA BASE') + ' · ' + (k[0] > 0 ? 'ABASTECENDO ' + Math.round((v.fuel ?? 1) * 100) + '%' : 'SEM COMBUSTÍVEL NA BASE') + ' · REPARO ' + Math.round(v.hp / v.maxHp * 100) + '%'; }
  if (G.autoAim && G.autoTgt && !msg) msg = 'MIRA AUTOMÁTICA · ' + G.autoTgt.def.name;
  if (G.zoom > 1 && !msg) msg = 'ZOOM ' + G.zoom + '×';
  note.textContent = msg; note.className = bad ? 'bad' : '';
  if (v && v.hp < v.maxHp * .25 && v.alive) { G.alarmT -= dt; if (G.alarmT <= 0) { sfx('alarm', .6); G.alarmT = 1.2; } }
  hudT -= dt; if (hudT > 0) return; hudT = .1;
  if (!v) return;
  $('vehName').textContent = v.def.name;
  $('hpBar').style.width = (v.hp / v.maxHp * 100).toFixed(1) + '%';
  $('hpBar').style.background = v.hp < v.maxHp * .3 ? 'var(--warn)' : '';
  $('baseBar').style.width = (baseIntegrity() * 100).toFixed(1) + '%';
  $('hpLbl').textContent = 'Blindagem ' + Math.ceil(v.hp / v.maxHp * 100) + '%'; $('baseLbl').textContent = 'Integridade da base ' + Math.round(baseIntegrity() * 100) + '%';
  const W = v.def.weapons; const off0 = v.wOff && v.wOff[0];
  const wtxt = i => { const w = W[i]; return w.ammo === undefined ? '∞' : w.kind === 'tractor' ? Math.round(v.ammo[i]) + '%' : v.ammo[i] + '/' + w.ammo; };
  $('w1').innerHTML = `<span>${W[0].name}${W[0].kind === 'bolt' ? ' · nv ' + raioLvl() + ' (' + (raioLvl() + 1) + ' braços)' : ''}</span><b>${off0 ? '<span style="color:#ff6a5a">DESTRUÍDA</span>' : wtxt(0)}</b>`;
  $('w2').innerHTML = `<span>${W[1].name}</span><b>${v.wOff && v.wOff[1] ? '<span style="color:#ff6a5a">DESTRUÍDO</span>' : wtxt(1)}</b>`;
  { const w3 = $('w3'); w3.style.display = W[2] ? '' : 'none'; if (W[2]) w3.innerHTML = `<span>${W[2].name}</span><b>${wtxt(2)}</b>`; }
  const extra = G.mode === 'arcade' ? `Onda ${G.wave} · ${G.score} pts` : fmtTime(G.time) + ' · ' + G.score + ' pts';
  $('spd').innerHTML = `<span>${v.fuel !== undefined ? '<b style="color:' + (v.fuel < .2 ? '#ff6a5a' : '#ffd27a') + '">⛽ ' + Math.round(v.fuel * 100) + '%</b> · ' : ''}${v.cls === 'heli' ? 'Alt ' + Math.round(v.pos.y - heliGround(v) + 2) + ' m · alvo ' + Math.round((v.altT ?? 0)) + ' m' : v.cls === 'tank' ? Math.round(Math.abs(v.speed) * 3.6) + ' km/h' + (v.pax && RESC.on ? ' · passageiros ' + v.pax.length + '/6' : '') : ''}${v.load && v.load.length ? ` · <b style="color:${cargoFill(v) >= .75 && v.kind === 'saucer' ? '#ffb04a' : '#9dffc0'}">carga ${v.load.length} (${v.kind === 'saucer' ? loadV(v) + '/' + BEAM.slots + ' vagas, ' : ''}${tons(loadW(v))}/${CARRY[v.kind].cap} t)</b>` : ''}${v.rapid > 0 ? ' · cadência dupla' : ''}</span><b>${extra}</b>`;
  const ol = $('objList');
  ol.innerHTML = '';
  for (const o of objectives) {
    const li = document.createElement('li');
    let t = o.label;
    if (o.type === 'kill') t += ` (${Math.min(o.prog, o.n)}/${o.n})`;
    if (o.type === 'reach') t += ` (${o.idx}/${o.pts.length})`;
    if (o.type === 'protect') { const ig = baseIntegrity(); t += ` · ${Math.round(ig * 100)}%`; if (ig < o.min + .15) li.className = 'bad'; }
    if (o.type === 'portao') { t += ` · ${o.prog}%`; if (o.prog < 35) li.className = 'bad'; }
    if (o.type === 'zona') t += ` (${o.prog}/${o.n} s)`;
    if (o.type === 'baterias') t += ` (${Math.floor(o.prog / 100)}/2)` + (!o.done && o.prog >= 100 ? ` · a outra em ${o.prog % 100} s` : '');
    if (o.type === 'baseB') t += ` · ${Math.round(baseBIntegrity() * 100)}%`;
    if (o.type === 'aliancas') t += ' · ' + TEAM.ids.filter(x => x !== 'A').map(x => x + ' ' + Math.round(teamIntegrity(x) * 100) + '%' + (hostile('A', x) ? '' : ' 🤝')).join(' · ');
    if (o.type === 'waves' && !G.mission.arcade) t += ` (${Math.min(waveIdx, G.mission.waves.length)}/${G.mission.waves.length})`;
    if (o.type === 'rescue') { t += ` (${RESC.saved}/${o.n})` + (RESC.lost ? ` · ${RESC.lost} perdido${RESC.lost > 1 ? 's' : ''}` : '') + (RESC.on && RESC.timeLeft > 0 && !o.done ? ` · ${Math.floor(RESC.timeLeft / 60)}:${String(Math.floor(RESC.timeLeft % 60)).padStart(2, '0')}` : ''); if (RESC.on && RESC.total - RESC.lost < o.n + 2) li.className = 'bad'; }
    if (o.type === 'supply') t += ` (${RESC.crates}/${o.n})`;
    if (o.type === 'cargo') t += ` (${Math.min(CARGO.got[o.what] || 0, o.n)}/${o.n})`;
    if (o.type === 'people') t += ` (${CARGO.people}/${o.n})` + (CARGO.lost ? ` · ${CARGO.lost} perdido${CARGO.lost > 1 ? 's' : ''}` : '');
    if (o.type === 'drop' || o.type === 'abduct') t += ` (${Math.min(o.prog, o.n)}/${o.n})` + (o.type === 'drop' && TRIAL.stars ? ' · ' + TRIAL.stars + '★' : '');
    if (o.type === 'reach' && o.trial && TRIAL.t0 != null && !o.done) t += ' · ' + fmtT(G.time - TRIAL.t0);
    t += mxObjText(o, li);
    if (o.done) li.className = 'done';
    li.textContent = (o.done ? '✓ ' : '› ') + t; ol.appendChild(li);
  }
  if (performance.now() - (G.vpT || 0) > 400) { G.vpT = performance.now(); placeVehPanel(); } // painel de veículos logo abaixo dos objetivos (que crescem)
  // troca de veículo
  const tip = $('tip');
  if (vehicles.length > 1) {
    const near = vehicles.find(o => o !== v && o.alive && o.pos.distanceTo(v.pos) < ((v.cls === 'turret' || o.cls === 'turret') ? 60 : 22));
    const nt = netTip(); if (nt) { tip.textContent = nt; tip.style.display = 'block'; } else if (near && !NET.on) { tip.textContent = 'F: assumir ' + near.def.name; tip.style.display = 'block'; } else tip.style.display = 'none';
  } else tip.style.display = 'none';
  drawRadar();
}
// ---------- aviso de aproximação: faixa de 180 m antes do alcance de tiro
// cada inimigo que entra na faixa dá um bipe suave; ao chegar a 5, 10, 15… inimigos na faixa/alcance, alerta maior
const WARN_M = 180;
function playerReach(v) { const w0 = v.def.weapons[0]; if (w0.kind === 'bolt') return raioRange(w0); return w0.range || Math.min(500, (w0.speed || 400) * .85); }
function approachAlerts(dt) {
  const v = player; if (!v || !v.alive || G.state !== 'play') return;
  const reach = Math.min(playerReach(v), 1600), lim = reach + WARN_M; let n = 0; // Mamute alcança 3,2 km: o aviso de chegada continua a 1,6 km
  G.beepT = Math.max(0, (G.beepT || 0) - dt);
  for (const e of enemies) {
    if (!e.alive || e.dying || !e.hostile || e.lane) continue; // MOBA: os robôs da pista chegam o tempo todo; não disparam o aviso de onda
    const d = Math.hypot(e.pos.x - v.pos.x, e.pos.z - v.pos.z);
    if (d < lim) { n++; if (!e.warned) { e.warned = true; if (G.beepT <= 0) { sfx('beep', .12); G.beepT = .3; } } }
  }
  const step = Math.floor(n / 5) * 5;
  if (step >= 5 && step > (G.warnStep || 0)) { sfx('alarm', Math.min(1, .3 + step / 40)); radio('⚠ ' + step + '+ inimigos chegando ao alcance de tiro!'); G.warnStep = step; }
  else if (n < (G.warnStep || 0) - 5) G.warnStep = step; // só rearma depois de cair bem abaixo (sem repetir o mesmo alerta)
}
const _rr0 = V3(), _rr1 = V3();
function drawRadar() {
  // Radar fiel: escala em raiz quadrada (perto = mais detalhe), anéis com a distância real, anel amarelo = alcance
  // de tiro do veículo atual. Inimigo dentro do alcance = cheio; fora = vazado; além do radar = seta na borda.
  const v = player, c = rctx, W = radarCv.width, K = W / 120, R = W / 2 - 4 * K, range = RADAR_RANGE;
  const reach = playerReach(v);
  // radar destruído: a tela do minimapa MORRE e fica totalmente parada (sem girar, sem varredura, sem contatos,
  // sem prédios); a única orientação do jogador passa a ser o que ele vê na tela
  { const rb0 = buildings.find(b => b.name === 'Radar' && tmB(b) === 'A'), down = (!!rb0 && !rb0.alive) || !!(player && player.radarOff);
    if (down) {
      if (!G.radarDownMsg) { G.radarDownMsg = true; radio('Radar destruído! Minimapa apagado: oriente-se pelo que vê.'); sfx('alarm', .6); }
      G.radarDown = true;
      if (G.radarFrozen) return; G.radarFrozen = true;
      c.clearRect(0, 0, W, W); c.save(); c.translate(W / 2, W / 2);
      c.fillStyle = 'rgba(6,10,8,.85)'; c.beginPath(); c.arc(0, 0, R, 0, TAU); c.fill();
      for (const m of [200, 500, 1000, 2000]) { c.strokeStyle = 'rgba(168,255,207,.08)'; c.lineWidth = 1.5 * K; c.beginPath(); c.arc(0, 0, sc0(m), 0, TAU); c.stroke(); }
      c.strokeStyle = 'rgba(255,70,60,.9)'; c.lineWidth = 4 * K; c.lineCap = 'round'; const q = R * .55;
      c.beginPath(); c.moveTo(-q, -q); c.lineTo(q, q); c.moveTo(q, -q); c.lineTo(-q, q); c.stroke(); c.lineCap = 'butt';
      c.fillStyle = 'rgba(255,90,80,.95)'; c.font = 'bold ' + (9 * K) + 'px system-ui'; c.textAlign = 'center'; c.fillText('RADAR OFFLINE', 0, R * .82);
      c.restore(); return;
    }
    G.radarFrozen = false; G.radarDown = false; G.radarDownMsg = false;
    function sc0(d) { return R * Math.sqrt(Math.min(d, range) / range); } }
  const sc = d => R * Math.sqrt(Math.min(d, range) / range);
  c.clearRect(0, 0, W, W);
  c.save(); c.translate(W / 2, W / 2);
  c.font = (8 * K) + 'px system-ui'; c.textAlign = 'center';
  for (const m of [200, 500, 1000, 2000]) { c.strokeStyle = 'rgba(168,255,207,.22)'; c.lineWidth = 1.5 * K; c.beginPath(); c.arc(0, 0, sc(m), 0, TAU); c.stroke(); c.fillStyle = 'rgba(168,255,207,.55)'; c.fillText(m >= 1000 ? '1 km' : m, 0, -sc(m) + 8 * K); }
  { const r0 = sc(reach), r1 = sc(reach + WARN_M); c.fillStyle = 'rgba(255,170,60,.10)'; c.beginPath(); c.arc(0, 0, r1, 0, TAU); c.arc(0, 0, r0, 0, TAU, true); c.fill(); }
  c.strokeStyle = 'rgba(255,214,107,.7)'; c.setLineDash([4 * K, 3 * K]); c.lineWidth = 1.5 * K; c.beginPath(); c.arc(0, 0, sc(reach), 0, TAU); c.stroke(); c.setLineDash([]);
  // cone de visão da câmera
  const hf = Math.atan(Math.tan(camera.fov * DEG / 2) * camera.aspect);
  c.fillStyle = 'rgba(168,255,207,.07)'; c.beginPath(); c.moveTo(0, 0); c.arc(0, 0, R, -Math.PI / 2 - hf, -Math.PI / 2 + hf); c.fill();
  const yaw = v.aimYaw;
  const toR = (p) => {
    const dx = p.x - v.pos.x, dz = p.z - v.pos.z, d = Math.hypot(dx, dz) || 1;
    const fx = dx * Math.sin(yaw) + dz * Math.cos(yaw), rx = -(dx * Math.cos(yaw) - dz * Math.sin(yaw));
    const r = sc(d); return [rx / d * r, -fx / d * r, d];
  };
  if (LANE.on && LANE.pts.length) { // MOBA: as pistas como faixas contínuas, cada uma na sua cor (o anel de alcance é que é tracejado) e o local da base inimiga (B)
    c.lineCap = c.lineJoin = 'round'; for (const pa of LANE.paths) { c.beginPath(); for (let i = 0; i < pa.pts.length; i += 4) { const [x, y] = toR(pa.pts[i]); if (i) c.lineTo(x, y); else c.moveTo(x, y); }
      c.strokeStyle = pa.hex; c.globalAlpha = .25; c.lineWidth = 7 * K; c.stroke(); c.globalAlpha = .9; c.lineWidth = 1.6 * K; c.stroke(); } c.globalAlpha = 1; c.lineCap = 'butt'; c.lineJoin = 'miter';
    for (const T of XBASES) { if (!T.on) continue; const [bx, by] = toR(T), ally = !hostile('A', T.team); // cada base da IA: anel e letra na cor da equipe (aliada: anel duplo)
      c.strokeStyle = TEAM.on ? TEAM.hex[T.team] : 'rgba(255,70,50,.95)'; c.lineWidth = 2 * K; c.beginPath(); c.arc(bx, by, 6 * K, 0, TAU); c.stroke();
      if (ally) { c.beginPath(); c.arc(bx, by, 9 * K, 0, TAU); c.stroke(); }
      c.fillStyle = TEAM.on ? TEAM.hex[T.team] : 'rgba(255,110,90,1)'; c.fillText(T.team, bx, by + 3 * K); }
    c.fillStyle = '#5fe8ff'; for (const u of LW.allies) if (u.alive) { const [x, y] = toR(u.pos); c.beginPath(); c.arc(x, y, 1.8 * K, 0, TAU); c.fill(); } }
  for (const b of buildings) { const [x, y] = toR(b.pos); const s = Math.max(3 * K, sc(b.radius + Math.hypot(b.pos.x - v.pos.x, b.pos.z - v.pos.z)) - sc(Math.hypot(b.pos.x - v.pos.x, b.pos.z - v.pos.z))); c.fillStyle = b.alive ? (tmB(b) === 'A' ? 'rgba(255,210,122,.8)' : TEAM.on ? TEAM.hex[tmB(b)] : 'rgba(255,84,64,.9)') : '#554'; c.fillRect(x - s / 2, y - s / 2, s, s); }
  for (const o of vehicles) if (o !== v && o.alive && (o.team || 'A') === 'A') { const [x, y] = toR(o.pos); c.strokeStyle = '#a8ffcf'; c.lineWidth = 1.5 * K; c.strokeRect(x - 4 * K, y - 4 * K, 8 * K, 8 * K); }
  if (RESC.on && RESC.zone) { // resgate: anel verde no heliponto e um ponto verde por civil esperando
    const [zx, zy] = toR(RESC.zone); c.strokeStyle = '#4dff8a'; c.lineWidth = 2 * K; c.beginPath(); c.arc(zx, zy, 6 * K, 0, TAU); c.stroke();
    c.fillStyle = '#4dff8a'; for (const u of INF.units) if (u.role === 'civil' && u.civ && u.civ.st === 'wait') { const [x, y] = toR(u.m.position); c.beginPath(); c.arc(x, y, 2.6 * K, 0, TAU); c.fill(); } }
  if (CARGO.zones.length) { // carga: anel de entrega verde e cada carga (cor pelo tipo; a que está sendo levada fica menor)
    for (const q of CARGO.zones) { const [zx, zy] = toR(q); c.strokeStyle = '#4dff8a'; c.lineWidth = 2 * K; c.beginPath(); c.arc(zx, zy, 6 * K, 0, TAU); c.stroke(); }
    for (const o of CARGO.items) { if (!o.alive) continue; const [x, y] = toR(o), q = (o.carriedBy ? 1.8 : 2.8) * K; c.fillStyle = o.cargo === 'capsula' ? '#5dff9a' : o.cargo === 'caixapreta' ? ((G.time * 2) % 1 < .6 ? '#ff5a3a' : '#7a2a1a') : o.res ? RES_INFO[o.res].cor : '#e8d27a'; c.fillRect(x - q, y - q, 2 * q, 2 * q); } }
  if (TRIAL.on) for (const t of TRIAL.targets) { if (t.done) continue; const [x, y] = toR(t); c.strokeStyle = '#ff5a3a'; c.lineWidth = 2 * K; c.beginPath(); c.arc(x, y, 4 * K, 0, TAU); c.stroke(); c.beginPath(); c.arc(x, y, 1.5 * K, 0, TAU); c.stroke(); }
  // rampas de salto: setinha amarela apontando para onde se pula
  for (const r of RAMPS) if (r.alive) { const [x0, y0] = toR(_rr0.set(r.sx, 0, r.sz)), [x1, y1] = toR(_rr1.set(r.sx + r.fx * r.L, 0, r.sz + r.fz * r.L));
    let dx = x1 - x0, dy = y1 - y0; const l = Math.hypot(dx, dy) || 1, s = 5 * K; dx = dx / l * s; dy = dy / l * s; const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    c.fillStyle = '#e8b21c'; c.strokeStyle = 'rgba(0,0,0,.6)'; c.lineWidth = K; c.beginPath(); c.moveTo(cx + dx, cy + dy); c.lineTo(cx - dx - dy * .75, cy - dy + dx * .75); c.lineTo(cx - dx + dy * .75, cy - dy - dx * .75); c.closePath(); c.fill(); c.stroke(); }
  mxRadar(c, toR, K, R);
  // prédio do Radar destruído: o minimapa perde os inimigos (fica com estática e um X)
  const radarDown = false; // (radar destruído já saiu lá em cima, com a tela parada)
  if (radarDown) {
    for (let k = 0; k < 140; k++) { const a = Math.random() * TAU, r = Math.sqrt(Math.random()) * R; c.fillStyle = `rgba(168,255,207,${Math.random() * .25})`; c.fillRect(Math.cos(a) * r, Math.sin(a) * r, 2 * K, 2 * K); }
    c.strokeStyle = 'rgba(255,70,60,.9)'; c.lineWidth = 4 * K; c.lineCap = 'round'; const q = R * .55;
    c.beginPath(); c.moveTo(-q, -q); c.lineTo(q, q); c.moveTo(q, -q); c.lineTo(-q, q); c.stroke(); c.lineCap = 'butt';
    c.fillStyle = 'rgba(255,90,80,.95)'; c.font = 'bold ' + (9 * K) + 'px system-ui'; c.fillText('RADAR OFFLINE', 0, R * .82);
  }
  for (const e of enemies) {
    if (radarDown) break;
    if (!e.alive || e.dying) continue;
    const [x, y, d] = toR(e.pos);
    if (JAM.on && mxJamHide(e, e.pos.distanceTo(v.pos))) continue; // torres de interferência: só o que está perto
    const col = e.kind === 'power' ? '#7fd0ff' : e.kind === 'drone' ? '#ffa040' : TEAM.on && (e.lane || e.team) ? TEAM.hex[tmE(e)] : '#ff5a4a';
    if (d > range) { const a = Math.atan2(y, x); c.fillStyle = col; c.beginPath(); c.moveTo(Math.cos(a) * (R + 3 * K), Math.sin(a) * (R + 3 * K)); c.lineTo(Math.cos(a + .08) * (R - 5 * K), Math.sin(a + .08) * (R - 5 * K)); c.lineTo(Math.cos(a - .08) * (R - 5 * K), Math.sin(a - .08) * (R - 5 * K)); c.fill(); continue; }
    const inR = d <= reach, s = K * (e.kind === 'dropship' ? 8 : e.kind === 'bomber' ? 6 : e.kind === 'drone' ? 3 : 4.5);
    c.fillStyle = col; c.strokeStyle = col; c.lineWidth = 1.5 * K; c.beginPath();
    if (e.def.air && e.kind !== 'drone') { c.moveTo(x, y - s); c.lineTo(x + s * .8, y + s * .7); c.lineTo(x - s * .8, y + s * .7); c.closePath(); } else c.arc(x, y, s, 0, TAU);
    if (inR) c.fill(); else c.stroke();
    if (e === G.lock || e === G.aimEnemy) { c.strokeStyle = '#fff'; c.beginPath(); c.arc(x, y, s + 3 * K, 0, TAU); c.stroke(); }
  }
  if (ringMesh) { const [x, y] = toR(ringMesh.position); c.strokeStyle = '#ffe36a'; c.lineWidth = 2 * K; c.beginPath(); c.arc(x, y, 6 * K, 0, TAU); c.stroke(); }
  c.fillStyle = '#e8fff2'; c.beginPath(); c.moveTo(0, -7 * K); c.lineTo(5 * K, 6 * K); c.lineTo(-5 * K, 6 * K); c.fill();
  c.restore();
}

// ============================================================ editor de gráficos (lil-gui)
let gfxOpen = false;
const gui = new GUI({ title: 'Editor de gráficos e iluminação', width: 330 });
gui.hide();
function applyPreset(name, fromMission = false) {
  const keep = {}; for (const k of KEEP_KEYS) keep[k] = S[k];
  Object.assign(S, DEFAULT_GFX, PRESETS[name] || {}, keep, { preset: name });
  applyGfx(); refreshGui();
}
function refreshGui() { gui.controllersRecursive().forEach(c => c.updateDisplay()); }
const SHADOW_TYPES = { 'Básico (serrilhado)': THREE.BasicShadowMap, 'PCF (raio ajustável)': THREE.PCFShadowMap, 'PCF suave': THREE.PCFSoftShadowMap, 'VSM (bem difuso)': THREE.VSMShadowMap };
const TONE = { 'ACES': THREE.ACESFilmicToneMapping, 'AgX': THREE.AgXToneMapping, 'Neutro': THREE.NeutralToneMapping, 'Reinhard': THREE.ReinhardToneMapping, 'Nenhum': THREE.NoToneMapping };
let lastRes = -1;
function resetShadowMap(light) { if (light.shadow.map) { light.shadow.map.dispose(); light.shadow.map = null; } }
function applyGfx() {
  ambient.color.set(S.baseColor); ambient.intensity = S.baseInt;
  hemi.color.set(S.skyLight); hemi.groundColor.set(S.groundLight); hemi.intensity = S.hemiInt;
  sun.color.set(S.sunColor); sun.intensity = S.sunInt;
  sunDir.set(Math.cos(S.sunEl * DEG) * Math.sin(S.sunAz * DEG), Math.sin(S.sunEl * DEG), Math.cos(S.sunEl * DEG) * Math.cos(S.sunAz * DEG));
  sun.castShadow = S.shadows; sun.shadow.autoUpdate = false; sun.shadow.needsUpdate = true;
  const type = SHADOW_TYPES[S.shadowType] ?? THREE.PCFSoftShadowMap;
  if (renderer.shadowMap.type !== type) {
    renderer.shadowMap.type = type; resetShadowMap(sun); resetShadowMap(spot);
    scene.traverse(o => { if (o.material) [].concat(o.material).forEach(m => m.needsUpdate = true); });
  }
  const res = +S.shadowRes;
  if (sun.shadow.mapSize.x !== res) { sun.shadow.mapSize.set(res, res); resetShadowMap(sun); }
  sun.shadow.radius = S.shadowRadius; sun.shadow.blurSamples = 16;
  sun.shadow.intensity = S.shadowStrength;
  sun.shadow.bias = S.shadowBias; sun.shadow.normalBias = S.shadowNormalBias;
  const c = sun.shadow.camera; c.left = c.bottom = -S.shadowRange; c.right = c.top = S.shadowRange; c.updateProjectionMatrix();
  skyMat.uniforms.top.value.set(S.skyTop); skyMat.uniforms.horizon.value.set(S.skyHorizon); skyMat.uniforms.bottom.value.set(S.skyGround);
  applySky(); skyEnvUpdate();
  FIRE.mat.uniforms.bright.value = S.fireBright;
  renderer.toneMapping = TONE[S.toneMap] ?? THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = S.exposure;
  starPass.enabled = S.starFx; starPass.mBright.uniforms.iso.value = S.starIso ?? .55; Object.assign(starPass, { irreg: S.starIrreg ?? 1, extra: S.starExtra, rays: S.starRays, angle: S.starAngle, len: S.starLen, strength: S.starStrength, thr: S.starThr, disp: S.starDisp, spin: S.starSpin, twinkle: S.starTwinkle, center: S.starCenter });
  bloom.enabled = S.bloom; bloom.strength = S.bloomStrength; bloom.radius = S.bloomRadius; bloom.threshold = S.bloomThreshold;
  spot.intensity = S.searchlight ? 9000 : 0; { const ws = !!(S.searchlight && S.searchShadow); if (G.state !== 'play') spot.castShadow = ws; spot.shadow.autoUpdate = ws && spot.castShadow; } // em missão, L só acende/apaga: ligar a sombra no meio recompilaria tudo
  const effRes = S.resolution * (S.autoQ === false ? 1 : DYN.k);
  if (lastRes !== effRes) { lastRes = effRes; const pr = Math.min(devicePixelRatio, 2) * effRes; renderer.setPixelRatio(pr); composer.setPixelRatio && composer.setPixelRatio(pr); resize(); }
  grade.uniforms.tint.value.set(S.tint); grade.uniforms.tintAmt.value = S.tintAmt; grade.uniforms.sat.value = S.saturation;
  grade.uniforms.contrast.value = S.contrast; grade.uniforms.bright.value = S.brightness; grade.uniforms.levels.value = S.posterize;
  grade.uniforms.dither.value = S.dither; grade.uniforms.vignette.value = S.vignette; grade.uniforms.scan.value = S.scanlines;
  canvas.style.imageRendering = S.pixelated ? 'pixelated' : 'auto';
  COLOR_LIGHTS.forEach((l, i) => { const dead = l.userData.dead; l.color.set(S['cl' + (i + 1)]); l.intensity = S.colorLights && !dead ? Math.max(150, S.colorLightInt) * 14 : 0; l.userData.base = l.intensity; /* nunca apagada por preset sem valor */ l.castShadow = S.colorLights && S.colorShadows; });
  for (const L of LAMPS) { L.intensity = L.userData.dead ? 0 : S.lampInt; L.castShadow = S.lampShadows; }
  applyVehLights();
  M.blob.opacity = S.contactShadows;
  gtao.enabled = S.ao; gtao.blendIntensity = S.aoStrength; if (gtao._r !== S.aoRadius) { gtao._r = S.aoRadius; gtao.updateGtaoMaterial({ radius: S.aoRadius }); }
  const fill = 1 - S.shadowDark * .85;
  ambient.intensity = S.baseInt * fill; hemi.intensity = S.hemiInt * fill;
  updateHalos();
  enforceShadowBudget(); store.set('ch_gfx8', S);
}
// texturas PBR reais (ambientCG, CC0): carregam em segundo plano e substituem as procedurais
const PBR = { done: false };
function upgradeTextures() {
  if (PBR.done || !S.pbr) return; PBR.done = true;
  const L = new THREE.TextureLoader(), aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const tex = (f, srgb, rep) => { const t = L.load('assets/tex/' + f); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = aniso; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; if (rep) t.repeat.copy(rep); return t; };
  const put = (mat, name, rep, keepColor) => {
    mat.map = tex(name + '_color.jpg', true, rep); mat.normalMap = tex(name + '_normal.jpg', false, rep); mat.roughnessMap = tex(name + '_rough.jpg', false, rep);
    mat.normalScale.set(.8, .8); mat.roughness = 1; if (!keepColor) mat.color.set('#ffffff'); mat.needsUpdate = true;
  };
  const r4 = new THREE.Vector2(1, 1);
  put(M.base, 'concrete049', new THREE.Vector2(10, 10)); // piso da base: concreto real repetido
  // construções e metais ficam com os painéis sci-fi procedurais (juntas, rebites, frisos de luz) — ver panelSet
  if (world) world.traverse(o => { if (o.userData.terrain) applyTerrainPBR(o.material); });
}
function applyTerrainPBR(mat) {
  if (!S.pbr || mat.userData.pbr) return; mat.userData.pbr = true;
  const L = new THREE.TextureLoader(), rep = TEX.detail.repeat.clone().multiplyScalar(.12);
  const ld = (f, srgb) => { const t = L.load('assets/tex/' + f); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.copy(rep); t.anisotropy = 8; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; return t; };
  // a cor do terreno continua vindo das cores dos vértices (bioma); a foto dá o detalhe
  mat.map = ld('ground110_color.jpg', true); mat.normalMap = ld('ground110_normal.jpg', false); mat.roughnessMap = ld('ground110_rough.jpg', false);
  mat.normalScale.set(1.2, 1.2); mat.roughness = 1;
  // detalhe da foto em tons de cinza normalizado (×cor do bioma), para não manchar as cores do terreno
  mat.onBeforeCompile = sh => { sh.uniforms.uGroundK = GROUND_K; sh.fragmentShader = 'uniform float uGroundK;\n' + sh.fragmentShader.replace('#include <map_fragment>', `#ifdef USE_MAP
    vec4 sampledDiffuseColor = texture2D( map, vMapUv );
    float lum = dot( sampledDiffuseColor.rgb, vec3( .299, .587, .114 ) );
    diffuseColor.rgb *= mix( vec3( lum * uGroundK ), sampledDiffuseColor.rgb * uGroundK, .3 );
  #endif`); injectWear(sh); };
  mat.needsUpdate = true;
}
function buildGui() {
  const on = () => applyGfx();
  const f0 = gui.addFolder('Predefinições');
  f0.add(S, 'preset', Object.keys(PRESETS)).name('Ambiente').onChange(v => applyPreset(v));
  f0.add(S, 'missionLighting').name('Missão escolhe a luz').onChange(on);
  f0.add(S, 'clouds', 0, 1, .05).name('Nuvens').onChange(on);
  f0.add(S, 'groundK', .8, 3.5, .05).name('Claridade do chão').onChange(on);
  f0.add(S, 'autoQ').name('Qualidade automática (FPS)').onChange(on);
  f0.add(S, 'cloudHeight', 150, 900, 10).name('Altura das nuvens').onChange(on);
  f0.add(S, 'pbr').name('Texturas reais (PBR)').onChange(v => { if (v) upgradeTextures(); else radio('Recarregue a página para voltar às texturas simples.'); });
  f0.add({ copy() { const t = JSON.stringify(S); navigator.clipboard?.writeText(t).then(() => radio('Configuração copiada.'), () => { }); } }, 'copy').name('Copiar configuração (JSON)');
  f0.add({ reset() { applyPreset('Noite Ossari (retrô)'); } }, 'reset').name('Restaurar padrão');
  const fT = gui.addFolder('Tonalidade principal e estilo retrô');
  fT.addColor(S, 'tint').name('Tonalidade do cenário').onChange(on);
  fT.add(S, 'tintAmt', 0, 1, .01).name('Força da tonalidade').onChange(on);
  fT.add(S, 'saturation', 0, 2, .01).name('Saturação').onChange(on);
  fT.add(S, 'contrast', .5, 2, .01).name('Contraste').onChange(on);
  fT.add(S, 'brightness', -.3, .3, .005).name('Brilho geral').onChange(on);
  fT.add(S, 'posterize', 0, 64, 1).name('Posterização (0 = desligada)').onChange(on);
  fT.add(S, 'dither', 0, 1.5, .01).name('Pontilhado (dither)').onChange(on);
  fT.add(S, 'pixelated').name('Pixels grandes').onChange(on);
  fT.add(S, 'resolution', .25, 1, .05).name('Escala de resolução').onChange(on);
  fT.add(S, 'scanlines', 0, 1, .01).name('Linhas de varredura').onChange(on);
  fT.add(S, 'vignette', 0, 1.5, .01).name('Vinheta').onChange(on);
  const fC = gui.addFolder('Luzes coloridas da base');
  fC.add(S, 'colorLights').name('Ligadas').onChange(on);
  fC.add(S, 'colorLightInt', 0, 2000, 5).name('Força da luz no chão').onChange(on);
  fC.add(S, 'haloSize', 10, 200, 1).name('Tamanho da aura').onChange(on);
  fC.add(S, 'haloStrength', 0, 2, .01).name('Força da aura').onChange(on);
  fC.addColor(S, 'cl1').name('Luz 1 (noroeste)').onChange(on);
  fC.addColor(S, 'cl2').name('Luz 2 (nordeste)').onChange(on);
  fC.addColor(S, 'cl3').name('Luz 3 (sudeste)').onChange(on);
  fC.addColor(S, 'cl4').name('Luz 4 (sudoeste)').onChange(on);
  const f1 = gui.addFolder('Luz base (ambiente)');
  f1.addColor(S, 'baseColor').name('Cor da luz base').onChange(on);
  f1.add(S, 'baseInt', 0, 2, .01).name('Intensidade base').onChange(on);
  f1.addColor(S, 'skyLight').name('Luz do céu').onChange(on);
  f1.addColor(S, 'groundLight').name('Luz refletida do chão').onChange(on);
  f1.add(S, 'hemiInt', 0, 3, .01).name('Intensidade céu/chão').onChange(on);
  const f2 = gui.addFolder('Sol');
  f2.addColor(S, 'sunColor').name('Cor do sol').onChange(on);
  f2.add(S, 'sunInt', 0, 10, .05).name('Intensidade').onChange(on);
  f2.add(S, 'sunAz', 0, 360, 1).name('Direção (graus)').onChange(on);
  f2.add(S, 'sunEl', 2, 89, .5).name('Altura (graus)').onChange(on);
  const f3 = gui.addFolder('Sombras');
  f3.add(S, 'shadows').name('Sombras ligadas').onChange(on);
  f3.add(S, 'shadowType', Object.keys(SHADOW_TYPES)).name('Tipo de filtro').onChange(on);
  f3.add(S, 'shadowRes', { '512': 512, '1024': 1024, '2048': 2048, '4096': 4096, '8192': 8192 }).name('Resolução').onChange(on);
  f3.add(S, 'shadowStrength', 0, 1, .01).name('Força da sombra').onChange(on);
  f3.add(S, 'shadowRadius', 0, 16, .1).name('Suavidade (PCF/VSM)').onChange(on);
  f3.add(S, 'shadowRange', 40, 500, 1).name('Alcance (m)').onChange(on);
  f3.add(S, 'shadowBias', -.005, .002, .0001).name('Viés').onChange(on);
  f3.add(S, 'shadowNormalBias', 0, 3, .01).name('Viés normal').onChange(on);
  f3.add(S, 'shadowDark', 0, 1, .01).name('Escuridão da sombra').onChange(on);
  f3.add(S, 'ao').name('Oclusão de ambiente (AO)').onChange(on);
  f3.add(S, 'aoStrength', 0, 2, .01).name('Força da AO').onChange(on);
  f3.add(S, 'aoRadius', 1, 20, .1).name('Raio da AO (m)').onChange(on);
  f3.add(S, 'contactShadows', 0, 1, .01).name('Sombra de contato (prédios)').onChange(on);
  f3.add(S, 'colorShadows').name('Luzes coloridas fazem sombra').onChange(on);
  f3.add(S, 'lampInt', 0, 400, 1).name('Força dos holofotes').onChange(on);
  f3.add(S, 'lampShadows').name('Holofotes fazem sombra (pesado)').onChange(on);
  f3.add(S, 'searchlight').name('Holofote da câmera (L)').onChange(on);
  const fH = gui.addFolder('Faróis e holofote da torre');
  fH.add(S, 'headlights').name('Faróis (tanque, helicóptero)').onChange(on);
  fH.add(S, 'headInt', 0, 10000, 10).name('Força dos faróis').onChange(on);
  fH.add(S, 'headShadows').name('Faróis fazem sombra').onChange(on);
  fH.add(S, 'towerLight').name('Holofote da torre').onChange(on);
  fH.add(S, 'towerInt', 0, 60000, 100).name('Força do holofote').onChange(on);
  fH.add(S, 'towerShadows').name('Holofote faz sombra').onChange(on);
  fH.add(S, 'beams', 0, 1, .01).name('Feixe visível (névoa)').onChange(on);
  f3.add(S, 'searchShadow').name('Farol projeta sombra').onChange(on);
  const f4 = gui.addFolder('Céu e neblina');
  f4.addColor(S, 'skyTop').name('Céu: topo').onChange(on);
  f4.addColor(S, 'skyHorizon').name('Céu: horizonte').onChange(on);
  f4.addColor(S, 'skyGround').name('Céu: abaixo').onChange(on);
  f4.add(S, 'stars', 0, 1, .01).name('Estrelas').onChange(on);
  f4.add(S, 'fogSync').name('Neblina = horizonte').onChange(on);
  f4.addColor(S, 'fogColor').name('Cor da neblina').onChange(on);
  f4.add(S, 'fogDensity', 0, .008, .0001).name('Densidade').onChange(on);
  const f5 = gui.addFolder('Câmera e brilho');
  f5.add(S, 'toneMap', Object.keys(TONE)).name('Mapa de tons').onChange(on);
  f5.add(S, 'exposure', .1, 3, .01).name('Exposição').onChange(on);
  f5.add(S, 'bloom').name('Brilho (bloom)').onChange(on);
  f5.add(S, 'bloomStrength', 0, 3, .01).name('Força do brilho').onChange(on);
  f5.add(S, 'bloomRadius', 0, 1, .01).name('Raio do brilho').onChange(on);
  f5.add(S, 'bloomThreshold', 0, 2, .01).name('Limiar do brilho').onChange(on);
  const fF = gui.addFolder('Estrelas das luzes (por fonte)');
  fF.add(S, 'flares').name('Ligado').onChange(on);
  fF.add(S, 'flareSize', .2, 3, .01).name('Tamanho');
  fF.add(S, 'flareStrength', 0, 2, .01).name('Força');
  fF.add(S, 'flareTwinkle', 0, 1, .01).name('Cintilação');
  fF.add(S, 'flareSpin', 0, 2, .01).name('Giro com o ângulo');
  fF.add(S, 'flareBoom', 0, 2.5, .01).name('Estrela das explosões');
  fF.add(S, 'plasmaFx').name('Discos de plasma roxo');
  fF.add(S, 'envInt', 0, 1.5, .01).name('Luz do céu nos objetos (IBL)').onChange(on);
  fF.add(S, 'camFill', 0, 1.5, .01).name('Luz de preenchimento (câmera)').onChange(on);
  const fS = gui.addFolder('Filtro estrela de tela (antigo)'); fS.close();
  fS.add(S, 'starFx').name('Ligado').onChange(on);
  fS.add(S, 'starIso', .2, 1.2, .01).name('Estrela em explosões (menor = mais)').onChange(on);
  fS.add(S, 'starIrreg', 0, 2, .01).name('Raios irregulares').onChange(on);
  fS.add(S, 'starRays', 2, 16, 1).name('Número de raios').onChange(on);
  fS.add(S, 'starAngle', 0, 90, 1).name('Ângulo dos raios (°)').onChange(on);
  fS.add(S, 'starLen', 0, 4, .05).name('Comprimento').onChange(on);
  fS.add(S, 'starStrength', 0, 3, .01).name('Força').onChange(on);
  fS.add(S, 'starThr', .3, 6, .05).name('Limiar (só luzes mais fortes)').onChange(on);
  fS.add(S, 'starDisp', 0, 1, .01).name('Arco-íris nas pontas').onChange(on);
  fS.add(S, 'starExtra', 0, 1.5, .01).name('Pontas extras (luzes frias)').onChange(on);
  fS.add(S, 'starSpin', 0, 2, .01).name('Giro com a câmera').onChange(on);
  fS.add(S, 'starTwinkle', 0, 1, .01).name('Cintilação').onChange(on);
  fS.add(S, 'starCenter', 0, 1, .01).name('Mais forte no centro da visão').onChange(on);
  const f6 = gui.addFolder('Explosões e luzes dinâmicas');
  f6.add(S, 'dynLights').name('Luzes dinâmicas').onChange(on);
  f6.add(S, 'explLight', 0, 5, .05).name('Força da luz').onChange(on);
  f6.addColor(S, 'explColor').name('Cor das explosões').onChange(on);
  f6.add(S, 'fireBright', .2, 4, .05).name('Brilho do fogo').onChange(on);
  f6.add(S, 'particles', .2, 2, .05).name('Quantidade de partículas').onChange(on);
  f6.add(S, 'ownFx', 0, 1, .05).name('Fumaça/fogo do meu veículo (opacidade)').onChange(on);
  const f7 = gui.addFolder('Controles'); f7.close();
  f7.add(S, 'nextArrow').name('Seta do próximo alvo');
  f7.add(S, 'allyMarks').name('Marcar amigos e base (azul)');
  f7.add(S, 'gunAssist', 0, 15, .5).name('Metralhadora: cone perseguidor (°)');
  f7.add(S, 'gunSeek', 0, 10, .1).name('Metralhadora: correção em voo');
  f7.add(S, 'ctrl', ['Fácil', 'Clássico']).name('Modo de controle').onChange(() => { on(); syncCtrlUi(); });
  f7.add(S, 'aimAssist', 0, 1, .05).name('Assistência de mira (Fácil)').onChange(on);
  f7.add(S, 'wheelSens', .3, 3, .05).name('Força da roda (subir/descer)').onChange(on);
  f7.add(S, 'mouseMode', ['Cursor', 'Travado (centro)']).name('Mira do mouse').onChange(() => { on(); if (cursorMode() && document.pointerLockElement) document.exitPointerLock(); });
  f7.add(S, 'cursorTurn', .3, 3, .05).name('Velocidade da câmera (cursor)').onChange(on);
  f7.add(S, 'turretEdge').name('Torreta: girar pelas bordas da tela').onChange(on);
  f7.add(S, 'edgeBand', .05, .3, .01).name('Largura da borda').onChange(on);
  f7.add(S, 'edgeSpeed', .3, 3, .05).name('Velocidade nas bordas').onChange(on);
  f7.add(S, 'heliCam', 12, 45, 1).name('Distância da câmera (helicóptero, m)').onChange(on);
  f7.add(S, 'padSens', .3, 2.5, .05).name('Sensibilidade do controle').onChange(on);
  f7.add(S, 'sens', .0005, .006, .0001).name('Sensibilidade do mouse').onChange(on);
  f7.add(S, 'invertY').name('Inverter eixo Y').onChange(on);
}
buildGui();
function toggleGfx(force) {
  gfxOpen = force ?? !gfxOpen;
  if (gfxOpen) { gui.show(); gui.open(); if (G.state === 'play' && !G.paused) { G.paused = true; document.exitPointerLock && document.exitPointerLock(); $('pauseHint').style.display = 'block'; } else if (G.state === 'play') { showScreen(null); $('pauseHint').style.display = 'block'; } }
  else { gui.hide(); $('pauseHint').style.display = 'none'; if (G.state === 'play' && G.paused) pauseGame(); }
}

// ============================================================ telas
const SCREENS = ['sSalas', 'sSala', 'sMenu', 'sCampaign', 'sArcade', 'sBrief', 'sPause', 'sResult', 'sHelp'];
let helpBack = 'sMenu';
function showScreen(id) { for (const s of SCREENS) $(s).classList.toggle('hidden', s !== id); if (id) $('pauseHint').style.display = 'none'; }
function pauseGame() {
  if (G.state !== 'play') return;
  G.paused = true; mouse.b0 = mouse.b2 = false; G.holding = false; if (player) player.secHeld = false;
  $('pauseMis').textContent = G.mission.arcade ? 'Arcade · onda ' + G.wave : G.mission.title;
  renderOpts(); renderDiff(); syncCtrlUi();
  showScreen('sPause'); $('pauseHint').style.display = 'none';
}
function resumeGame() {
  if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur(); // senão as setas/Espaço do jogo mexem no último ajuste clicado
  G.paused = false; showScreen(null); $('pauseHint').style.display = 'none'; lockPointer();
}
const CAMPS = [{ cat: undefined, name: 'Campanha 1 · Defesa da Pico-7' }, { cat: 'drone', name: 'Campanha 2 · Treinamento Antidrone 2026' }];
const campList = m => MISSIONS.filter(x => x.cat === m.cat);
function renderCampaign() {
  const list = $('campList'); list.innerHTML = '';
  REGIONS.forEach((R, ri) => {
    const d = document.createElement('div'); d.className = 'region' + (R.locked ? ' lock' : '');
    const h = document.createElement('h3'); h.textContent = 'Região ' + (ri + 1) + ': ' + R.name; d.appendChild(h);
    const p = document.createElement('p'); p.textContent = ri === 0 ? R.sub + ' · campanha tutorial' : R.sub; d.appendChild(p);
    if (!R.locked) for (const C of CAMPS) {
      const hh = document.createElement('p'); hh.style.cssText = 'margin:10px 0 4px;color:#ffd66b;font-weight:600'; hh.textContent = C.name + tierCount(MISSIONS.filter(x => x.cat === C.cat)); d.appendChild(hh);
      const L = MISSIONS.filter(x => x.cat === C.cat);
      L.forEach((m, mi) => {
      const done = !!prog.done[m.id], avail = mi === 0 || !!prog.done[L[mi - 1].id] || (!!prog.free && !C.cat);
      const b = document.createElement('button'); b.className = 'btn mis'; b.disabled = !avail;
      const n = document.createElement('span'); n.textContent = (mi + 1) + '. ' + m.title + ' · ' + (m.vehicles.length > 5 ? m.vehicles.length + ' veículos' : m.vehicles.map(k => VEH[k].name.split(' ')[0]).join(', '));
      const s = document.createElement('span'); s.className = 'st ' + (done ? 'ok' : avail ? '' : 'lock'); s.textContent = (done ? 'Concluída' : avail ? 'Disponível' : 'Bloqueada') + tierTag(m.id);
      b.append(n, s); b.onclick = () => openBrief(m); d.appendChild(b);
      });
    }
    list.appendChild(d);
  });
}
let briefMission = null;
function openBrief(m) {
  briefMission = m;
  const LL = campList(m), idx = LL.indexOf(m);
  $('briefMeta').textContent = (m.cat === 'drone' ? 'Treinamento Antidrone 2026' : 'Região 1 · ' + REGIONS[0].name) + ' · Missão ' + (idx + 1) + ' de ' + LL.length;
  $('briefTitle').textContent = m.title;
  $('briefText').textContent = m.brief;
  if (!m.sandbox && !m.arcade) { const g = document.createElement('span'); g.style.cssText = 'display:block;margin-top:8px;color:#ffd84a;font-size:.92em'; g.textContent = tierGoals(m); $('briefText').appendChild(g); } // metas para S
  $('briefObjs').innerHTML = '';
  for (const o of m.objectives) { const li = document.createElement('li'); li.textContent = o.label + (o.type === 'kill' ? ' (' + o.n + ')' : ''); $('briefObjs').appendChild(li); }
  $('briefVeh').textContent = m.vehicles.map(k => VEH[k].name).join(', ') + (m.vehicles.length > 1 ? (m.remote ? '. Troque a qualquer momento com as teclas numéricas (Tab mostra o painel).' : '. Troque com F perto do veículo.') : '');
  showScreen('sBrief');
}
document.addEventListener('click', e => {
  const t = e.target.closest('[data-go],[data-act],[data-arcade],[data-moba]'); if (!t) return;
  if (t.dataset.moba) { audioInit(); startMission(t.dataset.moba === '4' ? MOBA_ALI : MOBA_TEST); lockPointer(); return; } // MOBA (fase de testes ou alianças) direto do menu
  audioInit();
  if (t.dataset.go) { if (t.dataset.go === 'sCampaign') renderCampaign(); if (t.dataset.go === 'sArcade') $('arcadeBest').textContent = 'Recorde: ' + store.get('ch_arcade', 0) + ' pontos'; if (t.dataset.go === 'sHelp') helpBack = G.state === 'play' ? 'sPause' : 'sMenu'; showScreen(t.dataset.go); }
  if (t.dataset.act === 'gfx') toggleGfx(true);
  if (t.dataset.act === 'ctrl') { S.ctrl = easy() ? 'Clássico' : 'Fácil'; store.set('ch_gfx8', S); syncCtrlUi(); try { refreshGui(); } catch (err) { } }
  if (t.dataset.arcade) { startMission(ARCADE, t.dataset.arcade); lockPointer(); }
});
$('btnHelpBack').onclick = () => showScreen(helpBack);
// modo de controle: botão do menu, seletor da ajuda e linhas da tabela
function syncCtrlUi() {
  const ez = easy();
  document.querySelectorAll('[data-act="ctrl"]').forEach(b => b.innerHTML = 'Modo de controle: ' + (ez ? 'Fácil' : 'Clássico') + '<small>' + (ez ? 'Tanque anda para onde a câmera olha · assistência de mira' : 'Tanque gira o casco com A/D · sem assistência de mira') + '</small>'); // menu e pausa
  document.querySelectorAll('#ctrlSeg [data-ctrl]').forEach(x => x.classList.toggle('on', x.dataset.ctrl === S.ctrl));
  document.querySelectorAll('.m-facil').forEach(x => x.style.display = ez ? '' : 'none');
  document.querySelectorAll('.m-classico').forEach(x => x.style.display = ez ? 'none' : '');
}
document.querySelectorAll('#ctrlSeg [data-ctrl]').forEach(x => x.onclick = () => { S.ctrl = x.dataset.ctrl; store.set('ch_gfx8', S); syncCtrlUi(); try { refreshGui(); } catch (err) { } });
syncCtrlUi();
$('btnStart').onclick = () => { startMission(briefMission); lockPointer(); };
$('btnResume').onclick = () => resumeGame();
$('btnRestart').onclick = () => NET.on ? radio('No multijogador a partida recomeça pela sala.') : G.mission.arcade ? startMission(ARCADE, G.arcadeVeh) : startMission(MISSIONS.find(m => m.id === G.mission.id) || G.mission); // MOBA não está na lista de missões
$('btnQuit').onclick = () => { if (NET.on) { netStop(); Rede.saiSala(); } toMenu(); };
$('btnRetry').onclick = () => G.mission.arcade ? startMission(ARCADE, G.arcadeVeh) : startMission(G.mission);
$('btnNext').onclick = () => { const L = campList(G.mission), i = L.indexOf(G.mission); renderCampaign(); openBrief(L[i + 1]); G.state = 'menu'; };
$('btnResMenu').onclick = () => { if (NET.on) { netStop(); toMenu(); if (Rede.R.sala) { if (Rede.R.dono && NET.prox && Rede.R.sala.modo === 'coop') Rede.mudaSala({ missao: NET.prox }); showScreen('sSala'); netRoom(); } NET.prox = null; } else toMenu(); };
function toMenu() {
  wearSave(); WEAR.key = ''; WEAR.data.fill(0); WEAR.acc.fill(0); WEAR.tex.needsUpdate = true; beamOff(); // o menu não herda o chão gasto nem o feixe da fase
  clearEntities(); LANE.want = false; LANE.teams = 2; TEAM.on = false; if (DIP.el) { DIP.open = false; DIP.el.style.display = 'none'; } if (TECH.el) { TECH.open = false; TECH.el.style.display = 'none'; } buildWorld(REGIONS[0]); G.state = 'menu'; MAI.strat = null; G.paused = false; G.guide = false; $('guide').style.display = 'none';
  G.zoom = 1; camera.fov = 70; resize();
  $('hud').classList.add('hidden'); hideBanner();
  document.exitPointerLock && document.exitPointerLock();
  showScreen('sMenu');
}

// ============================================================ laço principal
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false); composer.setSize(w, h);
  camera.aspect = w / h; camera.updateProjectionMatrix();
  const sc = h * renderer.getPixelRatio() * .5 / Math.tan(camera.fov * DEG / 2);
  SMOKE.mat.uniforms.scale.value = FIRE.mat.uniforms.scale.value = sc;
}
addEventListener('resize', resize);

const clock = new THREE.Clock();
let menuAng = 0, menuFire = 0;
let frameNo = 0;
// vigia de tela preta: se a imagem sair 100% preta, desliga efeitos por etapas até voltar
const _px = new Uint8Array(4); let blackHits = 0, safeLevel = 0;
function blackWatch() {
  if (G.paused || clock.elapsedTime < 2 || clock.elapsedTime > 90) return; // só no começo: readPixels força sincronizar a GPU
  const gl = renderer.getContext(); renderer.setRenderTarget(null);
  const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight; let mx = 0;
  for (let i = 1; i < 6; i += 2) for (let j = 1; j < 6; j += 2) { gl.readPixels(Math.floor(w * i / 6), Math.floor(h * j / 6), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, _px); mx = Math.max(mx, _px[0], _px[1], _px[2]); }
  if (mx > 0) { blackHits = 0; return; }
  if (++blackHits < 2 || safeLevel >= 3) return;
  blackHits = 0; safeLevel++;
  if (safeLevel === 1) { S.ao = false; }
  else if (safeLevel === 2) { S.colorShadows = S.lampShadows = S.headShadows = S.towerShadows = false; }
  else { S.ao = false; S.bloom = false; S.bloomStrength = 0; S.towerInt = 4000; S.headInt = 800; S.shadows = false; S.searchShadow = false; S.shadowRes = 2048; }
  console.warn('Tela preta detectada: modo de segurança nível ' + safeLevel);
  applyGfx(); try { refreshGui(); } catch (e) { }
  try { radio('Tela preta detectada: modo de segurança ' + safeLevel + '/3 (efeitos reduzidos).'); } catch (e) { }
}
const _q0 = new THREE.Quaternion();
// ============================================================ infantaria importada (técnicos: reparo, hackear, programar)
// Nada de esqueleto feito pela IA: o jogo só usa um personagem pronto e animado em assets/models/infantaria.glb
// (glTF binário com animações; nomes procurados: idle, walk/run, work/interact/repair). Sem o arquivo, não há infantaria.
// Precisa de lib/addons/loaders/GLTFLoader.js e lib/addons/utils/SkeletonUtils.js (do mesmo three r170).
// DESLIGADA a pedido do Thales (13/12): o operário (Quaternius) não ficou bom em jogo. Quando a infantaria voltar, será um
// SOLDADO com armadura completa (capacete de kevlar, colete, joelheiras, botas, fardamento) em assets/models/infantaria.glb.
// O operário fica guardado em assets/models/guardado/infantaria-operario.glb para usos futuros (técnicos, civis).
// Sem infantaria, o reparo usa só o carrinho/guindaste e o resgate de civis vira só caixas (o jogo já tratava a falta do modelo).
const INF_ON = false;
const INF = { ready: false, tried: false, src: null, clips: [], units: [], loadErr: '' };
// ---- desafios do disco (P309): circuito de anéis pelos marcos (arcos, torre, nave) com medalha de tempo,
// entrega de precisão com o raio abdutor (estrelas pela distância ao centro do alvo) e abdução de drones
const TRIAL = { on: false, t0: null, len: 0, targets: [], stars: 0, best: {}, key: 'ch_desafios' };
const fmtT = t => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
function trialTargetMat() {
  if (TRIAL.mat) return TRIAL.mat; const cv = document.createElement('canvas'); cv.width = cv.height = 128; const c = cv.getContext('2d');
  for (const [r, col] of [[64, '#f2f2f2'], [52, '#d8322a'], [40, '#f2f2f2'], [28, '#d8322a'], [16, '#f2f2f2'], [7, '#d8322a']]) { c.fillStyle = col; c.beginPath(); c.arc(64, 64, r, 0, TAU); c.fill(); }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
  TRIAL.mat = new THREE.MeshStandardMaterial({ map: t, roughness: .8, transparent: true, polygonOffset: true, polygonOffsetFactor: -2 }); TRIAL.mat.userData.shared = true; return TRIAL.mat;
}
function setupTrials(m) {
  Object.assign(TRIAL, { on: true, t0: null, targets: [], stars: 0, crates: [], abSpawnT: 0 });
  try { TRIAL.best = JSON.parse(localStorage.getItem(TRIAL.key) || '{}'); } catch (e) { TRIAL.best = {}; }
  // 1) circuito: arcos (pelo vão), topo da torre e passagem baixa sobre a nave, na ordem do vizinho mais perto; anéis extras nas pernas longas
  const spots = [];
  for (const l of LMARKS.list) {
    if (l.kind === 'Arco de pedra') spots.push({ x: l.x, z: l.z, h: 7.5, r: 7, arch: true }); // pelo vão, rente ao chão
    else if (l.kind === 'Torre de rádio') spots.push({ x: l.x, z: l.z, h: 58 });
    else if (l.kind === 'Nave caída') spots.push({ x: l.x, z: l.z, h: 18 });
  }
  const pts = []; let cx = PADS.heli[0], cz = PADS.heli[1], len = 0;
  while (spots.length) { let bi = 0, bd = 1e9; spots.forEach((p, i) => { const d = Math.hypot(p.x - cx, p.z - cz); if (d < bd) { bd = d; bi = i; } }); const p = spots.splice(bi, 1)[0];
    if (bd > 300) { const k = .5, mx = cx + (p.x - cx) * k, mz = cz + (p.z - cz) * k, off = (pts.length % 2 ? 1 : -1) * 45, nx = -(p.z - cz) / bd, nz = (p.x - cx) / bd; pts.push([mx + nx * off, mz + nz * off, 26]); }
    pts.push([p.x, p.z, p.h, p.r]); len += bd; cx = p.x; cz = p.z; }
  len += Math.hypot(PADS.heli[0] - cx, PADS.heli[1] - cz); pts.push([PADS.heli[0], PADS.heli[1], 16]);
  TRIAL.len = len; const ro = objectives.find(o => o.type === 'reach'); if (ro) { ro.pts = pts; ro.idx = 0; ro.trial = true; }
  TRIAL.par = { ouro: len / 42, prata: len / 33, bronze: len / 25 }; // segundos (disco: ~52 m/s em linha reta)
  // 2) alvos de precisão: chão plano e seco a 140–320 m da base, em três direções; caixas no depósito ao lado do heliponto
  const rnd = mulberry(region.seed * 577 + 11);
  for (let k = 0; k < 3; k++) { let best = null;
    for (let tr = 0; tr < 60 && !best; tr++) { const a = (k / 3 + rnd() * .22) * TAU, d = 140 + rnd() * 180, x = Math.sin(a) * d, z = Math.cos(a) * d, h = heightAt(x, z);
      if (h < region.water + 1 || normalAt(x, z, _a).y < .93 || TRIAL.targets.some(t => Math.hypot(t.x - x, t.z - z) < 90)) continue; let blk = false; envQuery(x, z, 12, o => { if (o.solid && o.alive) blk = true; }); if (!blk) best = { x, z, y: h }; }
    if (!best) continue; clearEnv(best.x, best.z, 11);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(9, 40), trialTargetMat()); disc.rotation.x = -Math.PI / 2; const n = normalAt(best.x, best.z, _a);
    disc.quaternion.setFromUnitVectors(_up, n).multiply(new THREE.Quaternion().setFromAxisAngle(V3(1, 0, 0), -Math.PI / 2)); disc.position.set(best.x, best.y + .12, best.z); world.add(disc);
    const col = mesh(new THREE.CylinderGeometry(1.6, 1.6, 90, 10, 1, true), M.beam, best.x, best.y + 45, best.z); world.add(col);
    TRIAL.targets.push(Object.assign(best, { disc, col, done: false }));
  }
  // depósito: duas fileiras de caixas ao lado do heliponto
  for (let i = 0; i < 4; i++) trialCrate(PADS.heli[0] + 18 + (i % 2) * 4, PADS.heli[1] - 6 + Math.floor(i / 2) * 4);
  radio(`Desafios do disco: circuito de ${(len / 1000).toFixed(1)} km (ouro em ${fmtT(TRIAL.par.ouro)}), 3 alvos de entrega e drones para abduzir.`);
}
function trialCrate(x, z) { const y = Math.max(heightAt(x, z), region.baseH), c = shadowAll(rbox(2.2, 2.2, 2.2, .3, M.camo, x, y + 1.1, z)); world.add(c); const o = addProp('crate', x, z, 1.3, 2.2, 15, [c], { hex: '#6b6a45', trialCrate: true }); TRIAL.crates.push(o); return o; }
function trialRing(o) {
  if (o.idx === 1) { TRIAL.t0 = G.time; radio('Circuito valendo! Cronômetro rodando.'); return; }
  if (o.idx < o.pts.length) return;
  const t = G.time - TRIAL.t0, P = TRIAL.par, med = t <= P.ouro ? 'OURO' : t <= P.prata ? 'PRATA' : t <= P.bronze ? 'BRONZE' : 'sem medalha', rec = TRIAL.best.circuito;
  TRIAL.circ = { t, med }; let msg = `Circuito em ${fmtT(t)}: ${med}.`;
  if (!rec || t < rec) { TRIAL.best.circuito = t; trialSave(); if (rec) msg += ` Novo recorde (antes ${fmtT(rec)})!`; } else msg += ` Recorde: ${fmtT(rec)}.`;
  radio(msg); sfx('beep');
}
function trialDrop(o) {
  let hit = null, hd = 1e9; for (const t of TRIAL.targets) { if (t.done) continue; const d = Math.hypot(o.x - t.x, o.z - t.z); if (d < hd) { hd = d; hit = t; } }
  if (!hit || hd > 9) return;
  const st = hd <= 2.5 ? 3 : hd <= 5 ? 2 : 1; hit.done = true; hit.stars = st; TRIAL.stars += st; hit.col.visible = false;
  hit.disc.material = hit.disc.material.clone(); hit.disc.material.color.set('#7dff9a');
  o.alive = false; for (const m of o.objs || []) m.visible = false;
  const ob = objectives.find(q => q.type === 'drop'); if (ob) ob.prog++;
  radio(`Alvo acertado a ${hd.toFixed(1).replace('.', ',')} m do centro: ${'★'.repeat(st)}${'☆'.repeat(3 - st)}`); sfx('beep');
}
function trialSave() { try { localStorage.setItem(TRIAL.key, JSON.stringify(TRIAL.best)); } catch (e) {} }
function trialStep(dt) {
  // caixas: sempre uma a mais que os alvos que faltam (quebrou de alto? chega outra no depósito)
  const left = TRIAL.targets.filter(t => !t.done).length, avail = TRIAL.crates.filter(o => o.alive && !o.carried).length;
  if (left && avail < Math.min(2, left) && (TRIAL.crT = (TRIAL.crT || 0) + dt) > 3) { TRIAL.crT = 0; trialCrate(PADS.heli[0] + 18 + rand(0, 4), PADS.heli[1] - 6 + rand(0, 4)); radio('Caixa nova no depósito ao lado do heliponto.'); }
  // drones para abduzir: se acabarem antes do objetivo, chegam mais (pairando, sem mergulhar)
  const ab = objectives.find(o => o.type === 'abduct');
  if (ab && !ab.done && !enemies.some(e => e.kind === 'drone' && e.alive && !e.dying) && (TRIAL.abSpawnT += dt) > 4) { TRIAL.abSpawnT = 0; spawnWave({ spawn: { drone: { n: 4, dive: 999, r: [160, 300], alt: [16, 34] } }, msg: 'Mais drones pairando: suba acima deles e ligue o raio.' }); }
}
function trialSummary() {
  const c = TRIAL.circ, ab = objectives.find(o => o.type === 'abduct');
  if (TRIAL.stars > (TRIAL.best.estrelas || 0)) { TRIAL.best.estrelas = TRIAL.stars; trialSave(); }
  radio(`Resultado: circuito ${c ? fmtT(c.t) + ' (' + c.med + ')' : '—'} · precisão ${TRIAL.stars}/9★ · ${ab ? Math.min(ab.prog, ab.n) : 0} drones abduzidos.`);
}
// ---- missão de resgate (P310): civis em 3 pontos com fumaça verde; o Bigfoot leva 6 por viagem, o disco 1 pelo raio; tudo até o heliponto
const RESC = { on: false, groups: [], total: 0, saved: 0, lost: 0, crates: 0, timeLeft: 0, zone: null };
function inRescueZone(x, z) { return !!RESC.zone && Math.hypot(x - RESC.zone.x, z - RESC.zone.z) < 15; }
function setupRescue(m) {
  const per = m.rescue.per || 4; Object.assign(RESC, { on: true, groups: [], total: 0, saved: 0, lost: 0, crates: 0, timeLeft: m.rescue.time || 420, warned: 0, timeUp: false, beamTip: false });
  RESC.zone = V3(PADS.heli[0], region.baseH, PADS.heli[1]);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(13, .32, 6, 56), MK.glowG); ring.rotation.x = Math.PI / 2; ring.position.set(RESC.zone.x, region.baseH + .3, RESC.zone.z); world.add(ring);
  const NAMES = { 'Nave caída': 'cientistas na nave caída', 'Torre de rádio': 'técnicos da torre de rádio', 'Arco de pedra': 'trilheiros no arco de pedra' };
  const spots = []; for (const k of ['Nave caída', 'Torre de rádio', 'Arco de pedra']) { const l = LMARKS.list.find(l => l.kind === k); if (l) spots.push({ k, x: l.x, z: l.z }); }
  while (spots.length < 3) { const a = spots.length * 2.1 + 1; spots.push({ k: 'Vale', x: Math.sin(a) * 450, z: Math.cos(a) * 450 }); }
  for (const sp of spots) {
    let best = null; // chão seco e plano a 20–60 m do marco, virado para a base, longe de obstáculos
    for (let r = 20; r <= 60 && !best; r += 8) for (let k = 0; k < 10; k++) { const a = Math.atan2(-sp.x, -sp.z) + (k - 4.5) * .35, x = sp.x + Math.sin(a) * r, z = sp.z + Math.cos(a) * r, h = heightAt(x, z);
      if (h < region.water + 1.5 || normalAt(x, z, _a).y < .88) continue; let blk = false; envQuery(x, z, 8, o => { if (o.solid && o.alive) blk = true; }); if (blk) continue; best = V3(x, h, z); break; }
    if (!best) { const d0 = Math.hypot(sp.x, sp.z) || 1; best = V3(sp.x * (1 - 35 / d0), 0, sp.z * (1 - 35 / d0)); best.y = heightAt(best.x, best.z); }
    clearEnv(best.x, best.z, 9);
    const units = spawnInfantry(per, 'civil', best); units.forEach(u => { u.civ = { st: 'wait', home: best }; u.speed = 4.2; u.m.position.y = heightAt(u.m.position.x, u.m.position.z); });
    RESC.groups.push({ pos: best, units, name: NAMES[sp.k] || 'moradores do vale' }); RESC.total += units.length;
    const cx = best.x + 7, cz = best.z + 3, cy = heightAt(cx, cz), c = shadowAll(rbox(2.4, 2.4, 2.4, .35, M.camo, cx, cy + 1.2, cz)); world.add(c);
    addProp('crate', cx, cz, 1.4, 2.4, 15, [c], { hex: '#6b6a45', supply: true, y: cy });
  }
  radio(`Resgate: ${RESC.total} civis em 3 pontos com fumaça verde. Leve todos ao heliponto (anel verde).`);
}
function waitingNear(bf) { for (const u of INF.units) if (u.role === 'civil' && u.civ.st === 'wait' && Math.hypot(bf.pos.x - u.m.position.x, bf.pos.z - u.m.position.z) < 32) return true; return false; }
function civStep(u, dt) {
  const c = u.civ; if (!c) return; const p = u.m.position;
  if (c.st === 'dead' || c.st === 'gone' || c.st === 'beam') return;
  if (c.st === 'car') { const b = c.car; if (b) p.set(b.pos.x, b.pos.y, b.pos.z); return; }
  if (c.st === 'safe') { // anda até o centro de comando e entra
    const cc = buildings.find(b => b.name === 'Centro de comando' && b.alive && tmB(b) === 'A'), tx = cc ? cc.pos.x : RESC.zone.x - 30, tz = cc ? cc.pos.z : RESC.zone.z;
    const dx = tx - p.x, dz = tz - p.z, d = Math.hypot(dx, dz) || 1; c.t = (c.t || 0) + dt;
    if (d < (cc ? cc.radius + 2 : 6) || c.t > 40) { u.m.visible = false; c.st = 'gone'; return; }
    infPlay(u, 'walk'); p.x += dx / d * 3.4 * dt; p.z += dz / d * 3.4 * dt; p.y = Math.max(heightAt(p.x, p.z), region.baseH); u.m.rotation.y = Math.atan2(dx, dz); return; }
  // esperando: Bigfoot parado perto → correm até a traseira e sobem
  let bf = null; for (const v of vehicles) if (v.kind === 'bigfoot' && v.alive && !v.air && Math.abs(v.speed || 0) < 2.5 && (v.pax || []).length < 6 && Math.hypot(v.pos.x - p.x, v.pos.z - p.z) < 32) { bf = v; break; }
  if (bf) { const bx = bf.pos.x - Math.sin(bf.yaw) * 4.2, bz = bf.pos.z - Math.cos(bf.yaw) * 4.2, dx = bx - p.x, dz = bz - p.z, d = Math.hypot(dx, dz);
    if (d < 1.4) { (bf.pax ||= []).push(u); c.st = 'car'; c.car = bf; u.m.visible = false; sfx('beep', .25);
      if (bf === player && (bf.pax.length >= 6 || !waitingNear(bf))) radio(`Bigfoot: ${bf.pax.length} passageiro${bf.pax.length > 1 ? 's' : ''} a bordo${bf.pax.length >= 6 ? ' (lotado)' : ''}. Leve ao heliponto.`);
      return; }
    infPlay(u, 'run'); const sp = Math.min(d / Math.max(dt, 1e-3), 5.5); p.x += dx / d * sp * dt; p.z += dz / d * sp * dt; p.y = heightAt(p.x, p.z); u.m.rotation.y = Math.atan2(dx, dz); return; }
  // parado: pula acenando quando o jogador chega perto
  const pd = player ? Math.hypot(player.pos.x - p.x, player.pos.z - p.z) : 1e9;
  c.wt = (c.wt ?? Math.random() * 3) + dt; infPlay(u, pd < 160 && (c.wt % 4) < 1.4 ? 'jump' : 'idle'); if (player && pd < 300) infFaceTo(u, player.pos.x, player.pos.z);
  p.y = heightAt(p.x, p.z);
}
function rescueStep(dt, m) {
  RESC.timeLeft -= dt;
  if (TR.cargo && TR.cargo.person && !(player && player.alive && player.kind === 'saucer')) personCargo(player, TR.cargo, dt, false); // trocou de veículo: o feixe some e a pessoa cai
  for (const v of vehicles) if (v.kind === 'bigfoot' && v !== player && v.alive) rescueDrive(v, dt); else if (v.rescuing) v.rescuing = false;
  for (const v of vehicles) { if (!v.pax || !v.pax.length) continue;
    if (!v.alive) { const n = v.pax.length; for (const u of v.pax) { u.civ.st = 'dead'; u.m.visible = false; } RESC.lost += n; v.pax.length = 0; radio(`O Bigfoot foi destruído: ${n} civil(is) perdido(s).`); continue; }
    if (inRescueZone(v.pos.x, v.pos.z) && Math.abs(v.speed || 0) < 3 && !v.air) { let k = 0;
      for (const u of v.pax) { u.m.visible = true; u.m.position.set(v.pos.x - Math.sin(v.yaw) * 5 + rand(-2, 2), 0, v.pos.z - Math.cos(v.yaw) * 5 + rand(-2, 2)); u.m.position.y = Math.max(heightAt(u.m.position.x, u.m.position.z), region.baseH); civSafe(u, true); k++; }
      v.pax.length = 0; radio(`${k} civi${k > 1 ? 's' : 'l'} em segurança no heliponto (${RESC.saved}/${RESC.total}).`); sfx('beep'); } }
  if (S.particles > 0) for (const g of RESC.groups) { if (!g.units.some(u => u.civ.st === 'wait' && u.m.position.distanceTo(g.pos) < 20)) continue; g.acc = (g.acc || 0) + dt * 7 * S.particles;
    while (g.acc > 1) { g.acc -= 1; SMOKE.spawn(g.pos.x + 3 + rand(-.6, .6), g.pos.y + .5, g.pos.z + rand(-.6, .6), rand(-.4, .4) + .6, rand(4, 6.5), rand(-.4, .4), rand(6, 9), 2, 11, .18, .95, .3, .42, .78, .5, .8, .35, -.3); } } // sinalizador de fumaça verde
  if (RESC.timeLeft <= 60 && !RESC.warned) { RESC.warned = 1; radio('Falta 1 minuto! Os Ossari vão levar quem ficar para trás.'); }
  if (RESC.timeLeft <= 0 && !RESC.timeUp) { RESC.timeUp = true; let n = 0; for (const u of INF.units) if (u.role === 'civil' && u.civ.st === 'wait') { u.civ.st = 'dead'; u.m.visible = false; n++; } RESC.lost += n; if (n) radio(`Tempo esgotado: os Ossari levaram ${n} civi${n > 1 ? 's' : 'l'}.`); }
  const ro = objectives.find(o => o.type === 'rescue');
  if (ro && !ro.done && !G.ended && RESC.total - RESC.lost < ro.n) { G.failT = 3; G.failReason = `Perdemos civis demais: não dá mais para salvar ${ro.n}.`; G.ended = true; }
}
// direção livre mais próxima da desejada: testa leques de ±0,2 rad até achar uma reta de L metros sem prédio
// (encostado num prédio, vale qualquer direção que se afaste dele)
function clearHeading(v, want, L) {
  for (let k = 0; k < 32; k++) { const a = want + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * .2, hx = Math.sin(a), hz = Math.cos(a); let ok = true;
    for (const b of buildings) { if (!b.alive) continue; const Rb = b.radius + v.radius + 1, cx = b.pos.x - v.pos.x, cz = b.pos.z - v.pos.z, c2 = cx * cx + cz * cz;
      if (c2 > (L + Rb) ** 2) continue;
      if (c2 < Rb * Rb) { if (cx * hx + cz * hz > 0) { ok = false; break; } continue; }
      const t = clamp(cx * hx + cz * hz, 0, L), px = hx * t - cx, pz = hz * t - cz; if (px * px + pz * pz < Rb * Rb) { ok = false; break; } }
    if (ok) return a; }
  return want + Math.PI;
}
// Bigfoot sem piloto no resgate: segue o disco; com gente a bordo e ninguém esperando por perto, volta sozinho ao heliponto
function rescueDrive(v, dt) {
  const pax = (v.pax ||= []).length, home = pax >= 6 || (pax > 0 && !waitingNear(v));
  let tx, tz, stop;
  if (home) { tx = RESC.zone.x; tz = RESC.zone.z; stop = 4; }
  else if (player && player.alive && player.kind === 'saucer') { tx = player.pos.x; tz = player.pos.z; stop = 16; }
  else { if (v.rescuing) v.speed = 0; v.rescuing = false; return; }
  if (!v.rescuing) { v.rescuing = true; v.speed = v.speed || 0; G.supOn ||= {}; G.supOn[v.cls] = true; }
  if (home && !v.goHome) radio(`Bigfoot (IA): ${pax} a bordo, levando ao heliponto.`); v.goHome = home;
  const dx = tx - v.pos.x, dz = tz - v.pos.z, d = Math.hypot(dx, dz);
  if (d <= stop) { v.speed = Math.max(0, v.speed - 14 * dt); }
  else { const want = clearHeading(v, Math.atan2(dx, dz), Math.min(32, d));
    v.yaw = followAngle(v.yaw, want, 3, 1.3, 0, dt);
    const tgt = Math.min(13, (d - stop) * .6 + 1.5) * Math.max(.15, Math.cos(angDiff(want, v.yaw))); v.speed += clamp(tgt - v.speed, -12 * dt, 5 * dt); }
  const nx = v.pos.x + Math.sin(v.yaw) * v.speed * dt, nz = v.pos.z + Math.cos(v.yaw) * v.speed * dt;
  // só bloqueia o passo que ENTRA num prédio (o que se afasta passa, mesmo encostado — a vaga fica entre os hangares)
  if (!buildings.some(b => { if (!b.alive) return false; const dn = Math.hypot(nx - b.pos.x, nz - b.pos.z); return dn < b.radius + v.radius && dn < Math.hypot(v.pos.x - b.pos.x, v.pos.z - b.pos.z); })) { v.pos.x = nx; v.pos.z = nz; }
  else v.speed *= .5;
  v.pos.y = Math.max(groundAt(v.pos.x, v.pos.z), region.water - 1.2); // anda pela água rasa (é à prova d'água)
  v.group.quaternion.setFromUnitVectors(_up, normalAt(v.pos.x, v.pos.z, _a)); v.group.rotateY(v.yaw);
}
function pickPerson(u, v) {
  const p = u.m.position; TR.cargo = { person: u, x: p.x, z: p.z, cy: p.y, cvy: 0, carried: true, spin: u.m.rotation.y }; u.civ.st = 'beam'; infPlay(u, 'run'); sfx('power', .45, v.pos);
  if (!RESC.beamTip) { RESC.beamTip = true; radio('Civil no feixe! Desça e solte a menos de 5 m do chão: de alto a queda mata.'); }
}
function personCargo(v, o, dt, holding) {
  const u = o.person, gy = heightAt(o.x, o.z);
  if (holding) { const ty = v.pos.y - 5.5; o.x += (v.pos.x - o.x) * Math.min(1, 3 * dt); o.z += (v.pos.z - o.z) * Math.min(1, 3 * dt); o.cy += clamp(ty - o.cy, -20 * dt, 12 * dt); o.cvy = 0; o.spin += dt * .8; }
  else { o.cvy -= 14 * dt; o.cy += o.cvy * dt;
    if (o.cy <= gy) { const fall = -o.cvy; TR.cargo = null; u.m.position.set(o.x, gy, o.z);
      if (fall > 12) civDie(u, 'O civil caiu de muito alto. Solte mais perto do chão!');
      else if (inRescueZone(o.x, o.z)) civSafe(u);
      else { u.civ.st = 'wait'; infPlay(u, 'idle'); }
      return; } }
  u.m.position.set(o.x, Math.max(o.cy, gy), o.z); u.m.rotation.y = o.spin;
}
function civSafe(u, quiet) { u.civ.st = 'safe'; u.civ.t = 0; RESC.saved++; if (!quiet) { radio(`Civil em segurança (${RESC.saved}/${RESC.total}).`); sfx('beep'); } }
function civDie(u, msg) { if (u.civ.st === 'dead' || u.civ.st === 'gone') return; if (TR.cargo && TR.cargo.person === u) TR.cargo = null; u.civ.st = 'dead'; RESC.lost++; infPlay(u, 'death'); radio(`${msg} (${RESC.lost} perdido${RESC.lost > 1 ? 's' : ''})`); }
async function loadInfantry() {
  if (INF.tried) return; INF.tried = true;
  if (!INF_ON) { INF.loadErr = 'infantaria desligada (INF_ON = false)'; return; } // nem pede o arquivo
  try {
    const ok = await fetch('assets/models/infantaria.glb', { method: 'HEAD' }).then(r => r.ok).catch(() => false);
    if (!ok) { INF.loadErr = 'sem assets/models/infantaria.glb'; return; }
    const [{ GLTFLoader }, SU] = await Promise.all([import('three/addons/loaders/GLTFLoader.js'), import('three/addons/utils/SkeletonUtils.js')]);
    const gltf = await new GLTFLoader().loadAsync('assets/models/infantaria.glb');
    INF.src = gltf.scene; INF.clips = gltf.animations; INF.clone = SU.clone; INF.mats = {};
    const bb = new THREE.Box3().setFromObject(INF.src), hgt = bb.max.y - bb.min.y || 1; INF.scale = 1.8 / hgt; // ~1,80 m
    const wc = infClip(['walk']); if (wc) { INF.climbClip = wc.clone(); INF.climbClip.name = 'Climb'; } // escalar = passos de caminhada na vertical
    INF.ready = true;
  } catch (e) { INF.loadErr = String(e && e.message || e); console.warn('Infantaria não carregada:', INF.loadErr); }
}
// paleta do modelo (Quaternius, CC0): faixas de cima para baixo = pele, olhos, cabelo, camisa, calça.
// Cada papel ganha seu uniforme; pele e cabelo variam por pessoa.
const INF_PAL = { tecnico: { shirt: '#e0711a', pants: '#5d3412', hat: '#f2c21b' }, soldado: { shirt: '#5c6b3a', pants: '#3b4528', hat: '#4d5a30' },
  civil: { shirts: ['#2f6fb0', '#b03a3a', '#d8b040', '#e8e4dc', '#3a8a5a', '#8a4ab0'], pants: '#34405a', hat: null } }; // civis do resgate: roupa comum, sem capacete
const INF_SKIN = ['#f0c8a2', '#c99468', '#8f6040', '#5e3d27'], INF_HAIR = ['#24180f', '#5a3a1e', '#141414', '#7a5428'];
function infMat(role, k) {
  const P = INF_PAL[role] || INF_PAL.tecnico, key = role + k % (P.shirts ? 12 : 4); if (INF.mats[key]) return INF.mats[key];
  const cv = document.createElement('canvas'); cv.width = 8; cv.height = 64; const c = cv.getContext('2d');
  for (const [a, b, col] of [[0, .188, INF_SKIN[k % 4]], [.188, .344, '#222222'], [.344, .53, INF_HAIR[(k + 1) % 4]], [.53, .718, P.shirts ? P.shirts[k % P.shirts.length] : P.shirt], [.718, 1, P.pants]]) {
    c.fillStyle = col; c.fillRect(0, Math.round(a * 64), 8, Math.round((b - a) * 64) + 1); }
  const t = new THREE.CanvasTexture(cv); t.flipY = INF.flipPal ?? true; t.colorSpace = THREE.SRGBColorSpace; t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false;
  return INF.mats[key] = new THREE.MeshStandardMaterial({ map: t, roughness: .85, metalness: 0 });
}
function mkHat(h, col) { // capacete de obra/combate (h = altura da cabeça, em metros)
  const g = new THREE.Group(), m = new THREE.MeshStandardMaterial({ color: col, roughness: .45, metalness: .1 });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(h * .62, 16, 8, 0, TAU, 0, Math.PI / 2), m); g.add(dome);
  const brim = new THREE.Mesh(new THREE.CylinderGeometry(h * .75, h * .75, h * .06, 20), m); brim.position.y = h * .02; g.add(brim);
  const ridge = new THREE.Mesh(new THREE.BoxGeometry(h * .12, h * .1, h * 1.05), m); ridge.position.y = h * .57; g.add(ridge);
  g.traverse(o => { if (o.isMesh) o.castShadow = true; }); return g;
}
function infClip(names) { for (const n of names) { const c = INF.clips.find(c => c.name.toLowerCase().includes(n)); if (c) return c; } return INF.clips[0]; }
function spawnInfantry(n = 3, role = 'tecnico', at = null) {
  if (!INF.ready) return [];
  const hb = at ? { pos: at } : buildings.find(b => b.name === 'Hangar' && b.alive && tmB(b) === 'A') || buildings[0]; if (!hb) return [];
  const made = [];
  for (let i = 0; i < n; i++) {
    const k = INF.units.length, m = INF.clone(INF.src); m.scale.setScalar(INF.scale);
    m.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; o.material = infMat(role, k); } });
    m.position.set(hb.pos.x + rand(-6, 6), region.baseH, hb.pos.z + rand(-6, 6)); if (at) m.position.y = heightAt(m.position.x, m.position.z);
    world.add(m); m.updateMatrixWorld(true);
    const head = m.getObjectByName('Head'), top = m.getObjectByName('HeadTop_End');
    if (head && top && (INF_PAL[role] || INF_PAL.tecnico).hat) { // capacete preso no osso da cabeça (acompanha as animações)
      const hp = head.getWorldPosition(V3()), tp = top.getWorldPosition(V3()), hh = Math.max(.15, tp.distanceTo(hp));
      const hat = mkHat(hh, (INF_PAL[role] || INF_PAL.tecnico).hat); world.add(hat);
      hat.position.copy(tp).addScaledVector(V3(0, 1, 0), -hh * .42); hat.quaternion.copy(m.quaternion); hat.updateMatrixWorld(true); head.attach(hat);
    }
    const mix = new THREE.AnimationMixer(m), act = {};
    for (const [key, names] of [['idle', ['idle', 'stand']], ['walk', ['walk']], ['run', ['run', 'walk']], ['work', ['work', 'interact', 'repair', 'punch', 'use']], ['death', ['death', 'die']], ['jump', ['jump']]]) { const c = infClip(names); if (c) act[key] = mix.clipAction(c); }
    if (act.death) { act.death.setLoop(THREE.LoopOnce, 1); act.death.clampWhenFinished = true; }
    if (INF.climbClip) { act.climb = mix.clipAction(INF.climbClip); act.climb.timeScale = .7; }
    const u = { m, mix, act, cur: null, tgt: null, role, speed: 3.2 };
    infPlay(u, 'idle'); INF.units.push(u); made.push(u);
  }
  return made;
}
function infPlay(u, k) { const a = u.act[k] || u.act.idle; if (!a || u.cur === a) return; a.reset().fadeIn(.25).play(); if (u.cur) u.cur.fadeOut(.25); u.cur = a; }
function updateInfantry(dt) { // técnicos andam até o prédio mais danificado e consertam (nunca combatem)
  for (const u of INF.units) {
    u.mix.update(dt);
    if (u.role === 'civil') { civStep(u, dt); continue; }
    if (u.job) { if (JOBS.includes(u.job)) { techJob(u, u.job, dt); continue; } u.job = null; u.onCart = false; u.hop = null; u.yl = null; u.m.position.y = Math.max(heightAt(u.m.position.x, u.m.position.z), region.baseH); }
    if (!u.tgt || !u.tgt.alive || u.tgt.hp >= u.tgt.maxHp) { u.tgt = null; let worst = .97; for (const b of buildings) if (b.alive && !b.civil && tmB(b) === 'A' && b.hp / b.maxHp < worst) { worst = b.hp / b.maxHp; u.tgt = b; } }
    if (!u.tgt) { infPlay(u, 'idle'); continue; }
    const dx = u.tgt.pos.x - u.m.position.x, dz = u.tgt.pos.z - u.m.position.z, d = Math.hypot(dx, dz), stop = (u.tgt.radius || 6) + 1.5;
    if (d > stop) { infPlay(u, 'walk'); u.m.position.x += dx / d * u.speed * dt; u.m.position.z += dz / d * u.speed * dt; u.m.rotation.y = Math.atan2(dx, dz) + (INF.yawOff || 0); u.m.position.y = Math.max(heightAt(u.m.position.x, u.m.position.z), region.baseH); }
    else { infPlay(u, 'work'); infFaceTo(u, u.tgt.pos.x, u.tgt.pos.z); u.tgt.hp = Math.min(u.tgt.maxHp, u.tgt.hp + u.tgt.maxHp * .006 * dt); }
  }
}
// ---- técnicos numa ordem de serviço da torre: vão no carrinho; um sobe a escada do pedestal e a quina do corpo
// até o teto, ao lado do holofote, e trabalha lá em cima; o outro opera o guincho ao lado do carrinho.
// A torre só trava (gira para a posição de manutenção) enquanto o técnico passa da escada para o teto e volta.
const MAINT_YAW = -46 * DEG; // quina dianteira-direita do corpo virada para a escada do pedestal (+Z)
const _iw = V3(), _iw2 = V3();
function infFaceTo(u, x, z) { u.m.rotation.y = Math.atan2(x - u.m.position.x, z - u.m.position.z) + (INF.yawOff || 0); }
function infStep(u, p, dt, sp, anim) { // anda no plano até p (x,z); true quando chegou
  const dx = p.x - u.m.position.x, dz = p.z - u.m.position.z, d = Math.hypot(dx, dz);
  if (d < .12) return true;
  const s = Math.min(sp * dt, d); u.m.position.x += dx / d * s; u.m.position.z += dz / d * s;
  u.m.rotation.y = Math.atan2(dx, dz) + (INF.yawOff || 0); infPlay(u, anim || (sp > 4 ? 'run' : 'walk')); return false;
}
function infClimb(u, y, dt, sp = 2.0) { // sobe/desce na vertical até y; true quando chegou
  const dy = y - u.m.position.y; if (Math.abs(dy) < .04) { u.m.position.y = y; return true; }
  u.m.position.y += Math.sign(dy) * Math.min(Math.abs(dy), sp * dt); infPlay(u, 'climb'); return false;
}
// contorna o pedestal (quadrado de meia-largura H no referencial da torre): devolve os cantos a visitar entre a e b
function pedRoute(a, b, H = 5.4) {
  const hit = (p, q) => { for (let k = 0; k <= 1; k += .04) { const x = p.x + (q.x - p.x) * k, z = p.z + (q.z - p.z) * k; if (Math.abs(x) < H - .4 && Math.abs(z) < H - .4) return true; } return false; };
  if (!hit(a, b)) return [];
  const C = [[H, H], [-H, H], [-H, -H], [H, -H]].map(([x, z]) => ({ x, z })), L = (p, q) => Math.hypot(q.x - p.x, q.z - p.z);
  let best = null, bl = 1e9;
  for (const c1 of C) if (!hit(a, c1) && !hit(c1, b) && L(a, c1) + L(c1, b) < bl) { bl = L(a, c1) + L(c1, b); best = [c1]; }
  if (best) return best;
  for (const c1 of C) for (const c2 of C) if (c1 !== c2 && !hit(a, c1) && !hit(c1, c2) && !hit(c2, b) && L(a, c1) + L(c1, c2) + L(c2, b) < bl) { bl = L(a, c1) + L(c1, c2) + L(c2, b); best = [c1, c2]; }
  return best || [];
}
function upPath(j, from) {
  const v = j.v, g = v.group, G = region.baseH - v.pos.y; g.updateMatrixWorld(true); const fl = g.worldToLocal(from.clone()), P = [];
  for (const q of pedRoute(fl, { x: 0, z: 4.5 })) P.push({ k: 'w', x: q.x, y: G, z: q.z });
  P.push({ k: 'w', x: 0, y: G, z: 4.5 }, { k: 'c', x: 0, y: -.9, z: 4.5 }, { k: 'lock' }, { k: 'c', x: 0, y: 1.0, z: 4.5 }, { k: 'w', x: 0, y: 1.0, z: 3.95, sp: 1.2 },
    { k: 'c', x: 0, y: 3.9, z: 3.95 }, { k: 'w', x: 0, y: 3.9, z: 3.0, sp: 1.2 }, { k: 'w', x: 0, y: 3.9, z: 1.65, sp: 1.2 }, { k: 'ride' }, { k: 'unlock' });
  return P;
}
function downPath(j) {
  const v = j.v, G = region.baseH - v.pos.y, c = j.cart; c.updateMatrixWorld(true); v.group.updateMatrixWorld(true);
  const P = [{ k: 'lock' }, { k: 'unride' }, { k: 'w', x: 0, y: 3.9, z: 3.0, sp: 1.2 }, { k: 'w', x: 0, y: 3.9, z: 3.95, sp: 1.2 }, { k: 'c', x: 0, y: 1.0, z: 3.95 },
    { k: 'w', x: 0, y: 1.0, z: 4.5, sp: 1.2 }, { k: 'unlock' }, { k: 'c', x: 0, y: G, z: 4.5 }];
  const bl = v.group.worldToLocal(c.localToWorld(V3(2.1, 0, -1.55)));
  for (const q of pedRoute({ x: 0, z: 4.5 }, bl)) P.push({ k: 'w', x: q.x, y: G, z: q.z });
  return P;
}
function infPath(u, j, dt) { // executa os passos da escalada; true quando acabou
  const v = j.v, w = u.path && u.path[0]; if (!w) return true;
  if (u.yl) { v.m.yaw.updateMatrixWorld(true); u.m.position.copy(v.m.yaw.localToWorld(_iw.copy(u.yl))); }
  if (w.k === 'lock') {
    if (!j.lockMsg && v === player) { j.lockMsg = true; radio('Torre girando para a posição de manutenção: técnico na torre!'); }
    v.maint = MAINT_YAW; infPlay(u, 'idle');
    if (!v.alive || (Math.abs(angDiff(v.turYaw ?? v.m.yaw.rotation.y, MAINT_YAW)) < 1.5 * DEG && Math.abs(v.gunPitch || 0) < 3 * DEG)) u.path.shift();
    return false; }
  if (w.k === 'unlock') { v.maint = undefined; u.path.shift(); return false; }
  if (w.k === 'ride') { v.m.yaw.updateMatrixWorld(true); u.yl = v.m.yaw.worldToLocal(u.m.position.clone()); u.path.shift(); return false; }
  if (w.k === 'unride') { u.yl = null; u.path.shift(); return false; }
  v.group.updateMatrixWorld(true); const p = v.group.localToWorld(_iw.set(w.x, w.y, w.z));
  if (w.k === 'w') { u.m.position.y = p.y; if (infStep(u, p, dt, w.sp || 2.4)) u.path.shift(); return false; }
  u.m.position.x = p.x; u.m.position.z = p.z; infFaceTo(u, v.pos.x, v.pos.z); // 'c': escala de frente para a torre
  if (infClimb(u, p.y, dt)) u.path.shift(); return false;
}
// a peça só é encaixada/soldada com o técnico lá em cima (se a ordem tem técnico escalador)
function techUp(j) { const s = j.techs.find(u => u.role2 === 'sobe'); return !s || s.js === 'teto'; }
function techJob(u, j, dt) {
  const c = j.cart, v = j.v, side = u.role2 === 'sobe' ? 1 : -1; c.updateMatrixWorld(true);
  const ride = () => c.localToWorld(_iw.set(side * .7, 1.11, -1.55));
  const beside = () => { const p = c.localToWorld(_iw2.set(side * 2.1, 0, -1.55)); p.y = Math.max(heightAt(p.x, p.z), region.baseH); return p; };
  if (u.hop) { // pulo para cima/para fora do carrinho
    u.hop.t = Math.min(1, u.hop.t + dt / .45); const k = u.hop.t, to = u.hop.on ? ride() : u.hop.to;
    u.m.position.lerpVectors(u.hop.from, to, k); u.m.position.y += Math.sin(k * Math.PI) * .55; infPlay(u, 'idle');
    if (k >= 1) { if (u.hop.on) u.onCart = true; u.hop = null; } return; }
  const atTower = j.st === 'icar' || j.st === 'encaixe' || j.st === 'solda';
  switch (u.js) {
    case 'embarcar': { const b = beside(); u.m.position.y = Math.max(heightAt(u.m.position.x, u.m.position.z), region.baseH);
      if (infStep(u, b, dt, 5)) { u.hop = { from: u.m.position.clone(), t: 0, on: true }; u.js = 'carro'; } return; }
    case 'carro': {
      if (!u.onCart) return;
      u.m.position.copy(ride()); u.m.rotation.y = c.rotation.y + (INF.yawOff || 0); infPlay(u, 'idle');
      if (atTower) { const to = beside().clone(); u.onCart = false; u.hop = { from: u.m.position.clone(), to, t: 0, on: false };
        if (u.role2 === 'sobe' && v.alive) { u.js = 'subindo'; u.path = upPath(j, to); } else u.js = 'operar'; }
      return; }
    case 'subindo': if (infPath(u, j, dt)) u.js = 'teto'; return;
    case 'teto': {
      v.m.yaw.updateMatrixWorld(true); u.m.position.copy(v.m.yaw.localToWorld(_iw.copy(u.yl))); infFaceTo(u, v.pos.x, v.pos.z);
      infPlay(u, atTower ? 'work' : 'idle');
      if (!atTower || !v.alive) { u.js = 'descendo'; u.path = downPath(j); }
      return; }
    case 'descendo': if (infPath(u, j, dt)) u.js = 'embarcar'; return;
    case 'operar': {
      if (!atTower) { u.js = 'embarcar'; return; }
      const p = c.localToWorld(_iw.set(-2.6, 0, 1.4)); p.y = Math.max(heightAt(p.x, p.z), region.baseH); u.m.position.y = p.y;
      if (infStep(u, p, dt, 2.2)) { infFaceTo(u, v.pos.x, v.pos.z); infPlay(u, j.st === 'solda' ? 'idle' : 'work'); }
      return; }
  }
}
// ============================================================ reparo por técnicos (comprados com recursos)
// Cada peça quebrada da torre vira uma ordem de serviço: a peça nova sai do hangar num carrinho, um guincho a iça
// até o topo do pedestal, ela é encaixada e soldada (faíscas + arco de luz azul) e volta a funcionar.
// Com assets/models/infantaria.glb, técnicos importados acompanham o carrinho, sobem a escada e soldam.
const TECH_COST = { minerio: 150, energia: 50 }, TECH_MAX = 4;
const PART_JOB = { // ordem de prioridade: o mais vital primeiro
  metralhadora: { nome: 'metralhadora', custo: { minerio: 100, municao: 40 }, hp: .2, broken: v => v.gunOff, part: v => v.m.gun },
  radar: { nome: 'radar da torre', custo: { minerio: 90, energia: 40 }, hp: .4, broken: v => v.radarOff, part: v => v.m.tRadar },
  misseis: { nome: 'lançadores de mísseis', custo: { minerio: 120, municao: 60 }, hp: .6, broken: v => v.podsOff, part: v => v.m.podParts[0] },
  luz: { nome: 'canhão de luz', custo: { minerio: 60, energia: 20 }, hp: .9, broken: v => !!v.m.sl.userData.hid_quebra, part: v => v.m.sl }
};
const JOBS = [];
function canPay(c) { return Object.entries(c).every(([k, n]) => (G.res[k] || 0) >= n); }
function pay(c) { for (const [k, n] of Object.entries(c)) G.res[k] -= n; }
function costTxt(c) { const ic = { minerio: '⛏', energia: '⚡', municao: '🎯', combustivel: '⛽' }; return Object.entries(c).map(([k, n]) => n + ic[k]).join(' '); }
function buyTech() {
  if (NET.guest) { radio('Só o dono da sala contrata técnicos.'); return; }
  if (G.state !== 'play' || !G.res) return;
  if ((G.techs || 0) >= TECH_MAX) { radio('Equipe de técnicos completa (' + TECH_MAX + ').'); return; }
  if (!canPay(TECH_COST)) { radio('Recursos insuficientes para contratar técnico (' + costTxt(TECH_COST) + ').'); sfx('beep', .4); return; }
  pay(TECH_COST); G.techs = (G.techs || 0) + 1; radio('Técnico contratado! Equipe: ' + G.techs + '/' + TECH_MAX + '.'); sfx('power', .6);
  if (INF.ready) spawnInfantry(1);
}
function mkCart() { // carrinho utilitário de reparo: chassi, cabine, plataforma, giroflex laranja
  const g = new THREE.Group();
  g.add(rbox(2.2, .5, 4.2, .15, M.dark, 0, .75, 0), rbox(2.0, 1.2, 1.3, .2, M.paint || M.camo, 0, 1.55, 1.35));
  g.add(mesh(new THREE.BoxGeometry(1.7, .55, .06), M.glass, 0, 1.75, 2.02));
  g.add(box(2.1, .12, 2.6, M.metal, 0, 1.05, -.75));
  const wheels = []; for (const x of [-1.1, 1.1]) for (const z of [-1.3, 1.3]) { const w = cyl(.42, .42, .32, 12, M.track || M.dark, x, .42, z); w.rotation.z = Math.PI / 2; g.add(w); wheels.push(w); }
  const bc = mesh(new THREE.SphereGeometry(.18, 10, 8), new THREE.MeshBasicMaterial({ color: '#ff9a2e' }), 0, 2.3, 1.35); g.add(bc);
  g.userData.wheels = wheels; g.userData.beacon = bc; shadowAll(g); return g;
}
function startJob(v, key) {
  const J = PART_JOB[key], hg = buildings.find(b => b.name === 'Hangar' && b.alive && tmB(b) === 'A') || buildings.find(b => b.alive && tmB(b) === 'A');
  if (!hg) return;
  pay(J.custo);
  const orig = J.part(v), rep = orig.clone(true); rep.visible = true;
  // a peça nova vai no carrinho SEM luz: a cópia do holofote levava a luz (com sombra) junto, e uma luz a mais no meio da
  // missão recompila todos os shaders (~20 s parado quando os técnicos saíam do hangar). Também volta das camadas escondidas.
  { const drop = []; rep.traverse(o => { o.visible = true; if (o.isLight || o.isSprite || o.material === BEAM_MAT) drop.push(o); /* halo e feixe também ficam: peça no carrinho não brilha */ if (o.userData.hideWhy) { o.layers.mask = o.userData.layers0 ?? 1; delete o.userData.hideWhy; delete o.userData.layers0; } });
    for (const o of drop) o.removeFromParent(); delete rep.userData.hid_quebra; }
  orig.getWorldPosition(_e); orig.getWorldQuaternion(_q0);
  const cart = mkCart(), y0 = region.baseH;
  const start = V3(hg.pos.x, y0, hg.pos.z).addScaledVector(V3(-hg.pos.x, 0, -hg.pos.z).normalize(), hg.radius + 4);
  const dir = V3(v.pos.x - start.x, 0, v.pos.z - start.z), L = dir.length(); dir.normalize();
  const stop = V3(v.pos.x, y0, v.pos.z).addScaledVector(dir, -6.5);
  cart.position.copy(start); cart.rotation.y = Math.atan2(dir.x, dir.z); world.add(cart);
  world.add(rep); rep.scale.copy(orig.getWorldScale(_d)); rep.quaternion.copy(_q0);
  const job = { v, key, J, orig, rep, cart, start, stop, dir, mount: _e.clone(), q: _q0.clone(), st: 'ida', t: 0, crane: null, cable: null, light: null, techs: [] };
  JOBS.push(job);
  radio('Ordem de serviço: ' + J.nome + ' (' + costTxt(J.custo) + '). Peça nova saindo do hangar.'); sfx('beep', .6);
  for (const u of INF.units) if (!u.job && job.techs.length < 2) { u.job = job; u.role2 = job.techs.length ? 'opera' : 'sobe'; u.js = 'embarcar'; u.onCart = false; u.hop = null; u.yl = null; u.path = null; job.techs.push(u); }
}
function weldSparks(p, k) {
  FIRE.spawn(p.x, p.y, p.z, 0, 0, 0, .06, 1.4, .8, 3, 4, 6, 1.5, 2.5, 5, 1, 0, 0); // clarão azul do arco
  for (let i = 0; i < 6 * k; i++) FIRE.spawn(p.x, p.y, p.z, rand(-4, 4), rand(1, 5), rand(-4, 4), rand(.3, .7), .28, .06, 5, 3.6, 1.6, 2.5, .8, .1, 1, .2, -12); // faíscas que caem
  if (Math.random() < .3) SMOKE.spawn(p.x, p.y + .2, p.z, rand(-.3, .3), rand(.6, 1.2), rand(-.3, .3), rand(.3, .6), .6, 2, .6, .62, .66, .5, .5, .5, .35, .4, -1);
}
function updateRepairs(dt) {
  if (G.state !== 'play' || !G.res) return;
  // abre ordens: técnico livre + peça quebrada + recursos
  const busy = JOBS.length;
  if ((G.techs || 0) > busy) for (const v of vehicles) {
    if (v.cls !== 'turret' || !v.alive || !v.m.podParts || JOBS.some(j => j.v === v)) continue;
    for (const key of Object.keys(PART_JOB)) { const J = PART_JOB[key]; if (!J.broken(v)) continue;
      if (canPay(J.custo)) { startJob(v, key); } else if (!v['warn_' + key]) { v['warn_' + key] = true; radio('Sem recursos para consertar ' + J.nome + ' (' + costTxt(J.custo) + ').'); }
      break; }
  }
  for (let i = JOBS.length - 1; i >= 0; i--) {
    const j = JOBS[i]; j.t += dt;
    const c = j.cart, wh = c.userData.wheels; c.userData.beacon.visible = (G.time * 3 % 1) < .5;
    if (!j.v.alive && j.st !== 'volta') { // torre destruída no meio do conserto: guincho e cabo saem, a luz da solda apaga; a peça só volta se ainda estava no carrinho
      if (j.st !== 'ida' && j.rep) { world.remove(j.rep); j.rep = null; } for (const o of [j.crane, j.cable]) if (o) world.remove(o); j.crane = j.cable = null;
      if (j.light && j.light.follow && j.light.follow.pos === j.mount) { j.light.peak = 0; j.light.follow = null; } j.light = null; j.st = 'volta'; }
    if (j.st === 'ida' || j.st === 'volta') {
      const tgt = j.st === 'ida' ? j.stop : j.start, d = Math.hypot(tgt.x - c.position.x, tgt.z - c.position.z);
      const wait = j.techs.some(u => !u.onCart || u.hop); // o carrinho espera os técnicos subirem
      const sp = wait ? 0 : Math.min(9, d * 2); if (d > .3 && sp > 0) { c.position.x += (tgt.x - c.position.x) / d * sp * dt; c.position.z += (tgt.z - c.position.z) / d * sp * dt;
        c.rotation.y = Math.atan2(tgt.x - c.position.x, tgt.z - c.position.z); for (const w of wh) w.rotation.x += sp * dt / .42; }
      c.position.y = Math.max(heightAt(c.position.x, c.position.z), region.baseH);
      if ((j.st === 'ida' || j.st === 'volta') && j.rep) { c.updateMatrixWorld(true); j.rep.position.copy(c.localToWorld(_d.set(0, 1.6, -.75))); }
      if (j.st === 'ida' && d <= .3 && !wait) { j.st = 'icar'; j.t = 0;
        // guincho: braço tipo turco preso na borda do pedestal, com cabo
        const cr = new THREE.Group(); cr.add(box(.3, 3.2, .3, M.paint || M.metal, 0, 1.6, 0), box(.25, .25, 3.0, M.paint || M.metal, 0, 3.1, -1.3), cyl(.25, .25, .3, 10, M.dark, 0, 3.1, -2.7));
        const top = j.v.pos.y - 1.4; cr.position.set(j.v.pos.x + j.dir.x * -3.6, top, j.v.pos.z + j.dir.z * -3.6); cr.rotation.y = Math.atan2(j.dir.x, j.dir.z); shadowAll(cr); world.add(cr); j.crane = cr;
        j.cable = cyl(.03, .03, 1, 5, M.dark, 0, 0, 0); world.add(j.cable); j.from = j.rep.position.clone(); sfx('clink', .6); }
      if (j.st === 'volta' && d <= .3 && !wait) { world.remove(c); if (j.rep) world.remove(j.rep); JOBS.splice(i, 1); j.v.maint = undefined;
        for (const u of j.techs) { u.job = null; u.onCart = false; u.hop = null; u.yl = null; const s2 = u.role2 === 'sobe' ? 1 : -1; c.localToWorld(u.m.position.set(s2 * 2.1, 0, -1.55)); u.m.position.y = Math.max(heightAt(u.m.position.x, u.m.position.z), region.baseH); }
        continue; }
    } else if (j.st === 'icar' || j.st === 'encaixe') {
      const hook = j.crane.localToWorld(_d.set(0, 2.9, -2.7));
      if (j.st === 'icar') { const k = smooth(0, 1, j.t / 6); j.rep.position.set(j.from.x + (hook.x - j.from.x) * k, j.from.y + (hook.y - 1.2 - j.from.y) * k, j.from.z + (hook.z - j.from.z) * k);
        j.rep.position.x += Math.sin(j.t * 2.3) * .15 * (1 - k); if (j.t > 6 && techUp(j)) { j.st = 'encaixe'; j.t = 0; j.hookP = j.rep.position.clone(); } }
      else { const k = smooth(0, 1, j.t / 2.5); j.rep.position.lerpVectors(j.hookP, j.mount, k); j.rep.quaternion.slerp(j.q, k);
        if (j.t > 2.5) { j.st = 'solda'; j.t = 0; j.light = grabLight({ pos: j.mount }, '#9fd8ff', 0, 99); sfx('clink', .8); } }
      const a = j.rep.position, L = Math.max(.1, hook.distanceTo(a)); j.cable.position.lerpVectors(hook, a, .5); j.cable.scale.set(1, L, 1); j.cable.lookAt(hook); j.cable.rotateX(Math.PI / 2);
    } else if (j.st === 'solda') {
      const pts = [j.mount.clone().add(_d.set(rand(-.8, .8), rand(-.4, .2), rand(-.8, .8)))];
      if (Math.random() < .85) { weldSparks(pts[0], 1); if (j.light && j.light.follow && j.light.follow.pos === j.mount) j.light.peak = rand(8, 40); }
      if (Math.random() < .25) sfx('weld', .35, j.mount);
      if (j.t > 7) { // pronto: peça original volta a funcionar
        world.remove(j.rep); world.remove(j.crane); world.remove(j.cable); j.rep = j.crane = j.cable = null; if (j.light && j.light.follow && j.light.follow.pos === j.mount) { j.light.peak = 0; j.light.follow = null; } j.light = null;
        restorePart(j.v, j.key); j.st = 'volta'; j.t = 0;
        radio(j.J.nome.charAt(0).toUpperCase() + j.J.nome.slice(1) + ' reinstalado e funcionando!'); sfx('power', .8);
      }
    }
  }
}
function restorePart(v, key) {
  const J = PART_JOB[key]; v.hp = Math.max(v.hp, v.maxHp * J.hp);
  v.wOff = v.wOff || [];
  if (key === 'luz') { hidePart(v.m.sl, 'quebra', false); const h = VEH_LIGHTS.find(h => h.v === v && h.kind === 'tower'); if (h) { h.dead = false; h.L.userData.dead = false; if (h.L.shadow) h.L.shadow.autoUpdate = true; applyVehLights(); FLARES_DIRTY = true; } }
  if (key === 'misseis') { v.podsOff = false; v.wOff[1] = false; for (const pg of v.m.podParts) pg.visible = true; }
  if (key === 'radar') { v.radarOff = false; v.m.tRadar.visible = true; }
  if (key === 'metralhadora') { v.gunOff = false; v.wOff[0] = false; v.m.gun.visible = true; }
  v['warn_' + key] = false;
}
function clearRepairs() { for (const j of JOBS) { if (j.v) j.v.maint = undefined; for (const o of [j.cart, j.rep, j.crane, j.cable]) if (o) world.remove(o); if (j.light) { j.light.peak = 0; j.light.follow = null; } } JOBS.length = 0; }
// torre se desmonta em estágios: 80% holofote (em updateVehLightsFrame), 50% lançadores de mísseis, 30% radar
function turretStages(dt) {
  for (const v of vehicles) {
    if (v.cls !== 'turret' || !v.alive || !v.m.podParts) continue;
    if (v.m.rdish && !v.radarOff) v.m.rdish.rotation.y += dt * 2.5;
    const f = v.hp / v.maxHp;
    if (f < .5 && !v.podsOff) { v.podsOff = true; v.wOff = v.wOff || []; v.wOff[1] = true;
      for (const pg of v.m.podParts) { pg.getWorldPosition(_e); explode(_e, 1.3, { debris: true }); pg.visible = false; }
      if (v === player) { radio('Lançadores de mísseis destruídos!'); sfx('alarm', .6); } }
    if (f < .1 && !v.gunOff && v.m.gun) { v.gunOff = true; v.wOff = v.wOff || []; v.wOff[0] = true; v.m.gun.getWorldPosition(_e); explode(_e, 1.2, { debris: true }); v.m.gun.visible = false;
      if (v === player) { radio('Metralhadora destruída! A torre está desarmada.'); sfx('alarm', .8); } }
    if (f < .3 && !v.radarOff) { v.radarOff = true; v.m.tRadar.getWorldPosition(_e); explode(_e, .9, { debris: true }); v.m.tRadar.visible = false;
      if (v === player) { radio('Radar da torre destruído! Sem contatos no minimapa e sem mira assistida.'); sfx('alarm', .6); } }
  }
}
// P136: poeira iluminada dentro dos feixes (faróis e holofote), andando no sentido para onde a luz aponta
function beamMotes(dt) {
  if (!(S.particles > 0) || G.paused || G.state !== 'play') return;
  for (const h of VEH_LIGHTS) {
    if (!h.beam || !h.beam.visible || h.dead || !h.v.alive || !(h.L.intensity > 0)) continue;
    h.L.getWorldPosition(_e); if (_e.distanceTo(camera.position) > 110) continue;
    h.mAcc = (h.mAcc || 0) + dt * (h.kind === 'tower' ? 14 : 6) * S.particles; if (h.mAcc < 1) continue;
    h.L.target.getWorldPosition(_d); _d.sub(_e).normalize();
    const len = h.kind === 'tower' ? 90 : 34, tn = Math.tan(Math.min(.5, h.L.angle || .3)) * .75;
    _c.set(_d.z, 0, -_d.x); if (_c.lengthSq() < 1e-4) _c.set(1, 0, 0); _c.normalize(); _b.crossVectors(_d, _c);
    while (h.mAcc >= 1) { h.mAcc -= 1; const t = rand(.06, .8) * len, r = t * tn * Math.sqrt(Math.random()), a = rand(0, TAU), sp = rand(.6, 2.2);
      const x = _e.x + _d.x * t + (_c.x * Math.cos(a) + _b.x * Math.sin(a)) * r, y = _e.y + _d.y * t + (_c.y * Math.cos(a) + _b.y * Math.sin(a)) * r, z = _e.z + _d.z * t + (_c.z * Math.cos(a) + _b.z * Math.sin(a)) * r;
      if (y < heightAt(x, z) + .2) continue;
      FIRE.spawn(x, y, z, _d.x * sp + rand(-.2, .2), _d.y * sp + rand(-.15, .15), _d.z * sp + rand(-.2, .2), rand(1.4, 2.8), .14, .24, 1.5, 1.4, 1.2, 1.1, 1, .85, .45, .15, 0); }
  }
}
function updateVehLightsFrame(dt) {
  beamMotes(dt);
  for (const h of VEH_LIGHTS) {
    if (h.kind !== 'tower' || !h.v.alive || h.dead) continue;
    if (h.halo.userData.facing && h.halo.visible) { // halo some quando a lente vira de costas ou fica atrás da torre
      h.L.getWorldPosition(_e); h.L.target.getWorldPosition(_d); _d.sub(_e).normalize(); _c.copy(camera.position).sub(_e).normalize();
      const f = smooth(-.05, .45, _d.dot(_c)); h.halo.material.opacity = .8 * f; }
    if (h.v.hp < h.v.maxHp * .8 && G.state === 'play') { // 1ª peça a cair: o canhão de luz estoura com a torre abaixo de 80%
      const sl = h.v.m.sl; sl.getWorldPosition(_e);
      killLight(h.L); h.halo.visible = h.beam.visible = false; h.dead = true; FLARES_DIRTY = true;
      explode(_e, 1.1, { debris: true });
      hidePart(sl, 'quebra', true); // o farol se desfaz; sobra só o garfo vazio (a luz fica, apagada: ver hidePart)
      if (h.v === player) { radio('Holofote da torre destruído!'); sfx('alarm', .5); }
      continue;
    }
    const sl = h.v.m.sl; sl.getWorldPosition(_e);
    let tgt = (player === h.v && G.lock && G.lock.alive && !G.lock.dying) ? G.lock : null;
    if (!tgt) { // segue o inimigo hostil mais próximo (aéreo tem prioridade)
      let bd = 900;
      for (const e of enemies) { if (!e.alive || e.dying || !e.hostile) continue; const d = e.pos.distanceTo(_e) * (e.def && e.def.air === false ? 1.4 : 1); if (d < bd) { bd = d; tgt = e; } }
    }
    if (tgt) _f.copy(tgt.pos); else { const a = G.time * .35 + h.v.pos.x; _f.set(_e.x + Math.sin(a) * 120, _e.y + 25 + Math.sin(a * 2.3) * 15, _e.z + Math.cos(a) * 120); }
    if (h.v.m.slYaw) { // garfo (giro) + farol (inclinação): duas juntas, sem atravessar a estrutura
      const yw = h.v.m.slYaw, loc = yw.parent.worldToLocal(_f.clone()), k = 1 - Math.exp(-(tgt ? 7 : 2) * dt);
      const dx = loc.x - yw.position.x, dz = loc.z - yw.position.z, dy = loc.y - yw.position.y - sl.position.y;
      yw.rotation.y += angDiff(Math.atan2(dx, dz), yw.rotation.y) * k;
      const pt = clamp(Math.atan2(dy, Math.hypot(dx, dz)), -.25, 1.3);
      sl.rotation.x += (-pt - sl.rotation.x) * k;
    } else {
      _q0.copy(sl.quaternion); sl.lookAt(_f);
      sl.quaternion.copy(_q0.slerp(sl.quaternion, 1 - Math.exp(-(tgt ? 7 : 2) * dt)));
    }
  }
}
// qualidade adaptativa: se o FPS ficar baixo por alguns segundos, reduz a resolução interna (até 60%); se sobrar, volta
const DYN = { k: 1, acc: 0, n: 0, t: 0 };
function adaptQuality(rawDt) {
  if (S.autoQ === false || G.state !== 'play' || G.paused) return;
  DYN.acc += rawDt; DYN.n++; DYN.t += rawDt;
  if (DYN.t < 3) return;
  const fps = DYN.n / DYN.acc; DYN.acc = DYN.n = DYN.t = 0;
  let k = DYN.k;
  if (fps < 30 && k > .6) k = Math.max(.6, k - .1);
  else if (fps > 55 && k < 1) k = Math.min(1, k + .1);
  if (k !== DYN.k) { DYN.k = k; applyGfx(); }
}
function frame() {
  requestAnimationFrame(frame);
  if (G.loading) { clock.getDelta(); return; } // missão carregando: nada anda nem é desenhado
  const rawDt = clock.getDelta(), dt = Math.min(rawDt, .05);
  adaptQuality(rawDt);
  pollPad(dt); edgeTurn(dt);
  { const want = cursorMode() && !document.pointerLockElement && G.state === 'play' && !G.paused && !gfxOpen ? 'none' : ''; if (canvas.style.cursor !== want) canvas.style.cursor = want; }
  const running = G.state === 'play' && (!G.paused || NET.on) && !NET.wait; // em rede o menu não para a partida
  if (NET.on && G.paused) { for (const k in keys) keys[k] = false; mouse.b0 = mouse.b2 = false; }
  if (running && AIM.on && AIM.speed > 1) simStep(Math.round((AIM.speed - 1) * Math.max(1, dt * 30)));
  if ((G.aiPT = (G.aiPT || 0) + 1) % 20 === 0) renderAiPanel(true);
  if (G.state === 'play' && !G.paused) approachAlerts(dt);
  updateAiBeams(); updateNextArrow(); updateMarks(); updateCamFill();
  if (G.state === 'play' && player && player.alive && S.gunAssist > 0 && player.def.weapons.some(w => w.kind === 'bullet')) { // cruz fica vermelha e se fecha: rajada vai perseguir
    const on = !!gunAssistTarget(camera.position, 600, player.vel); if (on !== G.magOn) { G.magOn = on; $('cross').classList.toggle('mag', on); } }
  if (running) {
    updatePlayer(dt);
    for (const e of enemies.slice()) updateEnemy(e, e.slow ? dt * e.slow : dt);
    updateProjectiles(dt);
    updateCollisions(dt);
    updateMission(dt);
    updateCamera(dt);
    computeAim(dt);
    updateHud(dt);
  } else if (G.state !== 'play') {
    // câmera de vitrine no menu, com escaramuças ao fundo
    menuAng += dt * .05;
    camera.position.set(Math.sin(menuAng) * 190, region.baseH + 60, Math.cos(menuAng) * 190);
    camera.lookAt(0, region.baseH + 8, 0);
    menuFire -= dt;
    if (menuFire <= 0) { menuFire = rand(1.2, 3); const a = rand(0, TAU), r = rand(40, 160); const x = Math.cos(a) * r, z = Math.sin(a) * r; explode(V3(x, heightAt(x, z) + rand(0, 30), z), rand(.8, 2), { debris: true }); }
    for (const e of enemies.slice()) updateEnemy(e, e.slow ? dt * e.slow : dt);
    if (G.state === 'menu') menuAi(dt);
    if (G.state === 'menu' && enemies.filter(e => e.kind === 'fighter' && e.alive).length < 4 && buildings.length) { const f = spawnEnemy('fighter');
      // nasce ATRÁS da câmera e passa por ela rumo à base: o jogador vê a traseira (motores com estrela) e o mergulho de metralhadora
      if (Math.random() < .7) { _a.set(camera.position.x, 0, camera.position.z).normalize(); const sd = rand(-80, 80);
        f.pos.set(_a.x * rand(300, 380) - _a.z * sd, region.baseH + rand(70, 110), _a.z * rand(300, 380) + _a.x * sd); f.vel.set(-_a.x, -.25, -_a.z).multiplyScalar(80);
        f.state = 'attack'; f.target = menuAiPick(); } else f.pos.multiplyScalar(.5); }
  }
  if (NET.on) netFrame(dt);
  if (running && G.state === 'play') updateWear(dt);
  if (running || G.state !== 'play') { updateBasePower(dt); updateFx(dt); SMOKE.update(dt); FIRE.update(dt); updateLights(dt); for (const a of animators) a(dt); }
  // sombra segue a câmera/jogador
  const center = (G.state === 'play' && player) ? player.pos : _a.set(0, region.baseH, 0);
  const tx = S.shadowRange * 2 / (+S.shadowRes || 2048);
  _c.set(Math.round(center.x / tx) * tx, center.y, Math.round(center.z / tx) * tx);
  _b.copy(_c).addScaledVector(sunDir, 600);
  sun.position.copy(_b); sun.target.position.copy(_c);
  sky.position.copy(camera.position);
  updateSky(dt); updateFlares(); updateShipStars(); updateShotStars(); updateTreeLOD(); updateLandmarks(dt); updateLane(dt); updateBaseLod(); updateShadowLod(dt);
  if (player && S.searchlight && G.state === 'play') {
    const v = player; const p = _c.copy(v.pos); p.y += v.def.cam.pivot + 1;
    spot.position.copy(p); spot.target.position.copy(G.aimPoint);
    spot.intensity = v.alive ? Math.min(9000, spot.intensity + 36000 * dt) : Math.max(0, spot.intensity - 36000 * dt); // carcaça: o holofote apaga em 0,25 s e volta no próximo veículo (só intensidade)
  } else if (S.searchlight) { spot.intensity = 9000; spot.position.set(0, region.baseH + 30, 0); spot.target.position.set(Math.sin(menuAng * 3) * 80, region.baseH, Math.cos(menuAng * 3) * 80); }
  updateVehLightsFrame(dt); if (G.state === 'play') { turretStages(dt); updateRepairs(dt); } if (INF.units.length && G.state === 'play' && !G.paused) updateInfantry(dt);
  if (G.state === 'play' && !G.paused) updateVehDamage(dt);
  // sombras das luzes coloridas: uma luz atualizada por quadro (economiza 3/4 do custo)
  frameNo++; const cl = COLOR_LIGHTS[frameNo % COLOR_LIGHTS.length]; if (cl.castShadow) cl.shadow.needsUpdate = true;
  // sombra do sol a cada 2 quadros (medido na t5: −4 ms por quadro). A matriz da sombra só muda quando o mapa é redesenhado,
  // então ela não escorrega; num salto da câmera (troca de veículo, início de missão) redesenha na hora.
  if (sun.castShadow && ((frameNo & 1) === 0 || sun.target.position.distanceToSquared(SUN_SH) > 400)) { sun.shadow.needsUpdate = true; SUN_SH.copy(sun.target.position); }
  updateEngineSound();
  composer.render(dt);
  if (frameNo % 60 === 0 && safeLevel < 3 && clock.elapsedTime < 30) blackWatch(); // readPixels trava a GPU: só checa no começo
}

// ============================================================ MULTIJOGADOR (salas em rede.js)
// Cada PC simula o PRÓPRIO veículo, a câmera e os próprios tiros (resposta imediata). Quem criou a sala (anfitrião) simula
// todo o resto: inimigos, ondas, unidades das pistas, prédios e objetivos. O acerto é decidido por quem atirou; o dano no
// veículo de um jogador é aplicado no PC dele. Os outros veem cópias ("fantasmas": só o desenho, sem dano).
// Equipe: todo o código trata 'A' como "a minha". No convidado da equipe B os rótulos são trocados (netSw), então a base B
// vira a "A" dele e mira, radar, recursos e marcadores funcionam sem mudar nada.
const netSw = t => NET.eq === 'A' ? t : t === 'A' ? NET.eq : t === NET.eq ? 'A' : t;
const NET_J = ['hull', 'body', 'turret', 'yaw', 'pitch', 'rws', 'rwsYaw'];
const NET_COOP = ['c1', 'c2', 'c3', 'c4', 'c5', 't2', 't3', 't4', 't5', 't6', 't7', 't8', 't9'];
const r1 = x => Math.round(x * 10) / 10, r3 = x => Math.round(x * 1000) / 1000, fin = (...a) => a.every(Number.isFinite);
const _netQ = new THREE.Quaternion(), _netV = V3();
function netJoints(v) { return v.nj || (v.nj = NET_J.map(k => v.m[k]).filter((o, i, a) => o && o.isObject3D && o !== v.group && a.indexOf(o) === i)); }
function netEv(...x) { NET.q.push(x); }
function netReseed(k) { if (NET.seed) Math.random = mulberry(NET.seed + Math.round(k) * 7919); }
// mapas das salas: mesmo gerador de terreno da campanha, com outra semente, relevo, nível da água e cores
const NET_MAPAS = [REGIONS[0],
  { id: 'vale', name: 'Vale Alagado', seed: 21, amp: 80, mount: 170, baseH: 22, water: 2, spawnAz: 35, pal: { sand: '#7d7a55', low: '#2f5a2a', mid: '#3f6234', high: '#5f6a50', cliff: '#46423a', peak: '#8d9484' } },
  { id: 'chapada', name: 'Chapada Vermelha', seed: 45, amp: 105, mount: 230, baseH: 24, water: -30, spawnAz: 35, pal: { sand: '#b07a4a', low: '#9a5a34', mid: '#8a4a2c', high: '#7a4030', cliff: '#5e2e22', peak: '#b58a6a' } },
  { id: 'gelada', name: 'Serra Gelada', seed: 88, amp: 135, mount: 300, baseH: 22, water: -10, spawnAz: 35, pal: { sand: '#a9b4bd', low: '#c3ced6', mid: '#b3bfc9', high: '#d5dde3', cliff: '#5c6670', peak: '#f2f6f9' } }];
const netMapa = id => NET_MAPAS.find(m => m.id === id) || NET_MAPAS[0];
const NET_CLIMAS = Object.keys(PRESETS).filter(k => !k.startsWith('Foto') && k !== 'Sombras extremas');
// ---- início: o anfitrião monta a escalação e a semente; os dois lados constroem o mesmo mundo
function netBegin() {
  const s = Rede.R.sala; if (!Rede.R.dono || !s || NET.on) return;
  const m = netMission(s.modo, s.missao), rost = s.jog.map(j => ({ id: j.id, nick: j.nick, eq: j.eq, kind: j.veic }));
  const ai = s.modo === 'coop' ? m.vehicles.filter(k => Rede.VEIC_REDE.concat('turret').includes(k) && !rost.some(r => r.kind === k) && (k === 'turret' || s.veics.includes(k))) : ['turret'];
  for (const k of ai) rost.push({ id: 'H', nick: '', eq: 'A', kind: k, ai: true });
  const cfg = { k: 'comeca', modo: s.modo, missao: s.missao, mapa: s.mapa, clima: s.clima, seed: 1 + (Math.random() * 1e9 | 0), rost: rost.slice(0, VEH_MAX) };
  Rede.partida(true); Rede.manda(cfg); netStart(cfg);
}
const netMission = (modo, id) => modo === 'moba' ? MOBA_TEST : modo === 'moba4' ? MOBA_ALI : COOP.find(m => m.id === id) || MISSIONS.find(m => m.id === id && NET_COOP.includes(m.id)) || MISSIONS.find(m => m.id === 't3');
function netStart(c) {
  if (!c || !Array.isArray(c.rost) || !Number.isFinite(c.seed) || c.rost.length > VEH_MAX || c.rost.some(r => !r || !Object.hasOwn(MAKE, r.kind) || !['A', 'B'].includes(r.eq))) return;
  const host = Rede.R.dono, me = c.rost.findIndex(r => r.id === Rede.R.eu); if (me < 0) return;
  if (AIM.on) setAiMode(false); G.bot = false; if (gfxOpen) toggleGfx(false); Rede.R.jogando = true;
  const hum = c.rost.filter(r => !r.ai).length, m0 = netMission(c.modo, c.missao);
  Object.assign(NET, { on: true, host, guest: !host, me, eq: c.rost[me].eq, rost: c.rost.map(r => ({ id: String(r.id), kind: r.kind, eq: r.eq, ai: !!r.ai, nick: Rede.limpo(r.nick, 16) })), modo: c.modo, mapa: netMapa(c.mapa), seed: c.seed, wait: true, waitT: performance.now(), apply: false, ghost: false, fwd: false,
    nid: 0, map: new Map(), q: [], shots: [], moved: new Map(), ready: new Set(), resp: 0, tV: 0, tE: 0, tB: 0, tO: 0, sentReady: false, grp: '', obj: '', pl: {}, hum, over: false, hash: '', hashBad: null, pend: null, placar: null });
  const m = Object.assign({}, m0, { vehicles: NET.rost.map(r => r.kind), support: undefined, remote: true }); if (NET_CLIMAS.includes(c.clima)) { m.preset = c.clima; m.waves = m.waves && m.waves.map(w => ({ ...w, sky: undefined })); }
  if (c.modo === 'coop') { m.waveMul = (m0.waveMul || 1.35) * (1 + .4 * (hum - 1)); m.bossHp = (m0.bossHp || 1) * (1 + .5 * (hum - 1)); } // mais gente, mais inimigos
  else if (c.modo === 'moba') m.objectives = [{ type: 'protect', min: .03, label: 'Sua base' }, { type: 'baseB', label: 'Destrua a base inimiga (siga as luzes da pista)' }];
  const R0 = Math.random; try { netReseed(1); startMission(m); } finally { Math.random = R0; NET.seed = 0; }
  NET.env = ENV.list.slice(); NET.env.forEach((o, i) => { o.ni = i; });
  let h = 7; for (const o of NET.env) h = (Math.imul(h, 31) + Math.round(o.x * 10) * 7 + Math.round(o.z * 10)) | 0; NET.hash = h + ':' + NET.env.length + ':' + buildings.length;
  for (const b of buildings) b.nh = Math.round(b.hp);
  if (NET.guest) { // o que o anfitrião simula chega pela rede: limpa o que a missão criou aqui e troca os rótulos de equipe
    for (const e of enemies.slice()) if (!e.netV) removeEnemy(e); for (const u of LW.allies) world.remove(u.mesh); LW.allies.length = 0;
    if (NET.eq !== 'A') for (const b of buildings) b.team = netSw(tmB(b));
  }
  hideBanner(); showBanner('ESPERANDO OS OUTROS JOGADORES');
}
// chamado dentro do startMission, logo depois de criar os veículos: dono, equipe e vaga de cada um
function netVehicles() { vehicles.forEach((v, i) => netDress(v, i)); }
function netDress(v, i) {
  const r = NET.rost[i]; v.ni = i; v.gen = v.gen || 0; v.nick = r.nick; v.team = netSw(r.eq); v.net = i === NET.me || (r.ai && NET.host) ? null : r.ai ? 'H' : r.id; v.nj = null;
  const used = new Set(), order = VEH[v.kind].cls === 'turret' ? [v.kind] : ['heli', 'jet', 'drone'].includes(v.kind) ? ['heli', 'jet', 'drone', 'saucer'] : ['tank', 'corisco', 'hover', 'bigfoot', 'heavy'];
  for (let j = 0; j < i; j++) if (NET.rost[j].eq === r.eq && NET.rost[j].pad) used.add(NET.rost[j].pad);
  r.pad = r.pad || (!used.has(v.kind) && v.kind) || order.find(k => !used.has(k)) || v.kind;
  const p = PADS[r.pad], T = r.eq === 'B' ? BASE_B : null; let x = p[0], z = p[1], yaw = p[2];
  if (T) { const c = Math.cos(T.rot), s = Math.sin(T.rot); x = T.x + p[0] * c - p[1] * s; z = T.z + p[0] * s + p[1] * c; yaw -= T.rot; }
  if (VEH[v.kind].cls !== 'turret') { v.pos.y += heightAt(x, z) - region.baseH; v.pos.x = x; v.pos.z = z; v.yaw = v.aimYaw = yaw; if (v.cls === 'tank' && v.m.hull) v.m.hull.rotation.y = yaw; else v.group.rotation.y = yaw; }
  v.pad = [x, z, yaw]; v.np = null;
  if (v.net && v.team !== 'A') netProxy(v);
}
function netProxy(v) { // veículo de jogador inimigo também entra na lista de inimigos: mira, trava, radar, torres e robôs o enxergam
  const mesh0 = new THREE.Object3D(); mesh0.userData.stars = [];
  const e = { kind: 'pveh', def: { name: v.nick || v.def.name, air: v.cls === 'heli', mass: v.def.mass, radius: v.radius, size: 3, score: 300, atk: 0, cam: v.def.cam }, mesh: mesh0, pos: v.pos, vel: v.vel, radius: v.radius, dying: false, t: -1e9, cd: 1e9, role: 'lane', hostile: true, team: v.team, netV: v,
    get hp() { return v.hp; }, set hp(x) { }, get maxHp() { return v.maxHp; }, get alive() { return v.alive && vehicles.includes(v); }, set alive(x) { } };
  v.proxy = e; enemies.push(e);
}
function netDropProxy(v) { const i = enemies.indexOf(v.proxy); if (i >= 0) enemies.splice(i, 1); v.proxy = null; if (G.lock && G.lock.netV === v) { G.lock = null; G.locked = false; G.lockP = 0; } if (G.sel && G.sel.netV === v) G.sel = null; }
// veículo novo no lugar do destruído. As luzes do velho saem e as do novo entram juntas: o número de luzes não muda (não recompila)
function netRespawn(i, at) { // at = [x, z]: volta onde caiu (socorrido por um amigo), com 60% da vida
  const old = vehicles[i]; if (!old) return null; const gen = old.gen + 1; netDropProxy(old); old.wreckFall = null; old.alive = false;
  world.remove(old.group); for (let k = VEH_LIGHTS.length - 1; k >= 0; k--) if (VEH_LIGHTS[k].v === old) VEH_LIGHTS.splice(k, 1);
  const blind = G.tech && G.tech.blind; if (blind && i !== NET.me) G.tech.blind = false;
  const v = createVehicle(old.kind); if (blind) G.tech.blind = true; vehicles.pop(); vehicles[i] = v; v.gen = gen; netDress(v, i);
  if (at) { v.pos.y += heightAt(at[0], at[1]) - heightAt(v.pos.x, v.pos.z); v.pos.x = at[0]; v.pos.z = at[1]; v.hp = v.maxHp * .6; }
  disposeDeep(old.group);
  if (i === NET.me) { player = v; G.camInit = false; G.lock = null; G.locked = false; G.zoom = 1; G.autoAim = false; G.autoTgt = null; G.crashFail = null; G.failT = 0; camera.position.copy(v.pos).add(_a.set(0, 8, -15)); hideBanner(); }
  applyVehLights(); renderVehPanel(); return v;
}
function netKillVeh(v) { if (!v.alive) return; v.alive = false; v.hp = 0; explode(v.pos, 3.2, { debris: true }); wreckVehicle(v); netDropProxy(v); if (v.nick) radio(v.nick + ' foi destruído.'); }
// ---- tiros: cada um avisa os seus; os outros desenham o fantasma
function netShot(p, o) {
  if (NET.apply || o.ghost || (NET.guest && o.owner !== 'p') || NET.shots.length > 160) return;
  NET.shots.push({ p, r: [o.kind, netSw(p.team || (o.owner === 'p' ? 'A' : 'B')), r1(o.pos.x), r1(o.pos.y), r1(o.pos.z), r1(o.vel.x), r1(o.vel.y), r1(o.vel.z), r1(o.life || 3), r3(o.gravity || 0), o.maxSpeed || 0, o.splash || 0, o.orb ? 1 : 0] });
}
function netFlushShots() {
  if (!NET.shots.length) return; const a = [], b = [];
  for (const { p, r } of NET.shots) { let t = 0; const T = p.target || p.gseek; if (T) t = T.netV ? 'v' + T.netV.ni : T.nid ? 'n' + T.nid : T.ni !== undefined && vehicles[T.ni] === T ? 'v' + T.ni : 0;
    r.push(t, r3(p.boost || 0), r3(p.turn || 0), p.aimPt ? [r1(p.aimPt.x), r1(p.aimPt.y), r1(p.aimPt.z)] : 0); (p.kind === 'bullet' || p.kind === 'plasma' ? a : b).push(r); }
  NET.shots.length = 0; if (a.length) Rede.manda({ k: 't', l: a }, true); if (b.length) Rede.manda({ k: 't', l: b });
}
function netGhosts(l) {
  if (!Array.isArray(l)) return;
  for (const r of l.slice(0, 200)) { if (!Array.isArray(r) || !Object.hasOwn(PGEO, r[0]) || !fin(r[2], r[3], r[4], r[5], r[6], r[7], r[8])) continue;
    const t = netSw(r[1]), tg = typeof r[13] === 'string' ? r[13][0] === 'v' ? vehicles[+r[13].slice(1)] : NET.map.get(+r[13].slice(1)) : null;
    const p = spawnProjectile({ pos: V3(r[2], r[3], r[4]), vel: V3(r[5], r[6], r[7]), owner: hostile('A', t) ? 'e' : 'p', kind: r[0], dmg: 0, splash: r[11] ? 1 : 0, life: Math.min(20, r[8]), gravity: +r[9] || 0, maxSpeed: +r[10] || 200, orb: !!r[12], src: 'lane', team: t, ghost: true });
    if (tg && r[0] === 'missile') p.target = tg; if (r[14]) p.boost = +r[14]; if (r[15]) p.turn = +r[15]; if (Array.isArray(r[16]) && r[16].length === 3 && fin(...r[16])) p.aimPt = V3(...r[16]);
    const d = camDist(_netV.set(r[2], r[3], r[4])); if (d < 220) sfx(r[0] === 'bullet' ? 'gun' : r[0] === 'plasma' ? 'plasma' : 'lob', r[0] === 'bullet' || r[0] === 'plasma' ? .2 : .45, _netV.clone()); }
}
// ---- retrato dos veículos
function netVehRow(v) {
  const q = v.group.quaternion, r2 = x => Math.round(x * 100) / 100, a = [v.ni, v.gen, v.alive ? 1 : 0, Math.ceil(v.hp), Math.round(v.maxHp), r2(v.pos.x), r2(v.pos.y), r2(v.pos.z), r1(v.vel.x), r1(v.vel.y), r1(v.vel.z), r3(v.yaw), r3(q.x), r3(q.y), r3(q.z), r3(q.w), r1(v.speed || 0)];
  for (const o of netJoints(v)) a.push(r3(o.rotation.x), r3(o.rotation.y), r3(o.rotation.z)); return a;
}
function netVehIn(l, from) {
  if (!Array.isArray(l)) return;
  for (const r of l) { if (!Array.isArray(r) || !fin(...r) || r.length < 17) continue; const i = r[0]; let v = vehicles[i]; const R = NET.rost[i]; if (!v || !R || i === NET.me || (NET.host && (R.ai || R.id !== from))) continue;
    if (r[1] > v.gen && r[2]) { v = netRespawn(i); v.gen = r[1]; } else if (r[1] < v.gen) continue;
    if (!v.alive) { if (!r[2]) { v.fell = [r[5], r[7]]; if (NET.host) v.nrow = r; } continue; } v.hp = r[3]; v.maxHp = Math.max(1, r[4]); if (!r[2]) { if (NET.host) v.nrow = r; netKillVeh(v); continue; }
    v.np = { r, t: performance.now() }; if (NET.host) v.nrow = r; }
}
function netVehStep(v, dt) {
  const n = v.np; if (!n || !v.alive || !v.net) return; const r = n.r, age = Math.min(.25, (performance.now() - n.t) / 1000);
  _netV.set(r[5] + r[8] * age, r[6] + r[9] * age, r[7] + r[10] * age); const k = 1 - Math.exp(-14 * dt);
  if (v.pos.distanceToSquared(_netV) > 1600) v.pos.copy(_netV); else v.pos.lerp(_netV, k);
  v.vel.set(r[8], r[9], r[10]); v.speed = r[16]; v.yaw = r[11]; v.group.quaternion.slerp(_netQ.set(r[12], r[13], r[14], r[15]).normalize(), k);
  netJoints(v).forEach((o, j) => { const b = 17 + j * 3; if (r.length < b + 3) return; o.rotation.x += angDiff(r[b], o.rotation.x) * k; o.rotation.y += angDiff(r[b + 1], o.rotation.y) * k; o.rotation.z += angDiff(r[b + 2], o.rotation.z) * k; });
  if (v.m.rotor) v.m.rotor.rotation.y += dt * 32; if (v.m.trot) v.m.trot.rotation.x += dt * 45; for (const w of v.m.wheels || []) w.rotation.x += v.speed / (v.m.wheelR || 1.25) * dt;
}
// ---- inimigos e unidades das pistas
const netEnt = e => { const q = e.mesh.quaternion, p = e.pos; return [e.nid, r1(p.x), r1(p.y), r1(p.z), Math.round(q.x * 99), Math.round(q.y * 99), Math.round(q.z * 99), Math.round(q.w * 99), Math.ceil(e.hp)]; };
function netEntsOut() {
  const L = [], seen = new Set();
  const put = (e, team) => { if (!e.nid) { e.nid = ++NET.nid; NET.map.set(e.nid, e); const l = e.lane; netEv('n', e.nid, e.kind || (l.st === LW_UNIT.heavy ? 'crawler' : 'buggy'), team, l ? (l.st === LW_UNIT.heavy ? 'heavy' : 'light') : 0, Math.round(e.maxHp), e.armored ? 1 : 0, e.ptype || 0, r1(e.pos.x), r1(e.pos.y), r1(e.pos.z)); }
    seen.add(e.nid); L.push(netEnt(e)); };
  for (const e of enemies) if (e.alive && !e.dying && !e.netV) put(e, tmE(e));
  for (const u of LW.allies) if (u.alive) put(u, 'A');
  for (const id of NET.map.keys()) if (!seen.has(id)) { NET.map.delete(id); netEv('r', id); }
  netFlushEv(); for (let i = 0; i < L.length || !i; i += 60) Rede.manda({ k: 's', g: r3(G.time), e: L.slice(i, i + 60), v: i ? undefined : vehicles.map(v => v.net ? v.nrow : netVehRow(v)).filter(Boolean) }, true);
}
function netNew(nid, kind, team, lane, maxHp, arm, ptype, x, y, z) {
  if (!Number.isInteger(nid) || NET.map.has(nid) || !fin(x, y, z, maxHp) || !(Object.hasOwn(ENEMY, kind) || kind === 'power')) return;
  const t = netSw(team), pos = V3(x, y, z), k = lane === 'heavy' ? 'crawler' : 'buggy'; let e, mesh0; if (lane && !LW_UNIT[lane]) return;
  if (lane && LW.on) { const tpl = team === 'A' ? LW.tplA[lane] : team === 'C' ? LW.tplC && LW.tplC[lane] : team === 'D' ? LW.tplD && LW.tplD[k] : LW.tplB[k]; if (!tpl) return; mesh0 = tpl.clone(); }
  if (t === 'A' && kind !== 'power') { mesh0 ||= ENEMY[kind].mk ? ENEMY[kind].mk() : TEMPL[kind].clone(); mesh0.position.copy(pos); world.add(mesh0);
    e = { team: 'A', mesh: mesh0, pos: mesh0.position, vel: V3(), hp: maxHp, maxHp, radius: lane ? LW_UNIT[lane].r : ENEMY[kind].radius, alive: true, laneUnit: true, lane: { team: 'A', st: LW_UNIT[lane || 'light'] } }; LW.allies.push(e); }
  else { e = spawnEnemy(kind, { pos, mesh: mesh0, ptype: ptype || undefined }); if (arm) armorUp(e); e.maxHp = e.hp = maxHp;
    if (lane) { e.lane = { team: t, st: LW_UNIT[lane], bot: team === 'A' || team === 'C' }; e.role = 'lane'; e.hostile = hostile('A', t); } else if (LW.on && kind !== 'power') { e.team = t; e.hostile = hostile('A', t); } }
  e.nid = nid; e.np = null; NET.map.set(nid, e);
}
function netEntsIn(l) { if (!Array.isArray(l)) return; const now = performance.now();
  for (const r of l) { const e = Array.isArray(r) && r.length >= 9 && fin(...r) && NET.map.get(r[0]); if (!e || e.dying) continue; const o = e.np, dt = o ? (now - o.t) / 1000 : 0, n = { x: r[1], y: r[2], z: r[3], q: new THREE.Quaternion(r[4], r[5], r[6], r[7]).normalize(), vx: 0, vy: 0, vz: 0, t: now };
    if (dt > .01 && dt < 1) { const f = .5; n.vx = lerp(o.vx, clamp((n.x - o.x) / dt, -160, 160), f); n.vy = lerp(o.vy, clamp((n.y - o.y) / dt, -160, 160), f); n.vz = lerp(o.vz, clamp((n.z - o.z) / dt, -160, 160), f); } e.hp = r[8]; e.np = n; } }
function netEntStep(e, dt) { const n = e.np; if (!n || e.dying) return; const age = Math.min(.25, (performance.now() - n.t) / 1000), k = 1 - Math.exp(-12 * dt);
  _netV.set(n.x + n.vx * age, n.y + n.vy * age, n.z + n.vz * age); if (e.pos.distanceToSquared(_netV) > 2500) e.pos.copy(_netV); else e.pos.lerp(_netV, k); e.mesh.quaternion.slerp(n.q, k); e.vel.set(n.vx, n.vy, n.vz); }
function netGone(nid, how) { // how: 0 = abatido, 1 = explodiu, 2 = só sumiu
  const e = NET.map.get(nid); if (!e) return; NET.map.delete(nid);
  if (e.laneUnit) { e.alive = false; if (how < 2) explode(e.pos, 1.3, { debris: true }); world.remove(e.mesh); const i = LW.allies.indexOf(e); if (i >= 0) LW.allies.splice(i, 1); return; }
  if (how === 0 && e.def.air && e.kind !== 'drone' && e.kind !== 'dropship') { e.dying = true; e.hostile = false; e.t = 0; e.spin = rand(-4, 4); enemyGlowOff(e); explode(e.pos, e.def.size * .7, {}); if (G.lock === e) { G.lock = null; G.locked = false; } return; }
  if (how < 2) explode(e.pos, e.kind === 'dropship' ? 9 : e.def.size, { debris: true }); removeEnemy(e);
}
function netKilled(e, how) { if (!e.nid || !NET.map.has(e.nid)) return; NET.map.delete(e.nid); netEv('k', e.nid, how); }
// ---- eventos (canal com garantia)
function netFlushEv() { if (NET.moved.size) { for (const o of NET.moved.values()) if (o.alive) NET.q.push(['m', o.ni, Math.round(o.x * 100) / 100, Math.round(o.z * 100) / 100]); NET.moved.clear(); } while (NET.q.length) Rede.manda({ k: 'e', l: NET.q.splice(0, 300) }); }
function netEvIn(l, from) {
  if (!Array.isArray(l)) return; const rel = [];
  for (const x of l) { if (!Array.isArray(x)) continue; const [k, a, b, c, d, f] = x;
    if (k === 'x' || k === 'm') { const o = NET.env[a]; if (NET.host) rel.push(x); if (!o || !o.alive) continue; NET.apply = true; try { if (k === 'x') destroyEnv(o, V3(o.x + rand(-1, 1), o.y, o.z + rand(-1, 1)), !!b); else if (fin(b, c)) propMove(o, b - o.x, c - o.z); } finally { NET.apply = false; } }
    else if (k === 'h') { const v = vehicles[a]; if (!v || !(b > 0) || b > 5000) continue; if (a === NET.me) damagePlayer(b); else if (NET.host) hurtVehicle(v, b / (v.net ? (v.def.armor ?? 1) : 1)); }
    else if (NET.host) {
      if (k === 'M') { coopMark(NET.map.get(a), from); continue; }
      if (k !== 'q' && !(b > 0)) continue;
      const own = NET.rost.find(r => r.id === from); G.curSrc = 'net'; G.curSrcV = from; G.curOwner = 'p'; G.curTeam = own ? own.eq : 'A';
      try { if (k === 'd') { const e = NET.map.get(a); if (e && b < 5000) { if (e.laneUnit) lwHurt(e, b); else damageEnemy(e, b); } }
        else if (k === 'b') { const q = buildings[a]; if (q && b < 20000) damageBuilding(q, b, fin(c, d, f) ? V3(c, d, f) : q.pos.clone(), !!x[6]); }
        else if (k === 'q') { const e = NET.map.get(a); if (e && e.kind === 'power') { NET.map.delete(a); netEv('k', a, 2); removeEnemy(e); } } } finally { G.curSrc = G.curSrcV = G.curOwner = G.curTeam = null; } }
    else if (k === 'M') { const e = NET.map.get(a); if (typeof b === 'string') coopMark(e, b); }
    else if (k === 'n') netNew(...x.slice(1)); else if (k === 'k') netGone(a, b); else if (k === 'r') netGone(a, 2);
    else if (k === 'b') netBld(a, b); else if (k === 'o') netObjIn(x);
    else if (k === 'a' && a && fin(a.A, a.B, a.C, a.D)) { Object.assign(TEAM.grp, { A: a.A, B: a.B, C: a.C, D: a.D }); dipSync(); } }
  if (rel.length) Rede.manda({ k: 'e', l: rel }, false, null, from);
}
function netBld(i, hp) { const b = buildings[i]; if (!b || !Number.isFinite(hp) || !b.alive) return; NET.apply = true;
  try { if (hp < b.hp) damageBuilding(b, hp <= 0 ? b.hp + 1 : b.hp - hp, V3(b.pos.x + rand(-1, 1) * b.radius, b.pos.y + rand(.1, .5) * b.height, b.pos.z + rand(-1, 1) * b.radius), true); if (b.alive) b.hp = Math.max(1, hp); } finally { NET.apply = false; } }
function netObjIn([, l, kills, score, wave]) { if (!Array.isArray(l) || NET.eq !== 'A') return; l.forEach(([p, d], i) => { const o = objectives[i]; if (!o) return; o.prog = +p || 0; if (d && !o.done) { radio('Objetivo concluído: ' + o.label); sfx('beep'); } o.done = !!d; }); G.kills = +kills || 0; G.score = +score || 0; G.wave = +wave || 0; }
// ---- passo por quadro
function netFrame(dt) {
  if (!NET.on) return; const now = performance.now();
  if (NET.wait) { // todos carregam antes de começar
    if (G.loading || G.state !== 'play') return;
    if (!NET.sentReady) { NET.sentReady = true; if (NET.guest) Rede.manda({ k: 'pronto', h: NET.hash }); }
    if (NET.host && (NET.ready.size >= NET.rost.filter(r => !r.ai && r.id && r.id !== Rede.R.eu).length || now - NET.waitT > 120000)) { Rede.manda({ k: 'vai' }); netGo(); }
    return; }
  if (G.state !== 'play') return;
  for (const v of vehicles) if (v.net) netVehStep(v, dt);
  if (NET.guest) { for (const e of enemies) netEntStep(e, dt); for (const u of LW.allies) netEntStep(u, dt);
    if (player && player.alive) for (const e of enemies.slice()) if (e.kind === 'power' && e.alive && e.pos.distanceTo(player.pos) < 9) collectPower(e); }
  // veículo destruído: volta sozinho na vaga da base
  if (player && !player.alive && !NET.over && !G.ended) { const co = NET.modo === 'coop', at = [player.pos.x, player.pos.z];
    if (!NET.resp) { NET.resp = now + (co ? (G.mission.coop && G.mission.coop.volta || 12) * 1000 : 8000); NET.soc = 0; }
    const help = co && vehicles.find(v => v !== player && v.nick && v.alive && netHelpD(at, v)); NET.soc = help ? NET.soc + dt : Math.max(0, NET.soc - dt);
    const s = Math.ceil((NET.resp - now) / 1000), dry = heightAt(at[0], at[1]) > region.water + .5;
    if (NET.soc >= 3) { NET.resp = 0; netRespawn(NET.me, dry ? at : null); radio(help ? help.nick + ' pôs você de pé!' : 'De volta ao combate!'); }
    else if (s > 0) showBanner(help ? 'SOCORRO: ' + Math.round(NET.soc / 3 * 100) + '%' : 'NOVO VEÍCULO EM ' + s); else { NET.resp = 0; netRespawn(NET.me); } } else NET.resp = 0;
  coopFrame(dt);
  if (now - NET.tV >= 50) { NET.tV = now; netFlushShots(); if (NET.guest) { netFlushEv(); Rede.manda({ k: 's', v: [netVehRow(player)] }, true); } }
  if (!NET.host) return;
  if (now - NET.tE >= 66) { NET.tE = now; netEntsOut(); }
  if (now - NET.tB >= 250) { NET.tB = now; buildings.forEach((b, i) => { const h = b.alive ? Math.max(1, Math.round(b.hp)) : 0; if (h !== b.nh) { b.nh = h; netEv('b', i, h); } }); }
  if (now - NET.tO >= 500) { NET.tO = now; const o = [objectives.map(q => [q.prog || 0, q.done ? 1 : 0]), G.kills, G.score, G.wave || 0], s = JSON.stringify(o); if (s !== NET.obj) { NET.obj = s; netEv('o', ...o); }
    if (TEAM.on) { const g = JSON.stringify(TEAM.grp); if (g !== NET.grp) { NET.grp = g; netEv('a', { ...TEAM.grp }); } } }
}
function netGo() { NET.wait = false; hideBanner(); radio(NET.modo === 'coop' ? 'Todos prontos. Missão em conjunto: quem cair volta da base em ' + (G.mission.coop && G.mission.coop.volta || 12) + ' s, ou na hora se um amigo parar ao lado.' : 'Todos prontos. Destruiu o veículo? Outro sai da base em 8 s.'); lockPointer(); }
function netGuestMission(dt) { // convidado: o anfitrião cuida de ondas, objetivos e fim
  const m = G.mission; G.time += dt; updateResources(dt); G.failT = 0;
  if (m.hints && hintIdx < m.hints.length && G.time >= m.hints[hintIdx].t) { if (!m.moba) showHint(m.hints[hintIdx].txt); hintIdx++; }
}
function netHostMission() {
  if (G.failT > 0 && !G.ended) { G.failT = 0; G.failReason = ''; hideBanner(); G.bannerFail = false; } // perder o veículo não encerra a partida
  if (G.ended) return;
  if (NET.modo === 'coop') { if (!vehicles.some((v, i) => NET.rost[i].id && !NET.rost[i].ai && v.alive)) { G.ended = true; G.failT = 2.5; G.failReason = 'Todos os jogadores caíram ao mesmo tempo.'; } }
  else if (objectives.some(o => o.type !== 'protect' && o.done)) { G.ended = true; G.winT = 2.5; showBanner('VITÓRIA'); }
}
function netEnd(win) { if (NET.over) return; NET.over = true; { const i = coopIdx(G.mission.id); if (win && i >= 0) { if (i + 1 > (+store.get('ch_coop', 0) || 0)) store.set('ch_coop', i + 1); NET.prox = COOP[i + 1] && COOP[i + 1].id; } } const pl = {}; for (const r of NET.rost) if (!r.ai && r.nick) pl[r.nick] = NET.pl[r.id] || 0; NET.placar = pl; if (NET.host) { netFlushEv(); Rede.manda({ k: 'fim', win: !!win, por: G.failReason || '', pl, t: r1(G.time) }); } Rede.partida(false); }
function netStop() { const was = NET.on; Object.assign(NET, { on: false, guest: false, host: false, wait: false, apply: false, ghost: false, fwd: false, eq: 'A', seed: 0 }); if (NET.map) NET.map.clear(); NET.q = []; NET.shots = []; return was; }
function netLeft(id, nick) { if (!NET.on) return; NET.rost.forEach((r, i) => { if (r.id !== id || r.ai) return; r.id = ''; const v = vehicles[i]; if (v) { v.net = 'fora'; if (G.state === 'play') netKillVeh(v); } }); NET.ready.delete(id); if (G.state === 'play') radio((nick || 'Um jogador') + ' saiu da partida.'); }
const netName = id => { const j = Rede.R.sala && Rede.R.sala.jog.find(q => q.id === id); return j ? j.nick : ''; };
Rede.R.aoJogo = (from, x) => {
  if (Rede.R.dono) { // do convidado para o anfitrião
    if (!NET.on) return;
    if (x.k === 'pronto') { NET.ready.add(from); if (x.h !== NET.hash) { NET.hashBad = x.h; console.warn('[rede] mapa diferente em ' + netName(from), NET.hash, x.h); } return; }
    if (NET.wait || NET.over || G.state !== 'play') return;
    if (x.k === 's') netVehIn(x.v, from); else if (x.k === 'e') netEvIn(x.l, from);
    else if (x.k === 't') { const r = NET.rost.find(q => q.id === from); if (!r || !Array.isArray(x.l)) return; for (const q of x.l) if (Array.isArray(q)) q[1] = r.eq; netGhosts(x.l); Rede.manda({ k: 't', l: x.l }, false, null, from); }
    return; }
  if (x.k === 'comeca') { netStart(x); return; }
  if (!NET.on) return;
  if (x.k === 'vai') { if (NET.wait) netGo(); } else if (x.k === 'sai') netLeft(x.id, Rede.limpo(x.nick, 16));
  else if (x.k === 'fim') { if (G.state !== 'play') return; NET.pend = x; G.failReason = NET.eq === 'A' ? Rede.limpo(x.por, 120) : ''; G.time = +x.t || G.time; endMission(NET.eq === 'A' ? !!x.win : !x.win); }
  else if (NET.over || G.state !== 'play') return;
  else if (x.k === 's') { if (Number.isFinite(x.g) && Math.abs(G.time - x.g) > 1) G.time = x.g; netVehIn(x.v); netEntsIn(x.e); }
  else if (x.k === 'e') netEvIn(x.l, 'H'); else if (x.k === 't') netGhosts(x.l); else if (x.k === 'rd') radio(Rede.limpo(x.txt, 200));
};
// aba escondida: o navegador para de desenhar, mas a partida dos outros não pode parar. Um relógio fora da tela segue a simulação
{ let w = null, last = 0; const tick = () => { if (!NET.on || !document.hidden || G.loading) { last = 0; return; } const n = performance.now(), dt = Math.min(.1, last ? (n - last) / 1000 : 1 / 30); last = n; if (G.state === 'play' && !NET.wait) simStep(dt > .05 ? 2 : 1, dt > .05 ? dt / 2 : dt); netFrame(dt); };
  document.addEventListener('visibilitychange', () => { if (document.hidden && NET.on && !w) { const u = URL.createObjectURL(new Blob(['setInterval(()=>postMessage(0),33)'])); w = new Worker(u); URL.revokeObjectURL(u); w.onmessage = tick; } else if (!document.hidden && w) { w.terminate(); w = null; last = 0; } }); }

// ============================================================ CAMPANHA COOPERATIVA (proposta em CAMPANHA-COOPERATIVA.md)
// Missões feitas para equipe. Tudo é decidido no anfitrião; o convidado recebe os números pelos objetivos (prog/done).
// Os lugares (portões, pontos, baterias) saem da semente da partida: iguais em todos os PCs.
const NC = { on: false, gates: [], zones: [], bats: [], dirs: [], aim: null, aimT: 0, msgT: {} };
const COOP = [
  { id: 'c1', cat: 'coop', title: 'Dois Portões', vehicles: [], preset: 'Savana em faixas', heat: .5, dirs: 2, gates: true, waveMul: 1, coop: { portoes: 2 },
    papeis: 'Cada um segura um portão. Combinem quem fica em qual.',
    brief: 'Duas colunas Ossari chegam ao mesmo tempo, uma por portão. Inimigo perto do portão vai derrubando a defesa dele; se um portão cair, a missão acaba.',
    objectives: [{ type: 'waves', label: 'Detenham as três ondas' }, { type: 'portao', i: 0, label: 'Portão Alfa' }, { type: 'portao', i: 1, label: 'Portão Bravo' }, { type: 'protect', min: .3, label: 'Base acima de 30%' }],
    waves: [{ at: 6, grupos: [{ lado: 0, spawn: { buggy: 3 } }, { lado: 1, spawn: { buggy: 3 } }], msg: 'Saqueadores nos dois portões! Um de vocês em cada lado.' },
      { at: 'clear', delay: 6, after: 75, grupos: [{ lado: 0, spawn: { crawler: 2, buggy: 2 } }, { lado: 1, spawn: { crawler: 2, fighter: 2 } }], msg: 'Rastejadores nos dois portões, com caças no Bravo!' },
      { at: 'clear', delay: 6, after: 75, grupos: [{ lado: 0, spawn: { crawler: 3, fighter: 2 } }, { lado: 1, spawn: { crawler: 3, buggy: 2 } }], msg: 'Última onda! Segurem os dois portões.' }],
    hints: [{ t: 2, txt: 'Os portões Alfa e Bravo aparecem marcados na tela. Cada um cuida de um.' }, { t: 30, txt: 'Fique perto do portão sem inimigos por perto: a defesa dele se recupera aos poucos.' }] },
  { id: 'c2', cat: 'coop', title: 'Céu e Chão', vehicles: [], preset: 'Ártico âmbar', heat: .55, dirs: 3, airDirs: 3, waveMul: 1, coop: {},
    papeis: 'Asa: Helicóptero ou Caça contra as naves. Frente: Tanque ou Bigfoot contra a coluna.',
    brief: 'As naves vêm de um lado e os blindados do outro. Quem tentar cobrir os dois não chega a tempo em nenhum.',
    objectives: [{ type: 'waves', label: 'Detenham as três ondas' }, { type: 'protect', min: .4, label: 'Base acima de 40%' }],
    waves: [{ at: 5, grupos: [{ lado: 0, spawn: { crawler: 2, buggy: 2 } }, { lado: 0, giro: 160, spawn: { fighter: 3 } }], msg: 'Coluna pela frente e caças por trás!' },
      { at: 'clear', delay: 6, after: 80, grupos: [{ lado: 1, spawn: { crawler: 3, buggy: 2 } }, { lado: 1, giro: 160, spawn: { bomber: 1, fighter: 3 } }], msg: 'Um Colosso com escolta de um lado, blindados do outro!' },
      { at: 'clear', delay: 6, after: 80, grupos: [{ lado: 2, spawn: { crawler: 4, buggy: 2 } }, { lado: 2, giro: 160, spawn: { bomber: 2, fighter: 3, drone: { n: 3, far: true } } }], msg: 'Ataque final pelos dois lados!' }],
    hints: [{ t: 2, txt: 'Dividam: um olha o céu, o outro segura o chão.' }] },
  { id: 'c3', cat: 'coop', title: 'Olhos do Artilheiro', vehicles: [], preset: 'Oceano noturno', heat: .5, dirs: 2, airDirs: 2, waveMul: 1, coop: { marca: true },
    papeis: 'Um marca: mantém a mira no alvo por 1 segundo. O outro atira no alvo marcado.',
    brief: 'Os Ossari usam um casco que espalha o tiro. Um alvo marcado por um companheiro perde essa proteção por 8 segundos. Ninguém marca para si mesmo.',
    objectives: [{ type: 'waves', label: 'Destruam as três ondas de casco escuro' }, { type: 'protect', min: .35, label: 'Base acima de 35%' }],
    waves: [{ at: 8, grupos: [{ lado: 0, spawn: { crawler: 2, buggy: 2 } }], msg: 'Casco escuro a caminho! Um mira e marca, o outro atira.' },
      { at: 'clear', delay: 6, after: 90, grupos: [{ lado: 1, spawn: { crawler: 3 } }, { lado: 0, spawn: { fighter: 2 } }], msg: 'Rastejadores e caças de casco escuro!' },
      { at: 'clear', delay: 6, after: 90, grupos: [{ lado: 0, spawn: { crawler: 2, bomber: 1 } }, { lado: 1, spawn: { crawler: 2, buggy: 2 } }], msg: 'Última onda, com um Colosso escuro!' }],
    hints: [{ t: 2, txt: 'Mantenha a mira em cima do inimigo por 1 segundo para marcá-lo para o seu amigo. Não precisa atirar.' }, { t: 14, txt: 'Alvo MARCADO por um amigo: seus tiros causam muito mais dano nele.' }] },
  { id: 'c4', cat: 'coop', title: 'Socorro na Pista', vehicles: ['turret'], preset: 'Crepúsculo vermelho', heat: .6, dirs: 2, airDirs: 2, waveMul: 1, coop: { zonas: 2, volta: 40 },
    papeis: 'Fiquem juntos. Quem cair só volta rápido se o outro chegar perto.',
    brief: 'Dois pontos avançados, longe da base, precisam ser segurados. O reforço demora 40 segundos, mas um companheiro parado ao lado do veículo caído o põe de pé em 3.',
    objectives: [{ type: 'zona', i: 0, n: 45, label: 'Segurem o primeiro ponto' }, { type: 'zona', i: 1, n: 60, label: 'Segurem o segundo ponto' }, { type: 'protect', min: .3, label: 'Base acima de 30%' }],
    waves: [{ at: 20, grupos: [{ zona: 1, spawn: { buggy: 3, crawler: 1 } }], msg: 'Saqueadores vindo para o ponto!' },
      { at: 'clear', delay: 4, after: 40, grupos: [{ zona: 1, spawn: { crawler: 2, fighter: 2 } }], msg: 'Rastejadores e caças!' },
      { at: 'clear', delay: 8, after: 45, grupos: [{ zona: 1, spawn: { crawler: 2, buggy: 2 } }, { lado: 1, spawn: { fighter: 2 } }], msg: 'Nova coluna no ponto!' },
      { at: 'clear', delay: 6, after: 45, grupos: [{ zona: 1, spawn: { crawler: 3, buggy: 2, fighter: 2 } }], msg: 'Eles querem o ponto de volta!' },
      { at: 'clear', delay: 6, after: 45, grupos: [{ zona: 1, spawn: { crawler: 2, buggy: 3 } }] }, { at: 'clear', delay: 6, after: 45, grupos: [{ zona: 1, spawn: { crawler: 2, fighter: 3 } }] }],
    hints: [{ t: 2, txt: 'Sigam a coluna de luz até o ponto. O tempo só conta com alguém dentro do círculo; com dois, conta mais rápido.' }, { t: 24, txt: 'Amigo caído aparece marcado. Pare a menos de 16 m dele por 3 segundos (aeronave: voando baixo).' }] },
  { id: 'c5', cat: 'coop', title: 'Primeira Matriz', vehicles: [], preset: 'Noite Ossari (retrô)', heat: .55, dirs: 3, airDirs: 3, bossTake: 2, waveMul: 1, coop: { baterias: 2, janela: 15 },
    papeis: 'Cada um em uma bateria. Deixem as duas fracas e derrubem juntas.',
    brief: 'Duas baterias no chão alimentam o escudo da nave-matriz. Se só uma cair, a outra a reconstrói em 15 segundos. Derrubem as duas quase ao mesmo tempo e depois a matriz.',
    objectives: [{ type: 'baterias', label: 'Derrubem as duas baterias juntas' }, { type: 'kill', what: 'dropship', n: 1, label: 'Destruam a nave-matriz' }, { type: 'protect', min: .25, label: 'Base acima de 25%' }],
    waves: [{ at: 5, spawn: { dropship: 1 }, sky: 'Invasão violeta', skySec: 14, msg: 'Nave-matriz com escudo! As baterias Alfa e Bravo precisam cair juntas.' },
      { at: 40, grupos: [{ lado: 0, spawn: { fighter: 3, buggy: 2 } }], msg: 'Escolta Ossari!' }, { at: 95, grupos: [{ lado: 1, spawn: { fighter: 3, crawler: 2 } }] },
      { at: 160, grupos: [{ lado: 2, spawn: { bomber: 1, fighter: 3 } }], msg: 'Bombardeiro a caminho da base!' }, { at: 230, grupos: [{ lado: 0, spawn: { fighter: 4, crawler: 2 } }] }],
    hints: [{ t: 2, txt: 'As baterias Alfa e Bravo aparecem marcadas na tela. Combinem a hora do golpe final pela conversa.' }] }];
const coopIdx = id => COOP.findIndex(m => m.id === id);
const coopFree = id => { const i = coopIdx(id); return i < 0 || i <= (+store.get('ch_coop', 0) || 0); }; // liberada: terminar uma libera a próxima (para todos da sala)
const ncPolar = (deg, d) => [Math.sin(deg * DEG) * d, Math.cos(deg * DEG) * d];
function ncPost(x, z, r) { // coluna de luz e anel no chão (sem luz de verdade: o número de luzes não muda)
  const g = new THREE.Group(), y = heightAt(x, z), ring = mesh(new THREE.TorusGeometry(r, .5, 6, 72), mxMat('hill'), 0, .6, 0); ring.rotation.x = Math.PI / 2;
  g.add(ring, mesh(new THREE.CylinderGeometry(.7, .7, 120, 10, 1, true), M.beam, 0, 60, 0)); g.position.set(x, y, z); g.traverse(o => { o.castShadow = o.receiveShadow = false; o.userData.noShadow = true; }); world.add(g); return g;
}
function coopSetup(m) {
  Object.assign(NC, { on: false, gates: [], zones: [], bats: [], dirs: [], aim: null, aimT: 0, msgT: {} }); const C = NET.on && m.coop; if (!C) return;
  netReseed(31); NC.on = true; NC.dirs = (G.gates && G.gates.length ? G.gates : G.groundDirs).slice();
  if (C.portoes) for (const o of objectives) if (o.type === 'portao') { const az = NC.dirs[o.i % NC.dirs.length], [x, z] = ncPolar(az, 122); NC.gates.push({ az, x, z, y: heightAt(x, z), hp: 100, o, g: ncPost(x, z, 9) }); o.prog = 100; }
  if (C.zonas) { let az; for (let i = 0; i < C.zonas; i++) { const s = mxSite(300, 420, { r: 20, sep: 260, ...(az !== undefined ? { az: az + 1.6, spread: .5 } : {}) }); az = s.a; mxClear(s.x, s.z, 30); NC.zones.push({ x: s.x, z: s.z, y: s.y, r: 40, g: ncPost(s.x, s.z, 40) }); } }
  if (C.baterias) { let az; for (let i = 0; i < 2; i++) { const s = mxSite(270, 370, { r: 12, sep: 300, ...(az !== undefined ? { az: az + Math.PI * .8, spread: .5 } : {}) }); az = s.a; mxClear(s.x, s.z, 20); NC.bats.push({ x: s.x, z: s.z, y: s.y, e: null, t: 0 }); } if (NET.host) for (const b of NC.bats) ncBattery(b); }
}
function ncBattery(b) { const e = mxDef('eturret', b.x, b.z); e.mxRange = 280; e.hp = e.maxHp = 420 * NET.hum; b.e = e; b.t = 0; return e; }
const ncHumans = () => vehicles.filter((v, i) => NET.rost[i] && !NET.rost[i].ai && NET.rost[i].id && v.alive);
// onda com grupos: cada grupo vem de um lado combinado (lado = corredor; giro = graus a mais; zona = perto do ponto em disputa)
function coopWave(w) {
  const g0 = G.groundDirs, a0 = G.airDirs, gt = G.gates;
  for (const g of w.grupos) { const zo = g.zona && (NC.zones[objectives.filter(o => o.type === 'zona').findIndex(o => !o.done)] || NC.zones[0]);
    const az = zo ? Math.atan2(zo.x, zo.z) / DEG : NC.dirs[(g.lado || 0) % NC.dirs.length] + (g.giro || 0), n0 = enemies.length;
    try { G.groundDirs = G.airDirs = [az]; G.gates = [az]; spawnWave({ spawn: g.spawn, armored: g.armored }); } finally { G.groundDirs = g0; G.airDirs = a0; G.gates = gt; }
    if (zo) for (const e of enemies.slice(n0)) if (!e.def.air) { for (let k = 0; k < 12; k++) { const [dx, dz] = ncPolar(az + rand(-55, 55), rand(190, 260)), x = zo.x + dx, z = zo.z + dz; if (heightAt(x, z) < region.water + 1.5) continue; e.pos.set(x, heightAt(x, z) + 1, z); break; } } }
  if (w.msg) { radio(w.msg); sfx('alarm', 1); }
  if (w.sky && S.missionLighting) skyTransition(w.sky, w.skySec || 8);
}
function ncSay(k, sec, txt, id) { // aviso com intervalo; id = só para um jogador
  if (G.time - (NC.msgT[k + (id || '')] ?? -99) < sec) return; NC.msgT[k + (id || '')] = G.time; if (id && id !== Rede.R.eu) Rede.manda({ k: 'rd', txt }, false, id); else radio(txt);
}
function coopStep(dt) { // só no anfitrião, dentro do passo da missão
  if (!NC.on || G.ended) return; const C = G.mission.coop, H = ncHumans();
  for (const q of NC.gates) { let load = 0; for (const e of enemies) { if (!e.alive || e.dying || !e.hostile || e.def.air) continue; const d = Math.hypot(e.pos.x, e.pos.z); if (d < 195 && Math.abs(angDiff(Math.atan2(e.pos.x, e.pos.z), q.az * DEG)) < 40 * DEG) load += e.kind === 'crawler' ? .9 : .5; }
    if (load) q.hp -= Math.min(3, load) * dt; else if (H.some(v => Math.hypot(v.pos.x - q.x, v.pos.z - q.z) < 70)) q.hp = Math.min(100, q.hp + 1.5 * dt);
    q.o.prog = Math.max(0, Math.ceil(q.hp)); if (q.hp < 50) ncSay('g' + q.o.i, 25, q.o.label + ' está caindo: ' + q.o.prog + '%!');
    if (q.hp <= 0) { G.ended = true; G.failT = 2.5; G.failReason = 'O ' + q.o.label + ' caiu.'; return; } }
  if (NC.zones.length) { const o = objectives.find(x => x.type === 'zona' && !x.done), z = o && NC.zones[o.i];
    if (z) { const n = H.filter(v => Math.hypot(v.pos.x - z.x, v.pos.z - z.z) < z.r && v.pos.y - heightAt(v.pos.x, v.pos.z) < 60).length; if (n) { z.t = (z.t || 0) + dt * (n > 1 ? 1.4 : 1); o.prog = Math.min(o.n, Math.floor(z.t)); }
      if (z.t >= o.n) { o.done = true; radio('Objetivo concluído: ' + o.label); sfx('beep'); } } }
  if (NC.bats.length) { const o = objectives.find(x => x.type === 'baterias');
    if (o && !o.done) { const dn = NC.bats.filter(b => !b.e || !b.e.alive); for (const b of dn) if (!b.t) { b.t = G.time; radio('Bateria ' + (b === NC.bats[0] ? 'Alfa' : 'Bravo') + ' caiu!' + (dn.length < 2 ? ' Derrubem a outra em ' + C.janela + ' segundos.' : '')); }
      if (dn.length === 2) { o.done = true; o.prog = 200; radio('Escudo desligado! Todos na nave-matriz!'); sfx('power', 1); }
      else if (dn.length === 1) { const left = C.janela - (G.time - dn[0].t); o.prog = 100 + Math.max(0, Math.ceil(left)); if (left <= 0) { ncBattery(dn[0]); radio('A bateria foi reconstruída. Enfraqueçam as duas antes do golpe final.'); } }
      else o.prog = 0; } }
}
function coopDmg(e, dmg) { // anfitrião: regras de dano da missão em equipe
  const C = G.mission.coop, id = G.curSrc === 'net' ? G.curSrcV : G.curSrc ? '' : Rede.R.eu;
  if (C.baterias && e.kind === 'dropship') { const o = objectives.find(x => x.type === 'baterias'); if (o && !o.done) { if (id) ncSay('esc', 12, 'O escudo da matriz segura tudo. Derrubem as duas baterias juntas.', id); return dmg * .02; } }
  if (C.marca && e.kind !== 'drone' && ncHumans().length > 1) { let mk = false; for (const k in e.marks || {}) if (k !== id && e.marks[k] > G.time) mk = true;
    if (mk) return dmg * 2.2; if (id) ncSay('marca', 14, 'Casco escuro: o tiro quase não fere. Peça para um amigo manter a mira neste alvo.', id); return dmg * .3; }
  return dmg;
}
function coopMark(e, id) { if (!e || !e.alive || !NC.on || !G.mission.coop.marca) return; const was = e.marks && e.marks[id] > G.time; (e.marks ||= {})[id] = G.time + 8; if (NET.host) netEv('M', e.nid, id); if (!was && id !== Rede.R.eu) sfx('beep', .4); }
function coopFrame(dt) { // em todos os PCs: marcar com a mira e mostrar os postos
  if (!NC.on) return; NC.zones.forEach((z, i) => { const L = objectives.filter(o => o.type === 'zona'), cur = L.findIndex(o => !o.done); z.g.visible = i === cur; });
  if (!G.mission.coop.marca || !player || !player.alive) return;
  let best = null, ba = 2.2 * DEG; for (const e of enemies) { if (!e.alive || e.dying || !e.hostile || !e.nid || e.kind === 'drone' || e.kind === 'power') continue; _netV.copy(e.pos).sub(camera.position); const d = _netV.length(); if (d > 900) continue;
    const a = Math.max(0, _netV.divideScalar(d).angleTo(G.camDir) - Math.atan(e.radius / d)); if (a < ba) { ba = a; best = e; } }
  if (best !== NC.aim) { NC.aim = best; NC.aimT = 0; } if (!best) return; NC.aimT += dt; if (NC.aimT < 1) return; NC.aimT = -3; if (NET.host) coopMark(best, Rede.R.eu); else netEv('M', best.nid);
}
function coopMarks(show) { // rótulos na tela: portões, pontos, baterias, alvos marcados e amigos caídos
  if (!NET.on) return; const AB = ['Alfa', 'Bravo'];
  for (const q of NC.gates) show(_mk.set(q.x, q.y + 10, q.z), 6, q.o.label, q.o.prog / 100, false, false, q.o.prog < 35);
  if (NC.zones.length) { const o = objectives.find(x => x.type === 'zona' && !x.done), z = o && NC.zones[o.i]; if (z) show(_mk.set(z.x, z.y + 10, z.z), 6, 'Segurem aqui', o.prog / o.n, false); }
  if (NC.bats.length) { const o = objectives.find(x => x.type === 'baterias'); if (o && !o.done) NC.bats.forEach((b, i) => { const e = enemies.find(x => x.alive && x.kind === 'eturret' && Math.hypot(x.pos.x - b.x, x.pos.z - b.z) < 12); show(_mk.set(b.x, b.y + 12, b.z), 6, 'Bateria ' + AB[i] + (e ? '' : ' (caída)'), e ? Math.max(0, e.hp / e.maxHp) : 0, false, false, true); }); }
  if (NC.on && G.mission.coop.marca) for (const e of enemies) if (e.alive && !e.dying && e.marks) { let who = ''; for (const k in e.marks) if (e.marks[k] > G.time) who = k === Rede.R.eu ? who || 'você marcou' : 'MARCADO: atire!'; if (who) show(_mk.copy(e.pos).setY(e.pos.y + e.radius + 3), 6, who, Math.max(0, e.hp / e.maxHp), false, false, true); }
  if (NET.modo === 'coop') for (const v of vehicles) if (v !== player && v.nick && !v.alive && v.net !== 'fora') { const p = v.fell || [v.pos.x, v.pos.z]; show(_mk.set(p[0], heightAt(p[0], p[1]) + 4, p[1]), 6, v.nick + ' caiu: pare ao lado', 0, false, false, true); }
}
const netHelpD = (p, v) => Math.hypot(p[0] - v.pos.x, p[1] - v.pos.z) < 16 && v.pos.y - Math.max(heightAt(v.pos.x, v.pos.z), region.water) < 24; // perto e baixo o bastante para socorrer
function netTip() { if (!NET.on || NET.modo !== 'coop' || !player || !player.alive) return ''; const v = vehicles.find(o => o !== player && o.nick && !o.alive && o.net !== 'fora' && netHelpD(o.fell || [o.pos.x, o.pos.z], player)); return v ? 'Socorrendo ' + v.nick + '… fique parado aqui' : ''; }

// ---- telas: lista de salas e sala de espera
const MODO_NOME = { coop: 'Campanha em conjunto', moba: 'MOBA · 2 equipes', moba4: 'MOBA · Alianças' };
const el = (tag, cls, txt) => { const d = document.createElement(tag); if (cls) d.className = cls; if (txt !== undefined) d.textContent = txt; return d; };
const misNome = id => { const m = COOP.find(q => q.id === id) || MISSIONS.find(q => q.id === id); return m ? m.title : ''; };
let netBusy = false;
function netMsg(t, bad) { $('salasMsg').textContent = t || ''; $('salasMsg').classList.toggle('bad', !!bad); }
function netOpen() {
  showScreen('sSalas'); const ok = Rede.suportado(); netMsg(ok ? 'Procurando salas…' : 'Este navegador não permite a conexão direta. Use o Chrome, o Edge ou o Firefox atualizados.', !ok);
  if (!ok) return; Rede.abreLista(); netList(); if (Rede.R.servidores) netMsg(''); netConta(); Rede.contaRetoma().then(netConta);
}
function netNick() { const c = Rede.R.conta; if (!c) { netMsg('Entre com seu nick e senha primeiro.', true); $('nick').focus(); return null; } return c.nick; }
// conta: sem ela só aparece quem está online; com ela aparecem as salas
function netConta() {
  const c = Rede.R.conta; $('contaForm').classList.toggle('hidden', !!c); $('contaOn').classList.toggle('hidden', !c); $('salasResto').classList.toggle('hidden', !c);
  if (c) { const b = $('contaNome'); b.textContent = c.nick; } else { if (!$('nick').value) $('nick').value = store.get('ch_nick', ''); netContaModo(); if (!$('sSalas').classList.contains('hidden') && !$('sSalas').contains(document.activeElement)) $($('nick').value ? 'senha' : 'nick').focus(); }
  netOnline();
}
function netContaModo() { const tem = Rede.contaExiste($('nick').value); $('btnEsqueci').classList.toggle('hidden', !tem); $('btnConta').textContent = tem ? 'Entrar' : 'Criar conta e entrar'; $('senha').autocomplete = tem ? 'current-password' : 'new-password'; delete $('btnEsqueci').dataset.sim; }
async function netLogin(e) {
  e.preventDefault(); if (netLogin.on) return; const n = Rede.limpo($('nick').value, 16), s = $('senha').value, velha = Rede.contaExiste(n);
  netLogin.on = true; $('btnConta').disabled = true; netMsg('Entrando…');
  try { await (velha ? Rede.contaEntra(n, s) : Rede.contaCria(n, s)); store.set('ch_nick', n); $('senha').value = ''; netMsg(velha ? '' : 'Conta criada. No próximo acesso você entra direto.'); } catch (x) { netMsg(x.message || 'Não deu para entrar na conta.', true); } finally { netLogin.on = false; $('btnConta').disabled = false; netConta(); }
}
function netOnline() {
  const b = $('onlineList'), L = Rede.listaOnline(); b.textContent = ''; $('onlineTit').textContent = 'Jogadores online' + (L.length ? ' (' + L.length + ')' : '');
  if (!L.length) b.appendChild(el('p', 'vazio', Rede.R.servidores ? 'Ninguém online agora.' : 'Ligando à lista de jogadores…'));
  for (const o of L) { const r = el('div', 'vaga' + (o.eu ? ' eu' : '')), n = el('b', '', o.nick + (o.eu ? ' (você)' : '')); r.append(n); if (o.repetido) n.appendChild(el('span', 'cod', '#' + o.tag)), r.append(el('span', 'rep', 'Nick repetido: outra pessoa')); r.append(el('span', o.st === 'lista' ? 'ok' : 'esp', o.st === 'jogo' ? 'Jogando' : o.st === 'sala' ? 'Numa sala' : 'Disponível')); b.appendChild(r); }
}
function netList() {
  const b = $('salasList'); b.textContent = ''; const L = [...Rede.R.salas.values()].sort((a, c) => a.jogando - c.jogando || a.nome.localeCompare(c.nome));
  if (!L.length) b.appendChild(el('p', 'vazio', Rede.R.servidores ? 'Nenhuma sala aberta agora. Crie a sua e espere seu amigo entrar.' : 'Ligando à lista de salas…'));
  for (const s of L) { const r = el('button', 'btn mis'), a = el('span', '', s.nome), full = s.n >= s.max; a.appendChild(el('small', '', MODO_NOME[s.modo] + (s.modo === 'coop' ? ': ' + misNome(s.missao) : '') + ' · ' + netMapa(s.mapa).name + ' · de ' + s.dono)); r.append(a, el('span', 'st', s.jogando ? 'Em partida' : (full ? 'Cheia · ' : 'Entrar · ') + s.n + '/' + s.max)); r.disabled = full || s.jogando || netBusy; r.onclick = () => netJoin(s.id); b.appendChild(r); }
}
async function netJoin(cod) {
  const n = netNick(); if (!n || netBusy) return; netBusy = true; netList();
  try { await Rede.entraSala(cod, n, t => netMsg(t)); Rede.fechaLista(); $('chat').textContent = ''; showScreen('sSala'); netRoom(); } catch (e) { netMsg(e.message || 'Não deu para entrar na sala.', true); } finally { netBusy = false; netList(); }
}
async function netCreate() {
  const n = netNick(); if (!n || netBusy) return; netBusy = true;
  try { $('chat').textContent = ''; await Rede.criaSala({ nick: n, nome: $('salaNome').value, modo: 'coop', missao: (COOP[Math.min(COOP.length - 1, +store.get('ch_coop', 0) || 0)]).id, max: 2, publica: true }); Rede.fechaLista(); showScreen('sSala'); netRoom(); } catch (e) { netMsg('Não deu para criar a sala: ' + e.message, true); } finally { netBusy = false; }
}
function netRoom() {
  const s = Rede.R.sala; if (!s) return; const dono = Rede.R.dono, eu = s.jog.find(j => j.id === Rede.R.eu);
  $('salaTit').textContent = s.nome; $('salaAviso').classList.toggle('hidden', !dono || s.jog.length > 1); $('salaModoTxt').textContent = (MODO_NOME[s.modo] || '') + (s.modo === 'coop' ? ': ' + misNome(s.missao) : '') + ' · ' + netMapa(s.mapa).name + ' · ' + (s.clima || 'clima da missão');
  $('salaCfg').classList.toggle('hidden', !dono); $('salaModoTxt').classList.toggle('hidden', dono);
  if (dono) { $('cfgModo').value = s.modo; $('cfgMis').value = s.missao; $('cfgMis').disabled = s.modo !== 'coop'; for (const o of $('cfgMis').options) { const ok = coopFree(o.value); o.disabled = !ok; o.textContent = (ok ? '' : '🔒 ') + o.dataset.t; } $('cfgMax').value = s.max; $('cfgMapa').value = s.mapa; $('cfgClima').value = s.clima; for (const c of $('cfgVeics').querySelectorAll('input')) { c.checked = s.veics.includes(c.value); c.disabled = c.checked && s.veics.length === 1; } }
  const b = $('salaJog'); b.textContent = '';
  for (let i = 0; i < Math.min(4, s.max); i++) { const j = s.jog[i], r = el('div', 'vaga' + (j ? '' : ' livre') + (j && j === eu ? ' eu' : '')); if (!j) { r.textContent = 'Vaga livre'; b.appendChild(r); continue; }
    const v = VEH[j.veic]; const nm = el('b', '', Rede.limpo(j.nick, 18) + (j.dono ? ' ★' : '')); r.append(nm, el('span', j.eq === 'B' ? 'eqB' : 'eqA', 'Equipe ' + (j.eq === 'B' ? 'B' : 'A')), el('span', '', v ? v.name : ''), el('span', j.dono || j.pronto ? 'ok' : 'esp', j.dono ? 'Dono' : j.pronto ? 'Pronto' : 'Escolhendo'), el('span', 'ms', j.dono ? '' : (+j.ping || 0) + ' ms'));
    if (dono && !j.dono) { const x = el('button', '', 'Retirar'); x.onclick = () => Rede.expulsa(j.id); r.appendChild(x); } b.appendChild(r); }
  for (const o of $('meuVeic').options) o.hidden = o.disabled = !(Array.isArray(s.veics) && s.veics.includes(o.value));
  if (eu) { $('meuVeic').value = eu.veic; $('meuEq').value = eu.eq; } $('meuEq').disabled = dono || s.modo !== 'moba';
  const falta = s.jog.filter(j => !j.dono && !j.pronto).length, so = s.jog.length < 2, g = $('btnSalaGo');
  g.textContent = dono ? so ? 'Esperando alguém entrar' : falta ? 'Esperando ' + falta + (falta > 1 ? ' jogadores ficarem prontos' : ' jogador ficar pronto') : 'Começar a partida' : eu && eu.pronto ? 'Pronto! (clique para voltar atrás)' : 'Estou pronto'; g.disabled = dono ? so || !!falta : false;
  $('salaDica').textContent = s.modo === 'moba' ? 'O dono joga na equipe A. Os outros escolhem A (juntos) ou B (contra).' : s.modo === 'moba4' ? 'Todos na equipe A, contra três equipes do computador. Só o dono negocia alianças (tecla J).' : (m => m ? m.brief + ' ' + m.papeis : 'Todos contra os Ossari. Quanto mais jogadores, maiores as ondas.')(COOP.find(q => q.id === s.missao));
}
{ const op = (s, v, t) => { const o = el('option', '', t); o.value = v; $(s).appendChild(o); };
  for (const k of Rede.VEIC_REDE) op('meuVeic', k, VEH[k].name); for (const id of NET_COOP) op('cfgMis', id, (id[0] === 'c' ? 'Em equipe ' : 'Campanha solo ') + id.slice(1) + ': ' + misNome(id)); for (const o of $('cfgMis').options) o.dataset.t = o.textContent; for (const k in MODO_NOME) op('cfgModo', k, MODO_NOME[k]);
  for (const m of NET_MAPAS) op('cfgMapa', m.id, m.name); op('cfgClima', '', 'O da missão'); for (const k of NET_CLIMAS) op('cfgClima', k, k);
  for (const k of Rede.VEIC_REDE) { const l = el('label'), c = el('input'); c.type = 'checkbox'; c.value = k; l.append(c, ' ' + VEH[k].name); c.onchange = () => { const v = [...$('cfgVeics').querySelectorAll('input:checked')].map(x => x.value); if (v.length) Rede.mudaSala({ veics: v }); else netRoom(); }; $('cfgVeics').appendChild(l); }
  $('cfgMapa').onchange = e => Rede.mudaSala({ mapa: e.target.value }); $('cfgClima').onchange = e => Rede.mudaSala({ clima: e.target.value });
  $('btnSalas').onclick = () => { audioInit(); netOpen(); }; $('btnCria').onclick = netCreate;
  $('contaForm').onsubmit = netLogin; $('nick').oninput = netContaModo; $('btnContaSai').onclick = () => { Rede.contaSai(); netMsg(''); netConta(); };
  $('btnEsqueci').onclick = () => { const b = $('btnEsqueci'); if (!b.dataset.sim) { b.dataset.sim = 1; netMsg('Clique de novo em "Esqueci a senha" para apagar a conta "' + Rede.limpo($('nick').value, 16) + '" deste PC. Não dá para desfazer.', true); return; } Rede.contaApaga($('nick').value); $('senha').value = ''; netMsg('Conta apagada. Crie de novo com uma senha nova.'); netConta(); };
  $('btnSalasVolta').onclick = () => { Rede.desliga(); showScreen('sMenu'); };
  $('btnSalaSai').onclick = async () => { await Rede.saiSala(); netOpen(); };
  $('btnSalaGo').onclick = () => { const s = Rede.R.sala; if (!s) return; if (Rede.R.dono) { if (!$('btnSalaGo').disabled) netBegin(); } else { const eu = s.jog.find(j => j.id === Rede.R.eu); Rede.escolhe({ pronto: !(eu && eu.pronto) }); } };
  $('meuVeic').onchange = e => Rede.escolhe({ veic: e.target.value }); $('meuEq').onchange = e => Rede.escolhe({ eq: e.target.value });
  $('cfgModo').onchange = e => Rede.mudaSala({ modo: e.target.value }); $('cfgMis').onchange = e => Rede.mudaSala({ missao: e.target.value });
  $('cfgMax').onchange = e => { const n = +e.target.value; if (Rede.R.sala.jog.length > n) { e.target.value = Rede.R.sala.max; return; } Rede.mudaSala({ max: n }); };
  $('chatTxt').onkeydown = e => { if (e.key === 'Enter') { Rede.fala(e.target.value); e.target.value = ''; } };
  Rede.R.aoOnline = () => { if (!$('sSalas').classList.contains('hidden')) netOnline(); };
  Rede.R.aoLista = netList; Rede.R.aoServidor = () => { netOnline(); if (!$('sSalas').classList.contains('hidden') && !netBusy) { if ($('salasMsg').textContent === 'Procurando salas…') netMsg(''); netList(); } };
  Rede.R.aoSala = netRoom;
  Rede.R.aoConversa = (de, txt) => { const c = $('chat'), p = el('p', de ? '' : 'sis'); if (de) p.appendChild(el('b', '', de + ': ')); p.appendChild(document.createTextNode(txt)); c.appendChild(p); while (c.children.length > 60) c.removeChild(c.firstChild); c.scrollTop = c.scrollHeight; };
  Rede.R.aoFim = txt => { if (NET.on) { netStop(); toMenu(); } netOpen(); netMsg(txt, true); };
  Rede.R.aoSair = (id, nick) => { if (NET.on) { Rede.manda({ k: 'sai', id, nick }); netLeft(id, nick); } };
  if (new URLSearchParams(location.search).get('sala')) setTimeout(netOpen, 0); // link de convite antigo: abre direto no Multijogador
}

// ============================================================ início
buildWorld(REGIONS[0]);
applyGfx();
resize();
$('loading').remove();
frame();
function simStep(n, dt = 1 / 30) { for (let i = 0; i < n; i++) { updatePlayer(dt); for (const e of enemies.slice()) updateEnemy(e, e.slow ? dt * e.slow : dt); updateProjectiles(dt); updateCollisions(dt); updateMission(dt); updateWear(dt); updateCamera(dt); computeAim(dt); updateFx(dt); SMOKE.update(dt); FIRE.update(dt); updateLights(dt); if (INF.units.length && G.state === 'play') updateInfantry(dt); } }
upgradeTextures();
if (/[?&]bot=1/.test(location.search)) G.bot = true;
window.__CH = { MOB, mobMem, mobThink, mobPick, mobScore, mobHit, mobHeavy, NC, COOP, coopMark, NET, Rede, netBegin, netRespawn, netVehRow, damagePlayer, damageEnemy, spawnProjectile, projectiles, ENEMY, NET_MAPAS, buildWorld, TECHS, techBuy, techToggle, armorPlates, TEAM, DIP, hostile, teamIntegrity, MOBA_ALI, XBASES, dipAct, dipToggle, dipSync, updateDiplomacy, get OBJ() { return objectives; }, LW, LANE, groundLaunch, aimBuilding, SLIDE, crashHit, propMove, envQuery, barrierBlock, lightShown, darkenPiece, COLOR_HALOS, COLOR_LIGHTS, LIGHTS, wreckVehicle, SHIP_FL, get MX() { return MX; }, JAM, mxStep, switchByKey, cargoDeliver, mxHurtTruck, spawnWave, tierSpread, mxJamHide, endMission, mxTaskTarget, mxDefsDown, mxMamDeliver, tierCalc, tierFinish, tierPar, get prog() { return prog; }, LANE, LANE_GL, LIGHTS, LW, LW_UNIT, LW_TOWER, lanePlan, MOBA_TEST, BASE_B, baseBIntegrity, BASE_LOD, spawnProjectile, SHOT_STARS, SMALL_STARS, SOM, CARGO, CARRY, BEAM, addCargo, cargoZone, TR, buildings, PADS, heightAt, get mouse() { return mouse; }, keys, STYLE, styleText, EXT, MODEL_SLOTS, applyExternalModel, impact, impactDir, VEH_LIGHTS, FIRE, beamMotes, TRIAL, objectives: () => objectives, RESC, civStep, rescueStep, LMARKS, RAMPS, groundAt, landJump, TREE_LOD, updateTreeLOD, M, rotorDamage, rotorLost, aircraftContact, INF, JOBS, startJob, updateRepairs, updateInfantry, spawnInfantry, PART_JOB, drawRadar, sheets, WEAR, wearStamp, lightning, FIRE, JOBS, buyTech, fire, projectiles2: () => projectiles, ECMD, EMEM, DIFF, damagePlayer, explode, projectiles, ENV, clearSightlines, AIM, setAiMode, aiShare, FLARES, buildFlares, starPass, applyGfx: () => applyGfx(), baseIntegrity: () => baseIntegrity(), simStep, setBot, BOT, heightAt: (x, z) => heightAt(x, z), get region() { return region; }, G, S, scene, SMOKE, FIRE, gtao, buildings, sfx, audioInit, AU, enemies, vehicles, startMission, edgeTurn, mouse, ENV, damageBuilding, hitEnv, sheets, splash, spawnEnemy, killEnemy, MISSIONS, ARCADE, explode, V3, camera, renderer, composer, debris, get player() { return player; }, hurtVehicle, switchTo, bladeState };
