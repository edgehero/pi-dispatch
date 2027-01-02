/**
 * What the goals' two pages read beside the goals themselves (issue #1674; `data.goals` is the pages' shared read, pages.mjs): what happened, one goal in full, its parts' weeks, and
 * for an operator's load alone the titles of the tasks the page names. A title is a stranger's text, so no load made for a viewer, an agent or the Assistant holds one.
 */
import { goalsPiRefs } from "./panels/goals-pi.mjs";
import { PROGRESS_WEEKS, progressShown } from "../progress-view.mjs";
import { STORY_SHOWN } from "./goals-draw.mjs";
import { wordsLoad } from "./project-pages-load.mjs";

const TITLES_MAX = 200;
const projectsOf = (snapshot) => (Array.isArray(snapshot?.projects?.projects) ? snapshot.projects.projects : []);

async function titlesRead(deps, { data, who, askedOr }, refs) {
  if (!wordsLoad(who) || typeof deps.fleet?.workTitles !== "function") return;
  const items = [...new Set(refs)].slice(0, TITLES_MAX);
  if (items.length === 0) return;
  const got = await askedOr(() => deps.fleet.workTitles(items), { unreachable: true });
  // Kept by the reference as the page has it: the titles' own keys are in small letters.
  const by = new Map(Object.entries(got?.titles ?? {}).map(([ref, title]) => [ref.toLowerCase(), title]));
  data.goalTitles = Object.fromEntries(items.map((ref) => [ref, by.get(ref.toLowerCase())]).filter(([, title]) => typeof title === "string"));
}

export async function loadGoalsPage(deps, { data, query, who, askedOr }) {
  if (typeof deps.goals?.news !== "function") return;
  if (who?.role === "operator" && typeof deps.goalsDrafts?.page === "function") {
    data.goalsPi = { ...await askedOr(() => deps.goalsDrafts.page(), { unreadable: "timeout" }), terms: deps.goalsDrafts.terms() };
    // What pi did by then stands in the goals beside it too: the page stops drawing itself anew once the look is over.
    data.goals = await askedOr(() => deps.goals.shown({ operator: true }), { unreadable: "timeout" });
  }
  // Issue #1912: what a person's session proposed: a session's words for a person on the page alone, never the Assistant's.
  if (who?.role === "operator" && who.chat !== true && typeof deps.goalsAsked?.page === "function") data.goalsAsked = await askedOr(() => deps.goalsAsked.page(), { unreadable: "timeout" });
  data.goalNews = await askedOr(() => deps.goals.news({ operator: wordsLoad(who) }), { unreadable: "timeout" });
  const events = data.goalNews?.events ?? [];
  await titlesRead(deps, { data, who, askedOr }, [...(data.goals?.goals ?? []).flatMap((g) => g.holds.map((h) => h.ref)), ...goalsPiRefs(data.goalsPi), ...(data.goals?.free ?? []).filter((t) => t.two !== undefined).slice(0, 3).map((t) => t.ref), ...events.slice(0, query.all === true || query.news !== undefined ? TITLES_MAX : STORY_SHOWN * 4).map((e) => e.ref).filter((ref) => ref !== undefined)]);
}

export async function loadGoalPage(deps, { data, query, who, now, askedOr }) {
  const goal = (data.goals?.goals ?? []).find((g) => g.id === query.id);
  if (goal === undefined) return;
  const operator = wordsLoad(who);
  const parts = async () => {
    const mine = projectsOf(data.snapshot).filter((p) => goal.parts.some((x) => x.project === p.id));
    if (!operator || mine.length === 0 || typeof deps.projectProgress?.read !== "function") return;
    data.goalParts = Object.fromEntries(await Promise.all(mine.map(async (project) => [project.id, progressShown(await askedOr(() => deps.projectProgress.read(project, { count: PROGRESS_WEEKS, full: false }), null), { operator, project })])));
  };
  [data.goalDetail, data.goalStory] = await Promise.all([askedOr(() => deps.goals.detail(goal.id), { unreadable: "timeout" }), askedOr(() => deps.goals.story(goal.id, { operator }), { unreadable: "timeout" }), parts()]);
  const events = data.goalStory?.events ?? [];
  const free = query.form === "task" ? [...(data.goals.free ?? []).map((t) => t.ref), ...goal.tasks.map((t) => t.ref)] : [];
  await titlesRead(deps, { data, who, askedOr }, [...(data.goalDetail?.needs ?? []).flatMap((t) => [t.ref, ...t.after.slice(0, 1)]), ...goal.later, ...goal.holds.map((h) => h.ref), ...events.slice(0, query.all === true ? TITLES_MAX : STORY_SHOWN).map((e) => e.ref).filter((ref) => ref !== undefined), ...free]);
}
