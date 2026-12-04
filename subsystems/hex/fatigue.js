import { ID } from '../../core/settings.js';
import { getState, saveState } from './state.js';
import { CONDITION } from '../../core/pf2e.js';

const LIMIT = 16 * 3600;
export function fatigueRemaining(st = getState(), time = game.time.worldTime) {
  const f = st.fatigue;
  if (!f) return LIMIT;
  return Math.max(0, LIMIT - Math.max(0, (f.pausedAt ?? time) - f.restedAt));
}
export function pauseFatigue(st, paused, time = game.time.worldTime) {
  st.fatigue ??= { restedAt: time, pausedAt: null, notified: false };
  const f = st.fatigue;
  if (paused && f.pausedAt === null) f.pausedAt = time;
  if (!paused && f.pausedAt !== null) {
    f.restedAt += Math.max(0, time - f.pausedAt);
    f.pausedAt = null;
  }
}
export async function resetFatigue() {
  if (!game.user.isGM) return;
  const st = getState(), time = game.time.worldTime;
  st.fatigue = { restedAt: time, pausedAt: st.hold ? time : null, notified: false };
  await saveState(st, { createJournal: false });
}
export async function checkFatigue() {
  if (!game.user.isGM) return false;
  const st = getState();
  if (!st.fatigue) {
    pauseFatigue(st, st.hold);
    await saveState(st, { createJournal: false });
    return false;
  }
  if (st.hold || st.fatigue.notified || fatigueRemaining(st) > 0) return false;
  const editor = game.pf2e?.TextEditor ?? foundry.applications.ux.TextEditor.implementation;
  const content = await editor.enrichHTML(`<section style="border:1px solid #a49d88;border-left:4px solid #659db8;background:rgba(177,202,215,0.22);color:inherit;padding:10px 12px;">
    <h2 style="display:flex;align-items:center;gap:8px;border:0;margin:0 0 8px;font-size:1.5em;font-weight:700;"><i class="fas fa-bed" aria-hidden="true"></i> Утомление</h2>
    <p style="margin:0 0 6px;">Прошло 16 часов без лагеря. Если особенности персонажа не позволяют избежать утомления, он получает состояние @UUID[${CONDITION.fatigued}]{Утомление}.</p>
  </section>`, { secrets: false });
  await ChatMessage.create({
    content,
    whisper: [], blind: false, speaker: { alias: 'Поход' },
    flags: { [ID]: { hexFatigueNotice: true } },
  });
  st.fatigue.notified = true;
  await saveState(st, { createJournal: false });
  return true;
}
