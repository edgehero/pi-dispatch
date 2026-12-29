/**
 * Let pi propose parts, on a project's Progress tab (issue #1668, the WorkProgressCalm card, `INT-PARTS-DRAFTS`): the button with what it may cost, where the
 * proposal stands and the one thing to do next, and the form it fills, which a person changes before anything is added.
 *
 * PURE, over `data.partsDraft` (`loadPartsDraft`), which an operator's own load has alone. Every word of a proposal is a model's, so it stands in a
 * field or as text and is never a link, a command or a class.
 */
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { PARTS_DRAFT_RUN_MS, PARTS_DRAFT_WAIT_MS, partsDraftJobId } from "@edgehero/pi-dispatch/parts-draft";
import { PART_FILES_MAX, PART_NAME_MAX, PART_TEST_MAX, partsOf } from "@edgehero/pi-dispatch/project-parts";
import { notionalBoundProviders } from "../../subscription-auth-view.mjs";
import { draftShort, draftShortSaid } from "../../task-draft-view.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { changesOffered, moneyHtml, plural } from "./common.mjs";
import { line } from "./project-list-parts.mjs";

const NOW = "p-wpgc-now";
const PARTS = "p-wpgc-parts";
export const PARTS_DRAFT_WORDS = Object.freeze({
  first: "Let pi propose them", ask: "Let pi propose parts", again: "Ask again", others: "Propose others", look: "Look at them", stopped: "It was stopped", known: "pi proposed nothing new", lookOne: "Look at it", stop: "Stop it", waiting: "pi proposes parts",
  form: "What pi proposed", formNote: "Change what you like, and take the tick off what you do not want. Nothing is added until you confirm the preview.",
  gone: "There is no proposal here any more. It is kept for a day, and what you added is a part of the project.",
  unread: "Whether pi proposed parts could not be read. Load the page again.",
  short: "pi can propose none with this model",
  refresh: "This page looks again by itself.",
});
const W = PARTS_DRAFT_WORDS;
const usd = (micros) => `$${formatMicros(micros)}`;
const pageOf = (id, open = null) => `${hrefOf("project-progress", { id, ...(open === null ? {} : { open }) })}${open === null ? "" : `#${PARTS}`}`;
const repoOf = (member) => member.slice(member.indexOf(":") + 1);
const runLink = (d) => html`<a class="link" href="${hrefOf("run", { id: partsDraftJobId(d.id) })}">${partsDraftJobId(d.id)}</a>`;

/** What stands of it for this reader, or null: nobody but an operator, and nothing where this console changes nothing. */
const factsOf = (view) => (changesOffered(view) ? view.data?.partsDraft ?? null : null);
/** Whether pi could be asked at all: drafts are on here, a repository is on a forge and the list has room. */
const could = (facts) => facts !== null && !facts.unread && facts.not === null && Number.isSafeInteger(facts.terms?.capMicros) && facts.terms.capMicros > 0;
/** Why the deployment's model can propose nothing inside the cap and what to do about it (a tile has room for the first, and its button is the second), or null. */
function shortOf(view, terms) {
  if (!draftShort(terms, terms.needsMicros, notionalBoundProviders(view.data?.snapshot?.subscriptionAuth, { now: view.now }))) return null;
  return draftShortSaid(terms, terms.needsMicros);
}

/**
 * The button that asks, or null where pi can propose nothing: a console that asks for none, drafts turned off, no repository on a forge, a list that
 * is full, or a model that is too dear for the cap, which the tile says. `again` is the draft whose end the person saw.
 */
export function partsAsk(view, project, { label = null, again = null } = {}) {
  const facts = factsOf(view);
  if (!could(facts) || shortOf(view, facts.terms) !== null) return null;
  const none = partsOf(project).length === 0;
  return ui.actForm({ action: "parts-draft", hidden: [["project", project.id], ...(again === null ? [] : [["again", again]])], label: `${label ?? (none ? W.first : W.ask)}, up to ${usd(facts.terms.capMicros)}`, kind: ["sm", "ghost"], icon: "edit", slotTo: none ? NOW : PARTS });
}

