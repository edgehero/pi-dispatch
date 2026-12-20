/**
 * The built-in starters, shipped with the console's package (issue #1324). The console and the extension are bundles in
 * `dist/`, and the starter format they inline finds the built-in starters at `new URL("../starters/", import.meta.url)`
 * (`BUILTIN_STARTERS_DIR`): from `dist/` that is the package's own `starters/`, beside `dist/` and `skills/`. Before this the
 * package shipped none, so a released console listed no built-in starter, applied none and could upgrade none.
 *
 * `worker/starters/` is the one source; `build.mjs` copies it here on every build (`prepublishOnly` runs it), and the copy is
 * gitignored as `dist/` is, so it can never drift from the source in the repository. REJECTED: a committed mirror held to the
 * source by a test, a second copy of nine starters in every diff that changes one; and resolving the worker package's copy at
 * run time, which the console's package does not depend on (the bundle inlines the worker's code and stands alone).
 */
import * as nodeFs from "node:fs";
import { basename } from "node:path";

/** Replace `to` with a copy of `from`, every folder and file but a dot name (a `.DS_Store`): the starters `to` holds, by name. */
export function shipStarters({ from, to, fs = nodeFs }) {
  fs.rmSync(to, { recursive: true, force: true });
  fs.cpSync(from, to, { recursive: true, filter: (src) => src === from || !basename(src).startsWith(".") });
  return fs.readdirSync(to).sort();
}
