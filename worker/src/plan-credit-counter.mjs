/**
 * What was spent of a login's included credit (issue #1606, `INT-PLAN-CREDIT-COUNTER`): one document a login, in micro-dollars, by
 * cycle. It is in Valkey, where a reserve is decided, and the same document is in a private file of the login's host, the journal.
 * The provider offers no read of what is left, so this count is the only one there is, and A LOST COUNT IS NEVER ZERO.
 *
 *   { v: 1, id, host, epoch, seq, at, cycles: [{ start, end, spent, holds: { <attempt>: micros } }], closed }
 *
 * `seq` goes up by one with every change and `epoch` with every count a person sets, so of two copies the later one is known, whichever
 * was lost, restored from a backup or cut off between the two writes. A change goes: the file's lock, both copies read, the later one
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
import { creditCycle, creditMicros } from "./plan-credit.mjs";

export const PLAN_CREDIT_VERSION = 1;
/** Longer than any cycle; the journal has no end. */
export const PLAN_CREDIT_TTL_MS = 400 * 86_400_000;
export const PLAN_CREDIT_KEY_PREFIX = "dispatch:plan-credit:";
export const planCreditKey = (id) => `${PLAN_CREDIT_KEY_PREFIX}${createHash("sha256").update(String(id)).digest("hex")}`;
/** The journal's folder, in the host's private store. */
export const PLAN_CREDIT_DIR = "plan-credit";
const CYCLES_KEPT = 6;
const HOLDS_MAX = 512;
const TRIES = 40;

/** The whole document compared and replaced in one step: a reserve another process made meanwhile makes this one read again. */
const CAS_LUA = "local old = redis.call('GET', KEYS[1]); if (old or '') ~= ARGV[1] then return 0 end; redis.call('SET', KEYS[1], ARGV[2], 'PX', ARGV[3]); return 1";

