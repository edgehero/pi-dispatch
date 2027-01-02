import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { lex } from "./helpers/env-reads.mjs";

// `docs/backup.md` (issue #761) promises to name every store a deployment keeps, and a store it leaves out is one an
// operator does not copy: the console's tokens can only be minted again, a durable run's checkpoint is its only way
// back. The page restates four derivable things, so they are BOLTED here (AGENTS.md: a hand-written table is derived
// or pinned, never trusted):
//
//   - every path setting, a `*_FILE`, `*_DIR`, `*_DIRS` or `*_PATH` name in `.env.example` or read from the
//     environment by the host-side source, is named on the page or sits in `NOT_A_STORE` with its reason;
//   - every subfolder the source makes inside the run history or the session store (`join(logsDir, "x")`, a
//     `*_DIR` or `*_SUBDIR` constant resolved to its value) is named on the page or sits in `NOT_A_STORE_FOLDER`;
//   - every store whose file or folder name is fixed in code, with no path setting to find it by, is pinned in
//     `FIXED_STORES` by a source file and a literal that must occur in its code, and named on the page;
//   - every Valkey key family is named in the page's "What the Valkey volume holds" table, and that table names
//     nothing else. The families are pinned below, each by a source file and a literal that must occur in its code,
//     and every exported constant whose value has a key's shape (`export const NAME = "family:..."`, whatever NAME
//     is) must fall in one or sit in `NOT_A_KEY` with its reason.
//
// WHAT THIS CANNOT SEE, so a person reading the change must: a store whose fixed file or folder name `FIXED_STORES`
// does not list, and a key family built inline (a template literal or a helper's default, with no exported constant).
// The source spells names and keys in too many ways (a `join` of literals, a helper's `prefix` default, `key("meta")`,
// a script's KEYS) for a scan of literals to tell a store or a key from a message, so the pinned tables are the honest
// form: they fail when a pinned literal moves or the page drops a name, and a new one needs a row by hand.
//
// The source is read with comments stripped (`lex`, the tokenizer `provider-steering.test.mjs` checks), so a name a
// comment mentions is not a read.

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");
const doc = read("docs/backup.md");

// The trees whose code runs on a host. `image/runner` runs inside a job's container, so what it reads there is a job
// input, never a store of the deployment's.
const TREES = ["worker/src", "receiver/src", "admin/src", "gateway/src"];
const SOURCE_EXTS = new Set([".mjs", ".js", ".cjs", ".ts", ".mts"]);
const SKIP_DIRS = new Set(["test", "node_modules", "dist"]);

function sourceFiles() {
	const out = [];
	const walk = (dir) => {
		for (const name of readdirSync(dir)) {
			const path = join(dir, name);
			if (statSync(path).isDirectory()) {
				if (!SKIP_DIRS.has(name)) walk(path);
			} else if (SOURCE_EXTS.has(extname(name))) out.push(path);
		}
	};
	for (const tree of TREES) walk(join(ROOT, tree));
	return out.map((path) => ({ path: path.slice(ROOT.length + 1), code: lex(readFileSync(path, "utf8")).code }));
}
const SOURCES = sourceFiles();
const codeOf = (rel) => {
	const file = SOURCES.find((f) => f.path === rel);
	assert.ok(file, `${rel} exists in a scanned tree`);
	return file.code;
};

/** The page names `name` inside a code span, the way every store on it is written. */
const named = (name) => new RegExp("`[^`\\n]*" + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "[^`\\n]*`").test(doc);

// Path settings that are not a store of the deployment, with why.
const NOT_A_STORE = new Map([
	["PI_SESSION_FILE", "set inside a job's container: the transcript pi resumes there, a job input the worker builds"],
	["PI_AGENTS_FILE", "set by the worker for a job's container, pointing into that job's read only /job inputs"],
	["PI_MODEL_ROLES_FILE", "set by the worker for a job's container, pointing into that job's read only /job inputs"],
	["XDG_RUNTIME_DIR", "the operating system's runtime folder of a login, read to reach the account's systemd and Podman"],
]);

const PATH_NAME = /\b([A-Z][A-Z0-9_]*_(?:FILE|DIR|DIRS|PATH))\b/g;

