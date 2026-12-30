/**
 * A change to a protected file on the console (issue #1571, `REQ-PROTECTED-CHANGE`; the WorkApproveChangeCalm card's `p-wacc-ask`, `-preview` and `-applied`):
 * what a person reads before they approve one, the two steps they take, and what stands on the branch after it.
 *
 * WHAT A PERSON SEES IS WHAT IS APPLIED. The rows are git's own difference of the file on the branch and the file it becomes, which the worker
 * proved to make that file; the form posts the digest of them and of the commit they stand on, and the worker refuses any other.
 * A long change is folded after its first lines, and Approve stands under it once all of it is drawn.
 *
 * WHO SEES IT. An operator (REQ-CONSOLE-SECURITY (l)); on a read-only console the lines and no way to act. Both steps are a person's: no
 * tool, no agent token, not the fleet chat's card, and no kept page asks for one (`PAGE_UNASKABLE`).
 */
import { APPROVED_LINES_SHOWN, NOTHING_NEW, CHANGE_BY_HAND, CHANGE_LAST_WORDS, TAKE_BACK_WORDS, appliedSays, backStuck, changeCounts, changeWaits, linesSay, modeSays, pushSays, reachSays } from "../protected-change-view.mjs";
import { docsHref } from "../words.mjs";
import { html } from "./html.mjs";
import * as ui from "./kit.mjs";
import { canAct } from "./panels/common.mjs";
import { clockHtml, exactTimeHtml } from "./when.mjs";

export const CHANGE_WORDS = Object.freeze({
  title: "A change to a protected file",
  kind: "Approve a change",
  approved: "Changes a person approved",
  why: "only a person can approve a change to this file",
  whyMany: "Only a person can approve a change to these files.",
  todo: "See the change, then approve it, ask for something else or decline",
  see: "See the change",
  before: "Nothing is applied before you confirm.",
  approve: "Approve and apply",
  approveDoes: (pr) => `Exactly these lines go on #${pr}, in your name. Its checks run, and then pi goes on.`,
  send: "Send",
  only: "Only these lines. If the file changes first, you see it again.",
  unseen: "Approve and apply stands here once all of it is shown.",
  other: "Ask for something else",
  otherDoes: "Your words go to pi, and it shows you new lines.",
  otherWords: "What should it be instead?",
  declineDoes: "pi goes on without it, or says that it can't.",
  declineWords: "Reason for declining, if you want to say",
  reach: "What it can reach",
  then: "After you approve",
  checksAtMost: "2 hours at most",
  none: "None yet. Once you approve it, its commit stands on this page with who approved it, and Take it back.",
  undo: (pr) => `You can take it back with one press until #${pr} merges.`,
  back: "Take it back",
  backSays: "Take it back adds one commit that removes the same lines. After the merge it is gone, and a change back is a change like any other.",
  permission: "How to turn on the permission",
  unread: "What became of a change to a protected file here could not be read. The next refresh tries again.",
  unknown: "Its lines could not be read just now. The next refresh tries again.",
  applying: "The change a person approved is being put on its branch. Its checks and pi follow by themselves, and nothing asks for you now.",
  checks: "The checks run on the change a person approved, and pi goes on after them. Nothing asks for you now.",
  declined: "pi goes on without it",
  declinedStays: "What it built so far stays on its pull request.",
  declinedBack: "Withdraw brings the request back.",
  stuck: "Nobody can say yet whether it was taken back. Take it back looks first, so it is never done twice.",
  unsure: "The forge stopped answering while it was put there, so nobody can say yet whether it stands. pi-dispatch looks again every minute.",
});

const fact = (dt, says, also) => html`<div><dt>${dt}</dt><dd>${says.map((s) => html`<b>${s}</b>`)}${also.map((s) => html`<small>${s}</small>`)}</dd></div>`;

