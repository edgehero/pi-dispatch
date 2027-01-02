import { closeSync, openSync, readdirSync, readlinkSync, readSync } from "node:fs";
import { basename } from "node:path";

/**
 * What a job was waiting on when its idle or stall limit ended it (issue #1850, `DES-JOB-ACTIVITY-WATCH`, "What hung"): the
 * tool calls that were open, for how long, and the programs below them with what each waits for. Read by the activity watch
 * (activity.mjs) right BEFORE it stops anything, since the stop kills the programs, and carried by the signed exit line.
 *
 * Until this, a run that ended as `idle` named nothing: 13 runs of one deployment ended so in a month and 12 of them could not
 * be explained any more. The one that could was a named pipe a command tried to read, found because its sandbox still stood.
 *
 * CLOSED WORDS ONLY. A program names itself, a tool's name is the model's to choose, and the run record holds no string a job
 * chose. So a name is compared with a list and never copied: what the list does not hold is `other`. Arguments and
 * environments are not read at all, here or for a log line: a command line can hold a secret.
 * REJECTED: any short name of plain characters. It says more of a project's own programs, and makes one more exception to
 * that rule (the owner's choice, 2027-01-02).
 *
 * WHAT A PROGRAM WAITS FOR is `/proc/<pid>/wchan`, the kernel function it sleeps in, readable for a process of this runner's
 * own user. Measured in the job image on Docker Desktop (Linux 6.10): `cat` on a named pipe without a writer sleeps in
 * `wait_for_partner`, one on an open pipe in `pipe_read`, `sleep` in `hrtimer_nanosleep`, `flock` in `locks_lock_inode_wait`. A
 * prompt on a terminal sleeps in `wait_woken`, as a read from the network does, so its input is looked at. A program that node
 * started reads a Unix socket and not a pipe, so that says "another program" and never "the network".
 * A node that reads a pipe shows `do_epoll_wait` in its main thread and the pipe in one of its worker threads, and a Go program's
 * main thread sleeps on a futex while another one waits for the connection, so the other threads are asked too. A kernel that hides the name leaves the letter of `/proc/<pid>/stat`, which is enough for a stopped
 * program or one on the disk and says no more than `sleeping` for the rest.
 *
 * WHICH PROGRAMS: the ones without a child of their own, below a process this runner started since the oldest open call began, and
 * one with children that itself waits for what no child of its own gives it (`OWN_WAITS`): a shell that started a server and then reads a
 * named pipe. Any other shell that waits for its `cat` says nothing the `cat` does not say, and a server an earlier call or an extension started
 * is not what this call waits for. One that left the call's tree (a daemon) is not seen.
 */

/** The tools named by their own name; every other one is `other`. The worker's `HUNG_TOOLS` (worker/src/hung.mjs) is held equal by a test. */
export const HUNG_TOOLS = Object.freeze(["bash", "powershell", "read", "edit", "write", "grep", "find", "ls", "codemode", "subagent", "await_human_input", "report_progress"]);
/** The programs named by their own name, held equal to the worker's as the tools are. */
export const HUNG_PROGRAMS = Object.freeze([
	"bash", "sh", "zsh", "node", "deno", "bun", "python", "ruby", "perl", "php", "java", "dotnet", "go", "rustc", "cargo", "gcc", "clang", "make", "cmake", "ninja", "esbuild",
	"gh", "git", "glab", "ssh", "curl", "wget", "rsync", "docker", "podman", "kubectl", "terraform",
	"cat", "head", "tail", "less", "more", "grep", "rg", "sed", "awk", "find", "fd", "sort", "xargs", "tee", "jq", "diff", "tar", "gzip", "unzip", "sleep", "flock", "timeout", "watch", "vim", "nano",
	"psql", "mysql", "sqlite3", "redis-cli", "valkey-cli", "chrome", "firefox", "ffmpeg", "convert",
]);
/** Another file name of a program in the list. */
const ALIASES = Object.freeze({ dash: "sh", nodejs: "node", "runner-node": "node", mawk: "awk", gawk: "awk", vi: "vim", ripgrep: "rg", cc: "gcc", "g++": "gcc", cc1: "gcc", cc1plus: "gcc", "clang++": "clang", gmake: "make", "git-remote-https": "git", "git-remote-http": "git", "chromium-browser": "chrome", chromium: "chrome", "google-chrome": "chrome", "chrome-headless-shell": "chrome", headless_shell: "chrome", magick: "convert", fdfind: "fd", mariadb: "mysql" });
/**
 * What a program can wait for, the most telling first: with more programs than `HUNG_PROGRAMS_MAX`, the first of these are kept. An open
 * pipe is late: the end of `build | tail` always waits on one, for the program before it.
 */
