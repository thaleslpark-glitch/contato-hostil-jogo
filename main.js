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
    sh.vertexShader = 'varying vec3 vWPos; uniform float uTime;\n' +
      'void gerst(vec2 d, float L, float A, float Q, vec2 p, inout vec3 o, inout vec3 n) { float k = 6.2832 / L, c = sqrt(9.8 / k), f = k * (dot(d, p) - c * uTime);' +
      ' o.xy += d * Q * A * cos(f); o.z += A * sin(f); n.xy -= d * k * A * cos(f); n.z -= Q * k * A * sin(f); }\n' +
      sh.vertexShader.replace('#include <beginnormal_vertex>', `vec3 gO = vec3(0.0), gN = vec3(0.0, 0.0, 1.0); vec2 gp = position.xy;
        gerst(normalize(vec2(1.0, .3)), 58.0, .32, .55, gp, gO, gN);
        gerst(normalize(vec2(-.4, 1.0)), 31.0, .18, .6, gp, gO, gN);
        gerst(normalize(vec2(.8, -.7)), 17.0, .10, .6, gp, gO, gN);
        gerst(normalize(vec2(-.9, -.3)), 9.0, .05, .5, gp, gO, gN);
        vec3 objectNormal = normalize(gN);
        #ifdef USE_TANGENT
        vec3 objectTangent = vec3(tangent.xyz);
        #endif`).replace('#include <begin_vertex>', 'vec3 transformed = vec3(position) + gO;')
        .replace('#include <project_vertex>', '#include <project_vertex>\n vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = 'varying vec3 vWPos; uniform vec3 uTop, uHor, uSun, uSunDir; uniform float uTime;\n' + sh.fragmentShader.replace('#include <fog_fragment>', `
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
      // mantém o que a luz do jogo produziu (reflexos de lâmpadas, explosões, faróis) e soma o céu refletido
      gl_FragColor.rgb = gl_FragColor.rgb * (1.0 - fr * 0.35) + skyR * fr * 0.95 + uSun * sp * 5.0;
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
  if (typeof ambient !== 'undefined') { ambient.color.set(S.baseColor); ambient.intensity = S.baseInt; hemi.color.set(S.skyLight); hemi.groundColor.set(S.groundLight); hemi.intensity = S.hemiInt; sun.color.set(S.sunColor); sun.intensity = S.sunInt;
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
function makeFlareTex(seed, extra, tier = 1) {
  let s = seed * 9301 + 49297; const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  const N = 512, c = document.createElement('canvas'); c.width = c.height = N; const g = c.getContext('2d'); const C0 = N / 2;
  g.globalCompositeOperation = 'lighter';
  const ray = (ang, len, w, a0) => {
    g.save(); g.translate(C0, C0); g.rotate(ang);
    const gr = g.createLinearGradient(0, 0, len, 0);
    gr.addColorStop(0, `rgba(255,255,255,${a0})`); gr.addColorStop(.15, `rgba(255,255,255,${a0 * .6})`); gr.addColorStop(.5, `rgba(255,255,255,${a0 * .2})`);
    if (tier === 2) { gr.addColorStop(.68, `rgba(150,200,255,${a0 * .14})`); gr.addColorStop(.84, `rgba(255,170,140,${a0 * .08})`); } // dispersão: arco-íris fraco nas pontas
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    // base GROSSA e ponta FINA: a largura cai rápido perto do centro e vira um fio até a ponta
    g.fillStyle = gr; g.beginPath(); g.moveTo(0, -w); g.bezierCurveTo(len * .08, -w * .55, len * .22, -w * .1, len, 0); g.bezierCurveTo(len * .22, w * .1, len * .08, w * .55, 0, w); g.closePath(); g.fill(); g.restore();
  };
  const n = tier === 0 ? 4 : 6, rot = rnd() * TAU, L0 = [.32, .55, .72][tier], L1 = [.18, .45, .28][tier];
  for (let k = 0; k < n; k++) {
    const ang = rot + k * TAU / n + (rnd() - .5) * 26 * DEG;           // ângulos livres, não retos
    ray(ang, C0 * (L0 + rnd() * L1), (tier === 0 ? 9 : 13) + rnd() * 8, .7 + rnd() * .15);
    if (tier > 0 && rnd() < (tier === 2 ? .9 : .5)) ray(ang + (rnd() - .5) * 8 * DEG, C0 * (.25 + rnd() * .2), 5 + rnd() * 3, .35); // raio fino secundário
  }
  if (tier === 2) for (let k = 0; k < 14; k++) ray(rnd() * TAU, C0 * (.15 + rnd() * .3), 1.5 + rnd() * 1.5, .22); // fios finos de difração
  if (extra && tier > 0) for (const off of [0, Math.PI]) ray(rot + TAU / 12 + off + (rnd() - .5) * 10 * DEG, C0 * (.35 + rnd() * .2), 3, .45); // 2 pontas extras curtas
  // núcleo gordo e suave (sem disco branco sólido)
  const cg = g.createRadialGradient(C0, C0, 0, C0, C0, 64); cg.addColorStop(0, 'rgba(255,255,255,.3)'); cg.addColorStop(.4, 'rgba(255,255,255,.1)'); cg.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = cg; g.fillRect(C0 - 64, C0 - 64, 128, 128);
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
  scene.traverse(o => { if (o.userData.flareOmni) addFlare({ color: o.userData.flareOmni, pos: v => o.getWorldPosition(v), dir: null, alive: () => o.visible && !!o.parent, size: .2, str: 1.8 }); });
  for (let k = 0; k < 8; k++) addFlare({ color: '#cfa8ff', ship: k, pos: o => { const e = SHIP_FL[k]; return o.copy(e.pos).addScaledVector(shipBack(e, _fl3), e.radius * .8); },
    dir: o => shipBack(SHIP_FL[k], o), alive: () => { const e = SHIP_FL[k]; return !!e && e.alive && !e.dying; },
    c0: Math.cos(40 * DEG), c1: Math.cos(14 * DEG), size: .3, str: 2.6 });   // só de trás (cone de ~40°)
  for (const h of VEH_LIGHTS) addFlare({ color: '#fff2dc', live: h.L, pos: o => h.L.getWorldPosition(o), dir: o => { h.L.target.getWorldPosition(_fl2); return o.copy(_fl2).sub(h.L.getWorldPosition(_fl3)).normalize(); }, c0: Math.cos(Math.min(2.4, h.L.angle * 4)), c1: Math.cos(h.L.angle * 1.3), kMin: .1, alive: () => !h.dead && h.L.intensity > 0 && h.v !== player, size: h.kind === 'tower' ? .24 : .12 }); // as do próprio veículo não (ficariam coladas na câmera)
}
const _fl1 = new THREE.Vector3(), _fl2 = new THREE.Vector3(), _fl3 = new THREE.Vector3(), _fl4 = new THREE.Vector3(), _fl5 = new THREE.Vector3();
const SHIP_FL = new Array(8).fill(null); let shipFlT = 0;
function shipBack(e, o) { if (!e) return o.set(0, 0, 1); if (e.vel.lengthSq() > 1) return o.copy(e.vel).normalize().negate(); e.mesh.getWorldDirection(o); return o.negate(); }
function assignShipFlares() { // as 8 naves voadoras mais próximas da câmera ganham a estrela do motor (troca só quando a vaga fica livre)
  const cand = enemies.filter(e => e.alive && !e.dying && e.hostile && e.kind !== 'crawler' && e.kind !== 'buggy' && e.kind !== 'power').sort((a, b) => a.pos.distanceToSquared(camera.position) - b.pos.distanceToSquared(camera.position)).slice(0, 8);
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
    const ms = e.mesh.scale.x, d = Math.max(1, camera.position.distanceTo(e.pos));
    for (const sp of st) {
      const px = sp.userData.s0 * ms * k / d;
      if (px >= STAR_MIN_PX) { sp.scale.setScalar(sp.userData.s0); sp.material.opacity = sp.userData.op0; }
      else { sp.scale.setScalar(sp.userData.s0 * STAR_MIN_PX / px); sp.material.opacity = sp.userData.op0 * clamp(px / STAR_MIN_PX, .12, 1) * .8; }
    }
  }
}
function updateFlares() {
  if (FLARES_DIRTY && LAMP_HEADS.length) buildFlares();
  if ((shipFlT -= 1 / 60) <= 0) { shipFlT = .5; assignShipFlares(); }
  if (!FLARES.length) return;
  const on = S.flares !== false, inMenu = G.state !== 'play', tm = performance.now() / 1000; // tela inicial: sem estrelas nas luzes
  camera.getWorldDirection(_fl5);
  const fdt = Math.min(.1, tm - (FLARES.lt || tm)); FLARES.lt = tm;
  const fade = (f, target) => { f.cur = (f.cur || 0) + (target - (f.cur || 0)) * Math.min(1, fdt * 6); return f.cur; }; // aparece e some em degradê
  for (const f of FLARES) {
    const sp = f.sp;
    if (!on || !f.alive()) { if (fade(f, 0) < .01 || !on) { sp.visible = false; f.cur = on ? f.cur : 0; continue; } }
    const p = f.pos(_fl1), toC = _fl4.copy(camera.position).sub(p); const dist = toC.length(); toC.divideScalar(dist || 1);
    // fora da tela ou atrás da câmera
    if (_fl5.dot(toC) > -.05) { sp.visible = false; f.cur = 0; continue; }
    let k = 1;
    if (f.dir) { const d = f.dir(_fl2).dot(toC); k = smooth(f.c0, f.c1, d); if (d > f.c0 && f.kMin) k = Math.max(k, f.kMin); }   // só quando a luz aponta para a câmera
    if (!f.alive()) k = 0;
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
        if (i % 6 === fk) Fl[i] = heightAt(P[i * 3], P[i * 3 + 2]);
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
function audioInit() {
  if (AU.ctx) { if (AU.ctx.state === 'suspended') AU.ctx.resume().catch(() => { }); return; }
  try {
    const C = window.AudioContext || window.webkitAudioContext; const c = new C(); AU.ctx = c;
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -16; comp.knee.value = 8; comp.ratio.value = 5; comp.attack.value = .003; comp.release.value = .25;
    const post = c.createGain(); post.gain.value = 1.35; comp.connect(post).connect(c.destination);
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
function heightAt(x, z) {
  const R = region, d = Math.hypot(x, z);
  let h = (fbm(x * .0028, z * .0028, 5) - .47) * R.amp;
  const m = fbm(x * .0011 + 31.7, z * .0011 - 12.3, 4);
  h += Math.pow(Math.max(0, m - .35), 2) * R.mount * 4;
  h += smooth(820, 1150, d) * 260;
  return lerp(R.baseH, h, smooth(116, 215, d)); // relevo começa logo depois das barricadas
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
  disposeWorld();
  region = R; SEED = R.seed;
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
  terrain.userData.terrain = true; terrain.material.color.setScalar(.62); if (PBR.done) applyTerrainPBR(terrain.material);
  terrain.receiveShadow = true; terrain.castShadow = false; // o relevo quase nunca projeta sombra visível; economiza ~1 M triângulos
  world.add(terrain);
  // água
  const water = mesh(new THREE.PlaneGeometry(SIZE, SIZE, 220, 220), waterMat(), 0, R.water, 0); // malha densa: ondas de Gerstner no vértice
  water.rotation.x = -Math.PI / 2; water.receiveShadow = false; water.castShadow = false; // sombra dura das luzes coloridas serrilhava a água
  water.renderOrder = -2; // desenha a água antes de halos, feixes e partículas: o brilho na frente dela fica por cima
  world.add(water);
  scatter(R);
  buildBase(R);
  buildVillage(R);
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
  if (!o.alive) return; o.alive = false;
  if (from) from = from.clone(); // os temporários (_d etc.) são reescritos abaixo
  if (o.prop) { propDestroy(o, from); return; }
  for (const [m, i] of o.parts) { m.setMatrixAt(i, ZERO); m.instanceMatrix.needsUpdate = true; }
  const k = S.particles;
  if (crush && o.type === 'tree') { // esmagada pela esteira: some inteira em lascas de madeira e folhas
    const at = V3(o.x, o.y + .6, o.z);
    if (!o.bare) paperBurst(_d.set(o.x, o.y + o.h * .7, o.z), 14, '#3f6a2a', 1.8 * o.s, 1.6, 0);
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
    const crown = mesh(o.pine ? new THREE.ConeGeometry(1.6 * o.s, 3.6 * o.s, 7) : new THREE.IcosahedronGeometry(2 * o.s, 1), M.leaf, 0, o.h + (o.pine ? 1.2 : .8) * o.s, 0); crown.castShadow = true; crown.visible = !o.bare; pivot.add(crown);
    if (!o.bare) paperBurst(_d.set(o.x, o.y + o.h, o.z), 8, '#3f6a2a', 1.5 * o.s, .8, .05);
    scene.add(pivot);
    const ax = from ? V3(from.z - o.z, 0, o.x - from.x).normalize().negate() : V3(1, 0, 0);
    if (ax.lengthSq() < .1) ax.set(1, 0, 0);
    fx.push({ t: 0, dur: 6, update(t) { const a = Math.min(1, t * 6); pivot.quaternion.setFromAxisAngle(ax, -a * a * 1.45); if (t > .8) pivot.position.y = o.y - (t - .8) * 10; }, end() { scene.remove(pivot); log.geometry.dispose(); crown.geometry.dispose(); } });
  }
}
function scatter(R) {
  ENV.list.length = 0; ENV.grid.clear();
  const rnd = mulberry(R.seed * 99);
  const N = 1100;
  const round = new THREE.IcosahedronGeometry(1, 1), pine = new THREE.ConeGeometry(1, 1, 7), trunk = new THREE.CylinderGeometry(.18, .28, 1, 6);
  const iC = new THREE.InstancedMesh(round, M.leaf, N), iP = new THREE.InstancedMesh(pine, M.leaf, N * 2), iT = new THREE.InstancedMesh(trunk, M.trunk, N);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = V3(), p = V3(), e = new THREE.Euler();
  let k = 0, kc = 0, kp = 0;
  for (let i = 0; i < N * 4 && k < N; i++) {
    const x = (rnd() - .5) * 2100, z = (rnd() - .5) * 2100, d = Math.hypot(x, z);
    if (d < 125 || d > 1050) continue;
    const h = heightAt(x, z); if (h < R.water + 2 || h > 170) continue;
    if (normalAt(x, z, _a).y < .86) continue;
    // aglomera em bosques
    if (vnoise(x * .01 + 7, z * .01) < .42 && d > 160) continue;
    const sc = .7 + rnd() * .9, th = 3 * sc, isPine = rnd() < .45;
    e.set(0, rnd() * TAU, 0); q.setFromEuler(e);
    const o = { type: 'tree', x, z, y: h, r: 1.4 * sc, h: th, s: sc, pine: isPine, alive: true, parts: [] };
    s.set(sc, th, sc); p.set(x, h + th / 2, z); m4.compose(p, q, s); iT.setMatrixAt(k, m4); o.parts.push([iT, k]);
    if (isPine) {
      for (let j = 0; j < 2; j++) { s.set(1.7 * sc * (1 - j * .3), 2.6 * sc, 1.7 * sc * (1 - j * .3)); p.set(x, h + th + (j * 1.5 + .6) * sc, z); m4.compose(p, q, s); iP.setMatrixAt(kp, m4); o.parts.push([iP, kp]); kp++; }
    } else {
      s.set(2.3 * sc * (0.8 + rnd() * .5), 1.6 * sc, 2.3 * sc * (0.8 + rnd() * .5)); p.set(x, h + th + 1.0 * sc, z); m4.compose(p, q, s); iC.setMatrixAt(kc, m4); o.parts.push([iC, kc]); kc++;
    }
    envAdd(o); k++;
  }
  iT.count = k; iC.count = kc; iP.count = kp;
  for (const m of [iC, iP, iT]) { m.castShadow = true; m.receiveShadow = true; world.add(m); }
  // pedras arredondadas
  const NR = 360, rg = new THREE.IcosahedronGeometry(1, 1), iR = new THREE.InstancedMesh(rg, M.rock, NR);
  k = 0;
  for (let i = 0; i < NR * 3 && k < NR; i++) {
    const x = (rnd() - .5) * 2100, z = (rnd() - .5) * 2100; if (Math.hypot(x, z) < 118) continue;
    const h = heightAt(x, z), sc = .7 + rnd() * rnd() * 4;
    e.set(rnd() * 3, rnd() * 3, rnd() * 3); q.setFromEuler(e); s.set(sc * (1 + rnd() * .6), sc * .65, sc); p.set(x, h + sc * .15, z);
    m4.compose(p, q, s); iR.setMatrixAt(k, m4);
    envAdd({ type: 'rock', x, z, y: h, r: sc * 1.1, h: sc, alive: true, parts: [[iR, k]] }); k++;
  }
  iR.count = k; iR.castShadow = iR.receiveShadow = true;
  world.add(iR);
}

// ============================================================ base
// resistência do material: >1 aguenta mais (concreto armado), <1 cede fácil (madeira/tijolo)
const RES = { 'Centro de comando': 3, 'Hangar': 1.6, 'Gerador': 1.4, 'Radar': 1.1, 'Combustível': .7, 'Munição': 1.2, 'Mineração': 1.4, 'Casa': .3 };
const bY = b => b.baseY ?? region.baseH;
function addBuilding(name, x, z, hp, radius, height, build, opt = {}) {
  const g = build(); const y = opt.y ?? region.baseH;
  g.position.set(x, y, z); shadowAll(g); world.add(g);
  const blob = mesh(new THREE.PlaneGeometry(1, 1), M.blob, x, y + .12, z); blob.rotation.x = -Math.PI / 2; blob.scale.set(radius * 2.9, radius * 2.9, 1); blob.renderOrder = 1; world.add(blob);
  const b = { name, mesh: g, pos: V3(x, y + height * .5, z), vel: V3(), radius, height, hp, maxHp: hp, alive: true, isBuilding: true, baseY: y, res: opt.res ?? RES[name] ?? 1, civil: !!opt.civil };
  buildings.push(b); prepBuilding(b); return b;
}
const PADS = { turret: [0, 0, 0], tank: [-26, 32, Math.PI * .15], heli: [28, 24, -Math.PI * .1], hover: [-34, -22, Math.PI * .8], heavy: [-40, 30, Math.PI * .25], aadrone: [0, 0, 0], jet: [40, -30, -Math.PI * .7], drone: [14, 40, 0], saucer: [0, 58, Math.PI] };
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
function buildBase(R) {
  const y = R.baseH;
  // piso da base sem círculo: um disco só, com alfa em MANCHAS (ruído fractal). O concreto é inteiro perto dos prédios,
  // vai rachando em placas e ilhas no meio do caminho e some no relevo de pedregulhos brilhantes antes das barricadas.
  let ground;
  { const S2 = 1024, c = document.createElement('canvas'); c.width = c.height = S2; const g2 = c.getContext('2d'), im = g2.createImageData(S2, S2);
    const P = new Float32Array(64 * 64).map(() => Math.random());
    const vn = (x, z) => { const xi = Math.floor(x), zi = Math.floor(z), fx = x - xi, fz = z - zi, a = (i, j) => P[((zi + j) & 63) * 64 + ((xi + i) & 63)];
      const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz); return (a(0, 0) * (1 - sx) + a(1, 0) * sx) * (1 - sz) + (a(0, 1) * (1 - sx) + a(1, 1) * sx) * sz; };
    const fbm = (x, z) => vn(x, z) * .5 + vn(x * 2.1, z * 2.1) * .27 + vn(x * 4.3, z * 4.3) * .15 + vn(x * 9.1, z * 9.1) * .08;
    for (let yy = 0; yy < S2; yy++) for (let xx = 0; xx < S2; xx++) { const wx = (xx / S2 * 2 - 1) * 118, wz = (yy / S2 * 2 - 1) * 118, r = Math.hypot(wx, wz);
      const n = fbm(wx / 22 + 50, wz / 22 + 50), crack = Math.abs(vn(wx / 6 + 9, wz / 6 + 3) - .5);
      let a = 1 - smooth(38, 104, r + (n - .5) * 70); // borda totalmente irregular: ilhas e baías de 30–40 m
      a = smooth(.25, .6, a + (n - .5) * .5); if (a > .05 && a < .95 && crack < .03) a *= .2; // rachaduras na transição
      const q = (yy * S2 + xx) * 4; im.data[q] = im.data[q + 1] = im.data[q + 2] = 255 * clamp(a, 0, 1); im.data[q + 3] = 255; }
    g2.putImageData(im, 0, 0); const am = new THREE.CanvasTexture(c);
    const fm = M.base.clone(); fm.alphaMap = am; fm.alphaTest = .5; fm.userData.shared = true; // alphaTest: borda nítida de placa quebrada, sem transparência pesada
    ground = mesh(new THREE.CircleGeometry(118, 96), fm, 0, y + .06, 0); ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true;
    // CircleGeometry: UV planar 0..1 sobre o diâmetro -> bate com o canvas
    // poeira/cascalho por cima da borda: anel translúcido do mesmo pó para suavizar a junção concreto→pedregulho
    const dm = new THREE.MeshStandardMaterial({ color: '#7a6a55', roughness: 1, transparent: true, depthWrite: false, alphaMap: am, opacity: .35 }); dm.userData.shared = true;
    const dust = mesh(new THREE.CircleGeometry(120, 96), dm, 0, y + .04, 0); dust.rotation.x = -Math.PI / 2; dust.scale.setScalar(1.04); dust.receiveShadow = true; world.add(dust); }
  TEX.concrete.repeat.set(1, 1);
  world.add(ground);
  // heliponto e pátio do tanque
  const hp = mesh(new THREE.CircleGeometry(11, 32), M.pad, PADS.heli[0], y + .1, PADS.heli[1]); hp.rotation.x = -Math.PI / 2; hp.receiveShadow = true; world.add(hp);
  const tp = mesh(new THREE.PlaneGeometry(14, 18), M.concrete, PADS.tank[0], y + .1, PADS.tank[1]); tp.rotation.x = -Math.PI / 2; tp.receiveShadow = true; world.add(tp);
  COLOR_LIGHTS.forEach((l, i) => { const p = COLOR_POS[i]; l.position.set(p[0], y + p[1], p[2]); l.userData.dead = false; l.visible = true; l.shadow.autoUpdate = true; });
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
  updateHalos();
  // plataforma da torreta
  world.add(shadowAll(cyl(6, 7, 1.4, 20, M.concrete, 0, y + .7, 0)));
  // centro de comando (bunker abobadado com torre)
  addRooms(addBuilding('Centro de comando', -8, -55, 1000, 17, 14, () => {
    const g = new THREE.Group();
    const d = lathe([[0, 0], [18, 0], [18, 3], [16.5, 7.5], [12, 11.5], [5, 13.3], [0, 13.6]], 40, M.concrete); d.scale.z = .62; g.add(d);
    const w = mesh(new THREE.TorusGeometry(17.2, .35, 6, 48), M.win, 0, 5, 0); w.rotation.x = Math.PI / 2; w.scale.y = .62; g.add(w);
    g.add(rbox(7, 5, 3, 1.2, M.dark, 0, 2.5, 10.4));
    const t = lathe([[0, 0], [3.6, 0], [2.4, 19], [4.6, 21], [4.8, 24], [3, 25.5], [0, 26]], 24, M.concrete, -11, 0, -3); g.add(t);
    g.add(mesh(new THREE.TorusGeometry(4.75, .4, 6, 32), M.win, -11, 22.6, -3).rotateX(Math.PI / 2));
    g.add(cyl(.2, .2, 10, 6, M.metal, -11, 31, -3), mesh(new THREE.SphereGeometry(.45, 10, 8), M.redLamp, -11, 36.2, -3), Object.assign(halo(new THREE.Color(.9, .08, .05), 22, -11, 36.2, -3), { userData: { flareOmni: '#ff4a30' } }));
    return g;
  }), ccRooms());
  // radar
  addBuilding('Radar', 46, -34, 450, 8, 14, () => {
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
    d.add(cyl(.35, .25, .8, 10, M.dark, 0, fy, 0), mesh(new THREE.SphereGeometry(.3, 10, 8), M.glowG, 0, fy + .4, 0)); // receptor
    dish.add(box(1.4, 1.6, 1.4, M.metal, 0, -.4, 0)); // junta de elevação
    g.add(dish); animators.push(dt => { dish.rotation.y += dt * .9; });
    return g;
  });
  // hangares abobadados com nervuras
  for (const hz of [2, 40]) addRooms(addBuilding('Hangar', -64, hz, 650, 15, 9, () => {
    const g = new THREE.Group();
    const geo = new THREE.CylinderGeometry(9, 9, 30, 28, 1, false, 0, Math.PI); geo.rotateZ(Math.PI / 2);
    g.add(mesh(geo, M.metal));
    for (let i = -2; i <= 2; i++) { const r = mesh(new THREE.TorusGeometry(9.15, .28, 6, 24, Math.PI), M.dark, i * 6.5, 0, 0); r.rotation.y = Math.PI / 2; g.add(r); }
    g.add(rbox(.6, 7, 12, .3, M.dark, 15.1, 3.5, 0), rbox(.3, .5, 11, .2, M.win, 15.45, 6.6, 0));
    return g;
  }), hangarRooms());
  // tanques de combustível arredondados
  for (const [fx, fz] of [[56, 30], [69, 40], [55, 47]]) addBuilding('Combustível', fx, fz, 320, 6, 10, () => {
    const g = new THREE.Group();
    g.add(lathe([[0, 0], [5, 0], [5.2, .5], [5.2, 8], [4.2, 10], [2, 11], [0, 11.2]], 28, M.white));
    g.add(mesh(new THREE.TorusGeometry(5.25, .3, 6, 32), M.red, 0, 6, 0).rotateX(Math.PI / 2));
    return g;
  });
  // depósito de munição: bunker semienterrado com portão blindado e caixas — sem ele não há rearme
  // centro de mineração: sonda com broca giratória, esteira e pilha de minério — produz minério sem parar
  addBuilding('Mineração', 30, -78, 480, 9, 16, () => {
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
  addBuilding('Munição', -48, -36, 420, 8, 6, () => {
    const g = new THREE.Group();
    g.add(rbox(13, 4.6, 9, .8, M.concrete, 0, 2.3, 0), rbox(13.6, .7, 9.6, .3, M.dark, 0, 4.8, 0));
    g.add(box(5, 3.4, .3, M.metal, 0, 1.7, 4.55), box(5.2, .25, .35, M.glowO || M.dark, 0, 3.55, 4.6));
    for (let i = 0; i < 6; i++) g.add(rbox(1.3, 1.0, 1.0, .1, M.camo, -5.5 + (i % 3) * 1.4, .5 + Math.floor(i / 3) * 1.02, 5.6));
    g.add(cyl(.5, .5, 1.3, 12, M.red || M.dark, 5.3, .65, 5.6), cyl(.5, .5, 1.3, 12, M.red || M.dark, 4.1, .65, 5.8));
    return g;
  });
  // gerador: torre de resfriamento hiperboloide
  addBuilding('Gerador', 18, 64, 520, 9, 8, () => {
    const g = new THREE.Group();
    const t = lathe([[7.5, 0], [6, 3], [4.8, 6.5], [5.2, 9.5], [5.8, 11]], 32, M.concrete); t.material = M.concrete; g.add(t);
    g.add(mesh(new THREE.CircleGeometry(5.6, 24), M.glowG, 0, 10.6, 0).rotateX(-Math.PI / 2));
    g.add(mesh(new THREE.TorusGeometry(6.6, .3, 6, 36), M.glowG, 0, 2.6, 0).rotateX(Math.PI / 2));
    return g;
  });
  // postes de luz e barreiras
  LAMPS.length = 0; LAMP_HEADS.length = 0;
  // (postes brancos do perímetro removidos a pedido: a base é iluminada pelas luzes coloridas)
  buildBarricades(y);
  // caixas e caminhões
  for (let i = 0; i < 14; i++) { const c = shadowAll(rbox(2.4, 2.4, 2.4, .35, M.camo, rand(-40, 40), y + 1.2, rand(70, 88))); world.add(c); addProp('crate', c.position.x, c.position.z, 1.4, 2.4, 15, [c], { hex: '#6b6a45' }); }
  for (let i = 0; i < 3; i++) {
    const t = new THREE.Group(); t.add(rbox(2.6, 2.2, 3, .6, M.camo, 0, 1.6, 2.6), rbox(2.6, 2.8, 5.5, .5, M.camo, 0, 1.9, -1.6));
    for (const wz of [2.6, -.4, -2.8]) for (const wx of [-1.3, 1.3]) { const w = cyl(.55, .55, .4, 10, M.track, wx, .55, wz); w.rotation.z = Math.PI / 2; t.add(w); }
    t.position.set(-30 + i * 8, y, -18); t.rotation.y = .2; world.add(shadowAll(t));
    addProp('truck', t.position.x, t.position.z, 3.2, 3, 60, [t], { hex: '#5d5f3e' });
  }
}
function updateHalos() {
  COLOR_HALOS.forEach(([b, h], i) => {
    const c = new THREE.Color(S['cl' + (i + 1)]);
    b.material.color.copy(c).multiplyScalar(S.colorLights ? 1.6 : .15);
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
  r.energia = Math.min(RES_CAP.energia, r.energia + 4 * en * dt);
  const pw = r.energia > 1 ? 1 : .25; // sem energia, as fábricas quase param
  r.minerio = Math.min(RES_CAP.minerio, r.minerio + 3 * mine * pw * dt); r.energia = Math.max(0, r.energia - .8 * mine * dt);
  r.municao = Math.min(RES_CAP.municao, r.municao + 2.5 * am * pw * dt); r.energia = Math.max(0, r.energia - .6 * am * dt);
  r.combustivel = Math.min(RES_CAP.combustivel, r.combustivel + 2 * fu * dt);
  const mb = buildings.find(b => b.name === 'Mineração'); if (mb && mb.alive && mb.mesh.userData.drill) { const d = mb.mesh.userData.drill; d.rotation.y += dt * 4 * pw; d.position.y = 2.2 + Math.sin(G.time * 1.3) * .35; }
  if ((G.resT = (G.resT || 0) - dt) <= 0) { G.resT = .5; drawResources(); }
}
function drawResources() {
  let el = $('resBar'); if (!el) { el = document.createElement('div'); el.id = 'resBar'; el.style.cssText = 'margin-top:6px;font-size:12px;line-height:1.5;opacity:.92'; const o = $('obj'); if (!o) return; o.appendChild(el); }
  const army = armyCount();
  el.innerHTML = `<span style="color:#7dffa8;margin-right:9px">🪖 Exército ${army.ativos}/${army.total} em combate${army.espera ? ' · ' + army.espera + ' em espera' : ''}</span><span style="color:#ff8a7a">☠ Inimigos ${army.ini} (✈ ${army.ar} · ⛟ ${army.chao})</span><br><span style="color:#ffd27a;margin-right:9px">👷 Técnicos ${G.techs || 0}/${TECH_MAX}${JOBS.length ? ' · ' + JOBS.length + ' em serviço' : ''} <small>(B: contratar ${costTxt(TECH_COST)})</small></span><br>` + Object.keys(RES_NAME).map(k => { const v = G.res[k], low = k !== 'minerio' && v < 30; return `<span style="color:${low ? '#ff7a6a' : '#cfe'};margin-right:9px">${RES_NAME[k]} ${Math.floor(v)}</span>`; }).join('');
}
function baseSupply(name) { let a = 0, n = 0; for (const b of buildings) if (b.name === name) { n++; if (b.alive) a += Math.max(0, b.hp) / b.maxHp; } return n ? a / n : 1; }
function baseIntegrity() {
  let h = 0, m = 0; for (const b of buildings) { if (b.civil) continue; h += Math.max(0, b.hp); m += b.maxHp; }
  return m ? h / m : 1;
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
    weapons: [{ name: 'Canhão de impacto (explode na mira)', rate: .45, dmg: 260, splash: 36, blastR: 36, range: 900, spread: 2.2, kind: 'blast' },
              { name: 'Onda sônica', rate: .75, speed: 130, dmg: 190, splash: 28, ammo: 6, reload: 3, kind: 'sonic' }] },
  heli: { name: 'Helicóptero Harpia', mass: 7000, hp: 280, radius: 5, cam: { dist: 19, height: 5, pivot: 1 },
    weapons: [{ name: 'Canhão 30mm', rate: 11, speed: 480, dmg: 11, spread: .9, kind: 'bullet' },
              { name: 'Foguetes perseguidores', rate: 3, speed: 200, dmg: 105, splash: 9, ammo: 16, reload: 2.2, kind: 'missile', seek: true }] },
  aadrone: { name: 'Torre Antidrone Guará', cls: 'turret', mass: Infinity, hp: 600, radius: 4.2, cam: { dist: 13, height: 6.5, pivot: 4 },
    weapons: [{ name: 'Canhão 30mm (estilhaço)', rate: 10, speed: 600, dmg: 9, splash: 2.5, spread: .45, kind: 'bullet' },
              { name: 'Mini-interceptores', rate: 5, speed: 240, dmg: 45, splash: 4, ammo: 24, reload: .9, kind: 'missile', seek: true, turn: 9 }] },
  // ---- veículos extras (capturados dos Ossari / protótipos) — usam a física de uma classe base com ajustes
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
    weapons: [{ name: 'Laser', rate: 7, speed: 0, dmg: 20, range: 900, kind: 'laser' },
              { name: 'Onda de choque', rate: .5, dmg: 650, radius: 75, ammo: 2, reload: 14, kind: 'nova' }] }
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
  for (let i = 0; i < 4; i++) { const b = rbox(.55, .08, 11.5, .04, M.dark, 0, 0, 0); b.rotation.y = i * Math.PI / 4 * 2; rotor.add(b); }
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
  return { g, body, rotor, trot, disc, muzzles: [[gz], pods], lights };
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
  return { g, body, rotor, trot, muzzles: [[gz], [gz]], lights: [] };
}
const MAKE = { aadrone: mkTurret, turret: mkTurret, tank: mkTank, heavy: mkHeavy, heli: mkHeli, hover: mkHover, jet: mkJet, drone: mkPlayerDrone, saucer: mkSaucer };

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
  const def = VEH[kind];
  const v = { kind, cls, def, m, group: m.g, pos: m.g.position, vel: V3(), hp: def.hp, maxHp: def.hp, radius: def.radius, yaw, aimYaw: yaw, aimPitch: .12,
    speed: 0, cool: [0, 0], ammo: def.weapons.map(w => w.ammo ?? Infinity), reloadT: [0, 0], alive: true, mi: [0, 0], rapid: 0 };
  world.add(m.g); vehicles.push(v);
  for (const hl of m.lights || []) { hl.v = v; VEH_LIGHTS.push(hl); }
  applyVehLights(); return v;
}

// ============================================================ inimigos
const ENEMY = {
  fighter: { name: 'Lâmina', mass: 12000, hp: 50, atk: 35,  radius: 5.5, size: 1.6, score: 100, air: true },
  bomber: { name: 'Colosso', mass: 90000, hp: 320, atk: 170,  radius: 13, size: 3.2, score: 400, air: true },
  crawler: { name: 'Rastejador', mass: 35000, hp: 150, atk: 32,  radius: 3.8, size: 1.8, score: 150, air: false },
  buggy: { name: 'Saqueador', mass: 5000, hp: 50, atk: 9,  radius: 2.6, size: 1.1, score: 90, air: false },
  dropship: { name: 'Nave-matriz', mass: 2000000, hp: 4000, atk: 260,  radius: 26, size: 6, score: 3000, air: true },
  drone: { name: 'Drone explosivo', mass: 400, hp: 22, atk: 130,  radius: 2.4, size: .9, score: 60, air: true },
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
  for (const [k, f] of Object.entries({ fighter: mkFighter, bomber: mkBomber, crawler: mkCrawler, buggy: mkBuggy, dropship: mkDropship, drone: mkDrone })) {
    const t = f(), mm = new Map();
    t.traverse(o => { if (o.isMesh) { o.castShadow = true; o.geometry.userData = {}; o.userData.shared = true; o.material = Array.isArray(o.material) ? o.material.map(m => enemyFogMat(m, mm)) : enemyFogMat(o.material, mm); } }); TEMPL[k] = t;
  }
}
templates();
const enemies = [];
const MISSILE_RANGE = 2000, RADAR_RANGE = 2000, LOCK_RANGE = 1100; // mísseis perseguidores e radar: 2 km; travar míssil: até 1,1 km
// raio de nascimento: ~1 km além do que a névoa deixa ver (ar até 2,5 km; chão até a borda do mapa)
function visRange() { return clamp(1.6 / Math.max(S.fogDensity || .001, .0003), 500, 1500); }
function spawnR(ground) { const r = visRange() + 1000; return ground ? Math.min(1240, r) : Math.min(2500, r); }
function spawnEnemy(kind, opt = {}) {
  const def = ENEMY[kind];
  let mesh3;
  if (kind === 'power') {
    const P = POWERS[opt.ptype];
    mesh3 = new THREE.Mesh(new THREE.IcosahedronGeometry(1.7, 0), new THREE.MeshBasicMaterial({ color: new THREE.Color(...P.col), wireframe: false }));
  } else { mesh3 = TEMPL[kind].clone(); // luzes da nave: material próprio p/ apagar de longe sem afetar as outras
    mesh3.userData.stars = []; mesh3.traverse(o => { if (o.isSprite && o.userData.star) { o.material = o.material.clone(); o.material.userData.shared = false; o.userData.op0 = o.material.opacity; o.userData.s0 = o.scale.x; mesh3.userData.stars.push(o); } }); }
  if (kind === 'dropship') mesh3.userData.ring = mesh3.children.find(c => c.geometry && c.geometry.type === 'TorusGeometry');
  const e = { kind, def, mesh: mesh3, pos: mesh3.position, vel: V3(), hp: def.hp, maxHp: def.hp, radius: def.radius, alive: true, dying: false, t: 0, cd: rand(.5, 2), state: 'attack', hostile: kind !== 'power', ptype: opt.ptype };
  if (kind === 'dropship' && G.mission && G.mission.bossHp) e.hp = e.maxHp = Math.round(def.hp * G.mission.bossHp);
  const ground = kind === 'crawler' || kind === 'buggy';
  const az = (ground ? (Math.random() < .65 && G.waveGround !== undefined ? G.waveGround : pick(G.groundDirs || [region.spawnAz])) + rand(-7, 7)
    : pick(G.airDirs || [region.spawnAz]) + (G.waveRot || 0) + (G.wavePincer && Math.random() < .5 ? 180 : 0) + rand(-30, 30)) * DEG;
  if (opt.pos) e.pos.copy(opt.pos);
  else if (kind === 'drone' && opt.far) {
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
  if (def.air && kind !== 'drone' && kind !== 'power') e.pos.y = Math.max(e.pos.y, heightAt(e.pos.x, e.pos.z) + (kind === 'dropship' ? 140 : kind === 'bomber' ? 100 : 70));
  if (def.air && kind !== 'drone' && kind !== 'power' && kind !== 'dropship') {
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
    if (!b.alive) continue;
    const along = b.pos.x * ux + b.pos.z * uz; if (along < r0 - b.radius - 20 || along > r1) continue;
    if (Math.abs(b.pos.x * uz - b.pos.z * ux) < b.radius + 14) return false;
  }
  return true;
}
function setupCorridors(m) {
  const n = m.dirs || 1, free = [];
  for (let a = -180; a < 180; a += 5) if (corridorClear(a)) free.push(a);
  const want = [0, 75, -75, 150, -150].slice(0, Math.max(n, 1));
  const g = [];
  for (const w of want) { let best = null, bd = 1e9; for (const a of free) { const d = Math.abs(((a - w + 540) % 360) - 180); if (d < bd && !g.some(x => Math.abs(((x - a + 540) % 360) - 180) < 30)) { bd = d; best = a; } } if (best !== null) g.push(best); }
  G.groundDirs = g.length ? g : [region.spawnAz];
  G.airDirs = want.slice(0, Math.max(1, m.airDirs || n)).map(a => a);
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
  const m = G.mission; if (!m || G.state !== 'play') return;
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
    if (!e.alive || e.dying || !e.hostile || e.diving || Math.random() > .35) continue;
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
  const alive = buildings.filter(b => b.alive && !b.civil);
  if (G.state === 'menu') return menuAiPick(); // tela inicial: seguem a estratégia da rodada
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
    let k = f; if (gen < .6 && Math.random() < (.6 - gen) * dt * 6) k *= rand(0, .4); // piscadas de queda de tensão
    l.intensity = l.userData.base * k; }
  for (const [bulb, h] of COLOR_HALOS) { if (h && h.visible) h.material.opacity = .9 * f; }
}
function menuHit(at, b) {
  if (G.state !== 'menu') return;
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
  const alive = buildings.filter(b => b.alive && !b.civil); if (!alive.length) return null;
  const S1 = MENU_STRATS[MAI.strat] || MENU_STRATS.espalhado;
  // em toda rodada o primeiro objetivo é apagar a base: derrubar os postes; depois segue a estratégia
  { const ps = ENV.list.filter(o => o.type === 'pole' && o.alive); if (ps.length && Math.random() < .8) return poleTarget(pick(ps)); }
  for (const n of S1.ordem) {
    if (n === 'POSTES') { const ps = ENV.list.filter(o => o.type === 'pole' && o.alive); if (ps.length) return poleTarget(pick(ps)); continue; }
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
    end() { if (Lt) Lt.follow = null; if (!H) return; menuHit(H, hb); for (let i = 0; i < 8; i++) FIRE.spawn(H.x, H.y, H.z, rand(-9, 9), rand(2, 12), rand(-9, 9), rand(.15, .35), .7, .1, 6, 1.6, 4.5, 3, .6, 3, 1, 1, 18);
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
function updateEnemy(e, dt) {
  e.t += dt;
  const def = e.def;
  if (e.convoy && !e.dying) { // comboio bônus: atravessa o mapa em linha reta sem atirar
    e.pos.addScaledVector(e.vel, dt); e.pos.y = heightAt(e.pos.x, e.pos.z) + 1;
    e.mesh.rotation.y = Math.atan2(e.vel.x, e.vel.z);
    envQuery(e.pos.x, e.pos.z, 2.5, o => destroyEnv(o, e.pos));
    if (e.t > 40 || Math.hypot(e.pos.x, e.pos.z) > 1100) { if (G.convoyLeft > 0) { G.convoyLeft = 0; radio('O comboio escapou.'); } removeEnemy(e); }
    return;
  }
  if (e.dying) { // queda em chamas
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
    return;
  }
  const ground = heightAt(e.pos.x, e.pos.z);
  if (e.kind === 'drone' && (e.diving || e.t > e.diveT)) {
    // drone kamikaze: mergulha no alvo e detona
    if (!e.diving) { e.diving = true; e.target = pickTarget(e); radio('Drone explosivo em rota de colisão!'); sfx('alarm', .7); e.spd = 40; }
    if (!e.target || e.target.alive === false) e.target = player && player.alive ? player : pickTarget(e);
    const tc = centerOf(e.target, V3());
    e.spd = Math.min(e.spd + 60 * dt, 105);
    const hd = Math.hypot(tc.x - e.pos.x, tc.z - e.pos.z);
    steer(e, hd > 50 ? _c.set(tc.x, Math.max(tc.y, heightAt(e.pos.x, e.pos.z) + 25), tc.z) : tc, 3.2, e.spd, dt, hd > 50 ? heightAt(e.pos.x, e.pos.z) + 12 : -1e9);
    FIRE.spawn(e.pos.x, e.pos.y, e.pos.z, 0, 0, 0, .22, 2.2, .4, 5, 1, .2, 1.2, .2, .05, 1, 0, 0);
    if (Math.random() < .5) SMOKE.spawn(e.pos.x, e.pos.y, e.pos.z, 0, 1, 0, 1.2, 1, 4, .15, .14, .13, .3, .3, .3, .5, .5, 0);
    const hitR = (e.target.isBuilding ? e.target.radius : e.target.radius || 4) + 3;
    if (e.pos.distanceTo(tc) < hitR || e.pos.y < heightAt(e.pos.x, e.pos.z) + .5) detonateDrone(e);
    return;
  }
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
    if (!e.bt || !e.bt.alive) e.bt = buildings.find(b => b.alive) ? pick(buildings.filter(b => b.alive)) : player;
    const dest = _d.copy(e.bt.pos); dest.y = Math.max(150, heightAt(e.pos.x, e.pos.z) + 90);
    const hd = Math.hypot(e.pos.x - e.bt.pos.x, e.pos.z - e.bt.pos.z);
    if (e.pass) { dest.copy(e.passPt); if (e.pos.distanceTo(e.passPt) < 80) { e.pass = false; e.bt = null; } }
    else if (hd < 6) { e.pass = true; _a.copy(e.vel).normalize(); e.passPt = e.pos.clone().addScaledVector(_a, 450); e.passPt.y = Math.max(150, heightAt(e.passPt.x, e.passPt.z) + 90); }
    e.cd -= dt * (G.eRate || 1);
    if (!e.pass && hd < 30 && e.cd <= 0) { spawnProjectile({ pos: e.pos.clone().add(_a.set(0, -4, 0)), vel: e.vel.clone().multiplyScalar(.6), owner: 'e', kind: 'bomb', dmg: 170, splash: 18, life: 12, gravity: 1 }); e.cd = .45; sfx('whistle', 1, e.pos); }
    steer(e, dest, .45, 26, dt, ground + 80);
    airCollide(e, ground);
    e.mesh.rotation.y += dt * .2;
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
  const goalT = player && player.alive ? player : pickTarget(e);
  if (!goalT) return;
  e.retarget = (e.retarget || 0) - dt;
  // escolhe o que atacar (revisto a cada 0,4 s): prédio no caminho > prédio da missão (papel 'base') > jogador ao alcance > prédio ao lado
  if (e.retarget <= 0) {
    e.retarget = .4;
    const blk = pathBlocker(e, goalT.pos, 60);
    let shoot = null;
    if (blk && blk.pos.distanceTo(e.pos) < blk.radius + 50) shoot = blk;
    else if (e.role === 'base') { let nb = null, nd = 70; for (const b of buildings) if (b.alive && !b.civil) { const d = Math.hypot(b.pos.x - e.pos.x, b.pos.z - e.pos.z) - b.radius; if (d < nd) { nd = d; nb = b; } } shoot = nb; }
    if (!shoot && player && player.alive && e.pos.distanceTo(player.pos) < (fast ? 190 : 125)) shoot = player;
    if (!shoot) { for (const b of buildings) if (b.alive && Math.hypot(b.pos.x - e.pos.x, b.pos.z - e.pos.z) < b.radius + 30) { shoot = b; break; } }
    e.shoot = shoot; e.blk = blk;
  }
  const sh = e.shoot && e.shoot.alive !== false ? e.shoot : null;
  // para onde andar: direto ao objetivo; prédio do papel 'base' vira o destino até cair
  const dest = sh && sh.isBuilding && e.role === 'base' && sh !== e.blk ? sh : goalT;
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
  const near = dest === player && dist < 90;
  if (fast && near) _a.set(-_a.z, 0, _a.x).multiplyScalar(e.orbit || (e.orbit = Math.random() < .5 ? 1 : -1)).addScaledVector(_b.set(dest.pos.x - e.pos.x, 0, dest.pos.z - e.pos.z).normalize(), dist < 50 ? -.5 : .2).normalize();
  else if (fast) _a.applyAxisAngle(_b.set(0, 1, 0), Math.sin(e.t * 1.7) * .3);
  const stopAt = dest.isBuilding ? dest.radius + 30 : 70;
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
    if (o.solid) { pushOut(e.pos, e.vel, o, e.radius * .7); hitEnv(o, 160 * Math.pow((e.def.mass || 5000) / 55000, 1.5) * (1 / 60) * 3, e.pos); return; }
    const dmg = o.type === 'tree' ? .6 : o.type === 'rock' ? 2.5 : (o.h || 2) > 3 ? 2 : 1.2;
    destroyEnv(o, e.pos); hurtEnemy(e, dmg); e.vel.multiplyScalar(o.type === 'rock' ? .6 : .92);
  });
  if (!e.alive) return;
  e.pos.y = heightAt(e.pos.x, e.pos.z) + 1 + Math.sin(e.t * 3) * .25;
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
    if (e.pos.y > ground + (o.h || 6) + 1) return;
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
  if (!e.alive || e.dying) return;
  if (e.kind === 'power') { collectPower(e); return; }
  // escudo da nave-matriz: enquanto houver caças/bombardeiros de escolta, só 15% do dano passa
  if (e.kind === 'dropship') {
    let esc = 0; for (const o of enemies) if (o.alive && !o.dying && (o.kind === 'fighter' || o.kind === 'bomber')) esc++;
    if (esc) { dmg *= .15; if (G.time - (G.shieldMsg || -99) > 20) { G.shieldMsg = G.time; radio('A matriz está com escudo! Derrube a escolta (' + esc + ' aeronaves) para desligá-lo.'); } }
  }
  // o apoio enfraquece a matriz/chefe, mas não a derruba: até 30% da vida; o resto é com o jogador
  if ((e.kind === 'dropship' || e.boss) && G.curSrc === 'sup' && player && player.alive) {
    const fl = e.maxHp * BOSS_FLOOR; if (e.hp - dmg < fl) { dmg = Math.max(0, e.hp - fl);
      if (!G.bossFloorMsg) { G.bossFloorMsg = true; radio('O apoio deixou a matriz em ' + Math.round(BOSS_FLOOR * 100) + '%. O golpe final é seu!'); } }
    if (dmg <= 0) return;
  }
  e.lastSrc = G.curSrc; e.lastSrcV = G.curSrcV; if (G.curSrc === 'sup' && G.ai && G.ai[G.curSrcV] && !e.hitBy?.[G.curSrcV + G.time.toFixed(1)]) G.ai[G.curSrcV].hits++; e.hp -= dmg; if (G.curSrc !== 'sup') { G.hits++; if (player && !G.bot) { const vs = vstat(player.kind); vs.hits++; vs.engSum += e.pos.distanceTo(player.pos); vs.engN++; } }
  hitMarker();
  if (e.hp <= 0) killEnemy(e);
}
function killEnemy(e) {
  G.score += e.def.score; G.kills++; if (e.lastSrc === 'sup') { G.supKills = (G.supKills || 0) + 1; if (G.ai && G.ai[e.lastSrcV]) G.ai[e.lastSrcV].kills++; } else if (player && !G.bot) vstat(player.kind).kills++; else if (G.bot) G.botKills = (G.botKills || 0) + 1;
  if (e.convoy && G.convoyLeft > 0 && --G.convoyLeft === 0) { G.score += 1500; radio('Comboio inteiro destruído! +1500 pontos e um bônus.'); sfx('power', 1); spawnEnemy('power', { pos: e.pos.clone().setY(heightAt(e.pos.x, e.pos.z) + 8), ptype: pick(Object.keys(POWERS)) }); }
  onKill(e);
  if (G.lock === e) { G.lock = null; G.locked = false; G.lockP = 0; }
  if (e.def.air && e.kind !== 'drone' && e.kind !== 'dropship') {
    e.dying = true; e.hostile = false; e.t = 0; e.spin = rand(-4, 4);
    explode(e.pos, e.def.size * .7, {});
  } else if (e.kind === 'dropship') {
    for (let i = 0; i < 8; i++) setTimeout(() => explode(_a.copy(e.pos).add(_b.set(rand(-25, 25), rand(-10, 10), rand(-25, 25))), rand(3, 5), { debris: true }), i * 180);
    setTimeout(() => { explode(e.pos, 9, { debris: true, hurt: true }); wreckDamage(e, e.pos, 20); removeEnemy(e); }, 1600);
    e.dying = true; e.hostile = false; e.vel.set(0, 0, 0); e.spin = .3; e.t = -10;
  } else { explode(e.pos, e.def.size, { debris: true, hurt: true }); wreckDamage(e, e.pos); removeEnemy(e); }
  const chance = G.mode === 'arcade' ? .16 : .07;
  if (e.kind !== 'drone' && Math.random() < chance) spawnEnemy('power', { pos: e.pos.clone().setY(Math.max(e.pos.y, heightAt(e.pos.x, e.pos.z) + 8)), ptype: pick(Object.keys(POWERS)) });
}
function collectPower(e) {
  if (!e.alive) return;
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
const PGEO = { bullet: new THREE.BoxGeometry(.16, .16, 3.4), shell: new THREE.SphereGeometry(.35, 8, 6), missile: new THREE.CylinderGeometry(.18, .18, 2.2, 8).rotateX(Math.PI / 2), plasma: new THREE.SphereGeometry(.4, 8, 6), lob: new THREE.SphereGeometry(.8, 10, 8), bomb: new THREE.CapsuleGeometry(.45, 1.3, 4, 8) };
const PMAT = { bullet: glow(5, 3.6, 1.2), bulletE: glow(5, 3.6, 1.2), shell: glow(5, 2.6, .8), missile: M.white, plasma: glow(2.6, .35, 1.9), lob: glow(.8, 5, 1.4), bomb: M.dark };
function spawnProjectile(o) {
  if (o.owner === 'e' && G.eDmg) o.dmg *= G.eDmg;
  const m = new THREE.Mesh(PGEO[o.kind], PMAT[o.kind]);
  if (o.kind === 'plasma') m.scale.set(1, 1, 3);
  m.position.copy(o.pos); scene.add(m);
  const p = Object.assign({ mesh: m, pos: m.position, prev: o.pos.clone(), age: 0, gravity: 0, splash: 0 }, o);
  p.pos = m.position;
  if (o.kind === 'missile') { p.light = grabLight(p, '#ffb070', 900); }
  const SC = { plasma: ['#ff6ae0', 3.6], lob: ['#8aff6a', 6], bullet: [o.owner === 'p' ? '#ffd27a' : '#ff9a5a', 2.2], missile: ['#ffc080', 4.5], shell: ['#ffb060', 3], bomb: ['#ff70d0', 2.4] }[o.kind];
  if (SC) { p.star = starSprite(SC[0], SC[1]); p.star.position.copy(p.pos); scene.add(p.star); }
  projectiles.push(p); return p;
}
function removeProjectile(p, i) { scene.remove(p.mesh); if (p.star) scene.remove(p.star); if (p.light) p.light.follow = null; projectiles.splice(i, 1); }
function updateProjectiles(dt) {
  for (let i = projectiles.length - 1; i >= 0; i--) {
    const p = projectiles[i];
    p.prev.copy(p.pos); p.age += dt; p.life -= dt; G.curSrc = p.src || null; G.curSrcV = p.srcV || null; G.curOwner = p.owner; G.curKind = p.kind;
    if (p.gravity) p.vel.y -= 9.8 * p.gravity * dt;
    if (p.gseek) { const T = p.gseek; if (!T.alive || T.dying) p.gseek = null; else {
      const sp = p.vel.length(); _ga.copy(p.vel).divideScalar(sp); centerOf(T, _gb); if (T.vel) _gb.addScaledVector(T.vel, Math.min(1, _gb.distanceTo(p.pos) / sp));
      _gb.sub(p.pos).normalize(); if (_ga.dot(_gb) > .9) { _ga.lerp(_gb, Math.min(1, S.gunSeek * dt)).normalize(); p.vel.copy(_ga).multiplyScalar(sp); } else p.gseek = null; } }
    if (p.kind === 'missile') {
      const sp = Math.min(p.maxSpeed, p.vel.length() + 220 * dt);
      // todo míssil do jogador é perseguidor: sem alvo (ou alvo morto), procura outro em voo
      if (p.owner === 'p' && (!p.target || !p.target.alive || p.target.dying)) {
        p.seekT = (p.seekT || 0) - dt;
        if (p.seekT <= 0) { p.seekT = .15; p.target = acquireMissileTarget(p.pos, _c.copy(p.vel).normalize(), 70 * DEG, MISSILE_RANGE); }
      }
      if (p.target && p.target.alive && !p.target.dying && p.age > (p.boost || .12)) {
        // mira no ponto de interceptação (onde o alvo vai estar), como os atiradores inimigos
        const T = p.target, tc = centerOf(T, _e), dist = tc.distanceTo(p.pos);
        const tgo = Math.min(3, dist / Math.max(60, sp));
        if (T.vel) tc.addScaledVector(T.vel, tgo * .95);
        missileRoute(p, tc, dt); // morro no caminho: mira acima da crista antes de descer no alvo
        _a.copy(p.vel).normalize(); _b.copy(tc).sub(p.pos).normalize();
        const turn = (p.turn || 6.5) * (dist < 120 ? 1.6 : 1);   // vira mais forte na aproximação final
        _a.lerp(_b, Math.min(1, turn * dt)).normalize(); p.vel.copy(_a);
        // espoleta de proximidade: explode ao passar perto (não precisa acertar em cheio)
        if (centerOf(T, _d).distanceTo(p.pos) < (T.radius || 3) + 4.5) { p.prox = T; }
      } else p.vel.normalize();
      terrainPullUp(p, sp, dt); // radar de terreno: nunca entra no morro
      p.vel.multiplyScalar(sp);
      _a.copy(p.vel).normalize();
      SMOKE.spawn(p.pos.x - _a.x * 1.2, p.pos.y - _a.y * 1.2, p.pos.z - _a.z * 1.2, rand(-.5, .5), rand(.3, 1), rand(-.5, .5), rand(1.2, 2), .8, 4.5, .55, .55, .55, .5, .5, .5, .45, .8, -.4);
      FIRE.spawn(p.pos.x - _a.x * 1.3, p.pos.y - _a.y * 1.3, p.pos.z - _a.z * 1.3, 0, 0, 0, .08, 2.4, .8, 6, 4, 1.6, 3, 1, .2, 1, 0, 0);
    } else if (p.kind === 'lob' || p.kind === 'plasma') {
      if (Math.random() < .5) FIRE.spawn(p.pos.x, p.pos.y, p.pos.z, 0, 0, 0, .18, p.kind === 'lob' ? 2.4 : 1.6, .2, p.kind === 'lob' ? .6 : 4, p.kind === 'lob' ? 4 : .5, p.kind === 'lob' ? 1 : 3, .1, .3, .2, .8, 0, 0);
    } else if (p.kind === 'shell') {
      if (Math.random() < .6) SMOKE.spawn(p.pos.x, p.pos.y, p.pos.z, 0, .5, 0, .8, .5, 2, .6, .6, .6, .6, .6, .6, .3, 1, 0);
    }
    p.pos.addScaledVector(p.vel, dt);
    _a.copy(p.pos).add(p.vel); p.mesh.lookAt(_a);
    if (p.star) p.star.position.copy(p.pos);
    let hit = false;
    if (p.prox && p.prox.alive && !p.prox.dying) { impact(p, p.pos.clone()); damageEnemy(p.prox, p.dmg); hit = true; }
    else if (p.owner === 'p') {
      for (const e of enemies) {
        if (!e.alive || e.dying) continue;
        if (segSphere(p.prev, p.pos, e.pos, e.radius + (p.kind === 'bullet' ? .6 : 1))) {
          impact(p, p.pos.clone()); damageEnemy(e, p.dmg); hit = true; break;
        }
      }
    } else {
      if (player && player.alive && segSphere(p.prev, p.pos, centerOf(player, _d), player.radius)) { const hr = hitRate(); AU.rate = hr; impact(p, p.pos.clone()); AU.rate = 1; damagePlayer(p.dmg, hr); hit = true; }
      else for (const sv of aiVehicles()) if (segSphere(p.prev, p.pos, centerOf(sv, _d), sv.radius)) { impact(p, p.pos.clone()); hurtVehicle(sv, p.dmg); hit = true; break; }
    }
    // prédios (os do jogador causam 35% do dano na própria base) e ruínas com paredes internas
    if (!hit) for (const b of buildings) {
      if (!b.alive && !(b.walls && b.walls.length)) continue;
      // cilindro do prédio (raio horizontal, até o telhado real) — não uma esfera que passa do telhado
      const top = bY(b) + (b.alive ? b.height * b.mesh.scale.y : 5.5);
      if (p.pos.y > top + 1 && p.prev.y > top + 1) continue;
      if (segSphere(p.prev, p.pos, _e.set(b.pos.x, Math.min(p.pos.y, top), b.pos.z), b.radius * (b.alive ? .9 : .8))) { impact(p, p.pos.clone()); damageBuilding(b, p.dmg * (p.owner === 'p' && b.alive ? .35 : 1), p.prev); if (p.owner === 'p' && b.alive) { const k = p.src === 'sup' ? 'ai_' + p.srcV : 'jogador'; (G.ff ||= {})[k] = (G.ff[k] || 0) + p.dmg * .35; } hit = true; break; }
    }
    // árvores, pedras, postes, barreiras, caixas, caminhões
    if (!hit) { const o = envHitSeg(p.prev, p.pos); if (o) { impact(p, p.pos.clone(), true); hitEnv(o, p.dmg, p.prev); hit = true; } }
    if (!hit) {
      const gh = heightAt(p.pos.x, p.pos.z);
      if (p.pos.y < gh) { p.pos.y = gh + .3; impact(p, p.pos.clone(), true); hit = true; }
      else if (p.pos.y < region.water) { splashWater(p.pos); hit = true; }
    }
    if (hit || p.life <= 0) {
      if (!hit && (p.kind === 'missile' || p.kind === 'shell')) impact(p, p.pos.clone());
      removeProjectile(p, i);
    } else if (p.mesh.material === PMAT.missile) { }
  }
  G.curSrc = null; G.curOwner = null;
}
function impact(p, at, ground = false) {
  if (p.kind === 'bullet') {
    for (let i = 0; i < 5; i++) FIRE.spawn(at.x, at.y, at.z, rand(-10, 10), rand(0, 12), rand(-10, 10), rand(.15, .35), .6, .1, 6, 4, 1.5, 2, .5, .1, 1, 1, 18);
    if (ground) for (let i = 0; i < 2; i++) SMOKE.spawn(at.x, at.y, at.z, rand(-1, 1), rand(1, 3), rand(-1, 1), rand(.6, 1.2), .6, 2.6, .55, .48, .38, .6, .55, .48, .6, 2, 1);
  } else if (p.kind === 'plasma') {
    if (ground) plasmaDisc(at, heightAt(at.x, at.z), .35, EXQ.n);
    for (let i = 0; i < 8; i++) FIRE.spawn(at.x, at.y, at.z, rand(-8, 8), rand(-8, 8), rand(-8, 8), rand(.2, .4), 1.2, .2, 4, .6, 3, 1, .1, .8, 1, 2, 0);
    grabLight({ pos: at }, '#ff60d0', 300, .12);
  } else {
    const size = p.kind === 'bomb' ? 2.6 : p.kind === 'shell' ? 1.6 : p.kind === 'lob' ? 1.0 : 1.3;
    explode(at, size, { debris: p.kind === 'shell' || p.kind === 'bomb', tint: p.kind === 'lob' ? [.6, 4, 1.2] : null });
    if (p.splash) splash(at, p.splash, p.dmg, p.owner);
  }
}
function splash(at, r, dmg, owner) {
  if (owner === 'p') { for (const e of enemies.slice()) { if (!e.alive || e.dying) continue; const d = e.pos.distanceTo(at); if (d < r + e.radius) damageEnemy(e, dmg * clamp(1 - d / (r + e.radius), .3, 1) * .6); } }
  else {
    if (player && player.alive) { const d = player.pos.distanceTo(at); if (d < r + player.radius) damagePlayer(dmg * clamp(1 - d / (r + player.radius), .2, 1)); }
    for (const sv of aiVehicles()) { const d = sv.pos.distanceTo(at); if (d < r + sv.radius) hurtVehicle(sv, dmg * clamp(1 - d / (r + sv.radius), .2, 1)); }
  }
  const fb = owner === 'p' ? .35 : 1;
  if (G.state === 'play') {
    for (const b of buildings) { if (at.y > bY(b) + b.height + r) continue; const d = Math.hypot(b.pos.x - at.x, b.pos.z - at.z); if (d < r + b.radius) { const dd = dmg * fb * clamp(1 - d / (r + b.radius), .3, 1); if (owner === 'p' && b.alive) { const k = G.curSrc === 'sup' ? 'ai_' + G.curSrcV : 'jogador'; (G.ff ||= {})[k] = (G.ff[k] || 0) + dd; } damageBuilding(b, dd, at); } }
    envSplash(at, r * 1.3, dmg);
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
  let best = LIGHTS[0], bv = Infinity;
  for (const L of LIGHTS) { const rem = L.follow ? 1e6 : (L.dur - L.t) * L.peak; if (rem < bv) { bv = rem; best = L; } }
  best.t = 0; best.dur = dur; best.peak = peak; best.follow = follow; best.l.color.set(color);
  best.l.position.copy(follow.pos);
  return best;
}
function updateLights(dt) {
  for (const L of LIGHTS) {
    L.t += dt;
    if (L.follow) {
      if (L.follow.pos) L.l.position.copy(L.follow.pos);
      if (L.t > L.dur || (L.follow.life !== undefined && L.follow.life <= 0)) L.follow = null;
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
  for (let i = 0; i < nF; i++) {
    _a.randomDirection(); const sp = rand(3, 13) * Math.sqrt(size);
    FIRE.spawn(at.x + _a.x * rand(0, size), at.y + _a.y * rand(0, size), at.z + _a.z * rand(0, size), _a.x * sp, _a.y * sp + 2, _a.z * sp,
      rand(.35, .85) * (.8 + size * .12), size * rand(2.5, 4.5), size * rand(6, 10), hr, hg, hb, hr * .25, hg * .08, hb * .05, 1, 3, -3);
  }
  for (let i = 0; i < nS; i++) {
    _a.randomDirection(); _a.y = Math.abs(_a.y) * .8 + .2; const sp = rand(2, 7) * Math.sqrt(size);
    const g = rand(.07, .16);
    SMOKE.spawn(at.x + _a.x * size, at.y + _a.y * size, at.z + _a.z * size, _a.x * sp, _a.y * sp, _a.z * sp, rand(2, 4.5) * (.7 + size * .15), size * 4, size * rand(12, 18), g, g * .95, g * .9, .34, .33, .32, .75, 1.3, -2.5);
  }
  for (let i = 0; i < nSp; i++) {
    _a.randomDirection(); _a.y = Math.abs(_a.y); const sp = rand(20, 60);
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
  updateLens(dt);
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
  if (v.def.waterproof) { v.wet = false; return; } // resistente à água: aerodeslizador (e, no futuro, carro deslizante e bigfoot)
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
  v.group.traverse(o => { if (o.isMesh && !o.userData.noShadow && o.material !== BEAM_MAT && o.material.type !== 'MeshBasicMaterial') o.material = M.ruin; });
  for (const h of VEH_LIGHTS) if (h.v === v) { killLight(h.L); h.halo.visible = h.beam.visible = false; h.dead = true; }
  v.group.rotation.z = rand(-.12, .12); if (v.m.pitch) v.m.pitch.rotation.x = .25;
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
  if (!player || !player.alive || G.state !== 'play') return;
  player.hp -= d; G.dmgFlash = Math.min(1, G.dmgFlash + d / 40);
  AU.rate = hr || hitRate(); sfx('hit', .6); (G.hitLog || (G.hitLog = [])).push(+AU.rate.toFixed(3)); if (G.hitLog.length > 30) G.hitLog.shift(); AU.rate = 1;
  if (player.hp < player.maxHp * .25 && !G.alarmT) G.alarmT = .01;
  if (player.hp <= 0) {
    player.alive = false; player.hp = 0;
    explode(player.pos, 3.2, { debris: true });
    wreckVehicle(player);
    radio('Veículo destruído!');
    const other = vehicles.find(v => v.alive && v !== player);
    if (G.mission.vehicles.length > 1 && other) { setTimeout(() => { if (G.state === 'play' && vehicles.includes(other) && other.alive) { switchTo(other); radio('Assumindo ' + other.def.name + '.'); } }, 1800); }
    else G.failT = 3, G.failReason = 'Seu veículo foi destruído.';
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
    const burnt = Math.random() < burnChance;
    const m = new THREE.Mesh(SHEET_GEO, sheetMat(burnt ? '#2a2622' : hex));
    m.position.set(at.x + rand(-spread, spread), at.y + rand(-spread * .5, spread * .8), at.z + rand(-spread, spread));
    const s = rand(.6, 2.4) * Math.min(1.8, .7 + power * .3); m.scale.set(s, s * rand(.4, 1), 1);
    m.rotation.set(rand(0, TAU), rand(0, TAU), rand(0, TAU));
    _a.randomDirection(); _a.y = Math.abs(_a.y) * .9 + .3;
    const sp = rand(4, 14) * Math.sqrt(power);
    scene.add(m);
    sheets.push({ m, v: _a.clone().multiplyScalar(sp), w: V3(rand(-6, 6), rand(-6, 6), rand(-6, 6)), ph: rand(0, TAU), fr: rand(2, 4.5), life: rand(7, 12), land: false, burn: burnt && Math.random() < .5 });
  }
}
function updateSheets(dt) {
  for (let i = sheets.length - 1; i >= 0; i--) {
    const s = sheets[i]; s.life -= dt;
    if (!s.land) {
      // papel: arrasto forte (cai devagar), balança de um lado para o outro e gira
      s.v.y -= 9.8 * dt; s.v.multiplyScalar(Math.exp(-2.4 * dt));
      s.ph += s.fr * dt;
      s.v.x += Math.sin(s.ph) * 9 * dt; s.v.z += Math.cos(s.ph * .8) * 9 * dt;
      s.m.position.addScaledVector(s.v, dt);
      s.m.rotation.x += s.w.x * dt; s.m.rotation.y += s.w.y * dt; s.m.rotation.z += s.w.z * dt;
      const gh = Math.max(heightAt(s.m.position.x, s.m.position.z), region.water, roofAt(s.m.position.x, s.m.position.z, s.m.position.y));
      if (s.m.position.y < gh + .15) { s.land = true; s.m.position.y = gh + .08 + Math.random() * .05; s.m.rotation.set(-Math.PI / 2 + rand(-.15, .15), 0, rand(0, TAU)); }
      if (s.burn && Math.random() < .3) FIRE.spawn(s.m.position.x, s.m.position.y, s.m.position.z, 0, 1, 0, .25, .9, .3, 5, 2.4, .6, 1, .2, .05, 1, 0, -2);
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
  b.mesh.traverse(o => { if (o.isMesh && o.material && o.material.isMeshStandardMaterial && !o.userData.inner) { o.material = o.material.clone(); o.userData.c0 = o.material.color.clone(); holeMaterial(o.material, b.holeU); } });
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
  const outer = b.mesh.children.filter(c => !c.userData.inner);
  for (let i = 0; i < 5; i++) { surfacePoint(b, _d); paperBurst(_d, 12, b.hex, b.radius * .5, 2.2, .4); }
  while (b.loose.length && debris.length < 60) breakPiece(b, from);
  if (b.inner) b.inner.visible = true;
  const H = b.height;
  fx.push({ t: 0, dur: 1.2, update(t) { const e = t * t; for (const c of outer) { c.scale.y = Math.max(.02, 1 - e * .95); c.position.y = (c.userData.y0 ??= c.position.y) * (1 - e * .9); }
    if (Math.random() < .5) { surfacePoint(b, _d); _d.y = bY(b) + H * (1 - e) * rand(.3, 1); paperBurst(_d, 3, b.hex, 2, 1.2, .5); } },
    end() { for (const c of outer) c.visible = false; } });
  if (!b.civil) radio(b.name + ': paredes no chão, só a estrutura de aço segura!');
}
function surfacePoint(b, out) {
  const a = rand(0, TAU);
  return out.set(b.pos.x + Math.cos(a) * b.radius * .85, bY(b) + rand(.2, 1) * b.height, b.pos.z + Math.sin(a) * b.radius * .85);
}
function tintBuilding(b, k) {
  const dark = _c.set(.1, .09, .08);
  b.mesh.traverse(o => { if (o.userData.c0 && !o.userData.inner) o.material.color.copy(o.userData.c0).lerp(dark, k); });
}
function breakPiece(b, from) {
  if (!b.loose.length) return;
  const piece = b.loose.splice(Math.floor(Math.random() * b.loose.length), 1)[0];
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
  if (!b.civil) radio(b.name + (b.stage === 1 ? ' atingido.' : b.stage === 2 ? ' muito danificado!' : ' prestes a desabar!'));
}
function collapseBuilding(b, from) {
  sfx('collapse', 1.2, b.pos);
  b.alive = false; b.hp = 0; b.fire = 60;
  if (b.name === 'Combustível' && G.state === 'play') { const k = baseSupply('Combustível'); radio(k > 0 ? 'Tanque de combustível destruído! Reabastecimento mais lento.' : 'TODO O COMBUSTÍVEL DA BASE FOI DESTRUÍDO! Os veículos não reabastecem mais.'); sfx('alarm', 1); }
  if (b.name === 'Munição' && G.state === 'play') { radio('DEPÓSITO DE MUNIÇÃO DESTRUÍDO! Sem rearme na base.'); sfx('alarm', 1); }
  explode(b.pos, b.name === 'Combustível' ? 4.5 : 3.2, { debris: true });
  const H = b.height;
  // a casca externa se desmancha em dezenas de folhas
  for (let i = 0; i < 6; i++) { surfacePoint(b, _d); paperBurst(_d, 12, b.hex, b.radius * .5, 2.5, .5); }
  while (b.loose.length) breakPiece(b, from);
  const outer = b.mesh.children.filter(c => !c.userData.inner || c.userData.frame);
  for (const q of b.holeU ? b.holeU.value : []) q.w = 0; // a casca some: furos não importam mais
  if (b.inner) {
    b.inner.visible = true;
    // paredes internas em ruína: escurecem um pouco e perdem altura aos poucos
    b.inner.traverse(o => { if (o.isMesh && !o.userData.frame) { o.material = o.material.clone(); o.material.color.lerp(_c.set(.25, .23, .21), .45); } });
  }
  const g = b.mesh, sy = g.scale.y, tw = rand(-.15, .15);
  fx.push({ t: 0, dur: 1.4, update(t) {
    const e = t * t;
    for (const c of outer) { c.scale.y = Math.max(.02, 1 - e * .95); c.position.y = (c.userData.y0 ??= c.position.y) * (1 - e * .9); c.rotation.y += tw * .05; }
    if (Math.random() < .5) { surfacePoint(b, _d); _d.y = bY(b) + H * (1 - e) * rand(.3, 1); paperBurst(_d, 3, b.hex, 2, 1.2, .5); }
  }, end() { for (const c of outer) { c.visible = false; } g.scale.y = sy; } });
  // escombros planos no chão
  const rub = mesh(new THREE.CylinderGeometry(b.radius * .9, b.radius, 1.4, 14), M.ruin, b.pos.x, bY(b) + .5, b.pos.z); rub.receiveShadow = true; world.add(rub);
  radio(b.name + ' destruído!'); sfx('alarm', 1);
}
function damageBuilding(b, d, from, raw) {
  if (d <= 0) return;
  if (!raw) d /= Math.sqrt(b.res || 1);
  if (!b.alive) { knockWalls(b, from || b.pos, d); return; }
  if (!b.civil && (G.curSrc === 'sup' || /_ia_batendo$/.test(G.dmgTag || ''))) d *= .15; // aliados com IA: quase não ferem a própria base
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
  if (!o.alive || d <= 0) return;
  if (o.hp === undefined) o.hp = o.maxHp = o.type === 'tree' ? 10 * o.s : o.type === 'rock' ? 14 * o.r : 20;
  o.hp -= d;
  if (o.type === 'tree' && !o.bare && o.hp < o.maxHp * .5 && o.parts.length > 1) {
    // perde a copa primeiro (vira um tronco pelado), folhas voam como papel
    o.bare = true;
    for (const [m, i] of o.parts.slice(1)) { m.setMatrixAt(i, ZERO); m.instanceMatrix.needsUpdate = true; }
    o.parts = o.parts.slice(0, 1);
    paperBurst(_d.set(o.x, o.y + o.h + 1, o.z), 12, '#3f6a2a', 1.5 * o.s, 1, .1);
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
    if (!o.wornMats) { o.wornMats = true; g.traverse(m => { if (m.isMesh && m.material && m.material.color) { m.material = m.material.clone(); m.userData.w0 = m.material.color.clone(); } }); }
    g.traverse(m => { if (m.userData.w0) m.material.color.copy(m.userData.w0).lerp(_c.set(.07, .065, .06), o.wear * .2); });
    // amassa e inclina para o lado oposto ao golpe
    const ax = from ? Math.sign(o.x - from.x) || 1 : 1, az = from ? Math.sign(o.z - from.z) || 1 : 1;
    g.rotation.z += .05 * ax * o.wear; g.rotation.x += .04 * az * o.wear; g.scale.y *= .9; g.scale.x *= rand(.93, 1.02);
    // arranca pedaços (peças filhas) e espalha como folhas
    const kids = []; g.traverse(m => { if (m.isMesh && m.visible && m !== g) kids.push(m); });
    const n = Math.min(kids.length - 1, o.wear === 3 ? 3 : 1);
    for (let i = 0; i < n; i++) { const k = kids.splice(Math.floor(Math.random() * kids.length), 1)[0]; if (!k) break; k.getWorldPosition(_d); k.visible = false;
      paperBurst(_d, 10, o.hex || '#6b6a45', 1.2, 1.2, .4); }
    paperBurst(_d.set(o.x, o.y + o.h * .6, o.z), 8 + o.wear * 4, o.hex || '#6b6a45', o.r * .8, 1, .3);
    for (let k = 0; k < 3 + o.wear * 2; k++) SMOKE.spawn(o.x, o.y + o.h * .6, o.z, rand(-1, 1), rand(1, 3), rand(-1, 1), rand(.6, 1.2), 1.2, 3, .2, .19, .18, .3, .28, .26, .6, 1, -1);
  }
}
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
  if (o.type === 'truck') { explode(at, 1.6, { debris: true }); paperBurst(at, 26, hex, 2, 2, .6); }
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
  const dirt = mesh(new THREE.SphereGeometry(1, 10, 6, 0, TAU, 0, Math.PI / 2), B.dirt, r(-.3, .3), -.05, r(-.2, .2)); dirt.scale.set(r(1.2, 1.7), r(.15, .25), r(.45, .7)); g.add(dirt);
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
const BASE_EXITS = [.45, 2.05, 3.6, 5.1]; // ângulos das saídas da base (futuras lanes)
function barR(a) { return 108 + Math.sin(a * 3 + .7) * 3 + Math.sin(a * 7 + 2.1) * 1.6 + Math.sin(a * 13) * .8; }
function buildBarricades(y) {
  // labirinto pós-apocalíptico: 3 anéis irregulares e desalinhados; as brechas de um anel NÃO ficam em frente às do próximo
  // (obriga a contornar), paredes radiais criam becos, e blocos soltos espalhados por fora. As saídas (lanes) cortam tudo.
  const B = barMats(), HP = 520;
  const place = (style, x, z, ry) => {
    // fora do platô o chão desce: acompanha o relevo e não põe nada dentro do lago (antes ficavam boiando na água)
    const gh = heightAt(x, z); if (gh < region.water + 1.2) return;
    const g = mergeByMat(barricadePiece(style, B)); g.scale.set(1.55, 1.6, 1.55); g.position.set(x, Math.abs(gh - y) < .05 ? y : gh - .35, z); g.rotation.y = ry; shadowAll(g); world.add(g);
    addProp('barrier', x, z, 2.4, 1.8, HP, [g], { hex: style === 1 ? '#222222' : style === 2 ? '#8c7b56' : style >= 3 && style <= 6 ? '#7a4424' : '#b5b2a8', solid: true }); };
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
function pushOut(pos, vel, o, rad) {
  const dx = pos.x - o.x, dz = pos.z - o.z, d = Math.hypot(dx, dz) || .01, min = o.r + rad;
  if (d >= min) return false;
  const nx = dx / d, nz = dz / d; pos.x = o.x + nx * min; pos.z = o.z + nz * min;
  if (vel) { const vn = vel.x * nx + vel.z * nz; if (vn < 0) { vel.x -= vn * nx; vel.z -= vn * nz; } }
  return true;
}
function barrierBlock(v, rad, dt) {
  envQuery(v.pos.x, v.pos.z, rad, o => {
    if (!o.solid || !o.alive) return;
    const sp = Math.abs(v.speed || v.vel.length());
    if (!pushOut(v.pos, v.vel, o, rad * .75)) return;
    const mf = Math.pow((v.def.mass || 9000) / 55000, 1.5);
    hitEnv(o, 600 * mf * Math.max(0, (sp - 3) / 10) * dt + 4 * dt, v.pos);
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
    if (hit) return;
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
  // Esc pausa/continua (no modo cursor não há trava de ponteiro para soltar)
  if (e.code === 'Escape' && !gfxOpen) { if (G.paused) resumeGame(); else pauseGame(); return; }
  if (G.paused && e.code !== 'KeyP') return;
  if (e.code === 'KeyV') G.cockpit = !G.cockpit;
  if (e.code === 'KeyF') trySwitch();
  if (/^Digit[1-9]$/.test(e.code)) switchByKey(+e.code.slice(5));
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
  if (G.state === 'play' && !G.guide) {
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
function camDist(p) { return camera.position.distanceTo(p); }

// ---------- troca rápida de veículo (fases 11+: de qualquer lugar; antes: só perto, como o F)
const VKEY = { 1: 'heli', 2: 'turret', 3: 'tank', 4: 'hover', 5: 'jet', 6: 'drone', 7: 'saucer', 8: 'aadrone', 9: 'heavy' };
// teclas 1, 2, 3… = veículos da missão NA ORDEM da missão (sempre, de qualquer lugar). Novas missões só acrescentam números.
function vehSlots() { const m = G.mission; if (!m) return []; const L = (m.vehicles || []).map(k => vehicles.find(o => o.kind === k)).filter(Boolean); for (const v of vehicles) if (!L.includes(v)) L.push(v); return L; }
function switchByKey(n) {
  const m = G.mission; if (!m || !player) return;
  const v = vehSlots()[n - 1];
  if (!v) { radio('Não há veículo ' + n + ' nesta fase.'); return; }
  if (v === player) return;
  if (!v.alive) { radio(v.def.name + ' foi destruído.'); return; }
  switchTo(v); radio('Assumindo ' + v.def.name + ' (' + n + ').'); sfx('beep'); renderVehPanel();
}
const VEH_HELP = { aadrone: 'Mouse mira (bordas giram) · esq. canhão estilhaço · dir. mini-interceptores', hover: 'WASD desliza · mouse mira · esq. metralhadora · dir. foguetes', jet: 'W acelera · mouse aponta · Shift turbo · esq. plasma · dir. mísseis', drone: 'WASD voa · roda altura · esq. metralhadora · dir. mini-mísseis', saucer: 'WASD voa · esq. laser · dir. onda de choque (fere aliados!)', heli: 'Roda/PgUp·PgDn altura · WASD move · clique esq. canhão · dir. foguetes', turret: 'Mouse mira · clique esq. canhão 35 mm · segure dir. para travar SAM', tank: 'WASD anda · mouse mira · esq. metralhadora · dir. míssil · Q mira auto' };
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
  const full = !!G.vehPanel;
  el.innerHTML = vehSlots().map((v, i) => { const n = i + 1;
    const f = v.alive ? v.hp / v.maxHp : 0, me = v === player, ai = !me && v.alive && supportOn(v);
    const st = !v.alive ? 'DESTRUÍDO' : me ? 'PILOTANDO' : ai ? 'IA de apoio' : 'em espera';
    const col = f > .5 ? '#6f6' : f > .25 ? '#fc4' : '#f54';
    return `<div data-k="${n}" style="cursor:pointer;min-width:${full ? 170 : 92}px;max-width:${full ? 210 : 118}px;padding:6px 9px;background:${me ? '#0b3a2acc' : '#071418cc'};border:1px solid ${me ? '#6fe' : '#3a6a70'};border-radius:6px">
      <b style="color:#ffd66b">${n}</b> <b>${v.def.name}</b> <span style="float:right;color:${col}">${Math.ceil(f * 100)}%</span><div style="font-size:10px;opacity:.8">${st}</div>
      <div style="height:4px;background:#0008;margin:3px 0"><div style="height:100%;width:${f * 100}%;background:${col}"></div></div>
      ${full ? `<div style="font-size:10px;opacity:.85">${v.def.weapons.map(w => w.name).join(' · ')}</div><div style="font-size:10px;opacity:.7;margin-top:2px">${VEH_HELP[v.kind]}</div>` : ''}</div>`;
  }).join('') + (full ? '' : '<div style="align-self:center;font-size:10px;opacity:.6">Tab: detalhes</div>');
}
function toggleVehPanel() { G.vehPanel = !G.vehPanel; renderVehPanel(); }
function trySwitch() {
  if (!player || vehicles.length < 2) return;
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
  if (player) { player.speed = 0; if (player.cls === 'heli') player.vel.multiplyScalar(.3); }
  if (player && player.group) player.group.visible = true;
  setTimeout(() => showGuide(v.kind), 0);
  player = v; G.camInit = false; G.lock = null; G.locked = false; G.zoom = 1; G.autoAim = false; G.autoTgt = null; applyVehLights();
  if (v.cls === 'heli') { v.altT = undefined; v.gref = undefined; }
  v.turYaw = undefined;
  camera.position.copy(v.pos).add(_a.set(0, 8, -15));
}

// ============================================================ física dos veículos
// Controles (docs/PESQUISA-CONTROLES.md): o mouse é sempre câmera + mira; cada veículo segue a mira com seus limites.
const HELI = { step: 8, minAgl: 6, maxAgl: 150, climb: 30, sink: 20, fwd: 40, back: 18, side: 25, acc: 16, brake: 20, boost: 1.4,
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
  const w0 = v.def.weapons[0], range = v.cls === 'turret' ? 900 : 650;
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
  if (e) { const d = e.pos.distanceTo(v.pos); fight = d < range || !reach; if (fight) aimAt = leadPoint(e, v.pos, w0.kind === 'laser' ? 1e6 : (w0.speed || 400), v.vel, _bl); }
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
    v.altT = 45; if (fight) keys[(BOT.t % 6) < 3 ? 'KeyA' : 'KeyD'] = true;
    if (v.hp < v.maxHp * .35 && PADS.heli) { const pd = V3(PADS.heli[0], 0, PADS.heli[1]); if (Math.hypot(pd.x - v.pos.x, pd.z - v.pos.z) > 8) { keys.KeyW = true; aimAt = _bl.set(pd.x, v.pos.y - 6, pd.z); fight = false; } else v.altT = 0; } // volta para reparar
  }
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
  const [ty, tp] = anglesTo(camera.position, aimAt), mx = 220 * DEG * dt;
  v.aimYaw += clamp(angDiff(ty, v.aimYaw), -mx, mx); v.aimPitch += clamp(tp - v.aimPitch, -mx, mx);
  const err = Math.abs(angDiff(ty, v.aimYaw)) + Math.abs(tp - v.aimPitch);
  // tiro primário em rajadas (respeita o superaquecimento da torreta)
  BOT.burst = (BOT.burst + dt) % 1.6;
  const hot = v.cls === 'turret' && (v.heat || 0) > AA.heatMax * .75;
  const w0b = v.def.weapons[0], nukeNear = w0b.kind === 'blast' && e && nearBase(e.pos, (w0b.blastR || 36) + 4); // Mamute: não detona em cima da base
  mouse.b0 = !!(fight && e && err < 4 * DEG && BOT.burst < 1.2 && !hot && !nukeNear);
  // mísseis: segura até TRAVAR e solta (alvos grandes ou longe)
  const want = fight && e && (e.kind === 'bomber' || e.kind === 'dropship' || e.kind === 'fighter' || e.pos.distanceTo(v.pos) > 300);
  if (want && !G.locked && err < 6 * DEG) mouse.b2 = true; else if (G.locked && mouse.b2) mouse.b2 = false; else if (!want) mouse.b2 = false;
  // disco: a onda de choque fere a própria base — só longe dos prédios e com 2+ inimigos dentro do raio
  if (v.kind === 'saucer') {
    const w2 = v.def.weapons[1], R0 = (w2 && w2.radius) || 75; let ne = 0;
    const nearB = buildings.some(b => b.alive && Math.hypot(b.pos.x - v.pos.x, b.pos.z - v.pos.z) < R0 + b.radius + 10);
    for (const q of enemies) if (q.alive && !q.dying && q.hostile && q.pos.distanceTo(v.pos) < R0) ne++;
    mouse.b2 = !nearB && ne >= 2;
  }
}
// ============================================================ MODO IA (testes): botão na tela de jogo
// Liga a IA pilotando o seu veículo + todos os outros veículos da fase. "Meta de abates" escolhe quantos % dos inimigos
// a IA mata (10% = segura o fogo e deixa o resto para você; 100% = caçadora rápida, alcance e reflexos acima do humano).
const AIM = Object.assign({ on: false, target: 1, pilot: true, speed: 1 }, store.get('ch_aimode', {}), { on: false });
function saveAim() { store.set('ch_aimode', { target: AIM.target, pilot: AIM.pilot, speed: AIM.speed }); }
// DIFICULDADE = quanto os auxiliares (IA) matam sozinhos + habilidade dos inimigos (as duas configuráveis)
const DIFF = Object.assign({ ally: .5, enemy: 1 }, store.get('ch_diff') || {});
function saveDiff() { store.set('ch_diff', { ally: DIFF.ally, enemy: DIFF.enemy }); }
function diffName() { // nota: menos ajuda dos aliados e inimigos melhores = mais difícil
  const x = (1 - DIFF.ally) * .5 + (DIFF.enemy - .5) / 1.1 * .5;
  return x < .3 ? 'Recruta' : x < .45 ? 'Soldado' : x < .6 ? 'Veterano' : x < .75 ? 'Elite' : 'Pesadelo';
}
function renderDiff() {
  if (!$('diffAlly')) return;
  $('diffAlly').value = Math.round(DIFF.ally * 100); $('diffEnemy').value = Math.round(DIFF.enemy * 100);
  $('diffAllyV').textContent = Math.round(DIFF.ally * 100) + '% dos inimigos';
  $('diffEnemyV').textContent = Math.round(DIFF.enemy * 100) + '%' + (DIFF.enemy < .8 ? ' (lentos e imprecisos)' : DIFF.enemy > 1.2 ? ' (rápidos e certeiros)' : ' (normal)');
  $('diffLbl').textContent = '· ' + diffName();
}
addEventListener('input', e => {
  if (e.target.id === 'diffAlly') DIFF.ally = +e.target.value / 100;
  else if (e.target.id === 'diffEnemy') DIFF.enemy = +e.target.value / 100; else return;
  saveDiff(); renderDiff();
});
setTimeout(renderDiff, 0);
// auxiliares seguram o tiro quando já passaram da meta (a não ser que a base esteja em perigo)
function allyHold(e) { // nunca segura o tiro contra quem está atacando a base de perto, nem com a base abaixo de 75%
  if (AIM.on || G.kills < 4 || baseIntegrity() < .6) return false;
  if (e && Math.hypot(e.pos.x, e.pos.z) < 70) return false; // só não segura contra quem já está dentro da base
  return (G.supKills || 0) / G.kills > allyCap() + .04;
}
// apoio ajuda, não termina a missão: no máximo ~30% dos abates no padrão (60% do ajuste 'aliados')
function allyCap() { return DIFF.ally * .6; }
function aiShare() { const k = G.kills || 0; return k ? ((G.supKills || 0) + (G.botKills || 0)) / k : 0; }
function aiHold() { return AIM.on && G.kills >= 3 && aiShare() > AIM.target + .03; }
function setAiMode(on) {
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
    if (a.startsWith('sp')) { AIM.speed = +a.slice(2); saveAim(); }
    if (a === 'open') G.aiOpen = !G.aiOpen;
    renderAiPanel();
  });
  el.addEventListener('input', e => { if (e.target.id === 'aiTgt') { AIM.target = +e.target.value / 100; saveAim(); for (const v of vehicles) if (v.sup && AIM.on) v.sup.skill = .4 + AIM.target * 1.6; renderAiPanel(true); } });
  return el;
}
function renderAiPanel(onlyStats) {
  const el = aiPanelEl(); const show = G.state === 'play';
  el.style.display = show ? 'block' : 'none'; if (!show) return;
  const k = G.kills || 0, sup = G.supKills || 0, bot = G.botKills || 0, you = Math.max(0, k - sup - bot), left = enemies.filter(e => e.alive && e.hostile && !e.dying).length;
  const pc = n => k ? Math.round(n / k * 100) + '%' : '—';
  const stats = `<div id="aiStats" style="font-size:11px;margin-top:4px;line-height:1.45">IA matou <b style="color:#6fe">${pc(sup + bot)}</b> (${sup + bot}/${k})<br>apoio ${pc(sup)} · piloto IA ${pc(bot)} · você ${pc(you)}<br>inimigos vivos: ${left}${aiHold() ? '<br><span style="color:#fc4">segurando o fogo (meta atingida)</span>' : ''}</div>`;
  if (onlyStats && $('aiStats')) { $('aiStats').outerHTML = stats; $('aiTgtV').textContent = Math.round(AIM.target * 100) + '%'; return; }
  const btn = (a, txt, on) => `<span data-ai="${a}" style="cursor:pointer;display:inline-block;padding:2px 6px;margin:2px 2px 0 0;border:1px solid ${on ? '#6fe' : '#3a6a70'};border-radius:4px;background:${on ? '#0b3a2a' : 'transparent'}">${txt}</span>`;
  el.innerHTML = `<div>${btn('toggle', AIM.on ? '🤖 MODO IA: LIGADO' : '🤖 Modo IA', AIM.on)}${btn('open', G.aiOpen ? '▲' : '▼', false)}</div>` + (G.aiOpen || AIM.on ? `
    <div style="margin-top:5px">Meta de abates da IA: <b id="aiTgtV">${Math.round(AIM.target * 100)}%</b><br><input id="aiTgt" type="range" min="10" max="100" step="5" value="${Math.round(AIM.target * 100)}" style="width:140px"></div>
    <div>${btn('pilot', 'IA pilota meu veículo', AIM.pilot)}</div>
    <div>Velocidade: ${btn('sp1', '1×', AIM.speed === 1)}${btn('sp2', '2×', AIM.speed === 2)}${btn('sp4', '4×', AIM.speed === 4)}</div>` + stats : '');
}
function setBot(on) {
  G.bot = !!on; if (!G.bot) { mouse.b0 = mouse.b2 = false; for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD']) keys[k] = false; }
  radio(G.bot ? 'Piloto automático de teste LIGADO (F8 desliga).' : 'Piloto automático desligado.');
}
function updatePlayer(dt) {
  if (G.state === 'play') for (const av of aiVehicles()) supportStep(av, dt);
  const v = player; if (!v || !v.alive) return;
  if (G.bot) botStep(dt);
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
    v.turYaw = followAngle(v.turYaw, ptYaw, 14, AA.yawRate * ys, 0, dt);
    v.gunPitch = clamp(v.gunPitch + clamp((clamp(ptPitch, -30 * DEG, 85 * DEG) - v.gunPitch) * 14, -AA.pitchRate * ys, AA.pitchRate * ys) * dt, -30 * DEG, 85 * DEG);
    v.m.yaw.rotation.y = v.turYaw; v.m.pitch.rotation.x = -v.gunPitch;
    v.vel.set(0, 0, 0);
    dirFrom(v.turYaw, v.gunPitch, v.gunDir);
  } else if (v.cls === 'tank') {
    const T = v.def.tune || TANK;
    v.aimPitch = clamp(v.aimPitch, -.25, 1.45); // mira livre: a metralhadora alcança qualquer altura
    const mv = readMove();
    let target = 0, f = mv.f;
    if (easy()) {
      // T-B: as teclas apontam a direção em relação à câmera e o casco vira sozinho (60°/s)
      const cy = v.aimYaw, dx = Math.sin(cy) * mv.f - Math.cos(cy) * mv.s, dzz = Math.cos(cy) * mv.f + Math.sin(cy) * mv.s;
      const mag = Math.min(1, Math.hypot(dx, dzz));
      if (mag > .05) {
        const heading = Math.atan2(dx, dzz);
        let d = angDiff(heading, v.yaw);
        const reverse = Math.abs(d) > T.revAng; // pedido para trás do nariz: dá ré em vez de dar meia-volta
        if (reverse) d = angDiff(heading + Math.PI, v.yaw);
        v.yaw = followAngle(v.yaw, v.yaw + d, 3, T.hullRate, 3 * DEG, dt);
        const pivot = Math.abs(d) > 45 * DEG ? .35 : 1; // curva no lugar: anda devagar enquanto vira muito
        target = (reverse ? -T.back : T.fwd) * mag * pivot;
        f = reverse ? -1 : 1;
      } else f = 0;
    } else {
      // T-A (Clássico): W/S no eixo do casco, A/D giram o casco
      const tr = -mv.s;
      target = f > 0 ? T.fwd * f : f < 0 ? T.back * f : 0;
      v.yaw += tr * T.hullRateClassic * dt * (v.speed < -.5 ? -1 : 1);
    }
    if (keys.Space) target = 0; // freio de mão
    v.speed = lerp(v.speed, target, Math.min(1, dt * (f && !keys.Space ? 1.4 : 2.5)));
    let mvx = Math.sin(v.yaw) * v.speed, mvz = Math.cos(v.yaw) * v.speed;
    if (T.grip) { // aerodeslizador: pouca aderência, o veículo escorrega nas curvas
      v.slide ||= V3(); const kk = Math.min(1, T.grip * dt); v.slide.x += (mvx - v.slide.x) * kk; v.slide.z += (mvz - v.slide.z) * kk; mvx = v.slide.x; mvz = v.slide.z;
    }
    const nx = v.pos.x + mvx * dt, nz = v.pos.z + mvz * dt;
    const ny = normalAt(nx, nz, _a).y;
    if (ny > (T.hover ? .5 : .62) || heightAt(nx, nz) < heightAt(v.pos.x, v.pos.z)) { v.pos.x = nx; v.pos.z = nz; } else v.speed *= .3;
    collideBuildings(v.pos, 4.5, false, (b, n) => vehBuildingHit(v, b, n));
    // esteiras esmagam tudo: árvores viram lascas, props e cercas somem; pedras grandes seguram
    barrierBlock(v, 3.4, dt);
    if (Math.abs(v.speed) > .8) envQuery(v.pos.x, v.pos.z, 3.4, o => { if (o.solid) return;
      // caminhões e caixas amassam aos poucos na batida (dano pela velocidade e massa), em vez de sumirem de uma vez
      if (o.prop && (o.type === 'truck' || o.type === 'crate')) { if (!o.alive) return; pushOut(v.pos, null, o, 2.6); hitEnv(o, (o.type === 'truck' ? 9 : 5) * Math.abs(v.speed) * Math.pow((v.def.mass || 9000) / 55000, .8) * (1 / 30), v.pos); v.speed *= .9; if (Math.random() < .2) sfx('hit', .5, v.pos); return; }
      destroyEnv(o, _d.copy(v.pos).addScaledVector(_b.set(Math.sin(v.yaw), 0, Math.cos(v.yaw)), -5), true); v.speed *= o.type === 'rock' ? .6 : .97; sfx(o.type === 'tree' ? 'tear' : 'hit', .5, v.pos); });
    const r = Math.hypot(v.pos.x, v.pos.z); if (r > 1000) { v.pos.x *= 1000 / r; v.pos.z *= 1000 / r; }
    // ruínas: o tanque sobe no entulho e vai derrubando o que sobrou das paredes
    let rub = -1e9;
    for (const b of buildings) if (!b.alive) { const d = Math.hypot(v.pos.x - b.pos.x, v.pos.z - b.pos.z); if (d < b.radius + 2) { rub = Math.max(rub, bY(b) + 1.6 * Math.sqrt(1 - Math.min(1, d / (b.radius + 2)))); if (Math.abs(v.speed) > 2) { damageBuilding(b, Math.abs(v.speed) * dt * 8, v.pos.clone()); v.speed *= 1 - dt * .5; } } }
    { const th = heightAt(v.pos.x, v.pos.z); // veículo de esteira não flutua: afunda até o leito e a água o estraga
      v.pos.y = Math.max(th + (T.hover ? .6 + Math.sin(G.time * 3) * .12 : 0), T.hover ? region.water + .5 : -1e9, rub);
      if (!T.hover) floodStep(v, region.water - th, dt); }
    v.vel.set(mvx, 0, mvz);
    const n = normalAt(v.pos.x, v.pos.z, _a);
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
    dirFrom(v.rwsYawW, v.rwsPitch, v.gunDir);
    if (Math.abs(v.speed) > 4 && Math.random() < .5 * S.particles) {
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
    if (kUp) { let na = clamp(v.altT + kUp * 12 * dt, 0, H.maxAgl); if (kUp < 0 && na < H.minAgl) na = 0; else if (kUp > 0 && na < H.minAgl) na = H.minAgl; v.altT = na; G.altFlash = .6; }
    const mv = readMove();
    const landed = v.altT < H.minAgl;
    if (landed && agl < 1 && (mv.f || mv.s)) { v.altT = 12; G.altFlash = 1; } // decola sozinho ao pedir movimento
    // rumo do corpo segue o rumo da mira (110°/s; 160°/s no Fácil com desvio > 90°)
    const err = Math.abs(angDiff(v.aimYaw, v.yaw)), hsp = Math.hypot(v.vel.x, v.vel.z);
    const prevYaw = v.yaw;
    v.yaw = followAngle(v.yaw, v.aimYaw, hsp < 3 ? 3 : 4, easy() && err > Math.PI / 2 ? H.yawMaxEasy : H.yawMax, cock ? 3 * DEG : H.dead, dt);
    const yawRate = angDiff(v.yaw, prevYaw) / Math.max(dt, 1e-4);
    v.gunOK = Math.abs(angDiff(ptYaw, v.yaw)) <= H.gunYaw; // canhão de queixo gira ±45°
    // movimento horizontal relativo à câmera
    const cy = v.aimYaw, fwx = Math.sin(cy), fwz = Math.cos(cy), rtx = -Math.cos(cy), rtz = Math.sin(cy);
    let fv = mv.f > 0 ? mv.f * H.fwd : mv.f * H.back, sv = mv.s * H.side;
    if ((keys.ShiftLeft || keys.ShiftRight) && mv.f > 0) fv *= H.boost;
    if (mv.f && mv.s) { fv *= .7071; sv *= .7071; }
    if (agl < 1 && landed) fv = sv = 0;
    const tx = fwx * fv + rtx * sv, tz = fwz * fv + rtz * sv;
    let dvx = tx - v.vel.x, dvz = tz - v.vel.z; const dl = Math.hypot(dvx, dvz), amax = ((mv.f || mv.s) ? H.acc : H.brake) * dt;
    if (dl > amax) { dvx *= amax / dl; dvz *= amax / dl; }
    v.vel.x += dvx; v.vel.z += dvz;
    // altitude: alvo acima do terreno + proteção olhando 1,5 s à frente
    let tgtY = v.gref + v.altT;
    if (!landed) { const ahead = Math.max(heightAt(v.pos.x + v.vel.x * 1.5, v.pos.z + v.vel.z * 1.5), region.water) + 2; tgtY = Math.max(tgtY, ahead + H.minAgl, gh + H.minAgl); }
    const vyCmd = clamp(2.2 * (tgtY - v.pos.y), -H.sink, H.climb);
    v.vel.y = chase(v.vel.y, vyCmd, 45, dt);
    v.pos.addScaledVector(v.vel, dt);
    collideBuildings(v.pos, 5, true, (b, n) => vehBuildingHit(v, b, n));
    const gh2 = heliGround(v);
    if (v.pos.y < gh2) {
      const vn = -v.vel.y + Math.hypot(v.vel.x, v.vel.z) * .15; // pouso duro: energia vertical (e um pouco da horizontal)
      if (vn > 7) { const E = impactEnergy(v.def.mass, Infinity, vn); hurtVehicle(v, E / J_PER_HP); collisionFx(_c.set(v.pos.x, gh2 - 1.5, v.pos.z), E, null); radio('Pouso duro!'); }
      v.pos.y = gh2; v.vel.y = Math.max(0, v.vel.y);
    }
    v.pos.y = Math.min(v.pos.y, 420);
    const r = Math.hypot(v.pos.x, v.pos.z); if (r > 1050) { v.pos.x *= 1050 / r; v.pos.z *= 1050 / r; }
    // inclinação visual (só estética): frente/trás até 15°, lado até 18°, mais um pouco nas curvas
    const bfx = Math.sin(v.yaw), bfz = Math.cos(v.yaw);
    const fs = v.vel.x * bfx + v.vel.z * bfz, ss = v.vel.x * -bfz + v.vel.z * bfx;
    const body = v.m.g; body.rotation.order = 'YXZ';
    body.rotation.y = v.yaw;
    body.rotation.x = lerp(body.rotation.x, clamp(fs / H.fwd, -1, 1.4) * 15 * DEG, Math.min(1, dt * 6));
    body.rotation.z = lerp(body.rotation.z, clamp(ss / H.side, -1, 1) * 18 * DEG - clamp(yawRate / H.yawMax, -1, 1) * 10 * DEG, Math.min(1, dt * 6));
    v.m.rotor.rotation.y += dt * (H.spin ?? 32); v.m.trot.rotation.x += dt * 45;
    const agl2 = v.pos.y - gh2;
    if (agl2 < 6) envQuery(v.pos.x, v.pos.z, 5, o => { if (v.pos.y < o.y + o.h + 4) { destroyEnv(o, v.pos); damagePlayer(o.type === 'tree' ? 4 : 8); } });
    if (agl2 < 14 && Math.random() < .6 * S.particles) { const a = rand(0, TAU), rr = rand(3, 9); SMOKE.spawn(v.pos.x + Math.cos(a) * rr, gh2 - 1.5, v.pos.z + Math.sin(a) * rr, Math.cos(a) * 10, 1, Math.sin(a) * 10, .9, 2, 7, .6, .53, .42, .62, .58, .5, .35 * (1 - agl2 / 14), 1.5, 0); }
    // o canhão de queixo aponta para a mira dentro do limite de ±45°
    const gy = v.yaw + clamp(angDiff(ptYaw, v.yaw), -H.gunYaw, H.gunYaw);
    dirFrom(gy, clamp(ptPitch, -85 * DEG, 20 * DEG), v.gunDir);
  }
  // armas
  for (let i = 0; i < 2; i++) {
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
  const pad = PADS[v.kind];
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
  if (!hold && v.secHeld) { fire(v, 1); G.locked = false; G.lock = null; G.lockP = 0; }
  v.secHeld = hold; G.holding = hold;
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
// apoio entra em ação só quando o jogador precisa: tanques com o jogador a 70% de vida, helicópteros a 50%.
// Uma vez acionado, fica ativo até o fim da missão. Torres (fixas) defendem sempre.
const SUP_AT = { tank: .7, heli: .5 };
const SUP_BASE = { tank: .65, heli: .5 };
function supportOn(v) { const c = v.cls; return SUP_AT[c] === undefined || !!(G.supOn && G.supOn[c]); }
function supportGate() {
  if (!player || G.state !== 'play') return; G.supOn ||= {};
  const f = player.hp / player.maxHp, bi = baseIntegrity();
  for (const c in SUP_AT) if (!G.supOn[c] && vehicles.some(v => v !== player && v.alive && v.cls === c)) {
    // entra quando a SUA blindagem cai (tanque 70%, heli 50%) ou quando a BASE está em perigo (tanque 65%, heli 50%)
    const byHp = f <= SUP_AT[c], byBase = bi <= SUP_BASE[c]; if (!byHp && !byBase) continue;
    G.supOn[c] = true; const who = c === 'tank' ? 'tanque de apoio entrando em combate!' : 'helicóptero de apoio decolando!';
    radio((byHp ? 'Blindagem em ' + Math.round(f * 100) + '%: ' : 'Base em ' + Math.round(bi * 100) + '%: ') + who); sfx('beep', .7); }
}
function aiVehicles() {
  const m = G.mission; if (!m) return [];
  // todo veículo que o jogador não está pilotando luta com IA (defende a base), em qualquer fase com mais de um veículo
  supportGate();
  return vehicles.filter(v => v !== player && v.alive && (m.remote || m.support === v.kind || AIM.on || (m.vehicles && m.vehicles.length > 1)) && supportOn(v));
}
function supportVehicle() { const l = aiVehicles(); return l.find(v => v.cls === 'turret') || l[0] || null; }
// a linha de tiro passa por algum prédio da base? (não atira através das próprias construções)
// alvo encostado em algum prédio (a explosão pegaria a base)
function nearBase(pos, r) { for (const bd of buildings) if (bd.alive && Math.hypot(pos.x - bd.pos.x, pos.z - bd.pos.z) < bd.radius + r && pos.y < bY(bd) + bd.height * bd.mesh.scale.y + r) return true; return false; }
function shotHitsBase(a, b) {
  for (const bd of buildings) {
    if (!bd.alive) continue;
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
  const rAir = (340 + 200 * sk) * (.6 + .4 * eff), rGround = (190 + 110 * sk) * (.6 + .4 * eff);
  s.re -= dt;
  if (s.re <= 0 || !s.tgt || !s.tgt.alive || s.tgt.dying) {
    s.re = Math.max(.05, .9 - .55 * sk); // tempo de reação
    let best = null, bs = Infinity;
    for (const e of enemies) {
      if (!e.alive || e.dying || !e.hostile) continue;
      const objT = e.kind === 'dropship' || e.boss, d = e.pos.distanceTo(gp), R0 = (e.def.air ? rAir : rGround) * (objT ? 1.8 : 1); if (d > R0) continue;
      if (e !== s.tgt && shotHitsBase(gp, e.pos)) continue; // inimigo atrás/dentro da base: a linha de tiro atingiria os prédios
      // ameaça: drone mergulhando > perto da base > bombardeiro > resto
      let sc = d / R0; if (e.kind === 'drone' && e.diving) sc -= 1; if (e.kind === 'bomber') sc -= .3; if (e === s.tgt) sc -= .15;
      const dBase = Math.hypot(e.pos.x, e.pos.z);
      if (dBase < 170) sc -= .8 * (1 - dBase / 170) + .3; // DEFESA DA BASE primeiro: quem está chegando nos prédios
      if (objT) { if (bossFloor(e)) continue; sc += shieldOn() ? .6 : -.2; } // matriz com escudo: primeiro a escolta
      else if (shieldOn() && (e.kind === 'fighter' || e.kind === 'bomber')) sc -= .3; // objetivo da fase (nave-matriz): alvo até o apoio deixá-la no limite (o golpe final é do jogador)
      if (sc < bs) { bs = sc; best = e; }
    }
    s.tgt = best;
  }
  const e = s.tgt;
  v.heat = v.heat || 0; v.overT = v.overT || 0;
  if (v.overT > 0) { v.overT -= dt; if (v.overT <= 0) v.heat = 0; }
  for (let i = 0; i < v.cool.length; i++) { v.cool[i] -= dt; const w = v.def.weapons[i]; if (w.ammo !== undefined && v.ammo[i] < w.ammo) { v.reloadT[i] += dt; if (v.reloadT[i] >= w.reload) { v.reloadT[i] = 0; v.ammo[i]++; } } }
  if (!e) { v.heat = Math.max(0, v.heat - dt * 1.5); return; }
  // mira: antecipação + erro que diminui com a habilidade (renovado a cada 0,5 s, como a mão de um atirador)
  const w0 = v.def.weapons[0];
  const lp = leadPoint(e, gp, w0.speed, null, _e);
  s.errT -= dt; if (s.errT <= 0) { s.errT = .5; const d = lp.distanceTo(gp); s.err.randomDirection().multiplyScalar((1 - skE) * d * .03 + Math.max(.2, 1 - (sk - 1)) + (1 - skE) * 3); }
  lp.add(s.err);
  const [ty, tp] = anglesTo(gp, lp);
  const rate = .45 + .55 * sk;
  v.turYaw = followAngle(v.turYaw ?? v.aimYaw, ty, 10, AA.yawRate * rate, 0, dt);
  v.gunPitch = clamp((v.gunPitch ?? 0) + clamp((clamp(tp, -30 * DEG, 85 * DEG) - (v.gunPitch ?? 0)) * 10, -AA.pitchRate * rate, AA.pitchRate * rate) * dt, -30 * DEG, 85 * DEG);
  if (v.cls === 'turret') { v.m.yaw.rotation.y = v.turYaw; v.m.pitch.rotation.x = -v.gunPitch; }
  else if (v.cls === 'tank') { v.m.turret.rotation.y = v.turYaw - v.yaw; if (v.m.rws) v.m.rws.rotation.x = -v.gunPitch; if (v.m.rwsYaw) v.m.rwsYaw.rotation.y = 0; if (v.m.gat) v.m.gat.rotation.z += dt * (v.cool[0] > 0 ? 38 : 2); }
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
  // SAM contra alvos aéreos resistentes ou drones mergulhando
  s.mT -= dt;
  if (s.mT <= 0 && !aiHold() && !allyHold(e) && (!blockedShot || s.blocked > .6) && !nearBase(e.pos, (v.def.weapons[1].splash || 0) + 3) && (e.def.air || v.cls !== 'turret') && (e.maxHp >= 60 || e.diving) && v.ammo[1] > 0 && off < 12 * DEG && v.cool[1] <= 0) { supFire(v, 1, e); s.mT = (5.5 - 3 * sk) / eff; v.cool[1] = 1 / v.def.weapons[1].rate; }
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
  return cls === 'heli' ? base + 180 : base;
}
function tankGuard(v, s, dt) {
  if (hunting(v) && !v.sup.tgt.def.air) { const e = v.sup.tgt, d = Math.hypot(e.pos.x - v.pos.x, e.pos.z - v.pos.z); if (d > 120) s.guard = V3(e.pos.x - (e.pos.x - v.pos.x) / d * 100, 0, e.pos.z - (e.pos.z - v.pos.z) / d * 100); }
  if ((s.gT = (s.gT || 0) - dt) <= 0 && !hunting(v)) { s.gT = 6; const az = (coverAz('tank') + rand(-12, 12)) * DEG; s.guard = V3(Math.sin(az) * 118, 0, Math.cos(az) * 118); }
  const dx = s.guard.x - v.pos.x, dz = s.guard.z - v.pos.z, d = Math.hypot(dx, dz);
  if (d > 3) {
    const want = Math.atan2(dx, dz); v.yaw = followAngle(v.yaw, want, 3, 1.5, 0, dt);
    const sp = Math.min(9, d) * Math.max(0, Math.cos(angDiff(want, v.yaw)));
    const nx = v.pos.x + Math.sin(v.yaw) * sp * dt, nz = v.pos.z + Math.cos(v.yaw) * sp * dt;
    if (!buildings.some(b => b.alive && Math.hypot(nx - b.pos.x, nz - b.pos.z) < b.radius + v.radius)) { v.pos.x = nx; v.pos.z = nz; }
    else s.guard.applyAxisAngle(_up || V3(0, 1, 0), .3); // prédio no caminho: contorna mudando o ponto de guarda
    v.pos.y = heightAt(v.pos.x, v.pos.z); v.group.rotation.y = v.yaw;
    if (!v.def.waterproof) floodStep(v, region.water - v.pos.y, dt);
  }
}
const _up = new THREE.Vector3(0, 1, 0);
function hunting(v) { return (AIM.on ? AIM.target >= .7 : DIFF.ally >= .6 && G.kills >= 3 && (G.supKills || 0) / G.kills < DIFF.ally - .05) && v.sup && v.sup.tgt && v.sup.tgt.alive; }
function heliEvade(v, s, dt) {
  const home = v.home || (v.home = v.pos.clone());
  if ((s.hT = (s.hT || 0) - dt) <= 0 && !hunting(v)) { s.hT = 6; const az = coverAz('heli') * DEG; home.set(Math.sin(az) * 140, home.y, Math.cos(az) * 140); }
  if (hunting(v)) { const e = v.sup.tgt, d = Math.hypot(e.pos.x - v.pos.x, e.pos.z - v.pos.z); if (d > 140) { const k = Math.min(1, dt * .5); home.x += (e.pos.x - home.x) * k * (1 - 120 / d); home.z += (e.pos.z - home.z) * k * (1 - 120 / d); } }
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
  if (w.kind === 'nova') return;
  if (w.kind === 'laser') { const as = (G.ai ||= {})[v.kind] ||= { shots: 0, hits: 0, kills: 0 }; as.shots++; G.curSrcV = v.kind; fireLaser(v, w, muzzleWorld(v, wi), v.gunDir.clone(), 'sup'); return; }
  if (w.ammo !== undefined) { if (v.ammo[wi] <= 0) return; v.ammo[wi]--; }
  const from = muzzleWorld(v, wi), dir = v.gunDir.clone();
  if (w.kind === 'missile' && ((v.sup && v.sup.blocked > 0) || v.cls === 'tank')) { dir.y = Math.max(dir.y, 0) + (v.cls === 'tank' ? .75 : .9); dir.normalize(); } // lançamento em arco
  if (w.spread) { const s2 = w.spread * DEG; dir.x += rand(-s2, s2); dir.y += rand(-s2, s2); dir.z += rand(-s2, s2); dir.normalize(); }
  const p = spawnProjectile({ pos: from, vel: dir.multiplyScalar(w.kind === 'missile' ? 45 : w.speed), owner: 'p', kind: w.kind, dmg: w.dmg, splash: w.splash || 0, life: w.kind === 'bullet' ? 2.2 : w.kind === 'missile' ? 2.5 + MISSILE_RANGE / w.speed : 7, maxSpeed: w.speed });
  p.src = 'sup'; p.srcV = v.kind; const as = (G.ai ||= {})[v.kind] ||= { shots: 0, hits: 0, kills: 0 }; as.shots++;
  if (w.kind === 'missile') { p.target = tgt; if (v.cls === 'tank' || (v.sup && v.sup.blocked > 0)) p.boost = .5; else if (v.cls === 'turret') p.boost = .35; sfx('missile', .5, from); } else if (Math.random() < .3) sfx('gun', .3, from);
  for (let i = 0; i < 2; i++) FIRE.spawn(from.x, from.y, from.z, rand(-2, 2), rand(-2, 2), rand(-2, 2), .06, 1.4, .4, 7, 4.5, 1.5, 3, 1, .2, 1, 0, 0);
}

// ============================================================ colisões físicas
// dano = energia do choque ½·μ·v² (μ = massa reduzida, v = velocidade de aproximação na normal)
const J_PER_HP = 100000;
const _nC = new THREE.Vector3();
function impactEnergy(mA, mB, vn) { const mu = !isFinite(mA) ? mB : !isFinite(mB) ? mA : mA * mB / (mA + mB); return .5 * mu * vn * vn; }
function hurtEnemy(e, d) { if (!e.alive || e.dying || d <= 0) return; e.hp -= d; if (e.hp <= 0) { if (G.dbgDeath) e.deathBy = (new Error().stack.split('\n')[2] || '').replace(/.*main\.js[^:]*:(\d+).*/, 'linha $1'); killEnemy(e); } }
function hurtVehicle(v, d) { if (d <= 0) return; d *= v.def.armor ?? 1; /* blindagem absorve parte do choque */ if (v === player) damagePlayer(d); else if (v.alive) { v.hp -= d; if (v.hp <= 0) { v.alive = false; v.hp = 0; explode(v.pos, 3, { debris: true }); wreckVehicle(v); } } }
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
    if (!v.alive) continue;
    const vc = centerOf(v, V3()), mv = v.def.mass;
    for (const e of enemies) {
      if (!e.alive || e.dying || e.kind === 'power' || e.kind === 'drone') continue;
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
  // 2) inimigos x inimigos (mesmo meio: ar com ar, chão com chão)
  for (let i = 0; i < enemies.length; i++) {
    const a = enemies[i]; if (!a.alive || a.dying || a.kind === 'power' || a.t < 2) continue;
    for (let j = i + 1; j < enemies.length; j++) {
      const b = enemies[j]; if (!b.alive || b.dying || b.kind === 'power' || b.t < 2 || a.def.air !== b.def.air) continue;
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
    if (!e.alive || e.dying || !e.def.air || e.kind === 'power' || e.kind === 'drone' || e.kind === 'dropship') continue;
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
    if (!b.alive) continue;
    if (air && p.y > b.pos.y + b.height * .6) continue;
    const dx = p.x - b.pos.x, dz = p.z - b.pos.z, d = Math.hypot(dx, dz), m = b.radius + r;
    if (d < m && d > 0.01) { p.x = b.pos.x + dx / d * m; p.z = b.pos.z + dz / d * m; if (onHit) onHit(b, _f.set(dx / d, 0, dz / d)); }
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
// canhão de impacto: sem projétil — a explosão nasce na hora onde a mira toca (até o alcance), em área
function blastShot(v, w, from) {
  // canhão de impacto: o projétil não aparece — só a detonação no alvo, em forma de cogumelo
  const at = G.aimPoint.clone(); { const dd = at.distanceTo(from) * Math.tan(w.spread * DEG); at.x += rand(-dd, dd); at.z += rand(-dd, dd); at.y = Math.max(at.y, heightAt(at.x, at.z)); }
  if (at.distanceTo(from) > w.range) at.copy(from).add(_d.copy(G.aimPoint).sub(from).setLength(w.range));
  firstBuildingHit(from, at); // a mira atravessa a base: a detonação acontece no primeiro prédio do caminho
  sfx('cannon', 1.2); G.shake += .5;
  for (let i = 0; i < 8; i++) SMOKE.spawn(from.x, from.y, from.z, rand(-3, 3), rand(0, 3), rand(-3, 3), rand(1, 2), 1.2, 6, .5, .5, .5, .6, .6, .6, .5, 2, 1);
  const R = w.blastR || 36;
  nukeDamage(at, R, w);
  explode(at, 3.2, { debris: true }); sfx('cannon', 1.5, at);
  mushroomCloud(at, R);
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
    if (G.curSrc !== 'sup') { const k = 'jogador'; (G.ff ||= {})[k] = (G.ff[k] || 0) + dd; }
    damageBuilding(b, dd, at, true);
  }
  envSplash(at, R * 1.15, w.dmg * 3);
}
// cogumelo: clarão e bola de fogo no chão, anel de poeira que corre para fora, coluna subindo e o chapéu
// (toro de fumaça que rola e se abre no alto, com fogo por dentro no começo)
function mushroomCloud(at, R) {
  const gy = heightAt(at.x, at.z), gh = Math.max(gy, at.y - 3), H = R * 1.3, P = at.clone(), Q = S.particles;
  G.shake += 1.4; lensWave(at, 1.3, 1.5, 1); setTimeout(() => lensWave(at, 1.2, .9, 1.2), 140);
  grabLight({ pos: P.clone().setY(gh + 8) }, '#ffd090', 9000, .7);
  plasmaDisc(at, gh, 3); setTimeout(() => plasmaDisc(at, gh, 3.8), 120);
  PFLOOR = gy;
  for (let i = 0; i < 40 * Q; i++) FIRE.spawn(P.x + rand(-4, 4), gh + rand(1, 7), P.z + rand(-4, 4), rand(-7, 7), rand(4, 14), rand(-7, 7), rand(.8, 1.5), rand(6, 9), rand(10, 15), 3.2, 1.4, .35, 1, .2, .04, .9, 1.2, -4);
  for (let i = 0; i < 48 * Q; i++) { const a = i / (48 * Q) * TAU + rand(-.05, .05), sp = rand(18, 28);
    SMOKE.spawn(P.x + Math.cos(a) * 4, gh + rand(.5, 2.5), P.z + Math.sin(a) * 4, Math.cos(a) * sp, rand(1, 3), Math.sin(a) * sp, rand(3, 5), rand(4, 6), rand(12, 18), .66, .58, .46, .72, .66, .56, .7, 1.1, -.2); }
  PFLOOR = -1e9;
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
  const tgt = G.aimPoint.clone(); const D = tgt.clone().sub(from); const L = Math.min(D.length(), MISSILE_RANGE); D.normalize(); tgt.copy(from).addScaledVector(D, L);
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
        const over = Math.max(heightAt(gx, gz), region.water) + 14 * Math.min(1, toT / 120) - (p.pos.y + dy * f); if (over > worst) { worst = over; wi = f; } }
      if (worst > 0) { const gx = p.pos.x + dx * wi, gz = p.pos.z + dz * wi; p.via = V3(gx, Math.max(heightAt(gx, gz), region.water) + 30, gz); p.viaF = wi; }
    }
  }
  if (p.via) { // ainda antes da crista? então mira no ponto acima dela
    const dTo = Math.hypot(p.via.x - p.pos.x, p.via.z - p.pos.z);
    if (dTo > 15) tc.copy(p.via); else p.via = null;
  }
}
// olha 0,2–1,2 s à frente na direção do voo: se o chão (ou a água) estiver perto, puxa o nariz para cima
function terrainPullUp(p, sp, dt) {
  if (p.age < .15) return;
  _c.copy(p.vel).normalize(); let need = 0;
  for (const tt of [.2, .45, .75, 1.2]) { const x = p.pos.x + _c.x * sp * tt, z = p.pos.z + _c.z * sp * tt, y = p.pos.y + _c.y * sp * tt;
    const g = Math.max(heightAt(x, z), region.water) + 6; if (y < g) need = Math.max(need, (g - y) / (sp * tt) * 1.8 + .15); }
  if (p.target && p.target.alive) { const dT = centerOf(p.target, _d).distanceTo(p.pos); if (dT < 90) need *= Math.max(0, (dT - 25) / 65) * .5; } // alvo perto: deixa mergulhar nele
  if (need > 0) { _c.y += Math.min(need, 1.2) * Math.min(1, 9 * dt) * 4; p.vel.copy(_c.normalize()); }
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
  const show = (pos, rad, label, f, isVeh, wait) => {
    _mk.copy(pos).project(camera); if (_mk.z > 1 || Math.abs(_mk.x) > 1.05 || Math.abs(_mk.y) > 1.05) return;
    const d = camera.position.distanceTo(pos); if (d < 6) return;
    const x = (_mk.x * .5 + .5) * innerWidth, y = (.5 - _mk.y * .5) * innerHeight;
    const px = clamp(rad / d * innerHeight * 1.1, isVeh ? 14 : 10, 120);
    const el = markEl(n++), box = el.firstChild;
    el.style.display = ''; el.style.transform = 'translate(' + (x - 40) + 'px,' + (y - px / 2) + 'px)'; el.style.width = '80px';
    box.style.width = px + 'px'; box.style.height = px + 'px'; box.style.display = isVeh ? '' : 'none';
    // veículos de apoio = VERDE; construções = AZUL
    const col = isVeh ? '#4cff8a' : '#4aa3ff';
    box.style.borderColor = col; box.style.boxShadow = '0 0 6px ' + (isVeh ? '#1fd86a99' : '#2a7fff99');
    el.style.color = isVeh ? '#d4ffe2' : '#cfe6ff'; el.style.opacity = wait ? .55 : 1;
    el.children[1].textContent = label + (wait ? ' · em espera' : ' · ' + Math.ceil(f * 100) + '%');
    const bar = el.children[2].firstChild; bar.style.width = (f * 100) + '%'; bar.style.background = f > .5 ? col : f > .25 ? '#ffc14a' : '#ff5a4a';
  };
  if (G.state === 'play' && S.allyMarks !== false) {
    for (const v of vehicles) if (v !== player && v.alive) show(_mk.copy(v.pos).setY(v.pos.y + v.def.cam.pivot * .6), (v.radius || 4) * 1.6, v.def.name, v.hp / v.maxHp, true, !supportOn(v));
    for (const b of buildings) if (!b.civil && b.alive) { const top = bY(b) + b.height * (b.mesh ? b.mesh.scale.y : 1) + 2; show(_mk.set(b.pos.x, top, b.pos.z), b.radius, b.name, Math.max(0, b.hp) / b.maxHp, false); }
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
  const e = G.state === 'play' && S.nextArrow !== false ? nextTarget() : null;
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
  if (w.kind === 'sonic') { sonicWave(v, w, from); return; }
  if (w.kind === 'laser') { fireLaser(v, w, from, _d.copy(G.aimPoint).sub(from).normalize(), null); return; }
  const dir = _d.copy(G.aimPoint).sub(from).normalize();
  // a arma sai para onde ela aponta de fato (torre/canhão ainda girando = tiro vai para a cruz, não para o círculo)
  if (w.kind !== 'missile' && v.gunDir && v.gunDir.lengthSq() > .5 && v.cls !== 'heli' && dir.angleTo(v.gunDir) > 2.5 * DEG) dir.copy(v.gunDir);
  let mTarget = null;
  if (w.kind === 'missile') {
    // todos lançam na direção da MIRA; veículos de chão lançam em arco (para cima e para frente) e só depois perseguem
    if (v.cls === 'tank') { dir.y = Math.max(dir.y, 0) + .75; dir.normalize(); }
    mTarget = (G.lock && G.locked && G.lock.alive && !G.lock.dying) ? G.lock : null;
    // perseguidor: sem trava, pega o inimigo mais alinhado com a mira (cone de 60°); se não houver, procura em voo
    if (!mTarget) mTarget = acquireMissileTarget(from, _e.copy(G.aimPoint).sub(from).normalize(), 60 * DEG, MISSILE_RANGE);
    if (!mTarget) mTarget = acquireMissileTarget(from, dir, 60 * DEG, MISSILE_RANGE);
  }
  let gTarget = null;
  if (w.kind === 'bullet' && S.gunAssist > 0) {
    gTarget = gunAssistTarget(from, w.speed, v.vel);
    if (gTarget) { leadPoint(gTarget, from, w.speed, v.vel, _ga); dir.copy(_ga.sub(from).normalize()); }
  }
  if (w.kind === 'shell') { const dist = G.aimPoint.distanceTo(from), t = dist / w.speed; dir.y += .5 * 9.8 * t * t / Math.max(dist, 1); dir.normalize(); }
  if (w.spread) { const s = w.spread * DEG; dir.x += rand(-s, s); dir.y += rand(-s, s); dir.z += rand(-s, s); dir.normalize(); }
  const vel = dir.clone().multiplyScalar(w.kind === 'missile' ? 45 : w.speed).add(v.vel);
  const p = spawnProjectile({ pos: from, vel, owner: 'p', kind: w.kind, dmg: w.dmg, splash: w.splash || 0, life: w.kind === 'bullet' ? 2.2 : w.kind === 'missile' ? 2.5 + MISSILE_RANGE / w.speed : 7, gravity: w.kind === 'shell' ? 1 : 0, maxSpeed: w.speed });
  if (gTarget) p.gseek = gTarget;
  if (w.kind === 'missile') { p.target = mTarget; if (v.cls === 'tank') p.boost = .5; else if (v.cls === 'turret') p.boost = .45; if (w.fromBarrel) p.turn = 3.2; if (w.seek) p.turn = w.turn || 3.8; if (w.turn) p.small = true; sfx('missile', w.turn ? .45 : .8); }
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
  player.group.visible = !(G.cockpit && v.cls !== 'heli');
}

// ============================================================ missões
// Campanha: 5 fases, todas com a torreta. 1–2 só torreta; 3 tanque + torreta; 4–5 helicóptero + tanque + torreta.
// A quantidade de inimigos quase não sobe; o que cresce é o grau: tipos novos, mais corredores de chegada
// (dirs), inimigos mais certeiros e rápidos (heat) e combinações ar + terra.
const MISSIONS = [
  { id: 't1', title: 'Calibração', vehicles: ['turret'], preset: 'Noite Ossari (retrô)', heat: .3, dirs: 1,
    brief: 'Recruta, bem-vindo à Base Avançada Pico-7. Drones explosivos não identificados estão circulando a serra. Eles rondam a base e de repente mergulham como mísseis. Assuma a Torreta AA Tupã e derrube todos antes que acertem.',
    objectives: [{ type: 'kill', what: 'drone', n: 10, label: 'Destrua os 10 drones explosivos' }],
    waves: [{ at: 1, spawn: { drone: { n: 10, alt: [25, 70], r: [70, 220] } } }],
    hints: [{ t: 1, txt: 'Mova o mouse para girar a torreta (ela segue a mira). Clique esquerdo dispara o canhão. Rajadas longas superaquecem: solte de vez em quando.' }, { t: 9, txt: 'Mísseis SAM: SEGURE o clique direito com o alvo na mira (ou a tecla E) com o alvo na mira até o anel fechar e aparecer TRAVADO; solte para disparar.' }, { t: 6, txt: 'Atenção: estes drones são explosivos. Quando piscam rápido, mergulham na torreta. Derrube antes!' }, { t: 18, txt: 'Mísseis recarregam sozinhos. Aperte G a qualquer momento para abrir o editor de gráficos e iluminação.' }] },
  { id: 't2', title: 'Primeiro Contato', vehicles: ['turret'], preset: 'Savana em faixas', heat: .4, dirs: 1,
    brief: 'Não eram meteoros. Naves desconhecidas atravessaram a órbita e mergulham em direção à serra. O comando confirma: são hostis. Segure a base com a torreta até a força aérea se reorganizar.',
    objectives: [{ type: 'waves', label: 'Repila as três ondas de ataque' }, { type: 'protect', min: .4, label: 'Mantenha a base acima de 40%' }],
    waves: [{ at: 3, spawn: { fighter: 3 }, msg: 'Contatos não identificados à frente da torreta! Não são nossos!' },
      { at: 'clear', delay: 4, spawn: { fighter: 3, drone: { n: 3, far: true } }, msg: 'Caças com drones explosivos! Derrube os drones antes que mergulhem.' },
      { at: 'clear', delay: 4, spawn: { fighter: 3, buggy: 3 }, msg: 'Saqueadores por terra, vindo de frente pela estrada!' }],
    hints: [{ t: 2, txt: 'Os caças Lâmina mergulham, atiram e se afastam. Antecipe o movimento: atire um pouco à frente deles.' }, { t: 40, txt: 'Inimigos terrestres atacam o que estiver no caminho até chegar à torreta. Pare-os longe da base.' }] },
  { id: 't3', title: 'Muralha de Aço', vehicles: ['heavy', 'tank', 'turret'], preset: 'Ártico âmbar', heat: .5, dirs: 2,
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
  { id: 't5', title: 'A Matriz', vehicles: ['turret', 'tank', 'heli'], preset: 'Crepúsculo vermelho', heat: .6, dirs: 3, airDirs: 3,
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
  { id: 't8', title: 'Vale Fechado', vehicles: ['tank', 'heavy', 'turret'], support: 'turret', preset: 'Ártico âmbar', heat: .9, dirs: 3, airDirs: 2,
    brief: 'Os Ossari fecharam o vale por três lados. A torreta de apoio segura o núcleo; você caça as colunas antes que encostem nas muralhas.',
    objectives: [{ type: 'waves', label: 'Rompa o cerco (3 ondas)' }, { type: 'protect', min: .45, label: 'Mantenha a base acima de 45%' }],
    waves: [{ at: 3, spawn: { crawler: 5, buggy: 5 }, msg: 'Blindados pelos três acessos!' },
      { at: 'clear', delay: 4, spawn: { fighter: 6, bomber: 1, drone: { n: 5, far: true } }, msg: 'Cobertura aérea com um Colosso!' },
      { at: 'clear', delay: 4, spawn: { crawler: 6, buggy: 5, fighter: 4 }, armored: true, msg: 'Coluna blindada final!' }],
    hints: [{ t: 2, txt: 'Fique entre o inimigo e a base: a torreta cuida do que passar por você.' }] },
  { id: 't9', title: 'Noite de Caça', vehicles: ['heli', 'turret'], support: 'turret', preset: 'Noite Ossari (retrô)', heat: .95, dirs: 3, airDirs: 3,
    brief: 'Ataque noturno. Caças em bando e drones em enxame. O Harpia é o único que alcança os grupos longe da base.',
    objectives: [{ type: 'waves', label: 'Sobreviva à noite (3 ondas)' }, { type: 'protect', min: .4, label: 'Mantenha a base acima de 40%' }],
    waves: [{ at: 4, spawn: { fighter: 8, drone: { n: 6, far: true } }, msg: 'Enxame de drones com caças!' },
      { at: 'clear', delay: 4, spawn: { bomber: 3, fighter: 5, buggy: 4 }, msg: 'Colossos na escuridão!' },
      { at: 'clear', delay: 4, spawn: { fighter: 9, drone: { n: 8, far: true }, crawler: 3 }, armored: true, msg: 'Ofensiva noturna total!' }],
    hints: [{ t: 2, txt: 'L liga o holofote. Os drones piscam rápido antes de mergulhar.' }] },
  { id: 't10', title: 'Segunda Matriz', vehicles: ['tank', 'turret'], support: 'turret', preset: 'Crepúsculo vermelho', heat: .95, bossHp: 1.7, dirs: 3, airDirs: 3,
    brief: 'Uma segunda nave-matriz está desembarcando blindados no vale. Derrube a escolta para desligar o escudo e use o canhão do Jaguar.',
    objectives: [{ type: 'kill', what: 'dropship', n: 1, label: 'Destrua a segunda nave-matriz' }, { type: 'protect', min: .35, label: 'Mantenha a base acima de 35%' }],
    waves: [{ at: 3, spawn: { dropship: 1, fighter: 5 }, sky: 'Invasão violeta', skySec: 14, msg: 'Segunda matriz no radar!' },
      { at: 30, spawn: { crawler: 5, buggy: 5, drone: { n: 5, far: true } }, msg: 'Blindados protegendo a matriz.' },
      { at: 70, spawn: { bomber: 3, fighter: 5 }, msg: 'Bombardeiros a caminho!' }, { at: 110, spawn: { fighter: 7, buggy: 5 } }, { at: 150, spawn: { fighter: 7, bomber: 3, crawler: 4 } }],
    hints: [{ t: 2, txt: 'O escudo da matriz só cai quando a escolta aérea é derrubada.' }] },
  // fases 11+: os três veículos; 1/2/3 trocam na hora (de qualquer lugar), Tab mostra o painel. A torreta fica com a IA quando você não está nela.
  { id: 't11', title: 'Três Frentes', vehicles: ['heli', 'turret', 'tank'], support: 'turret', remote: true, preset: 'Savana em faixas', heat: .85, dirs: 3, airDirs: 3, waveMul: 1.15,
    brief: 'Comando total: Harpia, Tupã e Jaguar estão com você. Troque entre eles com 1, 2 e 3 (Tab mostra o painel). O veículo que você não pilota fica estacionado; a torreta continua atirando sozinha.',
    objectives: [{ type: 'waves', label: 'Vença as três frentes' }, { type: 'protect', min: .33, label: 'Mantenha a base acima de 33%' }],
    waves: [{ at: 4, spawn: { bomber: 3, fighter: 10, crawler: 7, buggy: 7 }, msg: 'Ar e terra ao mesmo tempo! Escolha o veículo certo (1/2/3).' },
      { at: 'clear', delay: 5, spawn: { fighter: 14, drone: { n: 14, far: true }, buggy: 8 }, msg: 'Enxame no céu, Saqueadores na estrada!' },
      { at: 'clear', delay: 5, spawn: { bomber: 7, fighter: 10, crawler: 10, buggy: 7 }, armored: true, msg: 'Ofensiva blindada em três frentes!' }],
    hints: [{ t: 2, txt: '1 = Helicóptero, 2 = Torreta, 3 = Tanque. Tab abre o painel com vida e controles de cada um.' }] },
  { id: 't12', title: 'Contra-ataque', vehicles: ['heli', 'turret', 'tank'], support: 'turret', remote: true, waveMul: 1, preset: 'Invasão violeta', heat: .9, bossHp: 1.3, dirs: 3, airDirs: 3,
    brief: 'Duas naves-matriz e tudo o que os Ossari têm. É a defesa final da Pico-7.',
    objectives: [{ type: 'kill', what: 'dropship', n: 2, label: 'Destrua as duas naves-matriz' }, { type: 'protect', min: .25, label: 'Mantenha a base acima de 25%' }],
    waves: [{ at: 3, spawn: { dropship: 2, fighter: 10 }, msg: 'Duas matrizes entrando na atmosfera!' },
      { at: 30, spawn: { crawler: 10, buggy: 10, drone: { n: 10, far: true } } }, { at: 65, spawn: { bomber: 7, fighter: 10 } },
      { at: 100, spawn: { fighter: 15, buggy: 8, crawler: 7 } }, { at: 140, spawn: { bomber: 7, fighter: 14, drone: { n: 14, far: true } } }],
    hints: [{ t: 2, txt: 'Derrube a escolta aérea para desligar os escudos das matrizes. Troque de veículo com 1/2/3.' }] },
  // fases 13–15: veículos capturados e protótipos (troca 1–7 a qualquer momento)
  { id: 't13', title: 'Asas Capturadas', vehicles: ['jet', 'heli', 'turret'], support: 'turret', remote: true, preset: 'Savana em faixas', heat: .9, dirs: 2, airDirs: 3,
    brief: 'Os engenheiros religaram um caça Lâmina abatido. Ele é rápido e frágil: passe pelos bombardeiros, atire e saia. Tecla 5 = caça.',
    objectives: [{ type: 'waves', label: 'Intercepte as três esquadrilhas' }, { type: 'protect', min: .35, label: 'Mantenha a base acima de 35%' }],
    waves: [{ at: 4, spawn: { fighter: 10, bomber: 2 }, msg: 'Esquadrilha a caminho! Teste o caça capturado (5).' },
      { at: 'clear', delay: 5, spawn: { fighter: 12, bomber: 3, drone: { n: 8, far: true } } },
      { at: 'clear', delay: 5, spawn: { fighter: 14, bomber: 4, buggy: 5 }, armored: true, msg: 'Esquadrilha blindada!' }],
    hints: [{ t: 2, txt: 'Caça: W acelera, Shift turbo; o nariz segue a mira. Ele não para no ar como o helicóptero.' }] },
  { id: 't14', title: 'Pântano Deslizante', vehicles: ['hover', 'tank', 'turret'], support: 'turret', remote: true, preset: 'Ártico âmbar', heat: .95, dirs: 3, airDirs: 2,
    brief: 'O aerodeslizador Sucuri desliza sobre terra e água e é o mais rápido no chão, mas escorrega nas curvas. Use-o para caçar as colunas antes que cheguem.',
    objectives: [{ type: 'waves', label: 'Pare as colunas (3 ondas)' }, { type: 'protect', min: .35, label: 'Mantenha a base acima de 35%' }],
    waves: [{ at: 4, spawn: { buggy: 9, crawler: 6 }, msg: 'Colunas pelos três vales! Aerodeslizador = 4.' },
      { at: 'clear', delay: 5, spawn: { buggy: 10, crawler: 7, fighter: 6 } },
      { at: 'clear', delay: 5, spawn: { crawler: 10, buggy: 9, bomber: 2 }, armored: true }],
    hints: [{ t: 2, txt: 'Sucuri: solte W antes da curva e deixe deslizar. Ele passa sobre a água.' }] },
  { id: 't15', title: 'O Disco', vehicles: ['saucer', 'heli', 'tank', 'turret'], support: 'turret', remote: true, waveMul: 1, preset: 'Invasão violeta', heat: .85, bossHp: 1, dirs: 3, airDirs: 3,
    brief: 'Um disco Ossari intacto, com laser e onda de choque. A onda arrasa tudo em 75 m, inclusive os NOSSOS veículos e prédios: dispare longe da base. Tecla 7 = disco.',
    objectives: [{ type: 'kill', what: 'dropship', n: 2, label: 'Destrua as duas naves-matriz' }, { type: 'protect', min: .25, label: 'Mantenha a base acima de 25%' }],
    waves: [{ at: 3, spawn: { dropship: 2, fighter: 10 }, msg: 'Duas matrizes! O disco está pronto (7).' },
      { at: 30, spawn: { crawler: 9, buggy: 9, drone: { n: 10, far: true } } }, { at: 75, spawn: { bomber: 6, fighter: 10 } },
      { at: 115, spawn: { fighter: 14, buggy: 8, crawler: 6 } }, { at: 160, spawn: { bomber: 4, fighter: 10, drone: { n: 12, far: true } } }],
    hints: [{ t: 2, txt: 'Disco: clique esquerdo = laser instantâneo. Direito = onda de choque (2 cargas, 14 s para recarregar).' }] },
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

let objectives = [], waveIdx = 0, waveDelay = 0, hintIdx = 0, ringMesh = null;
function startMission(m, arcadeVeh) {
  commanderReset(m);
  audioInit(); DYN.acc = DYN.n = DYN.t = 0;
  setTimeout(() => { try { renderer.compile(scene, camera); } catch (e) { } }, 0);
  setTimeout(() => { if (G.state === 'play') warmFx(); }, 120); // depois que céu, névoa e câmera da missão já estão prontos // pré-compila shaders: evita engasgos na 1ª explosão
  clearEntities();
  buildWorld(REGIONS[0]);
  for (const b of buildings) if (b.alive && b.stage === undefined) prepBuilding(b); // rombos + esqueleto prontos antes do 1º tiro (sem compilar shader no meio do combate)
  G.mission = m; G.mode = m.arcade ? 'arcade' : 'campaign';
  if (S.missionLighting) applyPreset(m.arcade ? 'Savana em faixas' : (m.preset || 'Noite Ossari (retrô)'), true);
  const list = m.arcade ? (arcadeVeh === 'all' ? ['turret', 'tank', 'heli'] : [arcadeVeh]) : m.vehicles;
  m.vehiclesUsed = list;
  vehicles.length = 0;
  for (const k of list) createVehicle(k);
  if (m.arcade) G.arcadeVeh = arcadeVeh;
  player = vehicles[0]; G.shake = 0;
  buildFlares();
  setupCorridors(m.arcade ? { dirs: 3 } : m); clearSightlines(); G.vehPanel = false; setTimeout(() => { renderVehPanel(); renderAiPanel(); if (AIM.on) setAiMode(true); }, 0);
  objectives = m.objectives.map(o => Object.assign({}, o, { prog: 0, done: false, idx: 0 }));
  waveIdx = 0; waveDelay = 0; hintIdx = 0;
  G.zoom = 1; G.locked = false; G.lockP = 0; G.holding = false; G.autoAim = false; G.autoTgt = null; G.camInit = false; G.guide = false; G.eDmg = 1; G.eRate = 1; G.convoyLeft = 0; skyFade = null;
  $('guide').style.display = 'none';
  Object.assign(G, { warnStep: 0, botKills: 0, vs: {}, ai: {}, ff: {}, supKills: 0, curSrc: null, state: 'play', paused: false, time: 0, score: 0, kills: 0, shots: 0, hits: 0, lock: null, failT: 0, winT: 0, dmgFlash: 0, wave: 0, alarmT: 0, ended: false });
  if (m.arcade) G.mission = Object.assign({}, m, { vehicles: list });
  camera.position.copy(player.pos).add(_a.set(0, 10, -20));
  showScreen(null); $('hud').classList.remove('hidden');
  $('misName').textContent = m.arcade ? 'Arcade' : (REGIONS[0].name + ' · ' + m.title);
  $('radio').textContent = '';
  radio(m.arcade ? 'Arcade: ondas infinitas. Boa sorte.' : 'Missão: ' + m.title);
  setupRing();
  lockPointer();
  showGuide(player.kind);
  resetResources(); hideBanner(); clearRepairs(); G.techs = 1; G.supOn = {}; G.failReason = ''; G.bossFloorMsg = false; G.coverBase = undefined; G.waveRot = 0; G.wavePincer = false; G.waveGround = undefined; // começa com 1 técnico
  loadInfantry().then(() => { for (const u of INF.units) world.remove(u.m); INF.units.length = 0; if (G.state === 'play') spawnInfantry(3); });
  preloadMission();
}
// carrega tudo antes de começar: compila os shaders da cena (materiais, luzes, sombras) com a tela de carregamento,
// em vez de travar o primeiro quadro da missão por 3–4 s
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
    try { renderer.compile(scene, camera); composer.render(); } catch (e) { } // 1º quadro (pós + sombras) atrás da tela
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
    ['Mouse', 'A torre segue a mira devagar'], ['W A S D ou setas', 'Anda devagar; passa por cima de barricadas pequenas'],
    ['Clique esquerdo', 'Canhão de impacto: detonação em cogumelo na mira, área enorme (cuidado: derruba a própria base em 2–3 tiros)'],
    ['Clique direito', 'Onda sônica instantânea: varre o caminho e estoura em área na mira (6 cargas)'],
    ['Dica', 'Use a onda sônica quando os inimigos chegarem em grupo']] },
  hover: { t: 'Aerodeslizador Sucuri', s: 'O mais rápido no chão. Flutua sobre terra e água, mas escorrega nas curvas.', rows: [
    ['W A S D ou setas', 'Anda para onde a câmera olha; o casco vira rápido'],
    ['Mouse', 'A metralhadora gira 360° e segue a mira'],
    ['Clique esquerdo', 'Metralhadora dupla'], ['Segurar clique direito', 'Foguetes perseguidores (10)'],
    ['Espaço', 'Freio'], ['Dica', 'Solte o W antes da curva e deixe deslizar; ele passa por cima de rios']] },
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
  saucer: { t: 'Disco Voador Ossari', s: 'Tecnologia alienígena: laser instantâneo e uma onda de choque devastadora.', rows: [
    ['W A S D', 'Voa em qualquer direção (o disco não tem frente)'], ['Roda · Espaço · C', 'Altitude'],
    ['Clique esquerdo', 'Laser: acerta na hora, sem antecipação, até 900 m'],
    ['Clique direito', 'Onda de choque: arrasa tudo em 75 m. 2 cargas, 14 s para recarregar'],
    ['CUIDADO', 'A onda fere os NOSSOS veículos e prédios por perto: use longe da base']] }
};

function showGuide(kind, force = false) {
  const g = GUIDES[kind]; if (!g || G.state !== 'play') return;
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
  for (const e of enemies.slice()) removeEnemy(e);
  for (let i = projectiles.length - 1; i >= 0; i--) removeProjectile(projectiles[i], i);
  for (const d of debris) { scene.remove(d.m); if (d.own) disposeDeep(d.m); } debris.length = 0;
  for (const s of sheets) scene.remove(s.m); sheets.length = 0;
  for (const f of fx) f.end(); fx.length = 0;
  for (const s of scorchList) scene.remove(s); scorchList = [];
  SMOKE.clear(); FIRE.clear();
  for (const L of LIGHTS) { L.t = L.dur = 1; L.follow = null; L.l.intensity = 0; }
  for (const v of vehicles) { world && world.remove(v.group); disposeDeep(v.group); }
  vehicles.length = 0; player = null; VEH_LIGHTS.length = 0;
  if (ringMesh) { scene.remove(ringMesh); ringMesh = null; }
}
function spawnWave(w) {
  // cada onda vem de um ângulo diferente (às vezes em pinça, por dois lados) e, nas missões, com ~35% mais inimigos
  G.waveRot = rand(-85, 85); G.wavePincer = Math.random() < .35; G.waveGround = pick(G.groundDirs || [region.spawnAz]);
  const mul = G.mission && !G.mission.arcade ? (G.mission.waveMul || 1.35) : 1, cnt = n => Math.max(n ? 1 : 0, Math.round(n * mul));
  // missão de "abater N de um tipo": nunca nascem mais desse tipo do que faltam para o objetivo (não sobra inimigo no fim)
  const capK = {}; if (G.mission && !G.mission.arcade) for (const o of objectives) if (o.type === 'kill' && !o.done && o.what !== 'any' && o.what !== 'dropship')
    capK[o.what] = Math.max(0, o.n - o.prog - enemies.filter(e => e.alive && !e.dying && e.kind === o.what).length);
  const lim = (k, n) => capK[k] !== undefined ? Math.min(n, capK[k]) : n;
  for (const [k, n] of Object.entries(w.spawn)) {
    if (k === 'drone') for (let i = 0; i < lim('drone', cnt(n.n)); i++) spawnEnemy('drone', n);
    else if (k === 'dropship' || k === 'boss') for (let i = 0; i < n; i++) spawnEnemy(k);
    else for (let i = 0; i < lim(k, cnt(n)); i++) spawnEnemy(k);
  }
  if (w.msg) { radio(w.msg); sfx('alarm', 1); }
  if (w.sky && S.missionLighting) skyTransition(w.sky, w.skySec || 8);
  if (w.armored) for (const e of enemies.slice(-Object.values(w.spawn).reduce((s, n) => s + (n.n || n), 0))) armorUp(e);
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
  const t = mesh(new THREE.TorusGeometry(o.air ? 11 : 8, .7, 8, 32), M.ring); g.add(t);
  if (!o.air) { const b = mesh(new THREE.CylinderGeometry(3, 3, 140, 12, 1, true), M.beam, 0, 70, 0); g.add(b); }
  g.position.copy(reachPoint(o)); g.userData.t = t;
  scene.add(g); ringMesh = g;
}
function detonateDrone(e) {
  explode(e.pos, 2.3, { debris: true });
  splash(e.pos.clone(), 16, 130, 'e');
  if (player && player.alive && e.pos.distanceTo(centerOf(player, V3())) < 12) damagePlayer(75);
  removeEnemy(e);
  // em missões de treino, o drone que detona é reposto para o objetivo continuar possível
  const o = objectives.find(o => o.type === 'kill' && o.what === 'drone' && !o.done);
  if (o && G.state === 'play') { const sp = G.mission.waves.find(w => w.spawn.drone); spawnEnemy('drone', Object.assign({}, sp ? sp.spawn.drone : {}, { dive: rand(12, 22) })); }
}
function onKill(e) {
  for (const o of objectives) if (o.type === 'kill' && !o.done && (o.what === e.kind || o.what === 'any')) { o.prog++; if (o.prog >= o.n) { o.done = true; radio('Objetivo concluído: ' + o.label); sfx('beep'); } }
}
function updateMission(dt) {
  const m = G.mission;
  G.time += dt; enemyCommander(dt); updateResources(dt);
  // ondas
  if (m.arcade) {
    waveDelay += dt; // onda nova a cada 45 s mesmo com inimigos vivos (ou antes, se limpar o céu)
    if ((hostiles() === 0 && waveDelay > (G.wave ? 5 : 2)) || waveDelay > 45) { waveDelay = 0; arcadeWave(); }
  } else if (waveIdx < m.waves.length) {
    const w = m.waves[waveIdx];
    let go = false;
    if (w.at === 'clear') { // por horário: chega após w.after s (padrão 40) mesmo sem limpar; limpar antecipa
      waveDelay += dt; G.clearT = hostiles() === 0 ? (G.clearT || 0) + dt : 0;
      if (G.clearT >= (w.delay || 3) || waveDelay >= (w.after || 40)) go = true; }
    else if (G.time >= w.at) go = true;
    if (go) { spawnWave(w); waveIdx++; waveDelay = 0; G.clearT = 0; }
  }
  // dicas
  if (m.hints && hintIdx < m.hints.length && G.time >= m.hints[hintIdx].t) { showHint(m.hints[hintIdx].txt); hintIdx++; }
  // objetivos
  for (const o of objectives) {
    if (o.done) continue;
    if (o.type === 'waves' && waveIdx >= m.waves.length && hostiles() === 0) { o.done = true; radio('Objetivo concluído: ' + o.label); sfx('beep'); }
    if (o.type === 'reach' && o === curReach() && player && player.alive) {
      const p = reachPoint(o);
      if (player.pos.distanceTo(p) < (o.air ? 14 : 13)) {
        o.idx++; sfx('beep');
        if (o.idx >= o.pts.length) { o.done = true; radio('Rota concluída.'); }
        setupRing();
      }
    }
  }
  const integ = baseIntegrity();
  const prot = objectives.find(o => o.type === 'protect');
  if (!G.ended && prot && integ < prot.min) { G.failT = 2.5; G.failReason = m.arcade ? 'A base caiu na onda ' + G.wave + '.' : 'A base foi destruída.'; G.ended = true; }
  if (!G.ended && !m.arcade && objectives.filter(o => o.type !== 'protect').every(o => o.done)) {
    G.ended = true; G.winT = 2.5; showBanner('MISSÃO CUMPRIDA'); sfx('beep');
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
  logBalance(win);
  G.lastWin = !!win; updateSkillProfile(); commanderLearn(!win);
  G.state = 'result'; G.bannerFail = false;
  document.exitPointerLock && document.exitPointerLock();
  $('hud').classList.add('hidden'); hideBanner();
  const m = G.mission;
  const acc = G.shots ? Math.round(G.hits / G.shots * 100) : 0;
  const integ = Math.round(baseIntegrity() * 100);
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
  const NM = { turret: 'Torreta', tank: 'Tanque', heli: 'Helicóptero', aadrone: 'Torre antidrone', hover: 'Aerodeslizador', jet: 'Caça', drone: 'Drone', saucer: 'Disco' };
  const aiRows = Object.entries(G.ai || {}).map(([k, a]) => ['IA ' + (NM[k] || k), a.kills + ' abates · ' + (a.shots ? Math.round(Math.min(1, a.hits / a.shots) * 100) : 0) + '% precisão']);
  const rows = [['Tempo', fmtTime(G.time)], ['Abates', G.kills], ['Precisão (você)', acc + '%'], ...aiRows, ['Integridade da base', integ + '%'], ['Pontos', G.score]];
  if (m.arcade) rows.splice(1, 0, ['Onda alcançada', G.wave]);
  $('resultStats').innerHTML = rows.map(r => `<span>${r[0]}</span><b>${r[1]}</b>`).join('');
  const LN = m.arcade ? [] : campList(m), idx = LN.indexOf(m);
  $('btnNext').classList.toggle('hidden', !(win && idx >= 0 && idx < LN.length - 1));
  showScreen('sResult');
}
function fmtTime(t) { const s = Math.floor(t); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }

// ============================================================ HUD
const radioBox = $('radio');
function radio(txt) {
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
    const reach = playerReach(v), W2 = innerWidth / 2, H2 = innerHeight / 2, lim = G.radarDown ? 600 : RADAR_RANGE;
    for (const e of enemies) {
      if (!e.alive || e.dying || e === G.lock) continue;
      const d = e.pos.distanceTo(v.pos); if (d > lim) continue;
      _a.copy(e.pos).project(camera); if (_a.z >= 1 || Math.abs(_a.x) > 1 || Math.abs(_a.y) > 1) continue;
      let el = emkPool[n]; if (!el) { el = document.createElement('div'); emkBox.appendChild(el); emkPool.push(el); }
      n++;
      // tamanho: cresce com a proximidade (12 px a 2 km → 52 px perto) e nunca fica menor que o próprio inimigo na tela
      const pxR = (e.radius || 3) / (Math.max(1, e.pos.distanceTo(camera.position)) * Math.tan(camera.fov * DEG / 2)) * H2;
      const sz = Math.round(Math.min(260, Math.max(12 + 40 * (1 - Math.sqrt(d / RADAR_RANGE)), pxR * 2.6)));
      // marrom = detectado; vermelho = dentro do alcance de travar míssil (1,1 km) ou, sem míssil, da arma principal
      const w1 = v.def.weapons[1], hot = w1 && w1.kind === 'missile' ? e.pos.distanceTo(camera.position) <= LOCK_RANGE : d <= reach;
      const cls = 'emk' + (e.kind === 'power' ? ' pw' : hot ? ' hot' : '') + (d <= reach ? ' in' : '');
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
    const te = (G.lock && G.lock.alive && !G.lock.dying) ? G.lock : (G.aimEnemy && G.aimEnemy.alive && !G.aimEnemy.dying ? G.aimEnemy : null);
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
  const wtxt = i => { const w = W[i]; return w.ammo === undefined ? '∞' : v.ammo[i] + '/' + w.ammo; };
  $('w1').innerHTML = `<span>${W[0].name}</span><b>${off0 ? '<span style="color:#ff6a5a">DESTRUÍDA</span>' : wtxt(0)}</b>`;
  $('w2').innerHTML = `<span>${W[1].name}</span><b>${v.wOff && v.wOff[1] ? '<span style="color:#ff6a5a">DESTRUÍDO</span>' : wtxt(1)}</b>`;
  const extra = G.mode === 'arcade' ? `Onda ${G.wave} · ${G.score} pts` : fmtTime(G.time) + ' · ' + G.score + ' pts';
  $('spd').innerHTML = `<span>${v.fuel !== undefined ? '<b style="color:' + (v.fuel < .2 ? '#ff6a5a' : '#ffd27a') + '">⛽ ' + Math.round(v.fuel * 100) + '%</b> · ' : ''}${v.cls === 'heli' ? 'Alt ' + Math.round(v.pos.y - heliGround(v) + 2) + ' m · alvo ' + Math.round((v.altT ?? 0)) + ' m' : v.cls === 'tank' ? Math.round(Math.abs(v.speed) * 3.6) + ' km/h' : ''}${v.rapid > 0 ? ' · cadência dupla' : ''}</span><b>${extra}</b>`;
  const ol = $('objList');
  ol.innerHTML = '';
  for (const o of objectives) {
    const li = document.createElement('li');
    let t = o.label;
    if (o.type === 'kill') t += ` (${Math.min(o.prog, o.n)}/${o.n})`;
    if (o.type === 'reach') t += ` (${o.idx}/${o.pts.length})`;
    if (o.type === 'protect') { const ig = baseIntegrity(); t += ` · ${Math.round(ig * 100)}%`; if (ig < o.min + .15) li.className = 'bad'; }
    if (o.type === 'waves' && !G.mission.arcade) t += ` (${Math.min(waveIdx, G.mission.waves.length)}/${G.mission.waves.length})`;
    if (o.done) li.className = 'done';
    li.textContent = (o.done ? '✓ ' : '› ') + t; ol.appendChild(li);
  }
  // troca de veículo
  const tip = $('tip');
  if (vehicles.length > 1) {
    const near = vehicles.find(o => o !== v && o.alive && o.pos.distanceTo(v.pos) < ((v.cls === 'turret' || o.cls === 'turret') ? 60 : 22));
    if (near) { tip.textContent = 'F: assumir ' + near.def.name; tip.style.display = 'block'; } else tip.style.display = 'none';
  } else tip.style.display = 'none';
  drawRadar();
}
// ---------- aviso de aproximação: faixa de 180 m antes do alcance de tiro
// cada inimigo que entra na faixa dá um bipe suave; ao chegar a 5, 10, 15… inimigos na faixa/alcance, alerta maior
const WARN_M = 180;
function playerReach(v) { const w0 = v.def.weapons[0]; return w0.range || Math.min(500, (w0.speed || 400) * .85); }
function approachAlerts(dt) {
  const v = player; if (!v || !v.alive || G.state !== 'play') return;
  const reach = playerReach(v), lim = reach + WARN_M; let n = 0;
  G.beepT = Math.max(0, (G.beepT || 0) - dt);
  for (const e of enemies) {
    if (!e.alive || e.dying || !e.hostile) continue;
    const d = Math.hypot(e.pos.x - v.pos.x, e.pos.z - v.pos.z);
    if (d < lim) { n++; if (!e.warned) { e.warned = true; if (G.beepT <= 0) { sfx('beep', .12); G.beepT = .3; } } }
  }
  const step = Math.floor(n / 5) * 5;
  if (step >= 5 && step > (G.warnStep || 0)) { sfx('alarm', Math.min(1, .3 + step / 40)); radio('⚠ ' + step + '+ inimigos chegando ao alcance de tiro!'); G.warnStep = step; }
  else if (n < (G.warnStep || 0) - 5) G.warnStep = step; // só rearma depois de cair bem abaixo (sem repetir o mesmo alerta)
}
function drawRadar() {
  // Radar fiel: escala em raiz quadrada (perto = mais detalhe), anéis com a distância real, anel amarelo = alcance
  // de tiro do veículo atual. Inimigo dentro do alcance = cheio; fora = vazado; além do radar = seta na borda.
  const v = player, c = rctx, W = radarCv.width, K = W / 120, R = W / 2 - 4 * K, range = RADAR_RANGE;
  const reach = playerReach(v);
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
  for (const b of buildings) { const [x, y] = toR(b.pos); const s = Math.max(3 * K, sc(b.radius + Math.hypot(b.pos.x - v.pos.x, b.pos.z - v.pos.z)) - sc(Math.hypot(b.pos.x - v.pos.x, b.pos.z - v.pos.z))); c.fillStyle = b.alive ? 'rgba(255,210,122,.8)' : '#554'; c.fillRect(x - s / 2, y - s / 2, s, s); }
  for (const o of vehicles) if (o !== v && o.alive) { const [x, y] = toR(o.pos); c.strokeStyle = '#a8ffcf'; c.lineWidth = 1.5 * K; c.strokeRect(x - 4 * K, y - 4 * K, 8 * K, 8 * K); }
  // prédio do Radar destruído: o minimapa perde os inimigos (fica com estática e um X)
  const rb = buildings.find(b => b.name === 'Radar'), radarDown = (!!rb && !rb.alive) || !!(player && player.radarOff);
  if (radarDown && !G.radarDownMsg) { G.radarDownMsg = true; radio('Radar destruído! Sem contatos inimigos no minimapa.'); sfx('alarm', .6); }
  if (!radarDown) G.radarDownMsg = false;
  G.radarDown = radarDown;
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
    const col = e.kind === 'power' ? '#7fd0ff' : e.kind === 'drone' ? '#ffa040' : '#ff5a4a';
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
  sun.castShadow = S.shadows;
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
  spot.intensity = S.searchlight ? 9000 : 0; spot.castShadow = S.searchlight && S.searchShadow;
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
  #endif`); };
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
const SCREENS = ['sMenu', 'sCampaign', 'sArcade', 'sBrief', 'sPause', 'sResult', 'sHelp'];
let helpBack = 'sMenu';
function showScreen(id) { for (const s of SCREENS) $(s).classList.toggle('hidden', s !== id); if (id) $('pauseHint').style.display = 'none'; }
function pauseGame() {
  if (G.state !== 'play') return;
  G.paused = true; mouse.b0 = mouse.b2 = false; G.holding = false; if (player) player.secHeld = false;
  $('pauseMis').textContent = G.mission.arcade ? 'Arcade · onda ' + G.wave : G.mission.title;
  showScreen('sPause'); $('pauseHint').style.display = 'none';
}
function resumeGame() { G.paused = false; showScreen(null); $('pauseHint').style.display = 'none'; lockPointer(); }
const CAMPS = [{ cat: undefined, name: 'Campanha 1 · Defesa da Pico-7' }, { cat: 'drone', name: 'Campanha 2 · Treinamento Antidrone 2026' }];
const campList = m => MISSIONS.filter(x => x.cat === m.cat);
function renderCampaign() {
  const list = $('campList'); list.innerHTML = '';
  REGIONS.forEach((R, ri) => {
    const d = document.createElement('div'); d.className = 'region' + (R.locked ? ' lock' : '');
    const h = document.createElement('h3'); h.textContent = 'Região ' + (ri + 1) + ': ' + R.name; d.appendChild(h);
    const p = document.createElement('p'); p.textContent = ri === 0 ? R.sub + ' · campanha tutorial' : R.sub; d.appendChild(p);
    if (!R.locked) for (const C of CAMPS) {
      const hh = document.createElement('p'); hh.style.cssText = 'margin:10px 0 4px;color:#ffd66b;font-weight:600'; hh.textContent = C.name; d.appendChild(hh);
      const L = MISSIONS.filter(x => x.cat === C.cat);
      L.forEach((m, mi) => {
      const done = !!prog.done[m.id], avail = mi === 0 || !!prog.done[L[mi - 1].id];
      const b = document.createElement('button'); b.className = 'btn mis'; b.disabled = !avail;
      const n = document.createElement('span'); n.textContent = (mi + 1) + '. ' + m.title + ' · ' + m.vehicles.map(k => VEH[k].name.split(' ')[0]).join(', ');
      const s = document.createElement('span'); s.className = 'st ' + (done ? 'ok' : avail ? '' : 'lock'); s.textContent = done ? 'Concluída' : avail ? 'Disponível' : 'Bloqueada';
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
  $('briefObjs').innerHTML = '';
  for (const o of m.objectives) { const li = document.createElement('li'); li.textContent = o.label + (o.type === 'kill' ? ' (' + o.n + ')' : ''); $('briefObjs').appendChild(li); }
  $('briefVeh').textContent = m.vehicles.map(k => VEH[k].name).join(', ') + (m.vehicles.length > 1 ? (m.remote ? '. Troque a qualquer momento com as teclas numéricas (Tab mostra o painel).' : '. Troque com F perto do veículo.') : '');
  showScreen('sBrief');
}
document.addEventListener('click', e => {
  const t = e.target.closest('[data-go],[data-act],[data-arcade]'); if (!t) return;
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
  const b = $('btnCtrl'); if (b) b.innerHTML = 'Modo de controle: ' + (ez ? 'Fácil' : 'Clássico') + '<small>' + (ez ? 'Tanque anda para onde a câmera olha · assistência de mira' : 'Tanque gira o casco com A/D · sem assistência de mira') + '</small>';
  document.querySelectorAll('#ctrlSeg [data-ctrl]').forEach(x => x.classList.toggle('on', x.dataset.ctrl === S.ctrl));
  document.querySelectorAll('.m-facil').forEach(x => x.style.display = ez ? '' : 'none');
  document.querySelectorAll('.m-classico').forEach(x => x.style.display = ez ? 'none' : '');
}
document.querySelectorAll('#ctrlSeg [data-ctrl]').forEach(x => x.onclick = () => { S.ctrl = x.dataset.ctrl; store.set('ch_gfx8', S); syncCtrlUi(); try { refreshGui(); } catch (err) { } });
syncCtrlUi();
$('btnStart').onclick = () => { startMission(briefMission); lockPointer(); };
$('btnResume').onclick = () => resumeGame();
$('btnRestart').onclick = () => G.mission.arcade ? startMission(ARCADE, G.arcadeVeh) : startMission(MISSIONS.find(m => m.id === G.mission.id));
$('btnQuit').onclick = () => toMenu();
$('btnRetry').onclick = () => G.mission.arcade ? startMission(ARCADE, G.arcadeVeh) : startMission(G.mission);
$('btnNext').onclick = () => { const L = campList(G.mission), i = L.indexOf(G.mission); renderCampaign(); openBrief(L[i + 1]); G.state = 'menu'; };
$('btnResMenu').onclick = () => toMenu();
function toMenu() {
  clearEntities(); buildWorld(REGIONS[0]); G.state = 'menu'; MAI.strat = null; G.paused = false; G.guide = false; $('guide').style.display = 'none';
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
const INF = { ready: false, tried: false, src: null, clips: [], units: [], loadErr: '' };
async function loadInfantry() {
  if (INF.tried) return; INF.tried = true;
  try {
    const ok = await fetch('assets/models/infantaria.glb', { method: 'HEAD' }).then(r => r.ok).catch(() => false);
    if (!ok) { INF.loadErr = 'sem assets/models/infantaria.glb'; return; }
    const [{ GLTFLoader }, SU] = await Promise.all([import('three/addons/loaders/GLTFLoader.js'), import('three/addons/utils/SkeletonUtils.js')]);
    const gltf = await new GLTFLoader().loadAsync('assets/models/infantaria.glb');
    INF.src = gltf.scene; INF.clips = gltf.animations; INF.clone = SU.clone;
    const bb = new THREE.Box3().setFromObject(INF.src), hgt = bb.max.y - bb.min.y || 1; INF.scale = 1.8 / hgt; // ~1,80 m
    INF.ready = true;
  } catch (e) { INF.loadErr = String(e && e.message || e); console.warn('Infantaria não carregada:', INF.loadErr); }
}
function infClip(names) { for (const n of names) { const c = INF.clips.find(c => c.name.toLowerCase().includes(n)); if (c) return c; } return INF.clips[0]; }
function spawnInfantry(n = 3) {
  if (!INF.ready) return;
  const hb = buildings.find(b => b.name === 'Hangar' && b.alive) || buildings[0]; if (!hb) return;
  for (let i = 0; i < n; i++) {
    const m = INF.clone(INF.src); m.scale.setScalar(INF.scale); m.traverse(o => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
    m.position.set(hb.pos.x + rand(-6, 6), region.baseH, hb.pos.z + rand(-6, 6)); world.add(m);
    const mix = new THREE.AnimationMixer(m), act = {};
    for (const [k, names] of [['idle', ['idle', 'stand']], ['walk', ['walk', 'run']], ['work', ['work', 'interact', 'repair', 'punch', 'use']]]) { const c = infClip(names); if (c) act[k] = mix.clipAction(c); }
    const u = { m, mix, act, cur: null, tgt: null, role: 'reparo', speed: 3.2 };
    infPlay(u, 'idle'); INF.units.push(u);
  }
}
function infPlay(u, k) { const a = u.act[k] || u.act.idle; if (!a || u.cur === a) return; a.reset().fadeIn(.25).play(); if (u.cur) u.cur.fadeOut(.25); u.cur = a; }
function updateInfantry(dt) { // técnicos andam até o prédio mais danificado e consertam (nunca combatem)
  for (const u of INF.units) {
    u.mix.update(dt);
    if (!u.tgt || !u.tgt.alive || u.tgt.hp >= u.tgt.maxHp) { u.tgt = null; let worst = .97; for (const b of buildings) if (b.alive && !b.civil && b.hp / b.maxHp < worst) { worst = b.hp / b.maxHp; u.tgt = b; } }
    if (!u.tgt) { infPlay(u, 'idle'); continue; }
    const dx = u.tgt.pos.x - u.m.position.x, dz = u.tgt.pos.z - u.m.position.z, d = Math.hypot(dx, dz), stop = (u.tgt.radius || 6) + 1.5;
    if (d > stop) { infPlay(u, 'walk'); u.m.position.x += dx / d * u.speed * dt; u.m.position.z += dz / d * u.speed * dt; u.m.rotation.y = Math.atan2(dx, dz); u.m.position.y = heightAt(u.m.position.x, u.m.position.z); }
    else { infPlay(u, 'work'); u.tgt.hp = Math.min(u.tgt.maxHp, u.tgt.hp + u.tgt.maxHp * .006 * dt); }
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
  luz: { nome: 'canhão de luz', custo: { minerio: 60, energia: 20 }, hp: .9, broken: v => !v.m.sl.visible, part: v => v.m.sl }
};
const JOBS = [];
function canPay(c) { return Object.entries(c).every(([k, n]) => (G.res[k] || 0) >= n); }
function pay(c) { for (const [k, n] of Object.entries(c)) G.res[k] -= n; }
function costTxt(c) { const ic = { minerio: '⛏', energia: '⚡', municao: '🎯', combustivel: '⛽' }; return Object.entries(c).map(([k, n]) => n + ic[k]).join(' '); }
function buyTech() {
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
  const J = PART_JOB[key], hg = buildings.find(b => b.name === 'Hangar' && b.alive) || buildings.find(b => b.alive);
  if (!hg) return;
  pay(J.custo);
  const orig = J.part(v), rep = orig.clone(true); rep.visible = true; rep.traverse(o => { o.visible = true; });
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
  for (const u of INF.units) if (!u.job && job.techs.length < 2) { u.job = job; job.techs.push(u); }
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
    if (!j.v.alive) { j.st = 'volta'; }
    if (j.st === 'ida' || j.st === 'volta') {
      const tgt = j.st === 'ida' ? j.stop : j.start, d = Math.hypot(tgt.x - c.position.x, tgt.z - c.position.z);
      const sp = Math.min(9, d * 2); if (d > .3) { c.position.x += (tgt.x - c.position.x) / d * sp * dt; c.position.z += (tgt.z - c.position.z) / d * sp * dt;
        c.rotation.y = Math.atan2(tgt.x - c.position.x, tgt.z - c.position.z); for (const w of wh) w.rotation.x += sp * dt / .42; }
      c.position.y = Math.max(heightAt(c.position.x, c.position.z), region.baseH);
      if (j.st === 'ida') { c.updateMatrixWorld(true); j.rep.position.copy(c.localToWorld(_d.set(0, 1.6, -.75))); }
      if (j.st === 'ida' && d <= .3) { j.st = 'icar'; j.t = 0;
        // guincho: braço tipo turco preso na borda do pedestal, com cabo
        const cr = new THREE.Group(); cr.add(box(.3, 3.2, .3, M.paint || M.metal, 0, 1.6, 0), box(.25, .25, 3.0, M.paint || M.metal, 0, 3.1, -1.3), cyl(.25, .25, .3, 10, M.dark, 0, 3.1, -2.7));
        const top = j.v.pos.y - 1.4; cr.position.set(j.v.pos.x + j.dir.x * -3.6, top, j.v.pos.z + j.dir.z * -3.6); cr.rotation.y = Math.atan2(j.dir.x, j.dir.z); shadowAll(cr); world.add(cr); j.crane = cr;
        j.cable = cyl(.03, .03, 1, 5, M.dark, 0, 0, 0); world.add(j.cable); j.from = j.rep.position.clone(); sfx('clink', .6); }
      if (j.st === 'volta' && d <= .3) { world.remove(c); JOBS.splice(i, 1); for (const u of j.techs) u.job = null; continue; }
    } else if (j.st === 'icar' || j.st === 'encaixe') {
      const hook = j.crane.localToWorld(_d.set(0, 2.9, -2.7));
      if (j.st === 'icar') { const k = smooth(0, 1, j.t / 6); j.rep.position.set(j.from.x + (hook.x - j.from.x) * k, j.from.y + (hook.y - 1.2 - j.from.y) * k, j.from.z + (hook.z - j.from.z) * k);
        j.rep.position.x += Math.sin(j.t * 2.3) * .15 * (1 - k); if (j.t > 6) { j.st = 'encaixe'; j.t = 0; j.hookP = j.rep.position.clone(); } }
      else { const k = smooth(0, 1, j.t / 2.5); j.rep.position.lerpVectors(j.hookP, j.mount, k); j.rep.quaternion.slerp(j.q, k);
        if (j.t > 2.5) { j.st = 'solda'; j.t = 0; j.light = grabLight({ pos: j.mount }, '#9fd8ff', 0, 99); sfx('clink', .8); } }
      const a = j.rep.position, L = Math.max(.1, hook.distanceTo(a)); j.cable.position.lerpVectors(hook, a, .5); j.cable.scale.set(1, L, 1); j.cable.lookAt(hook); j.cable.rotateX(Math.PI / 2);
    } else if (j.st === 'solda') {
      const pts = [j.mount.clone().add(_d.set(rand(-.8, .8), rand(-.4, .2), rand(-.8, .8)))];
      if (Math.random() < .85) { weldSparks(pts[0], 1); if (j.light) j.light.peak = rand(8, 40); }
      if (Math.random() < .25) sfx('weld', .35, j.mount);
      if (j.t > 7) { // pronto: peça original volta a funcionar
        world.remove(j.rep); world.remove(j.crane); world.remove(j.cable); if (j.light) { j.light.peak = 0; j.light.follow = null; }
        restorePart(j.v, j.key); j.st = 'volta'; j.t = 0;
        radio(j.J.nome.charAt(0).toUpperCase() + j.J.nome.slice(1) + ' reinstalado e funcionando!'); sfx('power', .8);
      }
    }
  }
}
function restorePart(v, key) {
  const J = PART_JOB[key]; v.hp = Math.max(v.hp, v.maxHp * J.hp);
  v.wOff = v.wOff || [];
  if (key === 'luz') { v.m.sl.visible = true; const h = VEH_LIGHTS.find(h => h.v === v && h.kind === 'tower'); if (h) { h.dead = false; h.L.userData.dead = false; if (h.L.shadow) h.L.shadow.autoUpdate = true; applyVehLights(); FLARES_DIRTY = true; } }
  if (key === 'misseis') { v.podsOff = false; v.wOff[1] = false; for (const pg of v.m.podParts) pg.visible = true; }
  if (key === 'radar') { v.radarOff = false; v.m.tRadar.visible = true; }
  if (key === 'metralhadora') { v.gunOff = false; v.wOff[0] = false; v.m.gun.visible = true; }
  v['warn_' + key] = false;
}
function clearRepairs() { for (const j of JOBS) { for (const o of [j.cart, j.rep, j.crane, j.cable]) if (o) world.remove(o); if (j.light) { j.light.peak = 0; j.light.follow = null; } } JOBS.length = 0; }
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
function updateVehLightsFrame(dt) {
  for (const h of VEH_LIGHTS) {
    if (h.kind !== 'tower' || !h.v.alive || h.dead) continue;
    if (h.halo.userData.facing && h.halo.visible) { // halo some quando a lente vira de costas ou fica atrás da torre
      h.L.getWorldPosition(_e); h.L.target.getWorldPosition(_d); _d.sub(_e).normalize(); _c.copy(camera.position).sub(_e).normalize();
      const f = smooth(-.05, .45, _d.dot(_c)); h.halo.material.opacity = .8 * f; }
    if (h.v.hp < h.v.maxHp * .8 && G.state === 'play') { // 1ª peça a cair: o canhão de luz estoura com a torre abaixo de 80%
      const sl = h.v.m.sl; sl.getWorldPosition(_e);
      killLight(h.L); h.halo.visible = h.beam.visible = false; h.dead = true; FLARES_DIRTY = true;
      explode(_e, 1.1, { debris: true });
      sl.visible = false; // o farol se desfaz; sobra só o garfo vazio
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
  const running = G.state === 'play' && !G.paused;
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
  if (running || G.state !== 'play') { updateBasePower(dt); updateFx(dt); SMOKE.update(dt); FIRE.update(dt); updateLights(dt); for (const a of animators) a(dt); }
  // sombra segue a câmera/jogador
  const center = (G.state === 'play' && player) ? player.pos : _a.set(0, region.baseH, 0);
  const tx = S.shadowRange * 2 / (+S.shadowRes || 2048);
  _c.set(Math.round(center.x / tx) * tx, center.y, Math.round(center.z / tx) * tx);
  _b.copy(_c).addScaledVector(sunDir, 600);
  sun.position.copy(_b); sun.target.position.copy(_c);
  sky.position.copy(camera.position);
  updateSky(dt); updateFlares(); updateShipStars();
  if (player && S.searchlight && G.state === 'play') {
    const v = player; const p = _c.copy(v.pos); p.y += v.def.cam.pivot + 1;
    spot.position.copy(p); spot.target.position.copy(G.aimPoint);
  } else if (S.searchlight) { spot.position.set(0, region.baseH + 30, 0); spot.target.position.set(Math.sin(menuAng * 3) * 80, region.baseH, Math.cos(menuAng * 3) * 80); }
  updateVehLightsFrame(dt); if (G.state === 'play') { turretStages(dt); updateRepairs(dt); } if (INF.units.length && G.state === 'play' && !G.paused) updateInfantry(dt);
  if (G.state === 'play' && !G.paused) updateVehDamage(dt);
  // sombras das luzes coloridas: uma luz atualizada por quadro (economiza 3/4 do custo)
  frameNo++; const cl = COLOR_LIGHTS[frameNo % COLOR_LIGHTS.length]; if (cl.castShadow) cl.shadow.needsUpdate = true;
  updateEngineSound();
  composer.render(dt);
  if (frameNo % 60 === 0 && safeLevel < 3 && clock.elapsedTime < 30) blackWatch(); // readPixels trava a GPU: só checa no começo
}

// ============================================================ início
buildWorld(REGIONS[0]);
applyGfx();
resize();
$('loading').remove();
frame();
function simStep(n, dt = 1 / 30) { for (let i = 0; i < n; i++) { updatePlayer(dt); for (const e of enemies.slice()) updateEnemy(e, e.slow ? dt * e.slow : dt); updateProjectiles(dt); updateCollisions(dt); updateMission(dt); updateCamera(dt); computeAim(dt); updateFx(dt); SMOKE.update(dt); FIRE.update(dt); updateLights(dt); } }
upgradeTextures();
if (/[?&]bot=1/.test(location.search)) G.bot = true;
window.__CH = { FIRE, JOBS, buyTech, fire, projectiles2: () => projectiles,  ECMD, EMEM, DIFF, damagePlayer, explode, projectiles, ENV, clearSightlines, AIM, setAiMode, aiShare, FLARES, buildFlares, starPass, applyGfx: () => applyGfx(), baseIntegrity: () => baseIntegrity(), simStep, setBot, BOT, heightAt: (x, z) => heightAt(x, z), get region() { return region; }, G, S, scene, SMOKE, FIRE, gtao, buildings, sfx, audioInit, AU, enemies, vehicles, startMission, edgeTurn, mouse, ENV, damageBuilding, hitEnv, sheets, splash, spawnEnemy, killEnemy, MISSIONS, ARCADE, explode, V3, camera, renderer, composer, debris, get player() { return player; } };
