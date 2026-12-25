/**
 * A view the Assistant proposed, as its answer carries it (issue #1328, the WorkAssistantChanges card's `p-wac-view`): the conversation as
 * `/chat` draws it, with the console's own card in the place its script fills, drawn by `drawProposedView` over the Views page's reads.
 */
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { drawProposedView, proposedViewAsk } from "../../src/console/chat-proposed-view.mjs";
import { PAGES } from "../../src/console/pages.mjs";
import { CHAT_DRAW } from "./chat-goldens.mjs";
import { BROKEN, PROPOSAL, VIEWS, viewsDeps } from "./project-views-page-goldens.mjs";

/** The Assistant's own proposal among the project's: it asks through the chat. */
export const CHAT_PROPOSAL = Object.freeze({ ...PROPOSAL, by: { kind: "chat" }, at: new Date(NOW - 60_000).toISOString() });
export const CHAT_VIEWS = Object.freeze({ ...VIEWS, proposals: [CHAT_PROPOSAL, ...VIEWS.proposals.filter((p) => p.key !== PROPOSAL.key)] });

/** The card's markup for what a conversation names. */
export const chatViewCard = async ({ views = CHAT_VIEWS, ask = {}, projects = ["web"], readOnly = false, ...rest } = {}) =>
  drawProposedView({ now: () => NOW, env: {}, ...(await viewsDeps({ views, ...rest })) }, proposedViewAsk({ project: "web", view: CHAT_PROPOSAL.id, digest: CHAT_PROPOSAL.digest, ...ask }), { pages: PAGES, projects, readOnly });

const PLACE = /(<div class="as-card" data-chat-view="[^"]*"[^>]*>)[^]*?<\/div><div class="as-card__a">[^]*?<\/div><\/div>/;
const draw = (opts = {}) => async () => {
  const page = String(await CHAT_DRAW["chat-view-link.operator"]({ readOnly: opts.readOnly === true }));
  if (!PLACE.test(page)) throw new Error("the conversation has no place for a proposed view");
  const card = await chatViewCard(opts);
  return page.replace(PLACE, (_, open) => `${open}${card}</div>`);
};
export const CHAT_VIEW_DRAW = Object.freeze({
  "chat-view.operator": draw(),
  "chat-view-replaces.operator": draw({ views: { ...CHAT_VIEWS, views: [...CHAT_VIEWS.views, { ...CHAT_PROPOSAL, key: undefined, by: { kind: "person", name: "sam" }, digest: "f".repeat(16) }] } }),
  "chat-view-adopted.operator": draw({ views: { ...CHAT_VIEWS, proposals: [], views: [...CHAT_VIEWS.views, { ...CHAT_PROPOSAL, adoptedBy: { kind: "person", name: "sam" } }] } }),
  "chat-view-later.operator": draw({ ask: { digest: "e".repeat(16) } }),
  "chat-view-gone.operator": draw({ views: { ...CHAT_VIEWS, proposals: [] } }),
  "chat-view-broken.operator": draw({ views: { ...CHAT_VIEWS, proposals: [{ ...BROKEN, id: CHAT_PROPOSAL.id, key: "b".repeat(16), digest: CHAT_PROPOSAL.digest, by: { kind: "chat" } }] } }),
  "chat-view-unread.operator": draw({ views: null }),
  "chat-view-read-only.operator": draw({ readOnly: true }),
});
export const CHAT_VIEW_STATES = Object.freeze(Object.keys(CHAT_VIEW_DRAW));
