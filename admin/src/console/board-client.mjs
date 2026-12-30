/**
 * Issue #1294: a project's roadmap board, dragged. The lanes of the Roadmap tab (`.rm-lanes[data-roadmap-board]`, drawn
 * for an operator on a console that takes changes) become SortableJS lists that share their items: an item is dragged
 * to another lane, or up and down in its own, with the place it will land shown while it moves; several picked with
 * Cmd (a Mac) or Ctrl held move together (SortableJS's MultiDrag), and a lane scrolls the page as an item nears its edge (AutoScroll).
 * Bundled with SortableJS into `/static/board.js` (`.github/scripts/board-assets.mjs`), loaded by the console's script
 * on that page alone and not on a phone, where each item's Move menu is the way (`roadmap.mjs`).
 *
 * WHAT A DROP SENDS. Nothing is decided here: a drop names its items (`ref`, or `refs` for several, in the order they
 * stand), the lane it landed in, and where in it, as the item it now stands above (`above`), else the one it stands
 * below (`below`), else nothing (an empty lane). Never a number: the page may show a lane cut by the repository filter
 * or the row bound, where a count of what is drawn is not the item's place in the lane, while the item it landed next
 * to is. `move(body)` is the console script's, which previews and confirms it (`boardMove` in script.mjs) and draws
 * the board again from the server, so a drop the roadmap refuses never stays where it was dropped.
 *
 * A CENTRAL LIST'S BOARD (Projects > Lists, `.rm-lanes[data-list-board]`) is dragged the same way, and its drop names the
 * list (`list`) where a project's names the project: the script sends it as `list-move`, the same rules (`list-actions.mjs`).
 *
 * UNDER THE CONSOLE'S CSP (`script-src 'self'; style-src 'self'`): SortableJS sets every style through the CSSOM and
 * injects no `<style>` (measured in the pinned Chrome, #1294). `forceFallback`: the drag follows the pointer with
 * SortableJS's own clone, on pointer events, rather than the browser's drag and drop, the same on every browser, and the
 * board's browser check drags it with plain mouse events (`.github/scripts/console-roadmap-drag-browser.mjs`).
 */
import Sortable from "sortablejs/modular/sortable.complete.esm.js";

/** What a pointer down on these starts no drag from: links, controls, the Move fold, what an item depends on. SortableJS splits it at each comma, so no selector here holds one. */
const NOT_A_HANDLE = "a:not(.rg-i):not(.ll-i), button, summary, select, input, textarea, label, details.rm-move, .rm-deps, [data-fixed]";

/** The click a browser makes where a drag that began on an item's link ends: not a press on the link. */
const noClick = (ev) => { ev.preventDefault(); ev.stopPropagation(); };

