/**
 * pi looks first (issue #1835, `DES-LOOK-FIRST`, `REQ-LOOK-FIRST`): before pi-dispatch opens an issue that no person asked for, whether the same one is there.
 * The rules are New task's own (same-task.mjs, same-task-forges.mjs): the titles pi-dispatch keeps first, then the forge, asked for loose words and never for a
 * sentence. NO MODEL READS WHAT IS FOUND, and nothing is paid.
 *
 * NOBODY LOOKS ON HERE, where New task shows its finds to a person. So only a title that SURELY says the same (`surelySame`) is acted on, and only after the
 * forge said once more that it is open and still of this repository. What only looks the same is named in the issue that opens, for whoever reads that one.
 *
 * THREE MORE ARE ONLY NAMED. One whose forge does not say that it is open, as Azure DevOps says of none. One that WAITS FOR AN ANSWER (`PARKED_LABEL`): the next comment there is taken for it, phrase or not, and would start a run. And one
 * of a STRANGER, who may write any title on a public repository and close it again: only who may write there, and pi-dispatch itself, is trusted (`trusts`).
 *
 * The answer: `to` the open task it goes to, `{ ref, number, scope }`; else `back`, what was tried (came-back.mjs) where one that a pull request fixed says the
 * same; `like` the references of open ones that look the same, and first of one that surely does and is only named; and `blind`, that nobody could look. It never throws, and holds up what asked for at most
 * `LOOK_FIRST_MS` for each of its reads.
 */
import { triedOf, triedWith } from "./came-back.mjs";
import { PARKED_LABEL, WORKING_LABEL } from "./parked.mjs";
import { newItemRef } from "./roadmap-asks.mjs";
import { memberRepo } from "./roadmap-items.mjs";
import { SAME_FORGES } from "./same-task-asks.mjs";
import { SAME_SEARCHERS } from "./same-task-forges.mjs";
import { SAME_TASKS_SHOWN, askedOf, commonWordsOf, oneName, sameTasksOf, saysEnough, standsOf, surelySame, taskSaid } from "./same-task.mjs";
import { WORK_FORGE_ITEM_RE, readTitlesIn, repositoryOfItem, workFactsKey } from "./work-record.mjs";

export const LOOK_FIRST_MS = 4_000;
const SURE_READ = 3;

const codeOf = (error) => (Number.isSafeInteger(error?.status) ? error.status : typeof error?.code === "string" ? error.code : "error");
const factsOf = (raw) => { try { return typeof raw === "string" ? JSON.parse(raw) : null; } catch { return null; } };

/** On an issue with one of these the next comment may be taken for an answer, phrase or not: a run waits there, or one goes on that may ask within minutes, and the receiver keeps what came before (held.mjs). */
const TAKES_ANSWERS = Object.freeze([PARKED_LABEL, WORKING_LABEL]);
/** The issues of `member` whose titles pi-dispatch keeps, with how each stands as far as it knows, each once. */
async function kept(redis, member, redact) {
	const titles = (await readTitlesIn(redis, [member, repositoryOfItem(newItemRef(member, 1))], { redact })).filter(({ item }) => WORK_FORGE_ITEM_RE.test(item) && !item.includes("!"));
	const raws = titles.length === 0 ? [] : await redis.mget(...titles.map(({ item }) => workFactsKey(item)));
	return titles.map(({ item, title }, i) => ({ number: Number(item.slice(item.lastIndexOf("#") + 1)), title, facts: factsOf(raws?.[i]) }))
		.filter(({ number, facts }, i, all) => facts?.type !== "pull_request" && all.findIndex((t) => t.number === number) === i)
		.map(({ number, title, facts }) => ({ ref: newItemRef(member, number), number, title, ...standsOf(facts) }));
}

/**
 * The same for a task that `by` opens again and again and starts by itself, as main's fix is (main-check-fix.mjs): what was tried where one that it opened itself, by
 * the item's own record, surely says the same and a pull request fixed it; else null. No forge is asked and no other task is named: a run starts on that text
 * with nobody reading it first, and anybody may write an issue that says the same. Its titles are made by one rule, so the very same one is the same also where it was cut. Never throws.
 */
export function makeOwnTried({ redis, recordOf, cameBack, by, redact = undefined, log = () => {} }) {
	return async function ownTried(member, title) {
		try {
			for (const t of (await kept(redis, member, redact)).filter((row) => row.state === "fixed" && (row.title === title || surelySame(title, row.title))).sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).slice(0, SURE_READ)) {
				if ((await recordOf(t.ref.toLowerCase()))?.openedFor?.by !== by) continue;
				const last = triedOf({ ref: t.ref, title: t.title, at: t.at ?? null, pr: t.pr }, redact);
				if (last !== null) return triedWith((await cameBack.of(t.ref.toLowerCase())).tried ?? [], last);
			}
		} catch (error) {
			log("look_first_unkept", { kind: memberRepo(member)?.kind, code: codeOf(error) });
		}
		return null;
	};
}

/**
 * `trusts` below: whether who opened an issue may write to its repository, or is this worker's own account, as the merge gate reads an issue's author. `forges` are the
 * gate's adapters, one a kind, and `canWrite(kind, args)` its question, `true`, `false` or null where nobody could say.
 */
export const makeTrusts = ({ forges, canWrite }) => async ({ kind, repo, number }) => {
	const { request, admin } = await forges[kind].reads(repo);
	if ((await canWrite(kind, { request, admin, repo, number })) === true) return true;
	const self = forges[kind].selfId() ?? null;
	return self !== null && String((await forges[kind].read.issueAuthorIdOf({ request, repo, number })) ?? "") === String(self);
};

