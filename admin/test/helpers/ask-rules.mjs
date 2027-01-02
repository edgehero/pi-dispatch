/**
 * What the words of every preview are held to (issue #1706, the WorkConfirmCalm card): a question with nothing cut, at
 * most four lines whose last says whether there is an Undo, and a button that says no more than the question does, but
 * for the most it may pay. `faults` answers what is wrong, in words; none is an empty list.
 */
import assert from "node:assert/strict";
import { ACTIONS, metaOf, plannedAsk } from "../../src/console/actions.mjs";
import { ASK_LIMITS } from "../../src/console/preview-ask.mjs";
import { ICON_NAMES } from "../../src/console/pulse-icons.mjs";

/**
 * The actions whose previews `console-actions.test.mjs` never draws, each held to the same rules (`heldAsk`) by the test
 * that previews it: the goals' own, the machines' and the councils'.
 */
export const HELD_ELSEWHERE = Object.freeze({
  "goals-actions.valkey.test.mjs": ["goals-organise", "goals-organise-stop", "goals-keep", "goals-leave", "goals-undo", "goals-may", "goals-propose", "goal-make", "goal-change", "goal-help", "goal-reached", "goal-end", "goal-task", "goal-unmake", "goal-place"],
  "machine-actions.test.mjs": ["host-agent-try", "host-bundle-try", "host-endpoint-set", "host-global-read", "host-global-write", "host-image-pull", "host-jobs-move", "host-log-read", "host-metrics-timer", "host-name", "host-proxy-reload", "host-proxy-rules", "host-rename", "host-retire", "host-retire-gone", "host-settings-read", "host-updates-look", "host-venue-check", "fleet-upgrade-start", "fleet-upgrade-stop", "fleet-upgrade-go-on"],
  "disk-actions.test.mjs": ["fleet-upgrade-back"],
  "council-plans.test.mjs": ["council-mandate", "council-notes"],
  "console-preview-ask.test.mjs": ["fleet-upgrade-end", "fleet-upgrade-rerun", "host-auth-unlink", "valkey-listen"],
  "network-wired.test.mjs": ["todo-site", "todo-look"],
});

/** Words that carry nothing: a button says "Cancel it" of a question about one run, and "Yes" answers any question (the WorkTodo card). */
const SMALL = /^(yes|it|its|the|this|these|them|that|a|is|there|here|now)$/;
const wordsOf = (text) => text.toLowerCase().replace(/, (up to|at least).*$/, "").match(/[\p{L}\p{N}$.@/-]+/gu) ?? [];

/** The first word of the button the question does not say, in the question's own order, or null. A plural is its singular. */
export function unsaidWord(ask) {
  const question = wordsOf(ask.title);
  let from = 0;
  for (const word of wordsOf(ask.go).filter((w) => !SMALL.test(w))) {
    const at = question.findIndex((w, i) => i >= from && (w === word || w === `${word}s` || `${w}s` === word));
    if (at < 0) return word;
    from = at + 1;
  }
  return null;
}

/** The previews whose card draws more than four lines (issue #1745): a To do that a person says no to ends, and more hangs on it. */
export const ROOMS = Object.freeze({ "todo-site": 7, "todo-report": 5, "project-any-site": 7 });

/** A button its card words by itself: what it allows is the question's own subject (the WorkTodoCalm card). */
const CARD_BUTTON = /^Allow it, and let \S+ go on(?:,|$)/;

export function faults(ask, { undoable, lines = ASK_LIMITS.lines }) {
  const said = [ask.title, ask.go, ...(ask.change ?? []), ...ask.lines.flatMap((l) => [l.words, l.small])];
  const last = ask.lines.at(-1);
  return [
    !/[^?]\?$/.test(ask.title) || ask.title.length > ASK_LIMITS.question + 1 ? "the title is no question that fits" : null,
    ask.title.includes("…?") ? "its question is cut" : null,
    ask.go.length > ASK_LIMITS.button ? "its button is too long" : null,
    unsaidWord(ask) === null || CARD_BUTTON.test(ask.go) ? null : `its button says "${unsaidWord(ask)}", which its question does not`,
    ask.lines.length < 2 || ask.lines.length > lines ? `it has ${ask.lines.length} lines` : null,
    /^(There is an Undo|No Undo|Undo |Withdraw |You can take (?:it|each) back$|Take it back undoes )/.test(last?.words ?? "") ? null : "its last line says nothing of an Undo",
    /^(?:There is an Undo|Undo |Withdraw |You can take )/.test(last?.words ?? "") && !undoable ? "it promises an Undo there is none of" : null,
    /^No Undo$/.test(last?.words ?? "") && undoable ? "it says No Undo where there is one" : null,
    said.some((t) => /undefined|\bnull\b|NaN|\[object|&(?:[a-z]+|#\d+);/.test(t)) ? "a hole or markup in its words" : null,
    ask.lines.some((l) => !ICON_NAMES.includes(l.icon)) ? "an icon the console has not" : null,
    ask.lines.some((l) => l.words === "") ? "an empty line" : null,
  ].filter(Boolean);
}

/** A planner's own answer, held to the rules as the bar would say it; `held` counts the action. */
export function heldAsk(name, out, body = {}, held = new Set()) {
  const action = ACTIONS.find((a) => a.name === name);
  const meta = metaOf(action, out, body);
  const ask = plannedAsk(action, out, body, { meta });
  assert.deepEqual(faults(ask, { undoable: meta.undoable }), [], `${name}: ${JSON.stringify(ask)}`);
  held.add(name);
  return ask;
}

/** An action whose every preview a test makes is held to them. */
export const holding = (action, held) => ({ ...action, async preview(body, ctx) { const out = await action.preview(body, ctx); if (Array.isArray(out.summary)) heldAsk(action.name, out, body, held); return out; } });
