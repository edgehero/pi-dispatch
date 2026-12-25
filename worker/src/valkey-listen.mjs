/**
 * The address of this machine that the deployment's own Valkey listens on besides 127.0.0.1 (issue #1361, `PI_VALKEY_LISTEN`),
 * so that a second machine can join. Changed by a person alone, in a console on this very machine started with `--host-setup`:
 * it is no host request, so neither another machine nor a writer of Valkey can ask for it (OQ-063).
 *
 * CLOSED BY DEFAULT, AND NEVER OPEN TO EVERYBODY. One IPv4 address of this machine, on a private network: no wildcard, no public
 * address. Refused without a password, and so is every later start with it (`listenProblem`): where the password is gone or bad by then,
 * Valkey comes up on 127.0.0.1 alone and that is said. 127.0.0.1 always stays, so nothing on this machine changes where it dials.
 *
 * ONE SETTING, EVERY CARRIER: `up`'s container and the Quadlet unit are both made from the `.env`, so an upgrade or an install
 * keeps the address. A Valkey that compose or a person started is theirs to change, and is refused.
 *
 * A published port cannot be changed on a container, so Valkey starts again: stopped cleanly, the same volume, the same image, a
 * few seconds away. Where it does not come up, the one before is put back.
 *
 * CUT SHORT, IT IS FINISHED. A journal (`VALKEY_LISTEN_JOURNAL`, no secret in it) is written before the first change and goes with
 * the last: `finishValkeyListen` takes a change that has one to its end, or back, from whatever it finds. `pi-dispatch up` and the
 * next start of a console with `--host-setup` in this folder ask it, so no Valkey stays down with nobody knowing why.
 */
import { createHash, randomBytes } from "node:crypto";
import { spawn as nodeSpawn } from "node:child_process";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { runWithInput } from "./endpoint-grants.mjs";
import { dropCutEnvEdit, envDigestInputs, planEnvChange, writeEnvChange } from "./host-env-ops.mjs";
import { DEFAULT_VALKEY_PORT, QUADLET_FILES, valkeyEnvPath, valkeyTarget, withValkeyListen } from "./podman-stack.mjs";
import { deploymentServiceEnv } from "./service-env.mjs";
import { acquireSetupLockNamingStale, removeDeadSetupLock, SETUP_LOCK_FILE } from "./setup-lock.mjs";
import { DEPLOYMENT_LABEL, VALKEY_HEALTH_SCRIPT, VALKEY_LISTEN_KEY, VALKEY_PASSWORD_KEY, isLoopbackHost, listenAddressProblem, listenClosedWords, valkeyContainerIsOurs, valkeyDockerRunArgs, valkeyPasswordProblem } from "./valkey-auth.mjs";

const NAME = "pi-dispatch-valkey";
const UNIT = "pi-dispatch-valkey.service";
const READY_MS = 25_000;
export const VALKEY_LISTEN_JOURNAL = ".pi-dispatch-valkey-listen.json";
const IMAGE_RE = /^[a-z0-9][A-Za-z0-9._/:@-]{0,254}$/;
const refused = (refusal) => ({ refusal });
const hash = (text) => createHash("sha256").update(text).digest("hex");
/** What a container or a unit publishes 6379 on besides 127.0.0.1: an address, null for nothing, or false for what is not ours to read. */
const beside = (rows, port) => {
	const rest = rows.filter((r) => r.ip !== "127.0.0.1");
	if (rows.length !== rest.length + 1 || rest.length > 1 || rows.some((r) => r.port !== port)) return false;
	return rest.length === 0 ? null : listenAddressProblem(rest[0].ip) === null ? rest[0].ip : false;
};

