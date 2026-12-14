import { createRequire } from "node:module";

// A worker built the way start.mjs builds one, in a process of its own, for stop-signals.test.mjs (issue #1465). It arms its
// stop, THEN loads proper-lockfile, the order a running worker meets at its first job on a subscription connection
// (auth-store.mjs imports it then), and says on stdout how many SIGTERM listeners it holds and when it is ready. Its one
// closer takes a moment, so a stop cut short and a stop that drained read differently; in `repeat` it waits until the
// worker has said the second signal (10 s at most), so the test never races the drain's end. Valkey is a port nothing
// answers on, on this machine. Its argument: `late-lockfile`, `no-lockfile` or `repeat`.

const mode = process.argv[2];
const { createWorker } = await import("../../src/index.mjs");
const { parseConnection } = await import("../../src/connection.mjs");
const say = (line) => process.stdout.write(`${JSON.stringify(line)}\n`);
let repeated;
const sawRepeat = new Promise((resolve) => { repeated = resolve; });
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const worker = createWorker({
	connection: parseConnection("redis://127.0.0.1:1"),
	concurrency: 1,
	getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, concurrency: 1 }),
	redis: {},
	deps: {
		log: (event, fields) => {
			say({ event, ...fields });
			if (event === "worker_stop_signal_repeated") repeated();
		},
	},
	stopContainer: async () => {},
	extraClosers: [{ close: async () => { await (mode === "repeat" ? Promise.race([sawRepeat, pause(10_000)]) : pause(300)); say({ event: "closer_done" }); } }],
});
worker.on("error", () => {});
if (mode !== "no-lockfile") createRequire(import.meta.url)("proper-lockfile");
say({ event: "ready", sigtermListeners: process.listeners("SIGTERM").length });
setInterval(() => {}, 1 << 30);
// Its own deadline: a test killed before it sends the stop leaves no process that keeps dialing a closed port.
setTimeout(() => process.exit(3), 60_000).unref();
