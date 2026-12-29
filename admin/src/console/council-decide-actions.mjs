/**
 * A person lets a project's council decide, and takes that back (issue #1241, the WorkProjectCouncilCalm card), in the console's one action table:
 *
 *   council-decide-on   a danger preview and a Confirm, a person's alone. It writes `decide` into projects.json and then the switch in Valkey, and judges everything again
 *                       at the confirm, before either: the bar, every worker's release, a dollar cap on every run that could go on.
 *   council-decide-off  at once, with no Confirm: it only sends the person more. The switch goes off first, which holds for every settle that is not written yet, and the file after it.
 *
 * Planned by `council-door.mjs`; the switch is the worker's own (`council-decide.mjs`), through the fleet reader's `councilSwitch`.
 */
import { COUNCIL_BAR } from "@edgehero/pi-dispatch/council-count";
import { councilDoor, planCouncilDecide, repliesHere, runMicrosHere, uncappedHere } from "../council-door.mjs";
import { projectAt } from "../write-plans.mjs";

export const COUNCIL_DECIDE_ACTION_NAMES = Object.freeze(["council-decide-on", "council-decide-off"]);
const NEEDS = Object.freeze(["plans", "rm", "paths", "fleet"]);
const UNANSWERED = "Valkey did not answer";

/** What the door is judged on now: how the council stands, the live workers and the automations with no cap. `stands` null where Valkey did not answer. */
async function standsNow(ctx, project) {
  const at = projectAt(ctx.a.paths, project, ctx.fs);
  if (at.refusal) return { at, stands: null, door: [] };
  const [stands, hosts] = await Promise.all([ctx.a.fleet.councilSwitch.standing(at.cur), ctx.a.fleet.councilSwitch.hosts()]);
  const files = { triggersPath: ctx.a.paths.triggersPath, capMicros: () => ctx.a.rm.envelopeJobCap({ settingsFile: ctx.a.paths.settingsFile, env: ctx.a.env ?? {}, fs: ctx.fs }), fs: ctx.fs };
  const uncapped = uncappedHere(files);
  return { at, stands, door: councilDoor({ project: at.cur, stands, hosts, uncapped }), uncapped, runMicros: at.cur.council ? runMicrosHere({ ...files, settings: at.cur.council }) : null, replies: repliesHere({ ...files, members: at.cur.members }) };
}

export function councilDecideActions({ fileAction, write, text }) {
  const id = (body) => text(body, "project", { required: true, max: 64 });
  const act = (on) => {
    const name = on ? "council-decide-on" : "council-decide-off";
    const file = fileAction({
      name, kind: name,
      build: async (body, ctx) => {
        const project = id(body);
        const { stands, door, runMicros, replies } = await standsNow(ctx, project);
        return planCouncilDecide({ project, on, stands, door, runMicros, replies, paths: ctx.a.paths, env: ctx.a.env, fs: ctx.fs });
      },
      target: (ctx) => ctx.a.paths.projectsFile, write,
      keep: (p) => ({ project: p.project, writes: p.writes, n: p.n }),
    });
    return {
      ...file, needs: NEEDS, forgetsQuestions: true,
      async preview(body, ctx) {
        const project = id(body);
        const { stands, door, runMicros, replies } = await standsNow(ctx, project);
        const got = planCouncilDecide({ project, on, stands, door, runMicros, replies, paths: ctx.a.paths, env: ctx.a.env, fs: ctx.fs });
        if (!got.plan) return got;
        // The file says it already, so the switch is all there is to write.
        const out = got.plan.writes ? await file.preview(body, ctx) : { payload: { kept: { project, writes: false, n: got.plan.n } }, summary: [got.plan.title, ...got.plan.summary, `Audited as ${name}`], plan: got.plan };
        // The audit row names the council it is about, and not only the file, which holds every project's.
        return out.refusal || out.unchanged ? out : { ...out, target: `${project}'s council`, free: true, ...(on ? {} : { extra: { ...out.extra, atOnce: true } }) };
      },
      async apply(entry, ctx) {
        const { project, writes, n } = entry.payload.kept;
        const by = ctx.session.name;
        if (!on) {
          const closed = await ctx.a.fleet.councilSwitch.close({ project, by });
          const res = writes ? await file.apply(entry, ctx) : { ok: true };
          if (res?.ok && closed.ok) return res;
          if (res?.ok) return { ok: true, note: `${UNANSWERED}, so its switch may still be on. projects.json says shadow, and by that alone nothing is settled; each worker reads it within a minute.` };
          return closed.ok ? { invalid: `${res?.invalid ?? "projects.json was not written"}. Its switch is off, so every request comes to a person all the same`, partial: true } : res;
        }
        // All of it again, at this moment: a preview is minutes old, and what opens here lets paid runs go on with nobody asked.
        const { at, stands, door, uncapped } = await standsNow(ctx, project);
        if (at.refusal || door.length > 0) return { invalid: `${at.refusal ?? door.map((d) => d.text).join(". ")}. Nothing was changed, and every request comes to a person` };
        if (stands.mode === "decide") return { invalid: `${project}'s council decides already; nothing was changed` };
        // A preview from before somebody pressed Back to shadow, or before it went there by itself, is no answer to that: the switch has another number since.
        if (stands.n !== n) return { invalid: `${project}'s council was put back in shadow, or let decide, since this preview. Nothing was changed: look again and preview it once more` };
        if (writes) { const res = await file.apply(entry, ctx); if (!res?.ok) return res; }
        const now = projectAt(ctx.a.paths, project, ctx.fs);
        const opened = now.refusal ? { refused: "mode" } : await ctx.a.fleet.councilSwitch.open({ project: now.cur, by, uncapped: uncapped.map((t) => t.index) });
        if (opened.ok) return { ok: true };
        const why = opened.unread ? `${UNANSWERED}, so its switch may or may not be on: reload the page`
          : opened.refused === "below-bar" ? `its record moved meanwhile: ${opened.bar.agreed} of its newest ${opened.bar.requests} agreed, and ${COUNCIL_BAR.agreed} of ${COUNCIL_BAR.requests} have to` : "what it was judged on changed meanwhile";
        return { invalid: `${why}.${writes ? " projects.json says decide, which alone works as shadow" : ""}`, ...(writes || opened.unread ? { partial: true } : {}) };
      },
    };
  };
  return [act(true), act(false)];
}

export const COUNCIL_DECIDE_WRITE_RULES = Object.freeze({
  "council-decide-on": Object.freeze({
    fields: ["project"], danger: true,
    undo: () => ({ bar: "Back to shadow, at once and without a Confirm", after: "Put it back in shadow" }),
    inverse: (out) => ({ action: "council-decide-off", body: { project: out.payload.kept.project } }),
    confirmLabel: () => "Let the council decide",
    done: (out) => `${out.payload.kept.project}'s council decides`,
  }),
  "council-decide-off": Object.freeze({
    fields: ["project"], danger: false,
    undo: () => "Let it decide again under Council in the project's Settings, once it meets the bar",
    inverse: () => null,
    confirmLabel: () => "Back to shadow",
    done: (out) => `${out.payload.kept.project}'s council is back in shadow: every request comes to you`,
  }),
});
