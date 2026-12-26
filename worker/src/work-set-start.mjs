/**
 * Holding the parts of a set together (issue #1319, `DES-WORK-SETS`). The merge gate asks here where a change would merge under a grant that
 * says `together`; nothing here merges, and every answer only delays a merge or leaves it to a person.
 *
 * HOW IT GOES. A part whose own grant would merge it says so here at each of its looks, which keeps it ready for half an hour. Once every
 * part is ready, the first in order merges by its own look, then wakes the next, which is judged again whole right before its own merge.
 * So a part never merges on what an earlier look saw, and no worker merges for another part.
 *
 * WHAT IS NOT KNOWN IS NOT READY. A link that could not be read, a part whose issue the forge does not show, a plan's task whose issue nobody
 * knows: each keeps the whole set waiting.
 */
import { memberRepo, refParts } from "./roadmap-items.mjs";
import { issueBranch } from "./branch.mjs";
import { memberScopeOf, projectOf } from "./projects.mjs";
import { gateMerged, keyOf, knownSets, namesRef, partOf, partWordOf, sameRef, setOfParent, setOfPlan, setStands } from "./work-sets.mjs";
import { planOfRef } from "./goal-plan.mjs";

/** The most children one item's read lists (`ROADMAP_LINKS_MAX`): a full list may be a cut one. */
const LINKS_LISTED = 20;
/** How long the links of a set that waits are taken as they were read. Right before its first merge they are read again whatever their age. */
export const SET_LINKS_MS = 25 * 60_000;

const memberOf = (ref, members) => {
	const at = refParts(ref);
	if (at === null) return null;
	// An Azure DevOps work item belongs to its project: any member of that project reads it.
	return members.find((m) => { const r = memberRepo(m); return r !== null && r.kind === at.kind && (sameRef(r.repo, at.path) || (at.kind === "azure" && r.repo.toLowerCase().startsWith(`${at.path.toLowerCase()}/`))); }) ?? null;
};
const omit = (map, ref) => Object.fromEntries(Object.entries(map).filter(([key]) => !sameRef(key, ref)));

/**
 * `projects()` the live projects.json, `plansOf(project)` its goals' plans, `{ plan, raw }` with `plan` null for one that cannot be read, `itemsOf(project)` the facts of the last read of its items,
 * `readerFor(members)` answers `read(member, ref)`, one item read alone with a token that sees every one of `members`, `factsOf(ref)` a part's
 * work facts, `wake(jobId)` lets a delayed look go now.
 */
