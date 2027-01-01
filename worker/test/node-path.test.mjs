// Issue #1849: what a service names as its Node outlives an update of Homebrew's Node.
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { homebrewLinkOf, lastingNodePath } from "../src/node-path.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/** A Homebrew folder with these versions of `formula`, its link on the last one. */
function brew(versions, formula = "node") {
	const prefix = realpathSync(tempDir("pi-brew-"));
	for (const version of versions) {
		mkdirSync(join(prefix, "Cellar", formula, version, "bin"), { recursive: true });
		writeFileSync(join(prefix, "Cellar", formula, version, "bin", "node"), version);
	}
	mkdirSync(join(prefix, "opt"));
	symlinkSync(join("..", "Cellar", formula, versions.at(-1)), join(prefix, "opt", formula));
	return { prefix, at: (version) => join(prefix, "Cellar", formula, version, "bin", "node"), link: join(prefix, "opt", formula, "bin", "node") };
}

test("a Node in a version's folder of Homebrew is named by the link that an update keeps, for every formula", () => {
	for (const formula of ["node", "node@22"]) {
		const { at, link } = brew(["26.12.0"], formula);
		assert.equal(lastingNodePath(at("26.12.0")), link);
	}
});

test("only where the link is that same file: another version, no link and no Homebrew keep the path they have", () => {
	const two = brew(["26.11.0", "26.12.0"]);
	assert.equal(lastingNodePath(two.at("26.11.0")), two.at("26.11.0"), "the link is on another version");
	assert.equal(lastingNodePath("/nowhere/Cellar/node/26.12.0/bin/node"), "/nowhere/Cellar/node/26.12.0/bin/node");
	for (const path of ["/usr/bin/node", "/Users/me/.nvm/versions/node/v22.19.0/bin/node", two.link, "C:\\Program Files\\nodejs\\node.exe", "/opt/homebrew/Cellar/node/26.12.0/bin/npm"]) {
		assert.equal(homebrewLinkOf(path), null, path);
		assert.equal(lastingNodePath(path), path);
	}
});