/** Why one failed, by the closed words of `PARTS_DRAFT_WHY`. */
const failedSaid = (d) => ({
  cap: d.costMicros === 0 ? ["The cap had no room for a proposal", `One with ${d.provider}/${d.model} could have gone past ${usd(d.capMicros)}, so none was asked for.`] : ["pi stopped at the cap", `The next step would have gone past ${usd(d.capMicros)}, and it was not done.`],
  bound: ["pi was stopped", `${d.provider}/${d.model} was billed more for one call than the most it was weighed at, so nothing of it is shown.`],
  budget: ["No room for a proposal now", "A limit of the deployment or of the project is reached."],
  model: ["pi could not use the model", `${d.provider}/${d.model} may not be used on ${d.host ?? "its machine"}, or did not let it in. Look at Connections.`],
  image: ["That machine's job image is too old", `The image on ${d.host ?? "the machine that took it"} is from before proposed parts. Rebuild it.`],
  repository: ["No way to the repositories", `${d.host ?? "The machine that took it"} could read none of them, or found nothing in them. Look at Connections.`],
  changed: ["Not proposed", "The project's repositories or parts changed after you confirmed, or drafts were turned off."],
  "no-draft": ["pi came back without parts", "What it handed in does not read, or names no folder and no label that is there."],
  // The word for every end that has none of its own: a person's stop is one of them, and a crash, a time limit or a queue that was not reached are others.
  stopped: [d.reason === "operator-cancel" ? W.stopped : "The proposal did not finish", d.costMicros === 0 ? "It never started." : "It ended before it was done."],
}[d.why] ?? ["The proposal did not finish", "It ended before it was done."]);
const costSaid = (d) => (d.costMicros === 0 ? "Nothing was spent." : d.costMicros === null ? html`Its whole cap, ${moneyHtml(d.capMicros)}, counts as spent.` : html`It cost ${moneyHtml(d.costMicros)}.`);

/** Whether the form of a proposal is open: there is one, with a part in it that the project does not have. */
export const proposedOpen = (view) => view.query.open === "proposed" && view.data?.partsDraft?.draft?.state === "drafted" && view.data.partsDraft.draft.parts.length > 0;

/** Where the newest proposal stands, as one tile, or null where there is none to say something of. Its form has the page's place once it is open. */
export function partsDraftTile(view, project) {
  const facts = factsOf(view);
  if (facts === null) return null;
  if (facts.unread) return line(W.unread);
  const d = facts.draft;
  const tile = (title, text, { mark, acts = null, waits = false } = {}) => html`<article class="${mark === "fix" ? "stt stt--fix" : "stt"}"${waits ? html` data-parts-draft-pending` : null}>${ui.mark(mark)}<div><b>${title}</b><p>${text}</p>${acts === null ? null : html`<div class="tk__acts">${acts}</div>`}</div></article>`;
  if (d === null) {
    const short = could(facts) ? shortOf(view, facts.terms) : null;
    return short === null ? null : tile(W.short, short[0], { acts: ui.btn({ href: hrefOf("settings"), kind: ["sm", "ghost"], icon: "chev-r", label: "Open Settings" }) });
  }
  if (proposedOpen(view)) return null;
  const again = d.same ? partsAsk(view, project, { label: W.again, again: d.id }) : null;
  const stop = ui.actForm({ action: "parts-draft-stop", hidden: [["draft", d.id]], label: W.stop, kind: ["sm", "ghost"], slotTo: partsOf(project).length === 0 ? NOW : PARTS });
  const [wait, run] = [PARTS_DRAFT_WAIT_MS / 60_000, PARTS_DRAFT_RUN_MS / 60_000];
  if (d.state === "pending") return tile(W.waiting, `It waits for a machine, which takes it within ${wait} minutes, or nothing is spent. ${W.refresh}`, { acts: stop, waits: true });
  if (d.state === "running") return tile(W.waiting, html`Run ${runLink(d)}, up to ${moneyHtml(d.capMicros)}. It takes about a minute, and ${run} at most. ${W.refresh}`, { acts: stop, waits: true });
  if (d.state === "drafted") {
    const others = partsAsk(view, project, { label: W.others, again: d.same ? d.id : null });
    if (d.parts.length === 0) return tile(W.known, html`Every part it named is one you have, by its name, its label or its files. Run ${runLink(d)}. ${costSaid(d)}`, { acts: others });
    return tile(d.same ? W.waiting : "pi proposed more parts", html`${plural(d.parts.length, "part")} from the folders and labels of ${d.read.map(repoOf).join(", ")}. Change ${d.parts.length === 1 ? "it" : "them"}, then confirm. Run ${runLink(d)}. ${costSaid(d)}`, { ...(d.same && { mark: "decide" }), acts: html`${ui.btn({ href: pageOf(project.id, "proposed"), kind: ["sm"], label: d.parts.length === 1 ? W.lookOne : W.look })}${others}` });
  }
  if (d.state === "stopped") return tile(W.stopped, "It had not begun, so nothing was spent.", { acts: again });
  if (d.state === "expired") return tile("No machine took it", "Nothing was spent. Look at Fleet, then ask again.", { mark: "fix", acts: again });
  if (d.state === "lost") return tile("Not known how it ended", html`${d.host ?? "Its machine"} took it and said nothing more. Its whole cap, ${moneyHtml(d.capMicros)}, counts as spent, and nothing asks again by itself.`, { mark: "fix", acts: again });
  const [title, text] = failedSaid(d);
  return tile(title, html`${text} ${costSaid(d)}`, { mark: "fix", acts: again });
}

