/**
 * An `fs` that keeps one absolute prefix (`/srv/pi`) under a real folder, for a fixture a release wrote at that path: its
 * entries and their digests name `/srv/pi/...`, and a test reads and writes them where they were written (issue #1324's
 * 5.6.0 ledger). Every path argument under the prefix is moved under `root`; `realpathSync` answers in the prefix's words.
 */
import * as realFs from "node:fs";

export function rootedFs(root, prefix = "/srv/pi") {
  const into = (p) => (typeof p === "string" && (p === prefix || p.startsWith(`${prefix}/`)) ? root + p.slice(prefix.length) : p);
  const back = (p) => (typeof p === "string" && (p === root || p.startsWith(`${root}/`)) ? prefix + p.slice(root.length) : p);
  return new Proxy(realFs, {
    get(target, key) {
      const value = target[key];
      if (typeof value !== "function") return value;
      if (key === "realpathSync") return (p, ...rest) => back(value.call(target, into(p), ...rest));
      if (key === "renameSync" || key === "linkSync" || key === "copyFileSync" || key === "cpSync") return (a, b, ...rest) => value.call(target, into(a), into(b), ...rest);
      return (p, ...rest) => value.call(target, into(p), ...rest);
    },
  });
}
