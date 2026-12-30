/**
 * What still names a login (issue #1605, `REQ-WORK-LOGINS`): asked before one is taken out of its host's file. The defaults and the
 * lists of that file, the projects, the automations and the residents this host reads, the jobs in line or at work on every queue,
 * the runs that wait for a person's answer or approval, which are on no queue and go on with the login they ran on, and the default, the
 * list or only the row of another machine's file: a row left there names a login that nobody has. Each is `{ kind, name }`; `unread` says what could not be read, by a closed word.
 *
 * WHAT WAS NOT READ IS NEVER "NOT USED": the caller refuses on an unread word as it does on a use. A login that is gone ends its
 * work by name (`auth-connection-missing`) and never hands it to another login or a key.
 */
import * as nodeFs from "node:fs";
import { makeApprovalStore } from "./approval-state.mjs";
import { automationLabel } from "./automation-name.mjs";
import { loginsAskedOf } from "./login-choice.mjs";
import { makeFolderTasks } from "./folder-tasks.mjs";
import { LOGIN_USE_KINDS } from "./login-contract.mjs";
import { readLoginPin } from "./login-pins.mjs";
import { jobsOn } from "./machine-names.mjs";
import { loadProjects } from "./projects.mjs";
import { goesOnFrom, makeQuestionStore, openQuestions } from "./question-record.mjs";
import { parseTriggersDocument } from "./triggers.mjs";

const names = (logins, provider, id) => logins?.[provider] === id;
const within = (promise, ms) => {
	let timer;
	return Promise.race([Promise.resolve().then(promise), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("did not answer")), ms); })]).finally(() => clearTimeout(timer));
};

/**
 * `(login, file) => { uses, unread }` for `login` `{ provider, id }`, `file` the host's own as parsed. `queues()` every queue a job
 * can be on, or a rejection; `sourceOf(job)` the run a job goes on with (login-runs.mjs), whose logins it keeps; `machines()` the
 * other machines' `{ host, bound, next, named }`, null in place of one whose file could not be read; `questions()` and `approvals()` the two
 * stores of what waits for a person, and `folderTasks()` the tasks on a folder, over Valkey alone, so a command reads them as a worker does.
 */
