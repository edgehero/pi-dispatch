/**
 * The council the samples have. Apart from the pages over it (council-settings-goldens.mjs), which write files and so take in `node:test`: a script that is no test
 * draws pages with this one, and a line of the test runner's on its output is read as its answer (`console-width-check.mjs --check-pin`).
 */
import { parseCouncilSettings } from "@edgehero/pi-dispatch/council-settings";

export const COUNCIL_FIXTURE = Object.freeze({
  mode: "shadow",
  members: [
    { role: "risk", model: "anthropic/claude-opus-5-5", looksFor: "what could go wrong, and what cannot be undone" },
    { role: "maintainer", model: "openai/gpt-5.2", looksFor: "what the repository and earlier answers already decide" },
    { role: "cost", model: "anthropic/claude-haiku-5-5", looksFor: "what each choice spends" },
  ],
  rounds: 2, maxCostUsd: "0.80", dayUsd: "3.00", maxMinutes: 5,
  mandate: { classes: ["convention", "how-to", "decided", "scope"], gates: ["budget-raise"] },
  notes: "Keep API behaviour stable and documented. Ask me about anything customers pay for. A raise under $5 is fine when tests are the reason.",
  decisionModel: "openrouter/typesafe/jev-1.13",
});
export const councilOf = (over = {}) => parseCouncilSettings({ ...COUNCIL_FIXTURE, ...over }, "council", "fixture");