export function mountBoard({ root, move }) {
  if (!root || typeof move !== "function") return null;
  const project = root.getAttribute("data-roadmap-board");
  // A list's id, named apart from the lanes' lists below, which a drop's handler sees under their own names.
  const listId = project ? null : root.getAttribute("data-list-board");
  if (!project && !listId) return null;
  const group = project ? `rm-board-${project}` : `rm-list-${listId}`;
  const lists = [];
  for (const lane of root.querySelectorAll(".rm-lane[data-lane]")) {
    let list = lane.querySelector(".rm-items[data-lane]");
    // An empty lane draws a sentence and no list: one is made for it, so an item can be dropped there.
    if (!list) {
      list = document.createElement("ol");
      list.className = "rm-items rm-items--drop";
      list.setAttribute("data-lane", lane.getAttribute("data-lane"));
      lane.append(list);
    }
    lists.push(list);
  }
  const sortables = lists.map((list) => Sortable.create(list, {
    group,
    draggable: "li.rm-item[data-ref]:not([data-fixed])",
    filter: NOT_A_HANDLE,
    preventOnFilter: false,
    forceFallback: true,
    fallbackTolerance: 4,
    animation: 150,
    ghostClass: "rm-ghost",
    chosenClass: "rm-chosen",
    dragClass: "rm-dragging",
    multiDrag: true,
    // Cmd on a Mac and Ctrl elsewhere toggle one item into the pick; Shift would pick the run between two items
    // (SortableJS's range), so items apart in one lane could not be picked alone.
    multiDragKey: /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || "") ? "Meta" : "Ctrl",
    selectedClass: "rm-picked",
    scroll: true,
    bubbleScroll: true,
    onStart: () => { root.classList.add("rm-lanes--dragging"); document.addEventListener("click", noClick, true); },
    onEnd: (ev) => {
      root.classList.remove("rm-lanes--dragging");
      setTimeout(() => document.removeEventListener("click", noClick, true), 0);
      const items = ev.items && ev.items.length > 0 ? ev.items : [ev.item];
      const refs = items.map((el) => el.getAttribute("data-ref")).filter(Boolean);
      const lane = ev.to?.getAttribute("data-lane");
      if (!lane || refs.length === 0) return;
      if (ev.from === ev.to && items.length === 1 && ev.oldIndex === ev.newIndex) return;
      const kids = [...ev.to.children].filter((el) => el.matches("li.rm-item[data-ref]"));
      const moved = new Set(items);
      const at = items.map((el) => kids.indexOf(el)).filter((n) => n >= 0);
      const after = kids.slice(Math.max(...at) + 1).find((el) => !moved.has(el));
      const before = kids.slice(0, Math.min(...at)).reverse().find((el) => !moved.has(el));
      const body = { ...(project ? { project } : { list: listId }), lane, ...(refs.length === 1 ? { ref: refs[0] } : { refs }) };
      if (after) body.above = after.getAttribute("data-ref");
      else if (before) body.below = before.getAttribute("data-ref");
      // Issue #1674: on a roadmap by goal each row's lane is a list of its own, and an item let go on another row gets that row's goal. One at a time: several change their lane alone.
      const goal = ev.to.getAttribute("data-goal");
      if (goal && goal !== ev.from.getAttribute("data-goal") && refs.length === 1) body.goal = goal;
      move(body);
    },
  }));
  root.classList.add("rm-lanes--board");
  return {
    destroy() {
      for (const el of root.querySelectorAll(".rm-picked")) Sortable.utils.deselect(el);
      for (const s of sortables) s.destroy();
      root.classList.remove("rm-lanes--board", "rm-lanes--dragging");
    },
  };
}

/**
 * Issue #1363 (keeping #1294's): a row of a project's own timeline, drawn by the server (`roadmap-gantt.mjs`), dragged by its
 * label up or down within its lane. The drawing (`svg[data-roadmap-rows]`, an operator's on a console that takes changes)
 * names each row of Now, Next and Later (`g.gt-row[data-ref][data-lane]`); one closed on the forge is `data-fixed` and a Done
 * row has no item, so neither moves. The row follows the pointer within its lane's rows, a line shows where it will land, and
 * the drop sends the same body the board's does: the project, the item, its lane, and the item it now stands above
 * (`above`), else below (`below`). Its bar's dates stay the flow's: a reorder changes the lane's order and nothing else.
 * Escape, or a row let go where it was, sends nothing. Plain pointer events, every position an SVG attribute (`transform`,
 * `y1`, `y2`), so the console's CSP holds; the lanes' Move menu is the way by keyboard.
 */
const SVG_NS = "http://www.w3.org/2000/svg";
const GRIP = ".gt-hit, .gt-ref, .gt-ttl";

