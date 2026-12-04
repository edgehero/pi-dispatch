/**
 * The dispatcher engine in shadow mode (issue #1097; DES-DISPATCHER-ADMISSION, DES-DISPATCHER-DECISION-ENGINE).
 *
 * - **admitEvents** runs where the watch runtime takes an event for dispatch (the watch rule's own admission: its
 *   match, threshold, window, cooldown and caps). For each dispatcher naming that rule it journals one event, once
 *   (`dispatcherEventId` of the dispatcher and the finding), and queues a reference job. The rule's own path goes on
 *   unchanged, and nothing a dispatcher does can fail it.
 * - **resolve** runs at pickup. It reads the triggers file as it stands, holds the dispatcher's day counts (one decision
 *   and its cap) before anything is paid, and builds the smallest job that makes one classify call: a local job with an
 *   empty read-only workspace and the watch decision gate, so the runner's watch decision path runs unchanged.
 * - **collect** reads the decision the runner wrote, settles the hold and writes the event's terminal phase: `answered`
 *   with the provider's response id as proof, `review-needed` for an answer under its threshold or malformed, or
 *   `uncertain` (no proof the call was not made: its hold stays spent).
 * - **refused** releases the hold of an event whose job was refused before any container, and **reconcile** settles,
 *   at worker start, events left open with no job in the queue.
 *
 * Shadow mode: nothing is queued after a decision. No child job, no proposal, no issue, no host model.
 */
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { parseTriggersDocument } from "./triggers.mjs";
import { dispatchersOfRule } from "./dispatcher-contract.mjs";
import { dispatcherEventId } from "./dispatcher-store.mjs";
import { projectWatchDecisionState, readDecisionAnswer } from "./watch-decision.mjs";
import { decisionCallFacts } from "./watch-trace.mjs";
import { readWatchOutput } from "./watch-runtime.mjs";

const policy = (reason) => ({ outcome: "policy", reason, budgetReserved: false });
const modelRef = (ref) => { const at = ref.indexOf("/"); return { provider: ref.slice(0, at), id: ref.slice(at + 1) }; };
const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const ID_RE = /^[a-z][a-z0-9-]{0,47}$/;
const EVENT_RE = /^[a-f0-9]{64}$/;

/** Whether queue data is a dispatcher decision reference. */
export const isDispatcherDecision = (data) => data?.kind === "dispatcher-decision" || data?.dispatcherDecision !== undefined;

/** The reasons this runtime returns or journals (reason-catalog.mjs words them). */
export const DISPATCHER_REASONS = Object.freeze(["dispatcher-config-changed", "dispatcher-paused", "dispatcher-day-limit", "dispatcher-replay", "dispatcher-reference-invalid", "dispatcher-unavailable", "dispatcher-backlog-full"]);

/** A dispatcher's decision policy as the job binds to it: a pickup after an edit of the policy refuses. */
export const dispatcherConfigDigest = (dispatcher) => digest({ inputs: dispatcher.inputs, decide: dispatcher.decide, mode: dispatcher.mode });

