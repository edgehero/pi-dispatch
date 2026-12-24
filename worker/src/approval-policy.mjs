import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { parseUsdMicros } from "./money.mjs";
import { isNoLimit } from "./no-limit.mjs";
import { protectedChangeOff } from "./protected-change-forges.mjs";
import { PROTECTED_CHANGE_GATE } from "./protected-paths.mjs";
import { entryTypeMatches } from "./trigger-identity.mjs";
import { asWritten } from "./triggers.mjs";

export const APPROVAL_ACTION_RE = /^[a-z][a-z0-9-]*(?::[a-z][a-z0-9-]*)?$/;
export const APPROVAL_DECISIONS = Object.freeze(["approved", "declined", "question"]);
const UNSUPPORTED = new Set(["push", "push-default-branch", "pr-open", "open-pr", "merge", "approve"]);
const hash = (value) => createHash("sha256").update(value).digest("hex");

/** An action name declares policy; it cannot give a container a new forge permission. */
export function validateApprovalConfig(run, { changeOff = protectedChangeOff } = {}) {
	const present = ["gates", "gateTimeout", "gateBudgetRaiseUsd"].some((key) => run[key] !== undefined);
	if (!present) return {};
	if (!Array.isArray(run.gates) || run.gates.length === 0 || run.gates.length > 32 || run.gates.some((gate) => typeof gate !== "string" || gate.length > 80 || !APPROVAL_ACTION_RE.test(gate) || UNSUPPORTED.has(gate)) || new Set(run.gates).size !== run.gates.length) throw new TypeError("run.gates must contain 1 to 32 distinct action tokens; push, PR opening and merge gates have no supported enforcement boundary");
	if (run.resume !== true || run.kind === "local" || run.command !== undefined || run.replicas !== undefined || run.recover === true) throw new TypeError("run.gates requires a resumable forge flow without replicas or recovery");
	if (run.awaitInput === false) throw new TypeError("run.gates cannot disable run.awaitInput");
	if (run.gateTimeout !== undefined && (!Number.isSafeInteger(run.gateTimeout) || run.gateTimeout < 1 || run.gateTimeout > 365)) throw new TypeError("run.gateTimeout must be an integer number of days from 1 to 365");
	// Issue #1571: its approval ends in a commit the worker makes, so it is refused where no worker makes one, before a run is paid for.
	if (run.gates.includes(PROTECTED_CHANGE_GATE)) {
		const off = changeOff(run.kind);
		if (off !== null) throw new TypeError(`the ${PROTECTED_CHANGE_GATE} gate is not available on ${run.kind}: ${off}`);
	}
	if (run.gates.includes("budget-raise")) {
		// Issue #1456: a raise asks a person for more than the cap, and with no cap there is nothing to ask for more of.
		if (isNoLimit(run.maxCostUsd)) throw new TypeError('the budget-raise gate needs a run.maxCostUsd to raise, and "none" is no cap: name a dollar cap, or remove the gate');
		if (run.maxCostUsd === undefined || run.gateBudgetRaiseUsd === undefined || parseUsdMicros(run.gateBudgetRaiseUsd, "run.gateBudgetRaiseUsd") <= parseUsdMicros(run.maxCostUsd, "run.maxCostUsd")) throw new TypeError("budget-raise needs run.gateBudgetRaiseUsd greater than run.maxCostUsd (the absolute cap for one resumed job)");
	} else if (run.gateBudgetRaiseUsd !== undefined) throw new TypeError("run.gateBudgetRaiseUsd needs the budget-raise gate");
	return { gates: [...run.gates], ...(run.gateTimeout !== undefined ? { gateTimeout: run.gateTimeout } : {}), ...(run.gateBudgetRaiseUsd !== undefined ? { gateBudgetRaiseUsd: run.gateBudgetRaiseUsd } : {}) };
}

export function approvalConfigDigest(run) {
	return hash(JSON.stringify({ gates: run.gates, gateTimeout: run.gateTimeout ?? null, gateBudgetRaiseUsd: run.gateBudgetRaiseUsd ?? null, maxCostUsd: run.maxCostUsd ?? null }));
}

