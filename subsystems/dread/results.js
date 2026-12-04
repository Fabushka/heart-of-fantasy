// Ограниченный журнал последствий броска. Сохраняется в сообщении ГМ, переживает
// перезагрузку. Подписки на документы существуют только во время применения.
import { ID } from "../../core/settings.js";
import { registerChatAction } from "../../core/chat.js";
import { gmIds } from "../../core/pf2e.js";
import { getDread, dreadValue } from "./state.js";
import { meltdown, isImmune } from "./meltdown.js";
import { S } from './settings.js';

export const REROLL_WINDOW = 5 * 60 * 1000;
const timers = new Map();
let queue = Promise.resolve();
export function serialResult(work) {
  const next = queue.then(work);
  queue = next.catch((error) => { console.error(`${ID} | результат Ужаса`, error); });
  return next;
}

const clone = (x) => JSON.parse(JSON.stringify(x));
function source(doc) {
  const data = doc.toObject();
  const provenance = Object.fromEntries(['compendiumSource', 'duplicateSource'].filter((k) => data._stats?.[k]).map((k) => [k, data._stats[k]]));
  if (Object.keys(provenance).length) data._stats = provenance;
  else delete data._stats;
  if (doc.documentName === 'Actor') delete data.items;
  return data;
}
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const read = (o, path) => path.split('.').reduce((v, k) => v?.[k], o);
function fields(before, after, prefix = '') {
  const result = [];
  for (const key of new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])) {
    if (key === '_stats') continue;
    const a = before?.[key], b = after?.[key], path = prefix ? `${prefix}.${key}` : key;
    if (equal(a, b)) continue;
    if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
      result.push(...fields(a, b, path));
    } else result.push({ path, ...(a === undefined ? {} : { before: a }), ...(b === undefined ? {} : { after: b }) });
  }
  return result;
}
function patch(changes, side) {
  return Object.fromEntries(changes.map((c) => {
    if (side in c) return [c.path, c[side]];
    const p = c.path.split('.');
    p[p.length - 1] = `-=${p.at(-1)}`;
    return [p.join('.'), null];
  }));
}

// Capture only actual writes performed on the active GM, not unrelated world state.
export async function captureResult(work, { actors = null } = {}) {
  const docs = new Map(), messages = [], hooks = [];
  const actorIds = actors ? new Set(actors.filter(Boolean).map((a) => a.uuid)) : null;
  const relevant = (doc) => !actorIds || (doc.documentName === 'Combat'
    ? doc === game.combat
    : actorIds.has((doc.documentName === 'Actor' ? doc : doc.documentName === 'Item' ? doc.parent : doc.actor)?.uuid));
  const remember = (doc) => {
    if (!relevant(doc)) return;
    if (!docs.has(doc.uuid)) docs.set(doc.uuid, {
      uuid: doc.uuid, type: doc.documentName, parent: doc.parent?.uuid ?? null, before: source(doc),
    });
  };
  const listen = (event, fn) => hooks.push([event, Hooks.on(event, fn)]);
  for (const type of ['Actor', 'Item', 'Token', 'Combat', 'Combatant']) {
    listen(`preUpdate${type}`, (doc, changes, options, userId) => {
      if (userId === game.user.id) remember(doc);
    });
    listen(`preDelete${type}`, (doc, options, userId) => {
      if (userId === game.user.id) remember(doc);
    });
    listen(`create${type}`, (doc, options, userId) => {
      if (userId === game.user.id && relevant(doc) && !docs.has(doc.uuid)) docs.set(doc.uuid, {
        uuid: doc.uuid, type, parent: doc.parent?.uuid ?? null, before: null,
      });
    });
  }
  listen('createChatMessage', (doc, options, userId) => {
    if (userId === game.user.id && (!doc.flags?.pf2e?.context || doc.flags.pf2e.context.type === 'damage-roll')) messages.push(doc.id);
  });
  try {
    await work();
  } finally {
    for (const [event, id] of hooks) Hooks.off(event, id);
  }
  const changes = [];
  for (const entry of docs.values()) {
    const current = await fromUuid(entry.uuid);
    const after = current ? source(current) : null;
    if (equal(entry.before, after)) continue;
    if (entry.before && after) changes.push({ ...entry, before: undefined, fields: fields(entry.before, after) });
    else changes.push({ ...entry, after });
  }
  return { changes: clone(changes), messages };
}

