/**
 * Four things a person asks of one machine (issue #1361, INT-HOST-REQUESTS), each a plan that only looks and an apply bound to it:
 * `image-pull`, `service-log`, `venue-check` and `metrics-timer`. `machine-contract.mjs` has their shapes; the proxy's two are
 * `machine-proxy.mjs`'s, and leaving or renaming a machine is `machine-rename.mjs`'s and `machine-retire.mjs`'s.
 *
 * image-pull      THE NAME IS CODE. A request carries a release number and nothing else; what is pulled is that tag of
 *                 `OFFICIAL_REPOSITORY`. The release must be one the npm registry has of pi-dispatch, and one this machine has a
 *                 reason to run: its own or a newer one, the one its upgrade record would put back, or one it pulled before. So a
 *                 forged request cannot put a machine on an old image of its choice. Never while the machine's jobs are held for
 *                 a full disk. The image is recorded as pulled (image-record.mjs), or no cleaning would ever remove it.
 *                 `PI_JOB_IMAGE` is pointed at it only where the value there is the official image already; any other is the
 *                 operator's, left and named. The short name a default install runs (`pi-job:latest`) says nothing of whose it
 *                 is, so the image under it proves it: a repository digest of ours on that very image, or it is left alone too. The worker reads it at its next start. The pull is this worker's own child: one at
 *                 a time, bounded, ended with the worker; its end is in the next plan's `last`, and asking again finishes it.
 * service-log     The end of the worker's own log, the journal's or launchd's two files. Every line goes through doctor's
 *                 publishing rules, with this deployment's secret values, before it leaves the machine.
 * venue-check     `pi-dispatch doctor --live --venue <venue>`, the worker's own child; its result is published as doctor's is.
 * metrics-timer   `pi-dispatch metrics --out <folder>/metrics/pi-dispatch.prom` on a timer of this account's service manager. Its
 *                 units carry a marker line, and one without it is never replaced or removed (`foreign-service`).
 */
