/**
 * What a trigger's jobs get, as the page reads it (issue #800): whether a view draws it, what the rest of the page says it holds, and
 * the words of each row, from `trigger-gets-view.mjs`. The Edit tab's Its jobs get part draws them (issue #1359, the WorkAutomationEdit
 * card, `automation-edit.mjs`). The TriggerEnvironment card's own panel, its pills and rows in page CSS, went with that card:
 * nothing drew it.
 */
import { TRIGGER_GETS_WORDS as W, triggerGetsOf } from "../../trigger-gets-view.mjs";
import { triggerSandboxHosts } from "../trigger-sandbox.mjs";
import { hostsUnread } from "./common.mjs";
import { mcpSignInsIn } from "../../mcp-sign-ins.mjs";

const detail = (v) => v.data?.triggerDetail ?? {};
const fileTrigger = (v) => v.data?.triggerGets?.trigger ?? detail(v).trigger ?? null;

/**
 * Whether this view draws the card, so the rest of the page can say where those rows are. Not for an agent: its copy of the data has none of it, by
 * rule. Not over a file the snapshot could not read, or a newer one: "What starts it" says why, and a row read past that would claim what it cannot.
 */
export function triggerGetsDrawn(v) {
  return v.role !== "agent" && fileTrigger(v) !== null && !v.data?.snapshot?.triggers?.invalid;
}

/** What the rest of the page says this card holds. A watch rule's has fewer rows, and one that only files an issue has none. */
export function triggerGetsHolds(v) {
  const trigger = fileTrigger(v);
  return trigger.type !== "watch" ? W.holdsRows : trigger.mode === "issue" ? W.holdsIssue : W.holdsWatch;
}

/** The card's words for this view, from what the page read; the Edit tab's parts read the same (issue #1359). */
export function getsOf(v) {
  if (!triggerGetsDrawn(v)) return null;
  const trigger = fileTrigger(v);
  const snapshot = v.data?.snapshot ?? {};
  const budgets = Array.isArray(snapshot.hostBudgets) && snapshot.hostBudgets.length > 0;
  return { trigger, gets: triggerGetsOf({
    trigger,
    records: detail(v).history ?? [],
    historyUnread: !Array.isArray(detail(v).history) || detail(v).historyUnread === true,
    // A read that threw is the reader's own unreachable answer (issue #962): the note then says the hosts could not be read.
    hostLoads: v.data?.hostLoads ?? (v.data?.hostLoadsUnread === true ? { unreachable: true, hosts: [] } : null),
    // A host that does not bless the venue, or lacks a label they require (issue #1321), refuses the job before it spends, so it is no host these jobs run on.
    liveHosts: budgets ? triggerSandboxHosts(trigger, snapshot).filter((host) => host.blessed !== false && host.lacksLabels === undefined).map((host) => host.name) : null,
    // No snapshot, or a registry never read (`hostsUnread`): the live list was not read, which is not a list with no host.
    liveHostsUnread: !budgets && hostsUnread(v.data?.snapshot ?? null),
    defaults: v.data?.triggerEditor?.defaults ?? {},
    editor: v.data?.triggerEditor ?? null,
    modelChoices: v.data?.modelChoices ?? [],
    overlayServers: snapshot.overlayMcp?.servers ?? [],
    mcpSignIns: mcpSignInsIn(snapshot),
    fileRefused: (v.data?.triggerGets?.fileRefused ?? snapshot.triggers?.doesNotLoad) === true,
    ...(Number.isSafeInteger(v.data?.triggerGets?.fileVersion) ? { fileVersion: v.data.triggerGets.fileVersion } : {}),
  }) };
}
