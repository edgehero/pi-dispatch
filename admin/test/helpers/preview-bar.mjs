/**
 * A preview's bar for a test that is about what happens around it (issue #1706): its words are made of the title and the
 * button's label, where the console's own come from `preview-ask.mjs`. `ask` gives them whole where a test needs that.
 */
import { previewBarHtml } from "../../src/console/confirm-view.mjs";

export const askLike = ({ title, confirmLabel = "Confirm", ...ask }) => ({ title: `${title}?`, about: null, lines: [{ icon: "rerun", words: "There is an Undo", small: "" }], go: confirmLabel, change: null, ...ask });
export const barLike = ({ confirmLabel, ask = null, ...bar }) => previewBarHtml({ ask: ask ?? askLike({ title: bar.title, confirmLabel }), ...bar });
