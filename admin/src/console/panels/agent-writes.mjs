import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { hrefOf } from "../addresses.mjs";
import { plural } from "./common.mjs";

export const AGENT_WRITES_UNAVAILABLE = "Agent writes today could not be verified from this console host's audit log. This is not a zero.";

/**
 * The agent writes today on this console's host (issue #1356, the line under Home's What pi did): the confirmed
 * applied writes in its local audit, UTC today, with a link to the host's agent audit history; a read in part says
 * so and infers no wider total, and one not verified says it is not a zero. An operator's alone.
 */
export function agentWritesLine(view) {
  if (view.role !== "operator") return null;
  const data = view.data?.agentWrites;
  if (!data) return null;
  const link = html`<a class="link" href="${hrefOf("audit", { role: "agent", action: "write-applied" })}">Open this host's agent audit history</a>`;
  const exact = Number.isSafeInteger(data.count) && data.count >= 0 && !data.unavailable;
  const words = exact ? `Agent writes today on ${data.host ?? "this console host"}, UTC today, local audit only: ${data.partial ? "at least " : ""}${plural(data.count, "confirmed applied write")}.${data.partial ? " The read is partial or some audited intentions have no applied receipt; no wider total is inferred." : ""}` : AGENT_WRITES_UNAVAILABLE;
  return html`<p class="wf-sys__l">${ui.icon("shield", { size: "sm" })}${words} ${link}</p>`;
}
