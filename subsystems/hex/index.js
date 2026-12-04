// Подсистема «Гекс-исследование»: пульт ГМ для Главы 2.
// Контент (таблицы и журналы) лежит в мире; подсистема находит его по именам и ведёт состояние похода.
import { apiCall } from "../../core/macros.js";
import { registerSetting, setting } from "../../core/settings.js";
import { registerHexState, getState, resetState } from "./state.js";
import { newDay, enterHex, playToday, toggleHold, tableStatus, registerHexActions } from "./panel.js";
import { openClock, startClock } from "./clock.js";
import { openEditor } from "./editor.js";
import { exclusively, transition, research, undoTransition } from "./journey.js";

import { registerJourneySync, startJourneySync } from './sync.js';

const core = { newDay, enterHex, playToday };

export default {
  id: "hex",
  title: "Гекс-исследование",

  registerSettings() {
    registerSetting("hexEnabled", {
      name: "Гекс-исследование: подсистема включена",
      hint: "Пульт ГМ: новый день, вход в гекс, событие дня. Меняется после перезагрузки.",
      type: Boolean,
      default: true,
      requiresReload: true,
    });
    registerSetting("hexClockAuto", {
      name: "Гекс-исследование: открывать окно похода при входе",
      hint: "Автоматически открывать окно мастеру. Игроки открывают «Поход» сами и видят только общую информацию.",
      type: Boolean,
      default: true,
    });
    registerHexState();
    registerJourneySync();
    registerHexActions();
  },

  enabled: () => setting("hexEnabled"),

  async start() {
    await startJourneySync();
    startClock(core, setting("hexClockAuto"));
  },

  macros: [
    { key: "hex-expedition", name: "Поход", img: "icons/svg/mountain.svg", command: `${apiCall("hex.clock")}();`, players: true },
    { key: "hex-panel", name: "Гекс — пульт", img: "icons/svg/mountain.svg", command: `${apiCall("hex.clock")}();`, players: false },
    { key: "hex-clock", name: "Гекс — окно похода", img: "icons/svg/clockwork.svg", command: `${apiCall("hex.clock")}();`, players: false },
    { key: "hex-enter", name: "Гекс — вошли в гекс", img: "icons/svg/direction.svg", command: `${apiCall("hex.clock")}();`, players: false },
    { key: "hex-day", name: "Гекс — новый день", img: "icons/svg/sun.svg", command: `${apiCall("hex.clock")}();`, players: false },
    { key: "hex-map", name: "Гекс — разметка карты", img: "icons/svg/map.svg", command: `${apiCall("hex.clock")}();`, players: false },
  ],

  // game.modules.get("heart-of-fantasy").api.hex
  api: { panel: () => openClock(core), newDay: () => exclusively(newDay), enterHex: options => exclusively(() => enterHex(options)), playToday: () => exclusively(playToday),
    toggleHold: value => exclusively(() => toggleHold(value)), tableStatus, getState, resetState: () => exclusively(resetState), clock: () => openClock(core),
    map: openEditor, travel: terrain => exclusively(() => transition(terrain)), research: () => exclusively(research), undo: () => exclusively(undoTransition) },
};
