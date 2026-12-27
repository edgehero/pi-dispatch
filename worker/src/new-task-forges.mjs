/**
 * What a task needs of each forge (issue #1358, `DES-NEW-TASK`): the issue opened once with the worker's own identity, and
 * then the automation's label put on it. Two calls on purpose. The label is what starts an automation for everyone else, so
 * it goes on only after the task's own job is queued (new-task-taker.mjs says why).
 *
 * A maker answers `{ number, actor }`, `actor` the forge's id of the account that opened it, as text, which a label event
 * names too. A failure throws with the HTTP `status` where the forge gave one, or `notSent` where nothing was sent; what is
 * neither is an issue that may be there, and nobody opens it again (`makeRefused`, roadmap-asks.mjs).
 *
 * Opening one was measured on GitHub, GitLab and Forgejo (`worker/test/fixtures/roadmap-lab/`), the labels on Forgejo
 * (`worker/test/fixtures/new-task-lab/`); GitHub's and GitLab's label calls are the ones their hosts put the parked label on
 * with. AZURE DEVOPS IS NOT TESTED: it is written from the documented REST API (7.1) and no test here has met a live
 * organisation (#1253), which the page says beside it.
 */
import { azureScope } from "./merge-gate-azure-reads.mjs";
import { githubRoadmapMaker } from "./roadmap-items-github.mjs";
import { forgejoRoadmapMaker } from "./roadmap-items-forgejo.mjs";
import { gitlabRoadmapMaker } from "./roadmap-items-gitlab.mjs";
import { azureRoadmapMaker } from "./roadmap-items-azure.mjs";

/** Each forge's maker, one for a roadmap's new item and for a task: `(request) => make(repo, { title, body })`. */
export const ITEM_MAKERS = Object.freeze({ github: githubRoadmapMaker, forgejo: forgejoRoadmapMaker, gitlab: gitlabRoadmapMaker, azure: azureRoadmapMaker });

const twoParts = (repo) => {
	const parts = String(repo).split("/");
	if (parts.length !== 2 || parts.some((p) => p === "")) throw Object.assign(new Error("not an owner/name repository"), { notSent: true });
	return parts.map(encodeURIComponent);
};

/** GitHub adds labels by name, and makes one the repository does not have yet. */
function githubLabeler({ request }) {
	return async (repo, number, labels) => {
		const [owner, name] = String(repo).split("/");
		await request("POST /repos/{owner}/{repo}/issues/{issue_number}/labels", { owner, repo: name, issue_number: number, labels });
	};
}

/** GitLab adds labels by name in one comma-separated field, and makes one the project does not have yet; a name holds no comma. */
function gitlabLabeler({ request }) {
	return async (repo, number, labels) => void (await request("PUT", `/projects/${encodeURIComponent(repo)}/issues/${number}`, { add_labels: labels.join(",") }));
}

const LABEL_PAGES = 20;
/**
 * Forgejo takes a label's id, so each name is looked up: the repository's own labels, then its organisation's, and one that
 * neither has is made on the repository. A repository may hold two labels of one name; the oldest is the one its page shows.
 */
function forgejoLabeler({ request }) {
	const idsOf = async (path) => {
		const ids = new Map();
		// Until an empty page: an instance pages below what was asked for (as forgejo-host.mjs reads them).
		for (let page = 1; page <= LABEL_PAGES; page += 1) {
			const list = await request("GET", `${path}?limit=50&page=${page}`);
			if (!Array.isArray(list) || list.length === 0) break;
			for (const l of list) if (typeof l?.name === "string" && Number.isSafeInteger(l.id) && !(ids.get(l.name) <= l.id)) ids.set(l.name, l.id);
		}
		return ids;
	};
	return async (repo, number, labels) => {
		const [owner, name] = twoParts(repo);
		const own = await idsOf(`/repos/${owner}/${name}/labels`);
		// A person's own repository has no organisation, which answers 404.
		const shared = labels.every((l) => own.has(l)) ? new Map() : await idsOf(`/orgs/${owner}/labels`).catch((error) => { if (error?.status === 404) return new Map(); throw error; });
		const ids = [];
		for (const label of labels) {
			let id = own.get(label) ?? shared.get(label);
			if (id === undefined) id = (await request("POST", `/repos/${owner}/${name}/labels`, { name: label, color: "#1d76db", description: "starts a pi-dispatch automation" }))?.id;
			if (!Number.isSafeInteger(id)) throw new Error("the label has no id");
			ids.push(id);
		}
		await request("POST", `/repos/${owner}/${name}/issues/${number}/labels`, { labels: ids });
	};
}

