The Assistant's own page: the conversation full width, its other ways to open, its states, and its rules.

**Built by #1364.** The page is `/chat`, where the fleet chat's page was. It replaced FleetChat, FleetChatOverlay, FleetChatStates and FleetChatEngine. What machines read keeps its name: the address, the `fleet-chat` role, `console: true`.

**How a person uses it.**
- **Ask pi** in the sidebar opens it beside the page, ⌘K over the page; Sidebar, Overlay and Page switch it. It is the same conversation in each.
- **Under an answer** stands one line: what it read, its cost, its time. The line opens to the tool calls and the thought.
- **This conversation** says what it spent and whether its changes wait for you, and since when.
- **Closed**, a small button keeps the count of changes that wait for you.
- **Its rules** are at the foot of the page, and a viewer reads them too.

**Panels.** `p-wap-list`, `p-wap-chat`, `p-wap-about`, `p-wap-state`, `p-wap-overlay`, `p-wap-rail`, `p-wap-setting`, `p-wap-states`, `p-wap-never`, `p-wap-who`, `p-wap-on`, `p-wap-built`.

**The server provides.** The person's conversations and their messages; for each answer its tool calls, its cost from the runner's meter and its time; the Assistant's state, model, sign-in and day hold; the pinned versions.

**Why it works this way.** Most questions are asked beside a page, so the panel comes first and this page is for a longer talk. The rules stand here once, not in the panel.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
