/**
 * The pictures of a task on the pages (issue #1697, `DES-TASK-PICTURES`, the WorkNewTaskCalm card's `p-wntc-pics` and the WorkTaskCalm card's
 * `p-wkc-pics`): where a person adds them to a task they write, and where they stand once it is made.
 *
 * ADDING ONE IS THE BROWSER SCRIPT'S (`data-pics`): each file goes to the server on its own and comes back as an id, which the form sends with the
 * line under it. So the part is drawn hidden, and shown by the script. No address names a picture, and a page names one before its task is made only
 * where pi drafts from it: the draft's own page brings them (`data-pics-given`), for whoever opens it in another tab.
 *
 * WHO SEES ONE. An operator alone. A viewer's and an agent's page have how many there are, and nothing of the line under one.
 */
import { TASK_PICTURES_MAX, TASK_PICTURE_SAYS_MAX } from "@edgehero/pi-dispatch/task-pictures";
import { taskPictureHref } from "../../task-picture-view.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";

/** The part's words, the card's, exported for the ledger, the browser script and the tests. */
export const TASK_PICTURE_WORDS = Object.freeze({
  add: "Add a picture",
  ways: "paste, drop or pick",
  says: "What does it show?",
  saysLabel: "What this picture shows",
  open: "Open this picture in full size",
  away: "Take this picture away",
  who: "Only operators see them, and pi gets them as files. Look for a name or a key in one before you add it.",
  came: "Pictures that came with it",
  cameSub: "pi has them as files",
});
const DOCS = "docs/work.md#pictures-with-a-task";
/** Behind the ? of the words a task is written in. */
export const PICTURES_HELP = Object.freeze({ what: "Pictures with a task", body: `${TASK_PICTURES_MAX} at most: JPEG, PNG or WebP. A larger one is made smaller first. They stand on the task's page. The issue on the forge says only how many there are.`, docs: DOCS });
const CAME_HELP = Object.freeze({ what: "Pictures with a task", body: "Only operators see them. They go when pi-dispatch keeps nothing of the task any more.", docs: DOCS });

/** Where a person adds them, sent as the field `name`: `pictures` of a task, `pictures<n>` of a goal's. `draft` the draft the page is of, with the ones it was asked for with, none among them. */
export const picturesPart = (name = "pictures", draft = null) => html`<div data-pics${draft === null ? null : html` data-pics-of="${draft.id}" data-pics-given="${JSON.stringify((draft.pictures ?? []).map(({ id, says }) => ({ id, ...(says !== undefined && { says }) })))}"`} hidden><ul class="nt-pics"><li class="nt-add"><button type="button" data-pics-add>${ui.icon("plus", { size: "sm" })}<b>${TASK_PICTURE_WORDS.add}</b><small>${TASK_PICTURE_WORDS.ways}</small></button></li></ul><input type="file" accept="image/*" multiple hidden data-pics-file aria-label="${TASK_PICTURE_WORDS.add}"><input type="hidden" name="${name}" data-type="own-pics"><p class="wf-sys__l" data-pics-who hidden>${TASK_PICTURE_WORDS.who}</p><p class="wf-sys__l" role="status" data-pics-said></p><template data-pics-one><li><a target="_blank" rel="noreferrer noopener" aria-label="${TASK_PICTURE_WORDS.open}"><img alt=""></a><input class="nt-say" type="text" maxlength="${String(TASK_PICTURE_SAYS_MAX)}" aria-label="${TASK_PICTURE_WORDS.saysLabel}" placeholder="${TASK_PICTURE_WORDS.says}" autocomplete="off"><button type="button" class="nt-x" data-pics-off aria-label="${TASK_PICTURE_WORDS.away}">${ui.icon("failed", { size: "sm" })}</button></li></template></div>`;

const figure = (p, i) => html`<figure class="ny__fig"><a class="ny__img" href="${taskPictureHref(p.id)}" target="_blank" rel="noreferrer noopener" aria-label="${TASK_PICTURE_WORDS.open}, in a new tab"><img src="${taskPictureHref(p.id)}" alt="${p.says ?? `Picture ${i + 1}`}" loading="lazy" decoding="async" data-task-picture></a>${p.says === undefined ? null : html`<figcaption>${p.says}</figcaption>`}</figure>`;
/**
 * `p-wkc-pics`: the pictures that came with a task, on its page. `view.data.taskPictures` is `{ pictures }` where the load may hold them, `{ count }` for
 * everybody else and `{ unread: true }` where Valkey gave none. The live load holds them for every role, so what is drawn is judged here once more.
 */
export function taskCame(view) {
  const came = view.data?.taskPictures ?? null;
  if (came === null) return html``;
  const card = (body, sub = null) => html`<div class="wf-card"><div class="wf-card__h"><h2>${TASK_PICTURE_WORDS.came}</h2>${ui.tip(CAME_HELP)}${sub === null ? null : html`<span class="wf-card__sub">${sub}</span>`}</div>${body}</div>`;
  if (came.unread) return card(html`<p class="wf-sys__l">Whether pictures came with it could not be read. The next refresh tries again.</p>`);
  const n = came.pictures?.length ?? came.count ?? 0;
  if (n === 0) return html``;
  if (view.role !== "operator" || came.pictures === undefined) return card(html`<p class="wf-sys__l">${n === 1 ? "One picture" : `${n} pictures`} came with it. Operators see ${n === 1 ? "it" : "them"}.</p>`);
  return card(html`<div class="ny__figs">${came.pictures.map(figure)}</div>`, TASK_PICTURE_WORDS.cameSub);
}
