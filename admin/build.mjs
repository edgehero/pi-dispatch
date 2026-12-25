/**
 * Bundle the operator extension into a single self-contained `dist/index.mjs` for publishing as a pi-package.
 *
 * The admin extension imports ~10 `@edgehero/pi-dispatch` subpaths (the worker workspace); esbuild INLINES those
 * local `.mjs` files so the published package has no worker dependency — the admin tarball stands alone even
 * though the worker is now published too (a devDependency, resolved through the workspace symlink at build
 * time and never declared at runtime). The pi runtime is
 * host-provided (a peerDependency) and `bullmq`/`ioredis` are heavy real deps kept EXTERNAL and declared in
 * package.json; everything else — the admin's own files, the inlined worker internals, and `typebox` — is
 * bundled in. `import.meta.url` is preserved (esm), so the extension's `../skills` resolution still points at
 * the shipped `skills/` dir (dist/ and skills/ sit side by side in the published tarball).
 */
import { build } from "esbuild";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { NODE_BUNDLE_OPTIONS, NODE_REQUIRE_PRELUDE } from "./bundle-options.mjs";
import { shipStarters } from "./ship-starters.mjs";

const here = dirname(fileURLToPath(import.meta.url));

await build({
	...NODE_BUNDLE_OPTIONS,
	entryPoints: [join(here, "src/index.ts")],
	outfile: join(here, "dist/index.mjs"),
	// Host-provided peer + heavy runtime deps stay external (declared in package.json). typebox is bundled.
	banner: { js: `// pi-dispatch operator extension (bundled). Source: https://github.com/edgehero/pi-dispatch\n${NODE_REQUIRE_PRELUDE}` },
	logLevel: "info",
});

console.log("[built admin/dist/index.mjs]");

// The operator console's command (issue #640), a second program from the same sources: `pi-dispatch-console`, the
// package's `bin`. Same bundling rule as the extension (worker internals inlined, the heavy deps external, so the
// published tarball still needs nothing it does not declare); the pi runtime stays external too, though the console
// never imports it, so a stray transitive import fails loudly at load rather than bundling pi. The banner is the
// shebang npm's bin shim needs; esbuild keeps it as the file's first line.
await build({
	...NODE_BUNDLE_OPTIONS,
	entryPoints: [join(here, "src/console/cli.mjs")],
	outfile: join(here, "dist/console.mjs"),
	banner: { js: `#!/usr/bin/env node\n// pi-dispatch operator console (bundled). Source: https://github.com/edgehero/pi-dispatch\n${NODE_REQUIRE_PRELUDE}` },
	logLevel: "info",
});

console.log("[built admin/dist/console.mjs]");

// A detached sandbox shell outlives the extension process. Its monitor is a real sibling
// program so the bundled extension's import.meta.url still resolves a shipped file.
await build({
	...NODE_BUNDLE_OPTIONS,
	entryPoints: [join(here, "../worker/src/sandbox-session-monitor.mjs")],
	outfile: join(here, "dist/sandbox-session-monitor.mjs"),
	banner: { js: NODE_REQUIRE_PRELUDE },
	logLevel: "info",
});

console.log("[built admin/dist/sandbox-session-monitor.mjs]");

// Issue #1324: the built-in starters, which every bundle above finds at `../starters/` (`BUILTIN_STARTERS_DIR`), copied from
// the worker's, the one source, beside dist/ in the published tarball (`ship-starters.mjs` says why a copy and not a mirror).
const shipped = shipStarters({ from: join(here, "../worker/starters"), to: join(here, "starters") });
console.log(`[copied ${shipped.length} built-in starters to admin/starters]`);

// Issue #1361: the portfolio manager's flow, which its set-up on Spend writes (`portfolio-manager.mjs`), copied from the example, its
// one source, the same way.
const managerFiles = shipStarters({ from: join(here, "../examples/portfolio-manager/.pi/skills/portfolio-manager"), to: join(here, "manager") });
console.log(`[copied ${managerFiles.length} files of the portfolio manager to admin/manager]`);
