import { ID } from "../../core/settings.js";
import { BIOMES, AUREOLES } from "./data.js";
import { TERRAIN, esc, coords, region, cellData, offsetCoord, coordOffset, saveRegion, validateRegion, findJournal } from "./region.js";

const COLORS = { LES: 0x538346, BOL: 0x73754b, BER: 0xcdbb79, LUG: 0x9bb95c, GOR: 0x948a7e, LED: 0xaed9e6, PUS: 0xd4a454, VOD: 0x498fb1, DOR: 0xb68156 };
const options = (values, selected) => values.map(([v, label]) => `<option value="${esc(v)}" ${v === selected ? "selected" : ""}>${esc(label)}</option>`).join("");
let editor;

export function openEditor() {
  if (!game.user.isGM) return;
  if (!canvas.ready || !canvas.grid.isHexagonal || canvas.grid.columns) return ui.notifications.warn("Откройте карту с гексами по рядам (Hexagonal Rows).");
  if (editor) return editor.render({ force: true });
  class RegionEditor extends foundry.applications.api.ApplicationV2 {
    static DEFAULT_OPTIONS = { id: "hof-hex-editor", classes: ["hof-hex-editor"], window: { title: "Разметка региона · только ГМ", resizable: true }, position: { width: 380, height: "auto" } };
    constructor() {
      super();
      this.scene = canvas.scene;
      this.data = region(); this.undo = []; this.selected = new Set(); this.mode = this.data.origin ? "inspect" : "origin";
      this.biome = "LES"; this.terrain = "normal"; this.labels = true; this.painting = false;
      this.overlay = new PIXI.Container();
      this.overlay.eventMode = "static";
      this.overlay.hitArea = canvas.dimensions.rect;
      canvas.stage.addChild(this.overlay);
      this.overlay.on("pointerdown", e => this.pointer(e, true));
      this.overlay.on("pointermove", e => { if (this.painting) this.pointer(e, false); });
      this.overlay.on("pointerup", () => { this.painting = false; this.render(); });
      this.overlay.on("pointerupoutside", () => { this.painting = false; this.render(); });
      this.sceneHook = Hooks.on("canvasTearDown", () => this.close());
      this.dropHook = Hooks.on("dropCanvasData", (target, dropped) => {
        if (target.scene?.id !== this.scene.id || !["JournalEntry", "JournalEntryPage"].includes(dropped.type)) return;
        const coord = offsetCoord(canvas.grid.getOffset({ x: dropped.x, y: dropped.y }), this.data.origin);
        if (coord) this.addDropped(coord, dropped).catch(e => ui.notifications.error(e.message));
        return false;
      });
      this.draw();
    }
    checkpoint() { this.undo.push(structuredClone(this.data)); if (this.undo.length > 30) this.undo.shift(); }
    patch(coord, changes) { this.data.cells[coord] = { ...this.data.cells[coord], ...changes }; }
    async addDropped(coord, dropped) {
      const doc = await fromUuid(dropped.uuid);
      if (!doc || !["JournalEntry", "JournalEntryPage"].includes(doc.documentName)) return;
      this.checkpoint();
      const stories = [...cellData(coord, this.data).stories];
      if (!stories.some(s => s.uuid === doc.uuid)) stories.push({ id: doc.name.match(/^(?:Г-\d+|СЛОТ-\d+)/)?.[0], name: doc.name, uuid: doc.uuid });
      this.patch(coord, { stories }); this.selected = new Set([coord]); this.draw(); this.render();
    }
    pointer(event, down) {
      if (down && event.button !== undefined && event.button !== 0) return;
      event.stopPropagation();
      const p = event.getLocalPosition(canvas.stage), offset = canvas.grid.getOffset(p);
      if (this.mode === "origin") {
        if (!down) return;
        this.checkpoint(); this.data.origin = { i: offset.i, j: offset.j }; this.mode = "inspect";
        this.draw(); this.render(); return;
      }
      const coord = offsetCoord(offset, this.data.origin);
      if (!coord) return;
      if (down) { this.painting = ["brush", "select", "erase"].includes(this.mode); this.checkpoint(); }
      if (this.mode === "inspect") this.selected = new Set([coord]);
      if (this.mode === "select") this.selected.add(coord);
      if (this.mode === "brush") this.apply([coord]);
      if (this.mode === "erase") this.patch(coord, { biome: null, terrain: null, unmapped: true });
      this.draw(); if (down) this.render();
    }
    apply(list = [...this.selected]) {
      for (const coord of list) {
        const patch = {};
        if (this.biome !== "keep") { patch.biome = this.biome === "none" ? null : this.biome; patch.unmapped = false; }
        if (this.terrain !== "keep") patch.terrain = this.terrain;
        this.patch(coord, patch);
      }
    }
    draw() {
      if (!this.overlay || this.overlay.destroyed || !canvas.ready) return;
      for (const child of this.overlay.removeChildren()) child.destroy();
      if (!this.data.origin) return;
      const graphics = new PIXI.Graphics(); graphics.eventMode = "none"; this.overlay.addChild(graphics);
      for (const coord of coords()) {
        const offset = coordOffset(coord, this.data.origin), cell = cellData(coord, this.data);
        const vertices = canvas.grid.getVertices(offset), center = canvas.grid.getCenterPoint(offset);
        const missing = cell.biome === undefined || !cell.terrain;
        graphics.lineStyle(this.selected.has(coord) ? 3 : 1, this.selected.has(coord) ? 0xffffff : 0x222222, 0.9);
        graphics.beginFill(COLORS[cell.biome] ?? 0x888888, 0.30).drawPolygon(vertices.flatMap(p => [p.x, p.y])).endFill();
        if (missing) { graphics.lineStyle(2, 0xffd477, 0.8); graphics.moveTo(vertices[0].x, vertices[0].y); graphics.lineTo(vertices[3].x, vertices[3].y); }
        if (this.labels) {
          const text = new PIXI.Text(`${coord}${cell.stories.length ? " ◆" : ""}\n${cell.terrain ? TERRAIN[cell.terrain].name[0] : "?"}${cell.auras.length ? " ◯" : ""}`, { fontSize: Math.max(11, canvas.grid.size / 6), fill: 0xffffff, stroke: 0x111111, strokeThickness: 3, align: "center" });
          text.anchor.set(0.5); text.position.set(center.x, center.y); text.eventMode = "none"; this.overlay.addChild(text);
        }
      }
    }
    async _renderHTML() {
      const selected = [...this.selected], coord = selected.length === 1 ? selected[0] : null, cell = coord ? cellData(coord, this.data) : null;
      const div = document.createElement("div");
      div.innerHTML = `<p class="hof-help">${this.mode === "origin" ? "Нажмите на ячейку A1 на карте." : "Клик — карточка гекса. Кисть и выделение работают с зажатой левой кнопкой. Журнал можно перетащить на гекс."}</p>
        <div class="hof-clock-buttons"><button data-do="origin">Указать A1</button><button data-do="bind">Выделенный токен — партия</button></div>
        <p class="hof-help">Токен: ${esc(this.scene.tokens.get(this.data.tokenId)?.name ?? "не выбран")} · A1: ${this.data.origin ? `${this.data.origin.i}, ${this.data.origin.j}` : "не задана"}</p>
        <p class="hof-help">После привязки проверьте G2 (высадка) и F18 (город). Ряд A должен быть сдвинут вправо относительно B.</p>
        <label>Инструмент<select name="mode">${options([["inspect", "Карточка гекса"], ["brush", "Кисть"], ["select", "Выделить несколько"], ["erase", "Очистить биом и местность"]], this.mode)}</select></label>
        <label>Биом<select name="biome">${options([["keep", "Не менять"], ["none", "Без биомного события"], ...Object.entries(BIOMES)], this.biome)}</select></label>
        <label>Местность<select name="terrain">${options([["keep", "Не менять"], ...Object.entries(TERRAIN).map(([k, v]) => [k, v.name])], this.terrain)}</select></label>
        <div class="hof-clock-buttons"><button data-do="apply" ${selected.length ? "" : "disabled"}>Применить к ${selected.length} гексам</button><button data-do="clear">Снять выделение</button></div>
        <label><input type="checkbox" name="labels" ${this.labels ? "checked" : ""}> Координаты и отметки · ◆ сюжет · ◯ ореол · / не размечен</label>
        ${cell ? `<details open><summary>${coord} · ${esc(BIOMES[cell.biome] ?? "без биома")} · ${esc(TERRAIN[cell.terrain]?.name ?? "местность не задана")}</summary>
          ${cell.stories.map((s, i) => `<div class="hof-story-row"><button data-do="open" data-uuid="${esc(s.uuid || findJournal(s.id) || "")}">${esc(s.name)}</button><button data-do="remove" data-index="${i}" aria-label="Убрать привязку">×</button></div>`).join("") || "<p>Сюжетных точек нет.</p>"}
          <button data-do="story">Добавить из журналов</button>
          <details><summary>Ореолы</summary>${AUREOLES.map(a => `<label><input type="checkbox" data-aura="${a.id}" ${cell.auras.includes(a.id) ? "checked" : ""}> ${esc(a.name)} (${a.id})</label>`).join("")}</details></details>` : ""}
        <div class="hof-clock-buttons"><button data-do="undo" ${this.undo.length ? "" : "disabled"}>Отменить правку</button><button data-do="export">Экспорт</button><button data-do="import">Импорт</button></div>
        <input type="file" name="import" accept=".json,application/json" hidden>
        <button data-do="save" class="hof-primary">Сохранить разметку</button><p class="hof-help">Закрытие без сохранения отменяет правки. Поход и таблицы не меняются.</p>`;
      return div;
    }
    _replaceHTML(result, content) {
      content.replaceChildren(result);
      content.querySelectorAll("select,input").forEach(input => input.addEventListener("change", async () => {
        if (input.dataset.aura) {
          const coord = [...this.selected][0]; this.checkpoint();
          const auras = [...content.querySelectorAll("[data-aura]:checked")].map(el => el.dataset.aura); this.patch(coord, { auras });
          this.render();
        } else if (input.name === "labels") this.labels = input.checked;
        else if (input.name === "import") {
          try { const file = input.files[0]; if (!file) return; if (file.size > 1000000) throw new Error("Файл слишком большой."); const data = validateRegion(JSON.parse(await file.text())); this.checkpoint(); this.data = { ...data, tokenId: this.data.tokenId }; this.render(); }
          catch (e) { ui.notifications.error(e.message); }
        } else this[input.name] = input.value;
        this.draw();
      }));
      content.querySelectorAll("[data-do]").forEach(button => button.addEventListener("click", async () => {
        try {
          const action = button.dataset.do;
          if (action === "origin") this.mode = "origin";
          if (action === "bind") { const token = canvas.tokens.controlled[0]; if (!token) return ui.notifications.warn("Сначала выделите токен партии, затем откройте разметку."); this.checkpoint(); this.data.tokenId = token.id; }
          if (action === "clear") this.selected.clear();
          if (action === "apply") { this.checkpoint(); this.apply(); }
          if (action === "undo" && this.undo.length) this.data = this.undo.pop();
          if (action === "remove") { this.checkpoint(); const coord = [...this.selected][0]; this.patch(coord, { stories: cellData(coord, this.data).stories.filter((_, i) => i !== Number(button.dataset.index)) }); }
          if (action === "story") await this.chooseStory([...this.selected][0]);
          if (action === "open") { const doc = button.dataset.uuid ? await fromUuid(button.dataset.uuid) : null; if (!doc) return ui.notifications.warn("Журнал не найден."); if (doc.documentName === "JournalEntryPage") doc.parent.sheet.render(true, { pageId: doc.id }); else doc.sheet.render(true); }
          if (action === "import") { content.querySelector('[name="import"]').click(); return; }
          if (action === "export") { const a = document.createElement("a"), url = URL.createObjectURL(new Blob([JSON.stringify(this.data, null, 2)], { type: "application/json" })); a.href = url; a.download = "hex-region.json"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
          if (action === "save") { if (!this.data.origin) throw new Error("Сначала укажите A1."); await saveRegion(this.data, this.scene); this.undo = []; ui.notifications.info("Разметка региона сохранена."); }
          this.draw(); this.render();
        } catch (e) { ui.notifications.error(e.message); }
      }));
    }
    async chooseStory(coord) {
      const docs = game.journal.contents.flatMap(j => [[j.uuid, j.name], ...j.pages.contents.map(p => [p.uuid, `${j.name} → ${p.name}`])]);
      const uuid = await foundry.applications.api.DialogV2.wait({ window: { title: `Сюжетная точка · ${coord}` }, content: `<label>Журнал или страница<select name="uuid">${options(docs, "")}</select></label>`, buttons: [{ action: "add", label: "Добавить", callback: (_, b) => b.form.elements.uuid.value }, { action: "cancel", label: "Отмена" }], rejectClose: false });
      if (uuid && uuid !== "cancel") await this.addDropped(coord, { uuid });
    }
    async close(options) {
      Hooks.off("canvasTearDown", this.sceneHook); Hooks.off("dropCanvasData", this.dropHook);
      this.overlay?.destroy({ children: true }); this.overlay = null; editor = null;
      return super.close(options);
    }
  }
  editor = new RegionEditor(); return editor.render({ force: true });
}
