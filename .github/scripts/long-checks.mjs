/**
 * Whether a run needs the LONG checks: `pinned assumptions still hold (offline, no API key)` and `the job image holds
 * its contract` (pi-upgrade-check.yml), `the rootless podman venue holds its declarations` (podman-conformance.yml),
 * `the openshell venue holds its declarations` (openshell-conformance.yml) and `durable runs come back once after a
 * crash` (crash-drill.yml, issue #1322, not required). Together they take about two runner hours, so they run where
 * their verdict is acted on, not on every pull request:
 *
 *   - a release: a pull request that moves the root version or a published workspace's version;
 *   - the pi bump's pull request, or any pull request that moves one of pi's pins (pi-bump.mjs's table);
 *   - a pull request that changes CI itself (anything under .github/), so a broken check shows on its own pull request;
 *   - the weekly schedule and a manual run (`gh workflow run "<workflow>" --ref <branch>`).
 *
 * Every other pull request and every merge to main skips them; what they would have found is found, and fixed, on the
 * release pull request. The owner decided this on 2026-12-09 to stop spending runners on every pull request.
 *
 * Each workflow's `scope` job runs this and hands `long` to the long jobs' `if:`. A required job skipped by its `if:`
 * reports as passed, so the decision must not skip by accident: anything this script cannot read (a base it cannot
 * fetch, a package.json it cannot parse) answers `long=true`, and the jobs' `if:` runs them too when this job fails.
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { BRANCH as PI_BUMP_BRANCH, PI_PIN_SITES, siteVersion } from "./pi-bump.mjs";

/** The package.json files whose version a release moves: the root (the tool's v* release) and each published workspace. */
export const RELEASE_VERSIONED = Object.freeze(["package.json", "worker/package.json", "receiver/package.json", "admin/package.json", "gateway/package.json"]);

const LATER = "the long checks run on the release pull request, the pi bump and the weekly run, or by hand";

/**
 * Pure. `versions` and `pins` are `{ before, now }` arrays aligned with RELEASE_VERSIONED and PI_PIN_SITES (null where a
 * file or value is missing); `changed` is the pull request's changed paths. Returns `{ run, why }`.
 */
export function longChecksWanted({ event, headRef = "", changed = [], versions = { before: [], now: [] }, pins = { before: [], now: [] } }) {
	if (event === "schedule") return { run: true, why: "the weekly run checks everything" };
	if (event === "workflow_dispatch") return { run: true, why: "a manual run checks everything" };
	if (event === "push") return { run: false, why: `a merge to main: ${LATER}` };
	if (event !== "pull_request") return { run: true, why: `a ${event || "run of an unknown event"} is not one this script knows, so everything runs` };
	const moved = RELEASE_VERSIONED.findIndex((_, i) => versions.before[i] !== versions.now[i]);
	if (moved >= 0) return { run: true, why: `a release: ${RELEASE_VERSIONED[moved]} moves from ${versions.before[moved] ?? "nothing"} to ${versions.now[moved] ?? "nothing"}` };
	if (headRef === PI_BUMP_BRANCH) return { run: true, why: "the pi bump's pull request" };
	const pin = PI_PIN_SITES.findIndex((_, i) => pins.before[i] !== pins.now[i]);
	if (pin >= 0) return { run: true, why: `the pull request moves a pi pin in ${PI_PIN_SITES[pin].path}` };
	const ci = changed.find((path) => path.startsWith(".github/"));
	if (ci) return { run: true, why: `the pull request changes CI (${ci})` };
	return { run: false, why: `not a release: ${LATER}` };
}

function sh(cmd, args) {
	return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

const versionOf = (text) => {
	if (text === null) return null;
	const version = JSON.parse(text).version;
	return typeof version === "string" ? version : null;
};

const pinOf = (site, text) => {
	if (text === null) return null;
	try {
		return siteVersion(site, text);
	} catch {
		return null;
	}
};

/** What a pull request changes, read from its merge commit (HEAD) against its base. Throws on anything it cannot read. */
export function readPullRequest({ base, run = sh, readFile = (path) => readFileSync(path, "utf8") }) {
	if (!/^[0-9a-f]{40}$/.test(base ?? "")) throw new Error(`no base commit to compare with (${JSON.stringify(base ?? "")})`);
	run("git", ["fetch", "--no-tags", "--depth=1", "origin", base]);
	const changed = run("git", ["diff", "--name-only", "--no-renames", base, "HEAD"]).split("\n").filter(Boolean);
	const atBase = (path) => {
		try {
			return run("git", ["show", `${base}:${path}`]);
		} catch {
			return null; // absent at the base: a file the pull request adds
		}
	};
	const atHead = (path) => {
		try {
			return readFile(path);
		} catch {
			return null;
		}
	};
	const versions = { before: RELEASE_VERSIONED.map((path) => versionOf(atBase(path))), now: RELEASE_VERSIONED.map((path) => versionOf(atHead(path))) };
	const pins = { before: PI_PIN_SITES.map((site) => pinOf(site, atBase(site.path))), now: PI_PIN_SITES.map((site) => pinOf(site, atHead(site.path))) };
	return { changed, versions, pins };
}

export function main({ env = process.env, run = sh, readFile, writeOutput = (line) => appendFileSync(env.GITHUB_OUTPUT, `${line}\n`), writeSummary = (text) => env.GITHUB_STEP_SUMMARY && appendFileSync(env.GITHUB_STEP_SUMMARY, text), log = console.log } = {}) {
	const event = env.GITHUB_EVENT_NAME ?? "";
	let decision;
	try {
		const read = event === "pull_request" ? readPullRequest({ base: env.BASE_SHA, run, ...(readFile ? { readFile } : {}) }) : {};
		decision = longChecksWanted({ event, headRef: env.GITHUB_HEAD_REF ?? "", ...read });
	} catch (err) {
		decision = { run: true, why: `could not tell whether this run needs them (${String(err?.message ?? err).split("\n")[0]}), so they run` };
	}
	log(`long checks: ${decision.run ? "run" : "skipped"} (${decision.why})`);
	writeOutput(`long=${decision.run}`);
	writeSummary(`**Long checks ${decision.run ? "run" : "skipped"}:** ${decision.why}.\n`);
	return decision;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
