// Общее окно похода: игрокам — часы и позиция, ГМ — переходы и события.
// Время берётся из часов мира. Кнопки двигают время такта́ми и запускают «Новый день».
import { resetEventTables } from "./tables.js";
import { fatigueRemaining, checkFatigue, resetFatigue } from "./fatigue.js";
import { syncDay } from "./daily.js";
import { publishEvent } from "./publish.js";
import { ID } from "../../core/settings.js";
import { slotLabel, BIOMES } from "./data.js";
import { getState, resetState } from "./state.js";
import { region, cellData, tokenCoord, travelSpeed, travelMinutes, duration, TERRAIN, findJournal, storyKey } from "./region.js";
import { openEditor } from "./editor.js";
import { toggleHold, markStory, onNext } from "./panel.js";
import { exclusively, transition, research, undoTransition, canUndo, journeyBusy } from "./journey.js";

import { actionLocked, recoverJourneySync } from './sync.js';

const DAY_START = 6;   // с этого часа начинается первый такт
const TACT_HOURS = 3;  // 12 полезных часов = четыре такта по три часа
const PHASES = [
  { key: "НОЧ", from: 22, to: 6 },
  { key: "УТР", from: 6, to: 12 },
  { key: "ДЕН", from: 12, to: 18 },
  { key: "ВЕЧ", from: 18, to: 22 },
];

// Часы и минуты мира: сначала часы PF2e, потом календарь ядра, потом грубо из секунд.
export function now() {
  const wc = game.pf2e?.worldClock?.worldTime;
  if (Number.isFinite(wc?.hour)) return { hour: wc.hour, minute: wc.minute ?? 0, second: wc.second ?? 0 };
  const c = game.time.components ?? game.time.calendar?.timeToComponents?.(game.time.worldTime);
  if (Number.isFinite(c?.hour)) return { hour: c.hour, minute: c.minute ?? 0, second: c.second ?? 0 };
  const s = ((game.time.worldTime % 86400) + 86400) % 86400;
  return { hour: Math.floor(s / 3600), minute: Math.floor((s % 3600) / 60), second: s % 60 };
}

export function phaseOf(hour) {
  return PHASES.find((p) => (p.from < p.to ? hour >= p.from && hour < p.to : hour >= p.from || hour < p.to)).key;
}

// Номер такта 1–4 в рабочие часы, иначе null (лагерь или ночь).
export function tactOf(hour) {
  const t = Math.floor((hour - DAY_START) / TACT_HOURS) + 1;
  return t >= 1 && t <= 4 ? t : null;
}

const pad = (n) => String(n).padStart(2, "0");
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

export const advanceHours = (h) => game.time.advance(Math.round(h * 3600));

// До ближайших шести утра. Если сейчас ровно шесть — на сутки вперёд.
export function advanceToMorning() {
  const { hour, minute } = now();
  const mins = ((DAY_START * 60 - (hour * 60 + minute) + 1440) % 1440) || 1440;
  return game.time.advance(mins * 60 - (now().second ?? 0));
}

export function eventDue(st, hour) {
  if (!st.today || st.today.done || st.hold) return false;
  const starts = { УТР: 6, ДЕН: 12, ВЕЧ: 18, НОЧ: 22 };
  return st.today.day < st.day || hour >= starts[st.today.slot] || (hour < 6 && st.today.slot === "НОЧ");
}