export function makeLoginUses({ redis, queues, sourceOf = async () => null, projectsFile = null, triggersFile = null, machines, fs = nodeFs, now = Date.now, callMs = 8_000,
	questions = () => makeQuestionStore({ redis }), approvals = () => makeApprovalStore({ redis }), folderTasks = () => makeFolderTasks({ redis }) }) {
	async function jobNames(job, { provider, id }) {
		if (names(loginsAskedOf(job.data), provider, id)) return true;
		let pin = await readLoginPin(redis, job.id, { queuedAt: job.timestamp ?? null });
		if (pin === null) {
			const source = await sourceOf(job);
			if (source?.newer) throw new Error("newer");
			pin = source?.runId ? await readLoginPin(redis, source.runId) : null;
		}
		if (pin?.newer || pin?.invalid) throw new Error("pin");
		// Issue #1778: also one that a job which never ran is held to by now, and waits for, though it was given another.
		return names(pin?.logins, provider, id) || (pin?.fresh === true && (pin.allowed?.[provider] ?? []).includes(id));
	}
	const parts = {
		projects: async ({ provider, id }) => loadProjects({ projectsFile }, fs).filter((project) => names(project.logins, provider, id)).map((project) => ({ kind: "project", name: project.id })),
		// A worker with no triggers file starts no automation's job on a login that automation chose (`login-choice`).
		automations: async ({ provider, id }) => {
			if (triggersFile === null) return [];
			const text = fs.readFileSync(triggersFile, "utf8");
			const doc = parseTriggersDocument(text, triggersFile);
			return [
				...JSON.parse(text).triggers.flatMap((entry, index) => (names(entry?.run?.logins, provider, id) ? [{ kind: "automation", name: automationLabel(entry, index) }] : [])),
				// Issue #1778: a group that lists it would hold work to a login nobody has.
				...Object.entries(doc.loginGroups).filter(([, group]) => group.provider === provider && group.logins.includes(id)).map(([name]) => ({ kind: "group", name })),
				...Object.entries(doc.residents ?? {}).filter(([, resident]) => names(resident.logins, provider, id)).map(([name]) => ({ kind: "resident", name })),
			];
		},
		jobs: async (login) => {
			const all = await Promise.all((await queues()).map((queue) => jobsOn(queue, { now: Number(now()) })));
			const jobs = all.flatMap(({ waiting, active }) => [...waiting, ...active]);
			const said = await Promise.all(jobs.map((job) => jobNames(job, login)));
			return jobs.filter((_, i) => said[i]).map((job) => ({ kind: "job", name: String(job.id) }));
		},
		runs: async ({ provider, id }) => {
			const asked = await openQuestions(questions());
			if (asked === null) throw new Error("questions");
			// Issue #1474: a folder's task names its question until a run goes on with the answer. Between the two no question is open and no job in line.
			const answered = await Promise.all((await folderTasks().rows()).map(async ({ task }) => {
				if (task === null) throw new Error("task");
				if (task.closed || task.question === undefined) return null;
				const got = await questions().read(task.question.id);
				if (!got.ok || got.newer) throw new Error("question");
				return got.record;
			}));
			const store = approvals();
			const open = await store.open(1000);
			if (!open?.ok || open.more > 0) throw new Error("approvals");
			const requests = await Promise.all(open.requestIds.map(async (requestId) => {
				const got = await store.read(requestId);
				if (!got?.ok) throw new Error("approval");
				return got.request;
			}));
			const ids = [...new Set([...[...asked, ...answered].map(goesOnFrom), ...requests.map((request) => request?.runId)].filter((runId) => typeof runId === "string"))];
			const said = await Promise.all(ids.map(async (runId) => {
				const pin = await readLoginPin(redis, runId);
				if (pin?.newer || pin?.invalid) throw new Error("pin");
				return names(pin?.logins, provider, id);
			}));
			return ids.filter((_, i) => said[i]).map((runId) => ({ kind: "run", name: runId }));
		},
		machines: async ({ provider, id }) => (await machines()).flatMap((machine) => {
			if (machine === null) throw new Error("unread");
			return names(machine.bound, provider, id) || machine.next?.[provider]?.includes(id) || machine.named?.includes(`${provider}:${id}`) ? [{ kind: "machine", name: machine.host }] : [];
		}),
	};
	return async function usesOf({ provider, id }, file) {
		const uses = [
			...(names(file.bindings, provider, id) ? [{ kind: "default", name: provider }] : []),
			...(file.next?.[provider]?.logins.includes(id) ? [{ kind: "next", name: provider }] : []),
		];
		const unread = [];
		await Promise.all(Object.entries(parts).map(async ([word, read]) => {
			try { uses.push(...await within(() => read({ provider, id }), callMs)); } catch { unread.push(word); }
		}));
		const order = (kind) => LOGIN_USE_KINDS.indexOf(kind);
		return { uses: uses.sort((a, b) => order(a.kind) - order(b.kind) || (a.name < b.name ? -1 : 1)), unread: unread.sort() };
	};
}

/** The other machines' defaults, lists and rows of this machine's logins, from what each publishes, for `machines` above: `hosts` of `readSubscriptionStatus`. */
export const otherMachines = (status, own) => Object.entries(status.hosts).filter(([host]) => host !== own).map(([host, said]) => (said === null ? null : {
	host,
	// Only a login this machine keeps: another one of the same id is that machine's own.
	bound: Object.fromEntries(Object.entries(said.bound).filter(([, one]) => one.ownerHost === own).map(([provider, one]) => [provider, one.id])),
	next: Object.fromEntries(Object.entries(said.next ?? {}).map(([provider, ids]) => [provider, ids.filter((id) => said.logins[id]?.ownerHost === own)])),
	named: Object.entries(said.logins).filter(([, one]) => one.ownerHost === own).map(([id, one]) => `${one.provider}:${id}`),
}));
