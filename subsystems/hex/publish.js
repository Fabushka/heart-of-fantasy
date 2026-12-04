import { ID } from '../../core/settings.js';
import { getState, saveState, logLine } from './state.js';
import { describe } from './tables.js';
import { QUEUE } from './data.js';

// Remove secrets BEFORE enrichment as well as afterwards: a revealed secret is
// still GM material for this action, and must never enter the public message.
export function playerContent(html) {
  const root = document.createElement('div');
  root.innerHTML = html ?? '';
  root.querySelectorAll('.secret, [data-gm-only], script, style, iframe').forEach(node => node.remove());
  return root.innerHTML;
}

export async function publishEvent({ data }) {
  if (!game.user.isGM || getState().hold) return false;
  const st = getState();
  const selected = data.scope === 'day' ? st.today : data.scope === 'hex' ? st.lastEntry?.biomeResult : null;
  if (!selected || (data.table && selected.tableId !== data.table) || (data.result && selected.resultId !== data.result)) {
    ui.notifications.warn('Эта карточка уже не актуальна. Используйте последнее событие.'); return false;
  }
  if (selected.publishedMessageId) {
    ui.notifications.info('Это событие уже опубликовано для игроков.'); return false;
  }
  const result = selected.tableId ? game.tables.get(selected.tableId)?.results.get(selected.resultId) : null;
  const uuid = selected.uuid || (result && describe(result).uuid);
  let page = uuid ? await fromUuid(uuid) : null;
  if (page?.documentName === 'JournalEntry') {
    const pages = page.pages.contents.filter(p => p.type === 'text');
    if (pages.length !== 1) {
      ui.notifications.warn('Укажите в результате таблицы конкретную страницу события, а не журнал целиком.'); return false;
    }
    page = pages[0];
  }
  if (page?.documentName !== 'JournalEntryPage' || page.type !== 'text') {
    ui.notifications.warn('Текст события не найден: нужна ссылка на текстовую страницу журнала.'); return false;
  }
  const source = playerContent(page.text?.content);
  const check = document.createElement('div'); check.innerHTML = source;
  if (!check.textContent.trim() && !check.querySelector('img, video, audio')) {
    ui.notifications.warn('В событии нет открытого текста для игроков.'); return false;
  }
  const editor = game.pf2e?.TextEditor ?? foundry.applications.ux.TextEditor.implementation;
  const content = playerContent(await editor.enrichHTML(source, { secrets: false, relativeTo: page }));
  const message = await ChatMessage.create({
    content: `<div class="hof-card hof-hex"><header><h3>Событие</h3></header>${content}</div>`,
    whisper: [], blind: false, speaker: { alias: 'Поход' },
    flags: { [ID]: { hexPublicEvent: true } },
  });
  selected.publishedMessageId = message.id;
  if (data.scope === 'day') {
    if (!selected.done && selected.kind === 'vne' && QUEUE[st.queueIndex]?.id === selected.queueId) st.queueIndex += 1;
    selected.done = true;
  }
  logLine(st, `Событие опубликовано для игроков: ${page.name}.`);
  await saveState(st);
  return true;
}