export async function undoResult(result) {
  for (const id of result.messages ?? []) {
    const used = game.messages.get(id)?.getFlag(ID, 'used');
    if (used && Object.values(used).some(Boolean)) throw new Error('По старой карточке уже выполнено действие. Требуется ручное согласование последствий.');
  }
  // Preflight the entire transaction: never overwrite later manual edits or rolls.
  for (const c of result.changes) {
    if (c.after === null && !c.parent) throw new Error('Нельзя автоматически восстановить удалённый мировой документ.');
    const doc = await fromUuid(c.uuid);
    const current = doc ? source(doc) : null;
    const matches = c.fields
      ? current && c.fields.every((f) => equal(read(current, f.path), f.after))
      : equal(current, c.after);
    if (!matches) throw new Error('После броска данные уже изменились. Автоматический откат остановлен; мастер должен согласовать последствия вручную.');
  }
  // Delete newly created parents before their granted conditions.
  for (const c of result.changes.filter((c) => c.before === null).reverse()) {
    const doc = await fromUuid(c.uuid);
    if (!doc) continue;
    const parentGrant = doc.flags?.pf2e?.grantedBy?.id;
    if (parentGrant && result.changes.some((p) => p.before === null && p.uuid === `${c.parent}.Item.${parentGrant}`)) continue;
    await doc.delete();
  }
  // Restore IDs and links, but do not run GrantItem preCreate a second time:
  // PF2e would generate new granted children in addition to the saved children.
  const groups = new Map();
  for (const c of result.changes.filter((c) => c.after === null)) {
    const key = `${c.parent}:${c.type}`;
    if (!groups.has(key)) groups.set(key, { parent: c.parent, type: c.type, sources: [] });
    groups.get(key).sources.push(c.before);
  }
  for (const g of groups.values()) {
    if (!g.parent) throw new Error('Нельзя автоматически восстановить удалённый мировой документ.');
    const parent = await fromUuid(g.parent);
    const sources = clone(g.sources);
    if (g.type === 'Item') for (const item of sources) if (item.system?.rules) item.system.rules = [];
    await parent.createEmbeddedDocuments(g.type, sources, { keepId: true });
    if (g.type === 'Item') for (const item of g.sources) {
      if (item.system?.rules) await parent.items.get(item._id)?.update({ 'system.rules': item.system.rules });
    }
  }
  for (const c of result.changes.filter((c) => c.fields)) {
    const doc = await fromUuid(c.uuid);
    await doc.update(patch(c.fields, 'before'));
  }
  for (const id of result.messages ?? []) {
    const message = game.messages.get(id);
    if (message) await message.update({ content: '<p><i>Последствия этого броска отменены перебросом.</i></p>' });
  }
}

// PF2e copies its flags when replacing a message with a reroll. Keep silent
// journals there so deleting the original roll does not discard its undo data.
const JOURNALS = 'hofDreadResults';
function embeddedResult(message, key) {
  const path = `${JOURNALS}.${key}`;
  return {
    id: `${message.id}:${key}`,
    getFlag: (_scope, field) => field === 'dreadResult' ? message.getFlag('pf2e', path) : undefined,
    setFlag: (_scope, field, value) => message.setFlag('pf2e', path + field.slice('dreadResult'.length), value),
    update: (data) => message.setFlag('pf2e', path, data[`flags.${ID}.dreadResult`]),
  };
}
export function findResult(key, sourceMessage = null) {
  if (sourceMessage) {
    const control = game.messages.get(sourceMessage.getFlag('pf2e', 'hofDreadControls')?.[key]);
    if (control?.getFlag(ID, 'dreadResult')?.key === key) return control;
    if (sourceMessage.getFlag('pf2e', JOURNALS)?.[key]) return embeddedResult(sourceMessage, key);
    // Older rolls stored their journal in a separate GM card.
    return sourceMessage.flags?.pf2e?.context?.isReroll ? findResult(key) : undefined;
  }
  for (const message of [...game.messages.contents].reverse()) {
    if (message.getFlag(ID, 'dreadResult')?.key === key) return message;
    if (message.getFlag('pf2e', JOURNALS)?.[key]) return embeddedResult(message, key);
  }
}
function forget(id) {
  clearTimeout(timers.get(id));
  timers.delete(id);
}
async function lockResult(message) {
  forget(message.id);
  if (game.user !== game.users.activeGM) return;
  const result = message.getFlag(ID, 'dreadResult');
  if (result?.status !== 'open') return;
  await message.setFlag(ID, 'dreadResult', { ...result, status: 'locked', changes: [], messages: [] });
}
function schedule(message) {
  forget(message.id);
  const result = message.getFlag(ID, 'dreadResult');
  if (result?.status !== 'open') return;
  const timer = setTimeout(() => serialResult(() => lockResult(message)), Math.max(0, result.expires - Date.now()));
  timer.unref?.();
  timers.set(message.id, timer);
}

export async function replaceResult(key, sourceMessage = null) {
  const message = findResult(key, sourceMessage);
  if (!message) return true;
  const result = message.getFlag(ID, 'dreadResult');
  if (result.status !== 'open' || result.expires <= Date.now()) {
    await lockResult(message);
    ui.notifications.warn(result.status === 'confirmed'
      ? 'Срыв уже применён мастером. Этот переброс не меняет его последствия.'
      : 'Окно автоматического отката Ужаса истекло. Сам переброс разрешён; его последствия Ужаса теперь согласует мастер.');
    return false;
  }
  try { await undoResult(result); }
  catch (error) {
    await lockResult(message);
    ui.notifications.error(error.message);
    return false;
  }
  forget(message.id);
  await message.update({ content: '<p>Ужас: старый результат отменён перебросом.</p>', [`flags.${ID}.dreadResult`]: { ...result, status: 'replaced', changes: [], messages: [] } });
  return true;
}

