import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import * as worker from "../../../worker/src/hung.mjs";
import { createHungWatch, HUNG_PROGRAMS, HUNG_PROGRAMS_MAX, HUNG_TOOLS, HUNG_TOOLS_MAX, HUNG_WAITS, programName, readPrograms, waitOf } from "../src/hung.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1850: what a job waited on as its limit ended it, in closed words, read before anything is stopped.

const SELF = 7;

/** A fake /proc: `rows` is `{ pid: { parent, at, state?, comm?, exe?, place?, threads? } }`, `at` seconds of uptime, `threads` `{ id: place }`. */
function procOf(rows, { uptime = 1000, hidden = false } = {}) {
	const row = (pid) => {
		if (!Object.hasOwn(rows, pid)) throw new Error("ESRCH");
		return rows[pid];
	};
	return {
		uptime: () => uptime,
		pids: () => Object.keys(rows).map(Number),
		stat: (pid) => `${pid} (${row(pid).comm ?? "x"}) ${row(pid).state ?? "S"} ${row(pid).parent} ${"0 ".repeat(17)}${row(pid).at * 100} 0 0`,
		exe: (pid) => {
			if (row(pid).exe === undefined) throw new Error("EACCES");
			return row(pid).exe;
		},
		input: (pid) => {
			if (row(pid).input === undefined) throw new Error("EACCES");
			return row(pid).input;
		},
		threads: (pid) => [pid, ...Object.keys(row(pid).threads ?? {}).map(Number)],
		place: (pid, thread) => {
			if (hidden) throw new Error("EACCES");
			return (thread === pid ? row(pid).place : row(pid).threads[thread]) ?? "0";
		},
	};
}
const programs = (rows, over = {}) => readPrograms({ self: SELF, sinceS: 1000, proc: procOf(rows, over) });

test("the runner's closed lists are the worker's", () => {
	for (const name of ["HUNG_TOOLS", "HUNG_PROGRAMS", "HUNG_WAITS", "HUNG_TOOLS_MAX", "HUNG_PROGRAMS_MAX"]) assert.deepEqual({ HUNG_TOOLS, HUNG_PROGRAMS, HUNG_WAITS, HUNG_TOOLS_MAX, HUNG_PROGRAMS_MAX }[name], worker[name], name);
	assert.equal(HUNG_PROGRAMS.includes("other"), false);
});

test("a program is named from the list alone, whatever stands behind its name", () => {
	for (const [file, name] of [["/usr/bin/bash", "bash"], ["/usr/bin/dash", "sh"], ["/usr/bin/python3.12", "python"], ["/usr/local/bin/node", "node"], ["/opt/chrome-linux/chrome", "chrome"], ["/usr/lib/git-core/git-remote-https", "git"], ["/usr/bin/x86_64-linux-gnu-gcc-12", "other"], ["/usr/bin/gcc-12", "gcc"], ["/usr/bin/cat (deleted)", "cat"], ["/workspace/acme-secret-tool", "other"], ["", "other"], [null, "other"], ["constructor", "other"], ["/x/__proto__", "other"]]) assert.equal(programName(file), name, String(file));
});

test("the kernel's places are read as what they say, and one that is not known says nothing", () => {
	const said = { wait_for_partner: "fifo", pipe_read: "pipe", anon_pipe_read: "pipe", pipe_write: "pipe", n_tty_read: "terminal", futex_wait_queue: "futex", futex_wait_queue_me: "futex", locks_lock_inode_wait: "lock", do_epoll_wait: "event", ep_poll: "event", do_sys_poll: "event", do_select: "event", poll_schedule_timeout: "event", hrtimer_nanosleep: "timer", do_wait: "child", inet_csk_accept: "network", wait_woken: "woken", sk_wait_data: "network", unix_stream_read_generic: "program", 0: null, "": null, do_exit: null };
	for (const [place, wait] of Object.entries(said)) assert.equal(waitOf(place), wait, place);
	for (const wait of Object.values(said)) assert.ok(wait === null || wait === "futex" || wait === "woken" || HUNG_WAITS.includes(wait));
});

