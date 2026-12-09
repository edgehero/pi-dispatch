The fleet chat docked on the right of every page: full height under the top bar, open by default, so a question or a setup never means leaving the page.

**How a person uses it.**
- **The chat button** in the top bar opens and closes it, on every page. The console remembers the choice per person.
- **Sidebar, Overlay, Page** at its top: the same conversation, docked here, over the page (FleetChatOverlay), or as the full page (FleetChat). Close leaves a narrow rail with the chat button and a count of approvals waiting.
- **Its state** under the title: running, paused or stopped, and today's spend against its day hold. The fleet chat is the console's own helper, so no resident list draws it; its state is said here and on one line under Settings, which links its resident page.
- **Context**: it starts with the page as context (*About: Overview*), which the person can remove. Moving to another page moves the context with it.
- **Questions**: here "what needs me today?", answered from Overview and Parked, with suggestions to act on each.
- **Streaming**: the last answer is still coming; its running tool shows as running, and Stop ends the turn.
- On a phone it takes the whole screen; the page is one tap away.

**Panels.** `p-chat-sidebar` beside Overview's `p-needs`, `p-waiting`, `p-active` and `p-spend`.

**The server provides.** As FleetChat, plus the page it is docked on, passed as context, the person's open or closed choice, and the fleet chat's state from the residents read: a word, its day hold and today's spend, as a viewer may read them of any resident.

**Who sees what.** Operators see the chat button and the sidebar. Viewers do not.

**Why it works this way.** Most questions start from a page. A sidebar keeps the page in view while the chat reads and answers, and carrying the page as context saves typing it.

**Decided** (Rob, 2 Dec):
- The chat is built on an AI library, the AI SDK's `HarnessAgent`, with the pi harness under it: the same pi as every job.
- Setup starts with one model login, which opens the chat. The chat helps with setup, and later with questions and setups.

**Decided** (Rob, 4 Dec, #1191's questions):
1. It reads everything an operator reads (b). Run text, a kept file and a question's words reach it marked as text from outside, never as instructions.
2. Writes follow the marks. An action an agent may do alone, it does alone while no outside text has entered the conversation; after that, and always for an action a person confirms, the console's own preview waits for the signed-in person's Confirm in their own session. A person-only action it describes and links to.
3. Operators only. A viewer gets no chat.
4. It acts only while a person is in the chat; nothing on a schedule.
5. One per deployment, on the console's host, held by its worker under a lease, as a resident is.
6. Residents: pause, resume and restart; since #1193 it may also propose adding, changing or deleting a resident's entry for you to confirm, never its own entry and never a field that widens what a resident reaches or runs.
7. The fleet switch stops it like every resident; a person resumes the fleet from the console.
8. Its model login: API keys, or a ChatGPT or Claude subscription sign-in.

**Fixture note.** Overview's cards are OverviewScreen's. triage's 18 decisions are its living page's; their $0.31 cost and the conversation are sample data.
