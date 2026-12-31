/**
 * A project's open items on Azure DevOps, for a roadmap (issue #1254, `INT-ROADMAP-ITEMS`). A work item belongs to the
 * Azure project, not to a repository, so a member `azure:proj/repo` reads its project's open work items (a WIQL query,
 * then the items with their relations, at most 200 a call) and its repository's active pull requests. Every work item
 * of one project is referenced by the project (`azure:proj#77`), so two repositories of one project keep each item once.
 *
 * A work item's links are its relations: `System.LinkTypes.Dependency-Reverse` (a predecessor: it is blocked by that
 * one), `-Forward` (a successor: it blocks that one), `System.LinkTypes.Hierarchy-Reverse` (its parent) and `-Forward`
 * (its children); the other end is the number at the end of the relation's url. A work item is open while its state is
 * none of the closed ones the query names. A relation's url names no project, so a link to another project's work item is
 * named by this one's; a pull request's change time is its creation, which is all the list says.
 *
 * Fields as Azure DevOps' REST API (7.1) documents them, faked in the tests and not yet measured against a live
 * organisation (a lab is a follow-up). Reads only.
 */
import { createHash } from "node:crypto";
import { closesOfBranch, ROADMAP_DONE_DAYS, ROADMAP_DONE_MAX, openedBy } from "./roadmap-items.mjs";
import { azureScope } from "./merge-gate-azure-reads.mjs";

const API = "7.1";
/** The most work item ids one read asks the items of, in one call (Azure's own limit is 200). */
export const AZURE_ITEMS_BATCH = 200;
/** The work item states a roadmap counts as closed. */
export const AZURE_CLOSED_STATES = Object.freeze(["Closed", "Done", "Removed", "Resolved", "Completed"]);

const withVersion = (path) => `${path}${path.includes("?") ? "&" : "?"}api-version=${API}`;
/** A work item's tags, which are one text here, as a list. */
const tagsOf = (fields) => String(fields["System.Tags"] ?? "").split(";").map((tag) => tag.trim()).filter((tag) => tag !== "");
const otherEnd = (url) => Number(/\/workItems\/(\d+)$/i.exec(String(url ?? ""))?.[1]);

/**
 * A reader for `readRoadmapItems`: `request` is a `makeAzureRequest` request with a PAT that may read the project. The
 * read's `context` remembers each Azure project whose work items a member already read, so a second repository of the
 * same project reads its pull requests alone and its budget is not spent on the same work items again.
 */
export function azureRoadmapReader({ request }) {
	return async function read(repo, { limit, context = { azureProjects: new Set() } }) {
		const scope = azureScope(repo);
		if (scope === null) throw Object.assign(new Error("not an azure project/repository"), { status: 404 });
		const projectName = decodeURIComponent(scope.project);
		const items = [];
		let cut = false;
		const key = projectName.toLowerCase();
		if (!context.azureProjects.has(key)) {
			context.azureProjects.add(key);
			// Asked for one more than it keeps, to tell a cut.
			const top = Math.max(1, limit);
			const states = AZURE_CLOSED_STATES.map((st) => `'${st}'`).join(", ");
			const wiql = await request("POST", withVersion(`/${scope.project}/_apis/wit/wiql?$top=${top + 1}`), { query: `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.State] NOT IN (${states}) ORDER BY [System.ChangedDate] DESC` });
			if (!Array.isArray(wiql?.workItems)) throw Object.assign(new Error("azure answered no work items"), { status: null });
			const ids = wiql.workItems.map((w) => Number(w?.id)).filter((id) => Number.isSafeInteger(id) && id > 0).slice(0, limit);
			if (wiql.workItems.length > ids.length) cut = true;
			for (let i = 0; i < ids.length; i += AZURE_ITEMS_BATCH) {
				// errorPolicy=omit: an item deleted between the query and this read is left out, not a refused batch.
				const got = await request("GET", withVersion(`/${scope.project}/_apis/wit/workitems?ids=${ids.slice(i, i + AZURE_ITEMS_BATCH).join(",")}&$expand=relations&errorPolicy=omit`));
				for (const w of Array.isArray(got?.value) ? got.value : []) {
					if (w === null || typeof w !== "object") continue;
					const f = w.fields ?? {};
					const rel = (name) => (Array.isArray(w.relations) ? w.relations : []).filter((r) => r?.rel === name).map((r) => ({ path: projectName, number: otherEnd(r.url) }));
					const parent = rel("System.LinkTypes.Hierarchy-Reverse")[0] ?? null;
					items.push({ kind: "issue", path: projectName, number: w.id, title: f["System.Title"], updatedAt: f["System.ChangedDate"], draft: false, author: f["System.CreatedBy"]?.uniqueName ?? null, labels: tagsOf(f), blockedBy: rel("System.LinkTypes.Dependency-Reverse"), blocks: rel("System.LinkTypes.Dependency-Forward"), parent, children: rel("System.LinkTypes.Hierarchy-Forward") });
				}
			}
		}
		const left = Math.max(0, limit - items.length);
		const prs = await request("GET", withVersion(`/${scope.project}/_apis/git/repositories/${scope.repository}/pullrequests?searchCriteria.status=active&$top=${left + 1}`));
		if (!Array.isArray(prs?.value)) throw Object.assign(new Error("azure answered no pull requests"), { status: null });
		for (const pr of prs.value.slice(0, left)) items.push({ kind: "pr", closes: closesOfBranch(pr?.sourceRefName, scope.project), number: pr?.pullRequestId, title: pr?.title, updatedAt: pr?.creationDate, draft: pr?.isDraft === true, author: pr?.createdBy?.uniqueName ?? null });
		return { items, cut: cut || prs.value.length > left || typeof prs.continuationToken === "string" };
	};
}

