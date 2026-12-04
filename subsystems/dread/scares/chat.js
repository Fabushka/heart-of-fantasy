import { ID } from '../../../core/settings.js';
import { registerChatAction } from '../../../core/chat.js';
import { TAG } from '../state.js';

export const INSTANCE = 'hof-scare-instance';
const SAVES = new Set(['will', 'reflex', 'fortitude']);
export function targetHelperFlags(targets, scene, statistic, dc, options) {
  if (!SAVES.has(statistic)) return {};
  const tokens = targets.map((actor) => [...(scene?.tokens ?? [])].find((t) => t.actor?.uuid === actor.uuid)).filter(Boolean);
  return { 'pf2e-toolbelt': { targetHelper: {
    type: 'action', targets: tokens.map((t) => t.uuid), options,
    saveVariants: { null: { statistic, dc, basic: false, saves: {} } },
  } } };
}

export function actorCheckButtons(targets, statistic, instance) {
  if (SAVES.has(statistic) && game.modules?.get('pf2e-toolbelt')?.active && game.toolbelt?.getToolSetting('targetHelper', 'enabled')) return '';
  return targets.map((actor) => `<button class="hof-button" data-hof-action="scare-check" data-actor="${actor.uuid}" data-instance="${instance}">${foundry.utils.escapeHTML(actor.name)} — проверка</button>`).join('');
}

export async function rollScareCheck({ message, data }) {
  const actor = await fromUuid(data.actor);
  const card = message.getFlag(ID, 'scare');
  if (!actor?.isOwner || !card?.targets.includes(actor.uuid) || card.instance !== data.instance) return false;
  const pending = actor.items.find((i) => i.getFlag('world', 'heartScareInstance') === card.instance);
  if (!pending) { ui.notifications.warn('Эта проверка уже выполнена или Испуг закончился. Для переброса используйте результат броска.'); return false; }
  await actor.getStatistic(card.statistic)?.roll({
    dc: { value: card.dc }, label: `Испуг: ${card.name}`,
    extraRollOptions: [TAG.scare, `${TAG.scare}:${card.id}`, `${INSTANCE}:${card.instance}`],
  });
  return false;
}

export async function rollEscape({ data }) {
  const actor = await fromUuid(data.actor);
  if (!actor?.isOwner || !['athletics', 'acrobatics', 'unarmed'].includes(data.statistic)) return false;
  const effect = actor.items.find((i) => i.getFlag('world', 'heartEscape')?.key === data.escape);
  if (!effect) { ui.notifications.warn('Этот персонаж уже свободен или Испуг закончился.'); return false; }
  await game.pf2e.actions.get('escape').use({
    actors: [actor], statistic: data.statistic,
    difficultyClass: { value: effect.getFlag('world', 'heartEscape').dc },
    rollOptions: [TAG.escape, `${TAG.escape}:${data.escape}`],
  });
  return false; // A failed attempt can be tried again; PF2e owns the roll/reroll UI.
}

export function registerScareChat() {
  registerChatAction('scare-check', rollScareCheck);
  registerChatAction('scare-escape', rollEscape);
}