/** Which Valkey of this deployment runs here, and where it listens: `{ carrier, address, port, ... }` or `{ refusal }`. */
async function valkeyNow({ dir, home, fs, platform, port, run }) {
	const unit = home && platform === "linux" ? join(home, ".config", "containers", "systemd", QUADLET_FILES.valkey.file) : null;
	if (unit && fs.existsSync(unit)) {
		const text = String(fs.readFileSync(unit, "utf8"));
		const address = beside([...text.matchAll(/^PublishPort=(.*):(\d+):6379$/gm)].map((m) => ({ ip: m[1], port: Number(m[2]) })), port);
		return address === false ? refused("valkey-by-hand") : { carrier: "podman", address, unit, text, id: hash(text) };
	}
	const seen = await run("docker", ["container", "inspect", NAME]);
	if (seen.code !== 0) return refused("valkey-by-hand");
	let info;
	try { info = JSON.parse(seen.stdout)[0]; } catch { return refused("unavailable"); }
	const label = info?.Config?.Labels?.[DEPLOYMENT_LABEL];
	if (typeof label !== "string" || !valkeyContainerIsOurs(info, { dirs: [dir], port }) || info.State?.Running !== true) return refused("valkey-by-hand");
	if (!IMAGE_RE.test(info.Config.Image ?? "")) return refused("valkey-by-hand");
	const address = beside((info.HostConfig?.PortBindings?.["6379/tcp"] ?? []).map((b) => ({ ip: b.HostIp, port: Number(b.HostPort) })), port);
	return address === false ? refused("valkey-by-hand") : { carrier: "docker", address, image: info.Config.Image, id: info.Id };
}

const runnerOf = (ctx) => ctx.runValkey ?? ((bin, args, { env, timeoutMs = 45_000 } = {}) => runWithInput((b, a, o) => nodeSpawn(b, a, { ...o, env: env ?? ctx.env }), bin, args, "", { timeoutMs, maxStdout: 256 * 1024 }));

/** The change planned, in the shape of a setting's (`planEnvChange`), or `{ refusal }`. `value` undefined takes the address off. */
export async function planValkeyListen({ value, unset }, ctx) {
	const { dir, fs, uid, platform, env } = ctx;
	const interfaces = ctx.interfaces ?? networkInterfaces;
	if (!unset) {
		if (listenAddressProblem(value) !== null) return refused("invalid-value");
		if (!Object.values(interfaces()).flat().some((i) => i?.address === value)) return refused("invalid-value");
	}
	const read = deploymentServiceEnv({ env: {}, dir, keys: ["VALKEY_URL", VALKEY_PASSWORD_KEY], fs, uid, platform });
	if (read.untrusted || read.unreadable || read.unread?.length || read.hazardSkipped?.length) return refused("env-unsafe");
	const target = valkeyTarget(read.env.VALKEY_URL);
	if (target.error || !isLoopbackHost(target.host)) return refused("valkey-by-hand");
	const password = read.fromFile?.[VALKEY_PASSWORD_KEY] ?? null;
	if (!unset && valkeyPasswordProblem(password) !== null) return refused("valkey-no-password");
	const port = target.port ?? DEFAULT_VALKEY_PORT;
	const now = await valkeyNow({ dir, home: ctx.serviceDeps?.home, fs, platform, port, run: runnerOf(ctx) });
	if (now.refusal) return now;
	if (!unset && startsWithAnother(now.carrier, password, { fs, home: ctx.serviceDeps?.home })) return refused("valkey-no-password");
	const planned = planEnvChange({ op: unset ? "env-unset" : "env-set", key: VALKEY_LISTEN_KEY, value, dir, fs, uid, platform, processEnv: env, origin: "valkey-listen" });
	if (planned.refusal) return planned;
	const wanted = unset ? null : value;
	return {
		component: "env", key: VALKEY_LISTEN_KEY, before: now.address, after: wanted, widens: wanted !== null && wanted !== now.address, unchanged: planned.unchanged && now.address === wanted,
		effects: now.address === wanted ? ["write-env"] : ["write-env", "restart-valkey"], inputs: { ...envDigestInputs(planned), valkey: now.id, before: now.address }, envPlanned: planned,
		valkey: { ...now, port, password, wanted },
	};
}

/** Whether the Quadlet Valkey would start with another password than this one: it reads a file of its own (`valkeyEnvPath`), by the last line of it. */
function startsWithAnother(carrier, password, { fs, home }) {
	if (carrier !== "podman") return false;
	try { return [...String(fs.readFileSync(valkeyEnvPath(home), "utf8")).matchAll(new RegExp(`^[ \\t]*${VALKEY_PASSWORD_KEY}=(.*)$`, "gm"))].at(-1)?.[1] !== password; } catch { return true; }
}
/** Why no address may be given to the Valkey this starts, or null: its password, as it is now, by the one rule. */
const passwordProblem = (j, password, ctx) => {
	const problem = valkeyPasswordProblem(password);
	if (problem !== null) return `${VALKEY_PASSWORD_KEY} in .env: ${problem}`;
	return startsWithAnother(j.carrier, password, { fs: ctx.fs, home: ctx.home ?? ctx.serviceDeps?.home }) ? `${VALKEY_PASSWORD_KEY} in .env is not the one Valkey's unit starts with: run \`pi-dispatch service install --force\`` : null;
};

