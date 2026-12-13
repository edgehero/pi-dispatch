/**
 * What a person may ask of an item's follow-ups (issue #1309 part 3, `REQ-FOLLOW-UPS`), for the console's action to call.
 * Each writes the item's record and no more: a worker that holds the forge's credentials does the rest on its next look,
 * with every check read again (follow-up-start.mjs), so asking can never start what a look would refuse. The caller
 * previews, confirms and audits, and only a person's action may call these: no tool and no job does.
 *
 *   again({ item, pullRequest, head })   Try once more: one more paid follow-up past the tries, or past a failure sent
 *                                        before, at the head the person was shown. Dropped when the head moves, when a
 *                                        look finds it cannot go, or after an hour.
 *   stop({ item })                       Stop following: nothing is sent for this item again until `resume`.
 *   resume({ item })                     Takes a Stop following back. The tries and the failures already sent stay counted.
 *
 * Each answers `{ ok: true }` or `{ ok: false, why }`, a Valkey error as `unreachable`. A module of its own, light enough
 * for the console's bundle: the part that acts carries the forge reads and the queue.
 */
import { followUpsOf, mayTryAgain } from "./follow-up.mjs";
import { WORK_ITEM_RE } from "./work-record.mjs";

export function makeFollowUpAsks({ store, now = Date.now }) {
	async function ask(item, change) {
		if (typeof item !== "string" || !WORK_ITEM_RE.test(item)) return { ok: false, why: "item-invalid" };
		let why = "gone";
		let project = null;
		const answer = await store.update(item, (current) => {
			project = current.project ?? null;
			const got = change(followUpsOf(current), current);
			why = got.why ?? null;
			return got.next === undefined ? current : { ...current, followUps: got.next };
		});
		if (answer !== "ok") return { ok: false, why: typeof answer !== "string" ? "unreachable" : answer === "unchanged" ? why ?? "unchanged" : answer };
		return { ok: true, kind: item.slice(0, item.indexOf(":")), project };
	}
	return {
		async again({ item, pullRequest, head }) {
			const got = await ask(item, (f, current) => {
				const may = mayTryAgain(current);
				if (!may.ok) return { why: may.why };
				if (current.pr.number !== pullRequest || current.pr.head !== head) return { why: "moved" };
				return { next: { ...f, again: { pr: pullRequest, head, at: now() } } };
			});
			if (!got.ok) return got;
			const followed = await store.schedule(item, got.kind, now(), got.project);
			return followed === "ok" || followed === "kept" ? { ok: true } : { ok: false, why: followed === "capped" ? "capped" : "unreachable" };
		},
		stop: async ({ item }) => {
			const got = await ask(item, (f) => (f.off !== null ? { why: "already" } : { next: { ...f, off: { at: now() }, again: null, state: f.state === null ? null : { ...f.state, word: "stopped", why: "person" } } }));
			return got.ok ? { ok: true } : got;
		},
		resume: async ({ item }) => {
			const got = await ask(item, (f) => (f.off === null ? { why: "not-stopped" } : { next: { ...f, off: null } }));
			if (!got.ok) return got;
			// The next look says what holds now; one that could not be brought forward comes at its own time.
			await store.schedule(item, got.kind, now(), got.project);
			return { ok: true };
		},
	};
}
