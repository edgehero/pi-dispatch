/**
 * Where a kept file is opened on this console (issue #920, #1162, #1192), one rule for every card that links one: a
 * run's Artifacts, a resident's Pages, the `/runs/kept` page and, later, an Overview pin.
 *
 *   - `artifactFileHref`: the bare file (`/api/artifact`), under its own sandbox, never framed: an image's source and the
 *     Download link;
 *   - `artifactFrameHref`: the same file for the console's own frame (`/api/artifact/frame`), text alone;
 *   - `artifactPageHref`: the console's page that frames it (`/runs/kept`), with the console's header around it.
 *
 * `subject` is `{ id }` for a run's file, `{ resident }` for a resident's page, `{ week }` for the picture of a project's week (issue #1668), or `{ ask }` for one
 * an always-on automation's question shows (issue #1704). `host` is the
 * host whose file it is, read there and nowhere else: always in a link of Runs > Kept pages and of a pin, and where another
 * host keeps the file in the rest. Without it a page looks in this host's store first. Every value is encoded, so a name the manifest admits adds no parameter.
 */
import { hrefOf } from "./console/addresses.mjs";
const queryOf = (subject, name, host) => {
  const who = typeof subject?.resident === "string" ? `resident=${encodeURIComponent(subject.resident)}` : typeof subject?.week === "string" ? `week=${encodeURIComponent(subject.week)}` : typeof subject?.ask === "string" ? `ask=${encodeURIComponent(subject.ask)}` : `id=${encodeURIComponent(String(subject?.id ?? ""))}`;
  return `${who}&name=${encodeURIComponent(name)}${typeof host === "string" && host !== "" ? `&host=${encodeURIComponent(host)}` : ""}`;
};

export const artifactFileHref = (subject, name, host = null) => `/api/artifact?${queryOf(subject, name, host)}`;
export const artifactFrameHref = (subject, name, host = null) => `/api/artifact/frame?${queryOf(subject, name, host)}`;
export const artifactPageHref = (subject, name, host = null) => `${hrefOf("artifact")}?${queryOf(subject, name, host)}`;