test("the programs at the ends of the call's tree are named, not the shell that waits for them", () => {
	assert.deepEqual(programs({ 20: { parent: SELF, at: 1000, exe: "/bin/bash", place: "do_wait" }, 21: { parent: 20, at: 1001, exe: "/bin/sleep", place: "hrtimer_nanosleep" }, 22: { parent: 20, at: 1001, exe: "/bin/cat", place: "pipe_read" } }), [["sleep", "timer"], ["cat", "pipe"]], "the most telling first: the end of a pipeline always waits on a pipe");
	// The report's own case: the shell itself opens a pipe that nobody writes to.
	assert.deepEqual(programs({ 20: { parent: SELF, at: 1000, exe: "/bin/bash", place: "wait_for_partner" } }), [["bash", "fifo"]]);
	// The same after it started a server: the server is not what it hangs on, and neither is a shell that reads its own $(...).
	const beside = (place, state) => programs({ 20: { parent: SELF, at: 1000, exe: "/bin/bash", place, state }, 21: { parent: 20, at: 1001, exe: "/usr/local/bin/node", place: "do_epoll_wait" } });
	assert.deepEqual(beside("wait_for_partner"), [["bash", "fifo"], ["node", "event"]]);
	assert.deepEqual(beside("locks_lock_inode_wait"), [["bash", "lock"], ["node", "event"]]);
	assert.deepEqual(beside("do_wait", "T"), [["bash", "stopped"], ["node", "event"]]);
	assert.deepEqual(beside("sk_wait_data"), [["bash", "network"], ["node", "event"]]);
	for (const place of ["pipe_read", "do_wait"]) assert.deepEqual(beside(place), [["node", "event"]], place);
});

test("a terminal and a connection sleep in the same place, and what is on the input tells them apart", () => {
	const waits = (input) => programs({ 20: { parent: SELF, at: 1000, exe: "/bin/bash", place: "wait_woken", input } });
	assert.deepEqual([waits("/dev/pts/0"), waits("socket:[1]"), waits(undefined)], [[["bash", "terminal"]], [["bash", "network"]], [["bash", "network"]]]);
});

test("a process from before the call is not what it waits for, nor one that is no child of this runner, nor a zombie", () => {
	const shell = { parent: SELF, at: 1000, exe: "/bin/bash", place: "pipe_read" };
	assert.deepEqual(programs({ 9: { parent: SELF, at: 400, exe: "/usr/bin/node", place: "do_epoll_wait" }, 10: { parent: 9, at: 1002, exe: "/usr/bin/git" }, 11: { parent: 1, at: 1002, exe: "/usr/bin/curl" }, 20: shell, 21: { parent: 20, at: 1001, state: "Z", exe: "/bin/cat" } }), [["bash", "pipe"]]);
});

test("a node whose main thread sits in its loop is asked through its threads; a pool's idle lock says nothing", () => {
	const node = (place, threads) => programs({ 20: { parent: SELF, at: 1000, exe: "/usr/local/bin/node", place, threads } });
	assert.deepEqual(node("do_epoll_wait", { 21: "futex_wait_queue", 22: "wait_for_partner" }), [["node", "fifo"]]);
	assert.deepEqual(node("do_epoll_wait", { 21: "futex_wait_queue" }), [["node", "event"]]);
	assert.deepEqual(node("futex_wait_queue", {}), [["node", "sleeping"]], "a futex is any wait inside a program, not a lock a person can free");
	assert.deepEqual(node("futex_wait_queue", { 21: "do_epoll_wait" }), [["node", "sleeping"]], "node always keeps a thread there");
	assert.deepEqual(programs({ 20: { parent: SELF, at: 1000, exe: "/usr/bin/gh", place: "futex_wait_queue", threads: { 21: "futex_wait_queue", 22: "do_epoll_wait" } } }), [["gh", "event"]], "as a Go program waits for its connection");
});

test("a kernel that hides the place leaves the letter: stopped, disk and running are said, the rest is sleeping", () => {
	const rows = Object.fromEntries(["T", "D", "R", "S"].map((state, i) => [20 + i, { parent: SELF, at: 1000, state, comm: ["vim", "tar", "make", "odd (name) x"][i] }]));
	assert.deepEqual(programs(rows, { hidden: true }), [["vim", "stopped"], ["tar", "disk"], ["make", "running"], ["other", "sleeping"]]);
});

