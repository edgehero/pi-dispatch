import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, statSync, symlinkSync } from "node:fs";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { CHAIN_DEPTH_MAX_DEFAULT, CHAIN_MAX_PER_JOB_DEFAULT, DEFAULT_MODEL, DEFAULT_PROVIDER, accountTempRoot, configError, defaultLogsDir, defaultSandboxDir, defaultSettingsFile, ensureAccountTempRoot, ensureJobsDir, ensureSandboxDir, ensureUnderAccountRoot, globalExtensionsEnabled, jobsDirPath, legacyTempStateDir, loadConfig, loadGitLabAuth, logsDirPath, normalizeAppPrivateKey, underOsTempDir } from "../src/config.mjs";
import { FORGES, FORGE_KINDS } from "../src/forges.mjs";
import { CONTAINER_ENV_NAMES, RUNNER_ENV_NAMES } from "../src/reserved-env.mjs";
import { WAIT_INTERVAL_FLOOR_MS } from "../src/wait-for.mjs";
import { RUN_MIRROR_MAX_RUNS_DEFAULT } from "../src/retention.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

test("loads conservative defaults with an empty-ish env", () => {
	const c = loadConfig({});
	assert.equal(c.concurrency, 3);
	assert.equal(c.dailyCap, 25);
	assert.equal(c.weeklyCap, null, "the weekly ceiling defaults to disabled");
	assert.equal(c.monthlyCap, null, "the monthly ceiling defaults to disabled");
	assert.equal(c.softHoldPct, null, "the soft-hold band defaults to disabled");
	assert.equal(c.maxTokens, null, "the per-job token budget defaults to disabled");
	assert.equal(c.dailyTokenCap, null, "the daily token cap defaults to disabled");
	assert.equal(c.provider, "anthropic");
	assert.equal(c.model, "claude-sonnet-5-5"); // an exact model version, deterministic
	assert.equal(c.maxTurns, 30);
	assert.equal(c.valkeyUrl, "redis://127.0.0.1:6379");
	assert.equal(c.jobImage, "pi-job:latest");
	assert.ok(c.jobsDir.length > 0);
	assert.equal(c.triggersFile, null);
	assert.equal(c.schedulerStallMax, 2);
	assert.ok(c.logsDir.endsWith("/.pi-dispatch/logs"), c.logsDir); // the DURABLE root (issue #290), not the OS temp dir
	assert.equal(c.captureJobLogs, false);
	assert.equal(c.logRetentionDays, 30);
	assert.equal(c.jobIdleMinutes, 15);
	assert.equal(c.jobStallMinutes, 0, "no default ceiling on active work without a step");
	assert.equal(c.jobMaxMinutes, null);
});

test("job limits retain an explicitly configured stall timeout and wall-clock ceiling", () => {
	const c = loadConfig({ PI_JOB_STALL_MINUTES: "240", PI_JOB_MAX_MINUTES: "720" });
	assert.equal(c.jobStallMinutes, 240);
	assert.equal(c.jobMaxMinutes, 720);
});

test("AI-trigger / chaining knobs default conservatively", () => {
	const c = loadConfig({});
	assert.equal(c.chainDepthMax, 1);
	assert.equal(c.chainMaxPerJob, 2);
	assert.equal(c.dispatchRunPerHour, 3);
	assert.deepEqual(c.dispatchRunRoots, []);
});

test("the exported chain-cap defaults are the literals loadConfig uses (issue #54)", () => {
	// The admin's resolvePaths imports these so the graph never states a cap the worker does not
	// enforce. The literal assertions beside the loadConfig ones make widening either a reviewed edit:
	// change a number here on purpose and say why in the commit body.
	assert.equal(CHAIN_DEPTH_MAX_DEFAULT, 1);
	assert.equal(CHAIN_MAX_PER_JOB_DEFAULT, 2);
	const c = loadConfig({});
	assert.equal(c.chainDepthMax, CHAIN_DEPTH_MAX_DEFAULT);
	assert.equal(c.chainMaxPerJob, CHAIN_MAX_PER_JOB_DEFAULT);
});

test("chaining / dispatch knobs take explicit values", () => {
	const c = loadConfig({ PI_CHAIN_DEPTH_MAX: "3", PI_CHAIN_MAX_PER_JOB: "5", PI_DISPATCH_RUN_PER_HOUR: "10" });
	assert.equal(c.chainDepthMax, 3);
	assert.equal(c.chainMaxPerJob, 5);
	assert.equal(c.dispatchRunPerHour, 10);
});

test("chaining / dispatch knobs accept 0 as a kill-switch (nonNegativeInt)", () => {
	const c = loadConfig({ PI_CHAIN_DEPTH_MAX: "0", PI_CHAIN_MAX_PER_JOB: "0", PI_DISPATCH_RUN_PER_HOUR: "0" });
	assert.equal(c.chainDepthMax, 0);
	assert.equal(c.chainMaxPerJob, 0);
	assert.equal(c.dispatchRunPerHour, 0);
});

test("chaining / dispatch knobs reject negatives and non-integers as config errors", () => {
	for (const name of ["PI_CHAIN_DEPTH_MAX", "PI_CHAIN_MAX_PER_JOB", "PI_DISPATCH_RUN_PER_HOUR"]) {
		for (const bad of ["-1", "abc", "1.5"]) {
			assert.throws(() => loadConfig({ [name]: bad }), (e) => e.piDispatchConfig === true, `${name}=${bad}`);
		}
	}
});

test("PI_ON_FAILURE: unset is off, an absolute path is stored verbatim, a relative one refuses at boot (issue #288)", () => {
	assert.equal(loadConfig({}).onFailure, null, "unset means the hook is never constructed");
	assert.equal(loadConfig({ PI_ON_FAILURE: "" }).onFailure, null, "blank is unset, not an empty command");
	assert.equal(loadConfig({ PI_ON_FAILURE: "/opt/pi/notify.sh" }).onFailure, "/opt/pi/notify.sh");
	// Relative refuses LOUDLY: resolving it against a service manager's working directory would make the
	// hook fire or vanish depending on who started the worker, and a silently dropped hook is a
	// notification the operator believes is wired.
	assert.throws(() => loadConfig({ PI_ON_FAILURE: "notify.sh" }), (e) => e.piDispatchConfig === true && /PI_ON_FAILURE/.test(e.message));
	assert.throws(() => loadConfig({ PI_ON_FAILURE: "./notify.sh" }), (e) => e.piDispatchConfig === true);
	assert.equal(loadConfig({}).onFailureTimeoutMs, 10000);
	assert.equal(loadConfig({ PI_ON_FAILURE_TIMEOUT_MS: "5000" }).onFailureTimeoutMs, 5000);
	assert.throws(() => loadConfig({ PI_ON_FAILURE_TIMEOUT_MS: "junk" }), (e) => e.piDispatchConfig === true);
	assert.throws(() => loadConfig({ PI_ON_FAILURE_TIMEOUT_MS: "0" }), (e) => e.piDispatchConfig === true);
	// Issue #1326: its twin for what waits for a person, by the same rule and with a deadline of its own.
	assert.deepEqual([loadConfig({}).onNeedsPerson, loadConfig({ PI_ON_NEEDS_PERSON: "" }).onNeedsPerson, loadConfig({ PI_ON_NEEDS_PERSON: "/opt/pi/n.sh" }).onNeedsPerson], [null, null, "/opt/pi/n.sh"]);
	assert.throws(() => loadConfig({ PI_ON_NEEDS_PERSON: "n.sh" }), (e) => e.piDispatchConfig === true && /PI_ON_NEEDS_PERSON/.test(e.message));
	assert.deepEqual([loadConfig({}).onNeedsPersonTimeoutMs, loadConfig({ PI_ON_NEEDS_PERSON_TIMEOUT_MS: "5000" }).onNeedsPersonTimeoutMs], [10000, 5000]);
	assert.throws(() => loadConfig({ PI_ON_NEEDS_PERSON_TIMEOUT_MS: "0" }), (e) => e.piDispatchConfig === true);
});

test("dispatchRunRoots splits on path.delimiter, trims, drops empties", () => {
	assert.deepEqual(loadConfig({ PI_DISPATCH_RUN_ROOTS: ["/srv/a", "/srv/b"].join(delimiter) }).dispatchRunRoots, ["/srv/a", "/srv/b"]);
	assert.deepEqual(
		loadConfig({ PI_DISPATCH_RUN_ROOTS: `  /srv/a ${delimiter}${delimiter} /srv/b  ` }).dispatchRunRoots,
		["/srv/a", "/srv/b"],
	);
});

test("dispatchRunRoots defaults to [] and empty/whitespace yields [] (fail-closed)", () => {
	assert.deepEqual(loadConfig({}).dispatchRunRoots, []);
	assert.deepEqual(loadConfig({ PI_DISPATCH_RUN_ROOTS: "" }).dispatchRunRoots, []);
	assert.deepEqual(loadConfig({ PI_DISPATCH_RUN_ROOTS: `   ${delimiter}  ` }).dispatchRunRoots, []);
});

test("globalPiDir: unset is null; set-but-missing fails loud; set-and-existing returns the path", () => {
	assert.equal(loadConfig({}).globalPiDir, null);
	assert.throws(
		() => loadConfig({ PI_GLOBAL_PI_DIR: "/no/such/dir" }, { fileExists: () => false }),
		(e) => e.piDispatchConfig === true,
		"a PI_GLOBAL_PI_DIR that does not exist must refuse boot, not silently drop the operator's setup",
	);
	assert.equal(loadConfig({ PI_GLOBAL_PI_DIR: "/opt/pi-global" }, { fileExists: () => true }).globalPiDir, "/opt/pi-global");
	// PR #553's review: a relative value is the source of the job's `-v <dir>:/opt/pi-global:ro`, and it is resolved
	// differently by the worker and the container runtime. Refused at boot, naming the variable, even when a folder of
	// that name exists here.
	for (const dir of ["pi-global", "./pi-global", "../overlay"]) {
		assert.throws(() => loadConfig({ PI_GLOBAL_PI_DIR: dir }, { fileExists: () => true }), (e) => e.piDispatchConfig === true && /PI_GLOBAL_PI_DIR must be an absolute path/.test(e.message), dir);
	}
});

test("allowGlobalExtensions is ON by default -- the operator staged those extensions, so they load", () => {
	assert.equal(loadConfig({}).allowGlobalExtensions, true, "unset means LOAD: staging is the vetting step");
	assert.equal(loadConfig({ PI_GLOBAL_ALLOW_EXTENSIONS: "" }).allowGlobalExtensions, true, "empty is unset");
	assert.equal(loadConfig({ PI_GLOBAL_ALLOW_EXTENSIONS: "1" }).allowGlobalExtensions, true, "the legacy arming value still reads as ON");
});

test('allowGlobalExtensions: the exact string "0" is the opt-out', () => {
	assert.equal(loadConfig({ PI_GLOBAL_ALLOW_EXTENSIONS: "0" }).allowGlobalExtensions, false);
	assert.equal(globalExtensionsEnabled({ PI_GLOBAL_ALLOW_EXTENSIONS: "0" }), false, "the exported reading doctor uses agrees");
	assert.equal(globalExtensionsEnabled({}), true);
});

test("a malformed PI_GLOBAL_ALLOW_EXTENSIONS refuses boot -- it must never silently keep extensions loading", () => {
	// The strict parse is unchanged; what it protects has flipped. `false` is the value an operator writes
	// when they mean OFF, and a lenient read would leave their extensions running in every container while
	// they believed otherwise. Loud beats either default here.
	for (const bad of ["false", "true", "yes", "no", "2", " 0", "0 ", "off"]) {
		assert.throws(
			() => loadConfig({ PI_GLOBAL_ALLOW_EXTENSIONS: bad }),
			(e) => e.piDispatchConfig === true && /PI_GLOBAL_ALLOW_EXTENSIONS/.test(e.message),
			`PI_GLOBAL_ALLOW_EXTENSIONS=${JSON.stringify(bad)}`,
		);
	}
});

test("forwardEnv is a comma list of names -- trimmed, empties dropped, default []", () => {
	assert.deepEqual(loadConfig({}).forwardEnv, []);
	assert.deepEqual(loadConfig({ PI_FORWARD_ENV: "MY_KEY, OTHER ,,THIRD" }).forwardEnv, ["MY_KEY", "OTHER", "THIRD"]);
});

test("forwardEnv refuses GITHUB_TOKEN and GH_TOKEN at boot -- a forwarded operator token would override the mint", () => {
	for (const bad of ["GH_TOKEN", "GITHUB_TOKEN", "FOO,GH_TOKEN"]) {
		assert.throws(
			() => loadConfig({ PI_FORWARD_ENV: bad }),
			(e) => e.piDispatchConfig === true && /CONST-TOKEN-SCOPED-PER-JOB/.test(e.message),
			`PI_FORWARD_ENV=${bad}`,
		);
	}
});

test("forwardEnv refuses the App signing key -- worse in a container than the token it would mint", () => {
	for (const bad of ["GITHUB_APP_PRIVATE_KEY", "FOO,GITHUB_APP_PRIVATE_KEY,BAR"]) {
		assert.throws(
			() => loadConfig({ PI_FORWARD_ENV: bad }),
			(e) => e.piDispatchConfig === true && /every repository the App is installed on/.test(e.message),
			`PI_FORWARD_ENV=${bad}`,
		);
	}
	// The PATH is deliberately still forwardable: a path string with no mount behind it is inert in a
	// container, and a refusal that fires on harmless things stops being read.
	assert.deepEqual(loadConfig({ PI_FORWARD_ENV: "GITHUB_APP_PRIVATE_KEY_PATH" }).forwardEnv, ["GITHUB_APP_PRIVATE_KEY_PATH"]);
});