export function makeWorkSets({ store, projects, plansOf, itemsOf, readerFor, factsOf: recordOf, wake, now = Date.now, log = () => {} }) {
	// A work record is kept under its item in lower case, whatever case the forge or a plan spells the repository in.
	const factsOf = (ref) => recordOf(ref.toLowerCase());
	const homeOf = (job) => {
		// A forge reads a repository's path without case, and here a project that was not found would let a part merge alone.
		const all = projects() ?? [];
		const scope = memberScopeOf(job);
		const id = projectOf(job, all) ?? all.find((p) => p.members?.some((m) => sameRef(m, scope)))?.id ?? null;
		return id === null ? null : { id, members: all.find((p) => p.id === id)?.members ?? [] };
	};

	/** The set of `ref` as its plan or the forge says now, `kept` the stored one: null for none, `{ unknown: true }` where that could not be read. */
	async function linksOf(ref, home, kept) {
		const rows = await plansOf(home.id);
		const plans = rows.map((r) => r.plan);
		const plan = planOfRef(plans, ref);
		// The forge says nothing of a plan's parts here, and their work records say when one ended without a merge.
		const shutOr = async (set) => {
			const others = set.why === null ? set.parts.filter((p) => p.ref !== null && !sameRef(p.ref, ref) && keyOf(kept?.merged, p.ref) === null) : [];
			return (await Promise.all(others.map((p) => factsOf(p.ref)))).some((facts) => facts !== null && leftOut(facts)) ? { ...set, why: "part-closed" } : set;
		};
		const planned = setOfPlan(plan, home.members);
		if (planned !== null) return shutOr(planned);
		if (plan === null) {
			// A plan this release cannot read, and that names this task: a goal's parts have no link on the forge that would say so.
			if (rows.some((r) => r.plan === null && namesRef(r.raw, ref))) return { unknown: true };
			// The plan went away while its parts wait: they belong together as they did.
			if (kept?.plan && !plans.some((p) => p?.id === kept.plan)) return shutOr({ id: kept.id, parent: kept.parent, plan: kept.plan, parts: kept.parts, why: kept.why === "part-closed" ? null : kept.why });
		}
		const read = readerFor(home.members);
		const one = async (item) => {
			const member = memberOf(item, home.members);
			return member === null ? { missing: true } : read(member, item);
		};
		const own = await one(ref);
		// Links not read whole may hide its parent, or who goes first.
		if (!own?.item || own.item.linksUnread === true || own.item.familyUnread === true) return { unknown: true };
		if (own.item.parent === null) {
			// One side of a link may be hidden from a read: the project's last read may know the other.
			return (await known(home)).some((set) => set.parent !== null && partOf(set, ref) !== null) ? { unknown: true } : null;
		}
		const above = await one(own.item.parent);
		// A closed parent lists no parts any more, and its open ones may still belong together: a person says what goes.
		if (above?.closed === true) return { id: own.item.parent, parent: own.item.parent, plan: null, parts: kept?.id === own.item.parent ? kept.parts : [{ ref, needs: [] }], why: "parent-closed" };
		if (!above?.item || above.item.familyUnread === true) return { unknown: true };
		const needs = new Map([[ref.toLowerCase(), own.item.blockedBy]]);
		const children = above.item.children.some((child) => sameRef(child, ref)) ? above.item.children : [...above.item.children, ref];
		const more = above.item.children.length >= LINKS_LISTED;
		const shut = [];
		if (!more) {
			const others = await Promise.all(children.filter((child) => !sameRef(child, ref)).map(async (child) => [child, await one(child)]));
			for (const [child, got] of others) {
				// A closed one blocks nothing and is blocked by nothing that still matters; how it ended is its work record's to say.
				if (got?.item && got.item.linksUnread !== true) needs.set(child.toLowerCase(), got.item.blockedBy);
				else if (got?.closed === true) shut.push(child);
				else if (memberOf(child, home.members) !== null) return { unknown: true };
			}
		}
		const set = setOfParent({ parent: above.item.ref, children, more, members: home.members, needsOf: (child) => needs.get(child.toLowerCase()) ?? [] });
		if (set?.why === null) for (const child of shut) if (keyOf(kept?.merged, child) === null && leftOut(await factsOf(child))) return { ...set, why: "part-closed" };
		return set;
	}

	/**
	 * Whether a part whose issue is closed brings nothing: what it was to bring may be not wanted, or done elsewhere, so a person says whether the rest
	 * may go without it. A merge closes the issue at once and reaches the record minutes later, so a record that still has the issue open is waited for.
	 */
	const leftOut = (facts) => facts === null || (facts.itemState === "closed" && partWordOf(facts) !== "merged");

	/** What the project's stored reads know of its sets, those the gate keeps first. Reads no forge. */
	async function known(home) {
		const [plans, facts] = await Promise.all([plansOf(home.id), itemsOf(home.id)]);
		return knownSets({ members: home.members, plans: plans.map((r) => r.plan), items: Array.isArray(facts?.items) ? facts.items : [], linksMax: LINKS_LISTED });
	}

	const factsMap = async (set) => {
		const facts = new Map(await Promise.all(set.parts.filter((p) => p.ref !== null).map(async (p) => [p.ref, await factsOf(p.ref)])));
		return (ref) => facts.get(ref) ?? null;
	};
	const refOf = (job) => `${job.kind}:${job.repo}#${job.number}`;
	/** Once a part merged through the gate, the parts are those it started with: what a person links now joins no merge under way. */
	const fixedParts = (record) => record !== null && record.state !== "open" && record.state !== "ready" && gateMerged(record).length > 0;
	const blank = (set, at) => ({ id: set.id, parent: set.parent, plan: set.plan, why: set.why, parts: set.parts, state: "open", since: at, readAt: at, marks: {}, merged: {}, stopped: null });
	const wakeOne = async (record, ref) => { const mark = ref === null ? null : keyOf(record?.marks, ref); if (mark?.jobId) await wake(mark.jobId); };
	const stopWords = (record) => ({ hold: "partly", id: record.id, merged: gateMerged(record), stopped: record.stopped });

	return {
		/**
		 * A change that would merge under a grant that says `together`: `{ kind, repo, number, runId, pr, head, merges, jobId }`, `merges` whether its
		 * grant merges and `jobId` its next look, should it wait. Null where it is in no set. Else what the gate does: `{ go }` it is this part's
		 * turn, `{ person, order }` every part is ready and a person merges them in that order, or `{ hold }`: `parts` (with `waits`), `turn`,
		 * `partly`, `unknown`, or a word of `SET_WHY`. Throws where Valkey does not answer.
		 */
		async look(change) {
			const home = homeOf(change);
			if (home === null) return null;
			const ref = refOf(change);
			const at = now();
			const kept = await store.ofPart(home.id, ref);
			if (kept?.unreadable === true) return { hold: "unknown", id: kept.id };
			if (kept?.state === "partly") return stopWords(kept);
			let links = null;
			const read = async () => {
				try { links = await linksOf(ref, home, kept); } catch (error) {
					log("work_set_unread", { code: error?.code ?? error?.status ?? "error" });
					links = { unknown: true };
				}
			};
			const fresh = async () => {
				await read();
				if (links?.unknown) return { hold: "unknown", id: kept?.id ?? null };
				if (links === null) return null;
				if (links.why === null) return undefined;
				// Kept, so that a page can say why nothing merges. A set that merged is over, and this is a new change.
				await store.update(home.id, links.id, (before) => (["merging", "partly"].includes(before?.state) ? before : { ...(before === null || before.state === "merged" ? blank(links, at) : before), parts: links.parts, why: links.why, readAt: at, state: "open" }));
				return { hold: links.why, id: links.id };
			};
			if (!fixedParts(kept) && (kept === null || at - kept.readAt > SET_LINKS_MS || kept.why !== null)) {
				const said = await fresh();
				if (said !== undefined) return said;
			}
			const mark = { runId: change.runId, pr: change.pr, head: change.head, merges: change.merges === true, at, jobId: change.jobId ?? null };
			const put = async () => {
				const set = links ?? kept;
				const facts = await factsMap(set);
				return store.update(home.id, set.id, (before) => {
					// A set that merged holds nothing: a new change of one of its parts starts it afresh.
					const base = before === null || before.state === "merged" ? blank(set, at) : before;
					if (base.state === "partly") return base;
					const parts = links !== null && !fixedParts(base) ? links.parts : base.parts;
					// This part has an open pull request, or it would not be asked about: what of it merged before is another change. A look that began before its own pull request merged is not.
					const merged = keyOf(base.merged, ref)?.pr === change.pr ? { ...base.merged } : omit(base.merged, ref);
					// What a person merged by hand counts as merged, and is no merge of the gate's.
					for (const p of parts) if (p.ref !== null && keyOf(merged, p.ref) === null && facts(p.ref)?.pr?.state === "merged" && !sameRef(p.ref, ref)) merged[p.ref] = { pr: facts(p.ref).pr.number ?? null, at, by: "person" };
					const next = { ...base, parts, why: null, ...(links !== null && { readAt: at }), merged, marks: { ...omit(base.marks, ref), [ref]: { ...mark, since: keyOf(base.marks, ref)?.since ?? at } } };
					const stands = setStands(next, { record: next, factsOf: facts, now: at });
					if (!stands.ready) return { ...next, state: gateMerged(next).length > 0 ? "merging" : "open" };
					if (!stands.byGate) {
						if (gateMerged(next).length === 0) return { ...next, state: "ready" };
						// One of the rest merges by a person only, as of now, and another merged already: the rest is theirs.
						return { ...next, state: "partly", stopped: { ref: stands.next, reason: "shadow", runId: null, at } };
					}
					// Every one is ready and the gate may merge them: under way from the look whose turn it is, and never back while one merged.
					return { ...next, state: base.state === "merging" || (links !== null && sameRef(stands.next, ref)) ? "merging" : "open" };
				}).then((record) => ({ record, stands: setStands(record, { record, factsOf: facts, now: at }) }));
			};
			let { record, stands } = await put();
			if (record.state === "partly") return stopWords(record);
			// The links as they are now, right before the first of them merges.
			if (stands.ready && stands.byGate && sameRef(stands.next, ref) && record.state !== "merging") {
				const said = await fresh();
				if (said !== undefined) return said;
				({ record, stands } = await put());
				if (record.state === "partly") return stopWords(record);
			}
			const order = record.parts.map((p) => p.ref);
			const since = keyOf(record.marks, ref)?.since ?? at;
			if (!stands.ready) return { hold: "parts", id: record.id, since, waits: stands.parts.filter((p) => !["merged", "ready", "person"].includes(p.word)) };
			if (!stands.byGate) {
				// The others that wait hear it too, so each one's page says the set would merge.
				for (const p of stands.parts) if (p.word === "ready" && !sameRef(p.ref, ref)) await wakeOne(record, p.ref);
				return { person: true, id: record.id, order };
			}
			if (sameRef(stands.next, ref)) return { go: true, id: record.id, order };
			await wakeOne(record, stands.next);
			return { hold: "turn", id: record.id, since, next: stands.next };
		},

		/** The stop of a set that merged half way, as `look` says it, or null: asked before anything is spent on a part. Throws where Valkey does not answer. */
		async stopped(change) {
			const home = homeOf(change);
			const record = home === null ? null : await store.ofPart(home.id, refOf(change));
			return record?.state === "partly" ? stopWords(record) : null;
		},

		/** Asked once more right before the merge itself: whether it is still this part's turn. A part that stopped being ready took the set out of `merging`. */
		async still(change) {
			const home = homeOf(change);
			const ref = refOf(change);
			const record = home === null ? null : await store.ofPart(home.id, ref);
			if (record?.state !== "merging" || keyOf(record.marks, ref)?.runId !== change.runId) return false;
			return sameRef(record.parts.find((p) => p.ref !== null && keyOf(record.merged, p.ref) === null)?.ref, ref);
		},

		/** A part that waits for something of its own is not ready: said at once, not half an hour later. */
		async waits(change) {
			const home = homeOf(change);
			const ref = refOf(change);
			const held = home === null ? null : await store.ofPart(home.id, ref);
			if (held === null || held.unreadable === true) return;
			await store.update(home.id, held.id, (r) => {
				const mark = r === null ? null : keyOf(r.marks, ref);
				if (mark === null || mark.runId !== change.runId || mark.at === 0) return r;
				return { ...r, state: gateMerged(r).length > 0 ? r.state : "open", marks: { ...omit(r.marks, ref), [ref]: { ...mark, at: 0 } } };
			});
		},

		/**
		 * A part's gate decided: `merged`, or left for `reason` (null where it would merge). `byHand`: it is left because a person merged it, which is
		 * a part that merged and no refusal. A merge lets the next one go. A refusal after another part
		 * merged stops the set: answers `{ merged }`, the parts that did, else null. Safe to say twice. Throws where Valkey does not answer.
		 */
		async ended(change, { merged = false, reason = null, byHand = false }) {
			const home = homeOf(change);
			const ref = refOf(change);
			const held = home === null ? null : await store.ofPart(home.id, ref);
			if (held === null || held.unreadable === true || (!merged && reason === null)) return null;
			const at = now();
			const record = await store.update(home.id, held.id, (r) => {
				if (r === null) return r;
				const mark = keyOf(r.marks, ref);
				if (merged || byHand) {
					if (keyOf(r.merged, ref)?.by === "gate") return r;
					const next = { ...r, marks: omit(r.marks, ref), merged: { ...omit(r.merged, ref), [ref]: { pr: change.pr ?? null, at, by: merged ? "gate" : "person" } } };
					if (byHand && gateMerged(next).length === 0 && !next.parts.every((p) => p.ref !== null && keyOf(next.merged, p.ref) !== null)) return { ...next, state: "open" };
					return { ...next, state: r.state === "partly" ? "partly" : next.parts.every((p) => p.ref !== null && keyOf(next.merged, p.ref) !== null) ? "merged" : "merging" };
				}
				// Another run of this task has the say by now: what became of this one stops nothing.
				if (mark === null || mark.runId !== change.runId || r.state === "partly" || r.state === "merged") return r;
				const marks = omit(r.marks, ref);
				return gateMerged(r).length > 0 ? { ...r, marks, state: "partly", stopped: { ref, reason, runId: change.runId, at } } : { ...r, marks, state: "open" };
			});
			if (record === null) return null;
			if (record.state === "partly") {
				// The rest is a person's now: each one that waits hears it at its next look, which is now.
				for (const p of record.parts) if (p.ref !== null && !sameRef(p.ref, ref)) await wakeOne(record, p.ref);
				return !merged && !byHand && record.stopped?.runId === change.runId ? { merged: gateMerged(record), stopped: record.stopped } : null;
			}
			if ((merged || byHand) && record.state !== "merged") await wakeOne(record, record.parts.find((p) => p.ref !== null && keyOf(record.merged, p.ref) === null)?.ref ?? null);
			return null;
		},

		/** The other parts of the set `job`'s issue is in, for its run's event.json: `[{ ref, branch }]`, or null. Reads no forge and never throws. */
		async besides(job) {
			try {
				const home = homeOf(job);
				if (home === null) return null;
				const ref = refOf(job);
				const set = (await store.ofPart(home.id, ref)) ?? (await known(home)).find((s) => partOf(s, ref) !== null) ?? null;
				if (set === null || set.unreadable === true || set.why !== null) return null;
				return set.parts.filter((p) => p.ref !== null && !sameRef(p.ref, ref)).map((p) => ({ ref: p.ref, branch: issueBranch(refParts(p.ref).number) }));
			} catch (error) {
				log("work_set_unread", { code: error?.code ?? "error" });
				return null;
			}
		},
	};
}
