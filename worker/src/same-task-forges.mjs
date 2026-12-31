/**
 * What each forge finds for the words of a task a person is writing (issue #1698, `DES-SAME-TASK`): its own issue search, open and closed, asked with this
 * host's credential, and for the few that look the same what became of each. `(request) => { find(repo, asked), tell(repo, number) }`: `find` answers
 * `[{ number, title, body, state, at, by?, pr?, change?, why? }]`, `state` a word of `SAME_STATES`, and `tell` what a list does not say of a closed one, or null where
 * the list said it all. Both throw as the forge's request does. `left(remaining, resetAt)` is told what GitHub says is left of its budget, which no other answer of ours says.
 *
 * Measured on 31 December 2026 (`worker/test/fixtures/same-task-lab/`):
 *   - GITHUB takes loose words with OR in its newer issue search, the best first, in one question that brings how each closed as well: who, by which pull
 *     request, and the comment beside it. It is counted with GitHub's GraphQL budget, one point each, and not with the 30 searches a minute.
 *   - GITLAB wants every word of a search in one issue, so each word is a question of its own. It keeps no reason why one was closed.
 *   - FORGEJO's two search engines differ: one takes any of the words, the other the sentence as it stands. One word a question is the same in both.
 * AZURE DEVOPS is not measured (#1253), so it is asked nothing.
 */
import { SAME_TASKS_FOUND } from "./same-task.mjs";

/** The most words GitLab and Forgejo are asked, a question each. */
export const SAME_WORD_QUESTIONS = 3;

const msOf = (v) => { const at = typeof v === "string" ? Date.parse(v) : NaN; return Number.isFinite(at) ? at : null; };
const list = (v) => (Array.isArray(v) ? v : []);

/** One question for all of them. `ISSUE_ADVANCED` is the search that knows OR; every word is a word of letters and digits, and a file's name is quoted. */
export const SAME_QUERY = `query($q: String!, $first: Int!) {
  rateLimit { remaining resetAt }
  search(query: $q, type: ISSUE_ADVANCED, first: $first) {
    nodes { ... on Issue {
      number title body state stateReason createdAt closedAt
      timelineItems(last: 1, itemTypes: [CLOSED_EVENT]) { nodes { ... on ClosedEvent { actor { login } closer { ... on PullRequest { number title merged repository { nameWithOwner } } } } } }
      closedByPullRequestsReferences(first: 3, includeClosedPrs: true) { nodes { number title merged repository { nameWithOwner } } }
      comments(last: 5) { nodes { author { login } createdAt bodyText } }
    } }
  }
}`;
/**
 * A pull request's number goes by its repository, and another one's may have closed the issue: then it is fixed, and no number is said, since it would name another.
 * `change` is its title, what was done about it in one line, which It came back shows a person.
 */
const fixedBy = (repo, of, { number, iid = number, title }) => ({ state: "fixed", ...(typeof of === "string" && of.toLowerCase() === repo.toLowerCase() && Number.isSafeInteger(iid) && { pr: iid, ...(typeof title === "string" && { change: title }) }) });
/** How far from the close a comment of the one who closed it still says why. */
const WHY_NEAR_MS = 10 * 60_000;

