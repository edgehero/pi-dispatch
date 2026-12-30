/**
 * `pi-dispatch triggers check [file]` (issue #970): judge a triggers file by the rules its readers load it by
 * (`checkTriggersText`, triggers-check.mjs), before it is moved over the file they run. It writes nothing and tells no
 * service anything: a running worker, receiver or poller reloads the file itself once it changes.
 *
 * WHICH FILE: `[file]` when given, else the deployment's, by doctor's rule (`triggersPath`: `PI_TRIGGERS_FILE`, else
 * `./triggers.json` here), which is `run --trigger`'s. A candidate is judged against the deployment's environment in
 * either case, because that is what will load it once it is moved into place. The deployment's current file is read
 * too, when it is another file, for one fact: whether a watch collector runs on it (a pull source).
 *
 * WHICH ENVIRONMENT, from one read of `./.env`, in two halves read two ways:
 *  - The keys the check judges by (`TRIGGERS_CHECK_ENV_KEYS`) through `cliDeploymentEnv`, as `run --trigger` reads its
 *    own: this shell's value, else the `.env`'s here, and a disagreement or a line the service's loader may read
 *    otherwise is refused, since the file would then be judged for a service that is not the one that runs. So is a key
 *    this shell sets and a `.env` that is there has no line for (issue #970), since the services read the `.env`; with no
 *    `.env` at all, this shell's settings are the deployment's.
 *  - The secrets the check asks about (`triggersCheckSecrets`: each watch source's variable, and `WEBHOOK_SECRET` where
 *    `serve` serves GitHub), for their PRESENCE only, through `resolveServiceEnv` over the same two places, never
 *    through `cliDeploymentEnv`, whose disagreement message prints both values (service-env.mjs). The same rule: a
 *    variable set in one place and unset or blank in the other cannot be judged and is refused, naming no value (doctor
 *    judges this shell's then and says the two disagree; a verdict for one of two services would be a guess). That
 *    includes a variable this shell sets and the `.env` does not have at all (issue #970): the services read the
 *    `.env`, so taking this shell's value passed a file their loader refuses. One the `.env` sets and this shell does not
 *    is the `.env`'s, which is what the services read. What reaches the check is a mark per variable (unset, empty,
 *    blank or set) and the judged keys, never a value.
 *
 * EXIT: 0 when every reader that would load the file here takes it; 1 when one refuses (one `error:` line per refusal,
 * naming its readers, then what a start on it would do) or when the file cannot be judged at all (no file, an unreadable
 * one, an argument this command does not take, a deployment `.env` it cannot read the keys from), as every other
 * `pi-dispatch` refusal before work does, and 1 with the usage when no subcommand is given, so a script that forgot
 * `check` moves nothing. Never 2: that is `EXIT_POLICY`, a service's refusal to start that its supervisor must not
 * retry, and this command starts nothing.
 *
 * WHAT CAN NEVER TAKE EFFECT (issue #1325, never-takes-effect.mjs) is said after the notes, taken or refused, and moves no exit
 * code: such a file loads and runs, and only a person knows whether the rule was meant. It reads the pause windows, the limits,
 * the projects and the settings of this deployment, found by the same rule as the keys above; where that cannot be told, the
 * line says what was not judged.
 *
 * `run --trigger` keeps its own reading of the file: firing a cron job has nothing to do with a watch source's secret.
 *
 * THE CONSOLE (issue #1359) judges a file a person pasted by this same function, the text in hand (`text`), so its Check a
 * whole triggers file says what this command says. That is why the triggers path comes from a leaf (`triggers-path.mjs`):
 * importing doctor here would carry the model providers' SDKs into the console.
 */
