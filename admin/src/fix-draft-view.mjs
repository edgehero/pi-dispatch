/**
 * Draft a fix on the Zero touch page (issue #1314, `DES-FIX-DRAFT`): whether a group of questions can have one drafted now, what is
 * asked for, and a draft as an operator's page holds it. The page and the preview read the one judgement here, so a button is never
 * offered for a draft its preview refuses. What a draft is and how it is kept is the worker's `fix-draft.mjs`.
 *
 * A DRAFT IS TEXT A MODEL WROTE. It fills a field a person reads; it is never an instruction to this console, and only an operator's
 * copy of the page holds one.
 */
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import { FIX_DRAFT_EXCERPTS, FIX_DRAFT_ROOM_MIN, FIX_DRAFT_STATES, FIX_DRAFT_WHY, fixDraftJobId, fixDraftUnusable, isFixDraftId, roomLeft, triggerDigestOf } from "@edgehero/pi-dispatch/fix-draft";
import { roleMapFor } from "@edgehero/pi-dispatch/model-roles";
import { fixDraftTerms } from "@edgehero/pi-dispatch/question-groups";
import { optedOutOf } from "@edgehero/pi-dispatch/projects";
import { memberRepo } from "@edgehero/pi-dispatch/roadmap-items";

/** Why a group can have none drafted, a word each, and the sentence a person reads. */
export const FIX_DRAFT_NOT = Object.freeze({
  off: "Drafting is off for this deployment: turn it on under Questions and drafts.",
  project: "This project opted out of drafted fixes, in its Settings.",
  projects: "The projects file could not be read, so whether this project opted out is not known.",
  trigger: "Its automation takes no instructions here: a schedule's belong in its task.",
  room: `Its automation's instructions have fewer than ${FIX_DRAFT_ROOM_MIN} characters left. Shorten them first.`,
  repository: "Only questions about a repository on a forge can have a fix drafted.",
});

/** An entry of the triggers file whose `run.instructions` can take a sentence. */
export const takesInstructions = (entry) => entry !== null && typeof entry === "object" && !["cron", "watch", "after_merge"].includes(entry.on?.type);

/**
 * What a draft for `group` would be asked with, `{ fields, terms }` without its runs, or `{ not }`, a key of `FIX_DRAFT_NOT`. `config` the
 * loaded `zeroTouch` section, `entries` the triggers as the file has them, `projects` the projects, null where they were not read.
 */
export function fixDraftAsk({ group, config, entries, projects }) {
  const terms = fixDraftTerms(config);
  if (terms === null) return { not: "off" };
  if (projects === null) return { not: "projects" };
  if (projects.some((p) => p.id === group.project && optedOutOf(p, "fix-drafts"))) return { not: "project" };
  const entry = entries?.[group.triggerIndex];
  if (!takesInstructions(entry)) return { not: "trigger" };
  const member = `${entry.run?.kind}:${group.repo}`;
  if (memberRepo(member) === null) return { not: "repository" };
  if (roomLeft(entry.run?.instructions) < FIX_DRAFT_ROOM_MIN) return { not: "room" };
  return { terms, fields: { groupId: group.id, scopeId: group.scopeId, project: group.project ?? null, member, index: group.triggerIndex, triggerDigest: triggerDigestOf(entry), model: terms.model, capMicros: terms.capMicros } };
}

/**
 * The model a draft runs on, as its preview names it: `{ ref, role }`, `role` where the file or its default names one, or `{ unknown }`, a
 * role the file names and nothing holds. As the worker resolves it at the pickup (`modelOf`); `fallback` the deployment's own.
 */
export function fixDraftModel({ terms, modelRoles, project, fallback }) {
  if (!terms.model.startsWith("role:")) return { ref: terms.model, role: null };
  const role = terms.model.slice(5);
  const ref = roleMapFor(modelRoles, project)[role];
  if (typeof ref === "string") return { ref, role };
  return terms.declared ? { unknown: role } : { ref: fallback, role: null };
}

/** The runs a draft reads, of those a group still holds: the newest first, `FIX_DRAFT_EXCERPTS` at most. */
export const FIX_DRAFT_RUNS = FIX_DRAFT_EXCERPTS;

/** What the page's report adds to a group nobody fixed yet: whether one can be drafted, the room its sentence has, and its newest draft. */
export function groupDraft({ group, drafts, config, entries, projects }) {
  const ask = fixDraftAsk({ group, config, entries, projects });
  const draft = drafts?.find((d) => d.groupId === group.id) ?? null;
  const entry = entries?.[group.triggerIndex];
  return {
    draftNot: ask.not ?? null,
    called: entry === undefined || entry === null ? null : automationName(entry, group.triggerIndex, () => `trigger ${group.triggerIndex + 1}`),
    room: takesInstructions(entry) ? roomLeft(entry.run?.instructions) : null,
    ...(draft !== null && { draft: { ...draft, unusable: fixDraftUnusable(draft, entries?.[draft.index]) } }),
  };
}

const said = (v, max) => (typeof v === "string" && v !== "" && v.length <= max && !/[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(v) ? v : null);
const countOf = (v) => (Array.isArray(v) ? v.length : Number.isSafeInteger(v) && v >= 0 ? v : 0);
const micros = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);

/** A draft rebuilt from what an operator's page may draw of it, or null. */
export function fixDraftShown(raw) {
  if (raw === null || typeof raw !== "object" || !isFixDraftId(raw.id) || !FIX_DRAFT_STATES.includes(raw.state)) return null;
  const sentence = raw.state === "drafted" ? said(raw.sentence, 2000) : null;
  if (raw.state === "drafted" && sentence === null) return null;
  return {
    id: raw.id, jobId: fixDraftJobId(raw.id), state: raw.state, sentence, because: sentence === null ? null : said(raw.because, 280),
    // A page projects its data and its panels project it again: a count stays the count it is.
    read: countOf(raw.runs ?? raw.read), addresses: countOf(raw.addresses), skill: raw.skill === true,
    why: FIX_DRAFT_WHY.includes(raw.why) ? raw.why : null, unusable: ["changed", "room"].includes(raw.unusable) ? raw.unusable : null,
    capMicros: micros(raw.capMicros), costMicros: micros(raw.costMicros), host: said(raw.host, 64),
  };
}
