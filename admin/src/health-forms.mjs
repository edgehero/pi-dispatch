/**
 * One health target as a form (issue #1316): its measure, its limit, how often its source is measured, and the watch rule that
 * keeps an issue open while it is off. A page draws the form from the file's values (`healthFormValues`); the planner
 * (`file-forms.mjs`, `health-set`) lays what a person sent over the values the page drew (`healthFromForm`), each refused under
 * its own field.
 *
 * WHAT A SAVE KEEPS. The source's other targets, its daily cap and every key of the rule no box draws stay as the file has them:
 * only what a person changed is written, as `watch-learn-forms.mjs` does. The rule's own caps, match and cooldown are its Edit
 * tab's (`watch-set`).
 *
 * A PROBE BY ITS NAME. A target names a probe; which script answers to it is `PI_HEALTH_PROBES` on a machine, that machine's own
 * setting, and never written here.
 *
 * Nothing here reads or writes a file: a panel imports this module and never reaches the planner.
 */
import { isProjectId } from "@edgehero/pi-dispatch/projects";
import { HEALTH_FORGES, HEALTH_INTERVAL_MAX, HEALTH_INTERVAL_MIN, HEALTH_MEASURES, HEALTH_PROBE_RE, HEALTH_TARGETS_MAX, WATCH_ID_RE, healthRepo, isHealthSource, watchDurationMs } from "@edgehero/pi-dispatch/watch-contract";

export { HEALTH_FORGES, HEALTH_INTERVAL_MAX, HEALTH_INTERVAL_MIN, HEALTH_MEASURES, HEALTH_TARGETS_MAX };

const SOURCE_FIELDS = Object.freeze(["project", "every"]);
const TARGET_FIELDS = Object.freeze(["measure", "forge", "repo", "label", "probe", "bound", "limit"]);
const RULE_FIELDS = Object.freeze(["issueForge", "issueRepo", "closeAfter"]);
/** Every field the target's form sends; `remove` is `yes` on the press that takes the target away. */
export const HEALTH_FORM_FIELDS = Object.freeze(["sourceId", ...SOURCE_FIELDS, "target", ...TARGET_FIELDS, "ruleId", ...RULE_FIELDS, "remove", "sourceDigest", "ruleDigest"]);

/** What a new rule starts with: one finding is enough, and a target that stays off writes its issue once an hour at most. */
export const HEALTH_RULE_NEW = Object.freeze({ window: "1m", cooldownMinutes: 60, maxPerDay: 500 });

const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const str = (v) => (v === undefined || v === null ? "" : String(v));
const refuse = (field, words) => ({ refusal: `${words}. Nothing was changed.`, field });
/** A repository the file writes forge first, as its two boxes. */
const repoBoxes = (value) => {
  const got = healthRepo(value);
  return { forge: got?.kind ?? "", repo: got?.repo ?? "" };
};
const closes = (text) => {
  try {
    return watchDurationMs(text) > 0;
  } catch {
    return false;
  }
};

/**
 * The form's fields as a page draws them from the file's values: `source` the health source `sourceId` names, `target` the id of one of
 * its targets, `rule` the watch rule (a triggers entry) that keeps its issue. A part the file does not hold draws empty.
 */
export function healthFormValues({ sourceId = null, source = null, target = null, rule = null } = {}) {
  const health = plain(source?.health) ? source.health : {};
  const t = (Array.isArray(health.targets) ? health.targets : []).find((x) => x?.id === target) ?? null;
  const issue = plain(rule?.run?.issue) ? rule.run.issue : {};
  return {
    sourceId: str(sourceId ?? rule?.on?.source), project: str(source?.project), every: str(health.intervalMinutes),
    target: str(t?.id), measure: str(t?.measure), ...repoBoxes(t?.repo), label: str(t?.label), probe: str(t?.probe),
    bound: t?.min !== undefined ? "min" : "max", limit: str(t?.max ?? t?.min),
    ruleId: str(rule?.on?.id), issueForge: str(issue.kind), issueRepo: str(issue.repo), closeAfter: str(issue.closeAfter),
  };
}

