/** What a task with no title is called on its line. */
export const GOAL_UNTITLED = "No title yet";
/**
 * What the goal's form says of its tasks as they stand (issue #1707, the WorkGoalTasksCalm card): each line's place, the order as it follows from what needs what, and the steps of what
 * happens. One function for the page the server draws and for the browser script, which holds its text (script.mjs), so what a person reads never differs between the two. It uses nothing
 * from outside itself and only what every browser has.
 *
 * `s` is what does not change while a person writes: `{ room, now, limit, today, drive, labels, review, merge, most }`, `room` the places left in Now, `now` how many it holds, `labels` the
 * automation's, `most` the most one task may cost in micros where drive starts it: each left out where there is none. `tasks` is `[{ title, repo, needs, days, use }]`,
 * `needs` numbers from 1, `days` only where pi's draft gave them, and `use` the issue that takes its place, by its short name (issue #1698), else "". `by` is a day, YYYY-MM-DD, or "".
 *
 * `order` is null where there is nothing to draw: with fewer than two titles. `late` only where every task has its days, since a sum with a hole says nothing.
 */
export function goalSaid(s, tasks, by) {
  var n = tasks.length;
  var one = n === 1;
  function list(ns) { return ns.length < 2 ? ns.join("") : ns.slice(0, -1).join(", ") + " and " + ns[ns.length - 1]; }
  var into = { now: [], next: [] };
  var rows = tasks.map(function (t, i) {
    var lane = i < s.room ? "now" : "next";
    into[lane].push(i + 1);
    return { lane: lane === "now" ? "Now" : "Next", small: (t.use ? "goes to " + t.use : t.repo) + (t.needs.length === 0 ? "" : ", after " + list(t.needs)) };
  });
  // How many stand in line before each: a task that needs others stands one after the last of them.
  var depth = [];
  tasks.forEach(function (t) { depth.push(t.needs.reduce(function (d, k) { return Math.max(d, (depth[k - 1] || 0) + 1); }, 0)); });
  var columns = [];
  depth.forEach(function (d, i) { (columns[d] = columns[d] || []).push({ n: i + 1, title: tasks[i].title.trim() || "Task " + (i + 1) }); });
  var end = null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(by)) {
    var left = Math.round((Date.parse(by) - Date.parse(s.today)) / 86400000);
    var days = function (d) { return d === 1 ? "1 day" : d + " days"; };
    var ends = [];
    var known = tasks.every(function (t, i) { ends.push((t.days || 0) + t.needs.reduce(function (d, k) { return Math.max(d, ends[k - 1] || 0); }, 0)); return t.days > 0; });
    var over = left - Math.max.apply(null, ends.concat(0));
    end = { day: new Date(by).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: by.slice(0, 4) === s.today.slice(0, 4) || left >= 0 && left < 300 ? undefined : "numeric", timeZone: "UTC" }), late: left < 0 || (known && over < 0), say: left < 0 ? days(-left) + " ago" : !known ? (left === 0 ? "today" : days(left) + " from now") : over < 0 ? days(-over) + " late" : over === 0 ? "just in time" : days(over) + " left over" };
  }
  var by_ = {}, where = [];
  var used = tasks.filter(function (t) { return t.use; }), made = n - used.length;
  tasks.forEach(function (t) { if (t.use) return; if (!by_[t.repo]) { by_[t.repo] = 0; where.push(t.repo); } by_[t.repo] += 1; });
  var goes = used.length === 0 ? "" : used.length === 1 ? (one ? "it" : "1") + " goes to " + used[0].use : used.length + " go to issues you have";
  var steps = [made === 0
    ? { kind: "issue", title: "No new issue opens", small: goes }
    : { kind: "issue", title: made === 1 ? "1 issue opens" : made + " issues open", small: (where.length === 1 ? "in " + where[0] : where.map(function (r) { return by_[r] + " in " + r; }).join(", ")) + (goes === "" ? "" : ", " + goes) }];
  steps.push(into.now.length === 0
    ? { kind: "queue", title: one ? "It goes into Next" : "All go into Next", small: "Now is full: it holds " + s.now + " of its " + s.limit }
    : { kind: "queue", title: one ? "It goes into Now" : list(into.now) + (into.now.length === 1 ? " goes" : " go") + " into Now", small: into.next.length > 0 ? list(into.next) + (into.next.length === 1 ? " follows by itself" : " follow by themselves") : s.now === undefined ? "how full it is is not known" : "which then holds " + (s.now + n) + " of its " + s.limit });
  if (!s.labels) steps.push({ kind: "eye", title: "Nothing starts", small: "no automation here starts on a label" });
  else if (s.drive) steps.push({ kind: "bolt", title: into.now.length === 0 ? "pi starts each once it is in Now" : one ? "pi starts it" : "pi starts " + list(into.now), small: "by itself, " + (!s.most ? "with no limit in dollars" : "up to $" + (s.most * n / 1e6).toFixed(2) + (one ? "" : " in all")) });
  else steps.push({ kind: "you", title: one ? "You start it" : "You start each one", small: "with Start it, on its page" });
  if (s.labels) steps.push({ kind: "eye", title: (s.review ? "A review, then " : "A pull request, then ") + (s.merge === "gate" || s.merge === "job" ? "pi may merge it" : "your merge"), small: null });
  return {
    rows: rows, steps: steps,
    order: tasks.filter(function (t) { return t.title.trim() !== ""; }).length < 2 ? null : { columns: columns, end: end },
    count: n + " of 8 at most", texts: one ? "Read its text" : "Read all " + n + " texts",
    create: (made === 0 ? "Use " + (one ? "1 issue" : n + " issues") : "Create " + (made === 1 ? "1 issue" : made + " issues") + (used.length === 0 ? "" : ", use " + used.length)) + (s.drive ? " and start" : ""),
  };
}
