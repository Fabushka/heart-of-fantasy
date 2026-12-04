// Существа из Испугов. Карточка предлагает ГМ кнопку «Призвать»; существо берётся из
// Monster Core PF2e под уровень партии; места выбирает мастер, затем бросается инициатива.
// Когда Испуги кончаются, призванные растворяются.
import { ID } from "../../../core/settings.js";
import { registerChatAction } from "../../../core/chat.js";
import { pick } from "../../../core/pf2e.js";

const MC = "Compendium.pf2e.pathfinder-monster-core.Actor.";

// Уровни — по Monster Core
export const GROUPS = {
  dead: {
    label: "мертвецы",
    list: [
      [-1, "Скелет-страж", "trchDxbDR2TiPMxT"], [-1, "Зомби-шатун", "Xo4IGzw28hivgMmM"], [-1, "Ползучая рука", "KH1GkazaI59zftst"],
      [1, "Гуль-охотник", "iLkQt8A99nQWUI8k"], [2, "Скелет-чемпион", "FH58AcRBZIfrHKvv"], [2, "Зомби-громила", "WioQ6rOeMRuTOliY"],
      [3, "Скелет-великан", "sEgjgitJmwYYa4mV"], [3, "Умертвие", "DBTbqI9QQRtlJwWh"], [5, "Гигантская ползучая рука", "TlDmc2ZKeIAJuD5v"],
      [6, "Зомби-исполин", "EDYKUdYmilw3rgJg"], [6, "Мумия-страж", "XZWUQklzWF6YFPmG"], [7, "Костяной исполин", "V4rVnbjJbcOIdC4Z"],
      [7, "Дуллахан", "GNwLVbfFx8EPz7xO"], [10, "Рыцарь могилы", "MCgSMT680ic6kr5k"],
    ],
  },
  shadows: {
    label: "тени",
    list: [[4, "Тень", "VotlWUsFKdOrHWF6"], [4, "Порождение тени", "clzHAfegb9Rn6DOe"], [7, "Великая тень", "5meW7DytYnF7Iq2V"]],
    fallback: "dead",
  },
  ghosts: {
    label: "призраки",
    list: [
      [4, "Призрак простолюдина", "N98ug9jQHqeFoK1N"], [4, "Фантомный рыцарь", "9VMoTqyVaKc4ZR4H"], [5, "Полтергейст", "zpd6b6UPP72ZELCj"],
      [6, "Рейф", "Gu0cJHGwPd547OtC"], [8, "Фантомный зверь", "YAGc6gQ5VrvWyR37"], [10, "Призрак мага", "LN7MXD38Zs2bDoW6"],
      [15, "Диббук", "IrssIkWkW6fsbHJL"], [17, "Баньши", "XKOQ3ll9TGNso0uB"],
    ],
    fallback: "dead",
  },
  // Лес Отродья: заражённые хищники с чёрной пеной у пасти
  pack: {
    label: "стая",
    pairAt: 2, // стая: двое, если зверь слабее партии на 2+
    list: [[1, "Волк", "BN5Lb6IsQ9Wyu3rL"], [2, "Варг", "x7Aa4Tvr9eBaHryF"], [3, "Лютоволк", "AFWmiIBJ7ypgydQD"], [3, "Гиенодон", "1Qqu3b4J4aJYEQOX"]],
  },
  beasts: {
    label: "крупный зверь",
    list: [
      [2, "Кабан", "IyhbcdTVmkV4pSju"], [3, "Гризли", "6K4RWus85o8iqy0t"], [4, "Даэодон", "v4KP0HYaygoFOIlo"],
      [6, "Пещерный медведь", "AZIG0COCaDBronJa"], [8, "Мегапримат", "pyTr1VOPrPYH8UNg"],
    ],
  },
  vermin: {
    label: "хитин",
    list: [
      [-1, "Гигантская многоножка", "NRBgcu0LkXXp8mtp"], [1, "Паук-охотник", "A4VgQIHsqJKssQOM"], [2, "Гигантский муравей", "mEZUTqNIgu0ASApu"],
      [3, "Анкрав", "V1Kr5aiPaTM0mDFu"], [3, "Гигантский богомол", "KCVKMVYRuq6huXGz"], [4, "Гигантский жук-олень", "MkupNnMKqDBElhhp"],
      [5, "Рой армейских муравьёв", "drcSWbCIWc7P4lKO"], [6, "Гигантский тарантул", "4ISm82EYQeOndynw"], [8, "Матка анкравов", "qYw2ToefDK5Vrwgu"],
    ],
  },
};

