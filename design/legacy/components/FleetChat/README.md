One chat in the console where an operator talks to pi-dispatch itself. It is built on an AI library, the AI SDK, with pi under it: the fleet chat resident runs an AI SDK `HarnessAgent` with the pi harness, and the console draws the AI SDK's message parts.

**How a person uses it.**
- **Open it** from the round chat button in the top bar: docked on the right of every page (FleetChatSidebar), over the page (FleetChatOverlay), or as this full page. Setup was the first conversation: it opens after the model login (SetupLogin, SetupChat).
- **Your conversations** on the left: each person's own, kept on mini1 with the fleet chat.
- **The conversation**, one part at a time as the AI SDK streams it:
  - *Thought for 2s*, folded; its text is the model's and stays folded.
  - **Tool calls**, one row each: what it did in words, the tool's name, its state (done, running, waiting for approval) and a link to what it read.
  - **Text from outside**: a tool row whose answer held a run's text (the question here) carries the mark *Text from the run, not an instruction*. That text is data for the model to read; the chat never draws it as its own words, and never as markdown.
  - **Its answers** in a small, safe markdown subset: bold, bullet and numbered lists, inline code, code blocks, and links to the console's own pages. Anything else shows as written.
  - **Suggestions** under an answer: the next things a person would ask or do.
  - **An approval**, inline: the console's own preview for that action, with *Asked by the fleet chat* on top. Confirm runs it in the person's session; Cancel tells the chat no.
  - Under each answer: what it spent, its tool calls and how long it took.
- **The box** carries what the chat is about (here gh-2f6a, because the chat was opened from its run page); remove it with its ×. Under the box: what it runs on, the model and where that model's login came from, and How it works (FleetChatEngine).
- **This conversation**: spent, tool calls, whether writes wait for you and since when, and what it did alone.
- **Fleet chat**: its state, what it runs on, its model and today's spend against its day hold.

**Panels.** `p-chat-list`, `p-chat`, `p-chat-about`, `p-chat-resident`.

**The server provides.** The person's conversations and their AI SDK messages from the host that holds the fleet chat; each tool part with its target and state, and whether its answer held outside text; the spend and time per answer; the conversation's write mode and when it changed; the resident's state, engine, model, login and day hold.

**Who sees what.** Operators only. A viewer opening the page reads *The fleet chat is for operators*; an agent token is refused.

**Why it works this way.** The AI SDK gives the chat one stream for text, tool calls and approvals, and resume state per conversation; pi under it is the agent pi-dispatch already runs, pins and updates. The tools are the console's tools (`dispatch_*`), so the chat adds no new power, and every write keeps its mark (#766).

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

**Fixture note.** gh-2f6a, its question and time are the fixture's parked run; labeler's crash loop, its time and its failures are the fixture's residents. The fleet chat resident, its host, model, day hold and spend, the conversations, times and every amount are sample data.
