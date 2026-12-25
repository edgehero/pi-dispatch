/** Human-only answer adoption. These planners are never registered as model tools. */
import * as nodeFs from "node:fs";
import { createHash } from "node:crypto";
import { parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { triggersFileText, writeTriggers } from "@edgehero/pi-dispatch/triggers-file";
import { validateStandingAnswers } from "@edgehero/pi-dispatch/answerer";
import { outOfSightIn } from "@edgehero/pi-dispatch/knowledge";
import { shortItem } from "./words.mjs";

const digest = text => createHash("sha256").update(text).digest("hex");
const RUN_RE = /^[A-Za-z0-9._:-]{1,200}$/;
const SHA_RE = /^[a-f0-9]{64}$/;

/** The triggers file as a plan starts from it: `{ text, raw }`, or a refusal. */
export function readStandingAnswers({ paths, fs = nodeFs, versions = {} }) {
  try {
    const text = fs.readFileSync(paths.triggersPath, "utf8");
    parseTriggersDocument(text, paths.triggersPath, versions);
    return { text, raw: JSON.parse(text) };
  } catch { return { refusal: "The reviewed triggers file could not be read and validated. Nothing was changed." }; }
}

/**
 * The plan that writes `standingAnswers` as the file's whole list, or a refusal: what an adoption, a note's Adopt
 * and a Re-confirm (issue #1317) share. `answer` is the one a person agrees to, and it must be all in sight: what a screen does not show
 * is refused here by name, never written and never taken out in silence. Checks and previews the writer's own bytes (`triggersFileText` over this plan's mutations, issue #823): an unstamped
 * copy reads as version 1 and refuses an answer that needs more. `versions` are the writer's rules, for tests.
 */
export function standingAnswersPlan({ kind, answer, text, raw, standingAnswers, paths, versions = {} }) {
  const unseen = outOfSightIn(answer);
  if (unseen !== null) return { refusal: `${unseen} Nothing was changed.` };
  const mutate = entries => entries, mutateDocument = doc => ({ ...doc, standingAnswers });
  try {
    validateStandingAnswers(standingAnswers);
    const afterText = triggersFileText(mutate(raw.triggers), mutateDocument(raw), versions);
    parseTriggersDocument(afterText, paths.triggersPath, versions);
    return { kind, answer, standingAnswers, target: paths.triggersPath, expect: [{ path: paths.triggersPath, text }], beforeText: text, afterText, beforeDigest: digest(text), afterDigest: digest(afterText), mutate, mutateDocument };
  } catch { return { refusal: STANDING_ANSWER_INVALID }; }
}

const STANDING_ANSWER_INVALID = "The standing answer must have a bounded title and text, valid project ids, and no control characters. Nothing was changed.";
/** An answer's id: what it says, for whom and about what, so the same one is never adopted twice. */
export const standingAnswerId = ({ title, text, projects, repo, folder }) => `sa-${digest(JSON.stringify([title, text, projects, repo ?? folder])).slice(0, 24)}`;

/**
 * Adopt an answer. `facts` (issue #1317) are the fields this console sets and nobody types: `{ sources, adopted, reviewAfterDays }`. Without
 * them the answer has the older `adoptedAt` alone.
 */
export function planStandingAnswerAdd({ params, paths, fs = nodeFs, surface = "console", now = Date.now, adoptedAt = null, facts = null, versions = {} } = {}) {
  if (surface !== "console") return { refusal: "Only a person in the operator console may adopt a standing answer." };
  if (typeof params?.title !== "string" || !params.title.trim() || typeof params?.text !== "string" || !params.text.trim() || !Array.isArray(params?.projects) || !params.projects.length) return { refusal: "Name the standing answer, write its text and select its projects and forge-qualified repository." };
  const read = readStandingAnswers({ paths, fs, versions });
  if (read.refusal) return read;
  const { text, raw } = read;
  const about = params.folder !== undefined && params.repo === undefined ? { folder: params.folder } : { repo: params.repo };
  const said = { title: params.title.trim(), text: params.text, projects: [...params.projects], ...about };
  const answer = { id: standingAnswerId(said), ...said, ...(facts ?? { adoptedAt: adoptedAt ?? new Date(now()).toISOString() }) };
  if ((raw.standingAnswers ?? []).some(a => a.id === answer.id)) return { unchanged: "This standing answer is already adopted for these projects." };
  const plan = standingAnswersPlan({ kind: "standing-answer-add", answer, text, raw, standingAnswers: [...(raw.standingAnswers ?? []), answer], paths, versions });
  if (plan.refusal) return plan;
  return { plan: { ...plan, title: "Adopt this standing answer?", summary: [`Add ${answer.title} for projects ${answer.projects.join(", ")} in ${answer.repo ?? answer.folder}.`, "Future draft jobs may cite these exact words. This does not change the answer rule or send an answer."] } };
}

/** Write a plan's whole list, held to the bytes its preview read: for a plan a ticket kept, which holds no function. */
export const applyStandingAnswers = ({ plan, expect, paths, fs = nodeFs, versions = {} }) => writeTriggers({ triggersPath: paths.triggersPath, mutate: entries => entries, mutateDocument: doc => ({ ...doc, standingAnswers: plan.standingAnswers }), expect, fs, ...versions });

export function applyStandingAnswerAdd({ plan, paths, fs = nodeFs, versions = {} } = {}) {
  if (plan?.kind !== "standing-answer-add") return { invalid: "This is not a standing-answer adoption plan." };
  return writeTriggers({ triggersPath: paths.triggersPath, mutate: plan.mutate, mutateDocument: plan.mutateDocument, expect: plan.expect, fs, ...versions });
}

/** `item` is the issue the question was asked on, so the preview names the task and not only its runs. */
export function planAnswerDraftDrop({ params, draft, item = null, surface = "console" } = {}) {
  if (surface !== "console") return { refusal: "Only a person in the operator console may drop a draft." };
  if (!RUN_RE.test(params?.runId ?? "") || !RUN_RE.test(params?.draftRunId ?? "") || !SHA_RE.test(params?.digest ?? "") || !draft || draft.meta?.runId !== params.runId || draft.meta?.draftRunId !== params.draftRunId || draft.digest !== params.digest || !draft.draft) return { refusal: "The retained draft changed or expired. Reload its run page before dropping it." };
  return { plan: { kind: "answer-draft-drop", target: params.runId, runId: params.runId, draftRunId: params.draftRunId, digest: params.digest, title: "Drop this answer draft?", summary: [`Drop the draft for ${shortItem(item)}`, `Its words, from ${params.draftRunId}, are deleted.`, "The question is unchanged. You can answer it yourself; no comment is sent and no new draft is started."] } };
}