// Лучшее существо не выше уровня партии −1; два, если оно слабее партии на 4+ (у стаи — на 2+)
export function pickSummon(groupKey, partyLevel) {
  const group = GROUPS[groupKey];
  const fit = group.list.filter(([lvl]) => lvl <= partyLevel - 1);
  if (!fit.length) {
    const weakest = group.list[0];
    if (weakest[0] <= partyLevel + 1) return { level: weakest[0], name: weakest[1], uuid: MC + weakest[2], count: 1 };
    return group.fallback ? pickSummon(group.fallback, partyLevel) : null;
  }
  const top = Math.max(...fit.map(([l]) => l));
  const [level, name, id] = pick(fit.filter(([l]) => l === top));
  return { level, name, uuid: MC + id, count: level <= partyLevel - (group.pairAt ?? 4) ? 2 : 1 };
}

export function summonButton(choice) {
  if (!choice) return "";
  return `<button type="button" class="hof-button" data-hof-action="dread-summon" data-hof-key="summon" data-gm-only
    data-uuid="${choice.uuid}" data-count="${choice.count}">Призвать: ${choice.name} (ур. ${choice.level})${choice.count > 1 ? ` ×${choice.count}` : ""}</button>`;
}

async function worldActor(uuid) {
  const existing = game.actors.find((a) => a.getFlag(ID, "summonSource") === uuid);
  if (existing) return existing;
  const source = (await fromUuid(uuid))?.toObject();
  if (!source) throw new Error("Существо не найдено в компендиуме Monster Core");
  let folder = game.folders.find((f) => f.type === "Actor" && f.getFlag(ID, "summons"));
  folder ??= await getDocumentClass("Folder").create({ name: "Сердце Фантазии — Испуги", type: "Actor", flags: { [ID]: { summons: true } } });
  source.folder = folder.id;
  source.flags = foundry.utils.mergeObject(source.flags ?? {}, { [ID]: { summonSource: uuid } });
  return getDocumentClass("Actor").create(source);
}

