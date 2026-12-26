import { createHash } from "node:crypto";
import { GROUP_ID_RE, QUESTION_RUN_RE, QUESTION_SCOPE_RE } from "./question-groups.mjs";
import { REASONS } from "./reason-catalog.mjs";
export const FIX_KINDS = Object.freeze(["instructions", "config"]);
const DAY = 86400000;
const idOf = value => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 32);
/**
 * The id `add` gives a fix, known before its stage is answered (issue #1072): a stage that Valkey did not answer may
 * still land, and the console records that its change was not made under this id, so a settle can refuse the row.
 */
export const fixIdOf = (value, identity = null) => idOf(identity ?? value);
/** How long a fix's record lives: the history's retention, 365 days when it is kept forever, and never longer. */
export const fixHistoryRetentionMs = retentionDays => Math.min(Number(retentionDays) > 0 ? Number(retentionDays) : 365, 365) * DAY;
export function validFix(value) {
	return value && Object.keys(value).every(key => ["id", "kind", "at", "runId", "scopeId", "project", "groupId", "reason", "triggerIndex", "undoneAt", "state"].includes(key)) && /^[a-f0-9]{32}$/.test(value.id) && FIX_KINDS.includes(value.kind) && (value.state === undefined || ["pending", "applied", "refused"].includes(value.state)) && Number.isSafeInteger(value.at) && value.at >= 0 && QUESTION_RUN_RE.test(value.runId) && QUESTION_SCOPE_RE.test(value.scopeId) && (value.project === null || typeof value.project === "string" && /^[a-z][a-z0-9_-]{0,63}$/.test(value.project)) && ((GROUP_ID_RE.test(value.groupId ?? "") && value.reason === null) || (value.groupId === null && Object.hasOwn(REASONS, value.reason))) && (value.triggerIndex === null || Number.isSafeInteger(value.triggerIndex) && value.triggerIndex >= 0) && (value.undoneAt === undefined || Number.isSafeInteger(value.undoneAt) && value.undoneAt >= value.at);
}
/**
 * How far apart the clocks of the hosts that stage and read the fix history may be (issue #1072). A reader reads an
 * index entry only while its time is newer than the retention less this margin, so a record that expired with the
 * retention is not read as a missing row on a host whose clock runs up to an hour ahead of the one that staged it. The
 * cost is the other way round and harmless: a fix leaves the history up to an hour before its record does.
 */
export const FIX_CLOCK_SKEW_MS = 3_600_000;

