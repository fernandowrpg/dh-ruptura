// Temas de dados do Dice So Nice: um por andar da Esfera dos Mistérios.
// Cada tema usa a cor do andar e põe o sigilo do boss na face mais alta
// de cada dado. Andares sem sigilo forjado ainda ficam com o número.

import FLOORS from '../themes/sombria/floors.mjs';

/** Runa de cada andar, recolorida e engrossada para ler no dado (assets/dice). */
const SIGIL_FLOORS = ['ossario', 'teia', 'cofre', 'galeria', 'tabuleiro'];

const DICE = {
  d4: ['1', '2', '3', '4'],
  d6: ['1', '2', '3', '4', '5', '6'],
  d8: ['1', '2', '3', '4', '5', '6', '7', '8'],
  d10: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
  d12: Array.from({ length: 12 }, (_, i) => String(i + 1)),
  d20: Array.from({ length: 20 }, (_, i) => String(i + 1))
};

function darken(hex, factor) {
  const n = parseInt(hex.slice(1), 16);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(v * factor));
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

export function registerDiceThemes(dice3d) {
  for (const floor of FLOORS) {
    const id = `ruptura-${floor.id}`;
    const name = `${game.i18n.localize(floor.label)}`;
    dice3d.addColorset({
      name: id,
      description: name,
      category: 'A Ruptura',
      foreground: floor.color,
      background: darken(floor.color, 0.18),
      outline: '#000000',
      edge: darken(floor.color, 0.45),
      texture: 'none',
      material: 'metal'
    }, 'default');
    dice3d.addSystem({ id, name, group: 'A Ruptura' }, 'default');
    const sigil = SIGIL_FLOORS.includes(floor.id)
      ? `modules/dh-ruptura/assets/dice/${floor.id}.png`
      : null;
    for (const [type, labels] of Object.entries(DICE)) {
      const faces = [...labels];
      if (sigil) faces[faces.length - 1] = sigil;
      dice3d.addDicePreset({ type, labels: faces, system: id, colorset: id });
    }
  }
  // O Dice So Nice só carrega as texturas dos temas escolhidos por alguém
  // nas configurações. Sem isso, um dado com aparência definida pela rolagem
  // (macro, outro módulo) desenha o caminho da imagem como texto.
  for (const [id, system] of dice3d.DiceFactory.systems) {
    if (!id.startsWith('ruptura-')) continue;
    for (const preset of system.dice.values()) preset.loadTextures();
  }
}

export function registerDiceHooks() {
  Hooks.once('diceSoNiceReady', registerDiceThemes);
}
