/** Issue #1762: what the setup talk asks a machine to look at (setup-look.mjs). Every forge here is a function; nothing leaves this machine. */
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { SETUP_LOCK_FILE } from "../src/setup-lock.mjs";
import { runSetupLook, setupLook } from "../src/setup-look.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const KEY = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs1", format: "pem" });
/** A deployment with these lines in its `.env`, and a forge that answers `routes` by the start of a path. */
function world(lines, routes = {}) {
	const dir = tempDir("pd-look-"), asked = [];
	chmodSync(dir, 0o700);
	writeFileSync(join(dir, ".env"), `${lines.join("\n")}\n`, { mode: 0o600 });
	const fetchFn = async (url, init = {}) => {
		asked.push({ url, method: init.method ?? "GET", redirect: init.redirect, headers: init.headers });
		const at = Object.keys(routes).filter((k) => url.includes(k)).sort((a, b) => b.length - a.length)[0];
		const got = at === undefined ? 404 : typeof routes[at] === "function" ? routes[at](url) : routes[at];
		if (got === null) throw new TypeError("fetch failed");
		return typeof got === "number" ? new Response("{}", { status: got }) : Response.json(got);
	};
	return { dir, asked, look: (request, more = {}) => setupLook(request, { dir, env: {}, fetchFn, platform: "linux", now: () => 1_800_000_000_000, ...more }) };
}

test("the GitHub App's repositories, the one worked in last first, by a token of its installation", async () => {
	const w = world([], { "/access_tokens": { token: "ghs_x" }, "/installation/repositories": { repositories: [{ full_name: "acme/docs", pushed_at: "2026-12-01" }, { full_name: "acme/web", pushed_at: "2026-12-20" }, { full_name: "acme/old", archived: true }] } });
	writeFileSync(join(w.dir, "app.pem"), KEY, { mode: 0o600 });
	writeFileSync(join(w.dir, ".env"), `GITHUB_AUTH_SOURCE=app\nGITHUB_APP_ID=12\nGITHUB_APP_INSTALLATION_ID=34\nGITHUB_APP_PRIVATE_KEY_PATH=${join(w.dir, "app.pem")}\n`, { mode: 0o600 });
	assert.deepEqual(await w.look({ look: "repositories", forge: "github" }), { repositories: ["acme/web", "acme/docs"], more: 0, left: 0 });
	assert.equal(w.asked[0].method, "POST");
	assert.ok(w.asked.every((a) => a.redirect === "error" && a.url.startsWith("https://api.github.com/")));
	assert.equal(w.asked[1].headers.authorization, "Bearer ghs_x");
});

test("a GitLab, a Forgejo and an Azure DevOps by the address and token of this deployment", async () => {
	const gitlab = world(["GITLAB_URL=https://git.test/", "GITLAB_TOKEN=t1"], { "/api/v4/projects": [{ path_with_namespace: "acme/web" }, { path_with_namespace: "acme/team/deep" }] });
	assert.deepEqual(await gitlab.look({ look: "repositories", forge: "gitlab" }), { repositories: ["acme/web"], more: 0, left: 1 }, "a project in a subgroup is counted, not dropped without a word");
	assert.ok(gitlab.asked[0].url.startsWith("https://git.test/api/v4/projects?"));
	const forgejo = world(["FORGEJO_URL=http://127.0.0.1:3000", "FORGEJO_TOKEN=t2"], { "/user/repos": (url) => Array.from({ length: url.endsWith("page=1") ? 50 : 3 }, (_, i) => ({ full_name: `acme/r${url.slice(-1)}-${i}` })) });
	assert.equal((await forgejo.look({ look: "repositories", forge: "forgejo" })).repositories.length, 53);
	assert.equal(forgejo.asked[0].headers.authorization, "token t2");
	const azure = world(["AZURE_ORG_URL=https://dev.azure.test/acme", "AZURE_TOKEN=t3"], { "/_apis/git/repositories": { value: [{ name: "web", project: { name: "Shop" } }, { name: "gone", project: { name: "Shop" }, isDisabled: true }] } });
	assert.deepEqual((await azure.look({ look: "repositories", forge: "azure" })).repositories, ["Shop/web"]);
	assert.deepEqual(await azure.look({ look: "issues", forge: "azure", repo: "Shop/web" }), { issues: [], unlisted: true });
});