/** Safe fix telemetry is public; the exact human instruction used for Undo is private. */
export function makeZeroTouchFixStore({ redis, now = Date.now, retentionDays = 30, prefix = "zero-touch:fixes:" } = {}) {
	const bounded = promise => { let timer; return Promise.race([Promise.resolve(promise), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("fix-store-timeout")), 2000); })]).finally(() => clearTimeout(timer)); };
	const command = (method, ...args) => bounded(redis[method](...args));
	const ttl = fixHistoryRetentionMs(retentionDays);
	// The oldest entry a reader reads (issue #1072). A fix's record expires with the retention counted from its stage
	// (a mark keeps that expiry, below), and its index entry's score is the stage's time, so an entry older than this is
	// one whose record has expired or is about to: it is left out, never counted as a missing row. Before, the readers
	// read the whole index, and every newer fix renewed the index's expiry, so from the day the first record expired
	// the page said "Fix history is incomplete" for as long as fixes kept being made. A record that exists and does not
	// read is still a missing row: only age is forgiven.
	const oldestRead = () => now() - ttl + FIX_CLOCK_SKEW_MS;
	// A mark (commit, reject, Undo) rewrites a record in place: KEEPTTL keeps the expiry its stage gave it, where `PX ttl`
	// gave the record a new retention its index entry did not have, and XX writes nothing once the record has expired,
	// where a SET recreated it. Answers whether it wrote. The read before it is not atomic with it, as before.
	const mark = async (id, fix) => await command("set", `${prefix}meta:${id}`, JSON.stringify(fix), "KEEPTTL", "XX") === "OK";
	// The private Undo/proof record, or null for one that is gone or not one of the two shapes.
	async function readUndo(id) {
		const body = await command("get", `${prefix}private:${id}`);
		let undo; try { if (typeof body !== "string" || Buffer.byteLength(body) > 8192) return null; undo = JSON.parse(body); } catch { return null; }
		if (!undo) return null;
		const instructionProof = Object.keys(undo).sort().join() === "after,before,index,triggerDigest" && Number.isSafeInteger(undo.index) && (undo.before === null || typeof undo.before === "string") && typeof undo.after === "string" && /^[a-f0-9]{64}$/.test(undo.triggerDigest ?? "");
		const fileProof = Object.keys(undo).sort().join() === "afterDigest,file" && typeof undo.file === "string" && undo.file.length <= 4096 && !/[\u0000-\u001f]/u.test(undo.file) && /^[a-f0-9]{64}$/.test(undo.afterDigest ?? "");
		return instructionProof || fileProof ? undo : null;
	}
	return {
		async add(value, { privateUndo = null, identity = null, pending = false } = {}) {
			const fix = { id: fixIdOf(value, identity), kind: value.kind, at: value.at ?? now(), runId: value.runId, scopeId: value.scopeId, project: value.project ?? null, groupId: value.groupId ?? null, reason: value.reason ?? null, triggerIndex: value.triggerIndex ?? null, state: pending ? "pending" : "applied" };
			if (!validFix(fix)) return { invalid: "the fix has no validated source cause" };
			const tx = redis.multi();
			tx.set(`${prefix}meta:${fix.id}`, JSON.stringify(fix), "PX", ttl, "NX");
			if (privateUndo) tx.set(`${prefix}private:${fix.id}`, JSON.stringify(privateUndo), "PX", ttl, "NX");
			// The entries whose records expired with the retention go in the same transaction (issue #1072): the readers skip
			// them by their score already, and a console from before that skip counts them as missing rows until they go.
			// The entry is added NX, after that trim. A second stage of the same id finds its record there and keeps it (the
			// SET is NX too), with the expiry counted from the first stage; a ZADD that moved the score forward made the
			// entry outlive that record inside the read window, a missing row again. The trim comes first so that an old
			// entry of an id whose record expired is gone before the NX: left, it would keep the new record's entry at its
			// old score, and the trim behind it would then remove that entry and leave the new record out of the index.
			tx.zremrangebyscore(`${prefix}index`, "-inf", `(${now() - ttl}`); tx.zadd(`${prefix}index`, "NX", fix.at, fix.id); tx.zremrangebyrank(`${prefix}index`, 0, -5001); tx.pexpire(`${prefix}index`, ttl);
			const result = await bounded(tx.exec());
			if (!Array.isArray(result) || result.some(row => row[0])) throw new Error("fix metadata unavailable");
			return { ok: true, fix };
		},
		async read(id, { includeUndo = false } = {}) {
			if (!/^[a-f0-9]{32}$/.test(id ?? "")) return null;
			const raw = await command("get", `${prefix}meta:${id}`);
			let fix; try { if (typeof raw !== "string" || raw.length > 2048) return null; fix = JSON.parse(raw); } catch { return null; }
			if (!validFix(fix)) return null;
			if (!includeUndo) return fix;
			const undo = await readUndo(id);
			return undo ? { ...fix, undo } : null;
		},
		async publicSnapshot({ sinceMs = 0 } = {}) {
			try {
				const ids = await command("zrevrangebyscore", `${prefix}index`, "+inf", Math.max(sinceMs, oldestRead()), "LIMIT", 0, 5000);
				const fixes = (await Promise.all(ids.map(id => this.read(id)))).filter(Boolean);
				const pendingCount = fixes.filter(fix => fix.state === "pending").length;
				return { state: "ok", fixes: fixes.filter(fix => fix.state === undefined || fix.state === "applied"), pendingCount, partial: fixes.length !== ids.length || ids.length === 5000 || pendingCount > 0 };
			} catch { return { state: "unavailable", fixes: [], partial: true }; }
		},
		async stage(value, options = {}) { return this.add(value, { ...options, pending: true }); },
		async commit(id) {
			const fix = await this.read(id); if (!fix || fix.state === "refused") return false;
			return mark(id, { ...fix, state: "applied" });
		},
		async reject(id) {
			const fix = await this.read(id); if (!fix || fix.state !== "pending") return false;
			return mark(id, { ...fix, state: "refused" });
		},
		/**
		 * What a settle would do with the pending fixes, by reads alone (issue #1076): the Zero touch page says it, and
		 * `repair` does exactly it. A store that does not answer throws.
		 *
		 * The outcome first (issue #1072). `outcomeOf(id)` is what the console recorded when it knew how the change ended
		 * and could not write the row's mark (`zero-touch-outcomes.mjs`): `applied` puts the row in `ready`, `refused` in
		 * `refused`, whatever the bytes say now, so a refused change whose bytes are written later is never read as a fix.
		 * A row with no outcome keeps the byte rule: `ready` when the file the change wrote still has the digest it wrote,
		 * or the trigger the instruction changed still hashes as it did; a row whose proof cannot be read stays out, never
		 * replayed. `closed` holds the rows that no longer read pending and still have an outcome, whose file a settle
		 * removes: their mark landed after all.
		 */
		async settleable({ readTrigger, readFile, outcomeOf } = {}) {
			const ready = [], refused = [], closed = [];
			if (typeof readTrigger !== "function" && typeof readFile !== "function" && typeof outcomeOf !== "function") return { ready, refused, closed };
			const outcome = id => { try { const known = typeof outcomeOf === "function" ? outcomeOf(id) : null; return known === "applied" || known === "refused" ? known : null; } catch { return null; } };
			const ids = await command("zrevrangebyscore", `${prefix}index`, "+inf", oldestRead(), "LIMIT", 0, 5000);
			for (const id of ids) {
				const fix = await this.read(id);
				if (!fix) continue;
				const known = outcome(id);
				if (fix.state !== "pending") { if (known) closed.push(id); continue; }
				if (known === "applied") { ready.push(id); continue; }
				if (known === "refused") { refused.push(id); continue; }
				const undo = await readUndo(id);
				if (!undo) continue;
				try {
					if (undo.file && typeof readFile === "function") {
						// The caller owns the configuration path allowlist. A peer-written path cannot choose a read here.
						const bytes = await readFile(undo.file);
						if ((typeof bytes === "string" || Buffer.isBuffer(bytes)) && createHash("sha256").update(bytes).digest("hex") === undo.afterDigest) ready.push(id);
					} else if (typeof readTrigger === "function") {
						const current = await readTrigger(undo.index);
						if (current && createHash("sha256").update(JSON.stringify(current)).digest("hex") === undo.triggerDigest) ready.push(id);
					}
				} catch { /* An unprovable outcome remains pending, never replayed. */ }
			}
			return { ready, refused, closed };
		},
		/**
		 * Commits `ready` and refuses `refused`, as `settleable` finds them, one row at a time. A mark the store does not
		 * answer throws, after the rows before it were marked, so a caller can say the settle may have landed in part;
		 * settling again is safe, since a marked row is no longer pending. `forget(id)` is called for each row whose mark
		 * was answered and for each `closed` row, first: the console removes the outcome file there.
		 */
		async repair(readers = {}) {
			const { ready, refused, closed } = await this.settleable(readers);
			const forget = id => { try { if (typeof readers.forget === "function") readers.forget(id); } catch { /* the file stays for the next settle */ } };
			for (const id of closed) forget(id);
			let settled = 0, rejected = 0;
			for (const id of ready) { if (await this.commit(id)) settled++; forget(id); }
			for (const id of refused) { if (await this.reject(id)) rejected++; forget(id); }
			return { settled, refused: rejected };
		},
		async markUndone(id, at = now()) {
			const fix = await this.read(id); if (!fix || fix.undoneAt) return false;
			return mark(id, { ...fix, undoneAt: at });
		},
	};
}

