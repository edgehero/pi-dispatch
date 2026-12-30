/** Issue #1762: Add a machine's lines over a Valkey of names and users that lives in memory, for the tests of the service and of its buttons. */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { machinesPath } from "@edgehero/pi-dispatch/valkey-machines";
import { makeJoinLines } from "../../src/join-lines.mjs";
import { tempDir } from "./temp-dir.mjs";

export const T0 = Date.UTC(2026, 11, 30, 9), HERE = { here: true, local: false, self: "build3", host: "10.0.0.5", listen: "10.0.0.5", port: 6379, db: null, scheme: "redis", unread: false };
export const KEY = "a".repeat(16), SECRET = "sk-or-never-shown-0123456789";

/** `asks(request)` answers a machine; `refuses` is what Valkey says to a command. */
export function joinWorld({ place = {}, env = { PI_IMAGE: "pi-job:latest", TZ: "Europe/Amsterdam" }, unread = [], asks = () => ({ state: "planned", digest: "d".repeat(64), sealKeyId: KEY }), refuses = () => null, over = {} } = {}) {
  const dir = tempDir("join-lines-"), keys = new Map(), users = new Set(["default"]), asked = [], logs = [];
  const w = { dir, keys, users, asked, logs, at: T0, env, down: false };
  const redis = {
    status: "wait", on() {}, off() {},
    get: async (key) => redis.call("GET", key),
    async call(command, ...args) {
      if (w.down) throw new Error("Connection is closed.");
      const no = refuses(command, ...args);
      if (no) throw new Error(no);
      if (command === "ACL") {
        const [word, user] = args;
        if (word === "WHOAMI") return "default";
        if (word === "DRYRUN") return "OK";
        if (word === "USERS") return [...users];
        if (word === "SETUSER") { users.add(user); return "OK"; }
        if (word === "DELUSER") return args.slice(1).filter((u) => users.delete(u)).length;
      }
      if (command === "SET") { keys.set(args[0], args[1]); return "OK"; }
      if (command === "GET") return keys.get(args[0]) ?? null;
      if (command === "EXISTS") return args.filter((k) => keys.has(k)).length;
      if (command === "DEL") return args.filter((k) => keys.delete(k)).length;
      throw new Error(`no ${command} here`);
    },
  };
  const paths = { triggersPath: join(dir, "triggers.json"), projectsPath: join(dir, "projects.json"), scopedLimitsPath: join(dir, "scoped-limits.json"), pauseWindowsPath: null };
  writeFileSync(paths.triggersPath, '{"version":17,"triggers":[]}\n');
  w.path = machinesPath(paths.triggersPath);
  w.lines = makeJoinLines({
    redis, paths, at: () => ({ ...HERE, ...place }), hostSetup: () => true, readEnv: () => ({ env: w.env, unread }), providers: () => ["openrouter", "anthropic"], interfaces: () => ({}), now: () => w.at,
    hostRequests: { askHost: async (request) => { asked.push(request); return asks(request, asked.length); } }, log: (line) => logs.push(line), ...over,
  });
  return w;
}
