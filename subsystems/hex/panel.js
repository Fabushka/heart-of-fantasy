// Пульт гекс-исследования: «Новый день», «Вошли в гекс», событие дня, статус таблиц.
// Всё, что пульт сообщает, уходит шёпотом ГМ. Игрокам он не пишет ничего.
import { gmIds } from "../../core/pf2e.js";
import { registerChatAction } from "../../core/chat.js";
import {
  BIOMES, BIOME_TYPES, DAY_SLOTS, DAY_TYPES, QUEUE,
  normCoord, slotLabel,
} from "./data.js";
import { d, findTable, describe, drawFrom, nextByNumber, freeCount } from "./tables.js";
import { getState, saveState, logLine, nextQueued, queueDue, todayText } from "./state.js";
import { cellData, tokenCoord, findJournal, storyKey } from "./region.js";
import { AUREOLES } from "./data.js";
import { pauseFatigue } from "./fatigue.js";
import { publishEvent } from "./publish.js";

const DialogV2 = () => foundry.applications.api.DialogV2;
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const link = (uuid, label) => (uuid ? `@UUID[${uuid}]{${label}}` : `<b>${esc(label)}</b>`);

async function card(title, kicker, body) {
  const html = `<div class="hof-card hof-hex"><header><div><span class="hof-kicker">${esc(kicker)}</span><h3>${esc(title)}</h3></div></header>${body}</div>`;
  const content = (await game.pf2e?.TextEditor?.enrichHTML?.(html)) ?? html;
  return ChatMessage.create({ content, whisper: gmIds(), speaker: { alias: "Пульт" } });
}

const select = (name, options, value) =>
  `<select name="${name}">${options.map(([v, l]) => `<option value="${v}"${v === value ? " selected" : ""}>${l}</option>`).join("")}</select>`;

async function ask(title, content, read) {
  return DialogV2().wait({
    window: { title },
    content,
    buttons: [
      { action: "ok", label: "Выполнить", icon: "fa-solid fa-check", default: true, callback: (event, button) => read(button.form.elements) },
      { action: "cancel", label: "Отмена" },
    ],
    rejectClose: false,
  });
}

const choose = (title, content, buttons) =>
  DialogV2().wait({ window: { title }, content, buttons: buttons.map(([action, label], i) => ({ action, label, default: i === 0 })), rejectClose: false });

// Запись журнала с кодом в названии («ВНЕ-03 …», «Г-17 …»): сам журнал или его страница.
const findDoc = findJournal;

// Кнопка под вытянутой записью: условие не выполнено — следующая по номеру.
const nextButton = (tableId, resultId, scope) =>
  `<p><button type="button" class="hof-button" data-hof-action="hex-next" data-gm-only data-table="${tableId}" data-result="${resultId}" data-scope="${scope}" title="Решение мастера: вернуть эту запись в таблицу и взять следующую неиспользованную по номеру.">Не подходит — заменить</button><button type="button" class="hof-button" data-hof-action="hex-publish" data-gm-only data-table="${tableId}" data-result="${resultId}" data-scope="${scope}">Разыграть событие</button></p>`;

function resultBody(result, table, scope) {
  const r = describe(result);
  return `<p>${link(r.uuid, r.name)}</p>${r.desc}${r.uuid ? "" : `<p><i>Запись не привязана к журналу.</i></p>`}` +
    `<p class="hof-muted">Таблица «${esc(table.name)}», осталось ${freeCount(table)}.</p>` + nextButton(table.id, result.id, scope);
}

// ---------- Новый день ----------

