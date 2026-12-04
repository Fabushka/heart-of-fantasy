// Работа с RollTable: найти по префиксу имени, вытянуть результат без возврата, взять следующий по номеру.
// Тянем сами, а не через table.draw(): так бросок не попадает в чат и не зависит от версии ядра.

import { BIOME_ALIASES, BIOMES, BIOME_TYPES, DAY_SLOTS, DAY_TYPES } from "./data.js";

export async function resetEventTables() {
  if (!game.user.isGM) return;
  const prefixes = [
    ...Object.keys(BIOMES).flatMap(b => BIOME_TYPES.map(t => `${b}-${t.letter}`)),
    ...DAY_SLOTS.flatMap(s => DAY_TYPES.map(t => `${s.key}-${t.letter}`)),
  ];
  const tables = new Map(prefixes.map(p => findTable(p)).filter(Boolean).map(t => [t.id, t]));
  for (const table of tables.values()) {
    const updates = [...table.results].filter(r => r.drawn).map(r => ({ _id: r.id, drawn: false }));
    if (updates.length) await table.updateEmbeddedDocuments('TableResult', updates);
  }
}

const rnd = (n) => Math.floor((CONFIG.Dice?.randomUniform?.() ?? Math.random()) * n);
export const d = (faces) => rnd(faces) + 1;

// «LES-Б · Лес и джунгли, бой» находится по «LES-Б»; кириллическое «ЛЕС-Б» — тоже.
function prefixes(prefix) {
  const [key, letter] = prefix.toUpperCase().split("-");
  return [key, ...(BIOME_ALIASES[key] ?? [])].map((k) => `${k}-${letter}`);
}

export function findTable(prefix) {
  const list = prefixes(prefix);
  return game.tables.find((t) => {
    const n = t.name.trim().toUpperCase();
    return list.some((p) => n === p || n.startsWith(`${p} `) || n.startsWith(`${p}·`));
  }) ?? null;
}

const lo = (r) => r.range?.[0] ?? 0;
const sorted = (table) => [...table.results].sort((a, b) => lo(a) - lo(b));

// Имя и ссылка результата: V14 (name, documentUuid) и V13 (text, documentCollection + documentId).
export function describe(result) {
  const name = result.name || result.text || "без названия";
  let uuid = result.documentUuid ?? null;
  if (!uuid && result.documentCollection && result.documentId) uuid = `${result.documentCollection}.${result.documentId}`;
  const desc = result.description || "";
  return { name, uuid, desc };
}

const mark = (table, id, drawn) => table.updateEmbeddedDocuments("TableResult", [{ _id: id, drawn }]);

// Без повторов до конца колоды. Затем новый круг только этой таблицы.
export async function drawFrom(table) {
  const all = sorted(table);
  if (!all.length) return null;
  let free = all.filter((r) => !r.drawn);
  if (!free.length) {
    await table.updateEmbeddedDocuments("TableResult", all.map(r => ({ _id: r.id, drawn: false })));
    free = all;
  }
  const result = free[rnd(free.length)];
  await mark(table, result.id, true);
  return result;
}

// Условие записи не выполнено: возвращаем её в таблицу и берём следующую по номеру, с переходом через край.
export async function nextByNumber(table, resultId) {
  const all = sorted(table);
  const i = all.findIndex((r) => r.id === resultId);
  if (i < 0) return null;
  for (let step = 1; step < all.length; step++) {
    const cand = all[(i + step) % all.length];
    if (cand.drawn) continue;
    await mark(table, resultId, false);
    await mark(table, cand.id, true);
    return cand;
  }
  return null;
}

export const freeCount = (table) => table.results.filter((r) => !r.drawn).length;