/** One target from its boxes, or `{ refusal, field }`. The keys its measure does not take are left out, whatever their boxes hold. */
function targetFrom(form) {
  const box = (key) => str(form[key]).trim();
  const id = box("target");
  if (!WATCH_ID_RE.test(id)) return refuse("target", "A target's name is up to 64 letters, digits, _ and -, and starts with a letter or digit");
  const measure = box("measure");
  if (!HEALTH_MEASURES.includes(measure)) return refuse("measure", `What it measures is one of ${HEALTH_MEASURES.join(", ")}`);
  const out = { id, measure };
  if (measure === "probe") {
    if (!HEALTH_PROBE_RE.test(box("probe"))) return refuse("probe", "Write the name of a probe a machine declares in PI_HEALTH_PROBES, never its path");
    out.probe = box("probe");
  } else {
    if (!HEALTH_FORGES.includes(box("forge"))) return refuse("forge", `It is read on ${HEALTH_FORGES.join(", ")}; on another forge, use a probe`);
    const repo = `${box("forge")}:${box("repo")}`;
    if (healthRepo(repo) === null) return refuse("repo", "Write the repository as owner/name, such as acme/shop");
    out.repo = repo;
    if (measure !== "ci-red-hours") {
      if (box("label") === "" || box("label").includes(",") || Buffer.byteLength(box("label")) > 100) return refuse("label", "It counts what carries one label: write that label, at most 100 bytes and with no comma");
      out.label = box("label");
    }
  }
  if (!["max", "min"].includes(box("bound"))) return refuse("bound", "Its limit is the most or the least it may be: max or min");
  if (!/^-?\d{1,12}(?:\.\d{1,6})?$/.test(box("limit"))) return refuse("limit", "Its limit is a number, such as 0 or 85.5");
  out[box("bound")] = Number(box("limit"));
  return out;
}

/**
 * What a form writes over `doc`: `{ sourceId, source, ruleId, rule }`, `undefined` for a half that stays as it is and null for one
 * that goes, or `{ refusal, field }`. `sourceDrawn` and `ruleDrawn`: the page drew that half from the file, so it is changed rather
 * than taken.
 */
export function healthFromForm(form, doc, { sourceDrawn = false, ruleDrawn = false } = {}) {
  for (const [key, value] of Object.entries(form)) if (value !== undefined && typeof value !== "string") return refuse(key, "This box takes text");
  const sources = plain(doc?.watchSources) ? doc.watchSources : {};
  const triggers = Array.isArray(doc?.triggers) ? doc.triggers : [];
  const sourceId = str(form.sourceId).trim();
  const ruleId = str(form.ruleId).trim();
  if (!WATCH_ID_RE.test(sourceId)) return refuse("sourceId", "A source's name is up to 64 letters, digits, _ and -, and starts with a letter or digit");
  const current = Object.hasOwn(sources, sourceId) ? sources[sourceId] : undefined;
  if (current !== undefined && !isHealthSource(current)) return refuse("sourceId", `${sourceId} is a watch source that is sent or read, not one of health targets`);
  if (current !== undefined && !sourceDrawn) return refuse("sourceId", `A source named ${sourceId} exists already: change it from its own form`);
  const rule = triggers.find((t) => t?.on?.type === "watch" && t.on.id === ruleId);
  const targets = Array.isArray(current?.health?.targets) ? current.health.targets : [];
  const id = str(form.target).trim();
  const at = targets.findIndex((t) => t?.id === id);

  if (form.remove === "yes") {
    if (at < 0) return refuse("target", `${sourceId} has no target ${id}`);
    if (targets.length > 1) return { sourceId, source: { ...structuredClone(current), health: { ...structuredClone(current.health), targets: targets.filter((_, i) => i !== at) } }, ruleId, rule: undefined };
    // The last one takes its source with it, and the rule on it, which could load no more.
    const readers = triggers.filter((t) => t?.on?.type === "watch" && t.on.source === sourceId);
    if (readers.length > 1 || (readers.length === 1 && !(ruleDrawn && rule === readers[0]))) return refuse("target", `${id} is the last target of ${sourceId}, whose rules would then have no source: delete ${readers.map((t) => t.on.id).join(", ")} first`);
    return { sourceId, source: null, ruleId, rule: readers.length === 1 ? null : undefined };
  }

  const next = targetFrom(form);
  if (next.refusal) return next;
  if (at < 0 && targets.length >= HEALTH_TARGETS_MAX) return refuse("target", `${sourceId} has ${HEALTH_TARGETS_MAX} targets, the most one source holds: put this one in another source`);
  const project = str(form.project).trim();
  if (!isProjectId(project)) return refuse("project", "Its project is the id of one of your projects");
  const every = str(form.every).trim();
  if (!/^\d{1,4}$/.test(every) || Number(every) < HEALTH_INTERVAL_MIN || Number(every) > HEALTH_INTERVAL_MAX) return refuse("every", `It is measured every ${HEALTH_INTERVAL_MIN} to ${HEALTH_INTERVAL_MAX} minutes`);
  const list = targets.map((t) => structuredClone(t));
  if (at < 0) list.push(next);
  else if (!same(sorted(list[at]), sorted(next))) list[at] = next;
  const base = current === undefined ? {} : structuredClone(current);
  const source = { ...base, project, health: { ...base.health, intervalMinutes: Number(every), targets: list } };

  const made = ruleFrom(form, { ruleId, rule, sourceId, every: Number(every), ruleDrawn });
  if (made.refusal) return made;
  return { sourceId, source: same(source, current) ? undefined : source, ruleId, rule: made.rule };
}