/** Each file that is no plain one, with what it is: no line of it says so. */
const modesOf = (files) => files.flatMap((f) => { const says = modeSays(f); return says === null ? [] : [`${f.path} ${says}`]; });
const howMany = (n) => (n === 1 ? "The line" : `The ${n} lines`);
/** What stands over the lines on a calm page: how many it adds and removes, and in how many files. */
export function changeTitle({ files = [], added = 0, removed = 0 }) {
  const many = files.length === 1 ? "1 file" : `${files.length} files`;
  if (added > 0 && removed > 0) return `${howMany(added)} it adds and the ${removed} it removes, in ${many}`;
  return added > 0 ? `${howMany(added)} it adds, to ${many}` : removed > 0 ? `${howMany(removed)} it removes, from ${many}` : `What it changes, in ${many}`;
}
/** What the lines can reach and how they are undone, beside the answer: file by file where there are several. What a person must not miss is bold; a mode no line shows is said here, so also where its file is folded away. */
export function changeReach(change, { project = null } = {}) {
  const files = change.files.map((f) => reachSays(f, { project }));
  const says = (r) => html`${r.says.map((s) => (s === NOTHING_NEW ? html`${s}. ` : html`<b>${s}.</b> `))}${r.also.map((s) => `${s}. `)}`;
  const quiet = files.filter((r) => r.also.length === 0 && r.says.every((s) => s === NOTHING_NEW));
  const loud = files.filter((r) => !quiet.includes(r));
  const drawn = files.length === 1 ? html`<p>${says(files[0])}</p>` : html`${loud.map((r) => html`<p><span class="code">${r.path}</span>: ${says(r)}</p>`)}${quiet.length === 0 ? null : html`<p>${loud.length === 0 ? "" : quiet.length === 1 ? "The other file: " : `The other ${quiet.length} files: `}${NOTHING_NEW}.</p>`}`;
  return html`${drawn}${modesOf(change.files).map((s) => html`<p><b>${s}.</b></p>`)}<p>${CHANGE_WORDS.undo(change.pr)}</p>`;
}
/** How each kind of line is read, each row said by the very words a change is said with. */
export const REACH_ROWS = Object.freeze([
  ["ask for nothing new", []],
  ["have permissions:", [{ w: "permission", level: "write", name: "pull-requests" }]],
  ["name a secrets. value", [{ w: "secret", name: "DEPLOY_KEY" }]],
  ["start something from outside", [{ w: "action", name: "acme-tools/setup@v3" }]],
  ["are in CODEOWNERS", [{ w: "review-rule", name: "web/" }]],
  ["are in AGENTS.md or .pi/", [{ w: "reads-this" }]],
  ["are in a file it cannot read this way", null],
].map((r) => Object.freeze(r)));
export function reachTable() {
  const said = (items) => { const r = reachSays({ path: "", reach: items === null ? { checked: false } : { checked: true, items } }); return items?.[0]?.w === "action" ? r.also.join(". ") : r.says.join(". "); };
  return html`<div class="wt-wrap" role="region" aria-label="How each kind of line is read" tabindex="0"><table class="wt"><thead><tr><th scope="col">The added lines</th><th scope="col">What the page says</th></tr></thead><tbody>${REACH_ROWS.map(([lines, items]) => html`<tr><td>${lines}</td><td>${said(items)}</td></tr>`)}</tbody></table></div><p>Worker code reads the lines and says this, never pi. It says what is new in the file, not whether that is wise.</p>`;
}
/** The three things a person checks: what changes, what it can reach, and how it is undone. */
export function changeFacts(change, { project = null } = {}) {
  const counts = changeCounts(change);
  const reach = change.files.map((f) => reachSays(f, { project }));
  const one = reach.length === 1;
  return html`<dl class="wac-facts">${fact("What changes", [counts.says], [counts.also, ...modesOf(change.files)])}${fact("What it can reach", one ? reach[0].says : [...new Set(reach.flatMap((r) => r.says))], one ? reach[0].also : reach.filter((r) => r.also.length > 0).map((r) => `${r.path}: ${r.also.map((s) => s.replace(/^It/, "it")).join("; ")}`))}${fact("To undo it", ["One click"], [`until #${change.pr} merges`])}</dl>`;
}

const ROWS = Object.freeze({ "+": "d-add", "-": "d-del", " ": "d-ctx" });
/** One row as it stands in the file, with what a line cannot show said behind it: a Windows line end, no line end at all, what was cut. */
const rowHtml = (r) => {
  if (r.t === "@") return html`<span class="d-gap">${linesSay(r)}</span>`;
  const notes = [r.cr ? "a Windows line end" : null, r.open ? "no line end" : null, Number.isSafeInteger(r.cut) ? `${r.cut} more characters, ${r.t === "-" ? "removed with it" : "unchanged"}` : null].filter((n) => n !== null);
  return html`<span class="${ROWS[r.t] ?? "d-ctx"}">${r.text === "" && notes.length === 0 ? " " : r.text}${notes.length === 0 ? null : html` <small>(${notes.join(", ")})</small>`}</span>`;
};
const sideOf = (f) => { const mode = modeSays(f); return `${f.before === null ? ", a new file" : f.after === null ? ", removed" : ""}${mode === null ? "" : `, ${mode}`}`; };

