/**
 * `pi-dispatch setup look` (issue #1762, `REQ-BROWSER-FIRST-RUN-SETUP`): what the setup talk asks a machine to look at for it. Four reads:
 * which repositories pi may open on a forge, the newest open issues of one, whether a folder can be worked in, and which logins
 * this machine has, which its worker publishes only once it runs.
 *
 * It is a child of the console, and it alone holds the forge's token: it reads the `.env` of its own deployment as the worker's service does
 * (`deploymentServiceEnv`), and what it prints is names and titles. One JSON request on stdin, one line of JSON out. No request names a host,
 * a key or a path of the credentials, and no redirect is followed, so a token goes to the forge this machine is connected to and nowhere else.
 */
import { spawnSync } from "node:child_process";
import * as nodeFs from "node:fs";
import { isAbsolute, join } from "node:path";
import { GIT_READ_FLAGS, gitFolderEnv, gitReadLimits } from "./git-hardening.mjs";
import { mintAppJwt } from "./github-app-setup.mjs";
import { loadGitHubAuth } from "./config.mjs";
import { updateEnvFile } from "./env-file.mjs";
import { FORGE_KEYS } from "./forge-connect.mjs";
import { acquireSetupLock } from "./setup-lock.mjs";
import { loginsHere } from "./setup-login.mjs";
import { deploymentServiceEnv } from "./service-env.mjs";

export const SETUP_LOOK_MAX = Object.freeze({ repositories: 100, issues: 5, title: 160, input: 4096 });
/** What a look can say no with. `not-connected`: no credential here; `refused`: the forge does not take it; `no-commit`: git, and nothing in it yet. */
export const SETUP_LOOK_REASONS = Object.freeze(["invalid-request", "not-connected", "refused", "unreachable", "not-absolute", "missing", "not-a-folder", "not-git", "no-commit", "logins-unread", "no-installation", "not-installed", "installations-many", "unwritten"]);
const GITHUB_KEYS = ["GITHUB_AUTH_SOURCE", "GITHUB_PAT_VAR", "GITHUB_PAT", "GITHUB_APP_ID", "GITHUB_APP_INSTALLATION_ID", "GITHUB_APP_PRIVATE_KEY_PATH", "GITHUB_APP_PRIVATE_KEY"];
const FORGES = ["github", "gitlab", "forgejo", "azure"];
const REPO_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const PAGES = 10;
const QUIET = Object.freeze({ debug() {}, info() {}, warn() {}, error() {} });
const no = (reason) => ({ refusal: reason });
class Refused extends Error { constructor(reason, more = {}) { super(reason); this.reason = reason; this.more = more; } }