test("the newest open issues, no pull request among them, their titles on one line", async () => {
	const w = world(["GITHUB_AUTH_SOURCE=pat", "GITHUB_PAT=p"], { "/repos/acme/web/issues": [{ number: 41, title: "Export button\u202e does\nnothing" }, { number: 40, title: "A pull request", pull_request: {} }, { number: 38, title: "x".repeat(400) }, { number: 0, title: "no" }] });
	const got = await w.look({ look: "issues", forge: "github", repo: "acme/web" });
	assert.deepEqual(got.issues.map((i) => i.number), [41, 38]);
	assert.match(got.issues[0].title, /^Export button +does nothing$/);
	assert.equal(got.issues[1].title.length, 160);
	assert.doesNotMatch(got.issues[0].title, /[\n\u202e]/);
});

test("no credential, one the forge does not take, and a forge that does not answer are three answers", async () => {
	assert.deepEqual(await world([]).look({ look: "repositories", forge: "github" }), { refusal: "not-connected" });
	assert.deepEqual(await world(["GITLAB_URL=https://git.test"]).look({ look: "repositories", forge: "gitlab" }), { refusal: "not-connected" });
	const gitlab = ["GITLAB_URL=https://git.test", "GITLAB_TOKEN=t1"];
	assert.deepEqual(await world(gitlab, { "/projects": 401 }).look({ look: "repositories", forge: "gitlab" }), { refusal: "refused" });
	assert.deepEqual(await world(gitlab, { "/projects": null }).look({ look: "repositories", forge: "gitlab" }), { refusal: "unreachable" });
	assert.deepEqual(await world(gitlab, { "/projects": 500 }).look({ look: "repositories", forge: "gitlab" }), { refusal: "unreachable" });
});

test("a request can name no other host, path or field", async () => {
	const w = world(["GITLAB_URL=https://git.test", "GITLAB_TOKEN=t1"]);
	for (const bad of [null, {}, { look: "issues", forge: "gitlab", repo: "../.." }, { look: "issues", forge: "gitlab", repo: "a/b/c" }, { look: "repositories", forge: "gitlab", url: "https://evil.test" }, { look: "write", forge: "gitlab" }, { look: "repositories", forge: "svn" }]) assert.deepEqual(await w.look(bad), { refusal: "invalid-request" });
	assert.deepEqual(w.asked, []);
});

test("a folder is one with a commit in git, by its real path", async () => {
	const dir = tempDir("pd-look-f-"), run = (code) => ({ run: () => ({ status: code }) });
	const ask = (path, more) => setupLook({ look: "folder", path }, more);
	mkdirSync(join(dir, "site", ".git"), { recursive: true });
	writeFileSync(join(dir, "a-file"), "");
	assert.deepEqual(await ask(join(dir, "site"), run(0)), { folder: realpathSync(join(dir, "site")) });
	assert.deepEqual(await ask(join(dir, "site"), run(1)), { refusal: "no-commit" });
	assert.deepEqual([await ask("site"), await ask(join(dir, "gone")), await ask(join(dir, "a-file")), await ask(dir)].map((g) => g.refusal), ["not-absolute", "missing", "not-a-folder", "not-git"]);
});

test("on stdin and stdout it is one line of JSON, and the token is not in it", async () => {
	const w = world(["FORGEJO_URL=http://127.0.0.1:3000", "FORGEJO_TOKEN=secret-token-1"], { "/user/repos": [{ full_name: "acme/web" }] }), lines = [];
	const code = await runSetupLook({ input: Readable.from([JSON.stringify({ look: "repositories", forge: "forgejo" })]), out: (t) => lines.push(t), dir: w.dir, env: {}, platform: "linux", fetchFn: async () => Response.json([{ full_name: "acme/web" }]) });
	assert.equal(code, 0);
	assert.deepEqual(JSON.parse(lines.join("")).repositories, ["acme/web"]);
	assert.ok(!lines.join("").includes("secret-token-1"));
	assert.equal(await runSetupLook({ input: Readable.from(["x".repeat(5000)]), out: () => {} }), 2);
});