/** Azure DevOps' labels are a work item's tags, one field, read first so a tag a rule of the project put on stays. */
function azureLabeler({ request }) {
	return async (repo, number, labels) => {
		const scope = azureScope(repo);
		if (scope === null) throw Object.assign(new Error("not an azure project/repository"), { notSent: true });
		const path = `/${scope.project}/_apis/wit/workitems/${number}`;
		const item = await request("GET", `${path}?fields=System.Tags&api-version=7.1`);
		const tags = String(item?.fields?.["System.Tags"] ?? "").split(";").map((t) => t.trim()).filter((t) => t !== "");
		await request("PATCH", `${path}?api-version=7.1`, [{ op: "add", path: "/fields/System.Tags", value: [...new Set([...tags, ...labels])].join("; ") }], { contentType: "application/json-patch+json" });
	};
}

/** Each forge's labeler: `(request) => label(repo, number, labels)`. Adding a label that is there changes nothing. */
export const ITEM_LABELERS = Object.freeze({ github: githubLabeler, forgejo: forgejoLabeler, gitlab: gitlabLabeler, azure: azureLabeler });

/** GitHub closes a pull request through its own route, and an issue as not planned: nobody finished it. */
function githubCloser({ request }) {
	return async (repo, { number, pullRequest }) => {
		const [owner, name] = String(repo).split("/");
		await request("PATCH /repos/{owner}/{repo}/pulls/{pull_number}", { owner, repo: name, pull_number: pullRequest, state: "closed" });
		await request("PATCH /repos/{owner}/{repo}/issues/{issue_number}", { owner, repo: name, issue_number: number, state: "closed", state_reason: "not_planned" });
	};
}

/** Forgejo closes either through its own route, and keeps no reason. */
function forgejoCloser({ request }) {
	return async (repo, { number, pullRequest }) => {
		const [owner, name] = twoParts(repo);
		await request("PATCH", `/repos/${owner}/${name}/pulls/${pullRequest}`, { state: "closed" });
		await request("PATCH", `/repos/${owner}/${name}/issues/${number}`, { state: "closed" });
	};
}

/** GitLab closes either by an event, and keeps no reason. */
function gitlabCloser({ request }) {
	return async (repo, { number, pullRequest }) => {
		const project = `/projects/${encodeURIComponent(repo)}`;
		await request("PUT", `${project}/merge_requests/${pullRequest}`, { state_event: "close" });
		await request("PUT", `${project}/issues/${number}`, { state_event: "close" });
	};
}

/**
 * What closes a task (issue #1568, task-end.mjs): `(request) => close(repo, { number, pullRequest })`, the pull request first, so that a
 * refusal of the second leaves an issue anyone still sees. The forges whose follow-ups are sent, since only their tasks are asked how
 * they end. Closing what is closed changes nothing. Written from the documented REST APIs; no lab here has closed one.
 */
export const ITEM_CLOSERS = Object.freeze({ github: githubCloser, forgejo: forgejoCloser, gitlab: gitlabCloser });
/** What the GitHub App's token must hold for it: the jobs' own permissions, less every other. */
export const CLOSE_GITHUB_PERMISSIONS = Object.freeze({ issues: "write", pull_requests: "write", metadata: "read" });