/** Its lines, file by file, folded after the first `APPROVED_LINES_SHOWN` rows unless `whole`: `{ body, folded }`. */
export function changeLines(change, { whole = false, href = null } = {}) {
  const all = change.files.reduce((n, f) => n + f.rows.length, 0);
  const folded = !whole && all > APPROVED_LINES_SHOWN;
  let left = folded ? APPROVED_LINES_SHOWN : Infinity;
  const drawn = change.files.flatMap((f) => {
    if (left <= 0) return [];
    const rows = f.rows.slice(0, left);
    left -= rows.length;
    return [html`<div class="diff diff--read"><div class="diff__h">${ui.icon("git", { size: "sm" })}${f.path}${sideOf(f)}</div><div class="diff__b" tabindex="0" role="region" aria-label="The lines it changes in ${f.path}">${rows.map(rowHtml)}</div></div>`];
  });
  return { folded, body: html`${drawn}${folded ? html`<div class="ny__acts">${href === null ? null : ui.btn({ href, kind: ["sm"], icon: "eye", label: `Show all ${all} lines` })}<span class="ny__after">${all - APPROVED_LINES_SHOWN} more lines${change.files.length > drawn.length ? `, in ${change.files.length} files` : ""}</span></div>` : null}` };
}

/** Why it is asked again, over its lines, with the patch to copy where the identity cannot push it. */
function lastHtml(change, view) {
  const words = CHANGE_LAST_WORDS[change.last?.word] ?? null;
  if (words === null) return null;
  const patch = typeof change.patch !== "string" ? null : html`<details class="wf-fold"><summary>${ui.icon("chev-r", { size: "sm" })}<b>The patch to copy</b><span>for git apply</span></summary><div class="wf-fold__b"><div class="diff"><div class="diff__b" tabindex="0" role="region" aria-label="The patch">${change.patch.split("\n").map((line) => html`<span class="d-ctx">${line}</span>`)}</div></div></div></details>`;
  const how = CHANGE_BY_HAND.includes(change.last.word) ? ui.outLink({ href: docsHref("docs/merge-grant.md#what-the-merge-identity-needs"), label: CHANGE_WORDS.permission }) : null;
  return html`${ui.banner({ status: "attention", sm: true, title: words[0], body: words[1], ...(how === null ? {} : { actions: how }) })}${patch}`;
}

/**
 * Everything under the question of request `p`: its facts, its lines and the ways to answer. `at(over)` is its task's page with that in its
 * query, `check` the planner's word on whether an answer can be sent from here, `id` the fields' id. With `drew.bare` (the calm request,
 * issues #1706 and #1719) its lines go to `drew.found`, beside the answer, what they can reach to `drew.reach`, under it, and the three ways are one form: Approve and apply posts its own
 * action with the request and the digest of the lines on the page, and the other two the answer they always were.
 */
