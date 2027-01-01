/**
 * The addresses that belong to a tool of pi (issue #1872), by the package a job loads it from: a person who reads that pi could not open `mcp.exa.ai` cannot
 * know that it could not search the web, and that letting it in helps every task.
 *
 * HELD TO ONE EXACT VERSION. An address is a fact of a published package, read in its source and not in its documentation: `source` is the file and `sha256` that
 * file's own, as the named version ships it. A test holds both to the copy of those lines in `admin/test/fixtures/tool-hosts/`, so a new version is looked at again.
 * NAMED ONLY WHERE JOBS LOAD THAT PACKAGE: anywhere else the same address is a site like any other, whose name a stranger may have brought.
 * Any version that is staged counts: an address that a later one no longer uses is then simply never refused to it.
 */
export const TOOL_HOSTS = Object.freeze([
  Object.freeze({ package: "pi-web-access", version: "0.49.0", host: "mcp.exa.ai", does: "search the web", label: "Let pi search", source: "exa.ts", sha256: "c35c3f273832592e7225a114a1cb5dc2e481dc11dc7354809d13f6a26c4217cd" }),
]);

const nameOf = (staged) => (typeof staged === "string" ? staged.replace(/(?<=.)@.*$/u, "") : null);

/** The tool whose address `host` is, `{ does, label }`, where one of `packages` (`name@version`, as the staged ones are named) brings it; else null. */
export function toolOfHost(host, packages) {
  const names = new Set((Array.isArray(packages) ? packages : []).map(nameOf));
  return TOOL_HOSTS.find((tool) => tool.host === host && names.has(tool.package)) ?? null;
}

/** `sites` with the `tool` of each whose address it is, `{ does, label, package }`; `packages()` is asked only where one of them may be a tool's. */
export function withTools(sites, packages) {
  if (!sites.some((site) => TOOL_HOSTS.some((tool) => tool.host === site.host))) return sites;
  const staged = packages();
  return sites.map((site) => { const tool = toolOfHost(site.host, staged); return tool === null ? site : { ...site, tool: { does: tool.does, label: tool.label, package: tool.package } }; });
}