export function bodyHtml() {
  const st = getState();
  const { hour, minute } = now();
  const phase = phaseOf(hour);
  const fatigueText = st.hold ? "" : fatigueRemaining(st) > 0 ? `до утомления ${duration(Math.ceil(fatigueRemaining(st) / 60))}` : "пора отдыхать";
  const t = st.today;
  const due = eventDue(st, hour);
  const data = region(), coord = tokenCoord(), cell = coord ? cellData(coord, data) : null, speed = travelSpeed(data);
  const confirmed = coord && st.current?.coord === coord && st.current?.sceneId === canvas.scene?.id;
  if (!game.user.isGM) return `<div class="hof-clock">
    <div class="hof-clock-top"><span class="hof-clock-day">День ${st.day}</span><span class="hof-clock-time">${pad(hour)}:${pad(minute)}</span></div>
    <div class="hof-clock-phase">${slotLabel(phase)}${fatigueText ? ` · ${fatigueText}` : ""}</div>
    <section class="hof-hex-position"><strong>${esc(st.current?.coord ?? "Положение ещё не подтверждено")}</strong>
    <p>Скорость отряда: ${speed.value === null ? "недоступна" : `${speed.value} футов`}</p></section>
    </div>`;
  let ev = "<i>не назначено</i>";
  if (t) {
    const state = t.done ? "сыграно" : st.hold ? "придержано" : due ? "СЕЙЧАС" : "ждёт";
    ev = `${slotLabel(t.slot)} — ${esc(t.label)} <span class="hof-clock-state">(${state})</span>`;
  }
  return `
    <div class="hof-clock${due ? " hof-clock-due" : ""}">
      <div class="hof-clock-top"><span class="hof-clock-day">День ${st.day}</span><span class="hof-clock-time">${pad(hour)}:${pad(minute)}</span></div>
      <div class="hof-clock-phase">${slotLabel(phase)} · ${fatigueText}</div>
      <section class="hof-hex-position"><strong>${coord ? `${coord} · ${confirmed ? "партия здесь" : "цель перехода"}` : "Токен партии не привязан или вне региона"}</strong>
        <div>${cell ? `${esc(BIOMES[cell.biome] ?? (cell.biome === null ? "без биомного события" : "биом не задан"))} · ${esc(TERRAIN[cell.terrain]?.name ?? "местность не задана")}` : "Откройте разметку карты"}</div>
        <p class="hof-help">${speed.value === null ? esc(speed.label) : `Скорость: ${speed.value} футов · ${esc(speed.label)}`}</p>
        <div class="hof-clock-buttons">${Object.entries(TERRAIN).map(([key, terrain]) => `<button type="button" data-action="travel" data-terrain="${key}" class="${cell?.terrain === key ? "hof-primary" : ""}" ${!coord || confirmed || st.hold || speed.value <= 0 ? "disabled" : ""}>Войти · ${terrain.name}<br>${duration(travelMinutes(key, speed.value))}</button>`).join("")}</div>
      </section>
      ${confirmed ? `<div class="hof-clock-buttons"><button data-action="research" ${st.hold || st.hexes[coord]?.researched ? "disabled" : ""}>${st.hexes[coord]?.researched ? "Гекс исследован" : "Исследовать · 3 ч"}</button></div>` : ""}
      ${confirmed && cell?.stories.length ? `<section><b>Сюжетные точки</b>${cell.stories.map(s => `<div class="hof-story-row"><button data-action="document" data-uuid="${esc(s.uuid || findJournal(s.id) || "")}">${esc(s.name)}</button><button data-action="story" data-key="${esc(storyKey(s))}">${st.stories[storyKey(s)] ? "✓ Сыграно" : "Отметить"}</button></div>`).join("")}</section>` : ""}
      ${st.lastEntry && confirmed && st.lastEntry.coord === coord ? `<details><summary>Ореол и события гекса</summary>${st.lastEntry.body.replace('<p class="hof-muted">Если условия из журнала подходят — разыграйте событие. Кнопка ниже нужна только для замены; это не сообщение об ошибке.</p>', "").replace(/<button\b[^>]*>[\s\S]*?<\/button>/g, "")}${st.lastEntry.biomeResult ? `<button data-action="next" data-scope="hex" data-table="${esc(st.lastEntry.biomeResult.tableId)}" data-result="${esc(st.lastEntry.biomeResult.resultId)}">Не подходит — заменить</button><button data-action="publish" data-scope="hex" data-table="${esc(st.lastEntry.biomeResult.tableId)}" data-result="${esc(st.lastEntry.biomeResult.resultId)}" ${st.lastEntry.biomeResult.publishedMessageId ? "disabled" : ""}>${st.lastEntry.biomeResult.publishedMessageId ? "Опубликовано" : "Разыграть событие"}</button>` : ""}</details>` : ""}
      ${!st.hold ? `<div class="hof-clock-event"><b>Событие дня:</b> ${ev}${t ? `<div class="hof-clock-buttons"><button data-action="document" data-uuid="${esc(t.uuid ?? "")}">Открыть текст</button><button data-action="publish" data-scope="day" ${t.publishedMessageId ? "disabled" : ""}>${t.publishedMessageId ? "Опубликовано" : "Разыграть событие"}</button><button data-action="played" ${t.done ? "disabled" : ""}>Сыграно</button></div>` : `<button data-action="dayevent">Назначить событие</button>`}</div>` : ""}
      <div class="hof-clock-buttons"><button data-action="adv" data-hours="2">+2 ч</button><button data-action="adv" data-hours="3">+3 ч</button><button data-action="adv" data-hours="6">+6 ч</button></div>
      <label class="hof-help"><input type="checkbox" name="dungeon" ${st.hold ? "checked" : ""}> В подземелье</label>
      <div class="hof-clock-buttons">
        <button type="button" data-action="newday" data-tooltip="Время до 06:00 и «Новый день»">Ночлег → новый день</button>
      </div>
      <details><summary>Карта, журнал и ручные действия</summary><div class="hof-clock-buttons"><button data-action="map">Разметить карту</button><button data-action="clearJournal">Очистить</button></div><div class="hof-clock-buttons"><button data-action="enter" title="Только события и отметка посещения, без изменения часов. Для обычного пути используйте «Войти».">События без времени</button><button data-action="undo" ${canUndo() ? "" : "disabled"}>Отменить переход</button></div>${actionLocked() ? '<p>Выполняется действие похода.</p><button data-action="recover">Восстановить прерванную очередь</button>' : ''}</details>
    </div>`;
}