// Выбор всех мест до создания документов: Esc отменяет весь призыв.
let choosing = false;
export async function chooseSummonPositions(token, count, scene = canvas.scene) {
  if (choosing) { ui.notifications.warn("Сначала завершите текущий выбор мест призыва."); return null; }
  choosing = true;
  const view = canvas.app.view;
  const cursor = view.style.cursor;
  const preview = new PIXI.Graphics();
  preview.eventMode = "none";
  const positions = [];
  let timer, teardown, current;
  const prompt = () => ui.notifications.info(`Призыв: выберите место ${positions.length + 1} из ${count}. Shift — без сетки, Esc — отменить всё.`);
  try {
    canvas.stage.addChild(preview);
    view.style.cursor = "crosshair";
    prompt();
    return await new Promise((resolve, reject) => {
      const finish = (value) => { cleanup(); resolve(value); };
      const fail = (error) => { cleanup(); reject(error); };
      const draw = () => {
        preview.clear();
        for (const [i, pos] of [...positions, ...(current ? [current] : [])].entries()) {
          const color = i < positions.length ? 0x50d890 : 0xffcc66;
          preview.lineStyle(3, color, 1).beginFill(color, 0.15)
            .drawRect(pos.x, pos.y, token.width * scene.grid.size, token.height * scene.grid.size).endFill();
        }
      };
      const position = (event) => {
        if (canvas.scene !== scene || !canvas.ready) return null;
        const point = canvas.canvasCoordinatesFromClient({ x: event.clientX, y: event.clientY });
        if (!canvas.dimensions.sceneRect.contains(point.x, point.y)) return null;
        // Same placement rules as Foundry's Actor drag-and-drop, including levels and large tokens.
        const pos = CONFIG.Token.objectClass._getDropActorPosition(token, point, { snap: !event.shiftKey });
        const rect = canvas.dimensions.sceneRect;
        if (!rect.contains(pos.x, pos.y) || !rect.contains(pos.x + token.width * scene.grid.size - 1, pos.y + token.height * scene.grid.size - 1)) return null;
        return pos;
      };
      const move = (event) => { try { current = position(event); draw(); } catch (error) { fail(error); } };
      const down = (event) => {
        if (event.button !== 0) return;
        event.preventDefault(); event.stopImmediatePropagation();
        try {
          const pos = position(event);
          if (!pos) return ui.notifications.warn("Выберите место внутри сцены, где токен помещается целиком.");
          positions.push(pos); current = null;
          if (positions.length === count) finish(positions);
          else { draw(); prompt(); }
        } catch (error) { fail(error); }
      };
      const key = (event) => {
        if (event.key !== "Escape") return;
        event.preventDefault(); event.stopImmediatePropagation(); finish(null);
      };
      const cancel = (event) => { event.preventDefault(); event.stopImmediatePropagation(); finish(null); };
      const cleanup = () => {
        view.removeEventListener("pointermove", move, true);
        view.removeEventListener("pointerdown", down, true);
        view.removeEventListener("contextmenu", cancel, true);
        document.removeEventListener("keydown", key, true);
        clearTimeout(timer);
        if (teardown !== undefined) Hooks.off("canvasTearDown", teardown);
      };
      view.addEventListener("pointermove", move, true);
      view.addEventListener("pointerdown", down, true);
      view.addEventListener("contextmenu", cancel, true);
      document.addEventListener("keydown", key, true);
      teardown = Hooks.on("canvasTearDown", () => finish(null));
      timer = setTimeout(() => { ui.notifications.info("Выбор мест призыва отменён по тайм-ауту."); finish(null); }, 120000);
    });
  } finally {
    view.style.cursor = cursor;
    preview.destroy();
    choosing = false;
  }
}

export async function summon(uuid, count) {
  if (!game.user.isGM) throw new Error("Призыв доступен только мастеру");
  const scene = canvas.scene;
  if (!scene || !canvas.ready) throw new Error("Нет активной сцены");
  if (!Number.isInteger(count) || count < 1 || count > 20) throw new Error("Некорректное число существ");
  const source = await fromUuid(uuid);
  if (!source) throw new Error("Существо не найдено в компендиуме Monster Core");
  const prototype = await source.getTokenDocument({}, { parent: scene });
  const positions = await chooseSummonPositions(prototype, count, scene);
  if (!positions || canvas.scene !== scene) return [];
  const actor = await worldActor(uuid);
  if (canvas.scene !== scene) return [];
  const data = [];
  for (const pos of positions) {
    const td = await actor.getTokenDocument({ ...pos, hidden: false }, { parent: scene });
    const token = td.toObject();
    token.flags = foundry.utils.mergeObject(token.flags ?? {}, { [ID]: { scareSummon: true } });
    data.push(token);
  }
  const created = await scene.createEmbeddedDocuments("Token", data);
  const combat = game.combat;
  if (combat && combat.scene?.id === scene.id) {
    const combatants = await combat.createEmbeddedDocuments("Combatant", created.map((t) => ({ tokenId: t.id, sceneId: scene.id, actorId: t.actorId })));
    await combat.rollInitiative(combatants.map((c) => c.id), { skipDialog: true });
  }
  return created;
}

export async function dismissSummons(scene) {
  if (!scene) return 0;
  const ids = scene.tokens.filter((t) => t.getFlag(ID, "scareSummon")).map((t) => t.id);
  if (ids.length) await scene.deleteEmbeddedDocuments("Token", ids);
  return ids.length;
}

export function registerSummonAction() {
  registerChatAction("dread-summon", async ({ data }) => {
    const tokens = await summon(data.uuid, Number(data.count) || 1);
    if (!tokens.length) return false;
    await ChatMessage.create({
      content: `<div class="hof-card hof-result"><p><i>Из темноты выходит ${tokens.map((t) => t.name).join(", ")}.</i></p></div>`,
    });
  });
}
