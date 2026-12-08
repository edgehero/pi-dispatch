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

/** What a pointer down on these starts no drag from: links, controls, the Move fold, what an item depends on. */
const NOT_A_HANDLE = "a, button, summary, select, input, textarea, label, details.rm-move, .rm-deps, [data-fixed]";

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
    onStart: () => root.classList.add("rm-lanes--dragging"),
    onEnd: (ev) => {
      root.classList.remove("rm-lanes--dragging");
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

window.piDispatchBoard = mountBoard;
