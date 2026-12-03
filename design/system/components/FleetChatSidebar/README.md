The fleet chat docked on the right of every page: full height under the top bar, open by default, so a question or a setup never means leaving the page.

**How a person uses it.**
- **The chat button** in the top bar opens and closes it, on every page. The console remembers the choice per person.
- **Sidebar, Overlay, Page** at its top: the same conversation, docked here, over the page (FleetChatOverlay), or as the full page (FleetChat). Close leaves a narrow rail with the chat button and a count of approvals waiting.
- **Context**: it starts with the page as context (*About: Overview*), which the person can remove. Moving to another page moves the context with it.
- **Questions**: here "what needs me today?", answered from Overview and Parked, with suggestions to act on each.
- **Streaming**: the last answer is still coming; its running tool shows as running, and Stop ends the turn.
- On a phone it takes the whole screen; the page is one tap away.

**Panels.** `p-chat-sidebar` beside Overview's `p-needs`, `p-waiting`, `p-active` and `p-spend`.

**The server provides.** As FleetChat, plus the page it is docked on, passed as context, and the person's open or closed choice.

**Who sees what.** Operators see the chat button and the sidebar. Viewers do not.

**Why it works this way.** Most questions start from a page. A sidebar keeps the page in view while the chat reads and answers, and carrying the page as context saves typing it.

**Decided** (Rob, 2 Dec):
- The chat is built on an AI library, the AI SDK's `HarnessAgent`, with the pi harness under it: the same pi as every job.
- Setup starts with one model login, which opens the chat. The chat helps with setup, and later with questions and setups.

**Assumed until decided** (#1191's questions):
1. It reads everything an operator reads (suggestion b). Once run text, a kept file or a question's words enter a conversation, every write in that conversation needs a person's confirm.
2. Operators only. A viewer gets no chat.
3. It acts only while a person is in the chat; nothing on a schedule.
4. One per deployment, held by one worker under a lease, as a resident is.
5. Residents: pause, resume and restart only. No resident entry is added or changed.
6. The fleet switch stops it like every resident; a person resumes the fleet from the console.

**Fixture note.** Overview's cards are OverviewScreen's. triage's 18 decisions are its living page's; their $0.31 cost and the conversation are sample data.