export const HUNG_WAITS = Object.freeze(["fifo", "terminal", "lock", "stopped", "disk", "network", "program", "event", "timer", "running", "pipe", "child", "sleeping"]);
/** The waits that a program with children is named for. Not `pipe`: a shell waits on one for the output of its own `$(...)`. */
const OWN_WAITS = Object.freeze(["fifo", "terminal", "lock", "stopped", "network"]);
/** The most of each on the line. It is at most 8 KiB for everything a run has to say (exit-line.mjs). */
export const HUNG_TOOLS_MAX = 4;
export const HUNG_PROGRAMS_MAX = 6;
/** The most processes and threads one look reads: a job's process limit is above it only at the largest sizes. */
const PROCESSES_MAX = 4096;
const THREADS_MAX = 64;
/** The most programs asked what they wait for. */
const LOOKED_AT_MAX = 1024;
/** A start this much before the call's own event still counts as the call's: `/proc` counts in hundredths of a second. */
const START_SLACK_S = 0.05;

/**
 * The kernel's sleeping places by what they say, across versions: names, and prefixes where a version adds a suffix. `futex` and `woken`
 * are not words of the list: one is any wait inside a program, the other a terminal or a connection, and `waitsFor` asks on.
 */
const PLACES = Object.freeze([
	["fifo", /^(wait_for_partner|fifo_open)$/],
	["pipe", /^(anon_)?pipe_(read|write|wait.*)$/],
	["terminal", /^(n_tty_read|tty_(read|wait).*)$/],
	["lock", /^(locks_lock_.*|flock_.*|fcntl_setlk.*|__flock.*)$/],
	["futex", /^futex_.*$/],
	["woken", /^wait_woken$/],
	["program", /^unix_.*$/],
	["network", /^(sk_wait_data|sk_stream_.*|inet_.*|tcp_.*|__skb_wait_.*|udp_.*)$/],
	["event", /^((do|ep|sys)_(epoll_wait|epoll_pwait|poll|select|ppoll).*|ep_poll|do_sys_poll|poll_schedule_timeout.*|core_sys_select|io_cqring_wait.*)$/],
	["timer", /^(hrtimer_nanosleep|do_nanosleep|common_nsleep.*|__arm64_sys_nanosleep)$/],
	["child", /^(do_wait.*|kernel_wait.*|wait_consider_task)$/],
]);

/** The list's name for a program's file, or `other`: its own name, an alias, or either with a version behind it (`python3.12`). */
export function programName(file) {
	const name = basename(String(file ?? "")).replace(/ \(deleted\)$/, "");
	for (const one of [name, name.replace(/[-.]?[0-9][0-9.]*$/, "")]) {
		if (HUNG_PROGRAMS.includes(one)) return one;
		if (Object.hasOwn(ALIASES, one)) return ALIASES[one];
	}
	return "other";
}

/** What a place in the kernel says, or null for one that says nothing here. */
export function waitOf(place) {
	return PLACES.find(([, names]) => names.test(place))?.[0] ?? null;
}

/** At most 1 KiB of a file as latin1; throws what the fs throws. */
function head(path) {
	const fd = openSync(path, "r");
	try {
		const buffer = Buffer.alloc(1024);
		return buffer.subarray(0, readSync(fd, buffer, 0, buffer.length, null)).toString("latin1");
	} finally {
		closeSync(fd);
	}
}

/** What this file asks of Linux, for a test to replace. Each throws where there is no answer. */
export const LINUX_PROC = Object.freeze({
	uptime: () => Number(head("/proc/uptime").split(" ")[0]),
	pids: () => readdirSync("/proc").filter((name) => /^[1-9][0-9]*$/.test(name)).map(Number),
	stat: (pid) => head(`/proc/${pid}/stat`),
	exe: (pid) => readlinkSync(`/proc/${pid}/exe`),
	threads: (pid) => readdirSync(`/proc/${pid}/task`).map(Number),
	input: (pid) => readlinkSync(`/proc/${pid}/fd/0`),
	place: (pid, thread) => head(`/proc/${pid}/task/${thread}/wchan`),
});

const orNull = (read) => {
	try {
		return read();
	} catch {
		return null;
	}
};

/** `{ comm, state, parent, startedS }` from a stat line, or null. The name stands in brackets and may hold any character, a bracket too. */
function statOf(text) {
	const open = text?.indexOf("(") ?? -1, close = text?.lastIndexOf(")") ?? -1;
	if (open === -1 || close < open) return null;
	const fields = text.slice(close + 2).split(" ");
	const parent = Number(fields[1]), ticks = Number(fields[19]);
	return Number.isSafeInteger(parent) && Number.isFinite(ticks) ? { comm: text.slice(open + 1, close), state: fields[0], parent, startedS: ticks / 100 } : null;
}