export function changeWays(p, change, view, { id, at, check = null, drew = null }) {
  if (change === null || change === undefined) return html`<p class="ny__s">${CHANGE_WORDS.unknown}</p>`;
  const lines = changeLines(change, { whole: view.query?.lines === "all", href: at({ lines: "all" }) });
  const project = p.project ?? null;
  if (drew?.bare) {
    drew.found = html`${lastHtml(change, view)}<h3>${changeTitle(change)}</h3>${lines.body}`;
    drew.reach = changeReach(change, { project });
    if (!canAct(view)) return null;
    if (typeof check?.refusal === "string") return html`<p class="ny__s">${check.refusal}</p>`;
    const says = [["jobId", p.jobId]];
    return ui.requestForm({
      id, submit: CHANGE_WORDS.send,
      options: [
        ...(lines.folded ? [] : [{ value: "approve", send: null, action: "change-approve", hidden: [["requestId", p.approval.requestId], ["digest", change.digest]], label: CHANGE_WORDS.approve, effect: CHANGE_WORDS.approveDoes(change.pr) }]),
        { value: "_words", send: null, hidden: says, label: CHANGE_WORDS.other, effect: CHANGE_WORDS.otherDoes }, { value: "decline", send: "decision", hidden: says, label: "Decline", effect: CHANGE_WORDS.declineDoes },
      ],
      words: [{ with: "_words", label: CHANGE_WORDS.otherWords, placeholder: "Use the image our other workflows use", rows: 2 }, { with: "decline", label: CHANGE_WORDS.declineWords, placeholder: "Why not?", rows: 2 }],
      after: lines.folded ? CHANGE_WORDS.unseen : null,
    });
  }
  const top = html`${lastHtml(change, view)}${changeFacts(change, { project })}${lines.body}`;
  if (!canAct(view)) return top;
  const approve = lines.folded ? html`<span class="ny__after">${CHANGE_WORDS.unseen}</span>` : html`${ui.actForm({ action: "change-approve", hidden: [["requestId", p.approval.requestId], ["digest", change.digest]], label: CHANGE_WORDS.approve, kind: ["sm", "answer"], icon: "done" })}<span class="ny__after">${CHANGE_WORDS.only}</span>`;
  const refused = typeof check?.refusal === "string" ? html`<p class="ny__s">${check.refusal}</p>` : null;
  const form = refused ?? ui.requestForm({
    id, hidden: [["jobId", p.jobId]], submit: "Send", solid: false,
    options: [{ value: "_words", send: null, label: CHANGE_WORDS.other, effect: CHANGE_WORDS.otherDoes }, { value: "decline", send: "decision", label: "Decline", effect: CHANGE_WORDS.declineDoes }],
    words: [{ with: "_words", label: CHANGE_WORDS.otherWords, placeholder: "Use the image our other workflows use", rows: 2, required: true }, { with: "decline", label: CHANGE_WORDS.declineWords, placeholder: "Why not?", rows: 2 }],
  });
  return html`${top}<div class="ny__acts" data-slot-here>${approve}</div>${form}`;
}

/** How long an approved change is said to be on its way: past the worker's own tries (`INT-PROTECTED-CHANGE-STATE`) nobody can say so any more. */
const APPLYING_SHOWN_MS = 20 * 60_000;
const short = (sha) => html`<span class="code">${sha.slice(0, 7)}</span>`;

const STEP_ICONS = Object.freeze({ done: "done", now: "running", to: "clock" });
/**
 * What happens after Approve (issue #1734, the WorkApproveChangeCalm card's `p-wacc-after`): one commit, its checks, a new run, and the merge, for the newest change that is on its way there. Once pi went on, the steps
 * of the task itself say the rest, so this is null. `merge` is whose the merge is, as the task's own steps word it.
 */
const goingOn = (c, view) => c?.state === "applying" && c.last === undefined && view.now - c.at < APPLYING_SHOWN_MS;
function afterApprove(c, view, merge) {
  const going = goingOn(c, view);
  if (!going && (c === undefined || !changeWaits(c) || c.undo !== undefined)) return null;
  const steps = [
    [going ? "now" : "done", "One commit", going ? `in ${c.by}'s name` : html`${short(c.commit)}, by ${c.by}, ${clockHtml(c.at, view.now)}`],
    [going ? "to" : "now", "Its checks run", "2 hours at most"],
    ["to", "pi goes on", "in a new run"],
    ["to", "Merge", merge ?? "a person's"],
  ];
  return html`<ol class="sp">${steps.map(([state, name, small]) => html`<li class="sp__s sp__s--${state}"${state === "now" ? html` aria-current="step"` : null}><i>${ui.icon(STEP_ICONS[state], { size: "sm" })}</i><b>${name}</b><small>${small}</small></li>`)}</ol>`;
}

/** What pi does without a change a person declined: one sentence, the way back while the answer waits in line (`act`, its Withdraw), what the person wrote with it, and `by`, who sent it and which run takes it, in a line. */
export const declinedSays = (act, by, words = null) => html`<div data-slot-here><p class="pg-say">${CHANGE_WORDS.declined}</p>${words === null ? null : html`<p class="ask1__t">\u201c${words}\u201d</p>`}<p class="ask1__t">${CHANGE_WORDS.declinedStays}${act === null ? null : ` ${CHANGE_WORDS.declinedBack}`}</p>${act === null ? null : html`<div class="tk__acts">${act}</div>`}</div><p class="wf-sys__l">${by}</p>`;