async function rollDayEvent(st) {
  const slot = DAY_SLOTS[d(4) - 1];
  const type = DAY_TYPES[d(4) - 1];
  const prefix = `${slot.key}-${type.letter}`;
  const table = findTable(prefix);
  const head = `${slot.label}, ${type.label}`;
  if (!table) {
    const n = d(slot.die);
    st.today = { day: st.day, kind: "day", slot: slot.key, label: `${prefix}${n} (${type.label})`, done: false };
    logLine(st, `Событие дня: ${head} — ${prefix}${n}, таблицы нет, бросок d${slot.die}.`);
    await card(`День ${st.day}`, "событие дня", `<p><b>${head}</b> — запись <b>${prefix}${n}</b>.</p><p><i>Таблицы «${prefix}» в мире нет, номер брошен кубиком d${slot.die}. Проверь по списку, не выпадала ли она раньше.</i></p>`);
    return;
  }
  const result = await drawFrom(table);
  if (!result) {
    st.today = { day: st.day, kind: "day", slot: slot.key, label: `${prefix}: таблица исчерпана`, done: false };
    logLine(st, `Событие дня: ${head} — таблица ${prefix} исчерпана.`);
    await card(`День ${st.day}`, "событие дня", `<p><b>${head}</b>, но в таблице «${esc(table.name)}» не осталось записей. Выбери событие рукой или сбрось таблицу.</p>`);
    return;
  }
  const r = describe(result);
  st.today = { day: st.day, kind: "day", slot: slot.key, label: r.name, uuid: r.uuid, tableId: table.id, resultId: result.id, done: false };
  logLine(st, `Событие дня: ${head} — ${r.name}.`);
  await card(`День ${st.day}`, `событие дня · ${head}`, resultBody(result, table, "day"));
}

export async function newDay({ days = 1, automatic = false, clockStart } = {}) {
  if (!game.user.isGM) return false;
  const st = getState();
  if (st.hold) {
    st.day += days;
    if (Number.isFinite(clockStart)) st.clockDayStart = clockStart;
    logLine(st, "Новый день в подземелье: события не бросаются, очередь сохранена.");
    await saveState(st);
    return true;
  }
  if (Number.isFinite(clockStart)) st.clockDayStart = clockStart;
  const prev = st.today;
  if (prev && !prev.done && (automatic || prev.kind === "day")) {
    const what = prev.kind === "vne" && automatic ? "carry" : await choose("Вчерашнее событие не сыграно",
      `<p>День ${st.day}: <b>${esc(todayText(st))}</b>.</p><p>Перенести его на новый день или сбросить?</p>`,
      [["carry", "Перенести"], ["drop", "Сбросить"], ["cancel", "Отмена"]]);
    if (!what || what === "cancel") return false;
    if (what === "carry") {
      st.day += days;
      st.today = { ...prev, day: st.day };
      logLine(st, `Событие дня перенесено со вчера: ${prev.label}.`);
      await saveState(st);
      await card(`День ${st.day}`, "событие дня перенесено", `<p>${link(prev.uuid, prev.label)} — ${slotLabel(prev.slot)}.</p>`);
      return true;
    }
    logLine(st, `Событие дня сброшено: ${prev.label}.`);
  }
  st.day += days;
  st.today = null;

  if (queueDue(st)) {
    const q = nextQueued(st);
    const what = await choose(`День ${st.day}: внеочередное`,
      `<p>По очереди идёт <b>${q.id} · ${esc(q.name)}</b> (${slotLabel(q.slot)}).</p><p><b>Условие:</b> ${esc(q.gate)}</p>`,
      [["play", "Ставлю на сегодня"], ["skip", "Условие не выполнено"], ["cancel", "Отмена"]]);
    if (!what || what === "cancel") return false;
    if (what === "play") {
      const uuid = findDoc(q.id);
      st.today = { day: st.day, kind: "vne", slot: q.slot, label: `${q.id} · ${q.name}`, uuid, queueId: q.id, done: false };
      logLine(st, `Внеочередное на сегодня: ${q.id} ${q.name}, ${slotLabel(q.slot)}.`);
      await saveState(st);
      await card(`День ${st.day}`, `внеочередное · ${slotLabel(q.slot)}`,
        `<p>${link(uuid, `${q.id} · ${q.name}`)}</p><p><b>Условие:</b> ${esc(q.gate)}</p>${uuid ? "" : `<p><i>Журнала с «${q.id}» в названии в мире нет.</i></p>`}`);
      return true;
    }
    logLine(st, `${q.id} остаётся в очереди: условие не выполнено.`);
  }
  await rollDayEvent(st);
  await saveState(st);
  return true;
}

// ---------- Событие дня ----------