/** `{ get(path) }` on one forge with this deployment's own credential, or a refusal. `get` answers `{ body, more }`. */
async function forgeOf(forge, { dir, env, fs, uid, platform, fetchFn, askMs, now }) {
	const keysOf = (keys) => {
		const read = deploymentServiceEnv({ env: {}, dir, keys, platform, fs, uid });
		if (read.unreadable || read.untrusted) throw new Refused("not-connected");
		return { ...Object.fromEntries(keys.filter((k) => typeof env[k] === "string").map((k) => [k, env[k]])), ...read.env };
	};
	const ask = async (url, headers, init = {}) => {
		let res;
		try { res = await fetchFn(url, { ...init, headers: { accept: "application/json", "user-agent": "pi-dispatch", ...headers }, redirect: "error", signal: AbortSignal.timeout(askMs) }); }
		catch { throw new Refused("unreachable"); }
		// Azure answers a token it does not know with 203 and a sign-in page.
		if ([203, 401, 403, 404].includes(res.status)) throw new Refused("refused");
		let body;
		try { if (!res.ok) throw new Error("status"); body = await res.json(); } catch { throw new Refused("unreachable"); }
		return body;
	};
	if (forge === "github") {
		const root = "https://api.github.com", values = keysOf(GITHUB_KEYS);
		if (!values.GITHUB_AUTH_SOURCE) throw new Refused("not-connected");
		// The App was made here and its key kept, but not where it was installed: the setup ended before a repository was chosen.
		if (values.GITHUB_AUTH_SOURCE === "app" && values.GITHUB_APP_ID && !values.GITHUB_APP_INSTALLATION_ID) throw new Refused("no-installation", { values, root, ask });
		let auth;
		try { auth = loadGitHubAuth(values, (path) => fs.existsSync(path)); } catch { throw new Refused("not-connected"); }
		const headers = (token) => ({ authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" });
		let token = auth.source === "pat" ? values[auth.patVar].trim() : null;
		if (auth.source === "app") {
			let jwt;
			try { jwt = mintAppJwt(auth.appId, auth.privateKey ?? fs.readFileSync(auth.privateKeyPath, "utf8"), Math.floor(now() / 1000)); } catch { throw new Refused("not-connected"); }
			const made = await ask(`${root}/app/installations/${encodeURIComponent(auth.installationId)}/access_tokens`, headers(jwt), { method: "POST" });
			token = typeof made?.token === "string" ? made.token : null;
		}
		// `gh`'s own sign-in is this account's, not a machine's: its token is asked of `gh` where the worker does, and not here.
		if (!token) throw new Refused("not-connected");
		return { source: auth.source, token, get: (path) => ask(`${root}${path}`, headers(token)) };
	}
	const keys = FORGE_KEYS[forge], values = keysOf([keys.url, keys.token]);
	const url = values[keys.url]?.replace(/\/+$/, ""), token = values[keys.token];
	if (!url || !token || !/^https?:\/\//.test(url)) throw new Refused("not-connected");
	const headers = forge === "gitlab" ? { "PRIVATE-TOKEN": token } : { authorization: forge === "forgejo" ? `token ${token}` : `Basic ${Buffer.from(`:${token}`, "utf8").toString("base64")}` };
	const root = forge === "gitlab" ? `${url}/api/v4` : forge === "forgejo" ? `${url}/api/v1` : url;
	return { source: "token", token, url, get: (path) => ask(`${root}${path}`, headers) };
}

/**
 * Where GitHub's App of this machine is installed, asked of GitHub with the App's own key: for `look: "installation"` whether there is exactly
 * one, else a no, with the App's name. With `write: true`, which a person's confirmed press alone asks, that id goes into the settings: the one
 * thing written here, under the setup lock, and only where none is set.
 */
async function installationOf({ values, root, ask }, { dir, fs, uid, now, find, write }) {
	let jwt;
	try { jwt = mintAppJwt(values.GITHUB_APP_ID, values.GITHUB_APP_PRIVATE_KEY ?? fs.readFileSync(values.GITHUB_APP_PRIVATE_KEY_PATH, "utf8"), Math.floor(now() / 1000)); } catch { return no("not-connected"); }
	const headers = { authorization: `Bearer ${jwt}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" };
	try {
		const slug = (await ask(`${root}/app`, headers))?.slug, app = typeof slug === "string" ? { app: slug } : {};
		if (!find) return { ...no("no-installation"), ...app };
		const ids = listOf(await ask(`${root}/app/installations`, headers)).map((i) => i?.id).filter((id) => Number.isSafeInteger(id) && id > 0);
		if (ids.length !== 1) return { ...no(ids.length === 0 ? "not-installed" : "installations-many"), ...app };
		if (!write) return { installed: false };
		const lock = acquireSetupLock(dir, { fs, uid, by: "setup" });
		if (lock.refusal) return no("unwritten");
		try { updateEnvFile(join(dir, ".env"), "GITHUB_APP_INSTALLATION_ID", String(ids[0]), { fs }); } catch { return no("unwritten"); } finally { lock.release(); }
		return { installed: true };
	} catch (error) { return no(error instanceof Refused ? error.reason : "unreachable"); }
}

const listOf = (v) => (Array.isArray(v) ? v : []);
/** Every repository there, by the name pi-dispatch uses, the one worked in last first; `left` counts those whose name has more than two parts. */
async function repositoriesOf(forge, { get, source }) {
	const names = [];
	if (forge === "azure") names.push(...listOf((await get("/_apis/git/repositories?api-version=7.1"))?.value).filter((r) => r?.isDisabled !== true).map((r) => `${r?.project?.name}/${r?.name}`));
	else for (let page = 1; page <= PAGES; page++) {
		const body = await get(forge === "github" ? (source === "app" ? `/installation/repositories?per_page=100&page=${page}` : `/user/repos?sort=pushed&per_page=100&page=${page}`)
			: forge === "gitlab" ? `/projects?membership=true&archived=false&order_by=last_activity_at&simple=true&per_page=100&page=${page}` : `/user/repos?limit=50&page=${page}`);
		const rows = listOf(forge === "github" && source === "app" ? body?.repositories : body);
		names.push(...rows.filter((r) => r?.archived !== true).sort((a, b) => String(b?.pushed_at ?? b?.updated_at ?? "").localeCompare(String(a?.pushed_at ?? a?.updated_at ?? ""))).map((r) => (forge === "gitlab" ? r?.path_with_namespace : r?.full_name)));
		if (rows.length < (forge === "forgejo" ? 50 : 100)) break;
	}
	const said = [...new Set(names.filter((n) => typeof n === "string"))], good = said.filter((n) => REPO_RE.test(n));
	return { repositories: good.slice(0, SETUP_LOOK_MAX.repositories), more: Math.max(0, good.length - SETUP_LOOK_MAX.repositories), left: said.length - good.length };
}
/**
 * Whether a job would be let in there: the worker's own question (REQ-BRANCH-PROTECTION-PRECONDITION), asked by the worker's own code, so the
 * page never offers a Start that is refused for it. `null` where it could not be told: the job asks again, and it decides.
 */
async function guardedOf(forge, repo, { token, url }, { fetchFn, askMs }) {
	const get = (at, init = {}) => fetchFn(at, { ...init, redirect: "error", signal: AbortSignal.timeout(askMs) });
	try {
		const host = forge === "gitlab" ? (await import("./gitlab-host.mjs")).makeGitLabHost({ apiUrl: url, fetchFn: get })
			: forge === "forgejo" ? (await import("./forgejo-host.mjs")).makeForgejoHost({ apiUrl: url, fetchFn: get })
				: (await import("./github-host.mjs")).makeGitHubHost({ octokitFor: ((Octokit) => (auth) => new Octokit({ auth, request: { fetch: get }, log: QUIET }))((await import("@octokit/rest")).Octokit) });
		// By its path, as a cron run names a GitLab project: a name of two parts is all a look takes.
		return (await host.isDefaultBranchProtected(forge === "gitlab" ? { byPath: true, repo } : repo, token)) === true;
	} catch { return null; }
}
/** The newest open issues, none of them a pull request. An Azure work item is not listed: its kinds differ for each project. */
async function issuesOf(forge, repo, { get }) {
	if (forge === "azure") return { issues: [], unlisted: true };
	const max = SETUP_LOOK_MAX.issues, at = repo.split("/").map(encodeURIComponent).join("/");
	const rows = listOf(await get(forge === "github" ? `/repos/${at}/issues?state=open&sort=created&direction=desc&per_page=30`
		: forge === "gitlab" ? `/projects/${encodeURIComponent(repo)}/issues?state=opened&order_by=created_at&sort=desc&per_page=${max}` : `/repos/${at}/issues?state=open&type=issues&limit=${max}`));
	return { issues: rows.filter((r) => !r?.pull_request).map((r) => ({ number: forge === "gitlab" ? r?.iid : r?.number, title: typeof r?.title === "string" ? r.title.replace(/[\u0000-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]+/g, " ").trim().slice(0, SETUP_LOOK_MAX.title) : "" })).filter((r) => Number.isSafeInteger(r.number) && r.number > 0 && r.title !== "").slice(0, max) };
}
/** A folder pi can work in: a git repository of this account's with a commit, as a schedule needs. */
function folderOf(path, { fs, run }) {
	if (typeof path !== "string" || !isAbsolute(path) || path.length > 1024 || /[\u0000-\u001f\u007f]/.test(path)) return no("not-absolute");
	let real;
	try { real = fs.realpathSync(path); if (!fs.statSync(real).isDirectory()) return no("not-a-folder"); } catch { return no("missing"); }
	if (!fs.existsSync(join(real, ".git"))) return no("not-git");
	const head = run("git", [...GIT_READ_FLAGS, "-C", real, "rev-parse", "--verify", "--quiet", "HEAD"], { encoding: "utf8", ...gitReadLimits(10_000), env: gitFolderEnv(real), stdio: ["ignore", "pipe", "ignore"] });
	return head?.status === 0 ? { folder: real } : no("no-commit");
}

export async function setupLook(request, { dir = process.cwd(), env = process.env, fs = nodeFs, uid = process.geteuid?.(), platform = process.platform, fetchFn = fetch, run = spawnSync, askMs = 15_000, now = Date.now, logins = loginsHere } = {}) {
	const { look, forge = null, repo = null, path = null, write = false, ...more } = request ?? {};
	if (Object.keys(more).length > 0 || typeof write !== "boolean" || (write && look !== "installation")) return no("invalid-request");
	try {
		if (look === "logins") { try { return { logins: await logins(dir, { env, fs, uid, platform }) }; } catch { return no("logins-unread"); } }
		if (look === "folder") return folderOf(path, { fs, run });
		if (!FORGES.includes(forge) || (look === "issues" && (typeof repo !== "string" || !REPO_RE.test(repo) || repo.split("/").some((p) => /^\.+$/.test(p)))) || !["repositories", "issues", "installation"].includes(look) || (look === "installation" && forge !== "github")) return no("invalid-request");
		const at = await forgeOf(forge, { dir, env, fs, uid, platform, fetchFn, askMs, now });
		if (look === "installation") return { installed: true };
		if (look === "repositories") return await repositoriesOf(forge, at);
		const got = await issuesOf(forge, repo, at);
		return got.issues.length === 0 ? got : { ...got, guarded: await guardedOf(forge, repo, at, { fetchFn, askMs }) };
	} catch (error) {
		if (!(error instanceof Refused)) return no("unreachable");
		return error.reason === "no-installation" && error.more.ask ? installationOf(error.more, { dir, fs, uid, now, find: look === "installation", write }) : no(error.reason);
	}
}

export async function runSetupLook({ input = process.stdin, out = (text) => process.stdout.write(text), ...deps } = {}) {
	let text = "";
	for await (const chunk of input) { text += chunk; if (text.length > SETUP_LOOK_MAX.input) return 2; }
	let request;
	try { request = JSON.parse(text); } catch { return 2; }
	const got = await setupLook(request, deps);
	out(`${JSON.stringify(got)}\n`);
	return got.refusal ? 1 : 0;
}