/** The form the proposal fills, at `open=proposed`: each part a row a person changes or leaves out. */
export function proposedForm(view, project) {
  const facts = factsOf(view);
  if (facts === null) return null;
  if (facts.unread) return line(W.unread);
  const d = facts.draft;
  if (d?.state === "drafted" && d.parts.length === 0) return null;
  if (d === null || !proposedOpen(view)) return line(W.gone);
  const repos = project.members.filter((m) => typeof m === "string" && /^[a-z]+:/.test(m));
  const rows = d.parts.map((part, i) => {
    const n = i + 1;
    const field = (label, name, control, hint = null) => ui.field({ label, id: `wpg-${name}${n}`, control, ...(hint === null ? {} : { hint }) });
    const input = (name, value, rest = {}) => ui.input({ id: `wpg-${name}${n}`, name: `${name}${n}`, value: value ?? "", ...rest });
    return html`<fieldset class="pg-new"><legend class="sr">Part ${n}: ${part.name}</legend><label class="wf-check"><input type="checkbox" name="add${n}" checked><b>Add this part</b></label><div class="pg-new__f">
${field("Its name", "name", input("name", part.name, { maxlength: PART_NAME_MAX }))}
${field("What the test of main checks", "test", input("test", part.test, { maxlength: PART_TEST_MAX }))}
${field("A task belongs to it by the label", "label", input("label", part.label))}
${field("Or by the files its pull request changes", "files", ui.textarea({ id: `wpg-files${n}`, name: `files${n}`, value: (part.files ?? []).join("\n"), rows: 2 }), `One path a line, at most ${PART_FILES_MAX}.`)}
${repos.length < 2 ? null : field("In one repository alone", "repo", ui.select({ id: `wpg-repo${n}`, name: `repo${n}`, value: part.repo ?? "", options: [{ value: "", label: "Every repository of the project" }, ...repos.map((r) => ({ value: r, label: r }))] }))}</div></fieldset>`;
  });
  return html`<h3 class="wf-h3">${W.form}</h3>${line(W.formNote)}<form class="act" data-action="parts-add" data-slot-to="${PARTS}" data-lands="${pageOf(project.id)}" autocomplete="off">${ui.hiddenFields([["project", project.id]])}<div class="stack">${rows}<div class="tk__acts">${ui.btn({ type: "submit", kind: ["sm", "primary"], icon: "eye", label: "Preview" })}${ui.btn({ href: pageOf(project.id), kind: ["sm", "ghost"], label: "Close" })}</div></div></form>`;
}
