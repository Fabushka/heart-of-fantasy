import { getState, saveState } from './state.js';
import { newDay } from './panel.js';

// Expedition days start at 06:00 local game time, not at UTC midnight.
export function dayStart(time, hour, minute = 0, second = 0) {
  return time - hour * 3600 - minute * 60 - second - (hour < 6 ? 86400 : 0) + 6 * 3600;
}
export async function syncDay(time, clock) {
  if (!game.user.isGM) return false;
  const start = dayStart(time, clock.hour, clock.minute, clock.second);
  const st = getState();
  if (!Number.isFinite(st.clockDayStart)) {
    if (!st.today && !st.hold) return newDay({ days: st.day ? 0 : 1, automatic: true, clockStart: start });
    st.clockDayStart = start;
    await saveState(st);
    return true;
  }
  const days = Math.round((start - st.clockDayStart) / 86400);
  // Rewinding the clock is not a request to replay already handled days.
  if (days > 0) return newDay({ days, automatic: true, clockStart: start });
  if (days === 0 && !st.today && !st.hold) return newDay({ days: 0, automatic: true, clockStart: start });
  return false;
}
