// Transcribed from регион1_гекс-карта_сетка.png. Labels sit at the TOP of each cell.
// The unlabelled nineteenth column is the eastern border, not a shifted row.
import { region, saveRegion, coordOffset } from './region.js';

const rows = {
  A: 'SEA GOR LUG LES LUG LUG LES LES LUG LUG LES LUG LUG LUG PUS PUS PUS SEA SEA',
  B: 'SEA SEA LUG LUG LUG LUG LUG LUG LUG LES LUG LUG LUG LUG LUG PUS PUS BER SEA',
  C: 'SEA GOR BER LES LUG LUG BOL BOL LUG LUG LUG LUG LES LES PUS PUS PUS BER SEA',
  D: 'SEA SEA SEA BER LES LES BOL BOL BOL VOD LUG LUG LUG LUG LUG PUS PUS LES BER',
  E: 'SEA SEA SEA LES LES LES BOL BOL VOD LUG LUG LES LES LUG LUG LUG LES LES SEA',
  F: 'SEA GOR BER LES LES LES LES GOR GOR GOR LUG GOR GOR LES LES LUG LUG CITY BER',
  G: 'BER BER LES LES LES GOR GOR SEA SEA BOL GOR GOR LED LED LES LES BER SEA SEA',
  H: 'SEA SEA GOR BER BER GOR GOR GOR GOR GOR BER GOR GOR LED LED BER BER GOR SEA',
};
export const ROAD = 'A3 B4 B5 B6 B7 B8 B9 C9 C10 D11 D12 D13 D14 E14 E15 E16 F17 F18'.split(' ');
export function regionOneCells() {
  const cells = {};
  for (const [row, line] of Object.entries(rows)) {
    const values = line.split(' ');
    if (values.length !== 19) throw new Error(`Invalid row ${row}`);
    values.forEach((landscape, n) => {
      const coord = `${row}${n + 1}`, road = ROAD.includes(coord);
      cells[coord] = { landscape, road, biome: landscape === 'SEA' || landscape === 'CITY' ? null : road ? 'DOR' : landscape,
        terrain: landscape === 'SEA' ? null : road ? 'road' : ['GOR', 'LED', 'BOL', 'VOD'].includes(landscape) ? 'heavy' : 'normal', unmapped: false };
    });
  }
  return cells;
}

export async function applyRegionOne() {
  if (!game.user.isGM) throw new Error('Только для ГМ.');
  const scene = canvas.scene;
  if (!canvas.ready || scene?.width !== 2066 || scene?.height !== 885 || !canvas.grid.isHexagonal || canvas.grid.columns)
    throw new Error('Откройте исходную карту региона 1 (2066 × 885, гексы по рядам).');
  const previous = region(scene), next = structuredClone(previous);
  const rect = canvas.dimensions.sceneRect;
  next.origin = canvas.grid.getOffset({ x: rect.x + 201, y: rect.y + 150 });
  // Abort before writing if the Foundry grid does not match the printed map.
  for (const [coord, x, y] of [['A3',395,150], ['G2',298,654], ['F18',1802,570], ['H11',1123,738]]) {
    const point = canvas.grid.getCenterPoint(coordOffset(coord, next.origin));
    if (Math.hypot(point.x - rect.x - x, point.y - rect.y - y) > 35)
      throw new Error(`Сетка не совпадает с картинкой в ${coord}. Разметка не изменена.`);
  }
  for (const [coord, cell] of Object.entries(regionOneCells())) next.cells[coord] = { ...next.cells[coord], ...cell };
  const token = scene.tokens.find(t => t.actorId === game.actors.party?.id);
  if (token) next.tokenId = token.id;
  if (!scene.getFlag('heart-of-fantasy', 'hexRegionBeforeImagePreset'))
    await scene.setFlag('heart-of-fantasy', 'hexRegionBeforeImagePreset', previous);
  await saveRegion(next, scene);
  await foundry.applications.api.DialogV2.wait({ window: { title: 'Разметка региона заполнена' },
    content: `<p>Сохранено 152 гекса, дорога — ${ROAD.length} гексов. Проверены деревня A3, высадка G2, город F18 и горумийцы H11.</p><p>Токен: ${token ? 'партия привязана' : 'нужно привязать вручную'}.</p><p>На дороге — дорожные события и лёгкая местность. Болота, горы, лёд и озеро — сложная; прочая суша — обычная. Море исключено из пешей разметки. Сюжетные привязки сохранены.</p>`,
    buttons: [{ action: 'ok', label: 'Готово' }], rejectClose: false });
}
