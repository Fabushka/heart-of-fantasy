// Рост Ужаса и разбор бросков в чате.
import { DEGREES, DEGREE_RU, levelDC, whisperGM, sceneOf } from "../../core/pf2e.js";
import { S } from "./settings.js";
import { MAX_DREAD, TAG, getDread, dreadValue, isPC, isEnemy, partyInZone, setDread } from "./state.js";
import { meltdown, isImmune, sweepExpiredImmunity } from "./meltdown.js";
import {
  effectiveDegree, triggerScare, resolveScareRoll, resolveEscape, dreadCheck, checkScareEnd,
} from "./scares/engine.js";
import { resolveAffliction } from "./scares/afflictions.js";
import { captureResult, replaceResult, saveResult, serialResult, findResult } from "./results.js";

const CHECK_TYPES = new Set([
  "attack-roll", "check", "counteract-check", "flat-check",
  "initiative", "perception-check", "saving-throw", "skill-check",
]);

function currentTick() {
  const c = game.combat;
  return c?.started ? `${c.id}:${c.round}` : null; // вне боя лимита нет
}

// tick = null — без лимита (ручное начисление). Возвращает { from, to } или null.
async function addDread(actor, tick = null) {
  const eff = getDread(actor);
  if (!eff) return null;
  if (S.oncePerRound() && tick && eff.getFlag("world", "dreadTick") === tick) return null;
  const from = eff.system.badge?.value ?? 1;
  const to = Math.min(from + 1, MAX_DREAD);
  const update = { "system.badge.value": to };
  if (tick) update["flags.world.dreadTick"] = tick;
  await eff.update(update);
  return { from, to };
}

export async function applyDread(actors, trigger, tick, pending = null) {
  const lines = [];
  const breaking = [];
  for (const a of actors) {
    if (getDread(a)?.getFlag("world", "dreadPending")) continue;
    const res = await addDread(a, tick);
    if (!res) continue;
    const atMax = res.to >= MAX_DREAD;
    const immune = atMax && isImmune(a);
    if (atMax && !immune) breaking.push(a);
    const tail = !atMax ? "" : immune ? " — на пределе, держится (передышка)" : " — <b>Срыв</b>!";
    lines.push(res.from === res.to ? `${a.name}: Ужас на пределе${tail}` : `${a.name}: Ужас ${res.from} → ${res.to}${tail}`);
  }
  if (lines.length && S.announce()) {
    await ChatMessage.create({
      content: `<div class="hof-card hof-result hof-growth"><p><i>${trigger}. Страх расползается.</i></p><p>${lines.join("<br>")}</p></div>`,
    });
  }
  for (const a of breaking) {
    if (pending) {
      await getDread(a).setFlag("world", "dreadPending", pending.key);
      pending.actors.push(a);
    } else await meltdown(a);
  }
}

// ---------- Подавить ужас / Предотвратить панику ----------
async function resolveCalm(ctx, roller, nat, kind) {
  const dv = dreadValue(roller);
  if (!dv) return;
  const deg = effectiveDegree(ctx, nat, dv);
  if (deg === null) return;
  const title = kind === "stifle" ? "Подавить ужас" : "Предотвратить панику";
  const scene = sceneOf(roller);
  let text;
  if (deg >= 2) {
    const nv = Math.max(1, dv - (deg === 3 ? 2 : 1));
    await setDread(roller, nv);
    text = nv === dv ? "Ужас и так на минимуме." : `Ужас ${dv} → ${nv}.`;
  } else if (deg === 1) {
    text = "Ужас не отступает.";
  } else {
    text = "Паника вырывается наружу — Испуг!";
  }
  await ChatMessage.create({ content: `<div class="hof-card hof-result hof-deg-${deg}"><p><b>${roller.name}: ${title}</b> — ${DEGREE_RU[deg]}. ${text}</p></div>` });
  if (deg >= 2) await checkScareEnd(scene);
  if (deg === 0) await triggerScare(partyInZone(scene), scene, title);
}