/**
 * What was done (`ROADMAP_DONE_DAYS`): the project's work items in one of the closed states and changed in the window
 * (WIQL's `@today - 14`), read once a read by its first member as the open ones are, and the repository's pull requests
 * completed (merged) and abandoned since the window opened (`searchCriteria.queryTimeRangeType=closed` with `minTime`:
 * the list holds the window alone, whatever order Azure answers it in, so one past the bound is a real cut), one batch
 * of at most `ROADMAP_DONE_MAX` each. A work item's close time is its
 * `Microsoft.VSTS.Common.ClosedDate`, else its state's change; one Removed was not planned, any other closed state is
 * done. Fields as Azure DevOps' REST API (7.1) documents them, faked in the tests.
 */
export function azureRoadmapDoneReader({ request }) {
	return async function readDone(repo, { since = 0, limit, context = { azureProjects: new Set() } }) {
		const scope = azureScope(repo);
		if (scope === null) throw Object.assign(new Error("not an azure project/repository"), { status: 404 });
		const projectName = decodeURIComponent(scope.project);
		const top = Math.max(1, Math.min(ROADMAP_DONE_MAX, limit));
		const items = [];
		let cut = false;
		const key = projectName.toLowerCase();
		if (!context.azureProjects.has(key)) {
			context.azureProjects.add(key);
			const states = AZURE_CLOSED_STATES.map((st) => `'${st}'`).join(", ");
			const wiql = await request("POST", withVersion(`/${scope.project}/_apis/wit/wiql?$top=${top + 1}`), { query: `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.State] IN (${states}) AND [System.ChangedDate] >= @today - ${ROADMAP_DONE_DAYS} ORDER BY [System.ChangedDate] DESC` });
			if (!Array.isArray(wiql?.workItems)) throw Object.assign(new Error("azure answered no work items"), { status: null });
			const ids = wiql.workItems.map((w) => Number(w?.id)).filter((id) => Number.isSafeInteger(id) && id > 0).slice(0, top);
			if (wiql.workItems.length > ids.length) cut = true;
			if (ids.length > 0) {
				const fields = ["System.State", "System.CreatedDate", "System.ChangedDate", "Microsoft.VSTS.Common.ClosedDate", "Microsoft.VSTS.Common.StateChangeDate"].join(",");
				const got = await request("GET", withVersion(`/${scope.project}/_apis/wit/workitems?ids=${ids.join(",")}&fields=${fields}&errorPolicy=omit`));
				for (const w of Array.isArray(got?.value) ? got.value : []) {
					if (w === null || typeof w !== "object") continue;
					const f = w.fields ?? {};
					items.push({ kind: "issue", path: projectName, number: w.id, createdAt: f["System.CreatedDate"], closedAt: f["Microsoft.VSTS.Common.ClosedDate"] ?? f["Microsoft.VSTS.Common.StateChangeDate"] ?? f["System.ChangedDate"], reason: f["System.State"] === "Removed" ? "not-planned" : "completed" });
				}
			}
		}
		for (const [status, reason] of [["completed", "merged"], ["abandoned", "not-planned"]]) {
			// Closed in the window alone: a batch of a repository's whole history would hold the oldest or the newest by
			// creation (Azure's order), a pull request opened long ago and merged this week past it.
			const window = `&searchCriteria.queryTimeRangeType=closed&searchCriteria.minTime=${encodeURIComponent(new Date(since).toISOString())}`;
			const prs = await request("GET", withVersion(`/${scope.project}/_apis/git/repositories/${scope.repository}/pullrequests?searchCriteria.status=${status}${window}&$top=${top + 1}`));
			if (!Array.isArray(prs?.value)) throw Object.assign(new Error("azure answered no pull requests"), { status: null });
			// One more than the bound, asked to tell it: every one is in the window, so that is a real cut.
			if (prs.value.length > top) cut = true;
			for (const pr of prs.value.slice(0, top)) items.push({ kind: "pr", number: pr?.pullRequestId, createdAt: pr?.creationDate, closedAt: pr?.closedDate, reason });
		}
		return { items, cut };
	};
}

