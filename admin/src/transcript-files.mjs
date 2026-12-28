/**
 * Which files a run read (issue #1706, REQ-CONSOLE-PULSE-UI): the paths of its `read` calls, off its live transcript, for "What pi read" on
 * its task's page. A path is the model's word, redacted and cut by the worker as it wrote the line, so it is an operator's alone and
 * is escaped again where it is drawn. A stream keeps what it held for 24 hours after its run: with none there is no list, never an empty one.
 *
 * The stream only grows, so what was read of it is kept by its cursor and a page that refreshes reads what is new: a long run
 * costs its length once, `PAGES_A_READ` pages at a time, and a page never waits for the rest.
 */
const KEPT_RUNS = 64;
const PAGES_A_READ = 4;
export const FILES_MAX = 200;
const WORKSPACE_RE = /^(?:\/sandbox)?\/workspace\//;

/** The path as the repository names it, or null for one outside the job's own copy of it: a skill, an artifact, pi's own files. */
export function repositoryPath(line) {
  const path = String(line ?? "").trim().replace(WORKSPACE_RE, "").replace(/^(?:\.\/)+/, "");
  return path === "" || path.startsWith("/") || path.startsWith("~") || path.split("/").includes("..") ? null : path;
}

/** `transcriptSince(jobId, after)` is the reader's own. `of(jobId)` answers `{ files: [path], more }`, `more` where the stream has more to read, or `{ unread: true }`. */
export function makeTranscriptFiles({ transcriptSince }) {
  const kept = new Map();
  return {
    async of(jobId) {
      const was = kept.get(jobId) ?? { after: null, calls: new Map(), files: new Set() };
      let { after } = was;
      const calls = new Map(was.calls);
      let files = new Set(was.files);
      let more = false;
      for (let page = 0; page < PAGES_A_READ; page += 1) {
        const got = await transcriptSince(jobId, after);
        if (!Array.isArray(got?.entries)) return { unread: true };
        for (const e of got.entries) {
          // The run began again, from nothing: what the attempt before it read is that attempt's.
          if (e.kind === "reset") { calls.clear(); files = new Set(); }
          if (e.tool !== "read") continue;
          const path = e.kind === "tool-call" ? repositoryPath(e.line) : null;
          if (path !== null && e.call === null) files.add(path);
          else if (path !== null) calls.set(e.call, path);
          // A file counts as read once its call came back, and not where the call failed.
          if (e.kind === "tool-result" && calls.has(e.call)) { if (!e.error) files.add(calls.get(e.call)); calls.delete(e.call); }
        }
        more = got.next !== after && got.entries.length > 0 && got.ended !== true;
        after = got.next;
        if (!more) break;
      }
      kept.delete(jobId);
      kept.set(jobId, { after, calls, files });
      while (kept.size > KEPT_RUNS) kept.delete(kept.keys().next().value);
      return { files: [...files].slice(0, FILES_MAX), more };
    },
  };
}