// ---------- страховка: правило диапазона не сработало ----------
async function remindRange(ctx, roller, nat) {
  if (!ctx.dc || ctx.outcome !== ctx.unadjustedOutcome) return; // степень уже скорректирована
  const own = dreadValue(roller);
  if (isPC(roller) && own > 1 && nat > 1 && nat <= own && ctx.outcome !== "criticalFailure") {
    await whisperGM(`<p><b>Ужас (для ГМ): автоматика не сработала</b><br>${roller.name}: натуральная ${nat} при Ужасе ${own} — понизьте степень успеха на ступень.</p>`);
  }
}

// ---------- сообщения в чате ----------
export function onMessage(message) {
  if (game.users.activeGM !== game.user || !CHECK_TYPES.has(message.flags?.pf2e?.context?.type)) return;
  return serialResult(() => handleMessage(message));
}

const specialCheck = (ctx) => (ctx.options ?? []).some((o) => [TAG.stifle, TAG.panic, TAG.scare, TAG.escape, TAG.affliction].includes(o));
function relevantCheck(ctx, actor, scene) {
  return specialCheck(ctx) || (isPC(actor) && !!getDread(actor)) || (isEnemy(actor) && partyInZone(scene).length > 0);
}
function mayChange(ctx, actor, nat) {
  return specialCheck(ctx) || ctx.isReroll || ctx.outcome === 'criticalFailure' || (isEnemy(actor) && ctx.outcome === 'criticalSuccess') ||
    (ctx.dc && ctx.outcome === ctx.unadjustedOutcome && nat > 1 && nat <= dreadValue(actor));
}

async function handleMessage(message) {
  if (game.users.activeGM !== game.user) return; // считает только один активный ГМ
  const original = message.flags?.pf2e?.context;
  const ctx = original ? { ...original } : null;
  if (!ctx || !CHECK_TYPES.has(ctx.type)) return;

  const d20 = message.rolls?.[0]?.dice?.find((d) => d.faces === 20);
  const nat = d20?.total; // при удаче/неудаче (2d20kh/kl) — оставленный кубик
  const roller = message.actor;
  if (!nat || !roller) return;

  const key = ctx.hofDreadKey ?? message.id;
  const previous = findResult(key, message);
  const scene = game.scenes.get(message.speaker?.scene) ?? canvas.scene;
  if (!previous && !relevantCheck(ctx, roller, scene)) return;
  if (!ctx.isReroll && previous) return;
  if (ctx.isReroll && !await replaceResult(key, message)) return;
  const pending = { key, actors: [] };
  const captured = mayChange(ctx, roller, nat) ? await captureResult(async () => {
    await correctReroll(ctx, nat, message.rolls?.[0]?.total, roller);
    await processCheck(message, ctx, roller, nat, pending);
  }, { actors: [roller, ...partyInZone(scene)] }) : { changes: [], messages: [] };
  await saveResult(key, captured, pending.actors, message);
}

// PF2e copies filtered degree adjustments from the original roll. Re-evaluate
// only our own adjustment against the kept die; retain other PF2e adjustments.
export function rerollDegree(ctx, nat, total, dread, dreadName = 'Ужас') {
  if (!ctx.isReroll || !Number.isFinite(total) || !Number.isFinite(ctx.dc?.value)) return null;
  const clamp = (v) => Math.max(0, Math.min(3, v));
  const delta = total - ctx.dc.value;
  let base = delta >= 10 ? 3 : delta >= 0 ? 2 : delta <= -10 ? 0 : 1;
  base = clamp(base + (nat === 20 ? 1 : nat === 1 ? -1 : 0));
  const adjustments = { ...(ctx.dosAdjustments ?? {}) };
  for (const [key, value] of Object.entries(adjustments)) {
    if (value.label === dreadName && value.amount === -1) delete adjustments[key];
  }
  if (dread > 1 && nat > 1 && nat <= dread && !adjustments.all) adjustments.all = { label: dreadName, amount: -1 };
  let degree = base;
  for (const key of ['all', ...DEGREES]) {
    const adjustment = adjustments[key];
    if (!adjustment?.amount || !adjustment.label || (key !== 'all' && key !== DEGREES[base])) continue;
    if ((base === 3 && adjustment.amount === 1) || (base === 0 && adjustment.amount === -1)) continue;
    degree = typeof adjustment.amount === 'number' ? clamp(base + adjustment.amount) : DEGREES.indexOf(adjustment.amount);
    break;
  }
  return { outcome: DEGREES[degree], unadjustedOutcome: DEGREES[base], hofDegreeResolved: true };
}