/** What became of the changes on a task, `over` once its pull request is, newest first: each that stands on its branch, was taken back or could not be, an operator's. Null for none. */
export function changesDone(read, view, { over = false, merge = null } = {}) {
  if (view?.role !== "operator" || read === null || read === undefined) return null;
  if (read.unreachable === true) return html`<p class="ny__s">${CHANGE_WORDS.unread}</p>`;
  // One the branch was read without is over for a reader; its request says so. The worker looks on, since a push can land late.
  const rows = read.changes.filter((c) => c.state !== "applying" || c.last?.word !== "unreached");
  if (rows.length === 0) return null;
  const files = (c) => (c.paths.length === 1 ? html`<span class="code">${c.paths[0]}</span>` : `${c.paths.length} files`);
  const one = (c) => {
    if (c.state === "applying" && (c.last !== undefined || view.now - c.at >= APPLYING_SHOWN_MS)) return ui.banner({ status: "attention", sm: true, title: `On its way to #${c.pr}, and not seen there`, body: html`${files(c)}, approved by ${c.by} at ${exactTimeHtml(c.at)}. ${CHANGE_WORDS.unsure}` });
    if (c.state === "applying") return ui.banner({ status: "running", sm: true, title: `Being put on the branch of #${c.pr}`, body: html`${files(c)}, approved by ${c.by} at ${exactTimeHtml(c.at)}.` });
    const said = html`Commit ${short(c.commit)} on ${files(c)}, approved by ${c.by} at ${exactTimeHtml(c.at)}. `;
    if (c.state === "taken-back") return ui.banner({ status: "idle", sm: true, title: `Taken back from #${c.pr}`, body: html`${said}${c.undo?.by ?? "A person"} took it back${c.undo?.commit ? html` with commit ${short(c.undo.commit)}` : null}.` });
    const why = Object.hasOwn(TAKE_BACK_WORDS, c.last?.word ?? "") ? TAKE_BACK_WORDS[c.last.word] : null;
    const gone = over || c.last?.word === "merged" || c.last?.word === "closed";
    const stuck = backStuck(c, view.now);
    const act = !canAct(view) || (c.state === "undoing" && !stuck) || gone ? null : ui.actForm({ action: "change-take-back", hidden: [["kind", c.kind], ["repo", c.repo], ["branch", c.branch], ["requestId", c.requestId], ["commit", c.commit]], label: CHANGE_WORDS.back, kind: ["sm", "ghost"] });
    // Said to be there only while the worker finds it there: a person or pi can push over it.
    const dropped = c.last?.word === "dropped" && !gone;
    return ui.banner({ status: dropped ? "attention" : "ok", sm: true, title: dropped ? `Pushed over on #${c.pr}` : `Applied to #${c.pr}`, body: html`${said}${stuck ? CHANGE_WORDS.stuck : c.state === "undoing" ? "It is being taken back." : why ?? appliedSays(c)}`, ...(act === null ? {} : { actions: act }) });
  };
  return html`<div data-slot-here>${rows.map(one)}</div>${over ? null : afterApprove(rows[0], view, merge)}${rows.some((c) => c.state === "applied" && c.last === undefined) ? html`<p class="wf-sys__l">${CHANGE_WORDS.backSays}</p>` : null}`;
}

/** What follows an approval, for its task's page: the commit, its checks, pi, and `merge` as the task's own steps word it. */
export const changeThen = (pr, merge) => ui.stepRow([{ state: "git", title: "One commit", small: `on #${pr}, in your name` }, { state: "to", title: "Its checks run", small: CHANGE_WORDS.checksAtMost }, { state: "to", title: "pi goes on", small: "in a new run" }, { state: "to", title: "Merge", small: merge }]);

/** What the task waits for while the checks of an approved change run, for whoever may read that there is one. Null for nothing. */
export const checksWait = (read, view, { over = false } = {}) => (view?.role === "operator" && !over && Array.isArray(read?.changes) ? (read.changes.some(changeWaits) ? CHANGE_WORDS.checks : read.changes.some((c) => goingOn(c, view)) ? CHANGE_WORDS.applying : null) : null);

// ---- the two steps ---------------------------------------------------------------------------------------------------------------------