test("what hangs is found behind hundreds that were started before it", () => {
	const crowd = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [100 + i, { parent: 20, at: 1001, exe: "/bin/sleep", place: "hrtimer_nanosleep" }]));
	assert.deepEqual(programs({ 20: { parent: SELF, at: 1000, exe: "/bin/bash", place: "do_wait" }, ...crowd, 900: { parent: 20, at: 1002, exe: "/bin/cat", place: "wait_for_partner" } }), [["cat", "fifo"], ["sleep", "timer"]]);
});

test("the list is bounded, each pair is there once, and a /proc that cannot be read is none", () => {
	const many = Object.fromEntries(["cat", "git", "node", "curl", "tail", "sed", "jq", "ssh", "ssh"].map((name, i) => [20 + i, { parent: SELF, at: 1000, exe: `/bin/${name}`, place: "pipe_read" }]));
	assert.equal(programs(many).length, HUNG_PROGRAMS_MAX);
	assert.deepEqual(programs({ 20: many[27], 21: many[28] }), [["ssh", "pipe"]]);
	assert.deepEqual(readPrograms({ self: SELF, sinceS: 0, proc: { pids: () => { throw new Error("ENOENT"); } } }), []);
});

test("the watch keeps the calls that are open, by closed names, and says how long the oldest was", () => {
	let t = 0;
	const watch = createHungWatch({ now: () => t, self: SELF, proc: procOf({ 20: { parent: SELF, at: 1000, exe: "/bin/cat", place: "pipe_read" } }) });
	assert.deepEqual(watch.read(), { tools: [], openS: 0, programs: [] }, "no call open: it waited for its model");
	const event = (type, toolCallId, toolName) => watch.observe({ type: `tool_execution_${type}`, toolCallId, toolName });
	event("start", "a", "bash");
	t = 60_000;
	event("start", "b", "acme_private_tool");
	event("update", "b", "acme_private_tool");
	watch.observe({ type: "turn_start" });
	watch.observe(null);
	t = 90_500;
	assert.deepEqual(watch.read(), { tools: ["bash", "other"], openS: 90, programs: [["cat", "pipe"]] });
	event("end", "a");
	assert.deepEqual(watch.read(), { tools: ["other"], openS: 30, programs: [["cat", "pipe"]] });
	event("end", "b");
	assert.deepEqual(watch.open(), []);
});

test("where there is no /proc a call is still named, with no program", () => {
	const none = () => { throw new Error("ENOENT"); };
	const watch = createHungWatch({ now: () => 0, proc: { uptime: none, pids: none } });
	watch.observe({ type: "tool_execution_start", toolCallId: "a", toolName: "grep" });
	assert.deepEqual(watch.read(), { tools: ["grep"], openS: 0, programs: [] });
});

test("real programs on Linux: a shell on a pipe nobody writes to, and a cat below a shell", { skip: process.platform === "linux" ? false : "needs Linux's /proc" }, async () => {
	const fifo = join(tempDir("hung-"), "pipe");
	assert.equal(spawnSync("mkfifo", [fifo]).status, 0);
	for (const [command, expected] of [[`read x < '${fifo}'`, [["bash", "fifo"]]], [`cat '${fifo}'; true`, [["cat", "fifo"]]], [`sleep 30 & read x < '${fifo}'`, [["bash", "fifo"], ["sleep", "timer"]]], ["sleep 30 | cat", [["sleep", "timer"], ["cat", "pipe"]]], ["sleep 30; true", [["sleep", "timer"]]]]) {
		const watch = createHungWatch();
		watch.observe({ type: "tool_execution_start", toolCallId: "a", toolName: "bash" });
		const child = spawn("bash", ["-c", command], { stdio: "ignore", detached: true });
		try {
			let got;
			for (let i = 0; i < 100; i++) {
				await new Promise((resolve) => setTimeout(resolve, 50));
				got = watch.read().programs;
				if (JSON.stringify(got) === JSON.stringify(expected)) break;
			}
			// A kernel may hide the place; the name is there either way.
			if (got[0]?.[1] === "sleeping") assert.deepEqual(got.map(([name]) => name), expected.map(([name]) => name), command);
			else assert.deepEqual(got, expected, command);
		} finally {
			process.kill(-child.pid, "SIGKILL");
		}
	}
});