async function correctReroll(ctx, nat, total, actor) {
  const corrected = rerollDegree(ctx, nat, total, dreadValue(actor), getDread(actor)?.name);
  if (!corrected) return;
  if (corrected.outcome !== ctx.outcome) await whisperGM(`<p><b>Ужас: переброс ${actor.name}.</b> Скопированная корректировка старого броска больше не подходит. Последствия применены по степени «${DEGREE_RU[DEGREES.indexOf(corrected.outcome)]}».</p>`);
  Object.assign(ctx, corrected);
}

// Common entry for ordinary checks and Target Helper saves.
async function processCheck(message, ctx, roller, nat, pending) {

  const options = ctx.options ?? [];
  if (options.includes(TAG.stifle)) await resolveCalm(ctx, roller, nat, "stifle");
  else if (options.includes(TAG.panic)) await resolveCalm(ctx, roller, nat, "panic");
  else if (options.includes(TAG.scare)) await resolveScareRoll(ctx, roller, nat);
  else if (options.includes(TAG.escape)) await resolveEscape(ctx, roller, nat);
  else if (options.includes(TAG.affliction)) {
    const key = options.find((o) => o.startsWith(`${TAG.affliction}:`))?.slice(TAG.affliction.length + 1);
    const deg = effectiveDegree(ctx, nat, dreadValue(roller));
    if (key && deg !== null) await resolveAffliction(roller, key, deg);
  } else await remindRange(ctx, roller, nat);

  // Рост Ужаса: итоговая степень успеха, а не натуральный кубик
  if (ctx.type === "flat-check" && !S.flatChecks()) return;
  let trigger = null;
  if (ctx.outcome === "criticalFailure" && isPC(roller) && getDread(roller)) trigger = `${roller.name}: критический провал`;
  else if (ctx.outcome === "criticalSuccess" && isEnemy(roller)) trigger = `${roller.name}: критический успех`;
  if (!trigger) return;

  const scene = game.scenes.get(message.speaker?.scene) ?? canvas.scene;
  let targets;
  if (S.scope() === "party") {
    targets = partyInZone(scene);
  } else {
    const origin = ctx.origin?.actor ? fromUuidSync(ctx.origin.actor) : null;
    const who = isPC(roller) ? roller : [message.target?.actor, origin].find((a) => a && isPC(a));
    targets = who && getDread(who) ? [who] : [];
  }
  if (!targets.length) return;

  // Секретная проверка: не выдаём результат игрокам
  const secret = !!message.blind || (message.whisper?.length ?? 0) > 0;
  if (secret) {
    await whisperGM(`<p><b>Ужас (для ГМ):</b> ${trigger} в секретной проверке. Автоматически не начислено.</p>`);
    return;
  }
  await applyDread(targets, trigger, currentTick(), pending);
}

