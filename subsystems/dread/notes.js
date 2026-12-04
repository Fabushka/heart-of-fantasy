// Cosmetic deduplication only: never modify degree adjustments or other notes.
export function dedupeDreadNotes(_document, html) {
  const root = html?.querySelectorAll ? html : html?.[0];
  if (!root?.querySelectorAll) return;
  // Keep separate roll sections (e.g. original and reroll) independent.
  for (const list of root.querySelectorAll('ul.notes')) {
    const seen = new Set();
    for (const note of list.querySelectorAll(':scope > .roll-note')) {
      const title = note.querySelector('strong')?.textContent?.trim() ?? '';
      if (!/^Ужас\s+[1-5]$/.test(title)) continue;
      const text = note.textContent.replace(/\s+/g, ' ').trim();
      if (!text.includes('Натуральный результат не выше Ужаса')) continue;
      const key = JSON.stringify([text, note.dataset.visibility ?? '']);
      if (seen.has(key)) note.remove();
      else seen.add(key);
    }
  }
}

export function dedupeActorNotes(app, html) {
  if (app.document?.documentName === 'Actor' || app.actor) dedupeDreadNotes(app, html);
}
