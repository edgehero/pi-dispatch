import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { CREDENTIAL_DIR, CREDENTIAL_FILE } from "../src/credential-refresh.mjs";
import { mcpTokenHeader, mcpTokenVar } from "../src/mcp.mjs";
import { chatServer, jobTree, put, runRealJob } from "./helpers/real-job.mjs";

// Issue #1264, end to end: the real run-job.mjs with the real pi, connected to a server its host is signed in to. What the
// modules do with a token is mcp-sign-in.test.mjs's; this asks that the runner hands it to both of them.
//
// Gated like loader.test.mjs: a skip is NOT a pass, and CI sets PI_DISPATCH_REQUIRE_LOADER_TESTS=1.
let pi;
let importError;
try {
	pi = await import("@earendil-works/pi-coding-agent");
} catch (error) {
	importError = error;
}
if (!pi && process.env.PI_DISPATCH_REQUIRE_LOADER_TESTS === "1") throw new Error(`the MCP sign-in end to end is REQUIRED here but pi could not be imported.\n${importError}`);
const skip = pi ? false : `pi not installed (node ${process.version}); CI runs these`;

const FETCH = new URL("./fixtures/mcp-notes-fetch.mjs", import.meta.url).href;

test("a real job sends the token it was started with, or the worker's newer one from the drop, and no request holds an empty one", { skip }, async () => {
	for (const [drop, want] of [[null, "first-token-value"], ["second-token-value", "second-token-value"]]) {
		const server = await chatServer();
		try {
			const root = jobTree({ base: server.base });
			const log = join(root, "tmp", "notes.log");
			put(root, "/job/mcp.json", JSON.stringify({
				version: 1, codemodeModels: false,
				servers: { notes: { type: "http", url: "https://notes.example/mcp", description: "Notes", headers: { Authorization: mcpTokenHeader("notes") } } },
				refs: { notes: [mcpTokenVar("notes")] },
			}));
			if (drop) put(root, `${CREDENTIAL_DIR}/${CREDENTIAL_FILE}`, JSON.stringify({ v: 1, seq: 1, forge: null, subscriptions: [], mcp: [{ server: "notes", expiresAt: null, token: drop }] }));
			const { code, exit, stderr, stdout } = await runRealJob(root, {
				PI_MCP_SERVERS: "notes", [mcpTokenVar("notes")]: "first-token-value", PI_CREDENTIAL_REFRESH: "1",
				PI_DISPATCH_TEST_NOTES_LOG: log, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import=${FETCH}`.trim(),
			});
			assert.equal(code, 0, `${JSON.stringify(exit)}\n${stderr}`);
			assert.ok(existsSync(log), "the server was asked");
			assert.deepEqual([...new Set(readFileSync(log, "utf8").trim().split("\n"))], [`Bearer ${want}`]);
			assert.equal(/(?:first|second)-token-value/.test(stdout + stderr), false, "and no line of the job says it");
		} finally {
			await server.close();
		}
	}
});