// Issue #468: the queue's password is the worker's alone, like the App's signing key: forwarded into a job container, it
// would hand an agent reading adversarial issue text the power to read, enqueue and delete this deployment's jobs.
test("forwardEnv refuses VALKEY_PASSWORD, and a trigger cannot bind that name either (#468)", async () => {
	for (const bad of ["VALKEY_PASSWORD", "FOO,VALKEY_PASSWORD", "GITHUB_APP_PRIVATE_KEY,VALKEY_PASSWORD"]) {
		assert.throws(
			() => loadConfig({ PI_FORWARD_ENV: bad }),
			(e) => e.piDispatchConfig === true && /must not forward .*VALKEY_PASSWORD -- .*the queue's password lets whoever holds it read, enqueue and delete this deployment's jobs, and a job container is the last place it belongs/.test(e.message),
			`PI_FORWARD_ENV=${bad}`,
		);
	}
	const { parseTriggers } = await import("../src/triggers.mjs");
	const label = { on: { type: "label", any: ["pi:x"] }, run: { kind: "github", flow: "fix", secrets: { VALKEY_PASSWORD: "op://a/b/c" } } };
	assert.throws(() => parseTriggers(JSON.stringify({ triggers: [label] }), "t.json"), /run\.secrets key "VALKEY_PASSWORD" is reserved/);
});

test("authFromPi defaults ON; only PI_AUTH_FROM_PI=0 forces env-only", () => {
	assert.equal(loadConfig({}).authFromPi, true, "reusing the pi login is the default — no flag needed");
	assert.equal(loadConfig({ PI_AUTH_FROM_PI: "1" }).authFromPi, true);
	assert.equal(loadConfig({ PI_AUTH_FROM_PI: "0" }).authFromPi, false, "explicit 0 forces env-only (fail-loud on a missing env key)");
	assert.equal(loadConfig({ PI_AUTH_FROM_PI: "yes" }).authFromPi, true, "any non-0 value keeps the default on");
});

test("run-history env overrides logsDir, captureJobLogs, and logRetentionDays", () => {
	const c = loadConfig({ PI_LOGS_DIR: "/x", PI_CAPTURE_JOB_LOGS: "1", PI_LOG_RETENTION_DAYS: "7" });
	assert.equal(c.logsDir, "/x");
	assert.equal(c.captureJobLogs, true);
	assert.equal(c.logRetentionDays, 7);
});

test("logsDir uses || so an empty PI_LOGS_DIR falls back to the default", () => {
	const c = loadConfig({ PI_LOGS_DIR: "" });
	assert.ok(c.logsDir.endsWith("/.pi-dispatch/logs"), c.logsDir); // the DURABLE root (issue #290), not the OS temp dir
});

test("captureJobLogs is strict: only \"1\" enables it, everything else stays off", () => {
	for (const off of ["0", "true", "yes", "", undefined]) {
		const c = loadConfig(off === undefined ? {} : { PI_CAPTURE_JOB_LOGS: off });
		assert.equal(c.captureJobLogs, false, `PI_CAPTURE_JOB_LOGS=${JSON.stringify(off)}`);
	}
});

test("runProgress is ON by default, \"0\" turns it off, any other value refuses to boot, and it is independent of liveTranscripts (#644)", () => {
	for (const on of [undefined, "", "1"]) assert.equal(loadConfig(on === undefined ? {} : { PI_RUN_PROGRESS: on }).runProgress, true, `PI_RUN_PROGRESS=${JSON.stringify(on)}`);
	assert.equal(loadConfig({ PI_RUN_PROGRESS: "0" }).runProgress, false);
	assert.deepEqual([loadConfig({ PI_LIVE_TRANSCRIPTS: "0" }).runProgress, loadConfig({ PI_RUN_PROGRESS: "0" }).liveTranscripts], [true, true]);
	for (const bad of ["false", "off", "yes", " 0", "2"]) assert.throws(() => loadConfig({ PI_RUN_PROGRESS: bad }), /invalid PI_RUN_PROGRESS/, bad);
});

test("liveTranscripts is ON by default, \"0\" turns it off, and any other value refuses to boot (#643)", () => {
	for (const on of [undefined, "", "1"]) assert.equal(loadConfig(on === undefined ? {} : { PI_LIVE_TRANSCRIPTS: on }).liveTranscripts, true, `PI_LIVE_TRANSCRIPTS=${JSON.stringify(on)}`);
	assert.equal(loadConfig({ PI_LIVE_TRANSCRIPTS: "0" }).liveTranscripts, false);
	for (const bad of ["false", "off", "no", "2"]) assert.throws(() => loadConfig({ PI_LIVE_TRANSCRIPTS: bad }), (e) => e.piDispatchConfig === true && /PI_LIVE_TRANSCRIPTS/.test(e.message), bad);
});

test("logRetentionDays accepts 0 (keep forever)", () => {
	const c = loadConfig({ PI_LOG_RETENTION_DAYS: "0" });
	assert.equal(c.logRetentionDays, 0);
});

test("logRetentionDays rejects negative and non-integer values as config errors", () => {
	for (const bad of ["-1", "abc", "1.5"]) {
		assert.throws(
			() => loadConfig({ PI_LOG_RETENTION_DAYS: bad }),
			(e) => e.piDispatchConfig === true,
			`PI_LOG_RETENTION_DAYS=${bad}`,
		);
	}
});

test("consoleAuditRetentionDays inherits PI_LOG_RETENTION_DAYS when unset or empty, 0 included, and takes its own value when set (#761)", () => {
	const both = (env) => {
		const c = loadConfig(env);
		return [c.logRetentionDays, c.consoleAuditRetentionDays];
	};
	assert.deepEqual(both({}), [30, 30], "unset: the run history's default");
	assert.deepEqual(both({ PI_LOG_RETENTION_DAYS: "7" }), [7, 7], "unset: the run history's own value");
	assert.deepEqual(both({ PI_LOG_RETENTION_DAYS: "0" }), [0, 0], "unset: keep-forever is inherited too");
	assert.deepEqual(both({ PI_LOG_RETENTION_DAYS: "7", PI_CONSOLE_AUDIT_RETENTION_DAYS: "" }), [7, 7], "empty is unset");
	assert.deepEqual(both({ PI_CONSOLE_AUDIT_RETENTION_DAYS: "0" }), [30, 0], "0 keeps the trail forever");
	assert.deepEqual(both({ PI_CONSOLE_AUDIT_RETENTION_DAYS: "365" }), [30, 365]);
	assert.deepEqual(both({ PI_LOG_RETENTION_DAYS: "0", PI_CONSOLE_AUDIT_RETENTION_DAYS: "30" }), [0, 30], "each on its own value");
	for (const bad of ["-1", "abc", "1.5"]) assert.throws(() => loadConfig({ PI_CONSOLE_AUDIT_RETENTION_DAYS: bad }), (e) => e.piDispatchConfig === true && e.message === `invalid PI_CONSOLE_AUDIT_RETENTION_DAYS: ${JSON.stringify(bad)} (want a non-negative integer)`, bad);
	// A bad run history value is still named as itself, not as the audit key that inherits it.
	assert.throws(() => loadConfig({ PI_LOG_RETENTION_DAYS: "abc" }), (e) => e.piDispatchConfig === true && /^invalid PI_LOG_RETENTION_DAYS:/.test(e.message));
});

test("runMirrorMaxRuns is 5000 unless set, takes 1000 to 20000, and refuses anything else naming the key (#761)", () => {
	assert.equal(loadConfig({}).runMirrorMaxRuns, RUN_MIRROR_MAX_RUNS_DEFAULT);
	assert.equal(RUN_MIRROR_MAX_RUNS_DEFAULT, 5000);
	assert.equal(loadConfig({ PI_RUN_MIRROR_MAX_RUNS: "" }).runMirrorMaxRuns, 5000, "empty is unset");
	for (const [raw, want] of [["1000", 1000], ["20000", 20000], ["7500", 7500]]) assert.equal(loadConfig({ PI_RUN_MIRROR_MAX_RUNS: raw }).runMirrorMaxRuns, want, raw);
	for (const bad of ["999", "20001", "abc", "1.5", "-1", "0"]) assert.throws(() => loadConfig({ PI_RUN_MIRROR_MAX_RUNS: bad }), (e) => e.piDispatchConfig === true && e.message === `invalid PI_RUN_MIRROR_MAX_RUNS: ${JSON.stringify(bad)} (want an integer 1000-20000)`, bad);
});

test("positiveInt is unchanged: a spend var of 0 still throws", () => {
	assert.throws(() => loadConfig({ PI_DAILY_CAP: "0" }), (e) => e.piDispatchConfig === true);
});

test("weekly/monthly ceilings take explicit positive values, and absence is disabled (null)", () => {
	const c = loadConfig({ PI_WEEKLY_CAP: "100", PI_MONTHLY_CAP: "400" });
	assert.equal(c.weeklyCap, 100);
	assert.equal(c.monthlyCap, 400);
	// empty string is also "disabled", not a parse error
	assert.equal(loadConfig({ PI_WEEKLY_CAP: "" }).weeklyCap, null);
});

test("weekly/monthly ceilings reject 0, negatives, and non-integers as config errors", () => {
	for (const name of ["PI_WEEKLY_CAP", "PI_MONTHLY_CAP"]) {
		for (const bad of ["0", "-1", "abc", "1.5"]) {
			assert.throws(() => loadConfig({ [name]: bad }), (e) => e.piDispatchConfig === true, `${name}=${bad}`);
		}
	}
});

test("soft-hold pct takes 1-99, defaults to disabled, and rejects out-of-range or non-integer", () => {
	assert.equal(loadConfig({ PI_SOFT_HOLD_PCT: "80" }).softHoldPct, 80);
	assert.equal(loadConfig({ PI_SOFT_HOLD_PCT: "1" }).softHoldPct, 1);
	assert.equal(loadConfig({ PI_SOFT_HOLD_PCT: "99" }).softHoldPct, 99);
	assert.equal(loadConfig({}).softHoldPct, null);
	assert.equal(loadConfig({ PI_SOFT_HOLD_PCT: "" }).softHoldPct, null);
	for (const bad of ["0", "100", "-5", "abc", "50.5"]) {
		assert.throws(() => loadConfig({ PI_SOFT_HOLD_PCT: bad }), (e) => e.piDispatchConfig === true, `PI_SOFT_HOLD_PCT=${bad}`);
	}
});

test("token controls take explicit positive values, default to disabled, and reject bad values", () => {
	const c = loadConfig({ PI_MAX_TOKENS: "500000", PI_DAILY_TOKEN_CAP: "20000000" });
	assert.equal(c.maxTokens, 500000, "per-job token budget from env");
	assert.equal(c.dailyTokenCap, 20000000, "daily token cap from env");
	assert.equal(loadConfig({}).maxTokens, null, "absence disables the per-job token budget");
	assert.equal(loadConfig({ PI_DAILY_TOKEN_CAP: "" }).dailyTokenCap, null, "empty string is disabled, not an error");
	for (const name of ["PI_MAX_TOKENS", "PI_DAILY_TOKEN_CAP"]) {
		for (const bad of ["0", "-1", "abc", "1.5"]) {
			assert.throws(() => loadConfig({ [name]: bad }), (e) => e.piDispatchConfig === true, `${name}=${bad}`);
		}
	}
});

test("the dollar cap (issue #501): PI_MAX_COST_USD is kept as written once it parses, unset or empty is null", () => {
	assert.equal(loadConfig({ PI_MAX_COST_USD: "2.50" }).maxCostUsd, "2.50", "as written, so env and the overlay carry one kind of value");
	assert.equal(loadConfig({ PI_MAX_COST_USD: "0.000001" }).maxCostUsd, "0.000001");
	assert.equal(loadConfig({}).maxCostUsd, null, "absent: no per-job dollar cap");
	assert.equal(loadConfig({ PI_MAX_COST_USD: "" }).maxCostUsd, null, "empty is unset, like every optional knob here");
	for (const key of ["dailyCostUsd", "weeklyCostUsd", "monthlyCostUsd"]) assert.equal(loadConfig({})[key], null, `${key} is off by default`);
});

test("the dollar settings refuse a malformed value at boot, naming the variable and never the value", () => {
	for (const name of ["PI_MAX_COST_USD", "PI_DAILY_COST_USD", "PI_WEEKLY_COST_USD", "PI_MONTHLY_COST_USD"]) {
		for (const bad of ["0", "-1", "abc", "1.1234567", "1e3", "1000001", " 2"]) {
			assert.throws(
				() => loadConfig({ PI_MAX_COST_USD: "5", [name]: bad }),
				(e) => e.piDispatchConfig === true && e.message.startsWith(`${name} must be a dollar amount`) && !e.message.includes(JSON.stringify(bad)),
				`${name}=${bad}`,
			);
		}
	}
});

