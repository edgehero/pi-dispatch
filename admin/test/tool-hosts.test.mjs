import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { TOOL_HOSTS, toolOfHost } from "../src/tool-hosts.mjs";

// Issue #1872: an address is called pi's own search only as one exact version of a package has it, and only where jobs load that package.

const DIR = new URL("./fixtures/tool-hosts/", import.meta.url);

test("each address is the one in the line its package ships, held to that version and to that file's own digest", () => {
  const kept = readdirSync(DIR).map((name) => JSON.parse(readFileSync(new URL(name, DIR), "utf8")));
  assert.deepEqual(kept.map((one) => one.package).sort(), TOOL_HOSTS.map((one) => one.package).sort(), "a line of its package for each, and none left over");
  for (const tool of TOOL_HOSTS) {
    const line = kept.find((one) => one.package === tool.package);
    assert.match(tool.version, /^\d+\.\d+\.\d+$/, "one exact version, and no range");
    assert.deepEqual([tool.version, tool.source, tool.sha256], [line.version, line.file, line.sha256]);
    assert.equal(new URL(/"(https:[^"]+)"/.exec(line.text)[1]).host, tool.host);
    assert.match(line.integrity, /^sha512-[A-Za-z0-9+/]{86}==$/);
  }
});

test("it is named by what it does only where jobs load that package, whatever version, and no other name is taken for it", () => {
  for (const packages of [["pi-web-access@0.49.0"], ["pi-web-access@0.50.1"], ["pi-web-access"], ["@acme/other@1.0.0", "pi-web-access@0.49.0"]]) assert.equal(toolOfHost("mcp.exa.ai", packages)?.does, "search the web", packages.join());
  for (const packages of [[], null, undefined, ["@acme/pi-web-access@0.49.0"], ["pi-web-access-2@0.49.0"], ["my-pi-web-access@0.49.0"], [{}, 4]]) assert.equal(toolOfHost("mcp.exa.ai", packages), null, JSON.stringify(packages));
  for (const host of ["exa.ai", ".exa.ai", "mcp.exa.ai.evil.example", "MCP.exa.ai"]) assert.equal(toolOfHost(host, ["pi-web-access@0.49.0"]), null, host);
});
