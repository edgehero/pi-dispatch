What the fleet chat may do alone, what waits for a person, and what only a person may do: the console's marks (#766), unchanged.

**How a person uses it.**
- **The approval, in the chat.** The same paid preview as Resume on labeler's own page, inline in the conversation, with one line on top: asked by the fleet chat, for your message at 15:35. Confirm resumes labeler; Cancel sends nothing. The ticket is the person's, in their session; the fleet chat never holds it.
- **What the audit keeps.** Every write names both: the person and the fleet chat. A write the person confirmed is theirs, asked through the fleet chat; one the chat did alone is the fleet chat's, with the message that asked for it.
- **Each write follows its mark.**
  - *An agent may do it alone* (`resident-pause`): the chat does it and says so, while no outside text has entered the conversation.
  - *A person confirms* (`resident-resume`): the preview inline, as an AI SDK approval.
  - *A person only* (`parked-answer`): it describes the question and links to Parked; it sends nothing.
- After outside text enters a conversation, the first kind waits for a confirm too.

**Panels.** `p-chat-confirm`, `p-chat-audit`, `p-chat-marks`.

**The server provides.** Each action's mark from the action policy, the preview and its 5-minute ticket for the signed-in person, and audit rows with the person and the fleet chat.

**Who sees what.** Operators only.

**Why it works this way.** A model's context can hold text from anyone who can open an issue. The marks already say what an agent may do; the outside-text rule closes the one gap a chat adds, a write asked for by text the person never read.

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

**Fixture note.** labeler's pause, entry digest, forge profile and crash loop are the fixture's. The 15:36 and 15:40 audit rows and pausing triage are sample data.