test("whether pi may start there is the worker's own answer, and one that is not known is not a yes or a no", async () => {
	const issue = [{ number: 1, title: "A typo" }];
	const at = async (forge, lines, routes) => { const w = world(lines, routes), got = await w.look({ look: "issues", forge, repo: "acme/web" }); assert.ok(w.asked.every((a) => a.redirect === "error")); return got.guarded; };
	const forgejo = (more) => at("forgejo", ["FORGEJO_URL=https://git.test", "FORGEJO_TOKEN=t"], { "/repos/acme/web/issues": issue, "/repos/acme/web": { default_branch: "main" }, ...more });
	const github = (more) => at("github", ["GITHUB_AUTH_SOURCE=pat", "GITHUB_PAT=p"], { "/repos/acme/web/issues": issue, "/repos/acme/web": { default_branch: "main" }, ...more });
	const gitlab = (more) => at("gitlab", ["GITLAB_URL=https://git.test", "GITLAB_TOKEN=t"], { "/projects/acme%2Fweb/issues": [{ iid: 1, title: "A typo" }], "/projects/acme%2Fweb": { default_branch: "main" }, ...more });
	assert.deepEqual([await forgejo({ "/repos/acme/web/branches/main": { protected: true } }), await forgejo({ "/repos/acme/web/branches/main": { protected: false } }), await forgejo({ "/repos/acme/web/branches/main": 500 })], [true, false, null]);
	assert.deepEqual([await github({ "/repos/acme/web/branches/main": { protected: true, protection: { enabled: true } } }), await github({ "/repos/acme/web/branches/main": { protected: false } }), await github({ "/repos/acme/web/branches/main": 403 })], [true, false, null]);
	assert.deepEqual([await gitlab({ "/projects/acme%2Fweb/protected_branches": [{ name: "main" }] }), await gitlab({ "/projects/acme%2Fweb/protected_branches": [] }), await gitlab({ "/projects/acme%2Fweb/protected_branches": 500 })], [true, false, null]);
});

test("an App that was made and never told where it was installed: said with its name, and read and kept on a press", async () => {
	const lines = (w, more = "") => { writeFileSync(join(w.dir, "app.pem"), KEY, { mode: 0o600 }); writeFileSync(join(w.dir, ".env"), `GITHUB_AUTH_SOURCE=app\nGITHUB_APP_ID=12\nGITHUB_APP_PRIVATE_KEY_PATH=${join(w.dir, "app.pem")}\n${more}`, { mode: 0o600 }); return w; };
	const envOf = (w) => readFileSync(join(w.dir, ".env"), "utf8");
	const routes = { "/app": { slug: "pi-mini1" }, "/app/installations": [{ id: 34 }], "/app/installations/34/access_tokens": { token: "ghs_x" }, "/installation/repositories": { repositories: [{ full_name: "acme/web" }] } };
	const w = lines(world([], routes)), before = envOf(w);
	assert.deepEqual(await w.look({ look: "repositories", forge: "github" }), { refusal: "no-installation", app: "pi-mini1" });
	assert.equal(envOf(w), before, "a look writes nothing");
	assert.deepEqual(await w.look({ look: "installation", forge: "github" }), { installed: false });
	assert.equal(envOf(w), before, "asked alone, it says that there is one");
	writeFileSync(join(w.dir, SETUP_LOCK_FILE), `${process.pid}:${"a".repeat(32)}`, { mode: 0o600 });
	assert.deepEqual(await w.look({ look: "installation", forge: "github", write: true }), { refusal: "unwritten" }, "not beside another change of this machine");
	rmSync(join(w.dir, SETUP_LOCK_FILE));
	assert.deepEqual(await w.look({ look: "installation", forge: "github", write: true }), { installed: true });
	assert.match(envOf(w), /^GITHUB_APP_INSTALLATION_ID=34$/m);
	assert.deepEqual((await w.look({ look: "repositories", forge: "github" })).repositories, ["acme/web"]);
	for (const [list, reason] of [[[], "not-installed"], [[{ id: 1 }, { id: 2 }], "installations-many"], [null, "unreachable"]]) {
		const v = lines(world([], { ...routes, "/app/installations": list })), was = envOf(v);
		assert.equal((await v.look({ look: "installation", forge: "github", write: true })).refusal, reason);
		assert.equal(envOf(v), was, reason);
	}
	const set = lines(world([], routes), "GITHUB_APP_INSTALLATION_ID=7\n");
	await set.look({ look: "installation", forge: "github", write: true });
	assert.match(envOf(set), /^GITHUB_APP_INSTALLATION_ID=7$/m, "one that is set stays");
	for (const bad of [{ look: "installation", forge: "gitlab" }, { look: "repositories", forge: "github", write: true }, { look: "installation", forge: "github", write: "yes" }]) assert.deepEqual(await w.look(bad), { refusal: "invalid-request" });
});
