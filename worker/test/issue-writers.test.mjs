import assert from "node:assert/strict";
import { test } from "node:test";
import { issueWritersOf, makeIssueWriters, writersRepo } from "../src/issue-writers.mjs";

// Issue #1876: who may write an issue in a repository, asked of its forge for the preview of Any site.

/** A forge that answers `data`, GitHub's in an envelope, and what was asked of it. */
const forge = (kind, data) => {
	const asked = [];
	return { asked, requestFor: async () => async (...args) => { asked.push(args); return kind === "github" ? { data } : data; } };
};
const who = (named, f, boundMs = 1_000) => issueWritersOf(named, { requestFor: f.requestFor, boundMs });

test("each forge's own word for who sees a repository is read, and a word that is not known is never \"members\"", async () => {
	for (const [named, data, want] of [
		["github:acme/web", { private: false }, "anyone"], ["github:acme/web", { private: true, visibility: "internal" }, "accounts"], ["github:acme/web", { private: true, visibility: "private" }, "members"], ["github:acme/web", {}, "unread"],
		["gitlab:acme/team/web", { visibility: "public" }, "anyone"], ["gitlab:acme/team/web", { visibility: "internal" }, "accounts"], ["gitlab:acme/team/web", { visibility: "private" }, "members"], ["gitlab:acme/team/web", { visibility: "secret" }, "unread"], ["gitlab:acme/team/web", null, "unread"],
		["forgejo:acme/web", { private: false }, "anyone"], ["forgejo:acme/web", { private: false, internal: true }, "accounts"], ["forgejo:acme/web", { private: true }, "members"], ["forgejo:acme/web", {}, "unread"],
	]) assert.equal(await who(named, forge(named.slice(0, named.indexOf(":")), data)), want, `${named} ${JSON.stringify(data)}`);
});

test("it is one read of the repository and never a write, and Azure DevOps, where only members write, is asked nothing", async () => {
	const github = forge("github", { private: false }), gitlab = forge("gitlab", { visibility: "public" }), azure = forge("azure", null);
	await who("github:acme/web", github);
	await who("gitlab:acme/team/web", gitlab);
	assert.deepEqual(github.asked, [["GET /repos/{owner}/{repo}", { owner: "acme", repo: "web" }]]);
	assert.deepEqual(gitlab.asked, [["GET", "/projects/acme%2Fteam%2Fweb"]]);
	assert.equal(await who("azure:acme/p/r", azure), "members");
	assert.equal(azure.asked.length, 0);
});

test("a forge that refuses, or does not answer in time, is unread and holds nobody else up", async () => {
	const fails = { requestFor: async () => { throw new Error("no token"); } }, hangs = { requestFor: async () => () => new Promise(() => {}) };
	// The bound holds no process open by itself, and neither does a forge that never answers.
	const open = setInterval(() => {}, 5);
	assert.equal(await who("github:acme/web", fails), "unread");
	assert.equal(await who("github:acme/web", hangs, 20), "unread");
	const op = makeIssueWriters({ host: "mini1", boundMs: 20, requestFor: async (kind) => (kind === "gitlab" ? async () => ({ visibility: "private" }) : () => new Promise(() => {})) });
	const got = await op.plan({ repos: ["github:acme/web", "gitlab:acme/api"] });
	assert.deepEqual([got.state, got.plan.rows], ["planned", [{ repo: "github:acme/web", who: "unread" }, { repo: "gitlab:acme/api", who: "members" }]]);
	clearInterval(open);
	assert.deepEqual(await op.apply(), { state: "refused", reason: "unsupported" }, "there is nothing to apply");
});

test("only a repository of a forge is a name to ask for", () => {
	for (const ok of ["github:acme/web", "gitlab:acme/team/sub/web", "azure:acme/My Project/web", "forgejo:acme/web.js"]) assert.equal(writersRepo(ok), true, ok);
	for (const bad of ["local:/srv/site", "github:acme", "github:acme/../web", "github:acme/..", "github:acme/web?x=1", "github:acme/web\n", "", null, `github:acme/${"a".repeat(400)}`]) assert.equal(writersRepo(bad), false, String(bad));
});