/**
 * ONE ITEM (issue #1294): a work item (`/wit/workitems/{id}?$expand=relations`, open while its `System.State` is none of
 * `AZURE_CLOSED_STATES`, its relations read as the list reads them) or a pull request (`/git/repositories/{repo}/
 * pullrequests/{id}`, open while `active`), read alone; nothing of its text is kept. A 404 is `{ missing: true }`. Fields
 * as Azure DevOps' REST API (7.1) documents them, faked in the tests: no lab has measured them yet.
 */
export function azureRoadmapItemReader({ request }) {
	return async function readOne(repo, { number, pull }) {
		const scope = azureScope(repo);
		if (scope === null) throw Object.assign(new Error("not an azure project/repository"), { status: 404 });
		const projectName = decodeURIComponent(scope.project);
		const read = async (path) => {
			try {
				return await request("GET", withVersion(path));
			} catch (error) {
				if (error?.status === 404) return null;
				throw error;
			}
		};
		if (pull) {
			const pr = await read(`/${scope.project}/_apis/git/repositories/${scope.repository}/pullrequests/${Number(number)}`);
			if (pr === null) return { missing: true };
			if (pr.status !== "active") return { closed: true };
			return { item: { kind: "pr", number: pr.pullRequestId, updatedAt: pr.creationDate, draft: pr.isDraft === true, closes: closesOfBranch(pr.sourceRefName, scope.project) } };
		}
		const w = await read(`/${scope.project}/_apis/wit/workitems/${Number(number)}?$expand=relations`);
		if (w === null) return { missing: true };
		const f = w.fields ?? {};
		if (AZURE_CLOSED_STATES.includes(f["System.State"])) return { closed: true };
		const rel = (name) => (Array.isArray(w.relations) ? w.relations : []).filter((r) => r?.rel === name).map((r) => ({ path: projectName, number: otherEnd(r.url) }));
		return { item: { kind: "issue", path: projectName, number: w.id, updatedAt: f["System.ChangedDate"], draft: false, blockedBy: rel("System.LinkTypes.Dependency-Reverse"), blocks: rel("System.LinkTypes.Dependency-Forward"), parent: rel("System.LinkTypes.Hierarchy-Reverse")[0] ?? null, children: rel("System.LinkTypes.Hierarchy-Forward") } };
	};
}

/**
 * An account of Azure DevOps as its work item events name it, which is by its address alone (`"Name <address>"`, with no id
 * anywhere): the receiver's own digest of it (`stableActorId`, receiver/src/filter-azure.mjs, held to this one by a test), so a
 * label event of ours is told from another's and no address is kept. `uniqueName`, which the REST API (7.1) documents in the
 * answer to a create, is that address. Undefined for what is none, an account with no address say: nothing is then said to be ours.
 */
export const azureActorId = (uniqueName) => (typeof uniqueName === "string" && /^[^\s<>@]+@[^\s<>@]+$/.test(uniqueName.trim()) ? `azid-${createHash("sha256").update(uniqueName.trim().toLowerCase()).digest("hex").slice(0, 16)}` : undefined);

/** The work item type a new item is: `Task` is in every process Azure DevOps ships (Basic, Agile, Scrum, CMMI), where `Issue` and `User Story` are not. */
export const AZURE_TASK_TYPE = "Task";

/** A person's text as a work item's description, which is HTML: every character of theirs shows as they typed it. */
/** A person's text as Azure DevOps shows it in a field or a comment, which it reads as HTML: every character of it as it was typed. */
export const asHtml = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/\n/g, "<br>");

/**
 * MAKE ONE (issue #1358): a new `Task` work item in the member's Azure project, `POST /{project}/_apis/wit/workitems/$Task`
 * with a JSON Patch document of the person's title and description, with the jobs' own PAT (Work Items, read and write).
 * Answers `{ number, actor }`, the work item's id and the account that opened it (`azureActorId`); a refusal throws with the HTTP
 * `status`, and a timeout or a body that is no answer throws with none, which nobody asks again.
 *
 * NOT TESTED: written from the REST API (7.1) as Azure DevOps documents it, faked in the tests; no lab has met it (#1253).
 * `bypassRules` is never sent, so a rule of the project's process that refuses the item refuses it here too.
 */
export function azureRoadmapMaker({ request }) {
	return async function make(repo, { title, body = null }) {
		const scope = azureScope(repo);
		if (scope === null) throw Object.assign(new Error("not an azure project/repository"), { notSent: true });
		const fields = [{ op: "add", path: "/fields/System.Title", value: title }, ...(typeof body === "string" && body !== "" ? [{ op: "add", path: "/fields/System.Description", value: asHtml(body) }] : [])];
		const got = await request("POST", withVersion(`/${scope.project}/_apis/wit/workitems/$${AZURE_TASK_TYPE}`), fields, { contentType: "application/json-patch+json" });
		return { number: got?.id, ...openedBy(azureActorId(got?.fields?.["System.CreatedBy"]?.uniqueName)) };
	};
}
