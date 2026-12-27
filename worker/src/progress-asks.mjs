/**
 * How often a project asked a person (issue #1668, `REQ-PROJECT-PROGRESS`): every question, approval and To do, noted as it is asked, where
 * the store that keeps it has said yes. It is counted when it was asked and not from what is open, since what was answered is gone
 * from there before its week is over.
 *
 * ONCE EACH TIME. A run that asks the same again, or a publish that is tried again, asks nobody a second time. What a project's council
 * settled is taken out again: no person had to look. Where its run never started, the question is open again and a person's, and it counts from then.
 *
 * NEVER IN THE WAY. The question is asked whatever becomes of the note.
 */
import { projectOf } from "./projects.mjs";

/** `makeAskNotes(...)` -> `{ questions(store), approvals(store) }`: each store as it was, its `publish`, `settle` and `giveBack` noted. */
export function makeAskNotes({ store, projects, now = Date.now, log = () => {} }) {
	/** The project an ask is of: its repository's, or for a task on a folder the project that its reference names. */
	function of(record) {
		const list = projects() ?? [];
		if (record?.kind === "local") return list.find((p) => p.id === record.repo)?.id ?? null;
		return typeof record?.kind === "string" && typeof record.repo === "string" ? projectOf({ kind: record.kind, repo: record.repo }, list) : null;
	}
	async function note(work) {
		try { await work(); } catch (error) { log("ask_not_counted", { code: error?.code ?? "error" }); }
	}
	/** Whether this ask is another than the one before it: `same` says from which generation on a record has asked for the very same. */
	const isNew = ({ role, record }) => ["opened", "reopened"].includes(role) || (role === "re-asked" && record.same?.to !== record.generation);
	return {
		questions: (inner) => ({
			...inner,
			async publish(...args) {
				const out = await inner.publish(...args);
				if (out?.ok === true && isNew(out)) await note(async () => { const project = of(out.record); if (project !== null) await store.asked(project, `${out.record.id}:${out.record.generation}`, now()); });
				return out;
			},
			async settle(args) {
				const out = await inner.settle(args);
				if (out?.ok === true) await note(async () => { const project = of(out.record); if (project !== null) await store.unasked(project, `${out.record.id}:${out.record.generation}`); });
				return out;
			},
			async giveBack(args) {
				const out = await inner.giveBack(args);
				// One a person had answered is counted already, and stays where it was.
				if (out?.ok === true && out.record?.state === "open") await note(async () => { const project = of(out.record); if (project !== null) await store.asked(project, `${out.record.id}:${out.record.generation}`, now()); });
				return out;
			},
		}),
		approvals: (inner) => ({
			...inner,
			async publish(request, options) {
				const out = await inner.publish(request, options);
				// One that goes straight back to its run (`sentBack`) waits for nobody.
				if (out?.ok === true && (options?.sentBack ?? null) === null) await note(async () => { const project = of(out.request); if (project !== null) await store.asked(project, out.request.requestId, now()); });
				return out;
			},
			async settle(args) {
				const out = await inner.settle(args);
				if (out?.ok === true) await note(async () => { const project = of(out.request); if (project !== null) await store.unasked(project, out.request.requestId); });
				return out;
			},
		}),
	};
}