export async function saveResult(key, captured, deferred, sourceMessage = null) {
  const previous = findResult(key, sourceMessage)?.getFlag(ID, 'dreadResult');
  const result = { key, ...captured, deferred: deferred.map((a) => a.uuid), status: 'open', expires: previous?.expires ?? Date.now() + Math.clamp(S.rerollMinutes(), 1, 60) * 60000 };
  if (!deferred.length) {
    const source = sourceMessage ?? game.messages.get(key.split(':')[0]);
    if (!source) return;
    const journal = embeddedResult(source, key);
    const updates = { [`flags.pf2e.${JOURNALS}.${key}`]: result };
    if (source.flags?.pf2e?.context && !source.flags.pf2e.context.isReroll) updates['flags.pf2e.context.hofDreadKey'] = key;
    // A reroll can remove a pending meltdown; use its new silent journal now.
    if (source.getFlag('pf2e', 'hofDreadControls')?.[key]) updates[`flags.pf2e.hofDreadControls.-=${key}`] = null;
    await source.update(updates);
    schedule(journal);
    return;
  }
  const message = await ChatMessage.create({
    whisper: gmIds(),
    content: `<div class="hof-card"><p>Сначала решите вопрос с перебросом. Окно автоматического отката — ${S.rerollMinutes()} мин. от первого броска. Срыв не применяется до нажатия кнопки.</p>${deferred.length
      ? `<p><b>Срыв ожидает подтверждения:</b> ${deferred.map((a) => a.name).join(', ')}. До подтверждения эффекты и передышка не применяются.</p><button data-hof-action="dread-confirm" data-gm-only>Применить эффекты Срыва</button>`
      : '<button data-hof-action="dread-confirm" data-gm-only>Закрепить результат</button>'}</div>`,
    flags: { [ID]: { dreadResult: result } },
  });
  if (sourceMessage) await sourceMessage.update({
    [`flags.pf2e.hofDreadControls.${key}`]: message.id,
    ...(sourceMessage.flags?.pf2e?.context && !sourceMessage.flags.pf2e.context.isReroll ? { 'flags.pf2e.context.hofDreadKey': key } : {}),
  });
  schedule(message);
}

export async function confirmResult(message) {
  if (game.user !== game.users.activeGM) {
    ui.notifications.warn('Подтвердить результат должен активный ГМ.');
    return false;
  }
  const result = message.getFlag(ID, 'dreadResult');
  if (!result || !['open', 'locked'].includes(result.status)) return;
  // Close the rollback window before any irreversible effects, including damage.
  forget(message.id);
  await message.setFlag(ID, 'dreadResult', { ...result, status: 'confirmed', changes: [], messages: [] });
  for (const uuid of result.deferred) {
    const actor = await fromUuid(uuid);
    const dread = getDread(actor);
    if (dread?.getFlag('world', 'dreadPending') !== result.key) continue;
    await dread.unsetFlag('world', 'dreadPending');
    if (dreadValue(actor) >= 5 && !isImmune(actor)) await meltdown(actor);
  }
}

export function initResults() {
  registerChatAction('dread-confirm', ({ message }) => {
    if (!game.user.isGM) return false;
    if (game.user === game.users.activeGM) return serialResult(() => confirmResult(message));
    // Other GMs can press the button; only the active GM performs the effects.
    return message.setFlag(ID, 'dreadConfirmRequested', game.user.id);
  });
  if (game.user === game.users.activeGM) for (const message of game.messages.contents) {
    schedule(message);
    for (const key of Object.keys(message.getFlag('pf2e', JOURNALS) ?? {})) schedule(embeddedResult(message, key));
  }
}

export function onResultUpdate(message) {
  if (game.user !== game.users.activeGM) return;
  const request = message.getFlag(ID, 'dreadConfirmRequested');
  const result = message.getFlag(ID, 'dreadResult');
  if (!request || !game.users.get(request)?.isGM || !['open', 'locked'].includes(result?.status)) return;
  return serialResult(() => confirmResult(message));
}

export function onResultDeleted(message) {
  forget(message.id);
  for (const key of Object.keys(message.getFlag('pf2e', JOURNALS) ?? {})) forget(`${message.id}:${key}`);
  if (game.user !== game.users.activeGM) return;
  const result = message.getFlag(ID, 'dreadResult');
  if (!result) return;
  return serialResult(async () => {
    for (const uuid of result.deferred ?? []) {
      const dread = getDread(await fromUuid(uuid));
      if (dread?.getFlag('world', 'dreadPending') === result.key) await dread.unsetFlag('world', 'dreadPending');
    }
  });
}