const journalPath = (dir) => join(dir, VALKEY_LISTEN_JOURNAL);
/** Written whole and on the disk before anything else is touched. */
function writeJournal(dir, record, fs) {
	const tmp = `${journalPath(dir)}.${randomBytes(6).toString("hex")}.tmp`;
	const fd = fs.openSync(tmp, "wx", 0o600);
	try { fs.writeFileSync(fd, `${JSON.stringify(record)}\n`); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
	fs.renameSync(tmp, journalPath(dir));
}
/** With `unlinkSync`, which every caller's file functions have (`UP_FS` has no `rmSync`). */
function dropJournal(dir, fs) {
	try { fs.unlinkSync(journalPath(dir)); } catch (error) { if (error?.code !== "ENOENT") throw error; }
}
/** The change that was begun here: null for none, false for a file this does not take for one. */
function readJournal(dir, { fs, uid }) {
	let text;
	try {
		const st = fs.lstatSync(journalPath(dir));
		if (!st.isFile() || st.uid !== uid || (st.mode & 0o077) || st.size > 4096) return false;
		text = fs.readFileSync(journalPath(dir), "utf8");
	} catch (error) { return error?.code === "ENOENT" ? null : false; }
	try {
		const j = JSON.parse(text);
		const address = (v) => v === null || listenAddressProblem(v) === null;
		return j?.v === 1 && ["docker", "podman"].includes(j.carrier) && Number.isInteger(j.port) && j.port > 0 && j.port < 65536 && address(j.from) && address(j.to) && (j.carrier === "podman" ? j.image === null : IMAGE_RE.test(j.image)) && typeof j.lock === "string" ? j : false;
	} catch { return false; }
}

/** The address in the Quadlet unit, where that carries it. */
function unitSays(j, listen, password, { fs, home, serviceDeps }) {
	if (j.carrier !== "podman") return true;
	const unit = join(home ?? serviceDeps?.home ?? "", ".config", "containers", "systemd", QUADLET_FILES.valkey.file);
	try {
		const text = String(fs.readFileSync(unit, "utf8"));
		const next = withValkeyListen(text, j.port, listen, password);
		if (next === text) return true;
		const tmp = `${unit}.pi-dispatch-tmp`;
		fs.writeFileSync(tmp, next, { mode: 0o644 });
		fs.renameSync(tmp, unit);
		return true;
	} catch { return false; }
}

/** Whether the Valkey in this container asks for a good password: the one it was started with, which is in its environment. */
const guarded = (info) => valkeyPasswordProblem((info?.Config?.Env ?? []).find((v) => String(v).startsWith(`${VALKEY_PASSWORD_KEY}=`))?.slice(VALKEY_PASSWORD_KEY.length + 1)) === null;

/** Whether this deployment's Valkey answers with its password, on 127.0.0.1 and `listen`: brought there from whatever stands. */
async function standsAt(j, listen, password, ctx) {
	const { dir } = ctx;
	const run = runnerOf(ctx);
	const answers = async () => {
		const until = Date.now() + (ctx.readyMs ?? READY_MS);
		do {
			if ((await run(j.carrier, ["exec", NAME, "sh", "-c", VALKEY_HEALTH_SCRIPT], { timeoutMs: 5_000 })).code === 0) return true;
			await new Promise((r) => setTimeout(r, ctx.pollMs ?? 500));
		} while (Date.now() < until);
		return false;
	};
	if (j.carrier === "podman") {
		if (!unitSays(j, listen, password, ctx)) return false;
		// Asked again even where the file was right already: whether the one that runs was made from it is not told.
		if ((await run("systemctl", ["--user", "daemon-reload"])).code !== 0 || (await run("systemctl", ["--user", "restart", UNIT])).code !== 0 || !(await answers())) return false;
		if (listen === null) return true;
		// The unit starts with a file of its own, read again at this very start: what runs is asked, not that file. One without a good
		// password is no answer, so the caller closes the address.
		const started = await run("podman", ["container", "inspect", NAME]);
		return started.code === 0 && guarded(JSON.parse(started.stdout)[0]);
	}
	const seen = await run("docker", ["container", "inspect", NAME]);
	if (seen.code === 0) {
		const info = JSON.parse(seen.stdout)[0];
		if (!valkeyContainerIsOurs(info, { dirs: [dir], port: j.port })) return false;
		const address = beside((info.HostConfig?.PortBindings?.["6379/tcp"] ?? []).map((b) => ({ ip: b.HostIp, port: Number(b.HostPort) })), j.port);
		const runs = info.State?.Running === true;
		if (runs && address === listen && (listen === null || guarded(info))) return answers();
		// Stopped by its own shutdown, so what it holds is on the volume before anything else starts on that.
		if (runs && (await run("docker", ["stop", "-t", "20", NAME])).code !== 0) return false;
		if ((await run("docker", ["rm", NAME])).code !== 0) return false;
	}
	const args = valkeyDockerRunArgs({ port: j.port, deployment: dir, listen, password, image: j.image });
	// One the start script cannot hand on is not handed on: it starts without one, on 127.0.0.1 alone, and that is said.
	const given = /^[A-Za-z0-9_-]{1,512}$/.test(password ?? "") ? password : "";
	return (await run("docker", args, { env: { ...ctx.env, [VALKEY_PASSWORD_KEY]: given } })).code === 0 && (await answers());
}

const envPlanOf = (listen, ctx) => planEnvChange({ op: listen === null ? "env-unset" : "env-set", key: VALKEY_LISTEN_KEY, value: listen ?? undefined, dir: ctx.dir, fs: ctx.fs, uid: ctx.uid, platform: ctx.platform, processEnv: ctx.env, origin: "valkey-listen" });
/** The address in the `.env`, which every later start of Valkey is made from. */
function envSays(listen, ctx) {
	const plan = envPlanOf(listen, ctx);
	return !plan.refusal && ["applied", "unchanged"].includes(writeEnvChange(plan, ctx).state);
}

/** Where the Valkey that runs and answers here listens, whoever started it: an address, null for 127.0.0.1 alone, undefined for none. */
async function runsAt(j, ctx) {
	const run = runnerOf(ctx);
	const seen = await run(j.carrier, ["container", "inspect", NAME]);
	if (seen.code !== 0) return undefined;
	const info = JSON.parse(seen.stdout)[0];
	if (info?.State?.Running !== true || (j.carrier === "docker" && !valkeyContainerIsOurs(info, { dirs: [ctx.dir], port: j.port }))) return undefined;
	const address = beside((info.HostConfig?.PortBindings?.["6379/tcp"] ?? []).map((b) => ({ ip: b.HostIp, port: Number(b.HostPort) })), j.port);
	return address !== false && (address === null || guarded(info)) && (await run(j.carrier, ["exec", NAME, "sh", "-c", VALKEY_HEALTH_SCRIPT], { timeoutMs: 5_000 })).code === 0 ? address : undefined;
}

/**
 * The change to its end, or else back: `applied`, `back`, `closed` for 127.0.0.1 alone where neither was that, or `down` where none came
 * up, which keeps the journal. No address without a good password, whichever of the two the journal names.
 */
async function settle(j, password, ctx) {
	const closed = passwordProblem(j, password, ctx) !== null;
	const ways = [[j.to, "applied"], [j.from, "back"], ...(j.to === null || j.from === null ? [] : [[null, "closed"]])];
	for (const [listen, end] of ways) {
		if (closed && listen !== null) continue;
		if (!envSays(listen, ctx) || !(await standsAt(j, listen, password, ctx).catch(() => false))) continue;
		dropJournal(ctx.dir, ctx.fs);
		return end;
	}
	return "down";
}

/** The change made, under the setup lock the caller holds (`ctx.lockText`). `{ state, reason, effects }`. */
export async function applyValkeyListen(plan, ctx) {
	const { dir, fs } = ctx;
	const { carrier, port, password, wanted, address, image } = plan.valkey;
	if (address === wanted) { const wrote = writeEnvChange(plan.envPlanned, ctx); return { ...wrote, effects: wrote.state === "applied" ? ["write-env"] : [] }; }
	const j = { v: 1, lock: ctx.lockText ?? "", carrier, port, from: address, to: wanted, image: image ?? null };
	try { writeJournal(dir, j, fs); } catch { return { state: "refused", reason: "unavailable", effects: [] }; }
	const wrote = writeEnvChange(plan.envPlanned, ctx);
	if (!["applied", "unchanged"].includes(wrote.state)) { dropJournal(dir, fs); return { ...wrote, effects: [] }; }
	const end = await settle(j, password, ctx);
	if (end === "applied") return { state: "applied", reason: "ready", effects: ["write-env", "restart-valkey"] };
	// Where that left it on 127.0.0.1 alone the answer says so, since no other machine reaches it then: its password may be the reason.
	const alone = end === "closed" || (end === "back" && address === null);
	return { state: end === "back" ? "refused" : "partial", reason: alone ? "valkey-closed" : "valkey-not-back", effects: end === "back" ? [] : end === "closed" ? ["write-env", "restart-valkey"] : ["restart-valkey"] };
}

/**
 * A change that was cut short, finished: null where none was, else `{ state, listen }` with `applied` or `back` and where Valkey listens
 * now, `closed` for 127.0.0.1 alone where neither address was that, `why` where the password is the reason, `busy` while the one that makes it still runs, `locked` behind a dead process's lock this journal does not name, `down` where Valkey came up neither way, `unreadable` for a journal that is not one.
 */
export async function finishValkeyListen({ dir, fs, uid = process.geteuid?.(), platform = process.platform, env = process.env, ...rest }) {
	const j = readJournal(dir, { fs, uid });
	if (j === null) return null;
	if (j === false) return { state: "unreadable", listen: null };
	const ctx = { dir, fs, uid, platform, env, ...rest };
	removeDeadSetupLock(dir, j.lock, { fs, uid });
	const lock = acquireSetupLockNamingStale(dir, { fs, uid, by: "setup" });
	if (lock.refusal) return { state: lock.refusal === "setup-lock-stale" ? "locked" : "busy", listen: null };
	try {
		// Its own words again: another start may have finished it before the lock was ours.
		const now = readJournal(dir, { fs, uid });
		if (!now) return null;
		writeJournal(dir, { ...now, lock: lock.text }, fs);
		dropCutEnvEdit(ctx);
		const read = deploymentServiceEnv({ env: {}, dir, keys: [VALKEY_PASSWORD_KEY], fs, uid, platform });
		const password = read.fromFile?.[VALKEY_PASSWORD_KEY] ?? null;
		const problem = now.from === null && now.to === null ? null : passwordProblem(now, password, ctx);
		const why = problem === null || now.to === null ? {} : { why: problem };
		// One that runs stays as it is, and the rest is written after it: it was never stopped, or a person started it since. Not on an
		// address without a good password: that one is closed.
		const at = await runsAt(now, ctx).catch(() => undefined);
		if (at !== undefined && (at === null || problem === null) && unitSays(now, at, password, ctx) && envSays(at, ctx)) {
			dropJournal(dir, fs);
			return { state: at === now.to ? "applied" : at === now.from ? "back" : "closed", listen: at, ...why };
		}
		const end = await settle(now, password, ctx);
		return { state: end, listen: end === "applied" ? now.to : end === "back" ? now.from : null, ...why };
	} catch { return { state: "down", listen: null }; } finally { lock.release(); }
}

/** What came of it, for a terminal; null for nothing to say. */
export function finishedListenWords(got) {
	if (got === null) return null;
	const at = got.listen === null ? "127.0.0.1 alone" : `127.0.0.1 and ${got.listen}`;
	if (got.why && got.listen === null && ["applied", "back", "closed"].includes(got.state)) return `⚠ a change of Valkey's listen address was cut short, and it runs again. ${listenClosedWords(got.why)}\n`;
	return {
		applied: `✓ finished the change of Valkey's listen address that was cut short: it runs, on ${at}\n`,
		back: `⚠ the change of Valkey's listen address that was cut short could not be finished, so the address before it is back: it runs, on ${at}\n`,
		closed: `⚠ the change of Valkey's listen address that was cut short could not be finished, and the address before it did not come up either: it runs, on ${at}\n`,
		busy: "⚠ Valkey's listen address is being changed right now, so Valkey may be away for a moment\n",
		locked: `✗ a change of Valkey's listen address was cut short, and ${SETUP_LOCK_FILE} in this folder is in the way: the process that took it is gone. Remove that file, then run \`pi-dispatch up\` again\n`,
		down: `✗ a change of Valkey's listen address was cut short, and Valkey did not start with either address. Its data is in its volume. Look at \`docker logs ${NAME}\` or \`systemctl --user status ${UNIT}\`, then run \`pi-dispatch up\` again\n`,
		unreadable: `✗ ${VALKEY_LISTEN_JOURNAL} in this folder is not a record this release wrote: see where Valkey listens (PI_VALKEY_LISTEN in .env), then remove the file\n`,
	}[got.state] ?? null;
}
