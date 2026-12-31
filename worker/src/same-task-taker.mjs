/**
 * The worker's side of "Looks like one you have" (issue #1698, `DES-SAME-TASK`, `INT-SAME-TASK-ASKS`): it takes a console's ask, asks that repository's forge
 * for its loose words (same-task-forges.mjs), judges what came by the console's own rule (`sameTasksOf`), and answers with the few that look the same.
 *
 * WHAT LEAVES THIS HOST is a title, what became of the task, with the title of the pull request that fixed it, and which of the person's own words are in it. The issues' texts stay here. One text goes beside
 * them, why an issue was closed as not planned, a sentence of its closing comment, and like the title it goes past the redactor first.
 *
 * Beside the processor and never in it: no job, no slot, no money, no model. It only reads.
 */
import { workLoginOf, workTitleOf } from "./work-record.mjs";
import { memberRepo } from "./roadmap-items.mjs";
import { SAME_FORGES, SAME_WHY_MAX, makeSameAsks } from "./same-task-asks.mjs";
import { SAME_SEARCHERS } from "./same-task-forges.mjs";
import { askedOf, sameTasksOf, saidOf } from "./same-task.mjs";

/** How often a worker looks for asks: a person waits for the answer. */
export const SAME_ASKS_TICK_MS = 400;
/** The most this host answers at once. */
export const SAME_ASKS_AT_ONCE = 4;

/** Why it was closed, in one line of at most `SAME_WHY_MAX` characters: whole sentences where one ends in time, else cut at a word. */
export function whyOf(text, redact) {
	if (typeof text !== "string") return null;
	const line = workTitleOf(text, redact);
	if (line === null || line.length <= SAME_WHY_MAX) return line;
	const cut = line.slice(0, SAME_WHY_MAX - 1);
	const sentence = /^.*[.!?](?=\s)/u.exec(line.slice(0, SAME_WHY_MAX))?.[0];
	return sentence !== undefined && sentence.length >= 20 ? sentence : `${cut.replace(/\s+\S*$/u, "")}\u2026`;
}

/**
 * `members()` is every repository this host's projects.json names now, `serves(kind)` whether it holds that forge's credential, and `requestFor(kind, repo)`
 * that forge's request with a token that may read its issues. `tick()` takes what this host can answer and never throws: it answers once each of them has.
 */
export function makeSameTaskTaker({ redis, asks = makeSameAsks({ redis }), members, serves, requestFor, searchers = SAME_SEARCHERS, redact = undefined, log = () => {} }) {
	let timer = null;
	let closed = false;
	let looking = false;
	let failing = false;
	let working = 0;

	async function lookFor({ member, said: lists, not }) {
		const { kind, repo } = memberRepo(member);
		const { said, common } = saidOf(lists);
		const searcher = searchers[kind]({
			request: await requestFor(kind, repo),
			// Known a moment later is no harm: the answer never waits for it, or fails by it.
			left: (remaining, resetAt) => asks.left(kind, remaining, resetAt).catch(() => {}),
		});
		const rows = (await searcher.find(repo, askedOf(said))).map((row) => ({ ...row, ref: `${member}#${row.number}` }));
		const same = sameTasksOf(said, rows, { common, not: not.map((n) => `${member}#${n}`) });
		// How a closed one ended, where its list does not say: only of the few that are shown. One that does not answer stays closed.
		const told = await Promise.all(same.map((t) => (t.state === "closed" ? searcher.tell(repo, t.number).catch(() => null) : null)));
		return same.flatMap(({ number, body: _body, ref, both, ...row }, i) => {
			const { state, at, by, pr, change, why, title } = { ...row, ...told[i] };
			const clean = workTitleOf(title, redact);
			return clean === null ? [] : [{ ref, title: clean, state, at, ...(pr !== undefined && { pr, ...(workTitleOf(change, redact) !== null && { change: workTitleOf(change, redact) }) }), ...(workLoginOf(by) !== null && { by: workLoginOf(by) }), ...(state === "not-planned" && whyOf(why, redact) !== null && { why: whyOf(why, redact) }), both }];
		});
	}

	async function answer(row) {
		const { kind } = memberRepo(row.ask.member);
		working++;
		try {
			const got = await asks.take(row);
			if (got === null) return;
			let answered;
			if (got !== "mine") answered = { unread: got };
			else {
				try {
					answered = { found: await lookFor(row.ask) };
				} catch (error) {
					// A forge that refused or did not answer. The words asked for are in no log.
					log("same_task_unread", { kind, code: Number.isSafeInteger(error?.status) ? error.status : typeof error?.code === "string" ? error.code : "error" });
					answered = { unread: error?.status === 429 || (error?.status === 403 && kind === "github") ? "rate" : "no-answer" };
				}
			}
			await asks.answer(row.ask, answered);
		} finally {
			working--;
		}
	}

	const taker = {
		start() {
			if (timer === null && typeof redis?.hgetall === "function") {
				timer = setInterval(() => void taker.tick(), SAME_ASKS_TICK_MS);
				timer.unref?.();
			}
			return taker;
		},
		close() {
			closed = true;
			clearInterval(timer);
		},
		async tick() {
			if (looking || closed) return;
			looking = true;
			let started = [];
			try {
				const rows = await asks.standing();
				failing = false;
				if (rows.length > 0) {
					const mine = new Set(members().map((member) => member.toLowerCase()));
					started = rows.filter(({ ask }) => { const { kind } = memberRepo(ask.member); return SAME_FORGES.includes(kind) && mine.has(ask.member.toLowerCase()) && serves(kind); })
						.slice(0, Math.max(0, SAME_ASKS_AT_ONCE - working)).map(answer);
				}
			} catch (error) {
				// Once for a fault that lasts, since this looks every moment, and not of a client that went with the worker.
				if (!failing && !closed) log("same_task_asks_failed", { code: typeof error?.code === "string" ? error.code : "error" });
				failing = true;
			} finally {
				looking = false;
			}
			for (const got of await Promise.allSettled(started)) if (got.status === "rejected" && !closed) log("same_task_asks_failed", { code: typeof got.reason?.code === "string" ? got.reason.code : "error" });
		},
	};
	return taker;
}