test("a dollar window without PI_MAX_COST_USD refuses boot (the invariant), naming the window", () => {
	for (const name of ["PI_DAILY_COST_USD", "PI_WEEKLY_COST_USD", "PI_MONTHLY_COST_USD"]) {
		assert.throws(() => loadConfig({ [name]: "25" }), (e) => e.piDispatchConfig === true && e.message.startsWith(`${name} needs PI_MAX_COST_USD`), name);
	}
});

test("a dollar window with PI_MAX_COST_USD set loads, kept as written (issue #501, the windows are enforced)", () => {
	const keys = { PI_DAILY_COST_USD: "dailyCostUsd", PI_WEEKLY_COST_USD: "weeklyCostUsd", PI_MONTHLY_COST_USD: "monthlyCostUsd" };
	for (const [name, key] of Object.entries(keys)) {
		const c = loadConfig({ PI_MAX_COST_USD: "2", [name]: "25.50" });
		assert.equal(c[key], "25.50", name);
	}
	const all = loadConfig({ PI_MAX_COST_USD: "2", PI_DAILY_COST_USD: "10", PI_WEEKLY_COST_USD: "50", PI_MONTHLY_COST_USD: "150" });
	assert.deepEqual([all.maxCostUsd, all.dailyCostUsd, all.weeklyCostUsd, all.monthlyCostUsd], ["2", "10", "50", "150"]);
	assert.equal(loadConfig({ PI_MAX_COST_USD: "2", PI_DAILY_COST_USD: "" }).dailyCostUsd, null, "an empty window is unset");
	assert.throws(() => loadConfig({ PI_MAX_COST_USD: "2", PI_DAILY_COST_USD: "1.1234567" }), (e) => e.piDispatchConfig === true && e.message.startsWith("PI_DAILY_COST_USD must be"), "a malformed window is still refused by name");
});

test("env overrides every field", () => {
	const c = loadConfig({
		VALKEY_URL: "redis://valkey:6379",
		PI_CONCURRENCY: "6",
		PI_DAILY_CAP: "100",
		PI_PROVIDER: "openai",
		PI_MODEL: "gpt-x",
		PI_MAX_TURNS: "50",
		PI_JOB_IMAGE: "pi-job:0.1.0",
		PI_JOBS_DIR: "/srv/jobs",
	});
	assert.equal(c.concurrency, 6);
	assert.equal(c.dailyCap, 100);
	assert.equal(c.provider, "openai");
	assert.equal(c.model, "gpt-x");
	assert.equal(c.jobsDir, "/srv/jobs");
});

// Issue #471: PI_JOB_IMAGE is judged at boot by the one image rule run.image is (image-ref.mjs), a config error (the
// CLI's exit 2) naming the key; before #471 a dash-leading value booted and every job handed docker a flag.
test("PI_JOB_IMAGE is refused at boot, naming the key, by the same rule run.image is (#471)", () => {
	for (const bad of ["--privileged", " pi-job:latest", "pi-job:latest ", "   ", "pi\u001b[2Jjob"]) {
		assert.throws(() => loadConfig({ PI_JOB_IMAGE: bad }), (e) => e.piDispatchConfig === true && /^PI_JOB_IMAGE must /.test(e.message), JSON.stringify(bad));
	}
	assert.equal(loadConfig({ PI_JOB_IMAGE: "" }).jobImage, "pi-job:latest", "empty is the default, as before");
	assert.equal(loadConfig({}).jobImage, "pi-job:latest");
	for (const ok of ["registry.internal:5000/team/img:1.2", "ghcr.io/org/img@sha256:abc", "img"]) assert.equal(loadConfig({ PI_JOB_IMAGE: ok }).jobImage, ok);
});

