import { createRequire, syncBuiltinESMExports } from "node:module";

// A worker that does one thing for a task of a project with no forge, an Apply or a putting back, and is gone before its `at`th change of
// the disk or of the task's record (issue #1358): a process of its own and a real SIGKILL, so nothing of it runs after. Started by
// folder-kill.integration.test.mjs with what to do in its argument. With `at` 0 it lives, and says how many changes there were.

const { store, folder, key, item, at } = JSON.parse(process.argv[2]);
let n = 0;
const step = () => {
	n += 1;
	if (n === at) process.kill(process.pid, "SIGKILL");
};
const fsp = createRequire(import.meta.url)("node:fs/promises");
const { open } = fsp;
const probe = await open(process.execPath, "r");
const handle = Object.getPrototypeOf(probe);
await probe.close();
for (const [of, names] of [[fsp, ["rename", "link", "chmod", "rm", "rmdir", "mkdir"]], [handle, ["write", "writeFile", "chmod", "utimes", "sync"]]]) for (const name of names) {
	const real = of[name];
	of[name] = function (...args) { step(); return real.apply(this, args); };
}
fsp.open = (path, flags, ...rest) => { if (/^[wa]/.test(String(flags))) step(); return open(path, flags, ...rest); };
syncBuiltinESMExports();

const { makeFolderApply } = await import("../../src/folder-apply-operation.mjs");
const { makeFolderTasks } = await import("../../src/folder-tasks.mjs");
const { default: Redis } = await import("ioredis");
const redis = new Redis(process.env.VALKEY_TEST_URL);
const tasks = makeFolderTasks({ redis, key });
const apply = makeFolderApply({ umask: process.umask(), tasks: { ...tasks, step: async (...args) => { step(); const got = await tasks.step(...args); step(); return got; } }, changesDir: store, host: "mini1" });
n = 0;
await apply.resume(await tasks.rows());
await apply.settle(await tasks.read(item));
redis.disconnect();
process.stdout.write(`${n}\n`);