function githubSame({ request, left = async () => {} }) {
	return {
		async find(repo, { files, words }) {
			const any = [...files.map((f) => `"${f.replace(/["\\]/g, "")}"`), ...words].slice(0, 6);
			const res = await request("POST /graphql", { query: SAME_QUERY, variables: { q: `repo:${repo} is:issue in:title,body (${any.join(" OR ")})`, first: SAME_TASKS_FOUND } });
			const { remaining, resetAt } = res?.data?.data?.rateLimit ?? {};
			if (Number.isSafeInteger(remaining)) await left(remaining, msOf(resetAt));
			const nodes = res?.data?.data?.search?.nodes;
			// GraphQL answers 200 with its errors beside the data: no list is no answer, never an empty one.
			if (!Array.isArray(nodes)) throw Object.assign(new Error("GitHub's search gave no list"), { code: "no-list" });
			return nodes.filter((n) => Number.isSafeInteger(n?.number)).map((n) => {
				const base = { number: n.number, title: n.title, body: n.body ?? "" };
				if (n.state === "OPEN") return { ...base, state: "open", at: msOf(n.createdAt) };
				const closed = list(n.timelineItems?.nodes)[0];
				const by = closed?.actor?.login ?? null;
				const at = msOf(n.closedAt);
				const pr = closed?.closer?.merged === true ? closed.closer : list(n.closedByPullRequestsReferences?.nodes).find((p) => p?.merged === true) ?? null;
				if (["NOT_PLANNED", "DUPLICATE"].includes(n.stateReason)) {
					const why = list(n.comments?.nodes).filter((c) => c?.author?.login === by && by !== null && Math.abs((msOf(c.createdAt) ?? 0) - (at ?? 0)) <= WHY_NEAR_MS).at(-1)?.bodyText ?? null;
					return { ...base, state: "not-planned", at, by, ...(why !== null && { why }) };
				}
				return { ...base, at, by, ...(pr === null ? { state: "closed" } : fixedBy(repo, pr.repository?.nameWithOwner, pr)) };
			});
		},
		tell: async () => null,
	};
}

/** What a list of issues says of each, on the two forges that are asked one word at a time: one closed is `closed` until `tell` says how. */
const listed = (n, number, body) => ({ number, title: n?.title, body: body ?? "", state: n?.state === "closed" ? "closed" : "open", at: msOf(n?.state === "closed" ? n.closed_at : n?.created_at) });
/** Each of the strongest words asked on its own, a file's name before them, and every issue once. */
async function wordByWord({ files, words }, ask) {
	const found = new Map();
	for (const rows of await Promise.all([...files, ...words].slice(0, SAME_WORD_QUESTIONS).map(ask))) for (const row of rows) if (Number.isSafeInteger(row.number) && !found.has(row.number)) found.set(row.number, row);
	return [...found.values()];
}

function gitlabSame({ request }) {
	const at = (repo) => `/projects/${encodeURIComponent(repo)}/issues`;
	return {
		find: (repo, asked) => wordByWord(asked, async (word) => list(await request("GET", `${at(repo)}?${new URLSearchParams({ search: word, in: "title,description", state: "all", per_page: String(SAME_TASKS_FOUND) })}`))
			.map((n) => ({ ...listed(n, n?.iid, n?.description), ...(typeof n?.closed_by?.username === "string" && { by: n.closed_by.username }) }))),
		async tell(repo, number) {
			const merged = list(await request("GET", `${at(repo)}/${number}/closed_by?per_page=20`)).filter((m) => m?.state === "merged" && Number.isSafeInteger(m.iid)).at(-1);
			return merged === undefined ? null : fixedBy(repo, merged.references?.full?.split("!")[0], { iid: merged.iid, title: merged.title });
		},
	};
}

/** As many of an issue's events as Forgejo gives in one answer. */
const LAST_EVENTS = "?limit=50";

function forgejoSame({ request }) {
	const at = (repo) => `/repos/${String(repo).split("/").map(encodeURIComponent).join("/")}/issues`;
	return {
		find: (repo, asked) => wordByWord(asked, async (word) => list(await request("GET", `${at(repo)}?${new URLSearchParams({ type: "issues", state: "all", q: word, limit: String(SAME_TASKS_FOUND) })}`)).map((n) => listed(n, n?.number, n?.body))),
		async tell(repo, number) {
			const events = list(await request("GET", `${at(repo)}/${number}/timeline${LAST_EVENTS}`));
			const by = events.filter((e) => e?.type === "close").at(-1)?.user?.login ?? null;
			const pr = events.filter((e) => e?.type === "pull_ref" && e.ref_action === "closes" && e.ref_issue?.pull_request?.merged === true).at(-1)?.ref_issue ?? null;
			// Its own address says which repository it is of, wherever this Forgejo stands.
			return { ...(by !== null && { by }), ...(pr !== null && fixedBy(repo, /([^/]+\/[^/]+)\/pulls\/[0-9]+$/.exec(pr.html_url ?? "")?.[1], pr)) };
		},
	};
}

/** Each forge's, one a kind of `SAME_FORGES`. */
export const SAME_SEARCHERS = Object.freeze({ github: githubSame, gitlab: gitlabSame, forgejo: forgejoSame });