import { automationLabel } from "./automation-name.mjs";
import { existsSync as fsExistsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { cliDeploymentEnv, resolveServiceEnv, serviceEnvFileOf, serviceEnvLoader } from "./service-env.mjs";
import { NEVER_ENV_KEYS, neverOfFiles } from "./never-files.mjs";
import { neverWords } from "./never-takes-effect.mjs";
import { TRIGGERS_CHECK_ENV_KEYS, TRIGGERS_READERS, checkTriggersText, triggersCheckSecrets } from "./triggers-check.mjs";
import { parseTriggersDocument } from "./triggers.mjs";
import { triggersPath } from "./triggers-path.mjs";
import { hostBudgetSettings } from "./host-budget.mjs";
import { jobSizeDefaults } from "./job-size.mjs";
import { parseProjects } from "./projects.mjs";
import { parseScopedLimits } from "./scoped-limits.mjs";
import { triggerSizeChecks, triggerSizeFacts, triggerSizePidsWords, triggerSizeSetWords } from "./trigger-size-doctor.mjs";

const USAGE = `pi-dispatch triggers check [file]
    judge a triggers file by the rules the worker, the receiver (serve), the poller and the watch collector load it
    by, before you move it over the file they run: [file], else PI_TRIGGERS_FILE, else ./triggers.json here, against
    this deployment's settings (this shell, else ./.env, refused where the two disagree). Exit 0 when every one of them
    that reads it here takes it; exit 1 names each that refuses and why. It also names what can never take effect in it,
    which no exit code says. It changes nothing: running services reload the file themselves.
`;

/** `a`, `a and b`, `a, b and c`. */
function listed(words, last = "and") {
	return words.length <= 1 ? words.join("") : `${words.slice(0, -1).join(", ")} ${last} ${words.at(-1)}`;
}

/**
 * A value's presence as the loaders test it (trimmed): "set", or "" (empty) and " " (blank), told apart for the words
 * alone. Empty and blank are the same to every reader since the poller's stand-in for an empty WEBHOOK_SECRET went
 * (issue #1006), so they never disagree.
 */
function presenceMark(value) {
	if (typeof value !== "string") return undefined;
	if (value === "") return "";
	return value.trim() === "" ? " " : "set";
}

const MARK_WORDS = { "": "empty", " ": "blank", set: "set" };

/**
 * `names` resolved from this shell and the `.env` (`file`, a `serviceEnvFileOf` result, null, or the error its read
 * threw) as presence marks: `{ env }`, or `{ problem }` when one cannot be told, a value never in either.
 */
function secretMarks(names, { env, envPath, file }) {
	if (names.length === 0) return { env: {} };
	if (file instanceof Error) {
		const unset = names.filter((k) => typeof env[k] !== "string");
		if (file.code !== "ENOENT" && unset.length > 0) return { problem: `${envPath} could not be read (${file.code ?? "error"}), so whether ${listed(unset)} ${unset.length === 1 ? "is" : "are"} set cannot be told` };
	}
	const read = resolveServiceEnv({ env, file: file instanceof Error ? null : file, keys: names });
	const unread = [...read.unread.map((u) => u.key), ...read.hazardSkipped];
	if (unread.length > 0) return { problem: `${envPath} has a line for ${listed(unread)} that the service's loader may read differently, so whether ${unread.length === 1 ? "it is" : "they are"} set cannot be told (pi-dispatch doctor names the line)` };
	// Set in this shell and absent from the .env (issue #970): a service reading the .env runs without it, so judging this
	// shell's value would pass a file the services refuse at their start. Empty or blank here and absent there are both
	// missing to every reader, and are judged so.
	const shellOnly = read.shellOnly.filter((k) => presenceMark(env[k]) === "set");
	if (shellOnly.length > 0) return { problem: `${listed(shellOnly)} ${shellOnly.length === 1 ? "is" : "are"} set in this shell and not in ${envPath} (no value is shown), and the services read the .env, so whether ${shellOnly.length === 1 ? "it is" : "they are"} set for them cannot be told: add ${shellOnly.length === 1 ? "it" : "them"} to the .env, or unset ${shellOnly.length === 1 ? "it" : "them"} in this shell` };
	// Two values that are both set are no business of this command's: presence is all it judges.
	const split = read.disagreements.filter((d) => (presenceMark(d.shell) === "set") !== (presenceMark(d.file) === "set"));
	if (split.length > 0) return { problem: `${split.map((d) => `${d.key} is ${MARK_WORDS[presenceMark(d.shell)]} in this shell and ${MARK_WORDS[presenceMark(d.file)]} in ${envPath}`).join("; ")} (neither value is shown), so whether ${split.length === 1 ? "it is" : "they are"} set cannot be told: make them agree (the service runs the file's)` };
	return { env: Object.fromEntries(names.map((key) => [key, presenceMark(read.env[key])])) };
}

/** `5 triggers (2 cron, 2 forge, 1 watch, 1 spent one-shot)`. */
function countsText({ triggers, cron, forge, watch }, off = 0) {
	const spent = triggers - cron - forge - watch - off;
	const parts = [`${cron} cron`, `${forge} forge`, `${watch} watch`, ...(off > 0 ? [`${off} switched off`] : []), ...(spent > 0 ? [`${spent} spent one-shot${spent === 1 ? "" : "s"}`] : [])];
	return `${triggers} trigger${triggers === 1 ? "" : "s"} (${parts.join(", ")})`;
}

/** One automation of the check's answer, by its row, its type and the name a person gave it. */
const rowText = ({ index, type, name }) => `row ${index + 1} (${type}${name === undefined ? "" : `, "${name}"`})`;

/**
 * The deployment's environment read, the file read and the check run, as `triggers check` does them: `file` (resolved
 * against `cwd`) when given, else the deployment's own triggers file. Returns `{ path, text, result }` (`result` is
 * `checkTriggersText`'s) or `{ problem }`, a sentence saying why the file could not be judged, never a value; with
 * `path` and `text` beside it where the file was read and only judging it failed. Shared with `pi-dispatch status`
 * (issue #970), which judges the deployment's file this way to say why a poller keeps an older copy, and compares the
 * text's digest with the copy the poller refused even where this shell cannot judge it.
 *
 * `secrets`, when given, limits the secrets resolved from this shell and the `.env` to those names; any other the check
 * asks about is judged unset and never resolved, so a disagreement on it cannot leave the file unjudged. `triggers
 * check` resolves every one. `status` passes none, since no secret the check asks about is a poller's (a watch
 * source's secret and WEBHOOK_SECRET are `serve`'s alone, issues #994 and #1006), and keeps only refusals that name the
 * poller, so an unset one adds nothing it reads.
 *
 * `text`, when given, is the file in hand (the console's Check a whole triggers file, issue #1359): it is judged as if it
 * stood at `file`, else at the deployment's own triggers file, which it would replace, and nothing reads it from disk. The
 * file there now is still read for one fact, whether a watch collector runs on it, since the text in hand is not it.
 * `folders` false leaves the folders the file names unjudged on this machine (`checkTriggersText`'s), for a reader who may not
 * learn the host's layout. `secretsJudged` false resolves no secret at all, so none can leave the file unjudged, and judges
 * none (`checkTriggersText`'s), for a reader who may not learn which variables this deployment sets: a watch source's secret
 * is a name the file chooses.
 */
export async function judgeDeploymentTriggers({ file = undefined, text: inHand = undefined, folders = true, secretsJudged = true, env = process.env, cwd = process.cwd(), platform = process.platform, readEnv = (p) => readFileSync(p), readText = (p) => readFileSync(p, "utf8"), existsSync = fsExistsSync, now = Date.now, check = checkTriggersText, secrets: only = null } = {}) {
	// One read of the deployment `.env` for both halves, so the two cannot be judged from two different files.
	const envPath = join(cwd, ".env");
	let envRead;
	try {
		envRead = readEnv(envPath);
	} catch (error) {
		envRead = error instanceof Error ? error : new Error(String(error));
	}
	const deployment = cliDeploymentEnv(env, TRIGGERS_CHECK_ENV_KEYS, { cwd, platform, readFile: () => {
		if (envRead instanceof Error) throw envRead;
		return envRead;
	} });
	if (deployment.problem) return { problem: `${deployment.problem}, so the file cannot be judged as this deployment's services load it` };
	let envFile = envRead;
	if (!(envRead instanceof Error)) {
		try {
			envFile = serviceEnvFileOf(envRead, envPath, serviceEnvLoader(platform));
		} catch (error) {
			envFile = error instanceof Error ? error : new Error(String(error));
		}
	}
	// A setting this shell sets and the .env has no line for (issue #970): the services read the .env, so judging with this
	// shell's value would pass a file they refuse, or refuse one they take. Refused like a secret, once the file is read.
	// With no .env at all there is nothing to differ from, and this shell's settings are the deployment's as before.
	const shellOnly = envFile instanceof Error ? [] : resolveServiceEnv({ env, file: envFile, keys: TRIGGERS_CHECK_ENV_KEYS }).shellOnly;
	// Empty in this shell and absent from the .env is unset, as for a secret: the services run without it. Dropped, never
	// judged as empty, since an empty setting can mean something an absent one does not (an empty PI_TRIGGERS_FILE is a
	// refusal to every reader, an absent one is ./triggers.json).
	const settingsHere = shellOnly.filter((key) => env[key] !== "");
	const serviceEnv = shellOnly.length === 0 ? deployment.env : Object.fromEntries(Object.entries(deployment.env).filter(([key]) => !shellOnly.includes(key)));
	const deployed = triggersPath(serviceEnv, cwd);
	const path = file !== undefined ? resolve(cwd, file) : deployed;
	const one = settingsHere.length === 1;
	const settingsProblem = `${listed(settingsHere)} ${one ? "is" : "are"} set in this shell and not in ${envPath} (no value is shown), and the services read the .env, so the file cannot be judged as they load it: add ${one ? "it" : "them"} to the .env, or unset ${one ? "it" : "them"} in this shell`;
	if (path === "") return { problem: "PI_TRIGGERS_FILE is set to an empty value, so there is no file to judge, and every reader refuses to start on it: set it to the file, or delete the line" };
	let text = inHand;
	if (text === undefined) try {
		text = readText(path);
	} catch (error) {
		// The settings first: a file missing where the services look may be one this shell's PI_TRIGGERS_FILE points past.
		if (settingsHere.length > 0) return { problem: settingsProblem };
		return { problem: error?.code === "ENOENT" ? `no triggers file at ${path}` : `${path} could not be read (${error?.code ?? "error"})` };
	}
	if (settingsHere.length > 0) return { path, text, problem: settingsProblem };
	// Whether a watch collector runs here, from the file it runs on now; nothing when that is this very file, or unread.
	let currentCollects = false;
	if (deployed !== "" && (deployed !== path || inHand !== undefined)) {
		try {
			currentCollects = Object.values(parseTriggersDocument(readText(deployed), deployed).watchSources ?? {}).some((s) => s.pull);
		} catch {}
	}

	const judged = Object.fromEntries(TRIGGERS_CHECK_ENV_KEYS.filter((k) => typeof serviceEnv[k] === "string").map((k) => [k, serviceEnv[k]]));
	const asked = triggersCheckSecrets(text, path, judged);
	const secrets = secretMarks(!secretsJudged ? [] : only === null ? asked : asked.filter((name) => only.includes(name)), { env, envPath, file: envFile });
	if (secrets.problem) return { path, text, problem: secrets.problem };
	// Other settings of this deployment by the same rule (issue #1325): `{ env }`, or `{ problem }` where the service might run
	// on another value than this shell shows.
	const settingsOf = (keys) => {
		const read = cliDeploymentEnv(env, keys, { cwd, platform, readFile: () => {
			if (envRead instanceof Error) throw envRead;
			return envRead;
		} });
		if (read.problem) return read;
		const here = envFile instanceof Error ? [] : resolveServiceEnv({ env, file: envFile, keys }).shellOnly.filter((key) => env[key] !== "");
		return here.length > 0 ? { problem: `${listed(here)} ${here.length === 1 ? "is" : "are"} set in this shell and not in ${envPath}` } : { env: Object.fromEntries(keys.filter((key) => typeof read.env[key] === "string").map((key) => [key, read.env[key]])) };
	};
	return { path, text, settingsOf, result: check(text, path, { env: { ...judged, ...secrets.env }, existsSync, cwd, now, currentCollects, ...(folders ? {} : { folders }), ...(secretsJudged ? {} : { secretsJudged }) }) };
}

/** The files a proof of what never takes effect reads, as a sentence names each. */
const NEVER_FILES = Object.freeze({ "pause-windows": "the pause windows file", "scoped-limits": "the scoped limits file", projects: "the projects file", settings: "the settings", "model-endpoints": "the model endpoints file" });

/**
 * What can never take effect in a file the loader takes (issue #1325), from `judgeDeploymentTriggers`' answer: `{ notes, untold }`,
 * each note `{ reason, index or rules, title, sentence }` in `neverWords`' words with the automation named by `ruleOf(index, entry)`
 * (the command line's own label by default) and a folder by `placeOf(scope)` (as it is by default), and `untold` the sentences
 * naming what was not judged and why. Null for a file that
 * does not load, of which nothing is proved. Shared with the console's whole-file check (issue #1359), which names an
 * automation as its pages do. `settingsNamed` false says a setting that could not be told without naming it or where it is
 * set, for a reader who may not learn which variables this deployment sets.
 */
export function triggersNeverOf({ text, path, settingsOf }, { env, cwd, readText, existsSync, now, ruleOf = (index, entry) => automationLabel(entry, index), placeOf = (scope) => scope, settingsNamed = true }) {
	let triggers;
	let modelPools;
	try {
		({ triggers, modelPools } = parseTriggersDocument(text, path));
	} catch {
		return null;
	}
	const settings = settingsOf(NEVER_ENV_KEYS);
	// env-internal HOME, USERPROFILE: this account's home, where the worker looks for its settings file when no setting names one.
	const { notes, untold } = neverOfFiles(triggers, { modelPools, env: settings.env ?? null, home: env.HOME ?? env.USERPROFILE, cwd, fs: { readFileSync: readText, existsSync }, now: now() });
	const said = notes.map((note) => ({ reason: note.reason, ...(note.index === undefined ? { rules: [...note.rules] } : { index: note.index }), ...neverWords(note, { ruleOf: (index) => ruleOf(index, triggers[index]), placeOf }) }));
	if (settings.problem) return { notes: said, untold: [`whether a job cap or a pause window keeps a trigger from ever running was not judged: ${settingsNamed ? settings.problem : "this deployment's settings could not be told here"}`] };
	return { notes: said, untold: untold.map(({ reason, file }) => `whether ${reason === "no-open-hour" ? "its pause windows leave a place no open hour" : "a job cap is above what a window holds"} was not judged: ${NEVER_FILES[file]} could not be read here`) };
}

/**
 * What can never take effect in a file the loader takes (issue #1325), as lines: one per proof, and one naming what could not
 * be judged and why, so a file with nothing said is one with nothing found.
 */
function neverLines(judged, deps) {
	const never = triggersNeverOf(judged, deps);
	if (never === null) return [];
	return [...never.notes.map(({ reason, title, sentence }) => `never takes effect: ${reason === "job-cap-over-window" ? `${title}. ` : ""}${sentence}`), ...never.untold.map((line) => `note: ${line}`)];
}

/** The settings a trigger's size is judged with (issue #1610): the size its jobs take the rest of from, and this host's budget. */
const SIZE_ENV_KEYS = Object.freeze(["PI_PROJECTS_FILE", "PI_SCOPED_LIMITS_FILE", "PI_JOB_MEMORY", "PI_JOB_CPUS", "PI_HOST_MEMORY_BUDGET", "PI_HOST_CPU_BUDGET", "PI_WORKER_NAME"]);

/**
 * Each trigger with a job size of its own (issue #1610), as lines, and a warning where it can never fit the budget this deployment
 * sets as a value, or a project's `hostShare` of it. A budget that is `auto` depends on what the runtime says, which this command
 * never asks: a note leaves it to doctor, as it leaves the live hosts. What could not be read is said, never judged. Nothing here
 * refuses a file: a size that fits no host is a job the worker refuses before it spends, not a file a reader does.
 */
function sizeLines({ text, result, settingsOf }, { cwd, readText }) {
	if ((result.sizes ?? []).length === 0) return [];
	const settings = settingsOf(SIZE_ENV_KEYS), entries = JSON.parse(text).triggers;
	// Where a trigger names no venue its jobs run on the first of PI_BACKENDS (config.mjs `defaultBackend`), asked for on its own: a
	// problem with it leaves out how many processes, and the budget is judged all the same.
	const venues = settingsOf(["PI_BACKENDS"]);
	const pidsWords = (t) => {
		const own = entries?.[t.index]?.run?.backend;
		return own === undefined && venues.problem ? "" : triggerSizePidsWords(t, own ?? String(venues.env?.PI_BACKENDS ?? "").split(",")[0].trim());
	};
	const lines = result.sizes.map((t) => `size ${rowText(t)}: ${triggerSizeSetWords(t)}${pidsWords(t)}`);
	lines.push("note: a job gets the size its trigger has in the worker's own file when it is picked up, so an edit reaches the jobs already in line");
	if (settings.problem) return [...lines, `note: whether these sizes fit this host was not judged: ${settings.problem}`];
	const env = settings.env;
	try {
		const load = (key, parse) => ((env[key] ?? "") === "" ? [] : parse(readText(resolve(cwd, env[key])), env[key]));
		const { memMiB, cpuCenti } = jobSizeDefaults(env);
		const budget = hostBudgetSettings(env, { memMiB, cpuCenti });
		const amount = (half, key) => (half.mode === "value" ? half[key] : half.mode === "off" ? Infinity : null);
		const facts = triggerSizeFacts({ entries, rows: result.sizes.reduce((rows, t) => ((rows[t.index] = { label: rowText(t), served: true, own: null }), rows), []), projects: load("PI_PROJECTS_FILE", parseProjects), limits: load("PI_SCOPED_LIMITS_FILE", parseScopedLimits), env });
		const warned = triggerSizeChecks(facts, { memMiB: amount(budget.memory, "memMiB"), cpuCenti: amount(budget.cpus, "cpuCenti") }, { fleet: Boolean(env.PI_WORKER_NAME) }).filter((c) => c.warn === true);
		for (const { label, fix } of warned) lines.push(`warning: ${label}. To fix it: ${fix}`);
	} catch (error) {
		return [...lines, `note: whether these sizes fit this host was not judged: ${typeof error?.code === "string" ? `a file it needs could not be read (${error.code})` : error?.message ?? "its settings do not load"}`];
	}
	lines.push("note: pi-dispatch doctor holds them against what this host really has and against the live hosts");
	return lines;
}

export async function runTriggers(argv = [], deps = {}) {
	const {
		env = process.env,
		cwd = process.cwd(),
		platform = process.platform,
		out = (s) => process.stdout.write(s),
		err = (s) => process.stderr.write(s),
		readEnv = (p) => readFileSync(p),
		readText = (p) => readFileSync(p, "utf8"),
		existsSync = fsExistsSync,
		now = Date.now,
		check = checkTriggersText,
	} = deps;
	const sub = argv[0];
	if (sub === "--help" || sub === "-h" || sub === "help") {
		out(USAGE);
		return 0;
	}
	if (sub !== "check") {
		err(sub === undefined ? USAGE : `pi-dispatch triggers: unknown subcommand ${JSON.stringify(sub)}\n${USAGE}`);
		return 1;
	}
	const args = argv.slice(1);
	if (args.includes("--help") || args.includes("-h")) {
		out(USAGE);
		return 0;
	}
	// A file whose name starts with a dash is written ./-name, as for any command: a flag is never read as a path.
	const flag = args.find((a) => a.startsWith("-"));
	if (flag !== undefined) {
		err(`error: pi-dispatch triggers check takes no flag (got ${JSON.stringify(flag)})\n${USAGE}`);
		return 1;
	}
	if (args.length > 1) {
		err(`error: pi-dispatch triggers check takes one file (got ${args.length})\n${USAGE}`);
		return 1;
	}

	const judged = await judgeDeploymentTriggers({ file: args[0], env, cwd, platform, readEnv, readText, existsSync, now, check });
	if (judged.problem) {
		err(`error: ${judged.problem}\n`);
		return 1;
	}
	const { path, result } = judged;
	const never = neverLines(judged, { env, cwd, readText, existsSync, now });
	if (result.ok) {
		const who = result.readers.map((r) => `the ${r}`);
		out(`${path}: ${countsText(result.counts, result.off?.length ?? 0)}. ${listed(who).replace(/^t/, "T")} ${who.length === 1 ? "takes" : "take"} it, and running ones reload it themselves.\n`);
		// Issue #1359: each automation that is switched off, which the counts above leave out of their kinds.
		for (const t of result.off ?? []) out(`off ${rowText(t)}: nothing starts it until it is switched on; jobs it queued before go on\n`);
		// Issue #1394: each named lock and the triggers whose jobs run one at a time under it, by row (an entry's index plus one).
		for (const { name, triggers } of result.locks ?? []) out(`lock ${name}: ${triggers.map(rowText).join(", ")}${triggers.length === 1 ? "; no other trigger names it yet" : ""}\n`);
		if ((result.locks ?? []).length > 0) out("note: jobs already queued keep the locks they were queued with, and also take any lock their trigger names now\n");
		// Issue #1409: each trigger's thinking level, by row, and what it means for a model that lacks it.
		for (const t of result.thinking ?? []) out(`thinking ${rowText(t)}: ${t.level}\n`);
		if ((result.thinking ?? []).length > 0) out("note: each model a job runs on thinks at the nearest level it has (the run record says which), and a job image must declare runThinkingLevel\n");
		// Issue #1610: each trigger's own job size, by row, and where it can never fit.
		for (const line of sizeLines(judged, { cwd, readText })) out(`${line}\n`);
		for (const note of result.notes) out(`note: ${note}\n`);
		for (const line of never) out(`${line}\n`);
		return 0;
	}
	for (const { readers, reason } of result.refusals) err(`error: ${listed(readers.map((r) => `the ${r}`))} ${readers.length === 1 ? "refuses" : "refuse"} it: ${reason}\n`);
	for (const note of result.notes) err(`note: ${note}\n`);
	for (const line of never) err(`${line}\n`);
	const refusing = [...new Set(result.refusals.flatMap((r) => r.readers))];
	const starting = TRIGGERS_READERS.filter((r) => refusing.includes(r));
	err(`A ${listed(starting, "or")} started on ${path} refuses to start (exit 2, not restarted); one already running keeps the last copy that loaded.\n`);
	return 1;
}