/** What one process waits for, one of `HUNG_WAITS`. */
function waitsFor(proc, pid, state, name) {
	if (state === "T" || state === "t") return "stopped";
	if (state === "D") return "disk";
	if (state === "R") return "running";
	const at = (thread) => {
		const place = waitOf(orNull(() => proc.place(pid, thread)) ?? "");
		if (place !== "woken") return place;
		return /^\/dev\/(pts\/|tty|console)/.test(orNull(() => proc.input(pid)) ?? "") ? "terminal" : "network";
	};
	const main = at(pid);
	// A program with a loop or threads of its own sleeps there while one of them holds what it waits for. A pool's idle threads
	// sleep on a futex, so that says nothing.
	if (main === null || main === "event" || main === "futex") {
		const others = (orNull(() => proc.threads(pid)) ?? []).slice(0, THREADS_MAX).filter((thread) => thread !== pid).map(at);
		const told = ["fifo", "terminal", "lock", "pipe"].find((wait) => others.includes(wait));
		if (told !== undefined) return told;
		// Node always keeps a thread in an event loop, so there it says nothing of what the main one waits for.
		if (main === "futex") return ["network", "event"].find((wait) => others.includes(wait) && name !== "node") ?? "sleeping";
	}
	return main ?? "sleeping";
}

/** The programs that wait below the processes `self` started at `sinceS` of the machine's uptime or later: `[[name, waits], ...]`, each pair once. */
export function readPrograms({ self = process.pid, sinceS, proc = LINUX_PROC }) {
	const rows = new Map(), below = new Map();
	for (const pid of (orNull(() => proc.pids()) ?? []).slice(0, PROCESSES_MAX)) {
		const row = statOf(orNull(() => proc.stat(pid)));
		if (row === null || row.state === "Z" || row.state === "X") continue;
		rows.set(pid, row);
		below.set(row.parent, [...(below.get(row.parent) ?? []), pid]);
	}
	const queue = (below.get(self) ?? []).filter((pid) => rows.get(pid).startedS >= sinceS - START_SLACK_S), seen = new Set(), found = new Map();
	while (queue.length > 0 && seen.size < LOOKED_AT_MAX) {
		const pid = queue.shift();
		if (seen.has(pid)) continue;
		seen.add(pid);
		const row = rows.get(pid), children = below.get(pid) ?? [];
		const name = programName(orNull(() => proc.exe(pid)) ?? row.comm), waits = waitsFor(proc, pid, row.state, name);
		queue.push(...children);
		if (children.length > 0 && !OWN_WAITS.includes(waits)) continue;
		const pair = [name, waits];
		found.set(pair.join(" "), pair);
	}
	return [...found.values()].sort((a, b) => HUNG_WAITS.indexOf(a[1]) - HUNG_WAITS.indexOf(b[1])).slice(0, HUNG_PROGRAMS_MAX);
}

/**
 * `createHungWatch()` -> `{ observe(event), read(), open() }`. `observe` takes the root session's events and keeps the calls that
 * are open. `read()` answers `{ tools, openS, programs }`, `openS` the whole seconds since the oldest of them began, with both
 * lists empty and `openS` 0 where no call is open: the job then waited for its model, or for pi itself. Never throws.
 */
export function createHungWatch({ now = () => performance.now(), proc = LINUX_PROC, self = process.pid } = {}) {
	const calls = new Map();
	return {
		observe(event) {
			if (typeof event?.toolCallId !== "string") return;
			if (event.type === "tool_execution_start") calls.set(event.toolCallId, { tool: HUNG_TOOLS.includes(event.toolName) ? event.toolName : "other", at: now(), uptimeS: orNull(() => proc.uptime()) });
			else if (event.type === "tool_execution_end") calls.delete(event.toolCallId);
		},
		open: () => [...calls.keys()],
		read() {
			const open = [...calls.values()];
			if (open.length === 0) return { tools: [], openS: 0, programs: [] };
			const sinceS = open[0].uptimeS;
			return {
				tools: [...new Set(open.map((call) => call.tool))].slice(0, HUNG_TOOLS_MAX),
				openS: Math.max(0, Math.floor((now() - open[0].at) / 1000)),
				programs: Number.isFinite(sinceS) ? orNull(() => readPrograms({ self, sinceS, proc })) ?? [] : [],
			};
		},
	};
}