test("every path setting is named on the backup page or excluded with its reason", () => {
	const fromExample = new Set([...read(".env.example").matchAll(PATH_NAME)].map((m) => m[1]));
	const fromSource = new Set();
	for (const { code } of SOURCES) {
		for (const m of code.matchAll(/\b\w*[eE]nv\??\.([A-Z][A-Z0-9_]*_(?:FILE|DIR|DIRS|PATH))\b/g)) fromSource.add(m[1]);
		for (const m of code.matchAll(/\b\w*[eE]nv\[\s*["']([A-Z][A-Z0-9_]*_(?:FILE|DIR|DIRS|PATH))["']\s*\]/g)) fromSource.add(m[1]);
	}
	// Not vacuous: both sources name the run history's setting.
	assert.ok(fromExample.has("PI_LOGS_DIR") && fromSource.has("PI_LOGS_DIR"), "the scans find PI_LOGS_DIR in .env.example and in the source");
	const all = [...new Set([...fromExample, ...fromSource])].sort();
	const missing = all.filter((name) => !named(name) && !NOT_A_STORE.has(name));
	assert.deepEqual(missing, [], `docs/backup.md must name each of these, or NOT_A_STORE must say why it is not a store: ${missing.join(", ")}`);
	for (const name of NOT_A_STORE.keys()) assert.ok(all.includes(name), `NOT_A_STORE's ${name} is still read or documented somewhere (remove it if not)`);
});

// Names the source makes inside the run history or the session store that are not stores, with why.
const NOT_A_STORE_FOLDER = new Map([
	[".console.lock", "the console's single writer lock inside console-audit/, held only while a console runs"],
]);

/** The arguments of the call whose `(` is at `open`, as source text, split at its top level commas. */
function argsAt(code, open) {
	const args = [];
	let depth = 0;
	let quote = null;
	let start = open + 1;
	for (let i = open; i < code.length; i++) {
		const c = code[i];
		if (quote) {
			if (c === "\\") i++;
			else if (c === quote) quote = null;
			continue;
		}
		if (c === '"' || c === "'" || c === "`") quote = c;
		else if (c === "(" || c === "[" || c === "{") depth++;
		else if (c === ")" || c === "]" || c === "}") {
			depth--;
			if (depth === 0) {
				args.push(code.slice(start, i).trim());
				return args;
			}
		} else if (c === "," && depth === 1) {
			args.push(code.slice(start, i).trim());
			start = i + 1;
		}
	}
	return args;
}

test("every subfolder the source makes in the run history or the session store is on the backup page", () => {
	const constants = new Map();
	for (const { code } of SOURCES) for (const m of code.matchAll(/\bconst ([A-Z][A-Z0-9_]*_(?:DIR|SUBDIR)) = ["']([^"'\n]+)["']/g)) constants.set(m[1], m[2]);
	const found = new Map();
	for (const { path, code } of SOURCES) {
		for (const m of code.matchAll(/\b(?:join|resolve)\(/g)) {
			const args = argsAt(code, m.index + m[0].length - 1);
			if (args.length < 2 || !/\b(?:\w*[lL]ogsDir|\w*[sS]essionsDir|PI_LOGS_DIR|PI_SESSIONS_DIR)\b/.test(args[0])) continue;
			for (const arg of args.slice(1)) {
				const literal = /^["']([^"'\n]+)["']$/.exec(arg)?.[1] ?? /^`([^`$\n]+)`$/.exec(arg)?.[1] ?? constants.get(arg);
				if (literal !== undefined) found.set(literal, path);
			}
		}
	}
	// Not vacuous: the folders the page names today, found through a literal, a member expression and both constants.
	for (const name of ["allocations", "project-views", "console-audit", "touch-outbox", "sandbox-gateway-active", ".checkpoints", ".fork-sources", "forks"]) {
		assert.ok(found.has(name), `the scan finds ${name}`);
	}
	const missing = [...found].filter(([name]) => !named(name) && !NOT_A_STORE_FOLDER.has(name)).map(([name, path]) => `${name} (${path})`);
	assert.deepEqual(missing, [], `docs/backup.md must name each of these folders, or NOT_A_STORE_FOLDER must say why it is not a store: ${missing.join(", ")}`);
	for (const name of NOT_A_STORE_FOLDER.keys()) assert.ok(found.has(name), `NOT_A_STORE_FOLDER's ${name} is still made by the source`);
});

// Every store whose file or folder name is fixed in code, with no `*_FILE`, `*_DIR`, `*_DIRS` or `*_PATH` setting the
// path test above could find it by, as the page names it, pinned by where its name is made: a file and a literal
// that must occur in its code. The page drops one, or its literal moves, and this fails.
const FIXED_STORES = new Map([
	// Issue #1895: the files a person gave a task, which are kept nowhere else.
	[".given/", [["worker/src/artifacts-record.mjs", 'GIVEN_STORE = ".given"']]],
	[".secret-files", [["worker/src/secret-files.mjs", 'SECRET_FILES_DIR_SUFFIX = ".secret-files"']]],
	["model-selection.json", [["worker/src/workspace-checkpoint.mjs", 'CHECKPOINT_MODEL_SELECTION_FILE = "model-selection.json"']]],
	["model-selection", [["worker/src/session-store.mjs", 'MODEL_SELECTION_FILE = "model-selection"']]],
	["./.env", [["worker/src/up.mjs", 'join(cwd, ".env")']]],
	["model-proposals.json", [["worker/src/doctor-model-proposals.mjs", 'join(cwd, "model-proposals.json")']]],
	["egress-allowlist.conf", [["worker/src/start.mjs", 'join(process.cwd(), "egress-allowlist.conf")']]],
	["model-endpoints.conf", [["worker/src/model-endpoints.mjs", 'MODEL_ENDPOINTS_INCLUDE_NAME = "model-endpoints.conf"']]],
	// Issue #918: the private endpoints' folder (the rendered include and the shipped helper) and the grant folders.
	["egress-private/", [["worker/src/egress-proxy-state.mjs", 'PRIVATE_DIR_NAME = "egress-private"']]],
	["private-endpoints.conf", [["worker/src/egress-proxy-state.mjs", 'PRIVATE_INCLUDE_NAME = "private-endpoints.conf"']]],
	["egress-grants/", [["worker/src/egress-proxy-state.mjs", 'GRANTS_DIR_NAME = "egress-grants"']]],
	["opener/hosts.json", [["worker/src/opener-cli.mjs", '"pi-dispatch", "opener")'], ["worker/src/opener-cli.mjs", 'join(directory, "hosts.json")']]],
	["valkey.env", [["worker/src/podman-stack.mjs", '".config", "pi-dispatch", "valkey.env"']]],
	// Issue #1293 (PR 5): a host's seal key, beside its .env.
	["host-seal.key", [["worker/src/host-seal.mjs", 'HOST_SEAL_KEY_FILE = "host-seal.key"']]],
	["packages/.undo", [["worker/src/packages.mjs", 'PACKAGES_SUBDIR = "packages"'], ["worker/src/package-stage.mjs", 'UNDO_DIR = ".undo"']]],
	["pi-dispatch-valkey-data", [["worker/src/valkey-auth.mjs", 'VALKEY_VOLUME = "pi-dispatch-valkey-data"']]],
	// Issue #1293, PR 8: the versions an Upgrade replaced, for its Undo.
	[".pi-dispatch-upgrade.json", [["worker/src/host-upgrade.mjs", 'UPGRADE_RECORD_FILE = ".pi-dispatch-upgrade.json"']]],
	// Issue #1322 (#1293 PR 11): the record of the last backup or restore asked from the console, and its launchd job and log.
	[".pi-dispatch-backup-run.json", [["worker/src/backup-record.mjs", 'BACKUP_RUN_FILE = ".pi-dispatch-backup-run.json"']]],
	[".pi-dispatch-backup-run.plist", [["worker/src/backup-record.mjs", 'BACKUP_RUN_PLIST = ".pi-dispatch-backup-run.plist"']]],
	[".pi-dispatch-backup-run.log", [["worker/src/backup-record.mjs", 'BACKUP_RUN_LOG = ".pi-dispatch-backup-run.log"']]],
	// Issue #1762: how the machine got ready after the one yes, and the setup talk with its Undo.
	["valkey-machines.json", [["worker/src/valkey-machines.mjs", 'VALKEY_MACHINES_FILE = "valkey-machines.json"']]],
	["setup-ready.json", [["worker/src/setup-files.mjs", 'SETUP_READY_FILE = "setup-ready.json"']]],
	["setup-listen.json", [["worker/src/setup-files.mjs", 'SETUP_LISTEN_FILE = "setup-listen.json"']]],
	["setup-talk.json", [["admin/src/setup-talk.mjs", 'TALK_FILE = "setup-talk.json"']]],
	["setup-talk-undo.json", [["admin/src/setup-talk.mjs", 'TALK_UNDO_FILE = "setup-talk-undo.json"']]],
	// Issue #1422: the images this machine may remove once nothing names them.
	[".pi-dispatch-images.json", [["worker/src/image-record.mjs", 'IMAGE_RECORD_FILE = ".pi-dispatch-images.json"']]],
	// Issue #1361: a rename or a retirement under way, and the fleet upgrade a console confirmed.
	[".pi-dispatch-machine.json", [["worker/src/machine-journal.mjs", 'MACHINE_JOURNAL_FILE = ".pi-dispatch-machine.json"']]],
	[".pi-dispatch-fleet-upgrade.json", [["admin/src/fleet-upgrade.mjs", 'FLEET_UPGRADE_FILE = ".pi-dispatch-fleet-upgrade.json"']]],
	["portfolio-manager/", [["admin/src/portfolio-manager.mjs", 'MANAGER_NAME = "portfolio-manager"'], ["worker/src/backup.mjs", '"portfolio-manager")']]],
	[".pi-dispatch-valkey-volume.json", [["worker/src/valkey-auth.mjs", 'VALKEY_VOLUME_RECORD = ".pi-dispatch-valkey-volume.json"'], ["worker/src/up.mjs", "join(cwd, VALKEY_VOLUME_RECORD)"], ["admin/src/setup-wizard.ts", "join(dir, VALKEY_VOLUME_RECORD)"]]],
	["console-login-codes/", [["admin/src/console/login-codes.mjs", 'join(dirname(tokensPath), "console-login-codes")']]],
	["console-devices/", [["worker/src/console-devices.mjs", 'CONSOLE_DEVICES_DIRNAME = "console-devices"']]],
	// Issue #1293 (PR 6b): the console's seal key pins, beside its tokens file.
	["console-seal-pins.json", [["admin/src/seal-pins.mjs", 'SEAL_PINS_FILE = "console-seal-pins.json"']]],
	// Issue #1166: a resident's answers counter beside its inbox, which must never go back.
	["inbox.seq", [["worker/src/residents.mjs", 'inboxSeq: join(dir, "inbox.seq")']]],
	// Issue #1266: its messages' counter beside it, and the two folders under its inbox its messages and items land in.
	["messages.seq", [["worker/src/residents.mjs", 'messagesSeq: join(dir, "messages.seq")']]],
	["inbox/messages", [["worker/src/residents.mjs", 'messages: join(dir, "inbox", "messages")']]],
	["inbox/items", [["worker/src/residents.mjs", 'items: join(dir, "inbox", "items")']]],
]);

test("every store with a fixed name is pinned to its source and named on the backup page", () => {
	for (const [name, pins] of FIXED_STORES) {
		for (const [file, literal] of pins) assert.ok(codeOf(file).includes(literal), `${name}: ${file} names it (${literal})`);
	}
	const missing = [...FIXED_STORES.keys()].filter((name) => !named(name));
	assert.deepEqual(missing, [], `docs/backup.md must name each of these stores in a code span: ${missing.join(", ")}`);
});

// Every Valkey key family, as the page's table writes it, pinned by where it is built: a file and a literal that must
// occur in its code. A family whose literal moves fails here, and so does one the page drops or adds.
const KEY_FAMILIES = new Map([
	["bull:*", [["worker/src/bullmq-internals.mjs", 'BULL_PREFIX = "bull"']]],
	["budget:*", [["worker/src/budget.mjs", 'prefix = "budget"'], ["worker/src/budget.mjs", "}:t:"], ["worker/src/dollar-budget.mjs", '"budget:usd"'], ["worker/src/scoped-limits.mjs", "`budget:s:"]]],
	["run:budget:*", [["worker/src/run-budget-ledger.mjs", '"run:budget:"']]],
	// Issue #1136: a resident's keys, by what a reset costs: the pause hash and the budget days and ledger backed up, the
	// lease and its counter ephemeral, the status and segments derived.
	["resident:paused", [["worker/src/resident-state.mjs", 'RESIDENT_PAUSED_KEY = "resident:paused"']]],
	// Issue #1254: every project's drive stopped, a person's or an agent's word that only a person takes back.
	["health:*", [["worker/src/health-state.mjs", "`health:state:"], ["worker/src/health-state.mjs", "`health:claim:"], ["worker/src/health-repair.mjs", "`health:repair:"]]],
	["roadmap-drive:stop", [["worker/src/roadmap-drive.mjs", 'DRIVE_STOP_KEY = "roadmap-drive:stop"']]],
	// Issue #1254's cadence, and issue #1359's mark of when a roadmap's automation was last seen switched off.
	["roadmap-due", [["worker/src/roadmap-cadence.mjs", 'ROADMAP_DUE_KEY = "roadmap-due"']]],
	["roadmap-daily", [["worker/src/roadmap-cadence.mjs", 'ROADMAP_DAILY_KEY = "roadmap-daily"']]],
	["roadmap-rested", [["worker/src/roadmap-cadence.mjs", 'ROADMAP_RESTED_KEY = "roadmap-rested"']]],
	// Issue #1294: a person's asks of the host that keeps a roadmap, short-lived.
	["roadmap:*:decisions", [["worker/src/roadmap-store.mjs", "decisions: `roadmap:${p}:decisions`"]]],
	["roadmap:*:asks", [["worker/src/roadmap-store.mjs", "asks: `roadmap:${p}:asks`"]]],
	// Issue #1310: a person's goals as several tasks, each a plan the host that keeps the roadmap takes.
	["roadmap:*:plans", [["worker/src/roadmap-store.mjs", "plans: `roadmap:${p}:plans`"]]],
	// Issue #1328: a project's views, what was proposed of them, its repository's files as last read, and the list they are cleaned up by.
	["project-views:*", [["worker/src/project-view-store.mjs", "views: `project-views:${p}`"]]],
	["project-views:*:proposals", [["worker/src/project-view-store.mjs", "proposals: `project-views:${p}:proposals`"]]],
	["project-views:*:files", [["worker/src/project-view-store.mjs", "files: `project-views:${p}:files`"]]],
	["project-views:*:pages", [["worker/src/project-view-store.mjs", "pages: `project-views:${p}:pages`"]]],
	["project-views:*:file-pages", [["worker/src/project-view-store.mjs", "filePages: `project-views:${p}:file-pages`"]]],
	["project-views:*:opens", [["worker/src/project-view-store.mjs", "opens: `project-views:${p}:opens`"]]],
	["project-views-lock:*", [["worker/src/project-view-store.mjs", "lock: `project-views-lock:${p}`"]]],
	["project-views-reading:*", [["worker/src/project-view-store.mjs", "reading: `project-views-reading:${p}`"]]],
	["project-views-projects", [["worker/src/project-view-store.mjs", 'PROJECT_VIEWS_PROJECTS_KEY = "project-views-projects"']]],
	["resident:views:*", [["worker/src/resident-views.mjs", "`resident:views:${name}`"]]],
	// Issue #1242: what was chosen for each request of a roadmap that no longer waits, which its project's council is measured by.
	["roadmap:*:answers", [["worker/src/roadmap-store.mjs", "answers: `roadmap:${p}:answers`"]]],
	// Central lists: the index of every list's id, each list's declaration and roadmap, and its write's lock.
	["roadmap-lists", [["worker/src/roadmap-store.mjs", 'ROADMAP_LISTS_KEY = "roadmap-lists"']]],
	["roadmap-list:*", [["worker/src/roadmap-store.mjs", "config: `roadmap-list:${l}:config`"], ["worker/src/roadmap-store.mjs", "roadmap: `roadmap-list:${l}`"]]],
	// Issue #1674: the goals, what each task was given to, how each stood, what is done, what happened, and the slack a day.
	...["all", "items", "now", "done", "sorted", "events", "rev", "look"].map((k) => [`goals:${k}`, [["worker/src/goal-store.mjs", `${k}: "goals:${k}"`]]]),
	["goals:drafts*", [["worker/src/goals-draft.mjs", 'GOALS_DRAFTS_KEY = "goals:drafts"']]],
	["goals:pi", [["worker/src/goals-draft.mjs", 'switches: "goals:pi"']]],
	...["no", "last", "tick"].map((k) => [`goals:pi:${k}`, [["worker/src/goals-draft.mjs", `${k}: "goals:pi:${k}"`]]]),
	["goals:pi:day:*", [["worker/src/goals-draft.mjs", "day: (day) => `goals:pi:day:${day}`"]]],
	["goals:events:*", [["worker/src/goal-store.mjs", "eventsOf: (id) => `goals:events:${id}`"]]],
	["goals:slack:*", [["worker/src/goal-store.mjs", "slackOf: (id) => `goals:slack:${id}`"]]],
	["counter-restore:usd", [["worker/src/dollar-budget.mjs", 'COUNTER_RESTORE_KEY = "counter-restore:usd"']]],
	["roadmap-list-lock:*", [["worker/src/roadmap-store.mjs", "lock: `roadmap-list-lock:${l}`"]]],
	// Issue #1416: what the egress proxies refused, a display of seven days.
	["faults", [["worker/src/fault-store.mjs", 'FAULTS_KEY = "faults"']]],
	// Issue #1734: the messages a person switched off.
	["notify:off", [["worker/src/host-seen.mjs", 'NOTIFY_OFF_KEY = "notify:off"']]],
	["egress:opened", [["admin/src/sites-opened.mjs", 'SITES_OPENED_KEY = "egress:opened"']]],
	["egress:reached:*", [["worker/src/egress-refusals.mjs", 'REACHED_KEY_PREFIX = "egress:reached:"']]],
	["egress:refused:*", [["worker/src/egress-refusals.mjs", 'REFUSAL_KEY_PREFIX = "egress:refused:"']]],
	// Issue #1361: the fleet's upgrade from the console, and which console drives it.
	["fleet:*", [["worker/src/machine-names.mjs", 'FLEET_UPGRADE_KEY = "fleet:upgrade"'], ["admin/src/fleet-upgrade.mjs", 'FLEET_UPGRADE_LEASE_KEY = "fleet:upgrade:lease"']]],
	["resident:budget-days:*", [["worker/src/resident-state.mjs", 'RESIDENT_BUDGET_DAYS_PREFIX = "resident:budget-days:"']]],
	["resident:budget:*", [["worker/src/resident-state.mjs", 'RESIDENT_BUDGET_PREFIX = "resident:budget:"']]],
	["resident:lease:*", [["worker/src/resident-lease.mjs", 'RESIDENT_LEASE_PREFIX = "resident:lease:"']]],
	["resident:gen:*", [["worker/src/resident-lease.mjs", 'RESIDENT_GEN_PREFIX = "resident:gen:"']]],
	// Issue #1761: the numbers of a resident's answers and messages, which outlive its folder.
	["resident:inbox-seq:*", [["worker/src/resident-seq.mjs", 'RESIDENT_INBOX_SEQ_PREFIX = "resident:inbox-seq:"']]],
	["resident:status:*", [["worker/src/resident-state.mjs", 'RESIDENT_STATUS_PREFIX = "resident:status:"']]],
	["resident:segments:*", [["worker/src/resident-state.mjs", 'RESIDENT_SEGMENTS_PREFIX = "resident:segments:"']]],
	// Issue #1153: the duplicate-name note, ephemeral.
	["resident:elsewhere:*", [["worker/src/resident-state.mjs", 'RESIDENT_ELSEWHERE_PREFIX = "resident:elsewhere:"']]],
	["resident:restart:*", [["worker/src/resident-state.mjs", 'RESIDENT_RESTART_PREFIX = "resident:restart:"']]],
	["chat:in", [["worker/src/fleet-chat-relay.mjs", 'CHAT_IN_KEY = "chat:in"']]],
	["chat:out:*", [["worker/src/fleet-chat-relay.mjs", 'CHAT_OUT_PREFIX = "chat:out:"']]],
	["chat:turn:*", [["worker/src/fleet-chat-relay.mjs", 'CHAT_TURN_PREFIX = "chat:turn:"']]],
	["chat:convs:*", [["admin/src/chat-service.mjs", 'CHAT_CONVS_PREFIX = "chat:convs:"']]],
	["chat:meta:*", [["admin/src/chat-service.mjs", 'CHAT_META_PREFIX = "chat:meta:"']]],
	["chat:msgs:*", [["admin/src/chat-service.mjs", 'CHAT_MSGS_PREFIX = "chat:msgs:"']]],
	["chat:waiting:*", [["admin/src/chat-service.mjs", 'CHAT_WAITING_PREFIX = "chat:waiting:"']]],
	// Issue #1235: each form card the console made, which a person's answer is judged against.
	["chat:ask:*", [["admin/src/chat-service.mjs", 'CHAT_ASK_PREFIX = "chat:ask:"']]],
	// Issue #1292: each answer card the console drafted, and who answered through the fleet chat (the run page's).
	["chat:card:*", [["admin/src/chat-service.mjs", 'CHAT_CARD_PREFIX = "chat:card:"']]],
	["requests:handled:*", [["admin/src/handled-requests.mjs", 'HANDLED_PREFIX = "requests:handled:"']]],
	// Issue #1895: what a person gave a task, and the files on their way to a disk.
	["given:*", [["worker/src/given.mjs", 'GIVEN_PREFIX = "given:"']]],
	["todo:tasks:*", [["worker/src/todo-tasks.mjs", 'TODO_TASKS_PREFIX = "todo:tasks:"']]],
	["requests:day:*", [["admin/src/request-limits.mjs", 'GRANT_DAY_PREFIX = "requests:day:"']]],
	["chat:answered:*", [["admin/src/chat-service.mjs", 'CHAT_ANSWERED_PREFIX = "chat:answered:"']]],
	// Issue #1164: a resident's living page, read again from its /pages folder once a minute.
	["resident:page:*", [["worker/src/resident-state.mjs", 'RESIDENT_PAGE_PREFIX = "resident:page:"']]],
	// Issue #1266: a resident's messages, their threads, counters and hourly caps, its outbox's settlements, and (#1263)
	// the items its worker read for it each hour.
	["resident:msg:*", [["worker/src/resident-messages.mjs", 'RESIDENT_MESSAGE_PREFIX = "resident:msg:"']]],
	["resident:msgs:*", [["worker/src/resident-messages.mjs", 'RESIDENT_MESSAGES_ORDER_PREFIX = "resident:msgs:order:"'], ["worker/src/resident-messages.mjs", 'RESIDENT_MESSAGES_VERSION_PREFIX = "resident:msgs:v:"'], ["worker/src/resident-messages.mjs", 'RESIDENT_MESSAGES_RATE_PREFIX = "resident:msgs:rate:"']]],
	["resident:outbox:*", [["worker/src/resident-messages.mjs", 'RESIDENT_OUTBOX_PREFIX = "resident:outbox:"']]],
	// Issue #1382: the copy of every machine's resident audit rows, and when each worker last copied.
	["resident:audit:*", [["worker/src/resident-audit-copy.mjs", 'RESIDENT_AUDIT_COPY_PREFIX = "resident:audit:"']]],
	["resident:audit-hosts", [["worker/src/resident-audit-copy.mjs", 'RESIDENT_AUDIT_HOSTS_KEY = "resident:audit-hosts"']]],
	["resident:reads:*", [["worker/src/resident-messages.mjs", 'RESIDENT_READS_PREFIX = "resident:reads:"']]],
	// Issue #1317: how many notes a resident proposed today, and what became of its last file.
	["resident:notes:*", [["worker/src/resident-notes.mjs", "`resident:notes:${name}`"]]],
	["run:approval:*", [["worker/src/approval-state.mjs", '"run:approval:"']]],
	["run:protected:*", [["worker/src/protected-change-store.mjs", 'PROTECTED_PREFIX = "run:protected:"']]],
	["run:question:*", [["worker/src/question-record.mjs", '"run:question:"']]],
	["run:question:pause:*", [["worker/src/question-pause-store.mjs", '"run:question:pause:"']]],
	["run:checkpoint:*", [["worker/src/run-checkpoint.mjs", '"run:checkpoint:"']]],
	["run:recover:*", [["worker/src/recovery-queue.mjs", '"run:recover:claim:"'], ["worker/src/recovery-queue.mjs", '"run:recover:pending"']]],
	["run:steer:*", [["worker/src/steer-inbox.mjs", "`run:steer:"]]],
	["run:inbox:*", [["worker/src/steer-inbox.mjs", "`run:inbox:"]]],
	["run:await:*", [["worker/src/held-replies.mjs", '"run:await:target:"']]],
	["run:held:*", [["worker/src/held-replies.mjs", "`run:held:"]]],
	["run:live:*", [["worker/src/live-transcript.mjs", '"run:live:"']]],
	["run:progress:*", [["worker/src/run-progress.mjs", '"run:progress:"']]],
	["run:steps:*", [["worker/src/run-progress.mjs", '"run:steps:"']]],
	["run:no-step:*", [["worker/src/no-step.mjs", '"run:no-step:"']]],
	// Issue #1603: who wrote to a run, what it has spent so far, and its skill's last step times.
	["run:messages:*", [["worker/src/run-messages.mjs", '"run:messages:"']]],
	["run:spent:*", [["worker/src/run-spent.mjs", '"run:spent:"']]],
	["run:step-times:*", [["worker/src/step-times.mjs", '"run:step-times:"']]],
	["run:tools:*", [["worker/src/run-tool-log.mjs", '"run:tools:"']]],
	["wait:*", [["worker/src/wait-state.mjs", '"wait:held"'], ["worker/src/fleet-lease.mjs", "`wait:check:"]]],
	["defer:job:*", [["worker/src/defer-reasons.mjs", '"defer:job:"']]],
	["pause:held:*", [["worker/src/pause-marks.mjs", '"pause:held:"']]],
	["cancel:*", [["worker/src/cancel-state.mjs", "`cancel:req:"]]],
	["slot:*", [["worker/src/fleet-lease.mjs", "`slot:s:"], ["worker/src/fleet-lease.mjs", "`slot:m:"]]],
	["lock:*", [["worker/src/named-locks.mjs", "`lock:q:"], ["worker/src/named-locks.mjs", "`lock:w:"]]],
	["watch:*", [["worker/src/watch-store.mjs", 'prefix = "watch"']]],
	["dispatcher:*", [["worker/src/dispatcher-store.mjs", 'prefix = "dispatcher"']]],
	// Issue #1240: each project's councils, their day's money and the choices its people made before.
	["council:*", [["worker/src/council-record.mjs", 'COUNCIL_PREFIX = "council:"']]],
	["merge-gate:*", [["worker/src/merge-gate-store.mjs", 'MERGE_GATE_PREFIX = "merge-gate"']]],
	// Issue #1308: what became of each run's work, and the looks still to come.
	["outcome:*", [["worker/src/outcome-store.mjs", 'OUTCOME_PREFIX = "outcome"']]],
	// Issue #1309: each item's work record and a pull request's join to its issue.
	["main:*", [["worker/src/main-check-store.mjs", 'MAIN_PREFIX = "main:"']]],
	["workset:*", [["worker/src/work-set-store.mjs", 'WORK_SET_PREFIX = "workset:"']]],
	["work:*", [["worker/src/work-record.mjs", 'WORK_PREFIX = "work:"']]],
	// Issue #1668: the parts of each project, what was said of them and which picture each week has.
	["progress:*", [["worker/src/progress-store.mjs", "`progress:part:"], ["worker/src/progress-store.mjs", "`progress:pictures:"]]],
	["week:*", [["worker/src/week-store.mjs", 'WEEK_ZONE_KEY = "week:zone"'], ["worker/src/week-store.mjs", 'WEEK_CLAIM_KEY = "week:claim"']]],
	// Issue #1355: what the workers read of a project's skills, and the asks for it.
	// Issue #1358: a person's new tasks, and pi's drafts of one.
	["tasks:drafts*", [["worker/src/task-draft.mjs", 'TASK_DRAFTS_KEY = "tasks:drafts"']]],
	["tasks:folder*", [["worker/src/folder-tasks.mjs", 'FOLDER_TASKS_KEY = "tasks:folder"']]],
	["tasks:*", [["worker/src/new-task.mjs", 'NEW_TASKS_KEY = "tasks:new"'], ["worker/src/same-task-asks.mjs", 'SAME_ASKS_KEY = "tasks:same"']]],
	// Issue #1314: the fixes pi drafted.
	// Issue #1668: the parts pi proposed.
	["projects:plan-drafts*", [["worker/src/plan-draft.mjs", 'PLAN_DRAFTS_KEY = "projects:plan-drafts"']]],
	["questions:steps-drafts*", [["worker/src/steps-draft.mjs", 'STEPS_DRAFTS_KEY = "questions:steps-drafts"']]],
	["projects:part-drafts*", [["worker/src/parts-draft.mjs", 'PARTS_DRAFTS_KEY = "projects:part-drafts"']]],
	["zero-touch:drafts*", [["worker/src/fix-draft.mjs", 'FIX_DRAFTS_KEY = "zero-touch:drafts"']]],
	["skills:*", [["worker/src/skill-asks.mjs", 'SKILL_ASKS_KEY = "skills:asks"'], ["worker/src/skill-asks.mjs", "`skills:repo:"], ["worker/src/skill-asks.mjs", "`skills:host:"]]],
	["knowledge:*", [["worker/src/knowledge-looks.mjs", '"knowledge:looks"'], ["worker/src/knowledge-looks.mjs", "`knowledge:claim:"], ["worker/src/knowledge-notes.mjs", "`knowledge:note:"], ["worker/src/knowledge-notes.mjs", "`knowledge:notes:"], ["worker/src/knowledge-notes.mjs", "`knowledge:seen:"]]],
	["answerer:*", [["worker/src/answerer.mjs", 'prefix = "answerer:"']]],
	["touch:*", [["worker/src/touch-state.mjs", '"touch:index"']]],
	["zero-touch:*", [["worker/src/question-groups.mjs", '"zero-touch:questions:'], ["worker/src/zero-touch-fixes.mjs", '"zero-touch:fixes:']]],
	["alloc:*", [["worker/src/allocation.mjs", '"alloc:plan"']]],
	["dispatch:*", [["worker/src/model-selection-state.mjs", '"dispatch:model-selection:v1:"'], ["worker/src/model-attempts.mjs", "`dispatch:model-attempt:"], ["worker/src/model-cooldowns.mjs", "`dispatch:model-cooldown:"], ["worker/src/subscription-status.mjs", "`dispatch:subscription-status:"], ["worker/src/subscription-quota.mjs", "`dispatch:subscription-quota:"], ["worker/src/canary-lock.mjs", '"dispatch:canary:exclusive"'], ["worker/src/agent-use.mjs", '"dispatch:agent-use"']]],
	["host:*", [["worker/src/host-registry.mjs", '"host:live"'], ["worker/src/host-requests.mjs", "`host:req:pending:"]]],
	["receiver:*", [["worker/src/receiver-status.mjs", '"receiver:live"']]],
	["poller:*", [["worker/src/poller-status.mjs", '"poller:live"']]],
	["doctor:*", [["worker/src/doctor-results.mjs", '"doctor:hosts"']]],
	["hook:*", [["worker/src/hook-runs.mjs", 'HOOK_HOSTS = "hook:hosts"'], ["worker/src/hook-runs.mjs", "`hook:h:"], ["worker/src/hook-runs.mjs", "`hook:n:h:"]]],
	["needs:*", [["worker/src/needs-person.mjs", '"needs:told:"'], ["worker/src/needs-person.mjs", '"needs:held"']]],
	["notify:off", [["worker/src/notify-switch.mjs", 'NOTIFY_OFF_KEY = "notify:off"']]],
	["runs:*", [["worker/src/run-mirror.mjs", '"runs:index"']]],
	["console:audit", [["worker/src/console-audit.mjs", '"console:audit"']]],
	["console:here:*", [["admin/src/last-here.mjs", '"console:here:"']]],
	["automation:changed", [["admin/src/automation-changed.mjs", '"automation:changed"']]],
	["console:trail:*", [["worker/src/processor.mjs", "`console:trail:"]]],
	["sandbox:*", [["worker/src/sandbox-sessions.mjs", '"sandbox:shells"'], ["worker/src/sandbox-inventory.mjs", '"sandbox:inventory:hosts"'], ["worker/src/sandbox-prepare-requests.mjs", "`sandbox:prepare:pending:"]]],
	["sandbox-gateway:*", [["worker/src/sandbox-gateway-protocol.mjs", 'prefix = "sandbox-gateway:"']]],
	["agents:trial:*", [["worker/src/agent-trial-record.mjs", "`agents:trial:"]]],
	["updates:*", [["worker/src/updates.mjs", '"updates:hosts"']]],
	["artifact:pins*", [["worker/src/artifact-pins.mjs", '"artifact:pins"'], ["worker/src/artifact-pins.mjs", '"artifact:pins:held"']]],
	["poll:*", [["receiver/src/poller.mjs", "`poll:"]]],
	["steer:steered:*", [["receiver/src/steer.mjs", "`steer:steered:"]]],
	["local:event:*", [["worker/src/local-event-store.mjs", '"local:event:state:"'], ["worker/src/local-event-store.mjs", '"local:event:receipt:"'], ["worker/src/local-event-store.mjs", '"local:event:index"']]],
	["trigger-fire:*", [["admin/src/trigger-fire.mjs", "`trigger-fire:"]]],
	["pi-dispatch:join:*", [["worker/src/join-code.mjs", 'JOIN_BOX_PREFIX = "pi-dispatch:join:"']]],
	["pi-dispatch:joined:*", [["worker/src/valkey-machines.mjs", 'JOINED_PREFIX = "pi-dispatch:joined:"']]],
	["pi-dispatch:owner", [["worker/src/valkey-auth.mjs", '"pi-dispatch:owner"']]],
	["pi-dispatch:sched-stalls", [["worker/src/scheduler-stall-guard.mjs", '"pi-dispatch:sched-stalls"']]],
]);

/** The families the page's "What the Valkey volume holds" table names in its first column. */
function pageFamilies() {
	const at = doc.indexOf("\n### What the Valkey volume holds\n");
	assert.ok(at >= 0, "docs/backup.md has its What the Valkey volume holds section");
	const end = doc.indexOf("\n#", at + 2);
	const section = doc.slice(at, end < 0 ? undefined : end);
	const out = [];
	for (const line of section.split("\n")) {
		const m = /^\| (`[^|]+`) \|/.exec(line);
		if (m) out.push(...m[1].split(/,\s*/).map((s) => s.replace(/^`|`$/g, "")));
	}
	return { out, section };
}

test("every Valkey key family is pinned to its source and named in the backup page's Valkey table", () => {
	for (const [family, pins] of KEY_FAMILIES) {
		for (const [file, literal] of pins) assert.ok(codeOf(file).includes(literal), `${family}: ${file} builds it (${literal})`);
	}
	const { out, section } = pageFamilies();
	assert.deepEqual([...out].sort(), [...KEY_FAMILIES.keys()].sort(), "the page's Valkey table names exactly the pinned families");
	// The row says what a reset costs, and what doctor sees of it.
	assert.ok(section.includes("dollars.window-reset") && /Every cap reopens/.test(section), "the Valkey section says a reset reopens caps and names dollars.window-reset");
	assert.ok(/`Queue and counters`|\| Queue and counters \|/.test(doc) && doc.includes("(#what-the-valkey-volume-holds)"), "the Valkey row links the family table");
});

// Exported constants whose value has a key's shape but is not a Valkey key, each by its exact value, with why. Each
// must still be one the scan finds, so an entry outlives no constant.
const NOT_A_KEY = new Map([
	["history:request:", "a transient pub/sub channel for retained-file reads; never a stored key"],
	["history:reply:", "a transient pub/sub reply channel; no retained reply or store"],
	["folder-change:request:", "a transient pub/sub channel for how a task's change stands to its folder (issue #1358); never a stored key"],
	["folder-change:reply:", "the answer to it, on a channel of its own per question; never a stored key"],
	["artifacts:request:", "a transient pub/sub channel for a kept file's manifest and chunks (issue #942); never a stored key"],
	["artifacts:reply:", "a transient pub/sub reply channel, one chunk per message; no retained reply or store"],
	["a:", "a field name prefix inside the wait answer hash, not a key"],
	["model:", "a scoped-limits row's scope prefix (`model:<provider>/<model>`), not a key"],
	["project:", "a scoped-limits row's scope prefix (`project:<id>`), not a key"],
	["lock:", "a named lock's scope prefix (`lock:<name>`, issue #1394), hashed into its claim's `slot:s:` key, not a key"],
	["builtin:", "pi's own `BUILTIN_PATH_PREFIX`, quoted as a needle in host-pi.mjs: pi's name for a builtin extension, not a key"],
]);

/** Every `export const NAME = "<value>"` (a string, or a template literal with no substitution) whose value has a key's shape. */
function keyShapedConstants(files) {
	const out = [];
	for (const { path, code } of files) {
		for (const m of code.matchAll(/\bexport const ([A-Za-z_$][\w$]*) = ["'`]([^"'`$\n]*)["'`]/g)) {
			if (/^[a-z][a-z0-9-]*:[A-Za-z0-9:._@-]*$/.test(m[2])) out.push({ path, name: m[1], value: m[2] });
		}
	}
	return out;
}

/** The family `family` (a `*` at its end is any rest) holds the key `value`. */
const covers = (family, value) => (family.endsWith("*") ? value.startsWith(family.slice(0, -1)) : value === family);

/** The constants of `constants` that fall in no pinned family and that `NOT_A_KEY` does not name by their exact value. */
const looseConstants = (constants) => constants.filter((c) => ![...KEY_FAMILIES.keys()].some((f) => covers(f, c.value)) && !NOT_A_KEY.has(c.value));

test("every exported constant with a key's shape falls in a pinned family", () => {
	const constants = keyShapedConstants(SOURCES);
	// Not vacuous: the scan sees the dollar counters' prefix, the defer records' key and a constant whose name says
	// nothing about a key (the failure hook's index of hosts).
	for (const value of ["budget:usd", "defer:job:", "hook:hosts"]) assert.ok(constants.some((c) => c.value === value), `the scan finds the constant ${value}`);
	// Planted: a key in a template literal is read like one in quotes, and a value that only STARTS with a `NOT_A_KEY`
	// entry ("model:" here) is still a key, since an entry excuses one exact value and never a family under it.
	const planted = keyShapedConstants([{ path: "planted", code: 'export const somethingElse = "brand-new:index";\nexport const ROSTER = `roster:all`;\nexport const MSG = "see: the docs";\nexport const MODEL_INDEX = "model:index";' }]);
	assert.deepEqual(planted.map((c) => c.value), ["brand-new:index", "roster:all", "model:index"], "the scan reads any name, quotes and template literals alike, and only a key-shaped value");
	assert.deepEqual(looseConstants(planted).map((c) => c.value), ["brand-new:index", "roster:all", "model:index"], "NOT_A_KEY excuses an exact value, never a key that starts with one");
	const loose = looseConstants(constants);
	assert.deepEqual(loose.map((c) => `${c.name} = "${c.value}" (${c.path})`), [], "a key constant outside every family: add its family to KEY_FAMILIES and the page, or say in NOT_A_KEY why it is no key");
	for (const value of NOT_A_KEY.keys()) assert.ok(constants.some((c) => c.value === value), `NOT_A_KEY's "${value}" is still an exported constant's value (remove it if not)`);
});
