# Assets — Contato Hostil

Todos os assets de terceiros são **CC0 (domínio público)**: não exigem atribuição, podem ser usados
comercialmente e modificados. Os procedurais foram gerados por script e também ficam em CC0.

| Pasta | Fonte | Licença |
|---|---|---|
| `sky/` | [Poly Haven](https://polyhaven.com/hdris) — HDRIs 2K (`*_puresky_2k.hdr`) | CC0 |
| `tex/` (materiais) | [ambientCG](https://ambientcg.com) — pacotes `*_2K-JPG.zip` | CC0 |
| `tex/damage_mask.jpg`, `tex/paper_edge.png` | gerados proceduralmente (Node, ruído fractal) | CC0 |

Tamanho total: `sky/` ≈ 0,42 MB · `tex/` ≈ 11,7 MB (orçamento 12 MB).

## Céus (`sky/`)

Convertidos de Radiance HDR → exposição → ACES Filmic (mesma curva do `ACESFilmicToneMapping` do
three.js) → gamma sRGB → JPG. São **LDR já tonemapeados, em sRGB**. A exposição foi escolhida
automaticamente para levar a mediana da luminância do céu (hemisfério superior) a ~0,30
(qwantani: 0,24). O disco do sol pode estourar (é proposital, < 0,06% dos pixels).
A metade de baixo de cada imagem é o "chão espelhado" típico dos HDRIs *puresky* — o terreno do jogo cobre isso.

| Arquivo | Resolução | Tamanho | Origem | Exposição |
|---|---|---|---|---|
| `kloofendal.jpg` | 2048×1024 | 120 KB | kloofendal_48d_partly_cloudy_puresky | 0,868 |
| `kloofendal_env.jpg` | 512×256 | 13 KB | (idem) | |
| `kloppenheim.jpg` | 2048×1024 | 94 KB | kloppenheim_06_puresky | 0,526 |
| `kloppenheim_env.jpg` | 512×256 | 9 KB | (idem) | |
| `qwantani.jpg` | 2048×1024 | 43 KB | qwantani_puresky | 2,434 |
| `qwantani_env.jpg` | 512×256 | 5 KB | (idem) | |
| `sunflowers.jpg` | 2048×1024 | 112 KB | sunflowers_puresky | 1,071 |
| `sunflowers_env.jpg` | 512×256 | 11 KB | (idem) | |

### Direção do sol e cores

Estimada pelo pixel mais brilhante do HDR (centróide do disco). Convenção do three.js para equiretangular
(`u = atan2(z, x)/2π + 0.5`, `v = asin(y)/π + 0.5`): **azimute = ângulo medido de +X em direção a +Z**,
elevação = ângulo acima do horizonte. `dir` é o vetor unitário que aponta **para** o sol
(válido com `scene.backgroundRotation` / `environmentRotation` zerados).

| Céu | Azimute | Elevação | `dir` (x, y, z) | Cor do sol | Cor média do horizonte (0–6°) | Cor média do céu |
|---|---|---|---|---|---|---|
| kloofendal | 34,3° | 47,9° | (0.5542, 0.7418, 0.3775) | `#fdffe8` | `#aeb2bd` | `#93a0bb` |
| kloppenheim | 38,7° | 7,4° | (0.7736, 0.1295, 0.6203) | `#ff9d44` | `#bab8b7` | `#96a8bf` |
| qwantani | 36,0° | 28,1° | (0.7140, 0.4705, 0.5186) | `#faffde` | `#d7dfe8` | `#879fca` |
| sunflowers | 36,2° | 43,0° | (0.5905, 0.6820, 0.4315) | `#ffc971` | `#c1c6c1` | `#99a6ae` |

Observações:
- **kloppenheim** é fim de tarde: sol baixo, parcialmente atrás de nuvens (pico HDR só ~14, contra
  ~13 000–21 000 nos outros) → use luz direcional fraca e alaranjada, ou ambiente dominante.
- A cor do sol é a média do disco normalizada; em sunflowers ela inclui borda de nuvem (mais quente que o real).
  Para luz do dia, `#fff4e0` é uma alternativa neutra.
- Use a cor do horizonte para `scene.fog` (`THREE.Fog`/`FogExp2`), assim a neblina casa com o céu.

## Texturas PBR (`tex/`)

Extraídas de Color, NormalGL (convenção OpenGL = a do three.js) e Roughness (+ AmbientOcclusion quando existe),
reduzidas com Lanczos. Color/Roughness: 1024² qualidade ~82. Normal: 1024², qualidade ~90, sem subamostragem de
croma (4:4:4). AO: **512²** (é de baixa frequência; reduzido para caber no orçamento). Metal063/064 não têm AO
(e seus pacotes têm Metalness, que não foi extraído: use `metalness: 1`).

| Material | color | normal | rough | ao (512²) |
|---|---|---|---|---|
| asphalt033 | 78 KB | 906 KB | 189 KB | 87 KB |
| concrete048 | 122 KB | 258 KB | 177 KB | 21 KB |
| concrete049 | 406 KB | 824 KB | 225 KB | 55 KB |
| grass004 | 340 KB | 1030 KB | 332 KB | 83 KB |
| grass005 | 286 KB | 831 KB | 332 KB | 96 KB |
| ground110 | 324 KB | 929 KB | 281 KB | 96 KB |
| ground111 | 339 KB | 690 KB | 273 KB | 46 KB |
| metal063 | 145 KB | 12 KB | 208 KB | — |
| metal064 | 78 KB | 14 KB | 309 KB | — |
| rock064 | 280 KB | 415 KB | 173 KB | 26 KB |

Nome dos arquivos: `tex/<material>_color.jpg`, `_normal.jpg`, `_rough.jpg`, `_ao.jpg`.

### Procedurais

| Arquivo | Formato | Tamanho | Uso |
|---|---|---|---|
| `damage_mask.jpg` | 512×512, tons de cinza, **tileável** | 41 KB | Dano em prédios. Branco = intacto, preto = queimado/rachado. Manchas de queimado (fBm), halo de fuligem, granulação e rachaduras ramificadas. Multiplique sobre a cor ou use como máscara (inverta) para misturar com um material carbonizado. |
| `paper_edge.png` | 256×256 RGBA | 64 KB | "Folhas de papel" de destroços: papel envelhecido com borda irregular tostada/carvão e brasa fina; alpha recortado na borda. |

## Uso no three.js r170

```js
import * as THREE from 'three';

const loader = new THREE.TextureLoader();
const maxAniso = renderer.capabilities.getMaxAnisotropy();

// ---------- Material PBR tileado ----------
function loadPBR(name, { repeat = 4, ao = true } = {}) {
  const set = (t, srgb) => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat, repeat);
    t.anisotropy = maxAniso;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; // só a cor é sRGB
    return t;
  };
  const base = `assets/tex/${name}`;
  return new THREE.MeshStandardMaterial({
    map:          set(loader.load(`${base}_color.jpg`), true),
    normalMap:    set(loader.load(`${base}_normal.jpg`), false), // NormalGL: sem inverter Y
    roughnessMap: set(loader.load(`${base}_rough.jpg`), false),
    aoMap:        ao ? set(loader.load(`${base}_ao.jpg`), false) : null, // aoMap usa o canal uv (r151+)
    roughness: 1,
    metalness: name.startsWith('metal') ? 1 : 0,
  });
}
const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), loadPBR('grass004', { repeat: 40 }));
ground.rotation.x = -Math.PI / 2;

// ---------- Céu: fundo + iluminação de ambiente ----------
renderer.toneMapping = THREE.ACESFilmicToneMapping; // afeta os objetos; o fundo sRGB já vem tonemapeado
renderer.outputColorSpace = THREE.SRGBColorSpace;

const SKIES = {
  kloofendal:  { dir: [0.5542, 0.7418, 0.3775], sun: 0xfdffe8, fog: 0xaeb2bd },
  kloppenheim: { dir: [0.7736, 0.1295, 0.6203], sun: 0xff9d44, fog: 0xbab8b7 },
  qwantani:    { dir: [0.7140, 0.4705, 0.5186], sun: 0xfaffde, fog: 0xd7dfe8 },
  sunflowers:  { dir: [0.5905, 0.6820, 0.4315], sun: 0xffc971, fog: 0xc1c6c1 },
};

const pmrem = new THREE.PMREMGenerator(renderer);
let envRT = null;

function setSky(name, sunLight) {
  const cfg = SKIES[name];

  // Fundo em alta (2048×1024)
  loader.load(`assets/sky/${name}.jpg`, (tex) => {
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.colorSpace = THREE.SRGBColorSpace; // r170 não aplica tone mapping a fundos sRGB
    scene.background = tex;
  });

  // Ambiente (iluminação/reflexos) a partir da versão 512×256
  loader.load(`assets/sky/${name}_env.jpg`, (tex) => {
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    envRT?.dispose();
    envRT = pmrem.fromEquirectangular(tex);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 1.0; // LDR: ajuste 0.6–1.5 a gosto
    tex.dispose();
  });

  // Sol alinhado com o céu
  const d = new THREE.Vector3(...cfg.dir);
  sunLight.position.copy(d).multiplyScalar(100); // DirectionalLight aponta da posição para o target
  sunLight.target.position.set(0, 0, 0);
  sunLight.color.set(cfg.sun);
  sunLight.intensity = name === 'kloppenheim' ? 1.2 : 3.0;
  scene.fog = new THREE.Fog(cfg.fog, 60, 400);
}

// Se girar o céu (scene.backgroundRotation / scene.environmentRotation, r162+),
// aplique a mesma rotação ao vetor do sol:
//   d.applyEuler(scene.backgroundRotation)
```

### Dano e papel

```js
// Prédio danificado: multiplica a cor pelo damage_mask (tileável)
const dmg = loader.load('assets/tex/damage_mask.jpg');
dmg.wrapS = dmg.wrapT = THREE.RepeatWrapping;
dmg.colorSpace = THREE.NoColorSpace;
// Ex.: via onBeforeCompile ou como lightMap/aoMap escurecendo (aoMap reaproveita o mesmo canal uv):
buildingMat.aoMap = dmg; buildingMat.aoMapIntensity = 1.0;

// Folhas de papel: plano com recorte por alpha
const paperTex = loader.load('assets/tex/paper_edge.png');
paperTex.colorSpace = THREE.SRGBColorSpace;
const paperMat = new THREE.MeshStandardMaterial({
  map: paperTex, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.9,
});
```

Observação: como os céus são LDR, o PMREM não carrega a energia real do sol — o brilho do sol vem da
`DirectionalLight`; o ambiente dá o tom/céu e os reflexos.

## Como foram gerados

Scripts (Node puro, sem dependências) ficaram no scratchpad da sessão
(`C:\Users\User\AppData\Local\Temp\claude\s\400837764329\scratchpad\scripts\`): `hdr2ppm.js` (leitor RGBE com RLE
novo e antigo, ACES, sRGB, estimativa do sol) e `procedural.js` (damage_mask + paper_edge). A pasta é temporária;
copie-os para o projeto se quiser regenerar no futuro. Conversão final com ffmpeg (`-q:v 2` céu, `-q:v 3/4` texturas).