/**
 * Free live-file check: a queued decision cannot keep a declaration an operator removed. `{ ok, digest }`, a
 * `{ refused }` reason, or `{ newer: true }` when the file was written by a newer pi-dispatch (issue #761): the
 * loader's `parseTriggers` throws a configError marked `.newer` then, and the caller defers the job for an upgrade
 * rather than refuse a decision over a file this build cannot read. Read through the injected loader, not a second
 * version check here, so the rule stays the loader's one. The job's event type is `entryTypeMatches`'s (issue #1144).
 * Importing it closes a cycle through the loader (it imports this module's `validateApprovalConfig`, and
 * `trigger-identity.mjs` its `DISARMED_TYPE`, and this one its `asWritten`), which is safe because none of the three reads another's binding while
 * it loads: each is read inside a function.
 */
export function makeCheckApprovalPolicy({ triggersPath, parseTriggers, fs = nodeFs }) {
	return (job) => {
		try {
			const index = job?.trigger?.matched?.index;
			const entries = parseTriggers(fs.readFileSync(triggersPath, "utf8"), triggersPath);
			// As the file has it, on or off (issue #1359): an approval asked for before its automation was switched off is still decided.
			const entry = asWritten(entries[index]);
			if (!entry || entry.run.kind !== job.kind || !entryTypeMatches(entry, job) || !entry.run.gates || entry.run.resume !== true || approvalConfigDigest(entry.run) !== approvalConfigDigest(job)) return { refused: "approval-policy-changed" };
			return { ok: true, digest: approvalConfigDigest(entry.run) };
		} catch (error) {
			if (error?.newer === true) return { newer: true };
			return { refused: "approval-policy-unavailable" };
		}
	};
}

/**
 * A reply to an approval, as its decision: `/approve`, `/decline [reason]`, or anything else as a question that resumes the
 * run with the person's words and no authority. Issue #1238: `/choose <key>` (the question's grammar, #1165) names one of
 * the request's own named choices, `choices` (the record's `request.choices`), and is a question too, whose words are
 * `Chosen: <key> (<label>)` and whose `choice` is the key: it resumes the run with that choice and grants nothing. A key
 * the request does not offer stays an ordinary question with the words as sent.
 */
export function approvalReply(text, { phrase, choices = null } = {}) {
	let value = typeof text === "string" ? text.trim() : "";
	if (typeof phrase === "string" && phrase.length > 0 && value.startsWith(phrase) && (value.length === phrase.length || /\s/.test(value[phrase.length]))) value = value.slice(phrase.length).trimStart();
	if (/^\/approve\s*$/.test(value)) return { decision: "approved", text: "" };
	const chose = /^\/choose[ \t]+([a-z][a-z0-9-]{0,23})\s*$/.exec(value);
	const chosen = chose && Array.isArray(choices) ? choices.find((choice) => choice?.key === chose[1] && typeof choice.label === "string") : null;
	if (chosen) return { decision: "question", choice: chosen.key, text: approvalChosenText(chosen) };
	const declined = /^\/decline(?:\s+([\s\S]*))?$/.exec(value);
	// The private store bounds UTF-8 bytes and refuses oversized replies. Cutting here would accept a decision whose
	// explanation is not the one the person sent, and would hide the overflow from that validator.
	if (declined) return { decision: "declined", text: declined[1] ?? "" };
	return { decision: "question", text: value };
}

/** The words a named choice resumes an approval's run with: the question's own (`Chosen: <key> (<label>)`, #1165). */
export function approvalChosenText(choice) {
	return `Chosen: ${choice.key} (${choice.label})`;
}

export function approvalActor(job) {
	if (job.console?.by) return { kind: job.console.by === "panel" ? "panel" : "operator", id: hash(job.console.by) };
	const id = job.trigger?.sender?.id;
	return typeof id === "number" && Number.isSafeInteger(id) && id > 0 || typeof id === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(id) ? { kind: "forge", id: hash(String(id)) } : null;
}

export function approvalRequestId(runId, toolCallId) { return hash(`${runId}\0${toolCallId}`); }

/** Public audit shape: text and display names have no path into a record. */
export function approvalAudit(request) {
	return {
		requestId: request.requestId,
		action: request.action,
		...(request.decision ? { decision: request.decision.decision, actorKind: request.decision.actor.kind, actorId: request.decision.actor.id, decidedAt: request.decision.at } : {}),
	};
}