let app = null;
let AppClass = null;

// Класс создаётся при первом открытии, а не при загрузке модуля: ошибка здесь не должна ронять остальные подсистемы.
function makeClass(api) {
  const { ApplicationV2 } = foundry.applications.api;
  return class HexClock extends ApplicationV2 {
    static DEFAULT_OPTIONS = {
      id: "hof-hex-clock",
      classes: ["hof-hex-clock"],
      window: { title: "Поход", icon: "fa-solid fa-mountain-sun", resizable: true },
      position: { width: 390, height: "auto" },
      actions: {
        recover: () => recoverJourneySync(),
        adv: (event, target) => exclusively(() => advanceHours(Number(target.dataset.hours))),
        enter: () => exclusively(() => api.enterHex()),
        played: () => exclusively(() => api.playToday()),
        clearJournal: () => exclusively(async () => {
          const confirmed = await foundry.applications.api.DialogV2.confirm({ window: { title: "Очистить поход" }, content: "<p>Сбросить день, посещения, сюжетные отметки, очередь, журнал и использованные записи таблиц событий?</p>", rejectClose: false });
          if (confirmed) { await resetEventTables(); await resetState(); ui.notifications.info("Поход очищен."); }
        }),
        map: () => openEditor(),
        travel: (_, target) => exclusively(() => transition(target.dataset.terrain)),
        research: () => exclusively(research),
        undo: () => exclusively(undoTransition),
        story: (_, target) => exclusively(() => markStory(target.dataset.key)),
        publish: (_, target) => exclusively(() => publishEvent({ data: target.dataset })),
        next: (_, target) => exclusively(() => onNext({ data: target.dataset })),
        document: async (_, target) => {
          if (!game.user.isGM) return;
          const doc = target.dataset.uuid ? await fromUuid(target.dataset.uuid) : null;
          if (!doc) return ui.notifications.warn("Журнал не найден.");
          if (doc.documentName === "JournalEntryPage") doc.parent.sheet.render(true, { pageId: doc.id }); else doc.sheet.render(true);
        },
        newday: () => exclusively(async () => { await advanceToMorning(); await resetFatigue(); }),
        dayevent: () => exclusively(() => syncDay(game.time.worldTime, now())),
      },
    };

    async _renderHTML() {
      const div = document.createElement("div");
      div.innerHTML = await foundry.applications.ux.TextEditor.implementation.enrichHTML(bodyHtml(), { secrets: game.user.isGM });
      return div;
    }

    _replaceHTML(result, content) {
      content.replaceChildren(result);
      content.querySelector('[name="dungeon"]')?.addEventListener('change', event => {
        const checked = event.currentTarget.checked;
        exclusively(async () => { await toggleHold(checked); if (!checked) await syncDay(game.time.worldTime, now()); });
      });
    }
  };
}

export function openClock(api) {
  AppClass ??= makeClass(api);
  app ??= new AppClass();
  return app.render({ force: true });
}

let refreshTimer;
const refresh = () => {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => { if (app?.rendered) app.render(); }, 80);
};

// Вызывается один раз при старте подсистемы.
export function startClock(api, autoOpen) {
  let lastDue = false;
  let dayTimer;
  const scheduleDay = () => {
    if (game.user !== game.users.activeGM) return;
    clearTimeout(dayTimer);
    dayTimer = setTimeout(async () => {
      if (journeyBusy() || actionLocked()) { scheduleDay(); return; }
      await exclusively(async () => { await checkFatigue(); await syncDay(game.time.worldTime, now()); });
    }, 300);
  };
  scheduleDay();
  Hooks.on("updateWorldTime", () => {
    scheduleDay();
    if (!game.user.isGM) { refresh(); return; }
    const phase = phaseOf(now().hour);
    const st = getState();
    const t = st.today;
    const due = eventDue(st, now().hour);
    if (due && !lastDue && game.user === game.users.activeGM) {
      ui.notifications.info(`Поход: наступил ${slotLabel(phase)} — время события дня: ${t.label}.`, { permanent: false });
    }
    lastDue = due;
    refresh();
  });
  Hooks.on(`${ID}.hexState`, refresh);
  for (const hook of ["updateToken", "refreshToken", "updateActor", "updateScene", "canvasReady", "updateSetting"]) Hooks.on(hook, refresh);
  if (autoOpen && game.user.isGM) {
    try {
      openClock(api);
    } catch (err) {
      console.error(`${ID} | окно похода не открылось`, err);
    }
  }
}