/** Occurrences, not touch attribution: an unanswered question or untouched refusal still demonstrates recurrence. */
export function compareZeroTouchFixes({ fixes = [], records = [], assignments = [], coverageFromMs, nowMs, windowDays = 30 } = {}) {
	const at = row => Date.parse(row.endedAt ?? "");
	return fixes.filter(validFix).map(fix => {
		const spanMs = Math.max(0, Math.min(windowDays * DAY, nowMs - fix.at, fix.undoneAt === undefined ? Infinity : fix.undoneAt - fix.at));
		const beforeFrom = fix.at - spanMs, afterTo = fix.at + spanMs;
		const sameScope = row => (row.touchScopeId ?? row.scopeId) === fix.scopeId;
		const inSpan = (value, from, to) => value >= from && value < to;
		const matches = fix.groupId ? assignments.filter(row => row.groupId === fix.groupId && (row.scopeId === fix.scopeId)) : records.filter(row => sameScope(row) && row.reason === fix.reason);
		const time = row => Number.isSafeInteger(row.at) ? row.at : at(row);
		const beforeCount = matches.filter(row => inSpan(time(row), beforeFrom, fix.at)).length;
		const afterCount = matches.filter(row => inSpan(time(row), fix.at, afterTo)).length;
		const subsequentRuns = records.filter(row => sameScope(row) && row.purpose !== "zero-touch-grouping" && row.purpose !== "model-pool-check" && row.purpose !== "dispatcher-decision" && row.purpose !== "merge-review" && row.purpose !== "council" && row.purpose !== "task-draft" && row.purpose !== "fix-draft" && inSpan(at(row), fix.at, afterTo)).length;
		const partial = !Number.isFinite(coverageFromMs) || beforeFrom < coverageFromMs || spanMs <= 0;
		return { ...fix, spanMs, beforeCount, afterCount, subsequentRuns, partial, status: partial || subsequentRuns === 0 || fix.undoneAt !== undefined ? "observing" : afterCount < beforeCount ? "improved" : afterCount > beforeCount ? "worse" : "unchanged" };
	});
}
