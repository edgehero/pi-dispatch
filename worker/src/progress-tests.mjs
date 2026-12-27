/**
 * What a test of main, and a merge that was taken back, say of the parts of a project (issue #1668, `REQ-PROJECT-PROGRESS`): the facts that
 * part-state.mjs works a state out of. This is the only place where a test writes one, and it takes a word from nothing else: not from
 * a merge, nor from what a run wrote of its own work.
 *
 * Two kinds of test speak of a part. A job that tests main is handed the parts of its repository by name and says a word of each. Where a
 * repository's own checks are the test, a part is told by the one check a person named for it, and one with no check is told by nothing.
 *
 * A TEST'S WORD IS KEPT ONCE. Each fact has the run, or the commit, it came from, so one that is written again after a fault changes nothing.
 * It is written before main's own state is, so a worker that stops between the two leaves a test that is settled again, not a lost word.
 */
import { memberScopeOf, projectOf } from "./projects.mjs";
import { partFits, partsIn } from "./project-parts.mjs";
import { PART_LINE_MAX, PART_MERGES_MAX } from "./part-state.mjs";
import { workItemOf } from "./work-record.mjs";

const cut = (line) => { const chars = [...line]; return chars.length <= PART_LINE_MAX ? line : `${chars.slice(0, PART_LINE_MAX - 1).join("").trimEnd()}…`; };
/** A check's name as a forge and a person both may write it. */
const checkKey = (name) => String(name).replace(/\s+/gu, " ").trim();

/** `store` `makeProgressStore`, `projects()` the live projects, `pictures` `makeWeekPictures`, `known(item)` `{ labels, paths, whole }` of a task. */
export function makePartTests({ store, projects, pictures = null, known = async () => ({ labels: null, paths: null, whole: false }), now = Date.now, log = () => {} }) {
	/** The project of a repository and its parts there, or null where it names none. */
	function here({ kind, repo }) {
		const list = projects() ?? [];
		const id = projectOf({ kind, repo }, list);
		const project = id === null ? null : list.find((p) => p.id === id);
		const member = memberScopeOf({ kind, repo });
		const parts = project ? partsIn(project, member) : [];
		return parts.length === 0 ? null : { project: project.id, member, parts };
	}
	/** Each fact, tried twice: main's own state is worth more than a part's, so one that is not kept is logged and the test goes on. Without the part's id, which is made of its first name. */
	async function note(project, id, fact) {
		for (const last of [false, true]) {
			try { return await store.note(project, id, fact); }
			catch (error) { if (last) log("part_fact_not_kept", { project, code: error?.code ?? "error" }); }
		}
		return null;
	}
	const mergesOf = (suspects) => suspects.slice(0, PART_MERGES_MAX).map((m) => m.number);
	const seenOf = (at) => (Number.isSafeInteger(at) ? { seen: at } : {});
	const fixOf = (fix) => (Number.isSafeInteger(fix?.number) ? { fix: fix.number, ...(Number.isSafeInteger(fix.round) && { round: fix.round }) } : {});

	return {
		/** The parts a test of this repository is asked about, `[{ id, name, test? }]`, or `[]`. */
		partsFor: (job) => (here(job)?.parts ?? []).map(({ id, name, test }) => ({ id, name, ...(test !== undefined && { test }) })),

		/**
		 * What a job that tested `sha` said: `rows` a word for each part it was handed. `suspects` the merges a failure can come from, `fix` the
		 * task that main was put right by, `seenAt` when that commit was seen: a merge taken back after it is not in what was tested. Parts that
		 * were taken out of the project meanwhile are told nothing.
		 */
		async tested({ kind, repo, automation, sha, runId, rows, suspects = [], fix = null, at = now(), seenAt = null }) {
			const found = here({ kind, repo });
			if (found === null) return;
			for (const row of rows) {
				if (!found.parts.some((p) => p.id === row.id)) continue;
				const base = { at, sha, on: automation, ...(runId !== null && { run: runId }) };
				if (row.result === "works") await note(found.project, row.id, { k: "passed", ...base, member: found.member, ...seenOf(seenAt), ...fixOf(fix) });
				else if (row.result === "broke") await note(found.project, row.id, { k: "failed", ...base, member: found.member, line: cut(row.what), ...(suspects.length > 0 && { merges: mergesOf(suspects) }) });
				else await note(found.project, row.id, { k: "silent", ...base });
			}
		},

		/**
		 * What the repository's own checks said of `sha`: `passed` and `failed` their names. One that is `waiting` is told when it ends, and of one
		 * in none of the three nothing is known.
		 */
		async checked({ kind, repo, automation, sha, passed, failed, waiting = [], suspects = [], fix = null, at = now(), seenAt = null }) {
			const found = here({ kind, repo });
			if (found === null) return;
			const [good, bad, runs] = [passed, failed, waiting].map((names) => new Set(names.map(checkKey)));
			for (const part of found.parts) {
				const check = part.check === undefined ? null : checkKey(part.check);
				if (check === null) continue;
				const base = { at, sha, on: automation };
				if (bad.has(check)) await note(found.project, part.id, { k: "failed", ...base, member: found.member, line: cut(`the check ${check} failed`), ...(suspects.length > 0 && { merges: mergesOf(suspects) }) });
				else if (good.has(check)) await note(found.project, part.id, { k: "passed", ...base, member: found.member, ...seenOf(seenAt), ...fixOf(fix) });
				else if (!runs.has(check)) await note(found.project, part.id, { k: "silent", ...base });
			}
		},

		/** The images a test's run kept: one of them is how the project looked this week. */
		async looked({ kind, repo, jobId, files, what }) {
			const found = here({ kind, repo });
			if (found !== null && pictures !== null) await pictures.fromRun({ project: found.project, jobId, files, what });
		},

		/** The task that puts main right is there: it is repair, whatever its labels say. */
		async mends({ kind, repo, number, at = now() }) {
			const found = here({ kind, repo });
			const item = workItemOf(kind, repo, { type: "issue", number });
			if (found === null || item === null) return;
			try { await store.repairs(found.project, item, at); } catch (error) { log("repair_not_kept", { project: found.project, code: error?.code ?? "error" }); }
		},

		/** A merge of the task `item` was taken back: each part the task belongs to broke. Throws where Valkey does not answer, to be told again. */
		async takenBack({ kind, repo, item, pull = null, at }) {
			const found = here({ kind, repo });
			if (found === null || item === null) return;
			const task = await known(item);
			for (const part of found.parts) {
				if (partFits(part, { member: found.member, labels: task.labels, paths: task.paths, whole: task.whole }) !== true) continue;
				await store.note(found.project, part.id, { k: "taken", at, member: found.member, ...(pull !== null && { pull }) });
			}
		},
	};
}