export function makeDispatcherRuntime({ store, triggersPath, readFile = nodeFs.readFileSync, enqueue, getSettings = () => ({}), pauseUntil = () => null, now = Date.now, fs = nodeFs, log = () => {} } = {}) {
	const document = () => parseTriggersDocument(readFile(triggersPath, "utf8"), triggersPath);
	return {
		/**
		 * The watch runtime took an event (its `finding`) for `rule` (its dispatch phase): journal one event per dispatcher naming the rule
		 * and queue its reference. Never throws; a failure is logged and leaves the rule's path alone.
		 */
		async admitEvents({ doc, rule, findingId, finding }) {
			let dispatchers;
			try { dispatchers = dispatchersOfRule(doc?.dispatchers, rule?.on?.id); } catch { return; }
			for (const dispatcher of dispatchers) {
				try {
					const eventId = dispatcherEventId(dispatcher.id, findingId);
					const state = projectWatchDecisionState({ ...finding, window: rule.on.window }, dispatcher.decide.fields);
					const admitted = await store.admit({ dispatcherId: dispatcher.id, eventId, ruleId: rule.on.id, source: rule.on.source, count: Number.isSafeInteger(finding?.count) ? finding.count : null, state });
					if (admitted === "admitted") await enqueue({ dispatcherId: dispatcher.id, eventId });
					log("dispatcher_admit", { dispatcher: dispatcher.id, verdict: admitted });
				} catch {
					log("dispatcher_admit_unavailable", { dispatcher: dispatcher.id });
				}
			}
		},
		/** Pickup: `{ data }`, `{ result }`, `{ deferUntil }` or `{ newer }`, as the watch runtime answers. */
		async resolve(data, runId) {
			const ref = data?.dispatcherDecision;
			if (data?.kind !== "dispatcher-decision" || ref === null || typeof ref !== "object" || Object.keys(ref).sort().join() !== "dispatcherId,eventId" || !ID_RE.test(ref.dispatcherId ?? "") || !EVENT_RE.test(ref.eventId ?? "")) return { result: policy("dispatcher-reference-invalid") };
			let doc;
			try { doc = document(); } catch (error) {
				if (error?.newer === true) return { newer: "the triggers file" };
				if (error?.piDispatchConfig || error?.code === "ENOENT") return { result: await close(ref, "refused", "dispatcher-config-changed") };
				throw error;
			}
			const dispatcher = doc.dispatchers?.[ref.dispatcherId];
			const event = await store.read(ref.dispatcherId, ref.eventId);
			if (!event) return { result: policy("dispatcher-replay") };
			if (event.phase !== "admitted") return { result: policy("dispatcher-replay") };
			if (!dispatcher || dispatcher.mode !== "shadow" || !dispatcher.inputs.some((input) => input.watchRule === event.ruleId)) return { result: await close(ref, "refused", "dispatcher-config-changed") };
			// A decision is local work with no target of its own; the deployment's pause windows hold it like any local job.
			const until = pauseUntil({ kind: "local" }, now());
			if (Number.isFinite(until) && until > now()) return { deferUntil: until };
			const settings = getSettings();
			if (settings?.invalid && settings.newer === true) return { newer: "the settings file" };
			if (settings?.invalid || typeof settings?.provider !== "string" || typeof settings?.model !== "string") return { result: await close(ref, "refused", "dispatcher-unavailable") };
			const held = await store.hold({ dispatcherId: dispatcher.id, eventId: ref.eventId, decisionsPerDay: dispatcher.limits.decisionsPerDay, maxUsdPerDayMicros: dispatcher.limits.maxUsdPerDayMicros, capMicros: dispatcher.capMicros });
			if (held === "paused") return { result: policy("dispatcher-paused") };
			if (held === "capped") return { result: policy("dispatcher-day-limit") };
			if (held !== "held") return { result: policy("dispatcher-replay") };
			const model = modelRef(dispatcher.decide.model);
			const decision = { ...ref };
			// Private evidence and the policy live in memory only: a deferral that persists job.data never writes them.
			Object.defineProperties(decision, {
				gate: { value: { version: 1, model, state: event.state ?? {}, questions: dispatcher.decide.questions } },
				configDigest: { value: dispatcherConfigDigest(dispatcher) },
				runId: { value: runId },
			});
			const primary = `${settings.provider}/${settings.model}`;
			return { data: { kind: "local", purpose: "dispatcher-decision", provider: settings.provider, model: settings.model, maxCostUsd: dispatcher.decide.maxCostUsd, models: [...new Set([primary, dispatcher.decide.model])], maxTurns: 1, packages: false, github: false, dispatcherDecisionModel: model, dispatcherDecision: decision } };
		},
		/** After the container: read the decision, settle the hold, write the terminal phase. Never throws. */
		async collect({ job, prepared, completed, policyRefused = false, usage }) {
			const ref = job?.dispatcherDecision;
			if (!ref || !prepared?.outboxDir) return null;
			try {
				let doc, dispatcher;
				try { doc = document(); dispatcher = doc.dispatchers?.[ref.dispatcherId]; } catch {}
				let output = null;
				try { output = JSON.parse(readWatchOutput(join(prepared.outboxDir, "decision.json"), 16384, fs)); } catch {}
				const facts = output ? decisionCallFacts(output) : {};
				const proof = typeof facts.responseId === "string" ? "answered" : "uncertain";
				const costMicros = Number.isFinite(usage?.costUsd) && usage.costUsd >= 0 ? Math.ceil(usage.costUsd * 1e6) : null;
				// The policy the decision is judged by is the one the job was built from; a changed file reads as review-needed.
				const sameConfig = dispatcher && dispatcherConfigDigest(dispatcher) === ref.configDigest;
				const read = completed && sameConfig ? readDecisionAnswer(dispatcher.decide, output) : { ok: false };
				const answer = read.ok ? { would: read.choice, probability: read.probability, probabilities: read.probabilities, confidence: read.confidence } : read.probabilities ? { probabilities: read.probabilities, confidence: read.confidence } : {};
				const reason = read.ok ? null : !sameConfig ? "dispatcher-config-changed" : !completed ? (policyRefused ? "decide-refused" : "decide-unanswered") : read.probabilities ? "decision-below-threshold" : "decide-unanswered";
				const fields = { ...answer, proof, ...(facts.responseId ? { responseId: facts.responseId } : {}), ...(facts.billed ? { billed: true } : {}), ...(reason ? { reason } : {}), ...(costMicros !== null ? { costMicros } : {}) };
				// Proof decides the charge: an answered call settles at what the meter charged it; without proof the whole hold
				// stays spent, whatever the answer says, since nothing shows the call was not billed.
				const phase = proof === "uncertain" ? "uncertain" : read.ok ? "answered" : "review-needed";
				const chargeMicros = proof === "answered" && costMicros !== null ? costMicros : undefined;
				const settled = await store.settle({ dispatcherId: ref.dispatcherId, eventId: ref.eventId, phase, chargeMicros, fields, would: read.ok && proof === "answered" ? read.choice : null });
				log("dispatcher_decision", { dispatcher: ref.dispatcherId, phase, settled });
				return { phase, settled };
			} catch {
				log("dispatcher_collect_unavailable", { dispatcher: ref.dispatcherId });
				return null;
			}
		},
		/**
		 * The job ended without a container (a refusal before one: budget, image, venue): release the hold, nothing was
		 * paid. An event already settled by collect is left as it is (`not-open`).
		 */
		async refused(data, result) {
			const ref = data?.dispatcherDecision;
			if (!ref || !ID_RE.test(ref.dispatcherId ?? "") || !EVENT_RE.test(ref.eventId ?? "")) return null;
			// A container that exited may have made the paid call: its event is collect's, or reconcile's as uncertain,
			// never released here. Only a refusal with no container exit (`exitCode` null) gives the hold back.
			if (Number.isInteger(result?.exitCode)) return null;
			try {
				const event = await store.read(ref.dispatcherId, ref.eventId);
				if (!event || !["admitted", "dispatching"].includes(event.phase)) return null;
				return await store.settle({ dispatcherId: ref.dispatcherId, eventId: ref.eventId, phase: "refused", chargeMicros: 0, fields: { reason: typeof result?.reason === "string" ? result.reason : "dispatcher-unavailable" } });
			} catch { return null; }
		},
		/**
		 * At worker start, deterministic and with no model: an open event whose job is no longer in the queue is settled.
		 * Admitted with no job: `lost` (nothing was held). Dispatching with no job: `uncertain`, its hold kept (no proof the
		 * call was not made). `jobState(eventId)` answers `waiting`, `active`, `delayed`, `missing`, ... from the queue.
		 */
		async reconcile({ jobState }) {
			let doc;
			try { doc = document(); } catch { return { reconciled: 0 }; }
			let reconciled = 0;
			for (const id of Object.keys(doc.dispatchers ?? {})) {
				for (const eventId of await store.open(id)) {
					const state = await jobState(eventId).catch(() => "unknown");
					if (state !== "missing" && state !== "completed" && state !== "failed") continue;
					const event = await store.read(id, eventId);
					if (!event) continue;
					const phase = event.phase === "dispatching" ? "uncertain" : "lost";
					const settled = await store.settle({ dispatcherId: id, eventId, phase, fields: { proof: "uncertain", reason: "dispatcher-unavailable" } });
					if (settled === "settled") reconciled += 1;
				}
			}
			if (reconciled > 0) log("dispatcher_reconciled", { events: reconciled });
			return { reconciled };
		},
	};
	/** Close an admitted event with no hold taken, and answer the job's policy result. */
	async function close(ref, phase, reason) {
		try { await store.settle({ dispatcherId: ref.dispatcherId, eventId: ref.eventId, phase, fields: { reason } }); } catch {}
		return policy(reason);
	}
}

