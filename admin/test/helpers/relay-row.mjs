/** One machine's model relay as its registry row says it (issue #1311), for every page that draws a machine. */
export const relayRow = (over = {}) => ({ setting: "auto", state: "up", mode: "count", runs: 12, due: true, jobs: 0, release: "5.9.0", apart: null, main: "anthropic", providers: { anthropic: "relay", groq: "not-served" }, ...over });