export const CHANGE_ACTION_NAMES = Object.freeze(["change-approve", "change-take-back"]);
const NEEDS = Object.freeze(["rm", "paths"]);
const linesOf = ({ added, removed }) => (added > 0 && removed > 0 ? `these ${added + removed} changed lines` : added > 0 ? (added === 1 ? "this line" : `these ${added} lines`) : removed === 1 ? "the removal of this line" : `the removal of these ${removed} lines`);
const base = { paid: false, bulk: false, forgetsQuestions: true, movesTask: true, needs: NEEDS };

/** The two entries of the console's one action table: previewed, confirmed and audited there, and done by a worker, which judges each again. */
export const changeActions = ({ planned, funnelResult, text }) => [
  {
    ...base,
    name: "change-approve",
    kind: "change-approve",
    async preview(body, ctx) {
      const got = planned(await ctx.a.rm.planChangeApprove({ url: ctx.a.paths.valkeyUrl, requestId: text(body, "requestId", { required: true, max: 64 }), digest: text(body, "digest", { required: true, max: 64 }), triggersPath: ctx.a.paths.triggersPath ?? null, now: ctx.now }));
      if (!got.plan) return got;
      const p = got.plan;
      return {
        target: p.jobId,
        payload: { plan: p },
        summary: [
          `Add ${linesOf(p)} to #${p.pr}: ${p.paths.join(", ")}`,
          `One commit on the branch of #${p.pr}, on top of ${p.head.slice(0, 7)}, the commit you looked at`,
          `Your name is in it: approved by ${ctx.session.name}`,
          ...p.modes.map((says) => `It covers the file's mode too: ${says}`),
          `The merge identity makes it. ${pushSays(p)}`,
          "The checks run again, and then pi goes on in a new run, which holds its automation's limit",
          "It merges nothing. At the merge, these lines count as seen by you",
          "Audited as change-approve, with your name",
        ],
      };
    },
    async apply(entry, ctx) {
      return funnelResult(await ctx.a.rm.sendChangeStep(entry.payload.plan, { url: ctx.a.paths.valkeyUrl, by: ctx.session.name }), {});
    },
  },
  {
    ...base,
    name: "change-take-back",
    kind: "change-take-back",
    async preview(body, ctx) {
      const field = (name, max) => text(body, name, { required: true, max });
      const got = planned(await ctx.a.rm.planChangeTakeBack({ url: ctx.a.paths.valkeyUrl, kind: field("kind", 20), repo: field("repo", 300), branch: field("branch", 300), requestId: field("requestId", 64), commit: field("commit", 40), now: ctx.now }));
      if (!got.plan) return got;
      const p = got.plan;
      return {
        target: p.jobId,
        payload: { plan: p },
        summary: [
          `Take commit ${p.commit.slice(0, 7)} back from #${p.pr}: ${p.paths.join(", ")}`,
          p.again ? "Its last try did not come to an end. The branch is read first, so nothing is taken back twice" : null,
          "One commit more on its branch puts the files as they were. Nothing else on the branch is touched, and nothing is pushed over",
          "Refused where somebody changed the same file since, and once the pull request has merged",
          "At the merge, a change to these files is a person's to see again",
          "Audited as change-take-back, with your name",
        ].filter((line) => line !== null),
      };
    },
    async apply(entry, ctx) {
      return funnelResult(await ctx.a.rm.sendChangeStep(entry.payload.plan, { url: ctx.a.paths.valkeyUrl, by: ctx.session.name }), {});
    },
  },
];

const say = (words) => () => words;
export const CHANGE_WRITE_RULES = Object.freeze({
  "change-approve": { fields: ["requestId", "digest"], danger: false, undo: (out) => ({ bar: `Take it back, until #${out.payload.plan.pr} merges`, after: `Take it back, on its task's page, until #${out.payload.plan.pr} merges`, elsewhere: true }), inverse: say(null), confirmLabel: say("Approve and apply"), done: (out) => `Approved for #${out.payload.plan.pr}: a worker puts it on the branch now, and its task shows the commit` },
  "change-take-back": { fields: ["kind", "repo", "branch", "requestId", "commit"], danger: false, undo: say("Ask pi to propose it again."), inverse: say(null), confirmLabel: say("Take it back"), done: (out) => `Asked for: a worker takes it back from #${out.payload.plan.pr} now, and its task shows the commit` },
});
