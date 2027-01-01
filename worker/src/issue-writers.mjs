/**
 * Who may write an issue in a repository (issue #1876, INT-HOST-REQUESTS `issue-writers`): asked for the preview of Any site, which says whose
 * words the jobs of a project read before it lets them reach every public site. The console holds no forge credential, so a machine's
 * worker reads it: one read of the repository itself, and no write.
 *
 *   anyone     it is public: whoever has an account there writes an issue, a comment or a change, and pi reads it
 *   accounts   GitLab's "internal" and a Forgejo owner that only its signed-in users see: every account of that server
 *   members    it is private: who was let in
 *   unread     the forge did not say. Never read as "members"
 *
 * Azure DevOps lets only members write, in a public project too, so it is asked nothing.
 */
import { createHash } from "node:crypto";

export const ISSUE_WRITERS = Object.freeze(["anyone", "accounts", "members", "unread"]);
export const ISSUE_WRITERS_MAX = 16;
const REPO_RE = /^(?:github|gitlab|forgejo|azure):[A-Za-z0-9._~ -]{1,100}(?:\/[A-Za-z0-9._~ -]{1,100}){1,8}$/;
/** A repository as a project's members name it, `github:acme/web`. */
export const writersRepo = (v) => typeof v === "string" && v.length <= 400 && REPO_RE.test(v) && !/\/\.{1,2}(?:\/|$)/.test(v.replace(":", "/"));
const encoded = (repo) => repo.split("/").map(encodeURIComponent).join("/");

const READS = Object.freeze({
	github: async (request, repo) => {
		const [owner, name] = repo.split("/");
		const data = (await request("GET /repos/{owner}/{repo}", { owner, repo: name })).data;
		return data?.visibility === "internal" ? "accounts" : data?.private === true ? "members" : data?.private === false ? "anyone" : "unread";
	},
	forgejo: async (request, repo) => {
		const data = await request("GET", `/repos/${encoded(repo)}`);
		return data?.private === true ? "members" : data?.private !== false ? "unread" : data.internal === true ? "accounts" : "anyone";
	},
	gitlab: async (request, repo) => ({ public: "anyone", internal: "accounts", private: "members" })[(await request("GET", `/projects/${encodeURIComponent(repo)}`))?.visibility] ?? "unread",
	azure: async () => "members",
});

const late = (ms) => new Promise((resolve) => { setTimeout(resolve, ms, "unread").unref?.(); });
/** One repository's answer, within `boundMs`. Never throws: what was not read is "unread". */
export async function issueWritersOf(named, { requestFor, boundMs }) {
	const at = named.indexOf(":"), kind = named.slice(0, at), repo = named.slice(at + 1);
	const read = async () => READS[kind](kind === "azure" ? null : await requestFor(kind, repo), repo);
	return Promise.race([read().catch(() => "unread"), late(boundMs)]);
}

/** The machine's half: the plan is the answer, and there is nothing to apply. */
export function makeIssueWriters({ host, requestFor, boundMs = 7_000 }) {
	return {
		async plan({ repos }) {
			const who = await Promise.all(repos.map((repo) => issueWritersOf(repo, { requestFor, boundMs })));
			const rows = repos.map((repo, i) => ({ repo, who: who[i] }));
			return { state: "planned", reason: "ready", digest: createHash("sha256").update(JSON.stringify({ op: "issue-writers", host, rows })).digest("hex"), plan: { rows } };
		},
		apply: async () => ({ state: "refused", reason: "unsupported" }),
	};
}