const sorted = (t) => Object.fromEntries(Object.entries(t).sort(([a], [b]) => (a < b ? -1 : 1)));

/** The rule a form writes: none where it names none, a new one that keeps an issue, or the drawn one with its issue changed. */
function ruleFrom(form, { ruleId, rule, sourceId, every, ruleDrawn }) {
  if (ruleId === "") return RULE_FIELDS.some((key) => str(form[key]).trim() !== "") ? refuse("ruleId", "The rule that keeps its issue needs a name") : { rule: undefined };
  if (!WATCH_ID_RE.test(ruleId)) return refuse("ruleId", "A rule's name is up to 64 letters, digits, _ and -, and starts with a letter or digit");
  if (rule !== undefined && !ruleDrawn) return refuse("ruleId", `A rule named ${ruleId} exists already: change it on its own Edit tab`);
  if (rule !== undefined && rule.on.source !== sourceId) return refuse("ruleId", `The rule ${ruleId} reads the source ${rule.on.source}`);
  // An investigation is the rule's own Edit tab's: nothing of it is a box here, so nothing of it changes.
  if (rule !== undefined && rule.run?.mode !== "issue") return { rule: undefined };
  const box = (key) => str(form[key]).trim();
  if (!HEALTH_FORGES.includes(box("issueForge"))) return refuse("issueForge", `An issue is kept on ${HEALTH_FORGES.join(", ")}`);
  if (healthRepo(`${box("issueForge")}:${box("issueRepo")}`) === null) return refuse("issueRepo", "An issue is opened in a repository: write it as owner/name, such as acme/shop");
  const closeAfter = box("closeAfter");
  if (closeAfter !== "" && !closes(closeAfter)) return refuse("closeAfter", "It closes after the target was met for a time such as 6h: a number, then s, m, h or d; empty never closes it");
  const issue = { kind: box("issueForge"), repo: box("issueRepo"), ...(closeAfter === "" ? {} : { closeAfter }) };
  if (rule === undefined) {
    return { rule: { on: { type: "watch", id: ruleId, source: sourceId, fingerprint: ["target"], window: HEALTH_RULE_NEW.window, cooldown: `${Math.max(HEALTH_RULE_NEW.cooldownMinutes, every)}m`, maxPerDay: HEALTH_RULE_NEW.maxPerDay }, run: { kind: "local", mode: "issue", issue } } };
  }
  const { closeAfter: _was, ...kept } = plain(rule.run.issue) ? rule.run.issue : {};
  const next = { ...structuredClone(rule), run: { ...structuredClone(rule.run), issue: { ...structuredClone(kept), ...issue } } };
  return { rule: same(sorted(next.run.issue), sorted(rule.run.issue ?? {})) ? undefined : next };
}
