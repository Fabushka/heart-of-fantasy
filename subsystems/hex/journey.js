import { ID } from "../../core/settings.js";
import { getState, saveState, logLine } from "./state.js";
import { enterHex } from "./panel.js";
import { region, cellData, tokenCoord, adjacent, travelSpeed, travelMinutes, duration, esc } from "./region.js";
import { synchronized } from './sync.js';

let busy = false;
export const journeyBusy = () => busy;
let undo = null;
export async function exclusively(action) {
  if (!game.user.isGM || busy) return false;
  busy = true;
  const sceneId = canvas.scene?.id;
  try { return await synchronized(() => {
    if (canvas.scene?.id !== sceneId) {
      ui.notifications.warn('Сцена изменилась за время ожидания очереди. Повторите действие.');
      return false;
    }
    return action();
  }); }
  catch (error) { console.error(`${ID} | поход`, error); ui.notifications.error(error.message); return false; }
  finally { busy = false; Hooks.callAll(`${ID}.hexState`); }
}
const drawnState = () => game.tables.contents.map(t => ({ id: t.id, results: t.results.contents.map(r => ({ _id: r.id, drawn: r.drawn })) }));
const stamp = () => JSON.stringify({ state: getState(), time: game.time.worldTime, drawn: drawnState() });
export function canUndo() { return !!undo && undo.after === stamp(); }

async function restore(previous) {
  for (const table of previous.drawn) {
    const doc = game.tables.get(table.id);
    const updates = table.results.filter(r => doc?.results.get(r._id) && doc.results.get(r._id).drawn !== r.drawn);
    if (updates.length) await doc.updateEmbeddedDocuments("TableResult", updates);
  }
  const delta = previous.time - game.time.worldTime;
  if (delta) await game.time.advance(delta);
  await saveState(previous.state);
}

export async function transition(terrain) {
  const data = region(), coord = tokenCoord(), sceneId = canvas.scene?.id, current = getState().current;
  if (getState().hold) return ui.notifications.warn("Партия в подземелье. Снимите галочку «В подземелье».");
  if (!coord) return ui.notifications.warn("Укажите A1 и токен партии в разметке карты. Токен должен быть в пределах региона.");
  const cell = cellData(coord, data);
  if (cell.biome === undefined) return ui.notifications.warn("У этого гекса не задан биом. Откройте разметку карты.");
  if (current?.sceneId === sceneId && current.coord === coord) return ui.notifications.info("Этот вход уже учтён. Переместите токен в соседний гекс.");
  const initial = !current || current.sceneId !== sceneId;
  let minutes = travelMinutes(terrain, travelSpeed(data).value);
  if (minutes === null) return ui.notifications.warn(travelSpeed().value === null ? "Скорость путешествия партии PF2e ещё недоступна." : "Скорость отряда равна нулю: переход невозможен.");
  if (initial || !adjacent(current.coord, coord, data)) {
    const accepted = await foundry.applications.api.DialogV2.confirm({ window: { title: initial ? "Начальная позиция" : "Гекс не соседний" }, content: `<p>${initial ? "Зафиксировать начальную позицию" : "Перемещение не является соседним переходом. Зафиксировать позицию без затрат времени"}: <b>${esc(coord)}</b>?</p><p>Будут показаны события места. Для обычного пути перемещайте токен по соседним гексам.</p>`, rejectClose: false });
    if (!accepted) return false;
    minutes = 0;
  }
  if (tokenCoord() !== coord || canvas.scene?.id !== sceneId) return ui.notifications.warn("Положение токена изменилось. Повторите переход.");
  const before = { state: getState(), time: game.time.worldTime, drawn: drawnState(), sceneId, tokenId: data.tokenId };
  try {
    const success = await enterHex({ coord, biome: cell.biome === null ? "none" : cell.biome, force: false });
    if (!success) return false;
    if (minutes) await game.time.advance(minutes * 60);
    const st = getState();
    logLine(st, `${initial ? "Начальная позиция" : "Переход"} → ${coord}: ${duration(minutes) || "без затрат времени"}.`);
    await saveState(st);
  } catch (error) {
    await restore(before);
    throw error;
  }
  undo = { ...before, after: stamp() };
  return true;
}
export async function undoTransition() {
  if (!canUndo()) return ui.notifications.warn("После перехода уже были другие действия. Отмена недоступна.");
  const previous = undo;
  await restore(previous);
  undo = null;
  ui.notifications.info("Переход отменён: время и события восстановлены. Положение токена не менялось; можно повторить переход.");
}
export async function research() {
  const st = getState(), current = st.current;
  if (st.hold) return ui.notifications.warn("Партия в подземелье. Снимите галочку «В подземелье».");
  if (!current || current.sceneId !== canvas.scene?.id || tokenCoord() !== current.coord) return ui.notifications.warn("Сначала подтвердите вход в текущий гекс.");
  if (!st.hexes[current.coord]) return ui.notifications.warn("Нет записи о посещении гекса. Подтвердите вход заново.");
  if (st.hexes[current.coord]?.researched) return ui.notifications.info("Гекс уже исследован.");
  await game.time.advance(3 * 3600);
  const latest = getState();
  if (!latest.hexes[current.coord] || latest.current?.sceneId !== current.sceneId || latest.current?.coord !== current.coord) {
    ui.notifications.warn("Состояние похода изменилось во время исследования. Время прошло, но гекс не отмечен исследованным.");
    return false;
  }
  latest.hexes[current.coord].researched = true;
  logLine(latest, `${current.coord}: исследование, 3 часа.`);
  await saveState(latest);
}