const GITHUB_BLOCKED_BY = "/repos/{owner}/{repo}/issues/{issue_number}/dependencies/blocked_by";
/**
 * GitHub's largest page. A goal's issue needs at most 7 others; one a person also blocked by more than a page's worth is read as
 * not holding the link, and its 422 stands: said, never a link called written that is not.
 */
const GITHUB_BLOCKERS_PAGE = 100;

/**
 * GitHub's "blocked by" link (issue #1310, a goal's tasks): `POST .../issues/{n}/dependencies/blocked_by` with the blocking
 * issue's own `id`, never its number, so one of another repository is named the same way. Measured on github.com on 2026-12-21
 * with the gh login's user token (`worker/test/fixtures/roadmap-lab/github-blocked-by.json`): a 201 whose body is the blocked
 * issue, within one repository, across two, and for a blocker that is closed already; no `X-GitHub-Api-Version` is needed (GitHub
 * selects 2022-11-28, which these routes carry no deprecation for). Answers `{ linked: true }`, with `already` for one that stood.
 * A goal asks it within one repository only, until the GitHub App's token is measured across two (`GITHUB_CROSS_REPO_LINK_MEASURED`).
 *
 * THE SAME LINK AGAIN IS A 422, and so is an issue blocked by itself: GitHub tells them apart only by an English message ("Target
 * issue has already been taken", "cannot be the same as the source issue"), with no code beside it. So a 422 is judged by what GitHub
 * holds, not by its words: the issue's own "blocked by" list is read once, and a link that names the blocker there stands. Anything
 * else, that list unread included, is the 422 thrown as it came, which the plan says (`unlinked`, with GitHub's status).
 */
function githubLinker({ request }) {
	return async (repo, number, blocker) => {
		const [owner, name] = String(repo).split("/");
		if (!Number.isSafeInteger(blocker?.id)) throw Object.assign(new Error("the issue that blocks it has no id"), { notSent: true });
		const at = { owner, repo: name, issue_number: number };
		try {
			await request(`POST ${GITHUB_BLOCKED_BY}`, { ...at, issue_id: blocker.id });
			return { linked: true };
		} catch (error) {
			if (error?.status !== 422) throw error;
			const list = await request(`GET ${GITHUB_BLOCKED_BY}`, { ...at, per_page: GITHUB_BLOCKERS_PAGE }).then((res) => res?.data, () => null);
			if (Array.isArray(list) && list.some((issue) => issue?.id === blocker.id)) return { linked: true, already: true };
			throw error;
		}
	};
}

/**
 * Forgejo's dependency (issue #1310): `POST .../issues/{index}/dependencies` names the issue that blocks it by its repository
 * and its number, so one of another repository of the same instance is named the same way. Measured on Forgejo 15 in a local
 * container (`worker/test/fixtures/goal-lab/forgejo.json`): a 201 on a repository whose dependencies are on, and on one whose
 * dependencies are off a refusal, which leaves the link to the issue's text.
 */
function forgejoLinker({ request }) {
	return async (repo, number, blocker) => {
		const [owner, name] = twoParts(repo);
		const [bOwner, bName] = String(blocker?.repo ?? "").split("/");
		if (!bOwner || !bName || !Number.isSafeInteger(blocker?.number)) throw Object.assign(new Error("the issue that blocks it is not named"), { notSent: true });
		await request("POST", `/repos/${owner}/${name}/issues/${number}/dependencies`, { owner: bOwner, repo: bName, index: blocker.number });
	};
}

/**
 * Each forge's "blocked by" link (issue #1310): `(request) => link(repo, number, blocker)`, `blocker` the issue that blocks it,
 * `{ repo, number, id? }` on the same forge. GitLab and Azure DevOps have none here: their links are not measured yet (#1661,
 * #1253), so what a task needs stands in its text there, as it does between two forges.
 */
export const ITEM_LINKERS = Object.freeze({ github: githubLinker, forgejo: forgejoLinker });
