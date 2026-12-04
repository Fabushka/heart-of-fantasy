import { ID } from '../../core/settings.js';
import { registerChatAction } from '../../core/chat.js';
import { gmIds } from '../../core/pf2e.js';
import { partyInZone, dreadValue } from './state.js';
import { dreadCheck } from './scares/engine.js';

const INTERVAL = 600;
function promptContent(scene, count) {
  const name = foundry.utils.escapeHTML(scene.name);
  return `<div class="hof-card"><p><b>Прошло ${count * 10} игровых минут</b> · ${name}. В зоне ужаса есть персонажи.</p><p>Если у всех Ужас 1, броски будут пропущены.</p><button class="hof-button" data-hof-action="dread-exploration" data-hof-key="exploration" data-choice="roll" data-gm-only>Провести одну проверку</button><button class="hof-button" data-hof-action="dread-exploration" data-hof-key="exploration" data-choice="all" data-gm-only>Провести проверки за весь период (${count})</button><button class="hof-button" data-hof-action="dread-exploration" data-hof-key="exploration" data-choice="skip" data-gm-only>Пропустить</button></div>`;
}
let queue = Promise.resolve();
const serial = (fn) => {
  const result = queue.then(fn);
  queue = result.catch((error) => console.error(`${ID} | проверка исследования`, error));
  return result;
};

async function closePrompt(id, status) {
  const message = game.messages.get(id);
  if (message?.getFlag(ID, 'dreadExploration')?.status !== 'pending') return;
  await message.update({
    [`flags.${ID}.dreadExploration.status`]: status,
    [`flags.${ID}.used.exploration`]: true,
    content: `<div class="hof-card"><p>Проверка Ужаса за 10 минут: ${status === 'skipped' ? 'мастер пропустил' : 'предложение больше не актуально'}.</p></div>`,
  });
}

// World time, not wall-clock time. A large time jump produces at most one prompt
// for the scene viewed by the active GM. Other scenes must not duplicate the party.
export function onExplorationTime() {
  return serial(async () => {
    if (game.user !== game.users.activeGM) return;
    const now = game.time.worldTime;
    const currentScene = canvas.scene?.id;
    for (const scene of game.scenes.contents) {
      const state = scene.getFlag(ID, 'dreadExplorationClock');
      // Remote scenes only need their old reminder expired, never a token scan.
      if (scene.id !== currentScene) {
        if (state) {
          await closePrompt(state.message, 'expired');
          await scene.unsetFlag(ID, 'dreadExplorationClock');
        }
        continue;
      }
      const occupied = partyInZone(scene).some((actor) => dreadValue(actor) > 1);
      const fighting = game.combats.contents.some((c) => c.started && c.scene?.id === scene.id);
      if (!occupied || fighting) {
        if (state) {
          await closePrompt(state.message, 'expired');
          await scene.unsetFlag(ID, 'dreadExplorationClock');
        }
        continue;
      }
      if (!state || now < state.time) {
        if (state) await closePrompt(state.message, 'expired');
        await scene.setFlag(ID, 'dreadExplorationClock', { time: now });
        continue;
      }
      if (now - state.time < INTERVAL) continue;
      const time = state.time + Math.floor((now - state.time) / INTERVAL) * INTERVAL;
      const count = Math.floor((now - state.time) / INTERVAL);
      // Never stack unanswered reminders.
      const pending = game.messages.get(state.message);
      if (pending?.getFlag(ID, 'dreadExploration')?.status === 'pending') {
        const accumulated = (pending.getFlag(ID, 'dreadExploration').count ?? 1) + count;
        await pending.update({
          [`flags.${ID}.dreadExploration.count`]: accumulated,
          [`flags.${ID}.dreadExploration.time`]: time,
          content: promptContent(scene, accumulated),
        });
        await scene.setFlag(ID, 'dreadExplorationClock', { ...state, time });
        continue;
      }
      const message = await ChatMessage.create({
        whisper: gmIds(),
        content: promptContent(scene, count),
        flags: { [ID]: { dreadExploration: { scene: scene.id, status: 'pending', time, count } } },
      });
      await scene.setFlag(ID, 'dreadExplorationClock', { time, message: message.id });
    }
  });
}

export function resolveExploration(message, choice) {
  return serial(async () => {
    if (game.user !== game.users.activeGM) return false;
    const prompt = message.getFlag(ID, 'dreadExploration');
    if (prompt?.status !== 'pending' || !['roll', 'all', 'skip'].includes(choice)) return false;
    if (choice === 'skip') { await closePrompt(message.id, 'skipped'); return true; }
    const scene = game.scenes.get(prompt.scene);
    if (!scene || !partyInZone(scene).length || game.combats.contents.some((c) => c.started && c.scene?.id === scene.id)) {
      await closePrompt(message.id, 'expired'); return true;
    }
    // Engine uses the viewed scene for follow-up UI and the current encounter.
    if (canvas.scene?.id !== scene.id || game.combat?.started) {
      ui.notifications.warn('Откройте указанную сцену вне боя, затем нажмите проверку ещё раз.');
      await message.unsetFlag(ID, 'dreadExplorationRequest');
      return false;
    }
    const count = choice === 'all' ? Math.max(1, Math.floor(prompt.count ?? 1)) : 1;
    await message.update({
      [`flags.${ID}.dreadExploration.status`]: 'rolled',
      [`flags.${ID}.used.exploration`]: true,
      content: `<div class="hof-card"><p>Мастер подтвердил проверки Ужаса: ${count}. Если у всех Ужас 1, броски пропущены.</p></div>`,
    });
    await dreadCheck(partyInZone(scene), scene, choice === 'all' ? `${count * 10} минут исследования` : '10 минут исследования', { count });
    return true;
  });
}

export function onExplorationRequest(message) {
  if (game.user !== game.users.activeGM) return;
  const request = message.getFlag(ID, 'dreadExplorationRequest');
  if (game.users.get(request?.user)?.isGM) return resolveExploration(message, request.choice);
}

export function registerExploration() {
  registerChatAction('dread-exploration', async ({ message, data }) => {
    if (!game.user.isGM) return false;
    if (game.user === game.users.activeGM) return resolveExploration(message, data.choice);
    await message.setFlag(ID, 'dreadExplorationRequest', { user: game.user.id, choice: data.choice });
    return false; // Active GM marks both buttons used after accepting the request.
  });
}
