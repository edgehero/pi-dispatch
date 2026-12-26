/** Console-only human writes. This module is deliberately absent from the extension's model tool registrations. */
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import * as nodeFs from "node:fs";
import { createHash } from "node:crypto";
import { parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { triggersFileText, writeTriggers } from "@edgehero/pi-dispatch/triggers-file";
import { FIX_DRAFT_DEFAULTS, validateZeroTouchConfig, GROUP_ID_RE, QUESTION_RUN_RE, QUESTION_SCOPE_RE } from "@edgehero/pi-dispatch/question-groups";
import { questionGroupConfigDigest } from "@edgehero/pi-dispatch/question-group-runtime";
import { fixDraftJobId } from "@edgehero/pi-dispatch/fix-draft";
import { REASONS } from "@edgehero/pi-dispatch/reason-catalog";
const digest = text => createHash("sha256").update(text).digest("hex");
const refusal = message => ({ refusal: message });
const consoleOnly = surface => surface === "console" ? null : refusal("This change is available only to a person in the operator console.");
// Every preview below is the writer's own bytes (`triggersFileText` over the plan's mutations, issue #823), and the file
// and the instruction's preview are parsed with the writer's version rules (`versions`, for tests): a copy serialized
// here would carry no stamp, and under a rule would read as a version 1 file holding a version 2 value.
function readDocument(paths, fs, versions) {
  const text = fs.readFileSync(paths.triggersPath, "utf8");
  const loaded = parseTriggersDocument(text, paths.triggersPath, versions);
  return { text, loaded, raw: JSON.parse(text), expect: [{ path: paths.triggersPath, text }] };
}
function sourceContext(record, groupId) {
  if (!record || !QUESTION_RUN_RE.test(record.jobId ?? "") || !QUESTION_SCOPE_RE.test(record.touchScopeId ?? record.scopeId ?? "")) return null;
  if (GROUP_ID_RE.test(groupId ?? "") && ["awaiting-input", "awaiting-approval"].includes(record.reason)) return { runId: record.jobId, scopeId: record.touchScopeId ?? record.scopeId, project: record.project ?? null, groupId, reason: null };
  if (record.outcome === "policy" && Object.hasOwn(REASONS, record.reason)) return { runId: record.jobId, scopeId: record.touchScopeId ?? record.scopeId, project: record.project ?? null, groupId: null, reason: record.reason };
  return null;
}
/**
 * What a grouping's preview says of a question whose status reads `pending` (issue #987). The status is a mark, never a
 * count of jobs: the console writes it before its add and the worker when the job starts, and only a status write
 * replaces it: the result a grouping records at its end (assigned, unassigned, failed, stale, or its source gone), or
 * the console's own put-back where its add provably queued nothing. A grouping the worker refuses before it starts (the
 * configuration changed since, the classifier is not priced) writes none, and neither does an add or a status write
 * whose answer was lost. So the line says what the mark can mean and how long it stays, where it said "a previous
 * grouping is pending or its result could not be confirmed" and nothing of when that ends.
 */
export const GROUP_PENDING_LINE = "A grouping of this question is marked pending: one is queued or running, an earlier request or its status write was not confirmed, or an earlier grouping ended without recording a result. The mark stays until a grouping records a result or the question's record expires. Confirming this request can pay for another classification.";
export function planZeroTouchGroup({ params, config, meta, surface = "console" } = {}) {
  const denied = consoleOnly(surface); if (denied) return denied;
  let checked; try { checked = validateZeroTouchConfig(config); } catch { return refusal("The zeroTouch configuration is invalid; correct it before grouping questions."); }
  if (!checked?.capture) return refusal("Private question capture is not enabled in the reviewed zeroTouch configuration.");
  if (!QUESTION_RUN_RE.test(params?.runId ?? "") || !meta || meta.runId !== params.runId || !["unassigned", "failed", "stale", "refused", "pending"].includes(meta.status) || !/^[a-f0-9]{64}$/.test(meta.digest ?? "")) return refusal("The question has no available, unassigned private source. Read its grouping status and try again.");
  return { plan: { kind: "question-grouping", runId: meta.runId, digest: meta.digest, configDigest: questionGroupConfigDigest(checked), model: checked.model, maxCostUsd: checked.maxCostUsd, title: "Group this question?", summary: [`Classify the meaning of ${meta.runId} with ${checked.model}, capped at $${checked.maxCostUsd}.`, "The job returns a group id only. It cannot answer a question or name a group.", ...(meta.status === "pending" ? [GROUP_PENDING_LINE] : [])], target: meta.runId, expect: null } };
}
export function planZeroTouchName({ params, paths, fs = nodeFs, surface = "console", versions = {} } = {}) {
  const denied = consoleOnly(surface); if (denied) return denied;
  if (!GROUP_ID_RE.test(params?.groupId ?? "")) return refusal("The group id is not valid.");
  let doc; try { doc = readDocument(paths, fs, versions); } catch { return refusal("The triggers file could not be read and validated."); }
  if (!doc.loaded.zeroTouch) return refusal("The reviewed zeroTouch configuration is absent.");
  const config = { ...doc.loaded.zeroTouch, names: { ...doc.loaded.zeroTouch.names, [params.groupId]: params.name } };
  try { validateZeroTouchConfig(config); } catch { return refusal("A group name must have 1 to 120 characters without control or direction-changing characters."); }
  const before = doc.loaded.zeroTouch.names[params.groupId] ?? null;
  if (before === params.name) return { unchanged: "The group already has that name." };
  const mutate = entries => entries, mutateDocument = raw => ({ ...raw, zeroTouch: config });
  return { plan: { kind: "question-group-name", groupId: params.groupId, name: params.name, before, target: paths.triggersPath, expect: doc.expect, beforeText: doc.text, afterText: triggersFileText(mutate(doc.raw.triggers), mutateDocument(doc.raw), versions), mutate, mutateDocument, title: "Name this question group?", summary: ["Use the name you wrote for this group. The model never writes a group name."] } };
}
/**
 * The `zeroTouch` section as its form shows it (issue #1314), for an operator: what is kept and what groups and drafts, with the names of
 * its own keys. A key's reference is never shown back. Null where the file has no section, so nothing is kept.
 */
export function zeroTouchSettings(config) {
  if (!config) return null;
  const draft = { ...FIX_DRAFT_DEFAULTS, ...config.fixDraft };
  return { capture: config.capture === true, model: config.model, maxCostUsd: config.maxCostUsd, confidence: config.confidence, keys: Object.keys(config.secrets ?? {}), secretsProfile: config.secretsProfile ?? null, drafts: Number(draft.maxCostUsd) > 0, draftModel: draft.model, draftMaxCostUsd: draft.maxCostUsd };
}
/**
 * Change that section from its form. What the form does not send stays as it is, the names people gave their groups among them. `drafts`
 * off is a cap of 0, which keeps the model; a value that is the default is not written, so a file needs no newer release for it.
 */
export function planZeroTouchSettings({ params, paths, fs = nodeFs, surface = "console", versions = {} } = {}) {
  const denied = consoleOnly(surface); if (denied) return denied;
  let doc; try { doc = readDocument(paths, fs, versions); } catch { return refusal("The triggers file could not be read and validated."); }
  const was = doc.raw.zeroTouch ?? null;
  const next = { ...was, capture: params.capture, model: params.model, maxCostUsd: params.maxCostUsd, confidence: params.confidence, names: was?.names ?? {} };
  const had = { ...FIX_DRAFT_DEFAULTS, ...was?.fixDraft };
  const cap = params.drafts === false ? "0" : params.draftMaxCostUsd;
  if (params.drafts !== false && !(Number(cap) > 0)) return refusal("A drafted fix needs a cap above $0. To make none, switch drafting off.");
  const draft = Object.fromEntries(Object.entries({ ...had, model: params.draftModel, maxCostUsd: cap }).filter(([key, value]) => value !== FIX_DRAFT_DEFAULTS[key]));
  delete next.fixDraft;
  if (Object.keys(draft).length > 0) next.fixDraft = draft;
  if (params.secrets !== undefined) {
    delete next.secrets;
    if (Object.keys(params.secrets).length > 0) next.secrets = params.secrets;
  }
  delete next.secretsProfile;
  if (params.secretsProfile && next.secrets) next.secretsProfile = params.secretsProfile;
  else if (params.secretsProfile) return refusal("A secret profile reads the section's own keys, and it has none. Name the keys, or leave the profile empty.");
  const mutate = (entries) => entries, mutateDocument = (raw) => ({ ...raw, zeroTouch: next });
  const afterText = triggersFileText(doc.raw.triggers, mutateDocument(doc.raw), versions);
  let after;
  try { after = parseTriggersDocument(afterText, paths.triggersPath, versions).zeroTouch; }
  // The loader's own words, without the path it ends with and with no value of a key: it names a key, never what it points at.
  catch (error) { return refusal(settingsRefusal(error, params.secrets)); }
  const [b, a] = [zeroTouchSettings(doc.loaded.zeroTouch), zeroTouchSettings(after)];
  const keysMoved = params.secrets !== undefined && JSON.stringify(was?.secrets ?? {}) !== JSON.stringify(params.secrets);
  if (JSON.stringify(b) === JSON.stringify(a) && !keysMoved) return { unchanged: "The file already says this. Nothing was changed." };
  const onOff = (v) => (v ? "on" : "off");
  const lines = [
    ...(b?.capture === a.capture ? [] : [a.capture ? "Questions runs ask are kept from now on, private and with secrets taken out, so they can be grouped" : "No question is kept from now on. What was kept stays until it expires, and grouping and drafting stop"]),
    ...(b !== null && b.model === a.model && b.maxCostUsd === a.maxCostUsd && b.confidence === a.confidence ? [] : [`Grouping: ${a.model}, at most $${a.maxCostUsd} a question, from ${Math.round(a.confidence * 100)}% sure`]),
    ...(b !== null && b.drafts === a.drafts && b.draftModel === a.draftModel && b.draftMaxCostUsd === a.draftMaxCostUsd ? [] : [`Drafted fixes: ${onOff(a.drafts)}${a.drafts ? `, ${a.draftModel}, at most $${a.draftMaxCostUsd} a draft` : ""}`]),
    ...(keysMoved || (b?.secretsProfile ?? null) !== a.secretsProfile ? [`Its own keys: ${a.keys.length === 0 ? "none, so grouping uses this deployment's" : `${a.keys.join(", ")}${a.secretsProfile === null ? "" : `, read by ${a.secretsProfile}`}`}`] : []),
    "This starts nothing: every grouping and every draft is still a person's paid confirm",
  ];
  return { plan: { kind: "zero-touch-settings", target: paths.triggersPath, expect: doc.expect, beforeText: doc.text, shownBefore: withoutKeyRefs(doc.text, was), afterText, shownText: withoutKeyRefs(afterText, next), mutate, mutateDocument, title: "Change questions and drafts?", summary: lines } };
}
/** A file's text as a preview shows it: what the section's keys point at stays out of the page. */
function withoutKeyRefs(text, section) {
  let out = text;
  for (const ref of Object.values(section?.secrets ?? {})) if (typeof ref === "string" && ref !== "") out = out.replaceAll(JSON.stringify(ref), JSON.stringify("(not shown)"));
  return out;
}
function settingsRefusal(error, secrets) {
  let said = String(error?.message ?? "the section does not load").split(": /")[0];
  for (const ref of Object.values(secrets ?? {})) if (typeof ref === "string" && ref !== "") said = said.replaceAll(ref, "(not shown)");
  return `The file would not load with this: ${said}. Nothing was changed.`;
}
/** What a preview says of a drafted sentence that cannot go in: the two words of `fixDraftUnusable`, and a draft that is gone. */
export const DRAFT_UNUSABLE = Object.freeze({
  gone: "This drafted sentence is no longer kept. Reload the page, then write the sentence or draft it again.",
  changed: "This trigger changed after the sentence was drafted, so the draft is not usable. Reload the page, then write the sentence or draft it again.",
  room: "These instructions have no room for the drafted sentence. Shorten them, or write a shorter sentence yourself.",
});
/**
 * Append a sentence to a trigger's instructions. `draft` is the kept draft it came from, where `params.draft` names one (issue #1314):
 * the person may have edited it, so what is judged is that it was drafted for this group and this trigger as it stands, and the fix
 * then names its run. The sentence that is written is always the one the person sent and confirmed.
 */
export function planZeroTouchInstruction({ params, paths, sourceRecord, group = null, binding = null, draft = null, fs = nodeFs, surface = "console", versions = {} } = {}) {
  const denied = consoleOnly(surface); if (denied) return denied;
  if (!Number.isSafeInteger(params?.index) || params.index < 0 || typeof params.sentence !== "string" || !params.sentence.trim() || /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(params.sentence)) return refusal("Choose a trigger and enter an instruction sentence without control characters.");
  if (sourceRecord?.jobId !== params.runId || sourceRecord?.triggerIndex !== params.index) return refusal("The source run does not identify that trigger; no instruction can be linked to it.");
  const cause = sourceContext(sourceRecord, params.groupId);
  if (!cause || cause.groupId && (!group || group.id !== cause.groupId || group.scopeId !== cause.scopeId || !group.runIds?.includes(params.runId))) return refusal("The fix needs its retained refusal or question group as an explicit source.");
  let doc; try { doc = readDocument(paths, fs, versions); } catch { return refusal("The triggers file could not be read and validated."); }
  const entry = doc.raw.triggers[params.index];
  if (!entry || entry.on?.type === "cron" || ["watch", "after_merge"].includes(entry.on?.type)) return refusal("This trigger cannot take run.instructions; cron instructions belong in its task. Open its configuration instead.");
  if (params.draft !== undefined) {
    if (draft?.state !== "drafted" || draft.id !== params.draft || draft.groupId !== params.groupId || draft.index !== params.index) return refusal(DRAFT_UNUSABLE.gone);
    if (draft.triggerDigest !== digest(JSON.stringify(entry))) return refusal(DRAFT_UNUSABLE.changed);
  }
  if (!binding?.ok || binding.runId !== params.runId || binding.index !== params.index || binding.triggerDigest !== digest(JSON.stringify(entry))) return refusal("The source trigger identity is unavailable or changed. Open the current trigger configuration and review it first.");
  if (sourceRecord.kind !== entry.run?.kind) return refusal("The trigger changed since this run; open its configuration and review it first.");
  const before = entry.run?.instructions;
  const called = automationName(entry, params.index, () => `trigger ${params.index + 1}`);
  const sentence = params.sentence.trim();
  const after = `${before ? `${before}\n` : ""}${sentence}`;
  if (after.length > 2000) return refusal(params.draft !== undefined && sentence === draft.sentence ? DRAFT_UNUSABLE.room : "The existing instructions plus this sentence exceed 2,000 characters. Shorten the sentence first.");
  const mutate = entries => { const next = structuredClone(entries); if (digest(JSON.stringify(next[params.index])) !== digest(JSON.stringify(entry))) throw new Error("trigger changed"); next[params.index].run.instructions = after; return next; };
  const next = mutate(doc.raw.triggers);
  const afterText = triggersFileText(next, doc.raw, versions);
  try { parseTriggersDocument(afterText, paths.triggersPath, versions); } catch { return refusal("The amended trigger would not pass the loader's validation."); }
  const drafted = params.draft === undefined ? null : `Drafted by run ${fixDraftJobId(draft.id)}${sentence === draft.sentence ? "" : ", then edited"}. The fix history names that run.`;
  return { plan: { kind: "instructions", ...cause, ...(drafted !== null && { draftRun: fixDraftJobId(draft.id) }), index: params.index, triggerIndex: params.index, before, after, sentence, sourceDigest: digest(JSON.stringify(entry)), target: paths.triggersPath, expect: doc.expect, beforeText: doc.text, afterText, mutate, title: `Add instructions to ${called}?`, summary: [`Append the sentence to ${called}'s instructions.`, ...(drafted === null ? [] : [drafted]), "The exact file diff is below. Undo removes this change only while the instructions still match."], privateUndo: { index: params.index, before: before ?? null, after, triggerDigest: digest(JSON.stringify(next[params.index])) } } };
}
/** What an Undo says of a fix whose instruction is no longer in its trigger: there is nothing left for it to put back. */
export const UNDO_ALREADY_WRITTEN = "This trigger's instructions are already what Undo would write: the instruction of this fix is not in them. Nothing was changed.";
export function planZeroTouchInstructionUndo({ params, paths, fix, fs = nodeFs, surface = "console", versions = {} } = {}) {
  const denied = consoleOnly(surface); if (denied) return denied;
  if (!fix || fix.id !== params?.fixId || fix.kind !== "instructions" || fix.undoneAt || !fix.undo) return refusal("This instruction fix has expired or cannot be undone here.");
  let doc; try { doc = readDocument(paths, fs, versions); } catch { return refusal("The triggers file could not be read and validated."); }
  const index = fix.undo.index, entry = doc.raw.triggers[index];
  // The instructions are already what this Undo would write (issue #987): an earlier Undo put them back and its mark
  // was not written, or a person took the sentence out by hand. It said the instructions had changed after the fix and
  // sent the operator to the trigger, for a change nobody made.
  if (entry && (entry.run?.instructions ?? null) === fix.undo.before) return refusal(UNDO_ALREADY_WRITTEN);
  if (!entry || entry.run?.instructions !== fix.undo.after || digest(JSON.stringify(entry)) !== fix.undo.triggerDigest) return refusal("The instructions changed after this fix. Review the current trigger; Undo will not overwrite that change.");
  const mutate = entries => { const next = structuredClone(entries); if (next[index]?.run?.instructions !== fix.undo.after) throw new Error("instructions changed"); if (fix.undo.before === null) delete next[index].run.instructions; else next[index].run.instructions = fix.undo.before; return next; };
  return { plan: { kind: "instruction-undo", fixId: fix.id, index, target: paths.triggersPath, expect: doc.expect, beforeText: doc.text, afterText: triggersFileText(mutate(doc.raw.triggers), doc.raw, versions), mutate, title: "Remove the instruction sentence?", summary: [`Restore ${automationName(entry, index, () => `trigger ${index + 1}`)}'s instructions to their value before this fix.`] } };
}
export function applyZeroTouchFilePlan({ plan, paths, fs = nodeFs, versions = {} } = {}) {
  if (!plan || !["question-group-name", "instructions", "instruction-undo", "zero-touch-settings"].includes(plan.kind)) return { invalid: "not a Zero touch file plan" };
  return writeTriggers({ triggersPath: paths.triggersPath, mutate: plan.mutate, mutateDocument: plan.mutateDocument, expect: plan.expect, fs, ...versions });
}
