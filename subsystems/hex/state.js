// Состояние похода: день, очередь внеочередных, событие дня, посещённые гексы, лента.
// Хранится в настройке мира (не в таблицах и не в журналах): это данные кампании, а не контент.
// Журнал «Журнал похода» — читаемая копия, модуль переписывает его после каждого действия.
import { ID } from "../../core/settings.js";
import { BIOMES, QUEUE, slotLabel } from "./data.js";

const KEY = "hexState";
const EMPTY = () => ({ day: 0, queueIndex: 0, hold: false, today: null, current: null, stories: {}, hexes: {}, log: [] });
let journalWrite = Promise.resolve();

export function registerHexState() {
  game.settings.register(ID, KEY, { scope: "world", config: false, type: Object, default: EMPTY() });
}

export const getState = () => foundry.utils.mergeObject(EMPTY(), foundry.utils.deepClone(game.settings.get(ID, KEY) ?? {}));

export async function saveState(st, { createJournal = true } = {}) {
  await game.settings.set(ID, KEY, st);
  Hooks.callAll(`${ID}.hexState`, st);
  await syncJournal({ create: createJournal });
}

// Не создаём пустой журнал заново, если ГМ уже удалил его.
export const resetState = () => saveState(EMPTY(), { createJournal: false });

export async function clearJournal() {
  if (!game.user.isGM) return false;
  const st = getState();
  st.log = [];
  for (const hex of Object.values(st.hexes)) hex.events = [];
  await saveState(st, { createJournal: false });
  return true;
}

export function syncJournal({ create = true } = {}) {
  if (!game.user.isGM) return Promise.resolve(false);
  // Пишет ГМ, выполнивший действие: saveState не является сетевым хуком.
  // Очередь не даёт медленной старой записи затереть последующий сброс.
  journalWrite = journalWrite.then(() => writeJournal(getState(), { create })).then(() => true).catch((err) => {
    console.warn(`${ID} | журнал похода не обновился`, err);
    ui.notifications.warn("Поход сохранён, но журнал не обновился. Следующее действие повторит обновление.");
    return false;
  });
  return journalWrite;
}

export function logLine(st, text) {
  st.log.push({ day: st.day, text });
}

export const nextQueued = (st) => QUEUE[st.queueIndex] ?? null;

// Первые четыре дня внеочередное идёт каждый день, дальше через день, пока очередь не кончится.
export const queueDue = (st) => !!nextQueued(st) && (st.day <= 4 || (st.day - 4) % 2 === 0);

export function todayText(st) {
  const t = st.today;
  if (!t) return "не назначено";
  const state = t.done ? "сыграно" : st.hold ? "придержано" : "ждёт";
  return `${slotLabel(t.slot)} — ${t.label} (${state})`;
}

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

function journalHtml(st) {
  const days = new Map();
  for (const l of st.log) {
    if (!days.has(l.day)) days.set(l.day, []);
    days.get(l.day).push(l.text);
  }
  let html = `<p><em>Ведётся пультом гекс-исследования. Править руками бесполезно: страница переписывается после каждого действия.</em></p>`;
  html += `<p><strong>День ${st.day}.</strong> Событие дня: ${esc(todayText(st))}. Следующее внеочередное: ${esc(nextQueued(st)?.id ?? "очередь пуста")}.</p>`;
  html += `<h2>Гексы</h2>`;
  const hexes = Object.entries(st.hexes).sort((a, b) => a[1].day - b[1].day);
  if (!hexes.length) html += `<p>Пока ни одного.</p>`;
  else {
    html += `<table><tr><th>Гекс</th><th>Биом</th><th>День</th><th>Входов</th><th>Что было</th></tr>`;
    for (const [coord, h] of hexes) {
      html += `<tr><td>${esc(coord)}${h.researched ? " · исследован" : ""}</td><td>${esc(BIOMES[h.biome] ?? "—")}</td><td>${h.day}</td><td>${h.visits}</td><td>${(h.events ?? []).map(esc).join("<br>")}</td></tr>`;
    }
    html += `</table>`;
  }
  html += `<h2>По дням</h2>`;
  for (const [day, lines] of [...days.entries()].sort((a, b) => b[0] - a[0])) {
    html += `<h3>День ${day}</h3><ul>${lines.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>`;
  }
  return html;
}

async function writeJournal(st, { create }) {
  const entries = game.journal.filter((j) => j.getFlag(ID, "hexLog"));
  const content = journalHtml(st);
  const pageData = () => ({ name: "Глава 2", type: "text", flags: { [ID]: { hexLog: true } }, text: { content, format: 1 } });
  if (!entries.length) {
    if (!create) return;
    await getDocumentClass("JournalEntry").create({
      name: "Журнал похода",
      flags: { [ID]: { hexLog: true } },
      pages: [pageData()],
    });
    return;
  }
  for (const entry of entries) {
    // Учитываем старые журналы без флага страницы и перестановку страниц ГМ.
    const pages = entry.pages.contents.filter((p) => p.type === "text" && (p.getFlag(ID, "hexLog") || p.name === "Глава 2"));
    if (pages.length) {
      for (const page of pages) await page.update({ "text.content": content, "text.format": 1, [`flags.${ID}.hexLog`]: true });
    } else await entry.createEmbeddedDocuments("JournalEntryPage", [pageData()]);
  }
}
