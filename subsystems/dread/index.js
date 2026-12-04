// Подсистема «Ужас» (Horror Mode из Adventures+, стр. 73–76) с домашними Срывами и Испугами.
import { apiCall } from "../../core/macros.js";
import { registerDreadSettings, S } from "./settings.js";
import { IMMUNITY_SLUG, getDread, dreadValue, partyInZone, migrateDread } from "./state.js";
import { onMessage, onCombatUpdate, applyDread, rollCalm, onToolbeltUpdate, primeToolbelt, forgetToolbelt } from "./growth.js";
import { initResults, onResultDeleted, onResultUpdate } from "./results.js";
import { meltdown, meltdownSelected, onImmunityGone } from "./meltdown.js";
import { triggerScare, dreadCheck, endScares, onCombatStart } from "./scares/engine.js";
import { BIOMES, getBiome, setBiome, scareList } from "./scares/biomes.js";
import { registerSummonAction } from "./scares/summons.js";
import { manage, enterZone, leaveZone, lowerDread } from "./manage.js";
import { dedupeDreadNotes, dedupeActorNotes } from "./notes.js";
import { registerExploration, onExplorationTime, onExplorationRequest } from "./exploration.js";
import { registerScareChat } from './scares/chat.js';

let started = false;

export default {
  id: "dread",
  title: "Ужас",

  registerSettings() {
    registerDreadSettings();
    registerSummonAction(partyInZone);
    registerExploration();
    registerScareChat();
  },

  enabled: () => S.enabled(),

  async start() {
    if (started) return;
    started = true;
    initResults();
    Hooks.on("userConnected", initResults);
    Hooks.on("userConnected", onExplorationTime);
    Hooks.on("renderChatMessageHTML", dedupeDreadNotes);
    Hooks.on("renderActorSheet", dedupeActorNotes);
    Hooks.on("renderApplicationV2", dedupeActorNotes);
    Hooks.on("updateWorldTime", onExplorationTime);
    Hooks.on("canvasReady", onExplorationTime);
    Hooks.on("updateCombat", onExplorationTime);
    Hooks.on("deleteCombat", onExplorationTime);
    Hooks.on("createToken", onExplorationTime);
    Hooks.on("deleteToken", onExplorationTime);
    Hooks.on("createItem", (item) => { if (item.slug === "dread") return onExplorationTime(); });
    Hooks.on("updateItem", (item) => { if (item.slug === "dread") return onExplorationTime(); });
    primeToolbelt();
    Hooks.on("createChatMessage", onMessage);
    Hooks.on("updateChatMessage", onToolbeltUpdate);
    Hooks.on("updateChatMessage", onResultUpdate);
    Hooks.on("updateChatMessage", onExplorationRequest);
    Hooks.on("deleteChatMessage", forgetToolbelt);
    Hooks.on("deleteChatMessage", onResultDeleted);
    Hooks.on("updateCombat", onCombatUpdate);
    Hooks.on("combatStart", onCombatStart);
    Hooks.on("deleteItem", (item) => {
      if (item.slug === "dread") onExplorationTime();
      if (item.slug === IMMUNITY_SLUG && item.parent) onImmunityGone(item.parent);
    });
    if (game.user === game.users.activeGM) await migrateDread();
    await onExplorationTime();
  },

  macros: [
    { key: "dread-manage", name: "Ужас — управление", img: "icons/svg/terror.svg", command: `${apiCall("dread.manage")}();`, players: false },
    { key: "dread-meltdown", name: "Срыв", img: "icons/svg/skull.svg", command: `${apiCall("dread.meltdownSelected")}();`, players: false },
    { key: "dread-stifle", name: "Подавить ужас", img: "icons/svg/daze.svg", command: `${apiCall("dread.stifle")}(actor);`, players: true },
    { key: "dread-panic", name: "Предотвратить панику", img: "icons/svg/heal.svg", command: `${apiCall("dread.panic")}(actor);`, players: true },
  ],

  // game.modules.get("heart-of-fantasy").api.dread
  api: {
    manage,
    stifle: (actor) => rollCalm(actor, "stifle"),
    panic: (actor) => rollCalm(actor, "panic"),
    meltdown,
    meltdownSelected,
    enterZone,
    leaveZone,
    addDread: (actors, reason = "Ужас нарастает") => applyDread([actors].flat().filter((a) => getDread(a)), reason, null),
    lowerDread,
    triggerScare,
    dreadCheck,
    endScares,
    getDread,
    dreadValue,
    partyInZone,
    biomes: BIOMES,
    getBiome,
    setBiome,
    scareList,
  },
};
