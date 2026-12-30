/**
 * The `install.sh` of one release (issue #1762): the script in the repository's root with that release's exact versions in it. `repo-release.yml`
 * puts it beside the release with its checksum in the notes.
 *
 *   node .github/scripts/install-script.mjs <folder>     writes install.sh there and prints its SHA-256
 *
 * The versions are read from the packages themselves, so the line on Add a machine installs what its console runs, and nothing is typed twice.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const json = (path) => JSON.parse(readFileSync(join(ROOT, path), "utf8"));
/** An exact version, or a path to a package file: what a shell takes between double quotes without reading anything into it. */
const PLAIN = /^[A-Za-z0-9@/._+-]+$/;

export function installScript({ version = json("package.json").version, worker = null, console: admin = null, pi = null, source = readFileSync(join(ROOT, "install.sh"), "utf8") } = {}) {
  const values = {
    VERSION: version,
    WORKER: worker ?? `@edgehero/pi-dispatch@${json("worker/package.json").version}`,
    CONSOLE: admin ?? `@edgehero/pi-dispatch-admin@${json("admin/package.json").version}`,
    PI: pi ?? `@earendil-works/pi-coding-agent@${json("worker/package.json").dependencies["@earendil-works/pi-ai"]}`,
  };
  for (const [name, value] of Object.entries(values)) if (!PLAIN.test(value)) throw new Error(`install.sh: ${name} cannot be ${JSON.stringify(value)}`);
  const text = source.replace(/@(VERSION|WORKER|CONSOLE|PI)@/g, (_, name) => values[name]);
  return { text, sha256: createHash("sha256").update(text).digest("hex") };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const folder = process.argv[2];
  if (!folder) { process.stderr.write("usage: install-script.mjs <folder>\n"); process.exit(2); }
  const { text, sha256 } = installScript();
  writeFileSync(join(folder, "install.sh"), text, { mode: 0o755 });
  process.stdout.write(`${sha256}\n`);
}
