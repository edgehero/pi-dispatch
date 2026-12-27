/**
 * What was spent of a login's included credit (issue #1606, `INT-PLAN-CREDIT-COUNTER`): one document a login, in micro-dollars, by
 * cycle. It is in Valkey, where a reserve is decided, and the same document is in a private file of the login's host, the journal.
 * The provider offers no read of what is left, so this count is the only one there is, and A LOST COUNT IS NEVER ZERO.
 *
 *   { v: 1, id, host, epoch, seq, at, cycles: [{ start, end, spent, late, holds: { <attempt>: micros } }], settled: [<mark>], closed }
 *
 * A run that is at work when a cycle ends keeps its hold in the old one, and what it cost is that one's: `late`, `{ at, micros }`, is the part
 * of `spent` that was settled after the end, and when. The provider may have taken it from either, so the cycle that holds now counts every open
 * hold and what was settled since it began, too (`creditView`). `settled` marks the attempts that are over, so a second settlement of one
 * changes nothing.
 *
 * `seq` goes up by one with every change and every count a person states has a later `epoch`, the seconds of that moment, so of two copies the later one is
 * known, whichever was lost, restored from a backup or cut off between the two writes. A change goes: the file's lock, both copies read, the later one
 * taken, Valkey by compare-and-set of the whole document, the journal (on disk before anything goes on). A reserve that could not be
 * journalled is taken back and starts nothing.
 *
 * NEITHER COPY THERE is `null` for whoever asks, and the credit is closed until a person says what the count is. No job makes the
 * first document: setting the credit up does (host-logins.mjs). A document another machine of the fleet counts in is `null` here too, so
 * a login that two machines name has one count and one of them spends.
 *
 * What a run set aside (`holds`) is spent until its settlement says less. A worker takes every hold left by the one before it
 * as spent, whole, at its first job that asks after the credit (`takeOver`): nobody will settle those.
 */
import { createHash } from "node:crypto";
import { creditCycle, creditMicros, creditRoom } from "./plan-credit.mjs";

export const PLAN_CREDIT_VERSION = 1;
/** Longer than any cycle; the journal has no end. */
export const PLAN_CREDIT_TTL_MS = 400 * 86_400_000;
export const PLAN_CREDIT_KEY_PREFIX = "dispatch:plan-credit:";
export const planCreditKey = (id) => `${PLAN_CREDIT_KEY_PREFIX}${createHash("sha256").update(String(id)).digest("hex")}`;
/** The journal's folder, in the host's private store. */
export const PLAN_CREDIT_DIR = "plan-credit";
/** A yearly cycle counts every monthly one it lies over, so they stay as long as one could. */
const CYCLES_KEPT = 48;
const CYCLES_KEPT_MS = 400 * 86_400_000;
const SETTLED_KEPT = 256;
const HOLDS_MAX = 512;
const TRIES = 40;

/** The whole document compared and replaced in one step: a reserve another process made meanwhile makes this one read again. */
const CAS_LUA = "local old = redis.call('GET', KEYS[1]); if (old or '') ~= ARGV[1] then return 0 end; redis.call('SET', KEYS[1], ARGV[2], 'PX', ARGV[3]); return 1";