export function mountTimelineRows({ root, move }) {
  if (!root || typeof move !== "function") return null;
  const project = root.getAttribute("data-roadmap-rows");
  if (!project) return null;
  const width = root.viewBox && root.viewBox.baseVal ? root.viewBox.baseVal.width : 0;
  const mark = document.createElementNS(SVG_NS, "line");
  mark.setAttribute("class", "gt-drop");
  mark.setAttribute("x1", "0");
  mark.setAttribute("x2", String(width));
  let drag = null;
  // A row's top and height, as the server drew them: its band to take hold of.
  const box = (g) => {
    const hit = g.querySelector(".gt-hit");
    return hit ? { top: Number(hit.getAttribute("y")), height: Number(hit.getAttribute("height")) } : null;
  };
  const end = () => {
    if (!drag) return;
    drag.g.removeAttribute("transform");
    drag.g.classList.remove("gt-row--drag");
    root.classList.remove("gt--dragging");
    mark.remove();
    try { root.releasePointerCapture(drag.id); } catch { /* not captured */ }
    drag = null;
  };
  const down = (ev) => {
    if (drag || ev.button !== 0 || typeof ev.target?.closest !== "function" || !ev.target.closest(GRIP)) return;
    const g = ev.target.closest("g.gt-row[data-ref][data-lane]");
    if (!g || g.hasAttribute("data-fixed") || !box(g)) return;
    const lane = g.getAttribute("data-lane");
    const rows = [...root.querySelectorAll("g.gt-row[data-ref][data-lane]")].filter((x) => x.getAttribute("data-lane") === lane && box(x));
    const rect = root.getBoundingClientRect();
    const k = rect.height > 0 && root.viewBox?.baseVal?.height > 0 ? root.viewBox.baseVal.height / rect.height : 1;
    drag = { g, lane, rows, from: rows.indexOf(g), at: rows.indexOf(g), y0: ev.clientY, k, id: ev.pointerId, moved: false };
  };
  const over = (ev) => {
    if (!drag || ev.pointerId !== drag.id) return;
    const dy = (ev.clientY - drag.y0) * drag.k;
    if (!drag.moved && Math.abs(dy) < 4) return;
    if (!drag.moved) {
      drag.moved = true;
      try { root.setPointerCapture(drag.id); } catch { /* the pointer left */ }
      drag.g.classList.add("gt-row--drag");
      root.classList.add("gt--dragging");
      root.append(mark);
    }
    ev.preventDefault();
    const own = box(drag.g);
    const first = box(drag.rows[0]).top;
    const last = box(drag.rows[drag.rows.length - 1]).top;
    const top = Math.min(last, Math.max(first, own.top + dy));
    drag.g.setAttribute("transform", `translate(0 ${top - own.top})`);
    // Where it lands: the row of its lane whose top is nearest its own, and the line at that row's edge.
    let at = 0;
    drag.rows.forEach((x, i) => { if (Math.abs(box(x).top - top) < Math.abs(box(drag.rows[at]).top - top)) at = i; });
    drag.at = at;
    const target = box(drag.rows[at]);
    const y = at < drag.from ? target.top : at > drag.from ? target.top + target.height : null;
    if (y === null) mark.setAttribute("visibility", "hidden");
    else {
      mark.removeAttribute("visibility");
      mark.setAttribute("y1", String(y));
      mark.setAttribute("y2", String(y));
    }
  };
  const up = (ev) => {
    if (!drag || ev.pointerId !== drag.id) return;
    const { g, lane, rows, from, at, moved } = drag;
    end();
    if (!moved || at === from) return;
    const order = rows.filter((x) => x !== g);
    order.splice(at, 0, g);
    const refs = order.map((x) => x.getAttribute("data-ref"));
    move({ project, ref: g.getAttribute("data-ref"), lane, ...(at + 1 < refs.length ? { above: refs[at + 1] } : { below: refs[at - 1] }) });
  };
  const key = (ev) => { if (ev.key === "Escape" && drag) end(); };
  // A press on a label starts no selection of its words while it may become a drag.
  const select = (ev) => { if (drag) ev.preventDefault(); };
  root.addEventListener("pointerdown", down);
  root.addEventListener("pointermove", over);
  root.addEventListener("pointerup", up);
  root.addEventListener("pointercancel", end);
  root.addEventListener("selectstart", select);
  document.addEventListener("keydown", key);
  root.classList.add("gt--rows");
  return {
    destroy() {
      end();
      root.removeEventListener("pointerdown", down);
      root.removeEventListener("pointermove", over);
      root.removeEventListener("pointerup", up);
      root.removeEventListener("pointercancel", end);
      root.removeEventListener("selectstart", select);
      document.removeEventListener("keydown", key);
      root.classList.remove("gt--rows");
    },
  };
}

window.piDispatchBoard = mountBoard;
window.piDispatchTimelineRows = mountTimelineRows;
