# Modelos 3D externos — Contato Hostil

Coloque aqui arquivos **.glb** (glTF binário). Se um arquivo existir, o jogo usa; se não existir, segue sem ele (ou com o modelo procedural).

## Infantaria (técnicos: reparo, hackear, programar — nunca combatem)
- Arquivo: `infantaria.glb` — **personagem pronto, com esqueleto e animações** (a IA não cria esqueleto).
- Animações procuradas pelo nome (contém): `idle`/`stand`, `walk`/`run`, `work`/`interact`/`repair`/`use`.
- Altura: qualquer; o jogo escala para ~1,80 m. Frente do personagem olhando para +Z.
- Precisa também de `lib/addons/loaders/GLTFLoader.js` e `lib/addons/utils/SkeletonUtils.js` (three r170).
- Fontes gratuitas (CC0/livres, sem conta paga): Quaternius (Ultimate Animated Characters / Modular Soldier),
  Kenney (Animated Characters), Mixamo (personagem + animações, exportar FBX → converter para GLB no Blender).

## Veículos e construções (futuro)
Mesmo esquema: `<slot>.glb` com escala em metros, frente em +Z, e objetos vazios com nomes de encaixe:
`muzzle_0`, `muzzle_1` (bocas de tiro), `light_0`… (faróis/holofote), `engine_0`… (motores).
Slots planejados: `torreta`, `tanque`, `heli`, `aerodeslizador`, `caca`, `disco`, `carro_deslizante`, `bigfoot`,
`hangar`, `centro_comando`, `radar`, `combustivel`, `municao`, `gerador`.
