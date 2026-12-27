/**
 * What a person says of a project's parts (issue #1668, `REQ-PROJECT-PROGRESS`), each with a preview and an Undo:
 *
 *   part-save        add a part, change one, or put back one that was taken out: the whole part, so a field that is left out goes;
 *   part-remove      take one out. Its closed weeks keep it;
 *   part-mark        say that a part works, or take that back. A person's word goes no further than Works;
 *   parts-add        add several at once, as a person left them of what pi proposed, and
 *   parts-remove     take those out again, its Undo;
 *   project-repair   a label that says a task puts right what worked before.
 *
 * A PERSON'S ALONE (`action-policy.mjs`, `PAGE_UNASKABLE`): no tool, agent token, Assistant or kept page says what a project is measured by,
 * and nothing that does the work says that it works. All but the mark are writes of projects.json, audited as `project-edit`.
 */
import { PARTS_MAX, PART_CHECK_MAX, PART_ID_RE, PART_NAME_MAX, PART_TEST_MAX, partCheckProblem, partFilesProblem, partNameProblem, partsOf, partTestProblem } from "@edgehero/pi-dispatch/project-parts";
import { taskLabelProblem } from "@edgehero/pi-dispatch/task-kinds";
import { filesOf, planPartRemove, planPartSave, planPartsAdd, planPartsRemove, planRepairLabel } from "../project-parts-plan.mjs";
import { projectAt } from "../write-plans.mjs";
import { escapeInterpreted } from "../panel.mjs";
import { byOf } from "./roadmap-actions.mjs";

export const PART_ACTION_NAMES = Object.freeze(["part-save", "part-remove", "part-mark", "parts-add", "parts-remove", "project-repair"]);
/** The fields of one row of the form that adds several, each with its row's number behind it. A row that is not ticked (`add`) adds nothing. */
export const PARTS_ADD_FIELDS = Object.freeze(["add", "name", "test", "label", "files", "repo"]);
const ROWS = Object.freeze(Array.from({ length: PARTS_MAX }, (_, i) => i + 1));

const refuse = (refusal, status = 409) => ({ refusal, status });
const UNREAD = "What is kept of this part could not be read, so nothing was changed. Try again in a moment.";
const LATER = "A newer release of pi-dispatch wrote what is kept of this part, so this console cannot change it. Upgrade the console.";

/** The part's fields of a body, each held to the file's own rule, so that a refusal names the field. */
function fieldsOfBody(body, { text, BadRequest }) {
  const say = (name, why) => { if (why !== null) throw new BadRequest(`${name} ${why}`); };
  const one = (key, max, problem) => {
    if (body[key] === undefined || body[key] === "") return {};
    const value = text(body, key, { max: max * 4 });
    say(key, problem(value));
    return { [key]: value.trim() };
  };
  const name = text(body, "name", { required: true, max: PART_NAME_MAX * 4 });
  say("name", partNameProblem(name));
  if (body.files !== undefined && typeof body.files !== "string" && !Array.isArray(body.files)) throw new BadRequest("files must be paths, one on a line");
  const files = body.files === undefined ? [] : filesOf(body.files);
  if (files.length > 0) say("files", partFilesProblem(files));
  const fields = {
    name: name.trim(), ...one("test", PART_TEST_MAX, partTestProblem), ...one("label", 255, taskLabelProblem), ...(files.length > 0 && { files }),
    ...(body.repo !== undefined && body.repo !== "" && { repo: text(body, "repo", { max: 300 }) }), ...one("check", PART_CHECK_MAX, partCheckProblem),
  };
  if (fields.label === undefined && fields.files === undefined) throw new BadRequest("name a label, files or both: a task belongs to the part by them");
  return fields;
}