const whole = (value) => Number.isSafeInteger(value) && value >= 0;
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const HOLD_RE = /^[A-Za-z0-9._:@#/-]{1,300}$/;
const MARK_RE = /^[a-f0-9]{16}$/;
const CLOSED = Object.freeze(["provider-closed", "refused-for-now", "key-refused", "count-unknown"]);
/** How long a refusal that may pass closes the credit: a quarter of an hour, twice as long at each next one, six hours at most. */
export const REFUSED_FOR_MS = Object.freeze([15, 30, 60, 120, 240, 360].map((minutes) => minutes * 60_000));
/** When a job looks again while another one tries the credit first: that ends at no moment anybody knows. */
export const TRIAL_LOOK_MS = 5 * 60_000;

const settledMark = (hold) => createHash("sha256").update(hold).digest("hex").slice(0, 16);
const lateOf = (one) => one === null || (object(one) && whole(one.at) && whole(one.micros));

/** The document as it was written, or null for anything that is not one. */
export function creditDocument(value, id = null) {
	if (!object(value) || value.v !== PLAN_CREDIT_VERSION || typeof value.id !== "string" || (id !== null && value.id !== id) || typeof value.host !== "string" || value.host === "") return null;
	if (![value.epoch, value.seq, value.at].every(whole) || !Array.isArray(value.cycles) || value.cycles.length > 64) return null;
	if (!value.cycles.every((one) => object(one) && whole(one.start) && whole(one.end) && one.end > one.start && whole(one.spent) && lateOf(one.late) && object(one.holds) && Object.keys(one.holds).length <= HOLDS_MAX && Object.entries(one.holds).every(([hold, micros]) => HOLD_RE.test(hold) && whole(micros)))) return null;
	if (!Array.isArray(value.settled) || value.settled.length > SETTLED_KEPT || !value.settled.every((mark) => MARK_RE.test(mark))) return null;
	const { closed } = value;
	if (closed !== null && !(object(closed) && CLOSED.includes(closed.why) && [closed.at, closed.end, closed.counted, closed.step].every(whole) && closed.step < REFUSED_FOR_MS.length && [closed.mark, closed.trial].every((mark) => mark === null || MARK_RE.test(mark)))) return null;
	return value;
}

/** Two amounts settled after a cycle's end as one, at the later moment: a cycle after that counts both or neither. */
const lateSum = (one, two, of) => one === null || two === null ? one ?? two : { at: Math.max(one.at, two.at), micros: of(one.micros, two.micros) };

/** Of two copies the later one. The same step written twice, which only a lost copy can bring, counts the higher of each. */
export function laterCopy(a, b) {
	if (a === null || b === null) return a ?? b;
	if (a.epoch !== b.epoch) return a.epoch > b.epoch ? a : b;
	if (a.seq !== b.seq) return a.seq > b.seq ? a : b;
	const cycles = a.cycles.map((one) => ({ ...one, holds: { ...one.holds } }));
	for (const one of b.cycles) {
		const same = cycles.find((row) => row.start === one.start && row.end === one.end);
		if (same === undefined) cycles.push({ ...one, holds: { ...one.holds } });
		else { same.spent = Math.max(same.spent, one.spent); same.late = lateSum(same.late, one.late, Math.max); for (const [hold, micros] of Object.entries(one.holds)) same.holds[hold] = Math.max(same.holds[hold] ?? 0, micros); }
	}
	return { ...a, at: Math.max(a.at, b.at), cycles, settled: [...new Set([...a.settled, ...b.settled])].slice(-SETTLED_KEPT), closed: a.closed ?? b.closed };
}

/**
 * The `epoch` of a count that a person states at `at`: later than the one that is here, and than any copy that is not here now and comes back,
 * which nobody could compare it with.
 */
export const statedEpoch = (doc, at) => Math.max((doc?.epoch ?? 0) + 1, Math.floor(at / 1000));

const sum = (values) => values.reduce((total, value) => total + value, 0);
const overlaps = (one, two) => one.start < two.end && two.start < one.end;
/** Now, and never before the last change: a clock that was set back opens no cycle that was over, and none of its room. Only a person's count is of now. */
const nowOf = (doc, at) => Math.max(at, doc.at);

/**
 * Whether a run is trying a credit that opened again after a refusal that may pass: the first one that took of it (`closed.trial`, its mark), for
 * as long as it has it set aside, unless it is `hold` itself. The others wait for what it finds, or they would all be refused at once. Its hold goes with its
 * settlement, its release or its worker, so nothing waits for a run that is gone: the next one tries.
 */
const triedBy = (doc, when, hold) => {
	const { closed } = doc;
	if (closed?.why !== "refused-for-now" || closed.end > when || closed.trial === null || (hold !== null && settledMark(hold) === closed.trial)) return false;
	return doc.cycles.some((one) => Object.keys(one.holds).some((open) => settledMark(open) === closed.trial));
};

/**
 * What the count says of `credit` at `at`: `{ amount, start, end, spent, reserved, left, before, sure, closed, opens, counted }`, in
 * micro-dollars, `opens` when a closed one opens by itself. Until the provider's new cycle has begun for certain (`creditCycle`'s `sure`, null
 * here once it has) the one before counts whole as well, `before` of `spent`: the provider may still take it all from the old credit. Every
 * cycle that overlaps the one of now counts, so another billing day or a year in place of a month never gives an amount twice. So does a run
 * of an older one that was still at work when this one began, from its hold to what it cost. `hold` is the attempt that asks, for one that tries
 * the credit first (`triedBy`), `tried` whether that is all that closes it.
 */
export function creditView(doc, credit, at, { hold = null } = {}) {
	const when = nowOf(doc, at);
	const { sure, ...cycle } = creditCycle(credit, when);
	const edge = when < sure;
	const spentSince = (start) => sum(doc.cycles.map((one) => (overlaps(one, { start, end: cycle.end }) ? one.spent : one.late !== null && one.late.at >= start ? one.late.micros : 0)));
	const own = spentSince(cycle.start);
	const spent = edge ? spentSince(creditCycle(credit, cycle.start - 1).start) : own;
	const reserved = sum(doc.cycles.flatMap((one) => Object.values(one.holds)));
	const amount = creditMicros(credit);
	const over = { "provider-closed": cycle.start, "refused-for-now": when }[doc.closed?.why];
	const tried = triedBy(doc, when, hold);
	const closed = doc.closed === null || (over !== undefined && doc.closed.end <= over && !tried) ? null : doc.closed;
	return { amount, ...cycle, spent, reserved, left: amount - spent - reserved, before: spent - own, sure: edge ? sure : null, closed: closed?.why ?? null, opens: closed?.why === "provider-closed" ? cycle.end : tried ? when + TRIAL_LOOK_MS : closed?.why === "refused-for-now" ? closed.end : null, tried, counted: closed?.why === "provider-closed" ? closed.counted : null };
}

/**
 * What a person's count `spent` leaves with the cycle before: until `sure` the provider may have taken from the old credit what is counted in this
 * one, so what a person takes off this one is no less spent. After that a person's count is all there is.
 */
export function leftBefore(doc, credit, at, spent) {
	const { sure, ...cycle } = creditCycle(credit, at);
	return at < sure ? Math.max(0, sum(doc.cycles.filter((one) => one.start <= at && overlaps(one, cycle)).map((one) => one.spent)) - spent) : 0;
}

/**
 * The counter of this host. `store` is a private store of one file a login (auth-store.mjs `createAuthStore`, its `checkRow`
 * `checkCreditRow`), `host` this worker's name. Every method but `read` throws where the change did not stand in both copies.
 */
export function makeCreditCounter({ redis, store, host, now = Date.now, log = () => {} }) {
	const inValkey = async (id) => {
		const raw = await redis.get(planCreditKey(id));
		let value = null;
		if (typeof raw === "string") { try { value = JSON.parse(raw); } catch { value = null; } }
		if (object(value) && value.v > PLAN_CREDIT_VERSION) throw Object.assign(new Error("a newer pi-dispatch wrote the count"), { code: "plan-credit-newer" });
		return { raw: raw ?? "", doc: creditDocument(value, id) };
	};
	const row = (doc) => ({ generation: doc.seq, count: doc });

	/** The document as both copies have it now, null where neither has one. */
	async function documentOf(id) {
		let journal = null;
		// A journal that is damaged or cannot be read says nothing; Valkey's copy may. Where that has none either, nobody knows.
		try { journal = creditDocument(store.read(id)?.count ?? null, id); } catch (error) { log("plan_credit_journal_unread", { connection: id, code: typeof error?.code === "string" ? error.code : "error" }); }
		return laterCopy((await inValkey(id)).doc, journal);
	}

	/**
	 * One change: `edit(doc, at)` answers `{ next, answer }`, `next` the `cycles`, `closed`, `host` and `epoch` to write, or null for none.
	 * With `clock`, `at` is what the clock says and never a later moment that a copy has. With `undo`, a journal that cannot be written takes the step in Valkey back: what is thrown then set nothing aside.
	 */
	async function change(id, edit, { undo = false, clock = false, brief = false } = {}) {
		return store.transaction(id, async (saved, write) => {
			const journal = creditDocument(saved?.count ?? null, id);
			const onDisk = async ({ next, base, text }) => {
				try { await write(row(next)); }
				catch (error) {
					// Best effort: a step that stays counts too much, never too little.
					if (undo && base !== null) await redis.eval(CAS_LUA, 1, planCreditKey(id), text, JSON.stringify({ ...base, seq: next.seq + 1 }), PLAN_CREDIT_TTL_MS).catch(() => {});
					throw error;
				}
			};
			let sent = null;
			for (let tries = 0; tries < TRIES; tries++) {
				const { raw, doc: kept } = await inValkey(id);
				// This very step stands there already: the client sent it again after an answer that was lost, and the second one did not match.
				if (sent !== null && raw === sent.text) { await onDisk(sent); return sent.answer; }
				const base = laterCopy(kept, journal);
				const at = base === null || clock ? now() : nowOf(base, now());
				const got = edit(base, at);
				if (got.next === null) return got.answer;
				const cycles = got.next.cycles.filter((one) => Object.keys(one.holds).length > 0 || one.end > at - CYCLES_KEPT_MS).sort((a, b) => a.start - b.start);
				const next = { v: PLAN_CREDIT_VERSION, id, host: got.next.host, epoch: got.next.epoch, seq: (base?.seq ?? 0) + 1, at, cycles: cycles.filter((one, i) => Object.keys(one.holds).length > 0 || i >= cycles.length - CYCLES_KEPT), settled: got.next.settled.slice(-SETTLED_KEPT), closed: got.next.closed };
				if (creditDocument(next, id) === null) throw new Error("the count of a plan's credit would not be one");
				sent = { text: JSON.stringify(next), next, base, answer: got.answer };
				if (Number(await redis.eval(CAS_LUA, 1, planCreditKey(id), raw, sent.text, PLAN_CREDIT_TTL_MS)) !== 1) {
					// Another process of this host was first. A little apart, so that several do not meet again at each try.
					await new Promise((resolve) => { setTimeout(resolve, Math.floor(Math.random() * 10 * (tries + 1))); });
					continue;
				}
				await onDisk(sent);
				return got.answer;
			}
			throw Object.assign(new Error("the count of a plan's credit changed at every try"), { code: "plan-credit-busy" });
		}, { replaceInvalid: true, brief });
	}

	/**
	 * What could not be written down of attempts that are over, by login: what each cost, or null where it gives all of it back. A hold that nobody
	 * settles would count in every cycle after it, so each is written at the next look or change of that login. Only this process knows them; where
	 * it goes first, the next one counts their holds whole (`takeOver`). A look gives one of them one brief try, so that a folder nobody can write
	 * holds up no page and no other job; until it is written its hold counts whole.
	 */
	const owed = new Map();
	const orOwe = async (id, hold, step) => {
		try { return await step(false); } catch (error) {
			if (!owed.has(id)) owed.set(id, new Map());
			owed.get(id).set(hold, step);
			throw error;
		}
	};
	async function pay(id, brief = true) {
		for (const [hold, step] of [...owed.get(id) ?? []]) {
			try { await step(brief); } catch { return; }
			owed.get(id)?.delete(hold);
			if (owed.get(id)?.size === 0) owed.delete(id);
			log("plan_credit_settled_late", { connection: id });
		}
	}

	const copied = (doc) => ({ host: doc.host, epoch: doc.epoch, closed: doc.closed, settled: [...doc.settled], cycles: doc.cycles.map((one) => ({ ...one, holds: { ...one.holds } })) });
	/** The cycle of `next` that `credit` is in at `at`, made where it has none. */
	const cycleIn = (next, credit, at) => {
		const { start, end } = creditCycle(credit, at);
		let found = next.cycles.find((one) => one.start === start && one.end === end);
		if (found === undefined) next.cycles.push(found = { start, end, spent: 0, late: null, holds: {} });
		return found;
	};
	/** `micros` of the attempt `hold` is spent in the cycle `one`, and it is over. */
	const spend = (next, one, hold, micros, at) => {
		delete one.holds[hold];
		one.spent += micros;
		if (at >= one.end) one.late = lateSum(one.late, { at, micros }, (a, b) => a + b);
		next.settled = [...next.settled.filter((mark) => mark !== settledMark(hold)), settledMark(hold)];
	};
	const mine = (doc) => doc !== null && doc.host === host;
	/** A restored backup closed it (plan-credit-restored.mjs): what it holds is of another day, and only a person's count opens it. */
	const unknown = (doc) => doc.closed?.why === "count-unknown";

	return {
		/** What stands now, for a look, or for the attempt `hold` that has some of it: `creditView`, or null where nobody knows or another machine counts. A Valkey that does not answer throws. */
		async read(id, credit, { hold = null } = {}) {
			await pay(id);
			const doc = await documentOf(id);
			return mine(doc) && !unknown(doc) ? { ...creditView(doc, credit, now(), { hold }), mark: doc.closed?.mark ?? null } : null;
		},
		/** The same for a person's change: also what another machine counted, which a set-up here goes on from. */
		async kept(id) { return documentOf(id); },
		/**
		 * The credit was set up or changed here. A count that is there goes on, also one another machine made; else the first one is made, with
		 * what a person says was spent already. A key that was refused, for good or for now, is asked again, since its setting changed.
		 */
		setUp: (id, credit, { spent = 0 } = {}) => change(id, (doc, at) => {
			if (doc !== null) {
				const next = { ...copied(doc), host };
				if (["key-refused", "refused-for-now"].includes(next.closed?.why)) next.closed = null;
				return { next, answer: { made: false } };
			}
			const next = { host, epoch: statedEpoch(null, at), closed: null, settled: [], cycles: [] };
			cycleIn(next, credit, at).spent = spent;
			return { next, answer: { made: true } };
		}),
		/**
		 * A person says what was spent this cycle, by the clock as it is: one that was once ahead holds no cycle back any more (`nowOf`). What runs at work set aside stays, and a credit that
		 * the provider or a restored backup closed is open again.
		 */
		set: async (id, credit, spent) => pay(id, false).then(() => change(id, (doc, at) => {
			const next = { ...(doc === null ? { closed: null, settled: [], cycles: [] } : copied(doc)), host, epoch: statedEpoch(doc, at) };
			if (next.closed !== null && next.closed.why !== "key-refused") next.closed = null;
			const cycle = creditCycle(credit, at);
			const before = leftBefore(next, credit, at, spent);
			// Cycles that a clock once ahead of now made are not there yet: what is at work in one is of this one.
			const ahead = next.cycles.filter((one) => one.start > at);
			next.cycles = next.cycles.filter((one) => one.start <= at);
			for (const one of next.cycles) { one.late = null; if (overlaps(one, cycle)) one.spent = 0; }
			const current = cycleIn(next, credit, at);
			current.spent = spent;
			if (before > 0) cycleIn(next, credit, cycle.start - 1).spent += before;
			for (const one of ahead) Object.assign(current.holds, one.holds);
			return { next, answer: { ok: true } };
		}, { clock: true })),
		/**
		 * Set `micros` aside for the attempt `hold`, or say why not: `{ ok: true, start, end }`, or `{ ok: false, why, until }`. `mark` is the
		 * key's: another one than the provider refused opens the credit again.
		 */
		reserve: async (id, credit, { hold, micros, mark = null }) => pay(id).then(() => change(id, (kept, at) => {
			const no = (why, until = null) => ({ next: null, answer: { ok: false, why, until } });
			if (!mine(kept)) return no("count-unknown");
			const doc = kept.closed?.why === "key-refused" && mark !== null && kept.closed.mark !== mark ? { ...kept, closed: null } : kept;
			const view = creditView(doc, credit, at);
			if (view.closed !== null) return no(view.closed, view.opens);
			if (!whole(micros) || micros === 0) throw new Error("a run sets some of the credit aside");
			const room = creditRoom(view, micros);
			if (!room.ok) return no(room.why, room.until);
			const next = copied(doc);
			if (next.cycles.some((one) => Object.hasOwn(one.holds, hold))) throw new Error("this attempt set some of the credit aside already");
			next.settled = next.settled.filter((mark) => mark !== settledMark(hold));
			// The first one after a pause tries it for the others.
			if (next.closed?.why === "refused-for-now") next.closed = { ...next.closed, trial: settledMark(hold) };
			const cycle = cycleIn(next, credit, at);
			cycle.holds[hold] = micros;
			return { next, answer: { ok: true, start: cycle.start, end: cycle.end } };
		}, { undo: true })),
		/**
		 * The attempt `hold` is over and cost `micros`, in the cycle it was set aside in. Said again, or of one that was taken over as spent, it
		 * changes nothing. A hold nobody marked is one a person's new count, after both copies were lost, does not know: what it cost is counted
		 * all the same. One that fails is written later (`owed`), with the moment it ended at.
		 */
		settle: (id, hold, micros, { start, end }) => { const ended = now(); return orOwe(id, hold, (brief) => change(id, (doc, at) => {
			// Neither copy is there: the credit is closed until a person says what was spent, which is this too.
			if (doc === null) return { next: null, answer: { ok: false } };
			const next = copied(doc);
			let cycle = next.cycles.find((one) => Object.hasOwn(one.holds, hold));
			if (cycle === undefined && next.settled.includes(settledMark(hold))) return { next: null, answer: { ok: true } };
			cycle ??= next.cycles.find((one) => one.start === start && one.end === end);
			if (cycle === undefined) next.cycles.push(cycle = { start, end, spent: 0, late: null, holds: {} });
			spend(next, cycle, hold, micros, Math.min(at, ended));
			return { next, answer: { ok: true } };
		}, { brief })); },
		/** Nothing of `hold` was spent, since its container never started: all of it back. */
		release: (id, hold) => orOwe(id, hold, (brief) => change(id, (doc) => {
			const cycle = doc?.cycles.find((one) => Object.hasOwn(one.holds, hold));
			if (cycle === undefined) return { next: null, answer: { ok: false } };
			const next = copied(doc);
			delete next.cycles.find((one) => Object.hasOwn(one.holds, hold)).holds[hold];
			return { next, answer: { ok: true } };
		}, { brief })),
		/**
		 * The provider said no: `provider-closed` until the next cycle, with what was counted when it did; `key-refused` until the setting
		 * or the key itself changes, which `mark` tells apart (plan-credit-runtime.mjs `keyMark`); or `refused-for-now` for a while
		 * (`REFUSED_FOR_MS`), longer at each refusal after it opened. A used-up balance before `sure` is one too:
		 * it may be the old one's, and closed for the whole cycle a month's credit would be lost. A refusal that may pass changes nothing in a credit that is closed. Answers `{ ok, why, until }`, how it stands.
		 */
		close: (id, credit, asked, { mark = null } = {}) => change(id, (doc, at) => {
			if (!mine(doc) || unknown(doc)) return { next: null, answer: { ok: false } };
			const view = creditView(doc, credit, at);
			const why = asked === "provider-closed" && view.sure !== null ? "refused-for-now" : asked;
			if (why === "refused-for-now" && view.closed !== null && !view.tried) return { next: null, answer: { ok: true, why: view.closed, until: view.opens } };
			const step = why !== "refused-for-now" ? 0 : doc.closed?.why === why ? Math.min(doc.closed.step + 1, REFUSED_FOR_MS.length - 1) : 0;
			const end = why === "refused-for-now" ? at + REFUSED_FOR_MS[step] : view.end;
			return { next: { ...copied(doc), closed: { why, at, end, counted: view.spent, mark, trial: null, step } }, answer: { ok: true, why, until: why === "key-refused" ? null : end } };
		}),
		/** The provider took a run: the next refusal that may pass is the first again. One that stands still is kept, since this run may be from before it. */
		accepted: (id, credit) => change(id, (doc, at) => {
			if (!mine(doc) || doc.closed?.why !== "refused-for-now" || creditView(doc, credit, at).closed !== null) return { next: null, answer: { ok: false } };
			return { next: { ...copied(doc), closed: null }, answer: { ok: true } };
		}),
		/** Every hold of a worker that is gone is spent: nobody will say it cost less. Answers how many there were. */
		takeOver: (id) => change(id, (doc, at) => {
			const left = mine(doc) ? doc.cycles.flatMap((one) => Object.values(one.holds)) : [];
			if (left.length === 0) return { next: null, answer: { holds: 0, micros: 0 } };
			const next = copied(doc);
			for (const one of next.cycles) for (const [hold, micros] of Object.entries(one.holds)) spend(next, one, hold, micros, at);
			return { next, answer: { holds: left.length, micros: sum(left) } };
		}),
	};
}

/** What a file of the journal holds, for `createAuthStore`: it throws for a count that is not one. */
export function checkCreditRow(row, id) {
	if (creditDocument(row.count, id) === null) throw Object.assign(new Error("auth-store-invalid"), { code: "auth-store-invalid" });
}