/**
 * `openNow({ member, ref })` is `makeOpenNow`'s, `cameBack` `makeCameBack`'s; `serves(kind)` whether this host holds that forge's credential and
 * `requestFor(kind, repo)` that forge's request with a token that may read its issues, both as `makeSameTaskTaker` has them. `trusts({ kind, repo, number })` says
 * whether who opened an issue may write there or is pi-dispatch: anything but `true`, and a throw, is a no. `log` gets codes, never words.
 */
export function makeLookFirst({ redis, openNow, cameBack, trusts, serves, requestFor, searchers = SAME_SEARCHERS, redact = undefined, timeoutMs = LOOK_FIRST_MS, log = () => {} }) {
	const within = (work) => {
		let timer;
		return Promise.race([work, new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error("too late"), { code: "too-late" })), timeoutMs); })]).finally(() => clearTimeout(timer));
	};

	return async function lookFirst(member, { title, not = [] }) {
		const { kind, repo } = memberRepo(member) ?? {};
		const nothing = { to: null, back: null, like: [], blind: false };
		if (kind === undefined) return { ...nothing, blind: true };
		const own = await within(kept(redis, member, redact)).catch((error) => { log("look_first_unkept", { kind, code: codeOf(error) }); return []; });
		let common = commonWordsOf(own.map((t) => t.title));
		let said = taskSaid({ title }, common);
		// Words that are common here find too much where a person writes, and alone they are all there is to ask for.
		if (!saysEnough(said)) [common, said] = [new Set(), taskSaid({ title })];
		let searcher = null;
		let found = [];
		// Too few words to ask a forge for is nobody's look either.
		let blind = !saysEnough(said);
		if (!blind) {
			try {
				if (!SAME_FORGES.includes(kind) || !serves(kind)) throw Object.assign(new Error("nobody asks this forge"), { code: "not-asked" });
				await within((async () => {
					searcher = searchers[kind]({ request: await requestFor(kind, repo) });
					found = (await searcher.find(repo, askedOf(said))).map((row) => ({ ...row, ref: newItemRef(member, row.number) }));
				})());
			} catch (error) {
				log("look_first_unread", { kind, code: codeOf(error) });
				blind = true;
			}
		}
		const away = new Set(not.map(oneName));
		const there = new Set(found.map((t) => t.ref.toLowerCase()));
		// Where both know one, how it stands is the forge's to say.
		const rows = [...found, ...own.filter((t) => !there.has(t.ref.toLowerCase()))].filter((t) => !away.has(t.ref.toLowerCase()));
		const sure = rows.filter((t) => typeof t.title === "string" && surelySame(title, t.title)).sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
		// What the forge just said is not open, or is another repository's now: nobody is to keep that one in place of the new one.
		const over = new Set();
		for (const { ref, number } of sure.filter((t) => t.state === "open" || t.state === null).slice(0, SURE_READ)) {
			try {
				const now = await within(openNow({ member, ref }));
				if (now.why !== undefined) { if (now.why !== "unread") over.add(ref); continue; }
				const why = now.item?.state !== "open" ? "unsaid" : (now.item.labels ?? []).some((label) => TAKES_ANSWERS.includes(String(label).toLowerCase())) ? "waits" : (await within(trusts({ kind, repo, number }))) === true ? null : "stranger";
				if (why === null) return { ...nothing, to: { ref, number, scope: now.scope } };
				log("look_first_named", { kind, why });
			} catch (error) {
				log("look_first_unopened", { kind, code: codeOf(error) });
			}
		}
		const like = (but = null) => {
			const named = (t) => t.ref !== but && !over.has(t.ref);
			const surely = sure.filter((t) => named(t) && (t.state === "open" || t.state === null)).map((t) => t.ref);
			// Then the ones that only look the same, the closest first, and only what is known to be open.
			const nearly = sameTasksOf(said, rows.filter((t) => named(t) && t.state === "open" && typeof t.title === "string"), { common, most: SAME_TASKS_SHOWN }).map((t) => t.ref);
			return [...new Set([...surely, ...nearly])].slice(0, SAME_TASKS_SHOWN);
		};
		for (const t of sure.filter(({ state }) => state === "fixed" || state === "closed").slice(0, SURE_READ)) {
			const how = t.state === "closed" && searcher !== null ? await within(searcher.tell(repo, t.number)).catch(() => null) : null;
			const last = triedOf({ ref: t.ref, title: t.title, at: t.at ?? null, pr: t.pr, change: t.change, ...how }, redact);
			// Closed with no change of its own is nobody's word that it was solved. A pull request of another repository is one, and has no number here.
			if (last === null || (how?.state ?? t.state) !== "fixed") continue;
			// Azure DevOps' has two names here, and what was tried is kept under the one it was made by.
			const earlier = await Promise.all([...new Set([t.ref, `${member}#${t.number}`])].map((name) => within(cameBack.of(name.toLowerCase())).catch(() => ({}))));
			return { ...nothing, back: triedWith(earlier.find(({ tried }) => tried?.length > 0)?.tried ?? [], last), like: like(last.ref), blind };
		}
		return { ...nothing, like: like(), blind };
	};
}

/** What the issue that opens all the same says of that, a paragraph of its own, or null where there is nothing to say. `like` as `lookFirst` answered it. */
export function lookedText({ like, blind }) {
	const names = like.map((ref) => ref.slice(ref.lastIndexOf("#")));
	const list = names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
	return [
		...(names.length > 0 ? [`Is this the same as ${list}? Then keep that one and close this one.`] : []),
		...(blind ? ["pi-dispatch could not look whether this was asked for before."] : []),
	].join(" ") || null;
}