/** The ticked rows of the form that adds several. A refusal says which row it is of. */
function partsOfBody(body, { text, BadRequest }) {
  const rows = ROWS.map((n) => ({ n, row: Object.fromEntries(PARTS_ADD_FIELDS.map((key) => [key, body[`${key}${n}`]]).filter(([, value]) => value !== undefined)) }));
  return rows.filter(({ row }) => row.add !== undefined).map(({ n, row: { add, ...fields } }) => {
    if (add !== true) throw new BadRequest(`add${n} must be true or left out`);
    try { return fieldsOfBody(fields, { text, BadRequest }); } catch (error) {
      if (error instanceof BadRequest) throw new BadRequest(`part ${n}: ${error.message}`);
      throw error;
    }
  });
}

const partOfBody = (body, { text, BadRequest }, required = true) => {
  if (!required && (body.part === undefined || body.part === "")) return undefined;
  const part = text(body, "part", { required: true, max: 32 });
  if (!PART_ID_RE.test(part)) throw new BadRequest("part must be a part's own id");
  return part;
};

/** Them all, `fileAction` and `write` the table's own, whose preview and write those of the file keep. */
export function partActions({ fileAction, write, text, BadRequest }) {
  const tools = { text, BadRequest };
  const onFile = (name, build) => fileAction({ name, kind: "project-edit", build: (body, ctx) => build(body, { paths: ctx.a.paths, env: ctx.a.env, fs: ctx.fs }), target: (ctx) => ctx.a.paths.projectsFile, write });
  const project = (body) => text(body, "project", { required: true, max: 64 });
  return [
    onFile("part-save", (body, at) => {
      const params = { id: project(body), part: partOfBody(body, tools, false), fields: fieldsOfBody(body, tools), at: body.at };
      if (params.at !== undefined && (!Number.isSafeInteger(params.at) || params.at < 0)) throw new BadRequest("at must be a part's place");
      return planPartSave({ params, ...at });
    }),
    onFile("part-remove", (body, at) => planPartRemove({ params: { id: project(body), part: partOfBody(body, tools) }, ...at })),
    {
      name: "part-mark", kind: "part-mark", paid: false, bulk: false, needs: ["fleet"],
      async preview(body, ctx) {
        const id = project(body);
        const part = partOfBody(body, tools);
        const { on } = body;
        if (typeof on !== "boolean") throw new BadRequest("on must be true or false");
        const at = projectAt(ctx.a.paths, id, ctx.fs);
        if (at.refusal) return refuse(at.refusal);
        const named = partsOf(at.cur).find((p) => p.id === part);
        if (named === undefined) return refuse(`${id} has no such part any more. Reload the page; nothing was changed.`, 404);
        const now = await Promise.resolve().then(() => ctx.a.fleet.projectProgress.part(id, part)).catch(() => null);
        if (now === null) return { ...refuse(UNREAD, 503), state: "valkey" };
        if (now.unread) return refuse(LATER);
        if (now.marked === on) return { unchanged: on ? `${escapeInterpreted(named.name)} is marked as working already; nothing was changed` : `${escapeInterpreted(named.name)} is not marked as working; nothing was changed` };
        return {
          target: id, payload: { project: id, part, name: named.name, on },
          plan: { project: id, part, name: named.name, on },
          summary: on
            ? [`Mark ${escapeInterpreted(named.name)} of ${id} as working`, "It shows Works, and says that you marked it", "It never becomes Proven by your word: a test of main has to say that", "It shows Broke again when a test of main fails for it, or a merge of it is taken back", "It starts nothing and costs nothing"]
            : [`Take back that ${escapeInterpreted(named.name)} of ${id} works`, "It shows what the tests, the runs and the roadmap say of it", "It starts nothing and costs nothing"],
        };
      },
      async apply(entry, ctx) {
        const { project: id, part, on } = entry.payload;
        try {
          const got = await ctx.a.fleet.projectProgress.mark(id, part, on, byOf(ctx));
          return got?.unread ? { invalid: LATER } : { ok: true };
        } catch { return { invalid: "Valkey did not answer the write, so this may or may not have happened: reload the page to see", partial: true }; }
      },
    },
    onFile("parts-add", (body, at) => planPartsAdd({ params: { id: project(body), parts: partsOfBody(body, tools) }, ...at })),
    onFile("parts-remove", (body, at) => {
      const id = project(body);
      const { parts } = body;
      if (!Array.isArray(parts) || parts.length === 0 || parts.length > PARTS_MAX || !parts.every((id) => typeof id === "string" && PART_ID_RE.test(id))) throw new BadRequest("parts must be the ids of the parts");
      return planPartsRemove({ params: { id, parts }, ...at });
    }),
    onFile("project-repair", (body, at) => {
      const params = { id: project(body), label: text(body, "label", { required: true, max: 300 }), on: body.on };
      if (typeof params.on !== "boolean") throw new BadRequest("on must be true or false");
      return planRepairLabel({ params, ...at });
    }),
  ];
}

