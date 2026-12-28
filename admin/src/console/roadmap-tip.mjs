/**
 * What pi suggests on a project's Roadmap (issue #1674, the WorkRoadmapCalm card): of the moves its last update asks a person for, the one that helps the goals most, with what it does
 * to each. A sum over the forecasts the roadmap holds, as every preview's (`goal-moves.mjs`); no model is asked and nothing is written.
 *
 * One that a member of the council flagged is never suggested, and where nobody can say which was flagged, none is. A move that helps no goal is none pi suggests: it stands in what
 * waits for a person, with the others.
 */
import { planRequestApply } from "@edgehero/pi-dispatch/roadmap-person";
import { councilFlagged } from "../council-view.mjs";
import { shortRef } from "../words.mjs";
import { moveEffects } from "./goal-moves.mjs";

/** The most requests worked out for one page. */
export const TIPS_WEIGHED = 5;

/** `{ request, ref, from, to, over, effects }` (`request` its number as its actions take it, `over` how many Now then holds past `nowLimit`), or null. `moved` the goals service's. */
export async function roadmapTip({ project, read, councils = null, flagged = 0, moved, nowLimit = null }) {
  const requests = Array.isArray(read?.proposal?.requests) ? read.proposal.requests : [];
  if (typeof moved !== "function" || !read?.current || read.current.corrupt || (flagged > 0 && !Array.isArray(councils?.rows))) return null;
  let best = null, weighed = 0;
  for (const [index, request] of requests.entries()) {
    if (weighed === TIPS_WEIGHED) break;
    if (typeof request?.ref !== "string" || councilFlagged(councils?.rows?.[index] ?? null)) continue;
    const planned = planRequestApply({ project, current: read.current, proposal: read.proposal, index, facts: read.facts, pins: read.pins });
    if (planned.refusal || planned.goals !== undefined) continue;
    weighed += 1;
    const got = await moved({ project, planned: planned.roadmap, moves: [planned.change], current: read.current.roadmap, kept: true });
    if (got.unreadable) return null;
    const effects = moveEffects(got, { refs: [request.ref], operator: true, short: shortRef });
    const gain = effects.reduce((a, e) => a + (e.tone === "ok" ? 1 : e.tone === "failed" ? -1 : 0), 0);
    if (gain <= 0 || (best !== null && gain <= best.gain)) continue;
    const now = planned.roadmap.lanes.now.length;
    best = { gain, request: index + 1, ref: request.ref, from: planned.change.from, to: planned.change.to, over: planned.change.to === "now" && Number.isSafeInteger(nowLimit) && now > nowLimit ? now : null, effects };
  }
  if (best === null) return null;
  const { gain: _, ...tip } = best;
  return tip;
}