export async function playToday() {
  if (!game.user.isGM) return false;
  const st = getState();
  if (st.hold) return ui.notifications.warn("Партия в подземелье: события похода приостановлены.");
  const t = st.today;
  if (!t) return ui.notifications.warn("Пульт: событие дня не назначено. Нажми «Новый день».");
  if (t.done) return ui.notifications.info("Пульт: событие дня уже отмечено сыгранным.");
  t.done = true;
  if (t.kind === "vne" && QUEUE[st.queueIndex]?.id === t.queueId) st.queueIndex += 1;
  logLine(st, `Сыграно: ${t.label}.`);
  await saveState(st);
  ui.notifications.info(`Пульт: «${t.label}» сыграно.`);
}

export async function toggleHold(value) {
  if (!game.user.isGM) return false;
  const st = getState();
  st.hold = typeof value === "boolean" ? value : !st.hold;
  pauseFatigue(st, st.hold);
  logLine(st, st.hold ? "Событие дня придержано (партия в подземелье)." : "Событие дня отпущено.");
  await saveState(st);
  ui.notifications.info(st.hold ? "Пульт: событие дня придержано до выхода." : "Пульт: событие дня снова в игре.");
}

// ---------- Вошли в гекс ----------

export async function enterHex(request = null) {
  if (!game.user.isGM) return false;
  const st = getState();
  if (st.hold) { ui.notifications.warn("Партия в подземелье. Снимите галочку «В подземелье»."); return false; }
  const automatic = tokenCoord();
  const biomeOptions = [["auto", "по сюжетному гексу"], ["none", "без биомного броска"], ...Object.entries(BIOMES)];
  const form = request ?? await ask("Вошли в гекс",
    `<div class="form-group"><label>Координата</label><input type="text" name="coord" value="${esc(automatic ?? "")}" placeholder="например C10" autofocus></div>` +
    `<div class="form-group"><label>Биом</label>${select("biome", biomeOptions, "auto")}</div>` +
    `<div class="form-group"><label>Повторно бросить событие, оставаясь в текущем гексе</label><input type="checkbox" name="force"></div>`,
    (el) => ({ coord: el.coord.value, biome: el.biome.value, force: el.force.checked }));
  if (!form || form === "cancel") return false;

  const coord = normCoord(form.coord);
  if (coord === null) return ui.notifications.warn("Пульт: координата не распознана. Нужна буква A–H и номер, например C10.");
  if (coord && st.current?.coord === coord && st.current?.sceneId === globalThis.canvas?.scene?.id && !form.force) {
    ui.notifications.info("Этот вход уже учтён. При возвращении из другого гекса будет новое биомное событие.");
    return false;
  }
  const cell = cellData(coord);
  const story = coord ? cell.stories : [];
  const auras = AUREOLES.filter(a => cell.auras.includes(a.id));
  const aura = auras.find(a => a.safe);
  let biome = form.biome;
  if (biome === "auto" || biome === undefined) biome = cell.biome;
  if (biome === undefined) {
    return ui.notifications.warn("Пульт: для этого гекса биом не известен, выбери его в списке.");
  }
  if (biome === "none") biome = null;

  const seen = coord ? st.hexes[coord] : null;
  const events = [];
  let body = "";
  let rolled = false; // биомное считается брошенным, только если запись действительно вытянута
  let biomeResult = null;

  for (const aura of auras) {
    body += `<p><b>${aura.id} · ${esc(aura.name)}</b> (вокруг ${aura.center})</p><blockquote>${esc(aura.text)}</blockquote><p class="hof-muted">${esc(aura.hint)}</p>`;
    events.push(`ореол ${aura.id}`);
  }
  for (const s of story) {
    const uuid = s.uuid || findDoc(s.id);
    body += `<p><b>Сюжетный гекс:</b> ${link(uuid, `${s.id ?? ""} · ${s.name}`)}${uuid ? "" : " <i>(журнала нет)</i>"}${st.stories[storyKey(s)] ? " · уже сыграно" : ""}</p>`;
    events.push(`${s.id} ${s.name}`);
  }

  if (!biome) body += `<p><i>Биомного броска нет.</i></p>`;
  else {
    const type = aura?.safe ? BIOME_TYPES[3] : BIOME_TYPES[d(4) - 1];
    const prefix = `${biome}-${type.letter}`;
    const table = findTable(prefix);
    body += `<p><b>Биомное:</b> ${esc(BIOMES[biome])}, ${type.label}${aura?.safe ? " (безопасное кольцо)" : ""}</p>`;
    if (!table) body += `<p><i>Таблицы «${prefix}» в мире нет.</i></p>`;
    else {
      const result = await drawFrom(table);
      if (!result) body += `<p><i>В таблице «${esc(table.name)}» нет записей.</i></p>`;
      else {
        body += resultBody(result, table, "hex");
        events.push(describe(result).name);
        biomeResult = { tableId: table.id, resultId: result.id };
        rolled = true;
      }
    }
  }

  const t = st.today;
  if (t && !t.done) {
    body += `<hr><p><b>Событие дня ещё впереди:</b> ${slotLabel(t.slot)} — ${link(t.uuid, t.label)}${st.hold ? " <i>(придержано)</i>" : ""}</p>`;
  }

  if (coord) {
    st.hexes[coord] = {
      ...seen,
      biome: biome ?? seen?.biome ?? null,
      day: seen?.day ?? st.day,
      visits: (seen?.visits ?? 0) + 1,
      rolled: rolled || !!seen?.rolled,
      events: [...(seen?.events ?? []), ...events],
    };
    st.current = { sceneId: globalThis.canvas?.scene?.id ?? null, coord };
  }
  st.lastEntry = { coord, body, biomeResult };
  logLine(st, `Гекс ${coord || "без координаты"}: ${events.join("; ") || "без событий"}.`);
  await saveState(st);
  await card(coord ? `Гекс ${coord}` : "Гекс", `день ${st.day} · порядок: ореол → сюжетное → биомное`, body);
  return true;
}

