import assert from "node:assert/strict";
import { test } from "node:test";
import { FILES_MAX, makeTranscriptFiles, repositoryPath } from "../src/transcript-files.mjs";

/**
 * Issue #1706, REQ-CONSOLE-PULSE-UI: which files a run read, off its live transcript. The stream only grows, so a page that refreshes
 * reads what is new, and a long run is read a few pages at a time.
 */

const call = (n, line, over = {}) => ({ id: `${n}-0`, kind: "tool-call", tool: "read", call: `c${n}`, line, ...over });
const result = (n, of, over = {}) => ({ id: `${n}-0`, kind: "tool-result", tool: "read", call: `c${of}`, error: false, ...over });

/** The reader's `transcriptSince` over `rows`, a page of `size`, with the cursors it was asked from. */
function stream(rows, size = 200) {
  const asked = [];
  return {
    asked, rows,
    since: async (_id, after) => {
      asked.push(after);
      const from = after === null ? 0 : rows.findIndex((r) => r.id === after) + 1;
      const entries = rows.slice(from, from + size);
      const next = entries.at(-1)?.id ?? after;
      return { entries, next, ended: rows.at(-1)?.kind === "end" && next === rows.at(-1).id };
    },
  };
}

test("a path is the repository's own name for the file, and one outside the job's copy is none", () => {
  for (const [line, path] of [["src/a.mjs", "src/a.mjs"], ["./src/a.mjs", "src/a.mjs"], ["/workspace/src/a.mjs", "src/a.mjs"], ["/sandbox/workspace/src/a.mjs", "src/a.mjs"], [" docs/x.md ", "docs/x.md"]]) assert.equal(repositoryPath(line), path, line);
  for (const line of ["/job/event.json", "/artifacts/a.png", "~/.pi/x", "../other/a", "/workspace/../job/event.json", "/workspace/", "", null]) assert.equal(repositoryPath(line), null, String(line));
});

test("a file counts once its call came back, once, in the order pi opened them, and not where the call failed", async () => {
  const s = stream([call(1, "a.md"), call(2, "b.md"), result(3, 2), result(4, 1), call(5, "a.md"), result(6, 5), call(7, "gone.md"), result(8, 7, { error: true }), call(9, "/job/event.json"), result(10, 9), { id: "11-0", kind: "tool-call", tool: "bash", call: "c11", line: "cat c.md" }, call(12, "open.md")]);
  assert.deepEqual(await makeTranscriptFiles({ transcriptSince: s.since }).of("gh-1"), { files: ["b.md", "a.md"], more: false });
});

test("a page that refreshes reads only what is new, and a call that was open then counts when it comes back", async () => {
  const s = stream([call(1, "a.md")]);
  const files = makeTranscriptFiles({ transcriptSince: s.since });
  assert.deepEqual((await files.of("gh-1")).files, []);
  s.rows.push(result(2, 1), { id: "3-0", kind: "end" });
  assert.deepEqual((await files.of("gh-1")).files, ["a.md"]);
  assert.deepEqual((await files.of("gh-1")).files, ["a.md"]);
  assert.equal(s.asked.filter((after) => after === null).length, 1, "the start is read once");
  assert.deepEqual((await files.of("gh-2")).files, ["a.md"], "another run is read on its own");
});

test("a run that began again starts its list again", async () => {
  const s = stream([call(1, "a.md"), result(2, 1), { id: "3-0", kind: "reset" }, call(4, "b.md"), result(5, 4)]);
  assert.deepEqual((await makeTranscriptFiles({ transcriptSince: s.since }).of("gh-1")).files, ["b.md"]);
});

test("a long run is read a few pages at a time and says there is more, and the list has an end", async () => {
  const rows = Array.from({ length: 300 }, (_, i) => [call(2 * i + 1, `f${i}.md`), result(2 * i + 2, 2 * i + 1)]).flat();
  const s = stream(rows, 100);
  const files = makeTranscriptFiles({ transcriptSince: s.since });
  const first = await files.of("gh-1");
  assert.deepEqual([first.files.length, first.more, s.asked.length], [200, true, 4]);
  const second = await files.of("gh-1");
  assert.deepEqual([second.files.length, second.more], [FILES_MAX, false]);
});

test("a stream that cannot be read is said, and what was read of it before is kept", async () => {
  const s = stream([call(1, "a.md"), result(2, 1)]);
  let down = false;
  const files = makeTranscriptFiles({ transcriptSince: async (...a) => (down ? { unreachable: "timeout" } : s.since(...a)) });
  await files.of("gh-1");
  down = true;
  assert.deepEqual(await files.of("gh-1"), { unread: true });
  down = false;
  assert.deepEqual((await files.of("gh-1")).files, ["a.md"]);
});
