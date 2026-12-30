/**
 * Tell me when it is done (issue #1724, the WorkTaskCalm card): a person's alone, for one task. It writes one field a worker with the operator's
 * script looks at (`needs-done.mjs`), so it starts nothing, costs nothing and writes nothing to the forge. A press applies at once, and its Undo takes it back.
 */
import { TOKEN_NAME_RE } from "@edgehero/pi-dispatch/console-tokens";
import { folderTaskFacts } from "@edgehero/pi-dispatch/folder-tasks";
import { parseLocalItem } from "@edgehero/pi-dispatch/local-item";
import { isOver } from "@edgehero/pi-dispatch/needs-done";
import { WORK_ITEM_RE, workFactsOf } from "@edgehero/pi-dispatch/work-record";
import { readByNames } from "@edgehero/pi-dispatch/roadmap-items";
import { projectsRead } from "../new-task-view.mjs";
import { shortRef } from "../words.mjs";

export const DONE_TELL_ACTION = "task-tell";
export const DONE_TELL_WORDS = Object.freeze({
  unread: "This task could not be read, so nothing was changed. Try again in a moment.",
  silent: "No message would come: no machine runs a script that tells you, or Settings has this kind switched off. Look under When it tells you there.",
  newer: "A newer release of pi-dispatch wrote this task, so this console cannot judge it. Upgrade the console.",
  full: "Too many tasks are waited for already. Take one back first.",
});
const refuse = (refusal, status = 409) => ({ refusal, status });
const unread = () => ({ ...refuse(DONE_TELL_WORDS.unread, 503), state: "valkey" });
const byOf = (ctx) => (TOKEN_NAME_RE.test(ctx.session?.name ?? "") ? ctx.session.name : "console");

/** The task's facts as the lanes read them, null where nothing of it is kept yet, or a refusal. */
async function factsOf(item, ctx) {
  if (parseLocalItem(item) !== null) {
    const got = await ctx.a.folderTasks.read(item);
    if (got?.newer) return { refuse: refuse(DONE_TELL_WORDS.newer) };
    if (got?.unreadable) return { refuse: unread() };
    return got?.task ? { facts: { folder: folderTaskFacts(got.task) } } : { refuse: refuse(`There is no task ${shortRef(item)}.`, 404) };
  }
  // An Azure work item's record is under the repository its run was in, which only the projects file knows.
  const members = item.startsWith("azure:") ? (projectsRead(ctx.a.rm?.readProjects?.({ projectsPath: ctx.a.paths?.projectsFile ?? null, ...(ctx.fs ? { fs: ctx.fs } : {}) })) ?? []).flatMap((p) => p.members ?? []) : [];
  const got = await readByNames(item, members, async (name) => { const at = await ctx.a.fleet.followUpAsks.read(name); return at.unread || at.newer || at.record !== null ? at : null; });
  if (got?.unread) return { refuse: unread() };
  if (got?.newer) return { refuse: refuse(DONE_TELL_WORDS.newer) };
  return { facts: got === null ? null : workFactsOf(got.record) };
}

export const DONE_TELL_ACTIONS = Object.freeze([{
  name: DONE_TELL_ACTION, kind: DONE_TELL_ACTION, paid: false, bulk: false, needs: Object.freeze(["doneAsks", "fleet"]),
  async preview(body, ctx) {
    const { item, on } = body ?? {};
    if (typeof item !== "string" || !WORK_ITEM_RE.test(item)) return refuse("item must name a task, such as github:owner/repo#12", 400);
    if (on !== "on" && on !== "off") return refuse("on must be on or off", 400);
    const ref = shortRef(item);
    let [asked, ready] = [null, false];
    try { [asked, ready] = await Promise.all([ctx.a.doneAsks.of(item), ctx.a.doneAsks.ready()]); } catch { return unread(); }
    if (on === "off") {
      if (asked === null) return { unchanged: `Nobody asked to hear when ${ref} is done.` };
      return { target: item, payload: { item, on }, plan: { ref, on, item }, extra: { atOnce: true }, summary: [`Send no message when ${ref} is done`] };
    }
    if (asked !== null) return { unchanged: `${asked.by} asked to hear when ${ref} is done already.` };
    const read = await factsOf(item, ctx);
    if (read.refuse) return read.refuse;
    if (isOver(read.facts)) return refuse(`${ref} is done already.`);
    if (!ready) return refuse(DONE_TELL_WORDS.silent);
    return { target: item, payload: { item, on }, plan: { ref, on, item }, extra: { atOnce: true }, summary: [`Send one message when ${ref} is done`, "Your own script sends it, as it does for what waits for you", "It starts nothing and costs nothing"] };
  },
  async apply(entry, ctx) {
    const { item, on } = entry.payload;
    if (on === "off") { await ctx.a.doneAsks.forget(item); return { ok: true }; }
    // Its end as it is now, so one that came since the preview is not waited for.
    const read = await factsOf(item, ctx);
    if (read.refuse) return read.refuse.state === "valkey" ? { unreachable: true } : { invalid: read.refuse.refusal };
    if (isOver(read.facts)) return { invalid: `${entry.plan?.ref ?? shortRef(item)} is done already.` };
    return (await ctx.a.doneAsks.ask(item, { by: byOf(ctx), facts: read.facts })) === "ok" ? { ok: true } : { invalid: DONE_TELL_WORDS.full };
  },
}]);

export const DONE_TELL_WRITE_RULES = Object.freeze({
  [DONE_TELL_ACTION]: {
    fields: ["item", "on"], danger: false,
    undo: (out) => (out.plan.on === "on" ? "Send no message" : "Tell me after all"),
    inverse: (out) => ({ action: DONE_TELL_ACTION, body: { item: out.plan.item, on: out.plan.on === "on" ? "off" : "on" } }),
    confirmLabel: (out) => (out.plan.on === "on" ? "Tell me" : "Send no message"),
    done: (out) => (out.plan.on === "on" ? `You get a message when ${out.plan.ref} is done` : `No message when ${out.plan.ref} is done`),
  },
});
