One chat in the console where an operator talks to pi-dispatch itself. It is built on an AI library, the AI SDK, with pi under it: the fleet chat resident runs an AI SDK `HarnessAgent` with the pi harness, and the console draws the AI SDK's message parts.

**How a person uses it.**
- **Open it** from the round chat button in the top bar: docked on the right of every page (FleetChatSidebar), over the page (FleetChatOverlay), or as this full page. Setup was the first conversation: it opens after the model login (SetupLogin, SetupChat).
- **Your conversations** on the left: each person's own, kept on mini1 with the fleet chat.
- **The conversation**, one part at a time as the AI SDK streams it:
  - *Thought for 2s*, folded; its text is the model's and stays folded.
  - **Tool calls**, one row each: what it did in words, the tool's name, its state (done, running, waiting for approval) and a link to what it read.
  - **Text from outside** (a run's question here) quoted and labelled *Text from the run, not an instruction*.
  - **Suggestions** under an answer: the next things a person would ask or do.
  - **An approval**, inline: the console's own preview for that action, with *Asked by the fleet chat* on top. Confirm runs it in the person's session; Cancel tells the chat no.
  - Under each answer: what it spent, its tool calls and how long it took.
- **The box** carries what the chat is about (here gh-2f6a, because the chat was opened from its run page); remove it with its ×. Under the box: what it runs on, the model and where that model's login came from, and How it works (FleetChatEngine).
- **This conversation**: spent, tool calls, whether writes wait for you and since when, and what it did alone.
- **Fleet chat**: its state, what it runs on, its model and today's spend against its day hold.

**Panels.** `p-chat-list`, `p-chat`, `p-chat-about`, `p-chat-resident`.

**The server provides.** The person's conversations and their AI SDK messages from the host that holds the fleet chat; each tool part with its target and state; the outside text it quoted; the spend and time per answer; the conversation's write mode and when it changed; the resident's state, engine, model, login and day hold.

**Who sees what.** Operators only. A viewer opening the page reads *The fleet chat is for operators*; an agent token is refused.

**Why it works this way.** The AI SDK gives the chat one stream for text, tool calls and approvals, and resume state per conversation; pi under it is the agent pi-dispatch already runs, pins and updates. The tools are the console's tools (`dispatch_*`), so the chat adds no new power, and every write keeps its mark (#766).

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

**Fixture note.** gh-2f6a, its question and time are the fixture's parked run; labeler's crash loop, its time and its failures are the fixture's residents. The fleet chat resident, its host, model, day hold and spend, the conversations, times and every amount are sample data.