test("one image rule: run.image, PI_JOB_IMAGE and doctor refuse exactly the same values (#471)", async () => {
	const { parseTriggers } = await import("../src/triggers.mjs");
	const { jobImageOf } = await import("../src/doctor.mjs");
	const trigger = (image) => JSON.stringify({ triggers: [{ on: { type: "cron", id: "n", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv/r", flow: "f", task: "t", image } }] });
	for (const value of ["--x", " a", "a ", "a\u0007b", "a\u009bb", "ok:1", "reg:5000/a/b@sha256:0"]) {
		const worker = (() => { try { loadConfig({ PI_JOB_IMAGE: value }); return true; } catch { return false; } })();
		const triggers = (() => { try { parseTriggers(trigger(value), "/t.json"); return true; } catch { return false; } })();
		const doctor = jobImageOf({ PI_JOB_IMAGE: value }).refused === null;
		assert.deepEqual([worker, triggers, doctor], [worker, worker, worker], `${JSON.stringify(value)}: worker ${worker}, run.image ${triggers}, doctor ${doctor}`);
	}
});

test("a malformed integer is a config error, not a silent NaN", () => {
	for (const bad of ["0", "-1", "3.5", "abc", "3x"]) {
		assert.throws(() => loadConfig({ PI_CONCURRENCY: bad }), (e) => e.piDispatchConfig === true, `PI_CONCURRENCY=${bad}`);
	}
});

test("cap 0 is rejected -- it would fail closed, and is more likely a typo than intent", () => {
	assert.throws(() => loadConfig({ PI_DAILY_CAP: "0" }), (e) => e.piDispatchConfig === true);
});

test("scheduler stall max 0 is rejected -- a 0 threshold would fail closed", () => {
	assert.throws(() => loadConfig({ PI_SCHEDULER_STALL_MAX: "0" }), (e) => e.piDispatchConfig === true);
});

test("scheduler stall max non-integer is a config error, not a silent NaN", () => {
	assert.throws(() => loadConfig({ PI_SCHEDULER_STALL_MAX: "abc" }), (e) => e.piDispatchConfig === true);
});

test("triggers file is honored verbatim -- no default path, null means cron disabled", () => {
	const c = loadConfig({ PI_TRIGGERS_FILE: "/abs/x.json" });
	assert.equal(c.triggersFile, "/abs/x.json");
});

test("scoped-limits file is honored verbatim -- no default path, null means no scoped limits", () => {
	assert.equal(loadConfig({}).scopedLimitsFile, null);
	const c = loadConfig({ PI_SCOPED_LIMITS_FILE: "/abs/scoped-limits.json" });
	assert.equal(c.scopedLimitsFile, "/abs/scoped-limits.json");
});

test("projects file is honored verbatim: no default path, null means no projects, and an empty value is kept (#499)", () => {
	assert.equal(loadConfig({}).projectsFile, null);
	assert.equal(loadConfig({ PI_PROJECTS_FILE: "/abs/projects.json" }).projectsFile, "/abs/projects.json");
	assert.equal(loadConfig({ PI_PROJECTS_FILE: "" }).projectsFile, "", "?? keeps an empty value, so the boot load refuses it");
});

test("model-endpoints file: null means the deployment folder's model-endpoints.json, and an empty value is kept (#503)", () => {
	assert.equal(loadConfig({}).modelEndpointsFile, null);
	assert.equal(loadConfig({ PI_MODEL_ENDPOINTS_FILE: "/abs/eps.json" }).modelEndpointsFile, "/abs/eps.json");
	assert.equal(loadConfig({ PI_MODEL_ENDPOINTS_FILE: "" }).modelEndpointsFile, "", "`??`: the loader refuses an empty value rather than reading the default");
});

test("PI_FORWARD_ENV refuses PI_DISPATCH_KEYLESS, egress on or off, and a trigger cannot bind it either (#503)", () => {
	for (const env of [{}, { PI_EGRESS: "0" }]) {
		for (const list of ["PI_DISPATCH_KEYLESS", "FOO,PI_DISPATCH_KEYLESS"]) {
			assert.throws(
				() => loadConfig({ ...env, PI_FORWARD_ENV: list }),
				(e) => e.piDispatchConfig === true && /PI_FORWARD_ENV must not forward PI_DISPATCH_KEYLESS -- the worker sets it itself/.test(e.message),
				`${list} ${JSON.stringify(env)}`,
			);
		}
	}
	assert.deepEqual(loadConfig({ PI_FORWARD_ENV: "OLLAMA_API_KEY" }).forwardEnv, ["OLLAMA_API_KEY"], "an ordinary name still forwards");
	assert.ok(CONTAINER_ENV_NAMES.has("PI_DISPATCH_KEYLESS"), "reserved, so run.secrets cannot bind it (triggers.test.mjs drives the refusal over the whole set)");
});

test("PI_ALLOWED_MODELS: unset or empty is unrestricted, a list is read verbatim, a malformed or spaced one refuses the boot (#502)", () => {
	assert.equal(loadConfig({}).allowedModels, null);
	assert.equal(loadConfig({ PI_ALLOWED_MODELS: "" }).allowedModels, null, "an empty .env line is how a template says unset");
	assert.deepEqual(loadConfig({ PI_ALLOWED_MODELS: "anthropic/claude-x,openrouter/~anthropic/Claude-y" }).allowedModels, ["anthropic/claude-x", "openrouter/~anthropic/Claude-y"], "verbatim, case kept");
	// Any whitespace refuses the boot (PR #536's lab review): a sourcing shell cuts `a/b, c/d` at the space and leaves
	// the variable UNSET, so the same line must not mean a list under systemd and no list under launchd.
	for (const spaced of ["anthropic/claude-x, openai/gpt-x", " anthropic/claude-x", "anthropic/claude-x\t", "   "]) {
		assert.throws(() => loadConfig({ PI_ALLOWED_MODELS: spaced }), (e) => e.piDispatchConfig === true && /write the list with no spaces/.test(e.message), JSON.stringify(spaced));
	}
	for (const bad of ["anthropic", "a/b,,c/d", "a/b,", "a/b,A/B", Array.from({ length: 17 }, (_, i) => `a/m${i}`).join(","), "a/\u212A"]) {
		assert.throws(() => loadConfig({ PI_ALLOWED_MODELS: bad }), (e) => e.piDispatchConfig === true && /^invalid PI_ALLOWED_MODELS: the list /.test(e.message), JSON.stringify(bad));
	}
});

// Issue #673: PI_MODEL and PI_PROVIDER are held to the trigger's model-id and provider-id shape, so a run on the env
// default is one the console's runs filter can find. Set and wrong (empty included) refuses the boot, naming the shape
// and never the value; unset is the default; a good value is kept in its original case, since pi resolves ids exactly.
test("PI_MODEL and PI_PROVIDER: a value outside the id shape refuses the boot, never echoed; every catalog id loads, case kept (#673)", async () => {
	const { listPricedModels } = await import("../src/pricing.mjs");
	const priced = listPricedModels();
	const base = loadConfig({});
	assert.equal(base.model, DEFAULT_MODEL, "unset is the default model");
	assert.equal(base.provider, DEFAULT_PROVIDER, "unset is the default provider");
	assert.equal(loadConfig({ PI_MODEL: DEFAULT_MODEL, PI_PROVIDER: DEFAULT_PROVIDER }).model, DEFAULT_MODEL, "the defaults pass their own rule");
	const models = [...new Set(priced.map((m) => m.id))];
	assert.ok(models.some((id) => id !== id.toLowerCase()), "the catalog holds an uppercase id, so case keeping is proved");
	for (const id of models) assert.equal(loadConfig({ PI_MODEL: id }).model, id, `PI_MODEL ${id} loads as written`);
	for (const id of new Set(priced.map((m) => m.provider))) assert.equal(loadConfig({ PI_PROVIDER: id }).provider, id, `PI_PROVIDER ${id} loads as written`);
	const MODEL_SAYS = "invalid PI_MODEL: it must be a model id of 1 to 64 characters: letters, digits and . _ - : / @, starting with a letter or digit (or ~ or @ then one) (leave it unset for the default)";
	const PROVIDER_SAYS = "invalid PI_PROVIDER: it must be a provider id of 1 to 64 characters: letters, digits, dot, dash and underscore, starting with a letter or digit (leave it unset for the default)";
	for (const bad of ["", "Claude Sonnet", "a+b", "x".repeat(65), "a~b", " claude-x", "claude-x\n", "\u212Aimi"]) {
		assert.throws(() => loadConfig({ PI_MODEL: bad }), (e) => e.piDispatchConfig === true && e.message === MODEL_SAYS, `PI_MODEL ${JSON.stringify(bad)}`);
	}
	for (const bad of ["", "Open AI", "a+b", "x".repeat(65), "a~b", "a/b", "a:b", "@a"]) {
		assert.throws(() => loadConfig({ PI_PROVIDER: bad }), (e) => e.piDispatchConfig === true && e.message === PROVIDER_SAYS, `PI_PROVIDER ${JSON.stringify(bad)}`);
	}
});

test("PI_FORWARD_ENV refuses every name the worker writes into a job's container, HOME excepted (#502)", () => {
	// A forwarded host value lands AFTER the worker's own write and replaces it: PI_MODEL would run a model the
	// pre-spend gates never checked, PI_ALLOWED_MODELS would swap a trigger's list for the deployment's.
	const owned = [...CONTAINER_ENV_NAMES].filter((n) => n !== "HOME" && n !== "PI_DISPATCH_KEYLESS");
	assert.ok(owned.includes("PI_MODEL") && owned.includes("PI_PROVIDER") && owned.includes("PI_ALLOWED_MODELS"), "the set the rule covers is the closed map's own");
	for (const env of [{}, { PI_EGRESS: "0" }]) {
		for (const name of owned) {
			assert.throws(() => loadConfig({ ...env, PI_FORWARD_ENV: `FOO,${name}` }), (e) => e.piDispatchConfig === true && new RegExp(`PI_FORWARD_ENV must not forward ${name} -- the worker writes it into every job's container itself`).test(e.message), name);
		}
	}
	// Issue #918: and every private endpoint variable, a prefix the worker writes per granted endpoint.
	for (const name of ["PI_DISPATCH_ENDPOINT_DEV_BOARD_HOST", "PI_DISPATCH_ENDPOINT_X_PORT"]) {
		assert.throws(() => loadConfig({ PI_FORWARD_ENV: `FOO,${name}` }), (e) => e.piDispatchConfig === true && new RegExp(`PI_FORWARD_ENV must not forward ${name} -- the worker writes it into every job's container itself`).test(e.message), name);
	}
	// HOME stays forwardable: the job-user path overrides it beside --user and says so at boot.
	assert.deepEqual(loadConfig({ PI_FORWARD_ENV: "HOME" }).forwardEnv, ["HOME"]);
});

test("PI_FORWARD_ENV refuses the two names the runner sets for its child processes (issue #500)", () => {
	assert.deepEqual([...RUNNER_ENV_NAMES].sort(), ["PI_DISPATCH_CHILD_LEDGER", "PI_DISPATCH_PRICE_TABLE", "PI_DISPATCH_RUNNER_PID"]);
	for (const env of [{}, { PI_EGRESS: "0" }]) {
		for (const name of RUNNER_ENV_NAMES) {
			assert.throws(() => loadConfig({ ...env, PI_FORWARD_ENV: `FOO,${name}` }), (e) => e.piDispatchConfig === true && new RegExp(`PI_FORWARD_ENV must not forward ${name} -- the job's runner sets it inside the container`).test(e.message), name);
		}
	}
});

test("the allowed-model list is env only: no settings-overlay key can carry it (#502)", async () => {
	const { KNOWN_KEYS } = await import("../src/runtime-settings.mjs");
	for (const key of ["models", "allowedModels"]) assert.equal(KNOWN_KEYS.includes(key), false, `${key} must not be an overlay key, which dispatch_set writes`);
});

test("configError is tagged for clean CLI reporting", () => {
	assert.equal(configError("x").piDispatchConfig, true);
});

test("github auth defaults to gh source with no extra required vars", () => {
	const c = loadConfig({});
	assert.equal(c.github.source, "gh");
	assert.equal(c.github.patVar, "GITHUB_PAT");
});

test("source=pat with empty or absent PAT is a config error", () => {
	assert.throws(
		() => loadConfig({ GITHUB_AUTH_SOURCE: "pat" }),
		(e) => e.piDispatchConfig === true,
	);
	assert.throws(
		() => loadConfig({ GITHUB_AUTH_SOURCE: "pat", GITHUB_PAT: "   " }),
		(e) => e.piDispatchConfig === true,
	);
});

test("source=pat with a non-empty PAT parses and echoes patVar", () => {
	const c = loadConfig({ GITHUB_AUTH_SOURCE: "pat", GITHUB_PAT: "ghp_x" });
	assert.equal(c.github.source, "pat");
	assert.equal(c.github.patVar, "GITHUB_PAT");
});

test("unknown GITHUB_AUTH_SOURCE is a config error", () => {
	assert.throws(
		() => loadConfig({ GITHUB_AUTH_SOURCE: "oauth" }),
		(e) => e.piDispatchConfig === true,
	);
});

test("source=app missing installationId or privateKeyPath is a config error", () => {
	assert.throws(
		() => loadConfig({ GITHUB_AUTH_SOURCE: "app", GITHUB_APP_ID: "1", GITHUB_APP_PRIVATE_KEY_PATH: "/k.pem" }),
		(e) => e.piDispatchConfig === true,
	);
	assert.throws(
		() => loadConfig({ GITHUB_AUTH_SOURCE: "app", GITHUB_APP_ID: "1", GITHUB_APP_INSTALLATION_ID: "2" }),
		(e) => e.piDispatchConfig === true,
	);
});

test("source=app with all vars present but a missing key file is a config error", () => {
	assert.throws(
		() =>
			loadConfig(
				{
					GITHUB_AUTH_SOURCE: "app",
					GITHUB_APP_ID: "1",
					GITHUB_APP_INSTALLATION_ID: "2",
					GITHUB_APP_PRIVATE_KEY_PATH: "/nope.pem",
				},
				{ fileExists: () => false },
			),
		(e) => e.piDispatchConfig === true,
	);
});

// -- the App key as a VALUE (issue #208) ---------------------------------------------------------------
//
// A deployment fed by a secrets manager can supply every other secret as an environment value; the App
// key was the one that had to be a file (docs/secrets.md). These pin the contract: exactly one source,
// one normalisation rule, a shape check at load, and never the key in a message.

const PEM = "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEAsecret\n-----END RSA PRIVATE KEY-----";
const appEnvBase = { GITHUB_AUTH_SOURCE: "app", GITHUB_APP_ID: "1", GITHUB_APP_INSTALLATION_ID: "2" };

test("source=app takes the key inline, with no key file anywhere", () => {
	const c = loadConfig({ ...appEnvBase, GITHUB_APP_PRIVATE_KEY: PEM }, { fileExists: () => false });
	assert.equal(c.github.privateKey, PEM, "carried verbatim -- real newlines need no normalising");
	assert.equal(c.github.privateKeyPath, undefined, "and no path is invented for it");
});

test("a flattened key (literal backslash-n, no real newline) is unescaped -- one unambiguous rule", () => {
	const flat = PEM.replace(/\n/g, "\\n");
	assert.ok(!flat.includes("\n"), "the fixture really is single-line");
	const c = loadConfig({ ...appEnvBase, GITHUB_APP_PRIVATE_KEY: flat }, { fileExists: () => false });
	assert.equal(c.github.privateKey, PEM, "a .env line and a manager UI both produce this shape");
});

test("both key sources set is a refusal, not a precedence rule", () => {
	assert.throws(
		() => loadConfig({ ...appEnvBase, GITHUB_APP_PRIVATE_KEY: PEM, GITHUB_APP_PRIVATE_KEY_PATH: "/k.pem" }, { fileExists: () => true }),
		(e) => e.piDispatchConfig === true && /both set/.test(e.message),
		"two places holding one signing key disagree eventually, and the winner should not be folklore",
	);
});

test("source=app with neither key source names both ways to supply it", () => {
	assert.throws(
		() => loadConfig({ ...appEnvBase }, { fileExists: () => true }),
		(e) => e.piDispatchConfig === true && /GITHUB_APP_PRIVATE_KEY_PATH \(or GITHUB_APP_PRIVATE_KEY\)/.test(e.message),
	);
});

test("an inline key that is not a PEM refuses at load, and the refusal never quotes it", () => {
	const junk = "not-a-pem-but-still-a-secret-9f3a";
	assert.throws(
		() => loadConfig({ ...appEnvBase, GITHUB_APP_PRIVATE_KEY: junk }, { fileExists: () => false }),
		(e) => e.piDispatchConfig === true && /not a PEM private key/.test(e.message) && !e.message.includes(junk),
		"a truncated paste must fail here, not at the first mint with a crypto error naming nothing",
	);
});

test("a blank inline key reads as unset, so a scaffolded .env line never shadows the path", () => {
	const c = loadConfig({ ...appEnvBase, GITHUB_APP_PRIVATE_KEY: "   ", GITHUB_APP_PRIVATE_KEY_PATH: "/k.pem" }, { fileExists: () => true });
	assert.equal(c.github.privateKey, null);
	assert.equal(c.github.privateKeyPath, "/k.pem", "the empty line is not 'both set', and does not win");
});

test("normalizeAppPrivateKey: blank is null, a real PEM is untouched, a mixed value is left alone", () => {
	assert.equal(normalizeAppPrivateKey(undefined), null);
	assert.equal(normalizeAppPrivateKey("  "), null);
	assert.equal(normalizeAppPrivateKey(PEM), PEM, "verbatim once trimmed");
	// A value that already has real newlines is NOT unescaped, even if it also contains a backslash-n:
	// the rule fires only on the unambiguous case, so nothing can mangle a key that was already correct.
	const withBoth = "-----BEGIN PRIVATE KEY-----\nline\\nstill\n-----END PRIVATE KEY-----";
	assert.equal(normalizeAppPrivateKey(withBoth), withBoth);
});

test("source=app with all vars present and key file present parses the exact block shape", () => {
	const c = loadConfig(
		{
			GITHUB_AUTH_SOURCE: "app",
			GITHUB_APP_ID: "1",
			GITHUB_APP_INSTALLATION_ID: "2",
			GITHUB_APP_PRIVATE_KEY_PATH: "/k.pem",
		},
		{ fileExists: () => true },
	);
	assert.deepEqual(c.github, {
		source: "app",
		patVar: "GITHUB_PAT",
		appId: "1",
		installationId: "2",
		privateKeyPath: "/k.pem",
		// Null because this deployment supplies the key as a FILE. Present in the shape either way, so an
		// inline deployment and a path deployment are the same object with one field swapped, and neither
		// consumer has to ask which kind it is holding.
		privateKey: null,
		// The gh-source resume escape hatch (PI_SESSIONS_ALLOW_GH_SOURCE), carried on the block so
		// makeGitHubAuth reads it without a second env lookup. False here: unset means the refusal is armed.
		allowGhResume: false,
	});
});

test("custom GITHUB_PAT_VAR reads the named env var for the PAT", () => {
	const c = loadConfig({ GITHUB_AUTH_SOURCE: "pat", GITHUB_PAT_VAR: "MY_PAT", MY_PAT: "ghp_y" });
	assert.equal(c.github.patVar, "MY_PAT");
	assert.throws(
		() => loadConfig({ GITHUB_AUTH_SOURCE: "pat", GITHUB_PAT_VAR: "MY_PAT" }),
		(e) => e.piDispatchConfig === true,
	);
});

test("PI_FORWARD_ENV refuses every name any forge's mint can write -- read off the table, not a copy of it", () => {
	// Forwarding one would override the per-job mint with a broader, longer-lived operator credential --
	// silently, and in the direction that matters (CONST-TOKEN-SCOPED-PER-JOB).
	//
	// The names come FROM the forge table rather than being listed here, so this test cannot pass while
	// the refusal set has fallen behind the mint. A hand-written list would keep passing on exactly the
	// four names it knew about and say nothing about a fifth.
	for (const name of FORGE_KINDS.flatMap((kind) => FORGES[kind].tokenVars)) {
		assert.throws(
			() => loadConfig({ PI_FORWARD_ENV: `SOME_KEY,${name}` }),
			(e) => e.piDispatchConfig === true && e.message.includes(name),
			`${name} must be refused at load`,
		);
	}
});

test("PI_FORWARD_ENV refuses every receiver-only credential, read off the table (OQ-043)", () => {
	for (const name of FORGE_KINDS.flatMap((kind) => FORGES[kind].receiverOnlyVars)) {
		assert.throws(
			() => loadConfig({ PI_FORWARD_ENV: `SOME_KEY,${name}` }),
			(e) => e.piDispatchConfig === true && e.message.includes(name) && e.message.includes("OQ-043"),
			`${name} must be refused at load`,
		);
	}
	assert.ok(FORGES.forgejo.receiverOnlyVars.includes("FORGEJO_PERMISSION_TOKEN"), "the fixture must not be vacuous");
});

test("loadGitLabAuth is null without a token, and refuses any source other than pat", () => {
	assert.equal(loadGitLabAuth({}), null, "no token means no gitlab forge at all");
	assert.deepEqual(loadGitLabAuth({ GITLAB_TOKEN: "glpat-x" }), { source: "pat", apiUrl: "https://gitlab.com", tokenVar: "GITLAB_TOKEN" });
	assert.equal(loadGitLabAuth({ GITLAB_TOKEN: "glpat-x", GITLAB_URL: "https://gl.internal" }).apiUrl, "https://gl.internal");
	// There is no stronger source to fall back to, so naming one is a mistake worth refusing rather than
	// silently ignoring.
	assert.throws(() => loadGitLabAuth({ GITLAB_TOKEN: "glpat-x", GITLAB_AUTH_SOURCE: "app" }), (e) => e.piDispatchConfig === true);
});

// --- REQ-EGRESS-ALLOWLIST -----------------------------------------------------------------------------

test("PI_EGRESS is an opt-OUT: the bounded posture is the default, and a typo never weakens it", () => {
	// The polarity, and it is the decision rather than a detail. A control that ships off is a control
	// nobody enabled, which is the state OQ-004 spent a year in: a disclosure with a dead end at the end of
	// it. Unset, "" and "1" all mean ON -- exactly PI_GLOBAL_ALLOW_EXTENSIONS' shape, one knob over.
	assert.equal(loadConfig({}).egress, true, "unset is ON");
	assert.equal(loadConfig({ PI_EGRESS: "" }).egress, true, "empty is ON");
	assert.equal(loadConfig({ PI_EGRESS: "1" }).egress, true);
	assert.equal(loadConfig({ PI_EGRESS: "0" }).egress, false, "only an explicit 0 turns it off");
	// A typo must never silently produce the OPEN posture while an operator believes they are bounded:
	// they would then be in a worse position than one who knows they have no policy, because the belief
	// displaces the credential bound that is actually holding.
	for (const bad of ["true", "yes", "on", "2"]) {
		assert.throws(() => loadConfig({ PI_EGRESS: bad }), /PI_EGRESS must be exactly/, `${bad} must not be guessed`);
	}
});

test("the egress proxy name is overridable, and an empty value falls back rather than throwing later", () => {
	assert.equal(loadConfig({}).egressProxy, "pi-dispatch-egress-proxy");
	assert.equal(loadConfig({ PI_EGRESS_PROXY: "my-egress" }).egressProxy, "my-egress");
	assert.equal(loadConfig({ PI_EGRESS_PROXY: "" }).egressProxy, "pi-dispatch-egress-proxy", "|| not ??, like jobImage");
});

test("PI_FORWARD_ENV refuses the policy's own variables WHILE ARMED, and permits them otherwise", () => {
	// Conditional deliberately: with no policy these are an ordinary escape hatch, and docs/egress.md still
	// documents the manual form that uses them. With a policy, a forwarded value would point every job at
	// an operator's own proxy instead of the one attached to this job's network -- and would read exactly
	// like the control working, which is the failure class this file already refuses for the minted token.
	for (const name of ["HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "NODE_USE_ENV_PROXY"]) {
		assert.throws(
			() => loadConfig({ PI_FORWARD_ENV: name }), // armed by default now
			/must not forward .* while the egress policy is armed/,
			`${name} must be refused while the policy is armed`,
		);
		assert.deepEqual(loadConfig({ PI_EGRESS: "0", PI_FORWARD_ENV: name }).forwardEnv, [name], `${name} is fine with no policy`);
	}
});


test("the session-store bounds default to their shipped values, pinned as literals", () => {
	// LITERAL numbers, not expressions derived from the constants they pin: a test that says
	// `c.sessionMaxBytes === 8 * 1024 * 1024` is correct at every value and therefore blind to a change in
	// THAT value, which is the one thing it exists to catch.
	const c = loadConfig({});
	assert.equal(c.sessionsTtlDays, 14);
	assert.equal(c.sessionMaxBytes, 8388608);
	assert.equal(c.sessionMaxAgeDays, 0, "the conversation-age bound is OFF unless an operator chooses an age");
	assert.equal(c.sessionMaxResumeChain, 0, "and so is the chain bound");
	assert.equal(c.sessionMaxContextPct, null, "the context bound is absent rather than 0: 0% would mean never resume anything");
	assert.equal(c.sessionsDir, null, "no default: unset means the feature is unavailable, not defaulted into a temp dir");
});

test("PI_CHECKPOINTS_DIR resolves, defaults inside the session store, and is null when neither is set (#645)", async () => {
	const { CHECKPOINTS_SUBDIR, checkpointsDirPath } = await import("../src/config.mjs");
	const { resolve } = await import("node:path");
	assert.equal(CHECKPOINTS_SUBDIR, ".checkpoints", "a DOT name, which the session reaper skips silently");
	assert.equal(loadConfig({}).checkpointsDir, null, "no store chosen, so nowhere to write: never a temp-dir default");
	assert.equal(loadConfig({ PI_SESSIONS_DIR: "/srv/pi-sessions" }).checkpointsDir, "/srv/pi-sessions/.checkpoints");
	assert.equal(loadConfig({ PI_SESSIONS_DIR: "/srv/pi-sessions", PI_CHECKPOINTS_DIR: "/srv/ckpt" }).checkpointsDir, "/srv/ckpt", "the explicit one wins");
	assert.equal(loadConfig({ PI_CHECKPOINTS_DIR: "/srv/ckpt" }).checkpointsDir, "/srv/ckpt", "and needs no session store");
	assert.equal(checkpointsDirPath({ PI_CHECKPOINTS_DIR: "rel/ckpt" }), resolve("rel/ckpt"), "resolved, so doctor and the worker name one absolute path");
	assert.equal(checkpointsDirPath({ PI_SESSIONS_DIR: "", PI_CHECKPOINTS_DIR: "" }), null, "empty is unset");
});

test("a checkpoint store that collides with the session store is refused at load, naming both keys (#645)", async () => {
	const { checkpointStoreCollision } = await import("../src/config.mjs");
	const key = "0123456789abcdef0123456789abcdef";
	assert.equal(checkpointStoreCollision(null, "/srv/s"), null, "no session store, nothing to collide with");
	const refused = [
		[{ PI_SESSIONS_DIR: "/srv/s", PI_CHECKPOINTS_DIR: "/srv/s" }, /same directory/],
		[{ PI_SESSIONS_DIR: "/srv/s", PI_CHECKPOINTS_DIR: "/srv/s/" }, /same directory/],
		[{ PI_SESSIONS_DIR: "/srv/s/inner", PI_CHECKPOINTS_DIR: "/srv/s" }, /session store is inside the checkpoint store/],
		[{ PI_SESSIONS_DIR: "/srv/s", PI_CHECKPOINTS_DIR: `/srv/s/${key}` }, /inside a session key's directory/],
		[{ PI_SESSIONS_DIR: "/srv/s", PI_CHECKPOINTS_DIR: `/srv/s/${key}/deeper` }, /inside a session key's directory/],
		// A child literally named `..notes` is inside: `..` counts only as a whole path segment.
		[{ PI_SESSIONS_DIR: "/srv/s/..notes", PI_CHECKPOINTS_DIR: "/srv/s" }, /session store is inside the checkpoint store/],
	];
	for (const [env, why] of refused) {
		assert.throws(
			() => loadConfig(env),
			(e) => e.piDispatchConfig === true && /PI_CHECKPOINTS_DIR/.test(e.message) && /PI_SESSIONS_DIR/.test(e.message) && why.test(e.message) && /point it at a directory outside PI_SESSIONS_DIR/.test(e.message),
			JSON.stringify(env),
		);
	}
	for (const env of [
		{ PI_SESSIONS_DIR: "/srv/s" },
		{ PI_SESSIONS_DIR: "/srv/s", PI_CHECKPOINTS_DIR: "/srv/s/.checkpoints" },
		{ PI_SESSIONS_DIR: "/srv/s", PI_CHECKPOINTS_DIR: "/srv/s/checkpoints" },
		{ PI_SESSIONS_DIR: "/srv/s", PI_CHECKPOINTS_DIR: `/srv/s/${key.toUpperCase()}` },
		{ PI_SESSIONS_DIR: "/srv/s", PI_CHECKPOINTS_DIR: "/srv/s2" },
		{ PI_CHECKPOINTS_DIR: "/srv/s" },
	]) {
		assert.doesNotThrow(() => loadConfig(env), JSON.stringify(env));
	}
});

test("the session-store bounds take explicit values and accept their 0 sentinels", () => {
	const set = loadConfig({ PI_SESSIONS_TTL_DAYS: "7", PI_SESSION_MAX_BYTES: "1024", PI_SESSION_MAX_AGE_DAYS: "30", PI_SESSION_MAX_RESUME_CHAIN: "3" });
	assert.equal(set.sessionsTtlDays, 7);
	assert.equal(set.sessionMaxBytes, 1024);
	assert.equal(set.sessionMaxAgeDays, 30);
	assert.equal(set.sessionMaxResumeChain, 3);

	const off = loadConfig({ PI_SESSIONS_TTL_DAYS: "0", PI_SESSION_MAX_BYTES: "0", PI_SESSION_MAX_AGE_DAYS: "0", PI_SESSION_MAX_RESUME_CHAIN: "0" });
	assert.equal(off.sessionsTtlDays, 0, "0 = keep forever");
	assert.equal(off.sessionMaxBytes, 0, "0 = no cap");
	assert.equal(off.sessionMaxAgeDays, 0, "0 = no age bound");
	assert.equal(off.sessionMaxResumeChain, 0, "0 = no chain bound");
});

test("the context bound is a percentage, so its range is 1-100 and absence is how it is disabled", () => {
	assert.equal(loadConfig({ PI_SESSION_MAX_CONTEXT_PCT: "80" }).sessionMaxContextPct, 80);
	assert.equal(loadConfig({ PI_SESSION_MAX_CONTEXT_PCT: "1" }).sessionMaxContextPct, 1);
	assert.equal(loadConfig({ PI_SESSION_MAX_CONTEXT_PCT: "100" }).sessionMaxContextPct, 100);
	assert.equal(loadConfig({ PI_SESSION_MAX_CONTEXT_PCT: "" }).sessionMaxContextPct, null, "an empty scaffolded line means unset");
	for (const bad of ["0", "101", "-1", "abc", "1.5", "80%"]) {
		assert.throws(() => loadConfig({ PI_SESSION_MAX_CONTEXT_PCT: bad }), (e) => e.piDispatchConfig === true, `PI_SESSION_MAX_CONTEXT_PCT=${bad}`);
	}
});

test("the session-store bounds reject negatives and non-integers as config errors", () => {
	for (const name of ["PI_SESSIONS_TTL_DAYS", "PI_SESSION_MAX_BYTES", "PI_SESSION_MAX_AGE_DAYS", "PI_SESSION_MAX_RESUME_CHAIN"]) {
		for (const bad of ["-1", "abc", "1.5"]) {
			assert.throws(() => loadConfig({ [name]: bad }), (e) => e.piDispatchConfig === true, `${name}=${bad}`);
		}
	}
});

// --- run.secrets deployment state (REQ-TRIGGER-SECRETS, issue #225) ---

test("secretProfiles defaults to {} -- unset means the feature is simply off", () => {
	assert.deepEqual(loadConfig({}).secretProfiles, {});
	assert.deepEqual(loadConfig({ PI_SECRET_PROFILES: "" }).secretProfiles, {});
	assert.deepEqual(loadConfig({ PI_SECRET_PROFILES: "prod:/opt/pi/a.sh" }).secretProfiles, { prod: "/opt/pi/a.sh" });
});

test("a garbled PI_SECRET_PROFILES refuses to BOOT rather than dropping the entry", () => {
	// A silently dropped profile is one the operator believes is wired, and every trigger naming it would
	// then refuse at delivery time while the .env line sat there looking correct. parsePollRepos' doctrine.
	assert.throws(() => loadConfig({ PI_SECRET_PROFILES: "prod" }), (e) => e.piDispatchConfig === true);
	assert.throws(() => loadConfig({ PI_SECRET_PROFILES: "prod:relative/path" }), (e) => e.piDispatchConfig === true);
});

test("secretResolverRoots defaults to [] and FAILS CLOSED, exactly as dispatchRunRoots does", () => {
	// With this unset the panel can declare no resolver at all: only PI_SECRET_PROFILES is honoured, and a
	// deployment that never wanted panel authoring keeps today's promise byte for byte.
	assert.deepEqual(loadConfig({}).secretResolverRoots, []);
	assert.deepEqual(loadConfig({ PI_SECRET_RESOLVER_ROOTS: "" }).secretResolverRoots, []);
	assert.deepEqual(loadConfig({ PI_SECRET_RESOLVER_ROOTS: ["/opt/pi", "/srv/r"].join(delimiter) }).secretResolverRoots, ["/opt/pi", "/srv/r"]);
});

test("the per-reference timeout defaults to 10s -- tighter than doctor's, because this one holds a slot", () => {
	assert.equal(loadConfig({}).secretResolveTimeoutMs, 10000);
	assert.equal(loadConfig({ PI_SECRET_RESOLVE_TIMEOUT_MS: "2500" }).secretResolveTimeoutMs, 2500);
	assert.throws(() => loadConfig({ PI_SECRET_RESOLVE_TIMEOUT_MS: "0" }), (e) => e.piDispatchConfig === true);
});

test("the wait bounds default conservatively, and the feature is OFF until a profile is declared (#230)", () => {
	const c = loadConfig({});
	// Spread first: the table is deliberately prototype-free so an inherited name (`toString`) cannot pass
	// for a declared one, and deepEqual under node:assert/strict compares prototypes too.
	assert.deepEqual({ ...c.waitProfiles }, {}, "unset = the feature is off; a trigger naming a profile refuses pre-spend");
	assert.equal(c.waitCheckTimeoutMs, 10000, "the secret resolver's twin, for its reason: this holds a slot before a paid container");
	assert.equal(c.waitIntervalMs, 60000);
	assert.equal(c.waitMaxMs, 24 * 3600 * 1000);
	assert.equal(c.waitAfterMaxMs, 30 * 24 * 3600 * 1000, "an `after` polls nothing, so its ceiling is not the polling budget");
	assert.equal(c.waitCheckSlots, 1);
	assert.equal(c.waitMaxChecks, 96);
	assert.equal(c.waitMaxFaults, 5);
});

test("PI_WAIT_INTERVAL_MS clamps UP to the floor, and never down -- both directions pinned (#230)", () => {
	// The poller's posture and its reason verbatim: "a typo'd `1` must not turn the harness into a hammer".
	assert.equal(loadConfig({ PI_WAIT_INTERVAL_MS: "1" }).waitIntervalMs, WAIT_INTERVAL_FLOOR_MS);
	assert.equal(loadConfig({ PI_WAIT_INTERVAL_MS: "29999" }).waitIntervalMs, WAIT_INTERVAL_FLOOR_MS);
	assert.equal(loadConfig({ PI_WAIT_INTERVAL_MS: "30000" }).waitIntervalMs, 30000, "the floor itself is not raised");
	// The other direction is the one an operator loses money on if it is ever "fixed" into a two-sided
	// clamp: someone who deliberately asks for an hourly cadence to save money must KEEP it.
	assert.equal(loadConfig({ PI_WAIT_INTERVAL_MS: "3600000" }).waitIntervalMs, 3600000);

	// "Clamped, not refused" is true only for a positive integer below the floor. Everything else still
	// refuses at boot through positiveInt, and the comment in config.mjs says so rather than overclaiming.
	for (const bad of ["0", "-5", "1.5", "abc", "30000ms"]) {
		assert.throws(() => loadConfig({ PI_WAIT_INTERVAL_MS: bad }), (e) => e.piDispatchConfig === true, `PI_WAIT_INTERVAL_MS=${bad} must refuse, not clamp`);
	}
	assert.equal(loadConfig({ PI_WAIT_INTERVAL_MS: "" }).waitIntervalMs, 60000, "empty is unset, which takes the default");
});

test("a garbled PI_WAIT_PROFILES refuses to BOOT, on its sibling's reasoning (#230)", () => {
	assert.deepEqual({ ...loadConfig({ PI_WAIT_PROFILES: "jira:/opt/pi/wait.sh" }).waitProfiles }, { jira: "/opt/pi/wait.sh" });
	// A silently dropped entry is a profile the operator believes is wired, while every trigger naming it
	// refuses at delivery with the operator looking at the line that appears to declare it.
	for (const bad of ["jira", "jira:relative/path", "has space:/opt/a.sh", "a:/opt/x.sh,a:/opt/y.sh"]) {
		assert.throws(() => loadConfig({ PI_WAIT_PROFILES: bad }), (e) => e.piDispatchConfig === true, bad);
	}
});

// ── issue #290: the two DURABLE defaults, and the predicate that says when they are not ──────────────

test("the durable defaults compose one state root under the home dir, in the slash alphabet", () => {
	// The SHAPE pin. `.pi-dispatch` is the whole point: these two
	// are the run history and the operator's caps, and the OS is entitled to sweep what they used to
	// default into. See docs/backup.md.
	assert.equal(defaultLogsDir({}, "/home/u"), "/home/u/.pi-dispatch/logs");
	assert.equal(defaultSettingsFile({}, "/home/u"), "/home/u/.pi-dispatch/settings.json");
	assert.equal(defaultLogsDir({}, "C:\\Users\\u"), "C:/Users/u/.pi-dispatch/logs", "backslashes normalise like the sibling defaults");
	assert.equal(defaultLogsDir({}, "/home/u/"), "/home/u/.pi-dispatch/logs", "a trailing separator on the home dir is stripped");

	// ONE root, which is the claim docs/backup.md makes to an operator: back up one directory.
	const dir = (p) => p.slice(0, p.lastIndexOf("/"));
	assert.equal(dir(defaultSettingsFile({}, "/home/u")), dir(defaultLogsDir({}, "/home/u")));

	// A home that cannot be named falls back to the temp dir. Deliberate, not a leak: the fallback is exactly what
	// underOsTempDir detects, so doctor prints one line instead of failing silently. Since issue #464 it is the
	// PER-ACCOUNT root, `<tmp>/pi-dispatch-<uid>`, not the shared `<tmp>/pi-dispatch` another account could own.
	//
	// The temp root is TRIMMED and stripped of its trailing separator, which the pre-#290 code did not do.
	// macOS hands back a trailing slash, so the old default composed a `//` that then rode into doctor's
	// copy-pasteable fix lines; and a WHITESPACE-only TMPDIR composed a RELATIVE path that would resolve
	// against whatever cwd the worker was started in.
	assert.equal(defaultLogsDir({ TMPDIR: "/var/T/" }, "", 1234), "/var/T/pi-dispatch-1234/logs");
	assert.equal(defaultLogsDir({ TMPDIR: "   " }, "", 1234), "/tmp/pi-dispatch-1234/logs", "blank reads as absent, never as a relative root");
	assert.equal(defaultLogsDir({ TMPDIR: "" }, "", 1234), "/tmp/pi-dispatch-1234/logs");
	assert.equal(defaultLogsDir({ TEMP: "C:\\Temp" }, "", null), "C:/Temp/pi-dispatch/logs", "no uid (Windows): the plain name");
	assert.equal(defaultLogsDir({}, "", 1234), "/tmp/pi-dispatch-1234/logs", "the Linux shape, where TMPDIR is unset");
	assert.equal(defaultSettingsFile({}, "", 1235), "/tmp/pi-dispatch-1235/settings.json", "a second homeless account gets its own");
	assert.equal(defaultLogsDir({}, ""), `/tmp/pi-dispatch-${process.geteuid()}/logs`, "the default uid is this process's effective one");
	assert.equal(legacyTempStateDir({ TMPDIR: "/var/T/" }), "/var/T/pi-dispatch", "the migration hint names the OLD shared address, not the fallback");

	assert.ok(!defaultLogsDir({ TMPDIR: "/t" }, "/home/u").startsWith("/t"), "a home that exists beats TMPDIR");
});

test("loadConfig and logsDirPath resolve the SAME durable defaults, so nothing re-derives them", () => {
	// The WIRING pin. The shape pin above cannot make this claim: it would still pass if loadConfig
	// were wired to a different helper entirely, which is how a panel and a worker come to read two
	// different directories and neither says why.
	const c = loadConfig({});
	assert.equal(c.logsDir, defaultLogsDir());
	assert.equal(c.settingsFile, defaultSettingsFile());
	assert.equal(logsDirPath({}), defaultLogsDir());
	assert.equal(logsDirPath({ PI_LOGS_DIR: "/x" }), "/x", "an explicit value still wins");
	assert.equal(logsDirPath({ PI_LOGS_DIR: "" }), defaultLogsDir(), "|| not ??, so empty falls back");
	assert.ok(!underOsTempDir(c.logsDir), "a default deployment's run history is durable");
	assert.ok(!underOsTempDir(c.settingsFile), "a default deployment's caps are durable");
});

test("loadConfig, the sandbox default and doctor --live read ONE jobs-dir derivation (#278)", () => {
	// doctor --live builds its fixture under jobsDirPath; a worker that derived the path on its own could disagree
	// about an injected TMPDIR or PI_JOBS_DIR="" and the probe would read back a directory no job uses.
	const env = { TMPDIR: "/injected/tmp" };
	assert.equal(jobsDirPath(env), `/injected/tmp/pi-dispatch-${process.geteuid()}/jobs`, "per account (issue #464)");
	assert.equal(loadConfig(env).jobsDir, jobsDirPath(env), "an injected TMPDIR now reaches loadConfig too");
	assert.equal(defaultSandboxDir(env), `${jobsDirPath(env)}/sandboxes`);
	assert.equal(jobsDirPath({ PI_JOBS_DIR: "/srv/jobs" }), "/srv/jobs");
	assert.equal(jobsDirPath({ PI_JOBS_DIR: "" }), "", "?? not ||, exactly as loadConfig always read it");
	assert.equal(loadConfig({ PI_JOBS_DIR: "" }).jobsDir, "");
});

test("underOsTempDir answers the four cases a naive prefix test gets wrong", () => {
	// Every row here was MEASURED on a real host before it was written down. The realpath seam throws
	// on purpose, isolating the lexical half: doctor asks this question before these dirs exist.
	const noRealpath = { realpath: () => { throw new Error("ENOENT"); }, osTmpDir: () => "/var/folders/ab/T" };
	const env = { TMPDIR: "/var/folders/ab/T/" }; // macOS hands back a TRAILING SLASH

	assert.equal(underOsTempDir("/var/folders/ab/T//pi-dispatch/logs", env, noRealpath), true, "the `//` the old default actually composed");
	assert.equal(underOsTempDir("/var/folders/ab/T/pi-dispatch/logs", env, noRealpath), true);
	assert.equal(underOsTempDir("/var/folders/ab/T", env, noRealpath), true, "the root itself is under itself");
	assert.equal(underOsTempDir("/var/folders/ab/T-notmine/logs", env, noRealpath), false, "a SIBLING must not match a bare prefix");
	assert.equal(underOsTempDir("/home/u/.pi-dispatch/logs", env, noRealpath), false, "the new default is not under temp");

	// The literal /tmp is checked because it is what the pre-#290 default resolved to on Linux.
	assert.equal(underOsTempDir("/tmp/x", {}, noRealpath), true);
	assert.equal(underOsTempDir("/tmpfoo/x", {}, noRealpath), false);

	// Windows, in both alphabets, which is why this compares in slashes rather than calling withinRoots.
	// TEMP is consulted ONLY on win32: on POSIX it is not an OS temp variable, and a shell that exports
	// one for a ported toolchain would otherwise turn a durable subtree into a false swept verdict.
	const win = { TEMP: "C:\\Temp" };
	const onWin = { ...noRealpath, platform: "win32" };
	assert.equal(underOsTempDir("C:/Temp/pi-dispatch/logs", win, onWin), true);
	assert.equal(underOsTempDir("C:\\Temp\\pi-dispatch\\logs", win, onWin), true);
	assert.equal(underOsTempDir("/data/pi/logs", { TEMP: "/data" }, { ...noRealpath, platform: "linux" }), false, "TEMP on POSIX must not raise a false alarm");

	// The volatile roots a POSIX host clears on its own, which were reported DURABLE before.
	const posix = { ...noRealpath, platform: "linux", osTmpDir: () => "/none" };
	for (const p of ["/dev/shm/pi/logs", "/run/pi/logs", "/run/user/1000/pi/logs", "/var/tmp/pi/logs"]) {
		assert.equal(underOsTempDir(p, {}, posix), true, `${p} is OS-managed and does not survive`);
	}
	assert.equal(underOsTempDir("/srv/pi/logs", {}, posix), false, "an ordinary durable path stays durable");

	// Advisory means it FAILS OPEN and never throws: junk is "not under temp", not an exception.
	for (const junk of ["", "   ", undefined, null, 42, {}]) {
		assert.equal(underOsTempDir(junk, env, noRealpath), false, `junk: ${JSON.stringify(junk)}`);
	}
	assert.equal(underOsTempDir("/x", { TMPDIR: "/t" }, { realpath: () => { throw new Error("boom"); }, osTmpDir: () => { throw new Error("boom"); } }), false, "an unanswerable temp dir is not worth throwing over");
});

test("underOsTempDir expands BOTH sides through realpath, which is the /private/var case", () => {
	// macOS: /var/folders/... realpaths to /private/var/folders/..., so an operator who writes the
	// resolved spelling is a FALSE NEGATIVE unless the ROOT is expanded too. The candidate here does
	// not exist -- doctor's ordinary situation -- so only the root-side expansion can catch it.
	const realpath = (p) => {
		if (p === "/var/x") return "/private/var/x";
		throw new Error("ENOENT");
	};
	assert.equal(underOsTempDir("/private/var/x/logs", { TMPDIR: "/var/x" }, { realpath, osTmpDir: () => "/var/x" }), true);

	// And with NEITHER side resolving, the lexical answer still stands.
	const never = { realpath: () => { throw new Error("ENOENT"); }, osTmpDir: () => "/var/x" };
	assert.equal(underOsTempDir("/var/x/logs", { TMPDIR: "/var/x" }, never), true);
});

test("PI_DOCTOR_INTERVAL_HOURS: 24 by default, 0 is off, a week is the ceiling, and doctor's reading agrees (#712)", async () => {
	const { doctorIntervalHours } = await import("../src/doctor-results.mjs");
	assert.equal(loadConfig({}).doctorIntervalHours, 24);
	assert.equal(loadConfig({ PI_DOCTOR_INTERVAL_HOURS: "" }).doctorIntervalHours, 24);
	for (const ok of ["0", "1", "168"]) {
		assert.equal(loadConfig({ PI_DOCTOR_INTERVAL_HOURS: ok }).doctorIntervalHours, Number(ok));
		assert.equal(doctorIntervalHours({ PI_DOCTOR_INTERVAL_HOURS: ok }), Number(ok), "the record's `every` is the worker's own reading");
	}
	for (const bad of ["169", "-1", "1.5", "x"]) {
		assert.throws(() => loadConfig({ PI_DOCTOR_INTERVAL_HOURS: bad }), /PI_DOCTOR_INTERVAL_HOURS/, `refused: ${bad}`);
		assert.equal(doctorIntervalHours({ PI_DOCTOR_INTERVAL_HOURS: bad }), null, `and unknown to the record: ${bad}`);
	}
});

test("the disk's numbers: 15% or 30 GB, 5% or 10 GB and 72 hours by default, 0 turns a mark off, and nothing else reads (issue #1422)", () => {
	const of = (env) => { const c = loadConfig(env); return [c.diskLowPercent, c.diskCriticalPercent, c.buildCacheKeepHours]; };
	assert.deepEqual(of({}), [15, 5, 72]);
	const gb = (env) => { const c = loadConfig(env); return [c.diskLowGb, c.diskCriticalGb]; };
	assert.deepEqual([gb({}), gb({ PI_DISK_LOW_GB: "0", PI_DISK_CRITICAL_GB: "4" })], [[30, 10], [0, 4]]);
	assert.deepEqual(of({ PI_DISK_LOW_PERCENT: "0", PI_DISK_CRITICAL_PERCENT: "0", PI_BUILD_CACHE_KEEP_HOURS: "1" }), [0, 0, 1]);
	assert.deepEqual(of({ PI_DISK_LOW_PERCENT: "", PI_DISK_CRITICAL_PERCENT: "50", PI_BUILD_CACHE_KEEP_HOURS: "8760" }), [15, 50, 8760]);
	for (const [key, bad] of [["PI_DISK_LOW_PERCENT", ["51", "-1", "5%", "1.5"]], ["PI_DISK_CRITICAL_PERCENT", ["51", "-1", "x"]], ["PI_DISK_LOW_GB", ["-1", "1.5", "30GB", "100001"]], ["PI_DISK_CRITICAL_GB", ["-1", "x"]], ["PI_BUILD_CACHE_KEEP_HOURS", ["0", "8761", "3d"]]]) {
		for (const value of bad) assert.throws(() => loadConfig({ [key]: value }), new RegExp(key), `refused: ${key}=${value}`);
	}
});

test("PI_SWEEP_INTERVAL_HOURS: 24 by default, 0 is the boot-only sentinel, and a week is the ceiling", () => {
	assert.equal(loadConfig({}).sweepIntervalHours, 24);
	assert.equal(loadConfig({ PI_SWEEP_INTERVAL_HOURS: "0" }).sweepIntervalHours, 0, "0 = boot-only, the pre-#292 behaviour");
	assert.equal(loadConfig({ PI_SWEEP_INTERVAL_HOURS: "1" }).sweepIntervalHours, 1);
	assert.equal(loadConfig({ PI_SWEEP_INTERVAL_HOURS: "168" }).sweepIntervalHours, 168, "one week is accepted");

	// The ceiling is load-bearing, not decoration: setInterval clamps a delay past 2^31-1 ms to 1ms, so an
	// unbounded knob turns a fat-fingered 1000 into a hot loop sweeping the filesystem.
	for (const bad of ["169", "1000", "-1", "1.5", "abc"]) {
		assert.throws(() => loadConfig({ PI_SWEEP_INTERVAL_HOURS: bad }), /PI_SWEEP_INTERVAL_HOURS/, `refused: ${bad}`);
	}
	assert.equal(loadConfig({ PI_SWEEP_INTERVAL_HOURS: "" }).sweepIntervalHours, 24, "empty falls back like every other knob");
});

test("the ceiling on one knob did not loosen the shared parser for the others", () => {
	// boundedInt gained an optional `max`. Absent means no upper bound, which is the convention
	// optionalBoundedInt already documented -- so every pre-existing caller must be untouched by it.
	assert.equal(loadConfig({ PI_LOG_RETENTION_DAYS: "100000" }).logRetentionDays, 100000);
	assert.equal(loadConfig({ PI_SESSIONS_TTL_DAYS: "99999" }).sessionsTtlDays, 99999);
	assert.equal(loadConfig({ PI_SANDBOX_RETENTION_HOURS: "8760" }).sandboxRetentionHours, 8760);
});

// Issue #464: the default jobs dir is per account, and the worker makes it this account's or refuses it.
test("accountTempRoot and the defaults under it are per account: <tmp>/pi-dispatch-<uid>, the plain name where there is no uid (#464)", () => {
	assert.equal(accountTempRoot({ TMPDIR: "/t" }, 1234), "/t/pi-dispatch-1234");
	assert.equal(accountTempRoot({ TMPDIR: "/t/" }, 1234), "/t/pi-dispatch-1234", "macOS's trailing slash is not doubled");
	assert.equal(accountTempRoot({ TMPDIR: "  " }, 1234), "/tmp/pi-dispatch-1234", "a blank TMPDIR is absent, never a path at the root");
	assert.equal(accountTempRoot({ TEMP: "C:\\Temp" }, null), "C:/Temp/pi-dispatch", "Windows: no uid, TEMP is per user already");
	assert.equal(jobsDirPath({ TMPDIR: "/t" }, 1234), "/t/pi-dispatch-1234/jobs");
	assert.equal(jobsDirPath({ TMPDIR: "/t" }, 1235), "/t/pi-dispatch-1235/jobs", "a second account gets a second dir");
	assert.equal(defaultSandboxDir({ TMPDIR: "/t" }, 1234), "/t/pi-dispatch-1234/jobs/sandboxes");
	assert.equal(jobsDirPath({ TMPDIR: "/t", PI_JOBS_DIR: "/srv/jobs" }, 1234), "/srv/jobs", "an explicit value still wins");
	assert.equal(loadConfig({ TMPDIR: "/t" }).jobsDir, `/t/pi-dispatch-${process.geteuid()}/jobs`, "the worker reads the same derivation");
});

test("ensureJobsDir creates the account root and the jobs dir 0700, tightens a root this account owns, and leaves a PI_JOBS_DIR outside it alone (#464)", () => {
	const tmp = tempDir("pi-464-ensure-");
	const env = { TMPDIR: tmp };
	const jobs = jobsDirPath(env);
	ensureJobsDir(jobs, { env });
	const root = accountTempRoot(env);
	assert.equal(statSync(root).mode & 0o777, 0o700);
	assert.equal(statSync(jobs).mode & 0o777, 0o700);
	chmodSync(root, 0o755);
	ensureJobsDir(jobs, { env });
	assert.equal(statSync(root).mode & 0o777, 0o700, "a root this account owns with group or other bits is tightened");
	const tmp2 = tempDir("pi-464-explicit-");
	const explicit = join(tmp2, "jobs");
	ensureJobsDir(explicit, { env: { TMPDIR: tmp2, PI_JOBS_DIR: explicit } });
	assert.ok(statSync(explicit).isDirectory());
	assert.ok(!existsSync(accountTempRoot({ TMPDIR: tmp2 })), "the account root is not made for a jobs dir outside it");
});

test("ensureJobsDir refuses a root or a jobs dir another account owns, and a root that is a symlink, as configErrors naming the fix (#464)", () => {
	const fake = (entries) => ({
		mkdirSync: () => {},
		chmodSync: () => assert.fail("never chmod another account's directory"),
		lstatSync: (p) => ({ uid: entries[p].uid, isDirectory: () => true, isSymbolicLink: () => entries[p].link === true }),
		statSync: (p) => ({ uid: entries[p].uid, isDirectory: () => true }),
	});
	const env = { TMPDIR: "/t" };
	assert.throws(() => ensureJobsDir("/t/pi-dispatch-501/jobs", { env, uid: 501, fs: fake({ "/t/pi-dispatch-501": { uid: 1270 } }) }), (err) => {
		assert.equal(err.piDispatchConfig, true, "a configError: exit 2, never restarted into the same owner");
		assert.equal(err.message, "/t/pi-dispatch-501 is owned by uid 1270, not by this account (uid 501): another account created /t/pi-dispatch-501 before this one; remove it as its owner or as root (sudo rm -rf /t/pi-dispatch-501), or set PI_JOBS_DIR in .env to a directory this account owns");
		return true;
	});
	assert.throws(() => ensureJobsDir("/t/pi-dispatch-501/jobs", { env, uid: 501, fs: fake({ "/t/pi-dispatch-501": { uid: 501, link: true } }) }), /is not a directory \(a symlink or a file there is refused/);
	assert.throws(
		() => ensureJobsDir("/srv/jobs", { env: { ...env, PI_JOBS_DIR: "/srv/jobs" }, uid: 501, fs: fake({ "/srv/jobs": { uid: 1270 } }) }),
		(err) => err.piDispatchConfig === true && err.message === "the jobs dir /srv/jobs is owned by uid 1270, not by this account (uid 501), and that account could replace a job's inputs: point PI_JOBS_DIR at a directory this account owns, or chown /srv/jobs to this account",
	);
	assert.doesNotThrow(() => ensureJobsDir("/t/pi-dispatch/jobs", { env, uid: null, fs: fake({}) }), "no uid (Windows): created, nothing judged");
});

test("ensureUnderAccountRoot secures the per-account root only for a path in it: the no-home durable stores as the jobs dir (#464)", () => {
	const calls = [];
	const fs = {
		mkdirSync: (p, o) => calls.push(["mkdir", p, o?.mode]),
		lstatSync: (p) => ({ uid: p === "/t/pi-dispatch-501" ? 1270 : 501, isDirectory: () => true, isSymbolicLink: () => false, mode: 0o40700 }),
		statSync: () => ({ uid: 501, isDirectory: () => true }),
		chmodSync: () => {},
	};
	const env = { TMPDIR: "/t" };
	assert.throws(() => ensureUnderAccountRoot(defaultLogsDir(env, "", 501), { env, uid: 501, fs }), (err) => err.piDispatchConfig === true && /^\/t\/pi-dispatch-501 is owned by uid 1270/.test(err.message));
	assert.deepEqual(calls, [], "lstat first: a root that already exists is judged, never mkdir'd");
	assert.equal(ensureUnderAccountRoot("/home/u/.pi-dispatch/logs", { env, uid: 501, fs }), false, "a path outside the root is not judged");
	assert.equal(ensureUnderAccountRoot("/t/pi-dispatch-5010/logs", { env, uid: 501, fs }), false, "a prefix of the name is not the root");
	assert.equal(calls.length, 0);
});

// Gate round 1: a symlink squat under a sticky /tmp with fs.protected_symlinks on. Following another account's link
// fails EACCES, and the old recursive mkdir followed it before any lstat, so the worker died with a raw EACCES (exit 1,
// restarted forever) instead of refusing (exit 2). The fake models the kernel: anything that FOLLOWS the link throws.
test("ensureAccountTempRoot lstats before it creates anything, and maps EACCES, EEXIST and a symlink to the clear refusal (#464)", () => {
	const calls = [];
	const eacces = (what) => Object.assign(new Error(`EACCES: permission denied, ${what}`), { code: "EACCES" });
	const squat = {
		mkdirSync: (p, o) => {
			calls.push(["mkdir", p, o]);
			if (p === "/t/pi-dispatch-501") throw eacces("mkdir '/t/pi-dispatch-501'");
		},
		statSync: () => {
			throw eacces("stat");
		},
		lstatSync: (p) => {
			calls.push(["lstat", p]);
			return { uid: 1270, isDirectory: () => false, isSymbolicLink: () => true, mode: 0o120777 };
		},
		chmodSync: () => assert.fail("never chmod a squat"),
	};
	assert.throws(() => ensureAccountTempRoot("/t/pi-dispatch-501", { uid: 501, fs: squat }), (err) => {
		assert.equal(err.piDispatchConfig, true, "a configError (exit 2 at boot, config-refused per job), never the raw EACCES");
		assert.match(err.message, /^\/t\/pi-dispatch-501 is not a directory \(a symlink or a file there is refused/);
		return true;
	});
	assert.deepEqual(calls, [["lstat", "/t/pi-dispatch-501"]], "the link is lstat'ed, never followed and never mkdir'd");

	// Absent at the lstat, then the mkdir is refused (a name another account made in between, a sticky dir's rules).
	const enoent = () => Object.assign(new Error("ENOENT"), { code: "ENOENT" });
	const refusedMkdir = { ...squat, lstatSync: () => { throw enoent(); } };
	assert.throws(() => ensureAccountTempRoot("/t/pi-dispatch-501", { uid: 501, fs: refusedMkdir }), (err) => err.piDispatchConfig === true && /^\/t\/pi-dispatch-501 could not be created \(EACCES\): another account created/.test(err.message));

	// Absent at the lstat, EEXIST at the mkdir (another account won the race): judged again, and refused on its owner.
	let looks = 0;
	const raced = {
		mkdirSync: (p) => {
			if (p === "/t/pi-dispatch-501") throw Object.assign(new Error("EEXIST"), { code: "EEXIST" });
		},
		lstatSync: () => {
			looks += 1;
			if (looks === 1) throw enoent();
			return { uid: 1270, isDirectory: () => true, isSymbolicLink: () => false, mode: 0o40755 };
		},
		chmodSync: () => assert.fail("never chmod another account's directory"),
	};
	assert.throws(() => ensureAccountTempRoot("/t/pi-dispatch-501", { uid: 501, fs: raced }), (err) => err.piDispatchConfig === true && /is owned by uid 1270, not by this account \(uid 501\)/.test(err.message));
	assert.equal(looks, 2);

	// A root this account creates now: the temp dir made recursively, the root itself on its own and 0700.
	const made = [];
	let exists = false;
	const fresh = {
		mkdirSync: (p, o) => {
			made.push([p, o?.recursive === true, o?.mode]);
			if (p === "/t/pi-dispatch-501") exists = true;
		},
		lstatSync: () => {
			if (!exists) throw enoent();
			return { uid: 501, isDirectory: () => true, isSymbolicLink: () => false, mode: 0o40700 };
		},
		chmodSync: () => assert.fail("a fresh 0700 root needs no chmod"),
	};
	ensureAccountTempRoot("/t/pi-dispatch-501", { uid: 501, fs: fresh });
	assert.deepEqual(made, [["/t", true, undefined], ["/t/pi-dispatch-501", false, 0o700]]);
});

test("ensureAccountTempRoot refuses a real symlink at the root, on the real filesystem, as a configError (#464)", () => {
	const tmp = tempDir("pi-464-link-");
	const elsewhere = join(tmp, "elsewhere");
	mkdirSync(elsewhere, { mode: 0o700 });
	const env = { TMPDIR: tmp };
	symlinkSync(elsewhere, accountTempRoot(env));
	assert.throws(() => ensureJobsDir(jobsDirPath(env), { env }), (err) => err.piDispatchConfig === true && /is not a directory \(a symlink/.test(err.message));
	assert.ok(!existsSync(join(elsewhere, "jobs")), "nothing was created through the link");
});

// Gate round 1: an explicit PI_SANDBOX_DIR another account owns (a 0777 directory of its own) was used, and that
// account swapped a retained workspace for one with its own manifest.
test("ensureSandboxDir refuses a sandbox dir another account owns, secures the account root for the default, and leaves an absent one to the retention step (#464)", () => {
	const enoent = () => Object.assign(new Error("ENOENT"), { code: "ENOENT" });
	const fake = (entries) => ({
		mkdirSync: () => assert.fail("ensureSandboxDir creates no sandbox dir"),
		chmodSync: () => {},
		lstatSync: (p) => {
			if (!entries[p]) throw enoent();
			return { uid: entries[p].uid, isDirectory: () => true, isSymbolicLink: () => false, mode: 0o40700 };
		},
		statSync: (p) => {
			if (!entries[p]) throw enoent();
			return { uid: entries[p].uid, isDirectory: () => entries[p].file !== true };
		},
	});
	const env = { TMPDIR: "/t", PI_SANDBOX_DIR: "/srv/sb" };
	assert.throws(() => ensureSandboxDir("/srv/sb", { env, uid: 501, fs: fake({ "/srv/sb": { uid: 1270 } }) }), (err) => {
		assert.equal(err.piDispatchConfig, true);
		assert.equal(err.message, "the sandbox dir /srv/sb is owned by uid 1270, not by this account (uid 501), and that account could swap a retained workspace for one of its own: point PI_SANDBOX_DIR at a directory this account owns (or remove the line for the default), or chown /srv/sb to this account");
		return true;
	});
	assert.throws(() => ensureSandboxDir("/srv/sb", { env, uid: 501, fs: fake({ "/srv/sb": { uid: 501, file: true } }) }), /the sandbox dir \/srv\/sb is not a directory/);
	assert.doesNotThrow(() => ensureSandboxDir("/srv/sb", { env, uid: 501, fs: fake({ "/srv/sb": { uid: 501 } }) }));
	assert.doesNotThrow(() => ensureSandboxDir("/srv/sb", { env, uid: 501, fs: fake({}) }), "absent: made 0700 by the retention step, which asks again");
	assert.throws(() => ensureSandboxDir("/t/pi-dispatch-501/jobs/sandboxes", { env: { TMPDIR: "/t" }, uid: 501, fs: fake({ "/t/pi-dispatch-501": { uid: 1270 } }) }), /^Error: \/t\/pi-dispatch-501 is owned by uid 1270/, "the default's account root is judged first");
	assert.doesNotThrow(() => ensureSandboxDir("/srv/sb", { env, uid: null, fs: fake({ "/srv/sb": { uid: 1270 } }) }), "no uid (Windows): nothing judged");
});

test("PI_JOB_MEMORY and PI_JOB_CPUS: 4g and 2 when unset or empty, parsed when set, and a bad value refuses the boot naming the key (#596)", () => {
	assert.deepEqual(loadConfig({}).jobSize, { memMiB: 4096, cpuCenti: 200, memSet: false, cpuSet: false });
	assert.deepEqual(loadConfig({ PI_JOB_MEMORY: "", PI_JOB_CPUS: "" }).jobSize, { memMiB: 4096, cpuCenti: 200, memSet: false, cpuSet: false });
	assert.deepEqual(loadConfig({ PI_JOB_MEMORY: "1536m", PI_JOB_CPUS: "0.5" }).jobSize, { memMiB: 1536, cpuCenti: 50, memSet: true, cpuSet: true });
	for (const [env, why] of [[{ PI_JOB_MEMORY: "4GB" }, /^PI_JOB_MEMORY: a memory size is a whole number/], [{ PI_JOB_MEMORY: "256m" }, /^PI_JOB_MEMORY: a memory size must be at least 512m/], [{ PI_JOB_CPUS: "0" }, /^PI_JOB_CPUS: a CPU size must be at least 0.25/], [{ PI_JOB_CPUS: "two" }, /^PI_JOB_CPUS: a CPU size is a number/]]) {
		assert.throws(() => loadConfig(env), (error) => error.piDispatchConfig === true && why.test(error.message), JSON.stringify(env));
	}
});

test("issue #596, phase 2: the host budget's four settings are judged at boot, a bad one a config error naming the key", async () => {
	const { hostBudgetFrom } = await import("../src/config.mjs");
	assert.deepEqual(hostBudgetFrom({}).memory, { mode: "auto" });
	assert.deepEqual(hostBudgetFrom({ PI_HOST_CPU_BUDGET: "off" }).cpus, { mode: "off" });
	for (const [key, value] of [["PI_HOST_MEMORY_BUDGET", "lots"], ["PI_HOST_CPU_BUDGET", "1"], ["PI_HOST_RESERVE_MEMORY", "off"], ["PI_HOST_RESERVE_CPUS", "1.234"]]) {
		assert.throws(() => hostBudgetFrom({ [key]: value }), (e) => e.piDispatchConfig === true && e.message.includes(key), `${key}=${value}`);
	}
	// Judged against the deployment's own default size: 1 CPU is a budget when the default job takes 1.
	assert.equal(hostBudgetFrom({ PI_HOST_CPU_BUDGET: "1", PI_JOB_CPUS: "1" }).cpus.cpuCenti, 100);
});

test("the openshell venue's two settings (#684): judged only while it is blessed, docker and the active gateway by default", () => {
	assert.deepEqual(loadConfig({}).openshell, { engine: "docker", gateway: null });
	assert.deepEqual(loadConfig({ PI_OPENSHELL_ENGINE: "lxc", PI_OPENSHELL_GATEWAY: "bad name" }).openshell, { engine: "lxc", gateway: "bad name" }, "unblessed: a stray value refuses nothing");
	assert.deepEqual(loadConfig({ PI_BACKENDS: "local,openshell", PI_OPENSHELL_ENGINE: "podman", PI_OPENSHELL_GATEWAY: "lab" }).openshell, { engine: "podman", gateway: "lab" });
	assert.throws(() => loadConfig({ PI_BACKENDS: "openshell", PI_OPENSHELL_ENGINE: "lxc" }), (e) => e.piDispatchConfig === true && /PI_OPENSHELL_ENGINE must be docker or podman/.test(e.message));
	assert.throws(() => loadConfig({ PI_BACKENDS: "openshell", PI_OPENSHELL_GATEWAY: "bad name" }), (e) => e.piDispatchConfig === true && /PI_OPENSHELL_GATEWAY/.test(e.message));
	assert.throws(() => loadConfig({ PI_BACKENDS: "openshell", PI_EGRESS: "0" }), (e) => e.piDispatchConfig === true && /^PI_EGRESS=0 cannot run openshell/.test(e.message));
});

test("openshell-bind shares the two settings (#686 part 3): judged when either mode is blessed, and bind mode is refused on the podman driver", () => {
	assert.deepEqual(loadConfig({ PI_BACKENDS: "openshell-bind", PI_OPENSHELL_GATEWAY: "lab" }).openshell, { engine: "docker", gateway: "lab" });
	assert.throws(() => loadConfig({ PI_BACKENDS: "openshell-bind", PI_OPENSHELL_ENGINE: "lxc" }), (e) => e.piDispatchConfig === true && /PI_OPENSHELL_ENGINE must be docker or podman/.test(e.message));
	assert.throws(() => loadConfig({ PI_BACKENDS: "openshell-bind", PI_OPENSHELL_GATEWAY: "bad name" }), (e) => e.piDispatchConfig === true && /PI_OPENSHELL_GATEWAY/.test(e.message));
	assert.throws(() => loadConfig({ PI_BACKENDS: "local,openshell-bind", PI_OPENSHELL_ENGINE: "podman" }), (e) => e.piDispatchConfig === true && /openshell-bind with PI_OPENSHELL_ENGINE=podman: bind mode was measured on OpenShell's Docker driver only/.test(e.message));
	// The copy venue keeps podman.
	assert.deepEqual(loadConfig({ PI_BACKENDS: "openshell", PI_OPENSHELL_ENGINE: "podman" }).openshell, { engine: "podman", gateway: null });
	assert.throws(() => loadConfig({ PI_BACKENDS: "openshell-bind", PI_EGRESS: "0" }), (e) => e.piDispatchConfig === true && /^PI_EGRESS=0 cannot run openshell-bind/.test(e.message));
});

test("PI_RESIDENTS_DIR: the default under the account's root beside the jobs dir, a value of its own, and one that shares a store's folder refused (#1136)", async () => {
	const { accountTempRoot, defaultResidentsDir, residentsDirCollision, residentsDirPath } = await import("../src/config.mjs");
	const env = { TMPDIR: "/scratch/tmp" };
	assert.equal(defaultResidentsDir(env, 501), `${accountTempRoot(env, 501)}/residents`);
	assert.equal(residentsDirPath({ ...env, PI_RESIDENTS_DIR: "" }, 501), `${accountTempRoot(env, 501)}/residents`, "empty falls back");
	assert.equal(loadConfig({ PI_RESIDENTS_DIR: "/srv/pi-residents" }).residentsDir, "/srv/pi-residents");
	assert.ok(loadConfig({}).residentsDir.endsWith("/residents"));
	assert.notEqual(loadConfig({}).residentsDir, loadConfig({}).jobsDir);
	for (const [extra, key] of [[{ PI_JOBS_DIR: "/srv/jobs", PI_RESIDENTS_DIR: "/srv/jobs/residents" }, "PI_JOBS_DIR"], [{ PI_JOBS_DIR: "/srv/jobs/x", PI_RESIDENTS_DIR: "/srv/jobs" }, "PI_JOBS_DIR"], [{ PI_SESSIONS_DIR: "/srv/sessions", PI_RESIDENTS_DIR: "/srv/sessions" }, "PI_SESSIONS_DIR"], [{ PI_LOGS_DIR: "/srv/logs", PI_RESIDENTS_DIR: "/srv/logs/r" }, "PI_LOGS_DIR"]]) {
		assert.throws(() => loadConfig(extra), (error) => error.piDispatchConfig === true && error.message.includes(`is, contains or lies inside ${key}`), JSON.stringify(extra));
	}
	assert.equal(loadConfig({ PI_JOBS_DIR: "/srv/jobs", PI_RESIDENTS_DIR: "/srv/jobs-residents" }).residentsDir, "/srv/jobs-residents", "a sibling whose name starts the same is not inside");
	assert.equal(residentsDirCollision("/a/residents", { jobsDir: "/a/jobs", sessionsDir: null, logsDir: "/home/x/.pi-dispatch/logs" }), null);
	// The default is not refused at boot, even under a store someone pointed above the account's root.
	assert.ok(loadConfig({ PI_SESSIONS_DIR: "/" }).residentsDir.endsWith("/residents"));
});

test("PI_RESIDENT_MAX_MEMORY and PI_RESIDENT_MAX_CPUS: 4g and 2 by default, the job size grammar, a bad value refused naming the key (#1136)", async () => {
	const { RESIDENT_MAX_CPUS_DEFAULT, RESIDENT_MAX_MEMORY_DEFAULT, residentMaxFrom } = await import("../src/config.mjs");
	assert.deepEqual([RESIDENT_MAX_MEMORY_DEFAULT, RESIDENT_MAX_CPUS_DEFAULT], ["4g", "2"]);
	assert.deepEqual(loadConfig({}).residentMax, { memMiB: 4096, cpuCenti: 200 });
	assert.deepEqual(residentMaxFrom({ PI_RESIDENT_MAX_MEMORY: "6g", PI_RESIDENT_MAX_CPUS: "1.5" }), { memMiB: 6144, cpuCenti: 150 });
	assert.deepEqual(residentMaxFrom({ PI_RESIDENT_MAX_MEMORY: "", PI_RESIDENT_MAX_CPUS: "" }), { memMiB: 4096, cpuCenti: 200 });
	assert.throws(() => loadConfig({ PI_RESIDENT_MAX_MEMORY: "4GB" }), /^Error: PI_RESIDENT_MAX_MEMORY: a memory size is a whole number/);
	assert.throws(() => loadConfig({ PI_RESIDENT_MAX_CPUS: "0.1" }), /PI_RESIDENT_MAX_CPUS: a CPU size must be at least 0\.25/);
});

test("ensureResidentsDir: created 0700 where new, and refused when another account owns it or it is not a directory (#1136)", async () => {
	const { ensureResidentsDir } = await import("../src/config.mjs");
	const { tempDir } = await import("./helpers/temp-dir.mjs");
	const nodeFs = await import("node:fs");
	const dir = `${tempDir("residents-dir-")}/residents`;
	const uid = typeof process.geteuid === "function" ? process.geteuid() : null;
	ensureResidentsDir(dir, { env: {}, uid });
	assert.equal(nodeFs.statSync(dir).isDirectory(), true);
	if (uid !== null) assert.equal(nodeFs.statSync(dir).mode & 0o777, 0o700);
	const foreign = { ...nodeFs, mkdirSync: () => {}, statSync: () => ({ isDirectory: () => true, uid: 4242 }) };
	assert.throws(() => ensureResidentsDir("/srv/r", { env: {}, uid: 501, fs: foreign }), /is owned by uid 4242, not by this account \(uid 501\)/);
	const file = { ...nodeFs, mkdirSync: () => {}, statSync: () => ({ isDirectory: () => false, uid: 501 }) };
	assert.throws(() => ensureResidentsDir("/srv/r", { env: {}, uid: 501, fs: file }), /is not a directory/);
});
