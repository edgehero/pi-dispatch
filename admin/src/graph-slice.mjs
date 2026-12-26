/**
 * The graph model (`graph-model.mjs`) as the console's map reads it, Automations > Map
 * (`console/panels/automation-map.mjs`): one allowlist over nodes, lines, folders and counts, clipped and sorted.
 * Pure: no clock, no randomness, no environment.
 */
import { cmpStr, finOr, intOr, strOr } from "./slice-values.mjs";
import { clip } from "./text-fit.mjs";

// Must equal graph-model.mjs's GRAPH_EDGE_KINDS; a parity test in graph-slice.test.mjs compares the two literals.
// Restated rather than imported: graph-model.mjs reads files, and a page's drawing code loads nothing that does.
export const GRAPH_SLICE_KINDS = Object.freeze(["config", "declared", "observed", "potential", "cron-rearm"]);

/**
 * Defensive normalisation, applied before anything else: explicit field allowlists (never a spread, so an unexpected
 * field on a model object structurally cannot reach the page) and a total sort of every array, so a permuted input
 * yields byte-identical output. A node's id embeds its folder's path (`skill:folder:/abs/path:name`) and stays
 * server-side: the map links a rule by its index and a skill by its name.
 */
export function normalizeModel(model) {
  const ok = model !== null && typeof model === "object";
  const m = ok ? model : {};

  const caps = {
    chainDepthMax: intOr(m.caps?.chainDepthMax, null),
    chainMaxPerJob: intOr(m.caps?.chainMaxPerJob, null),
    sameFolderOnly: m.caps?.sameFolderOnly !== false,
    windowDays: intOr(m.caps?.windowDays, null),
  };
  const meta = {
    generatedAt: finOr(m.meta?.generatedAt, null),
    triggersMissing: m.meta?.triggersMissing === true,
    triggersInvalid: typeof m.meta?.triggersInvalid === "string" ? m.meta.triggersInvalid : null,
    unattributedRuns: intOr(m.meta?.unattributedRuns, 0),
    droppedObservedEdges: intOr(m.meta?.droppedObservedEdges, 0),
    truncated: {
      folders: m.meta?.truncated?.folders === true,
      skills: m.meta?.truncated?.skills === true,
      edges: m.meta?.truncated?.edges === true,
    },
    // The two honesty counters the text and TUI renderers always carried and this allowlist
    // dropped (issue #175): three surfaces of one model must not disagree about what was refused
    // or unreadable. Sorted and clipped like every other array on this page.
    chainRefusals: (m.meta?.chainRefusals && typeof m.meta.chainRefusals === "object" ? Object.entries(m.meta.chainRefusals) : [])
      .flatMap(([scope, count]) => (typeof scope === "string" && intOr(count, 0) > 0 ? [{ scope: clip(scope, 80), count: intOr(count, 0) }] : []))
      .sort((a, b) => cmpStr(a.scope, b.scope)),
    injectedUnreachable: (Array.isArray(m.meta?.injectedUnreachable) ? m.meta.injectedUnreachable : [])
      .filter((d) => typeof d === "string")
      .map((d) => clip(d, 120))
      .sort()
      .slice(0, 8),
    // The two tier-honesty counters (issue #188), the injectedUnreachable rule applied to the
    // deployment-wide tiers: a tier the ladder silently skipped would read as "checked".
    overlayUnreachable: m.meta?.overlayUnreachable === true,
    stagedUnenumerable: (Array.isArray(m.meta?.stagedUnenumerable) ? m.meta.stagedUnenumerable : [])
      .filter((d) => typeof d === "string")
      .map((d) => clip(d, 80))
      .sort()
      .slice(0, 8),
  };

  const folders = [];
  for (const f of Array.isArray(m.folders) ? m.folders : []) {
    if (!f || typeof f !== "object" || typeof f.key !== "string") continue;
    folders.push({
      key: f.key,
      label: strOr(f.label, "(folder)"),
      // The absolute host path rides the model but is RENDERED only under { fullPaths: true } (an
      // operator opt-in); the default page stays basename-only, so a shared screenshot or artifact
      // cannot leak home-directory names -- the canary test pins the default.
      path: typeof f.path === "string" ? f.path : null,
      kind: f.kind === "forge" ? "forge" : "local",
      head: typeof f.head === "string" ? f.head : null,
      unreachable: typeof f.unreachable === "string" ? f.unreachable : null,
      // Record-derived scope for forge groups ("which repos is this group even about"); already
      // id-only repo#n-style strings upstream, clipped and capped again here anyway.
      repos: Array.isArray(f.repos) ? f.repos.slice(0, 5).filter((r) => typeof r === "string").map((r) => clip(r, 60)) : [],
    });
  }
  folders.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

  const nodes = [];
  const seen = new Set();
  for (const n of Array.isArray(m.nodes) ? m.nodes : []) {
    if (!n || typeof n !== "object" || typeof n.id !== "string" || seen.has(n.id)) continue;
    seen.add(n.id);
    nodes.push({
      id: n.id,
      kind: typeof n.kind === "string" ? n.kind : "skill",
      name: typeof n.name === "string" ? n.name : null,
      label: typeof n.label === "string" ? n.label : null,
      index: Number.isSafeInteger(n.index) && n.index >= 0 ? n.index : null,
      cronId: typeof n.cronId === "string" ? clip(n.cronId, 176) : null,
      cost: n.cost && typeof n.cost === "object" ? n.cost : null,
      onType: typeof n.onType === "string" ? n.onType : null,
      // What starts a rule (issue #1359): its labels, phrase, actions and number, clipped and capped like every string here.
      match: matchOf(n.match),
      pattern: typeof n.pattern === "string" ? n.pattern : null,
      flow: typeof n.flow === "string" ? n.flow : null,
      // A command trigger's slash command (issue #189's node fact, #188's rendering): the tip is the
      // detail surface, so the full command rides, clipped like every other string on this page.
      command: typeof n.command === "string" ? clip(n.command, 80) : null,
      // The staged tier node's owning package, and the softened state's evidence: which tiers this
      // session could not check. Both clipped/sorted/capped so a hostile model cannot inflate a tip.
      package: typeof n.package === "string" ? clip(n.package, 80) : null,
      tiersUnknown: Array.isArray(n.tiersUnknown)
        ? [...new Set(n.tiersUnknown.filter((t) => typeof t === "string").map((t) => clip(t, 40)))].sort().slice(0, 4)
        : [],
      replicas: intOr(n.replicas, null),
      // The run id is kept, bounded, for the map's link to the run that spent a one-shot.
      once: n.once === true,
      disarmed: n.disarmed !== null && n.disarmed !== undefined && typeof n.disarmed === "object" && !Array.isArray(n.disarmed)
        ? { at: typeof n.disarmed.at === "string" ? clip(n.disarmed.at, 40) : Number.isFinite(n.disarmed.at) ? n.disarmed.at : null, jobId: typeof n.disarmed.jobId === "string" && /^[a-zA-Z0-9._:-]{1,200}$/.test(n.disarmed.jobId) ? n.disarmed.jobId : null }
        : null,
      // Issue #1359: a strict boolean, and only where it is true, so every other node keeps its keys.
      ...(n.off === true && { off: true }),
      ...(typeof n.name === "string" && { name: n.name }),
      // The portfolio flag (issue #507): a strict boolean, rendered as one tip line and nothing else on the scene.
      portfolio: n.portfolio === true,
      folderKey: typeof n.folderKey === "string" ? n.folderKey : null,
      runs: intOr(n.runs, 0),
      lastOutcome: typeof n.lastOutcome === "string" ? n.lastOutcome : null,
      lastEndedAt: typeof n.lastEndedAt === "string" || Number.isFinite(n.lastEndedAt) ? n.lastEndedAt : null,
      // Schedule facts (issue #181): with the terminal views gone this page is the last surface
      // REQ-TOPOLOGY-GRAPH (h) has, so the facts the model always computed ride the tip here.
      next: typeof n.next === "string" || Number.isFinite(n.next) ? n.next : null,
      overdueMs: Number.isFinite(n.overdueMs) && n.overdueMs > 0 ? n.overdueMs : null,
      isSub: n.isSub === true,
      group: typeof n.group === "string" ? n.group : null,
      // Prose-loop hints from the SKILL.md body; capped and clipped so a hostile skill cannot
      // inflate its own group box into a page-filling banner.
      loops: Array.isArray(n.loops)
        ? n.loops.slice(0, 3).flatMap((l) => (typeof l?.hint === "string" && l.hint !== "" ? [{ hint: clip(l.hint, 80) }] : []))
        : [],
      // The steps a skill declares and what they use (issue #1355): a count and skill names, as the model bounds them.
      steps: intOr(n.steps, null),
      calls: Array.isArray(n.calls) ? n.calls.slice(0, 12).flatMap((c) => (typeof c?.name === "string" && Array.isArray(c.steps) ? [{ name: clip(c.name, 64), steps: c.steps.filter(Number.isSafeInteger).slice(0, 12), found: c.found === true }] : [])) : [],
      aiTrigger: n.aiTrigger === true,
      unread: n.unread === true,
      description: typeof n.meta?.description === "string" ? clip(n.meta.description, 120) : null,
    });
  }
  nodes.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const edges = [];
  for (const e of Array.isArray(m.edges) ? m.edges : []) {
    if (!e || typeof e !== "object") continue;
    if (typeof e.from !== "string" || typeof e.to !== "string") continue;
    if (!GRAPH_SLICE_KINDS.includes(e.kind)) continue; // an unknown kind is never drawn, per contract
    edges.push({
      from: e.from,
      to: e.to,
      kind: e.kind,
      count: intOr(e.count, null),
      strong: e.strong === true,
      eligible: e.eligible === true,
      label: typeof e.label === "string" ? e.label : null,
      // Observed-edge recency (issue #175), the node-side lastEndedAt sanitizer: "chained 3 times,
      // last 2d ago" and "chained 3 times, months back" are different topologies to a reader.
      lastEndedAt: typeof e.lastEndedAt === "string" || Number.isFinite(e.lastEndedAt) ? e.lastEndedAt : null,
    });
  }
  edges.sort((a, b) => cmpStr(a.kind, b.kind) || cmpStr(a.from, b.from) || cmpStr(a.to, b.to) || cmpStr(a.label ?? "", b.label ?? "") || (a.count ?? -1) - (b.count ?? -1) || (a.strong ? 1 : 0) - (b.strong ? 1 : 0));

  const flags = [];
  for (const f of Array.isArray(m.flags) ? m.flags : []) {
    if (!f || typeof f !== "object" || typeof f.nodeId !== "string" || typeof f.flag !== "string") continue;
    flags.push({ nodeId: f.nodeId, flag: f.flag, detail: typeof f.detail === "string" ? clip(f.detail, 160) : null });
  }
  flags.sort((a, b) => cmpStr(a.nodeId, b.nodeId) || cmpStr(a.flag, b.flag) || cmpStr(a.detail ?? "", b.detail ?? ""));

  return { ok, folders, nodes, edges, flags, caps, meta };
}

/** A trigger node's match facts (issue #1359) through the allowlist: lists of at most 8 strings of 64, a phrase, a number, a watch's id. */
function matchOf(m) {
  if (m === null || typeof m !== "object" || Array.isArray(m)) return {};
  const out = {};
  for (const key of ["any", "all", "none", "action"]) {
    if (!Array.isArray(m[key])) continue;
    const list = m[key].filter((x) => typeof x === "string").slice(0, 8).map((x) => clip(x, 64));
    if (list.length > 0) out[key] = list;
  }
  if (typeof m.phrase === "string") out.phrase = clip(m.phrase, 64);
  if (Number.isSafeInteger(m.number) && m.number > 0) out.number = m.number;
  if (typeof m.id === "string") out.id = clip(m.id, 64);
  return out;
}