const whole = (value) => Number.isSafeInteger(value) && value >= 0;
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const HOLD_RE = /^[A-Za-z0-9._:@#/-]{1,300}$/;
const MARK_RE = /^[a-f0-9]{16}$/;
const CLOSED = Object.freeze(["provider-closed", "key-refused"]);

/** The document as it was written, or null for anything that is not one. */
export function creditDocument(value, id = null) {
	if (!object(value) || value.v !== PLAN_CREDIT_VERSION || typeof value.id !== "string" || (id !== null && value.id !== id) || typeof value.host !== "string" || value.host === "") return null;
	if (![value.epoch, value.seq, value.at].every(whole) || !Array.isArray(value.cycles) || value.cycles.length > 64) return null;
	if (!value.cycles.every((one) => object(one) && whole(one.start) && whole(one.end) && one.end > one.start && whole(one.spent) && object(one.holds) && Object.keys(one.holds).length <= HOLDS_MAX && Object.entries(one.holds).every(([hold, micros]) => HOLD_RE.test(hold) && whole(micros)))) return null;
	const { closed } = value;
	if (closed !== null && !(object(closed) && CLOSED.includes(closed.why) && [closed.at, closed.end, closed.counted].every(whole) && (closed.mark === null || MARK_RE.test(closed.mark)))) return null;
	return value;
}

/** Of two copies the later one. The same step written twice, which only a lost copy can bring, counts the higher of each. */
export function laterCopy(a, b) {
	if (a === null || b === null) return a ?? b;
	if (a.epoch !== b.epoch) return a.epoch > b.epoch ? a : b;
	if (a.seq !== b.seq) return a.seq > b.seq ? a : b;
	const cycles = a.cycles.map((one) => ({ ...one, holds: { ...one.holds } }));
	for (const one of b.cycles) {
		const same = cycles.find((row) => row.start === one.start && row.end === one.end);
		if (same === undefined) cycles.push({ ...one, holds: { ...one.holds } });
		else { same.spent = Math.max(same.spent, one.spent); for (const [hold, micros] of Object.entries(one.holds)) same.holds[hold] = Math.max(same.holds[hold] ?? 0, micros); }
	}
	return { ...a, at: Math.max(a.at, b.at), cycles, closed: a.closed ?? b.closed };
}

const sum = (values) => values.reduce((total, value) => total + value, 0);
const overlaps = (one, two) => one.start < two.end && two.start < one.end;
/** Now, and never before the last change: a clock that was set back opens no cycle that was over, and none of its room. */
const nowOf = (doc, at) => Math.max(at, doc.at);

/**
 * What the count says of `credit` at `at`: `{ amount, start, end, spent, reserved, left, closed, counted }`, in micro-dollars. Every
 * cycle that overlaps the one of now counts, so another billing day or a year in place of a month never gives an amount twice.
 */
export function creditView(doc, credit, at) {
	const cycle = creditCycle(credit, nowOf(doc, at));
	const rows = doc.cycles.filter((one) => overlaps(one, cycle));
	const spent = sum(rows.map((one) => one.spent));
	const reserved = sum(rows.flatMap((one) => Object.values(one.holds)));
	const amount = creditMicros(credit);
	const closed = doc.closed === null || (doc.closed.why === "provider-closed" && doc.closed.end <= cycle.start) ? null : doc.closed;
	return { amount, ...cycle, spent, reserved, left: amount - spent - reserved, closed: closed?.why ?? null, counted: closed?.why === "provider-closed" ? closed.counted : null };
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
	 * With `undo`, a journal that cannot be written takes the step in Valkey back: what is thrown then set nothing aside.
	 */
	async function change(id, edit, { undo = false } = {}) {
		return store.transaction(id, async (saved, write) => {
			const journal = creditDocument(saved?.count ?? null, id);
			for (let tries = 0; tries < TRIES; tries++) {
				const { raw, doc: kept } = await inValkey(id);
				const base = laterCopy(kept, journal);
				const at = base === null ? now() : nowOf(base, now());
				const got = edit(base, at);
				if (got.next === null) return got.answer;
				const cycles = got.next.cycles.filter((one) => Object.keys(one.holds).length > 0 || one.end > at - 40 * 86_400_000).sort((a, b) => a.start - b.start);
				const next = { v: PLAN_CREDIT_VERSION, id, host: got.next.host, epoch: got.next.epoch, seq: (base?.seq ?? 0) + 1, at, cycles: cycles.filter((one, i) => Object.keys(one.holds).length > 0 || i >= cycles.length - CYCLES_KEPT), closed: got.next.closed };
				if (creditDocument(next, id) === null) throw new Error("the count of a plan's credit would not be one");
				if (Number(await redis.eval(CAS_LUA, 1, planCreditKey(id), raw, JSON.stringify(next), PLAN_CREDIT_TTL_MS)) !== 1) {
					// Another process of this host was first. A little apart, so that several do not meet again at each try.
					await new Promise((resolve) => { setTimeout(resolve, Math.floor(Math.random() * 10 * (tries + 1))); });
					continue;
				}
				try { await write(row(next)); }
				catch (error) {
					// Best effort: a step that stays counts too much, never too little.
					if (undo && base !== null) await redis.eval(CAS_LUA, 1, planCreditKey(id), JSON.stringify(next), JSON.stringify({ ...base, seq: next.seq + 1 }), PLAN_CREDIT_TTL_MS).catch(() => {});
					throw error;
				}
				return got.answer;
			}
			throw Object.assign(new Error("the count of a plan's credit changed at every try"), { code: "plan-credit-busy" });
		}, { replaceInvalid: true });
	}

	const copied = (doc) => ({ host: doc.host, epoch: doc.epoch, closed: doc.closed, cycles: doc.cycles.map((one) => ({ ...one, holds: { ...one.holds } })) });
	/** The cycle of `next` that `credit` is in at `at`, made where it has none. */
	const cycleIn = (next, credit, at) => {
		const { start, end } = creditCycle(credit, at);
		let found = next.cycles.find((one) => one.start === start && one.end === end);
		if (found === undefined) next.cycles.push(found = { start, end, spent: 0, holds: {} });
		return found;
	};
	const mine = (doc) => doc !== null && doc.host === host;

	return {
		/** What stands now, for a look: `creditView`, or null where nobody knows or another machine counts. A Valkey that does not answer throws. */
		async read(id, credit) {
			const doc = await documentOf(id);
			return mine(doc) ? { ...creditView(doc, credit, now()), mark: doc.closed?.mark ?? null } : null;
		},
		/** The same for a person's change: also what another machine counted, which a set-up here goes on from. */
		async kept(id) { return documentOf(id); },
		/**
		 * The credit was set up or changed here. A count that is there goes on, also one another machine made; else the first one is made, with
		 * what a person says was spent already. A key that was refused is asked again, since its setting changed.
		 */
		setUp: (id, credit, { spent = 0 } = {}) => change(id, (doc, at) => {
			if (doc !== null) {
				const next = { ...copied(doc), host };
				if (next.closed?.why === "key-refused") next.closed = null;
				return { next, answer: { made: false } };
			}
			const next = { host, epoch: 0, closed: null, cycles: [] };
			cycleIn(next, credit, at).spent = spent;
			return { next, answer: { made: true } };
		}),
		/** A person says what was spent this cycle. What runs at work set aside stays, and a credit the provider closed is open again. */
		set: (id, credit, spent) => change(id, (doc, at) => {
			const next = doc === null ? { host, epoch: 0, closed: null, cycles: [] } : { ...copied(doc), host, epoch: doc.epoch + 1 };
			if (next.closed?.why === "provider-closed") next.closed = null;
			const cycle = creditCycle(credit, at);
			for (const one of next.cycles) if (overlaps(one, cycle)) one.spent = 0;
			cycleIn(next, credit, at).spent = spent;
			return { next, answer: { ok: true } };
		}),
		/**
		 * Set `micros` aside for the attempt `hold`, or say why not: `{ ok: true, start, end }`, or `{ ok: false, why, until }`. `mark` is the
		 * key's: another one than the provider refused opens the credit again.
		 */
		reserve: (id, credit, { hold, micros, mark = null }) => change(id, (kept, at) => {
			const no = (why, until = null) => ({ next: null, answer: { ok: false, why, until } });
			if (!mine(kept)) return no("count-unknown");
			const doc = kept.closed?.why === "key-refused" && mark !== null && kept.closed.mark !== mark ? { ...kept, closed: null } : kept;
			const view = creditView(doc, credit, at);
			if (view.closed !== null) return no(view.closed, view.closed === "provider-closed" ? view.end : null);
			if (!whole(micros) || micros === 0 || view.left < micros) return no(view.left <= 0 ? "used-up" : "too-little-left", micros > view.amount ? null : view.end);
			const next = copied(doc);
			const cycle = cycleIn(next, credit, at);
			if (Object.hasOwn(cycle.holds, hold)) throw new Error("this attempt set some of the credit aside already");
			cycle.holds[hold] = micros;
			return { next, answer: { ok: true, start: cycle.start, end: cycle.end } };
		}, { undo: true }),
		/**
		 * The attempt `hold` is over and cost `micros`, in the cycle it was set aside in. A hold that is not there any more is one a person's new
		 * count, after both copies were lost, does not know: what it cost is counted all the same.
		 */
		settle: (id, hold, micros, { start, end }) => change(id, (doc) => {
			// Neither copy is there: the credit is closed until a person says what was spent, which is this too.
			if (doc === null) return { next: null, answer: { ok: false } };
			const next = copied(doc);
			let cycle = next.cycles.find((one) => Object.hasOwn(one.holds, hold)) ?? next.cycles.find((one) => one.start === start && one.end === end);
			if (cycle === undefined) next.cycles.push(cycle = { start, end, spent: 0, holds: {} });
			delete cycle.holds[hold];
			cycle.spent += micros;
			return { next, answer: { ok: true } };
		}),
		/** Nothing of `hold` was spent, since its container never started: all of it back. */
		release: (id, hold) => change(id, (doc) => {
			const cycle = doc?.cycles.find((one) => Object.hasOwn(one.holds, hold));
			if (cycle === undefined) return { next: null, answer: { ok: false } };
			const next = copied(doc);
			delete next.cycles.find((one) => Object.hasOwn(one.holds, hold)).holds[hold];
			return { next, answer: { ok: true } };
		}),
		/**
		 * The provider said no: `provider-closed` until the next cycle, with what was counted when it did, or `key-refused` until the setting
		 * or the key itself changes, which `mark` tells apart (plan-credit-runtime.mjs `keyMark`).
		 */
		close: (id, credit, why, { mark = null } = {}) => change(id, (doc, at) => {
			if (!mine(doc)) return { next: null, answer: { ok: false } };
			const view = creditView(doc, credit, at);
			return { next: { ...copied(doc), closed: { why, at, end: view.end, counted: view.spent, mark } }, answer: { ok: true } };
		}),
		/** Every hold of a worker that is gone is spent: nobody will say it cost less. Answers how many there were. */
		takeOver: (id) => change(id, (doc) => {
			const left = mine(doc) ? doc.cycles.flatMap((one) => Object.values(one.holds)) : [];
			if (left.length === 0) return { next: null, answer: { holds: 0, micros: 0 } };
			const next = copied(doc);
			for (const one of next.cycles) { one.spent += sum(Object.values(one.holds)); one.holds = {}; }
			return { next, answer: { holds: left.length, micros: sum(left) } };
		}),
	};
}

/** What a file of the journal holds, for `createAuthStore`: it throws for a count that is not one. */
export function checkCreditRow(row, id) {
	if (creditDocument(row.count, id) === null) throw Object.assign(new Error("auth-store-invalid"), { code: "auth-store-invalid" });
}
