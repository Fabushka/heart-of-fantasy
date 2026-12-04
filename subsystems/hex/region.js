import { ID } from "../../core/settings.js";
import { BIOMES, STORY, AUREOLES, normCoord } from "./data.js";

export const TERRAIN = { road: { name: "Лёгкая", hours: 2 }, normal: { name: "Обычная", hours: 3 }, heavy: { name: "Сложная", hours: 6 } };
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const coords = () => Array.from({ length: 152 }, (_, n) => `${String.fromCharCode(65 + Math.floor(n / 19))}${n % 19 + 1}`);
export const region = (scene = globalThis.canvas?.scene) => structuredClone(scene?.getFlag(ID, "hexRegion") ?? { version: 1, origin: null, tokenId: null, cells: {} });
export function cellData(coord, data = region()) {
  const saved = data.cells?.[coord] ?? {};
  return { biome: STORY[coord]?.[0]?.biome, terrain: null, stories: STORY[coord] ?? [],
    auras: AUREOLES.filter(a => a.ring.includes(coord)).map(a => a.id), ...saved, ...(saved.unmapped ? { biome: undefined } : {}) };
}
export function offsetCoord(offset, origin) {
  if (!origin || !offset) return null;
  const row = offset.i - origin.i, col = offset.j - origin.j;
  return row >= 0 && row < 8 && col >= 0 && col < 19 ? `${String.fromCharCode(65 + row)}${col + 1}` : null;
}
export function coordOffset(coord, origin) {
  const c = normCoord(coord);
  return c && origin ? { i: origin.i + c.charCodeAt(0) - 65, j: origin.j + Number(c.slice(1)) - 1 } : null;
}
export function tokenCoord(scene = globalThis.canvas?.scene, data = region(scene)) {
  if (!globalThis.canvas?.ready || !data.origin || !data.tokenId || scene?.id !== globalThis.canvas?.scene?.id) return null;
  const token = canvas.tokens?.get(data.tokenId);
  return token ? offsetCoord(canvas.grid.getOffset(token.center), data.origin) : null;
}
export function adjacent(a, b, data = region()) {
  const first = coordOffset(a, data.origin), second = coordOffset(b, data.origin);
  return !!(first && second && canvas.grid.testAdjacency(first, second));
}
export function travelSpeed() {
  const actor = game.actors.party;
  // PF2e 8.7 moved the same party-sheet travel value into movement.speeds.
  const speed = actor?.system?.movement?.speeds?.travel?.value ?? actor?.system?.attributes?.speed?.total;
  if (actor?.type === "party" && Number.isFinite(speed) && speed >= 0) return { value: speed, label: actor.name, actor };
  return { value: null, label: "Ожидаю скорость путешествия партии PF2e", actor: null };
}
export function travelMinutes(terrain, speed) {
  if (!TERRAIN[terrain] || !Number.isFinite(speed) || speed <= 0) return null;
  return Math.max(1, Math.round(TERRAIN[terrain].hours * 60 * 25 / speed));
}
export const duration = minutes => minutes === null ? "нет движения" : `${Math.floor(minutes / 60) ? `${Math.floor(minutes / 60)} ч ` : ""}${minutes % 60 ? `${minutes % 60} мин` : ""}`.trim();
export function findJournal(code) {
  if (!code) return null;
  const matches = name => name.toUpperCase().startsWith(code.toUpperCase()) && !/[\dА-ЯA-Z]/i.test(name.slice(code.length, code.length + 1));
  for (const j of game.journal) {
    if (matches(j.name)) return j.uuid;
    const page = j.pages.find(p => matches(p.name));
    if (page) return page.uuid;
  }
  return null;
}
export const storyKey = story => story.id || story.uuid;
export function validateRegion(value) {
  if (!value || value.version !== 1 || !value.cells || typeof value.cells !== "object" || Array.isArray(value.cells)) throw new Error("Неверный файл разметки.");
  if (value.origin !== null && (!Number.isInteger(value.origin?.i) || !Number.isInteger(value.origin?.j))) throw new Error("Неверная привязка A1.");
  for (const [coord, cell] of Object.entries(value.cells)) {
    if (!normCoord(coord) || normCoord(coord) !== coord || !cell || typeof cell !== "object") throw new Error("Неверная координата.");
    if (cell.biome !== undefined && cell.biome !== null && !BIOMES[cell.biome]) throw new Error(`Неизвестный биом ${coord}.`);
    if (cell.terrain !== undefined && cell.terrain !== null && !TERRAIN[cell.terrain]) throw new Error(`Неизвестная местность ${coord}.`);
    if (cell.stories !== undefined && (!Array.isArray(cell.stories) || cell.stories.some(s => !s || typeof s.name !== "string" || !(typeof s.id === "string" || typeof s.uuid === "string")))) throw new Error(`Неверные сюжетные точки ${coord}.`);
    if (cell.auras !== undefined && (!Array.isArray(cell.auras) || cell.auras.some(id => !AUREOLES.some(a => a.id === id)))) throw new Error(`Неверные ореолы ${coord}.`);
  }
  const cleaned = structuredClone(value);
  delete cleaned.partyId; delete cleaned.speed;
  return cleaned;
}
export async function saveRegion(data, scene = canvas.scene) {
  if (!game.user.isGM) throw new Error("Разметка доступна только ГМ.");
  const next = validateRegion(data), previous = region(scene);
  // Foundry merges flag objects recursively; explicit deletions make import and undo replace removed cells too.
  for (const key of Object.keys(previous.cells ?? {})) if (!(key in next.cells)) next.cells[`-=${key}`] = null;
  for (const [coord, cell] of Object.entries(next.cells)) {
    if (coord.startsWith("-=")) continue;
    for (const key of Object.keys(previous.cells?.[coord] ?? {})) if (!(key in cell)) cell[`-=${key}`] = null;
  }
  for (const key of ["partyId", "speed"]) if (key in previous) next[`-=${key}`] = null;
  await scene.setFlag(ID, "hexRegion", next);
  Hooks.callAll(`${ID}.hexState`);
}
