The fleet chat over the page: larger, the page dimmed beneath it, for a longer conversation such as a setup.

**How a person uses it.**
- **Overlay** in the chat's mode switch, or a long answer's "open larger". Close or Escape returns to the sidebar.
- **Its state** under the title, as in the sidebar: running here, with today's spend against its day hold.
- **A setup in the chat**: "add a nightly check that acme/web's docs still match the code".
  - The chat finds the flow, then **asks** when it should run, as buttons (`dispatch_ask_choice`); the person's answer shows under them.
  - **The approval**: the triggers file diff and the console's own preview for `trigger-add`, with *Asked by the fleet chat* on top. Add the trigger writes it in the person's session; Cancel tells the chat no.
- On a phone the overlay takes the whole screen.

**Panels.** `p-chat-overlay` over Overview.

**The server provides.** As FleetChat, plus the diff and the 5-minute ticket for the proposed write.

**Who sees what.** Operators only.

**Why it works this way.** A setup asks a few questions and ends in a diff; it needs more room than a sidebar, but not a new page. The page stays beneath, so the person sees where the change lands.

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

**Fixture note.** Trigger 8, the docs-check flow, its time and its cost are sample data; acme/web is the fixture's.