import { createHash, randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { dirname, join } from "node:path";
import { lastingNodePath } from "./node-path.mjs";
import { envDigestInputs, planEnvChange, writeEnvChange } from "./host-env-ops.mjs";
import { OFFICIAL_REPOSITORY, isOfficialRef, readImageRecord } from "./image-record.mjs";
import { runWithInput } from "./endpoint-grants.mjs";
import { redactText } from "./doctor-results.mjs";
import { MACHINE_LIMITS } from "./machine-contract.mjs";
import { readUnitNode, systemdWord } from "./service.mjs";
import { compareVersions } from "./updates.mjs";

const hash = (v) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const refused = (reason, extra = {}) => ({ state: "refused", reason, ...extra });
const answer = (got) => (got.state ? got : { state: "planned", reason: "ready", digest: got.digest, plan: got.plan });
const DEFAULT_IMAGE = "pi-job:latest";
export const officialImageOf = (release) => `${OFFICIAL_REPOSITORY}:${release}`;

/**
 * `own` is the release this worker is, `back()` the one its upgrade record would put back (or null), `published(release)` answers
 * `{ version }`, `{ missing }` or `{ failed }`; `held()` whether jobs are held for a full disk; `digests(runtime, ref)` an image's repository digests, false where it is not
 * there and null where that was not read; `spawner` the bounded child runner
 * (doctor-spawner.mjs), `recorded(ref)` puts the pulled image on this machine's list; `env` what `planEnvChange` takes.
 */
export function makeImagePull({ host, dir, own, venues = [], back = () => null, published, held, digests, present, recorded, spawner, env, lock = () => ({ release() {} }), now = Date.now, log = () => {} }) {
	let last = null;
	const setTo = (value) => planEnvChange({ ...env, op: "env-set", key: "PI_JOB_IMAGE", value, origin: "child" });

	/** What `PI_JOB_IMAGE` names now and whether it is ours: `{ kind, value }`, or null where the file does not read. */
	async function setting(planned, runtimes) {
		const value = planned.before === null || planned.before === "" ? DEFAULT_IMAGE : planned.before;
		if (isOfficialRef(value)) return { kind: "official", value };
		if (value !== DEFAULT_IMAGE) return { kind: "custom", value };
		const there = (await Promise.all(runtimes.map((bin) => digests(bin, value)))).filter((d) => d !== false);
		return { kind: there.length > 0 && there.every((d) => d?.some((one) => one.startsWith(`${OFFICIAL_REPOSITORY}@sha256:`))) ? "official" : "default", value };
	}

	async function look({ release }) {
		const runtimes = venues.filter((v) => v === "docker" || v === "podman");
		if (runtimes.length === 0) return refused("venue-unknown");
		if (held()) return refused("disk-held");
		const ref = officialImageOf(release);
		const planned = setTo(ref);
		if (planned.refusal) return refused(planned.refusal);
		const here = await Promise.all(runtimes.map((bin) => present(bin, ref)));
		if (here.some((v) => v === null)) return refused("unavailable");
		const marks = readImageRecord(dir);
		const pulledBefore = marks.ok && Object.values(marks.images).some((m) => m.by === "pulled" && m.release === release);
		if (compareVersions(release, own) < 0 && release !== back() && !pulledBefore) return refused("not-newer");
		const seen = await published(release);
		if (seen?.missing) return refused("not-published");
		if (seen?.version !== release) return refused("npm-unavailable");
		const set = await setting(planned, runtimes);
		const plan = { release, venues: runtimes, present: here.every(Boolean), setting: set, repoint: set.kind === "official" && set.value !== ref, running: spawner.isRunning() === true, last };
		if (plan.running) return { state: "unchanged", reason: "running", plan };
		if (plan.present && !plan.repoint) return { state: "unchanged", reason: "ready", plan };
		return { plan, ref, digest: hash({ op: "image-pull", host, ref, runtimes, repoint: plan.repoint, env: envDigestInputs(planned) }) };
	}

	async function pull(got) {
		const end = (state, reason) => {
			last = { at: Number(now()), release: got.plan.release, state, reason };
			log("image_pull_ended", { release: got.plan.release, state, reason });
		};
		for (const bin of got.plan.venues) {
			const ended = await new Promise((resolve) => void Promise.resolve(spawner.runOnce({ execPath: bin, argv: ["pull", got.ref], timeoutMs: MACHINE_LIMITS.imagePullMs, onEnd: resolve })).catch(() => resolve({ code: null })));
			if (ended.closed) return end("unknown", "worker-stopping");
			if (ended.code !== 0) return end("refused", ended.timedOut ? "process-timeout" : "pull-failed");
			// Only Docker's images are cleaned up, so only they are listed.
			if (bin === "docker" && !(await recorded(got.ref))?.ok) return end("partial", "images-unread");
		}
		if (!got.plan.repoint) return end("applied", null);
		const locked = lock();
		if (locked?.refusal) return end("partial", locked.refusal);
		try {
			const fresh = setTo(got.ref);
			if (fresh.refusal) return end("partial", fresh.refusal);
			if (fresh.unchanged) return end("applied", null);
			// The value a person saw may have been changed while the image came in: only the official image is replaced.
			if ((await setting(fresh, got.plan.venues)).kind !== "official") return end("partial", "plan-stale");
			const wrote = writeEnvChange(fresh, env);
			return wrote.state === "applied" || wrote.state === "unchanged" ? end("applied", null) : end("partial", wrote.reason);
		} finally {
			locked?.release?.();
		}
	}
	return {
		plan: async (input) => answer(await look(input)),
		async apply(input, expected) {
			const got = await look(input);
			if (got.state) return got;
			if (got.digest !== expected) return refused("plan-stale");
			void pull(got).catch(() => { last = { at: Number(now()), release: got.plan.release, state: "unknown", reason: "unavailable" }; });
			return { state: "applied", reason: "ready", effects: ["start-image-pull", ...(got.plan.repoint ? ["write-env"] : [])], plan: got.plan };
		},
	};
}

/** The end of a regular file, never a link's: its last whole lines within `bytes`, or null where there is none. */
function endOf(path, { fs, lines, bytes = 256 * 1024 }) {
	let fd;
	try {
		fd = fs.openSync(path, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
	} catch (error) {
		if (error?.code === "ENOENT") return null;
		throw error;
	}
	try {
		const st = fs.fstatSync(fd);
		if (!st.isFile()) throw Object.assign(new Error("not a regular file"), { code: "ENOTFILE" });
		const length = Math.min(st.size, bytes);
		const buffer = Buffer.alloc(length);
		fs.readSync(fd, buffer, 0, length, st.size - length);
		let text = buffer.toString("utf8");
		if (length < st.size) text = text.slice(text.indexOf("\n") + 1 || text.length);
		const all = text.split("\n").filter((l) => l !== "");
		return { lines: all.slice(-lines), size: st.size, cut: length < st.size || all.length > lines };
	} finally {
		fs.closeSync(fd);
	}
}

/** What a journal of the user's service manager holds, `-o json` newest first, as whole lines: `[{ text, at }]`, oldest first. */
function journalLines(stdout, asked) {
	const entries = [];
	const raw = String(stdout).split("\n").filter((l) => l !== "");
	let short = raw.length < asked;
	for (const line of raw) {
		// Past the most that is kept the last one read is cut short, and so is the oldest line.
		try { entries.push(JSON.parse(line)); } catch { short = false; break; }
	}
	const lines = [];
	// journald cuts a long line into entries (its LineMax, 48 KiB) and says so on each but the last: joined, or a secret across a cut
	// is in neither.
	let goesOn = false;
	for (const e of entries.reverse()) {
		const text = Array.isArray(e.MESSAGE) ? Buffer.from(e.MESSAGE).toString("utf8") : String(e.MESSAGE ?? "");
		if (goesOn) lines.at(-1).text += text; else lines.push({ text, at: Math.floor(Number(e.__REALTIME_TIMESTAMP) / 1000) });
		goesOn = e._LINE_BREAK === "line-max";
	}
	// The oldest may be the end of a line whose start was not read.
	return { lines: short ? lines : lines.slice(1), cut: !short };
}

/**
 * The texts without any PEM block, the count of them unchanged: from its BEGIN to its END on one line or across many, or as far as
 * what follows looks like its body where the END was not read, and back over what looks like its body where the BEGIN was not.
 */
function withoutPem(texts) {
	const all = texts.join("\n");
	const BODY = /[A-Za-z0-9+/=\s\\:,-]/;
	const cuts = [];
	const mark = /-----(BEGIN|END) [A-Z0-9 ]+-----/g;
	let from = null;
	for (let m = mark.exec(all); m !== null; m = mark.exec(all)) {
		const floor = cuts.at(-1)?.[1] ?? 0;
		if (m[1] === "BEGIN") { from ??= m.index; continue; }
		if (from === null) for (from = m.index; from > floor && BODY.test(all[from - 1]); from -= 1);
		cuts.push([from, mark.lastIndex]);
		from = null;
	}
	if (from !== null) { let end = all.indexOf("-----", from + 11) + 5; while (end < all.length && BODY.test(all[end])) end += 1; cuts.push([from, end]); }
	let out = "", at = 0;
	for (const [start, end] of cuts) { out += `${all.slice(at, start)}[redacted: a key]${"\n".repeat(all.slice(start, end).split("\n").length - 1)}`; at = end; }
	return (out + all.slice(at)).split("\n");
}
/** A value with more than one line is in no line whole, so each line of it that is long enough to be a secret is one too. */
const lineSecrets = (values) => values.flatMap((v) => (/\n/.test(v) ? [v, ...v.split("\n").map((l) => l.trim()).filter((l) => l.length >= 16)] : [v]));

/** `secrets()` this deployment's secret values, `redactor(values)` doctor's rule for them. */
export function makeServiceLog({ host, dir, platform = process.platform, fs = nodeFs, run = runWithInput, spawnFn, secrets = () => [], redactor }) {
	const source = platform === "linux" ? "journal" : platform === "darwin" ? "file" : null;
	const digest = hash({ op: "service-log", host, source });
	async function read() {
		const max = MACHINE_LIMITS.logLines;
		if (source === "journal") {
			const got = await run(spawnFn, "journalctl", ["--user", "-u", "pi-dispatch-worker.service", "-n", String(max + 1), "-r", "--no-pager", "-o", "json", "--output-fields=MESSAGE,_LINE_BREAK"], "", { timeoutMs: 10_000, maxStdout: 4 * 1024 * 1024 });
			if (got.code !== 0) return null;
			const { lines, cut } = journalLines(got.stdout, max + 1);
			return { lines: lines.map((l) => l.text), at: lines.map((l) => l.at), size: null, cut };
		}
		// launchd keeps two files; what the worker says of a crash is in the second.
		const out = endOf(join(dir, "logs", "worker.out.log"), { fs, lines: max - 30 });
		const err = endOf(join(dir, "logs", "worker.err.log"), { fs, lines: 30 });
		if (out === null && err === null) return null;
		return { lines: [...(out?.lines ?? []), ...(err?.lines ?? []).map((l) => `stderr | ${l}`)], size: (out?.size ?? 0) + (err?.size ?? 0), cut: Boolean(out?.cut || err?.cut) };
	}
	const plan = (service, shown = null) => ({ service, source, shown });
	return {
		plan: async ({ service }) => (source === null ? refused("unsupported") : { state: "planned", reason: "ready", digest, plan: plan(service) }),
		async apply({ service }, expected) {
			if (source === null) return refused("unsupported");
			if (expected !== digest) return refused("plan-stale");
			let got;
			try { got = await read(); } catch { got = null; }
			if (got === null) return refused("logs-unreadable");
			const redact = redactor(lineSecrets(secrets()));
			const texts = withoutPem(got.lines.map((l) => l.replace(/\n/g, " ")));
			const stamp = (i) => (Number.isFinite(got.at?.[i]) ? `${new Date(got.at[i]).toISOString()} ` : "");
			const lines = [];
			let bytes = 2;
			let dropped = 0;
			for (let i = texts.length - 1; i >= 0; i -= 1) {
				// The lines a key was on.
				if (texts[i] === "") continue;
				// Cut for the page only after every rule has seen the whole of it.
				const line = stamp(i) + redactText(texts[i], { redact, max: 1_900 });
				const size = Buffer.byteLength(JSON.stringify(line), "utf8") + 1;
				if (bytes + size > MACHINE_LIMITS.logAnswerBytes) { dropped = i + 1; break; }
				lines.unshift(line);
				bytes += size;
			}
			return { state: "applied", reason: "ready", effects: ["read-service-log"], plan: plan(service, { lines, size: got.size, cut: got.cut, dropped }) };
		},
	};
}

/** `venues` the backends this worker blesses. */
export function makeVenueCheck({ host, venues = [], cliPath, spawner, now = Date.now, log = () => {} }) {
	let last = null;
	const argv = (venue) => [cliPath, "doctor", "--live", `--venue=${venue}`];
	const look = ({ venue }) => {
		if (!venues.includes(venue)) return refused("venue-unknown");
		return { plan: { venue, running: spawner.isRunning() === true, boundSec: MACHINE_LIMITS.venueCheckMs / 1000, last }, digest: hash({ op: "venue-check", host, venue }) };
	};
	return {
		async plan(input) {
			const got = look(input);
			return got.plan?.running ? { state: "unchanged", reason: "running", plan: got.plan } : answer(got);
		},
		async apply(input, expected) {
			const got = look(input);
			if (got.state) return got;
			if (got.digest !== expected) return refused("plan-stale");
			if (got.plan.running) return { state: "unchanged", reason: "running" };
			void Promise.resolve(spawner.runOnce({ argv: argv(input.venue), timeoutMs: MACHINE_LIMITS.venueCheckMs, onEnd: (end) => {
				if (end.spawned === false && !end.closed) { last = { at: Number(now()), venue: input.venue, state: "refused", reason: "process-failed" }; return; }
				const state = end.closed ? "unknown" : end.code === 0 ? "applied" : end.code === 1 ? "partial" : "unknown";
				last = { at: Number(now()), venue: input.venue, state, reason: state === "applied" ? null : end.closed ? "worker-stopping" : end.timedOut ? "process-timeout" : state === "partial" ? "doctor-incomplete" : "process-failed" };
				log("venue_check_ended", { venue: input.venue, state });
			} })).catch(() => {});
			return spawner.isRunning() ? { state: "applied", reason: "ready", effects: ["start-venue-check"] } : refused("process-failed");
		},
	};
}

export const METRICS_UNIT = "pi-dispatch-metrics";
export const METRICS_LABEL = "com.pi-dispatch.metrics";
const MARKER = "written by pi-dispatch (issue 1361): the metrics timer; turn it off in the console";
const xml = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The timer's files for this machine, `[{ path, text }]`, and how its manager is told of them. */
export function metricsTimerFiles({ platform, home, dir, execPath, cliPath, everyMin }) {
	const argv = [execPath, cliPath, "metrics", "--out", join(dir, "metrics", "pi-dispatch.prom")];
	if (platform === "darwin") {
		return [{ path: join(home, "Library", "LaunchAgents", `${METRICS_LABEL}.plist`), text: `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!-- ${MARKER} -->
<plist version="1.0">
<dict>
	<key>Label</key>
	<string>${METRICS_LABEL}</string>
	<key>ProgramArguments</key>
	<array>
${argv.map((a) => `\t\t<string>${xml(a)}</string>`).join("\n")}
	</array>
	<key>WorkingDirectory</key>
	<string>${xml(dir)}</string>
	<key>RunAtLoad</key>
	<true/>
	<key>StartInterval</key>
	<integer>${everyMin * 60}</integer>
	<key>ProcessType</key>
	<string>Background</string>
</dict>
</plist>
` }];
	}
	const at = (name) => join(home, ".config", "systemd", "user", name);
	return [
		{ path: at(`${METRICS_UNIT}.service`), text: `# ${MARKER}\n[Unit]\nDescription=pi-dispatch metrics, one file for a Prometheus textfile collector\n\n[Service]\nType=oneshot\nUMask=0022\nWorkingDirectory=${dir}\nEnvironmentFile=${join(dir, ".env")}\nExecStart=${argv.map(systemdWord).join(" ")}\nTimeoutStartSec=60\n` },
		{ path: at(`${METRICS_UNIT}.timer`), text: `# ${MARKER}\n[Unit]\nDescription=pi-dispatch metrics every ${everyMin} min\n\n[Timer]\nOnActiveSec=10s\nOnUnitActiveSec=${everyMin}min\n\n[Install]\nWantedBy=timers.target\n` },
	];
}

/** Every file a metrics timer can have here, whatever its interval, for whoever removes it. */
export const metricsTimerPaths = ({ platform, home }) => metricsTimerFiles({ platform, home, dir: "/", execPath: "/", cliPath: "/", everyMin: 1 }).map((f) => f.path);

/** The timer as it stands: `{ on, everyMin }`, or `{ foreign: true }` for a unit of that name that is not ours. */
export function metricsTimerNow({ platform, home, fs = nodeFs }) {
	const path = metricsTimerPaths({ platform, home }).at(-1);
	let text;
	try {
		if (!fs.lstatSync(path).isFile()) return { foreign: true };
		text = fs.readFileSync(path, "utf8");
	} catch (error) {
		return error?.code === "ENOENT" ? { on: false, everyMin: null } : { foreign: true };
	}
	if (!text.includes(MARKER)) return { foreign: true };
	const every = /OnUnitActiveSec=(\d+)min/.exec(text)?.[1] ?? (Number(/<integer>(\d+)<\/integer>/.exec(text)?.[1] ?? 0) / 60 || null);
	return { on: true, everyMin: every === null ? null : Number(every) };
}

/** The Node program the timer that stands here starts (issue #1849), or null where none is ours or it cannot be read. */
export function metricsTimerNode({ platform, home, fs = nodeFs }) {
	try {
		const text = fs.readFileSync(metricsTimerPaths({ platform, home })[0], "utf8");
		return text.includes(MARKER) ? readUnitNode(text, platform) : null;
	} catch {
		return null;
	}
}

/** `run(bin, args)` answers `{ code }`; `ready()` whether this release has the `metrics` command. */
export function makeMetricsTimer({ host, dir, home, platform = process.platform, uid = process.geteuid?.(), fs = nodeFs, execPath = lastingNodePath(), cliPath, ready = () => true, managed = false, run = (bin, args) => runWithInput(undefined, bin, args, "", { timeoutMs: 20_000 }), lock = () => ({ release() {} }), log = () => {} }) {
	const manager = platform === "linux" ? "systemd" : platform === "darwin" ? "launchd" : null;
	const world = { platform, home, dir, execPath, cliPath };
	const domain = `gui/${uid}`;
	function look(input) {
		if (manager === null) return refused("unsupported");
		if (!managed) return refused("not-managed");
		if (input.on && !ready()) return refused("no-metrics-command");
		const before = metricsTimerNow({ platform, home, fs });
		if (before.foreign) return refused("foreign-service");
		const after = { on: input.on, everyMin: input.on ? input.everyMin : null };
		const plan = { before, after, manager };
		// Issue #1849: the same timer is written again where it starts another Node than this worker, as after an update of Homebrew's.
		const node = before.on && after.on ? metricsTimerNode({ platform, home, fs }) : null;
		if (before.on === after.on && before.everyMin === after.everyMin && (node === null || node === execPath)) return { state: "unchanged", reason: "ready", plan };
		return { plan, digest: hash({ op: "metrics-timer", host, before, after }) };
	}
	const off = async () => {
		if (manager === "systemd") await run("systemctl", ["--user", "disable", "--now", `${METRICS_UNIT}.timer`]);
		else await run("/bin/launchctl", ["bootout", `${domain}/${METRICS_LABEL}`]);
		for (const path of metricsTimerPaths({ platform, home })) fs.rmSync(path, { force: true });
		return manager === "systemd" ? (await run("systemctl", ["--user", "daemon-reload"])).code === 0 : true;
	};
	const on = async (everyMin) => {
		fs.mkdirSync(join(dir, "metrics"), { recursive: true });
		for (const { path, text } of metricsTimerFiles({ ...world, everyMin })) {
			fs.mkdirSync(dirname(path), { recursive: true });
			const tmp = `${path}.${process.pid}-${randomBytes(4).toString("hex")}.tmp`;
			fs.writeFileSync(tmp, text, { mode: 0o644, flag: "wx" });
			fs.renameSync(tmp, path);
		}
		if (manager === "systemd") return (await run("systemctl", ["--user", "daemon-reload"])).code === 0 && (await run("systemctl", ["--user", "enable", "--now", `${METRICS_UNIT}.timer`])).code === 0 && (await run("systemctl", ["--user", "restart", `${METRICS_UNIT}.timer`])).code === 0;
		await run("/bin/launchctl", ["bootout", `${domain}/${METRICS_LABEL}`]);
		return (await run("/bin/launchctl", ["bootstrap", domain, metricsTimerPaths({ platform, home })[0]])).code === 0;
	};
	return {
		plan: async (input) => answer(look(input)),
		async apply(input, expected) {
			const locked = lock();
			if (locked?.refusal) return refused(locked.refusal);
			try {
				const got = look(input);
				if (got.state) return got;
				if (got.digest !== expected) return refused("plan-stale");
				let ok = false;
				try { ok = input.on ? await on(input.everyMin) : await off(); } catch { ok = false; }
				const effects = [input.on ? "write-timer" : "remove-timer"];
				// A timer whose manager did not take it is taken away again, so the machine never says it is on while nothing runs.
				if (!ok && input.on) { try { await off(); } catch { /* the plan says what is there */ } }
				log("metrics_timer", { on: input.on, ok });
				return ok ? { state: "applied", reason: "ready", effects, plan: got.plan } : { state: "partial", reason: "process-failed", effects, plan: got.plan };
			} finally {
				locked?.release?.();
			}
		},
	};
}