// Target Helper hooks are local to the rolling client. Its persisted flags are
// replicated to the active GM; updateChatMessage below covers player rolls too.
const toolbeltSeen = new Map();
function toolbeltData(message) { return message.flags?.['pf2e-toolbelt']?.targetHelper; }
export function onToolbeltSave({ message }) {
  // rollSave runs before Toolbelt writes the flags: the update is authoritative.
  if (game.users.activeGM === game.user) return onToolbeltUpdate(message);
}
export function onToolbeltUpdate(message, changed = null) {
  if (game.users.activeGM !== game.user || !toolbeltData(message)) return;
  if (changed && !Object.keys(changed).some((k) => k.startsWith('flags.pf2e-toolbelt') || (k === 'flags' && changed.flags?.['pf2e-toolbelt']))) return;
  return serialResult(async () => {
    const helper = toolbeltData(message);
    if (!helper) return;
    for (const [variantId, variant] of Object.entries(helper.saveVariants ?? {})) {
      for (const [targetId, data] of Object.entries(variant.saves ?? {})) {
        const key = `${message.id}:${variantId}:${targetId}`;
        const fingerprint = JSON.stringify([data.roll, data.rerolled ?? null]);
        if (toolbeltSeen.get(key) === fingerprint) continue;
        toolbeltSeen.set(key, fingerprint);
        if (game.users.activeGM !== game.user) continue;
        const tokenUuid = [...(helper.targets ?? []), ...(helper.splashTargets ?? [])].find((u) => u.endsWith(`.${targetId}`));
        const target = tokenUuid ? await fromUuid(tokenUuid) : null;
        const roller = target?.actor;
        if (!roller || !data.die) continue;
        const ctx = {
          type: 'saving-throw', outcome: data.success, unadjustedOutcome: data.unadjustedOutcome,
          options: helper.options ?? [], dc: { value: variant.dc }, isReroll: !!data.rerolled,
          origin: { actor: helper.author }, dosAdjustments: data.dosAdjustments,
        };
        if (!findResult(key, message) && !relevantCheck(ctx, roller, target.parent ?? canvas.scene)) continue;
        if (data.rerolled && !await replaceResult(key, message)) continue;
        const pending = { key, actors: [] };
        const proxy = { speaker: { scene: target.parent?.id }, blind: !!data.private, whisper: [], target: { actor: message.actor } };
        const captured = mayChange(ctx, roller, data.die) ? await captureResult(async () => {
          await correctReroll(ctx, data.die, data.value, roller);
          await processCheck(proxy, ctx, roller, data.die, pending);
        }, { actors: [roller, ...partyInZone(target.parent ?? canvas.scene)] }) : { changes: [], messages: [] };
        await saveResult(key, captured, pending.actors, message);
      }
    }
  });
}

export function primeToolbelt() {
  toolbeltSeen.clear();
  for (const message of game.messages.contents) {
    for (const [variant, value] of Object.entries(toolbeltData(message)?.saveVariants ?? {})) {
      for (const [target, data] of Object.entries(value.saves ?? {})) {
        toolbeltSeen.set(`${message.id}:${variant}:${target}`, JSON.stringify([data.roll, data.rerolled ?? null]));
      }
    }
  }
}

export function forgetToolbelt(message) {
  for (const key of toolbeltSeen.keys()) if (key.startsWith(`${message.id}:`)) toolbeltSeen.delete(key);
}

// ---------- бой ----------
const seenRounds = new Map();
export async function onCombatUpdate(combat, changed) {
  if (game.users.activeGM !== game.user) return;
  if (!("round" in changed) && !("turn" in changed)) return;
  const party = combat.combatants.map((c) => c.actor).filter((a) => a && isPC(a) && getDread(a));
  await sweepExpiredImmunity(party);

  if (!S.roundCheck() || !("round" in changed)) return;
  const prev = seenRounds.get(combat.id) ?? changed.round - 1;
  seenRounds.set(combat.id, changed.round);
  if (changed.round < 2 || changed.round <= prev) return; // старт боя или откат раунда
  await dreadCheck(party, combat.scene ?? canvas.scene, `конец раунда ${changed.round - 1}`);
}

// ---------- действия игроков ----------
export async function rollCalm(actor, kind) {
  const a = actor ?? game.user.character;
  if (!a) return ui.notifications.warn("Выделите своего персонажа.");
  if (!getDread(a)) return ui.notifications.warn(`${a.name} не в зоне ужаса.`);
  const inCombat = !!game.combat?.started && game.combat.combatants.some((c) => c.actor === a);
  if (kind === "stifle" && inCombat) return ui.notifications.warn("В бою используйте «Предотвратить панику».");
  if (kind === "panic" && !game.combat?.started) {
    return ui.notifications.warn("Предотвратить панику — только в бою. Вне боя: «Подавить ужас».");
  }
  await a.getStatistic("will").roll({
    dc: { value: levelDC(a.level), label: "Стандартный DC уровня" },
    label: kind === "stifle" ? "Подавить ужас" : "Предотвратить панику",
    extraRollOptions: [kind === "stifle" ? TAG.stifle : TAG.panic],
    ...(kind === "stifle" ? { traits: ["concentrate"] } : {}),
  });
}