/**
 * The job folder a dispatcher decision runs in: an empty read-only workspace, an outbox, and the watch decision inputs
 * the runner's watch decision path reads (the read-only marker and the gate). No repository, no flow, no credentials.
 */
export function prepareDispatcherDecision(job, { jobDir, fs = nodeFs } = {}) {
	const gate = job?.dispatcherDecision?.gate;
	if (!gate) return { outcome: "policy", reason: "dispatcher-reference-invalid", budgetReserved: false };
	const workspace = join(jobDir, "workspace");
	const outboxDir = join(jobDir, "outbox");
	fs.mkdirSync(workspace, { recursive: true });
	fs.mkdirSync(outboxDir, { recursive: true });
	fs.writeFileSync(join(jobDir, "prompt.md"), "", { mode: 0o444 });
	fs.writeFileSync(join(jobDir, "event.json"), JSON.stringify({ source: "dispatcher" }), { mode: 0o444 });
	fs.writeFileSync(join(jobDir, "watch.json"), JSON.stringify({ version: 1, mode: "investigate" }), { mode: 0o444 });
	fs.writeFileSync(join(jobDir, "watch-decision.json"), JSON.stringify(gate), { mode: 0o444 });
	return { workspace, jobDir, outboxDir, sha: null, materialised: [], workspaceReadOnly: true };
}