// ---------- Следующая по номеру ----------

export async function onNext({ data }) {
  if (!game.user.isGM || getState().hold) return false;
  const current = getState();
  const selected = data.scope === "day" ? current.today : current.lastEntry?.biomeResult;
  if (selected?.tableId !== data.table || selected?.resultId !== data.result) {
    ui.notifications.warn("Эта карточка уже не актуальна. Используйте последнее событие."); return false;
  }
  if (selected.publishedMessageId) { ui.notifications.warn("Событие уже опубликовано для игроков; замена недоступна."); return false; }
  const table = game.tables.get(data.table);
  if (!table) throw new Error("таблица не найдена");
  const result = await nextByNumber(table, data.result);
  if (!result) {
    ui.notifications.warn("Пульт: в таблице больше нет свободных записей.");
    return false;
  }
  const r = describe(result);
  const st = getState();
  if (data.scope === "day" && st.today?.resultId === data.result) {
    st.today = { ...st.today, label: r.name, uuid: r.uuid, resultId: result.id };
  }
  if (data.scope === "hex") {
    st.lastEntry.biomeResult = { tableId: table.id, resultId: result.id };
    st.lastEntry.body += `<hr><p><b>Замена биомного:</b> ${link(r.uuid, r.name)}</p>${r.desc}`;
  }
  logLine(st, `Мастер заменил неподходящее событие: ${r.name}.`);
  await saveState(st);
  await card("Замена", "следующая по номеру", resultBody(result, table, data.scope));
  return true;
}

// ---------- Статус таблиц ----------

export async function tableStatus() {
  const rows = [];
  const check = (prefix) => {
    const t = findTable(prefix);
    rows.push(`<tr><td>${prefix}</td><td>${t ? `${freeCount(t)} из ${t.results.size}` : "<i>нет</i>"}</td></tr>`);
  };
  for (const b of Object.keys(BIOMES)) for (const t of BIOME_TYPES) check(`${b}-${t.letter}`);
  for (const s of DAY_SLOTS) for (const t of DAY_TYPES) check(`${s.key}-${t.letter}`);
  await card("Таблицы", "свободных записей", `<table><tr><th>Таблица</th><th>Осталось</th></tr>${rows.join("")}</table>`);
}

export function registerHexActions() {
  registerChatAction("hex-publish", async context => {
    const { exclusively } = await import("./journey.js");
    return exclusively(() => publishEvent(context));
  });
  registerChatAction("hex-next", async context => {
    const { exclusively } = await import("./journey.js");
    return exclusively(() => onNext(context));
  });
}

export async function markStory(key) {
  if (!game.user.isGM) return;
  const st = getState();
  if (st.stories[key]) delete st.stories[key]; else st.stories[key] = { day: st.day };
  logLine(st, `${key}: ${st.stories[key] ? "сюжетное сыграно" : "отметка снята"}.`);
  await saveState(st);
}