export const PART_WRITE_RULES = Object.freeze({
  "part-save": {
    fields: ["project", "part", "at", "name", "test", "label", "files", "repo", "check"], danger: false,
    undo: (out) => (out.plan.was === null ? "Take the part out again" : "Put the part back as it was"),
    inverse: (out) => (out.plan.was === null ? { action: "part-remove", body: { project: out.plan.project, part: out.plan.part } } : { action: "part-save", body: { project: out.plan.project, part: out.plan.part, ...out.plan.was } }),
    confirmLabel: (out) => (out.plan.was === null ? "Add the part" : "Save the part"),
    done: (out) => (out.plan.was === null ? `Added ${out.plan.name} to ${out.plan.project}` : `Saved ${out.plan.name} of ${out.plan.project}`),
  },
  "part-remove": {
    fields: ["project", "part"], danger: false,
    undo: () => "Put the part back, with its history",
    inverse: (out) => ({ action: "part-save", body: { project: out.plan.project, part: out.plan.part, at: out.plan.at, ...out.plan.was } }),
    confirmLabel: () => "Take the part out",
    done: (out) => `Took ${out.plan.name} out of ${out.plan.project}`,
  },
  "part-mark": {
    fields: ["project", "part", "on"], danger: false,
    undo: (out) => (out.payload.on ? "Take the mark back" : "Mark it as working again"),
    inverse: (out) => ({ action: "part-mark", body: { project: out.payload.project, part: out.payload.part, on: !out.payload.on } }),
    confirmLabel: (out) => (out.payload.on ? "Mark as working" : "Take it back"),
    done: (out) => (out.payload.on ? `${out.payload.name} is marked as working` : `${out.payload.name} is not marked as working any more`),
  },
  "parts-add": {
    fields: ["project", ...ROWS.flatMap((n) => PARTS_ADD_FIELDS.map((key) => `${key}${n}`))], danger: false,
    undo: (out) => (out.plan.parts.length === 1 ? "Take the part out again" : `Take the ${out.plan.parts.length} parts out again`),
    inverse: (out) => ({ action: "parts-remove", body: { project: out.plan.project, parts: out.plan.parts } }),
    confirmLabel: (out) => (out.plan.parts.length === 1 ? "Add the part" : `Add the ${out.plan.parts.length} parts`),
    done: (out) => `Added ${out.plan.parts.length === 1 ? out.plan.names[0] : `${out.plan.parts.length} parts`} to ${out.plan.project}`,
  },
  "parts-remove": {
    fields: ["project", "parts"], danger: false,
    undo: () => "Add them again, by hand or from what pi proposed: they start anew",
    inverse: () => null,
    confirmLabel: () => "Take them out",
    done: (out) => `Took ${out.plan.parts.length === 1 ? out.plan.names[0] : `${out.plan.parts.length} parts`} out of ${out.plan.project}`,
  },
  "project-repair": {
    fields: ["project", "label", "on"], danger: false,
    undo: (out) => (out.plan.on ? "Take the label off again" : "Count the label as repair again"),
    inverse: (out) => ({ action: "project-repair", body: { project: out.plan.project, label: out.plan.label, on: !out.plan.on } }),
    confirmLabel: (out) => (out.plan.on ? "Count it as repair" : "Take the label off"),
    done: (out) => (out.plan.on ? `Tasks with ${out.plan.label} count as repair in ${out.plan.project}` : `Tasks with ${out.plan.label} do not count as repair in ${out.plan.project}`),
  },
});
