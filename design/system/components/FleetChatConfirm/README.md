What the fleet chat may do alone, what waits for a person, and what only a person may do: the console's marks (#766), and since #1292 an answer drafted as a card.

**How a person uses it.**
- **The approval, in the chat.** The same paid preview as Resume on labeler's own page, inline in the conversation, with one line on top: asked by the fleet chat, for your message at 15:35. Confirm resumes labeler; Cancel sends nothing. The ticket is the person's, in their session; the fleet chat never holds it.
- **What the audit keeps.** Every write names both: the person and the fleet chat. A write the person confirmed is theirs, asked through the fleet chat; one the chat did alone is the fleet chat's, with the message that asked for it. An answer confirmed on its card reads "through the fleet chat" under the person's name.
- **An answer, on its card** (#1292, the owner's decision of 7 Dec 2026). The fleet chat drafts an answer to a parked question, or a decision on an approval, as a card; nothing is sent until the person confirms it.
  - *A choice question*: what it answers (the run, its item and the question's cue, linked), the choice with its label, and why; a question with choices takes one of them and nothing else.
  - *A written answer*: the text whole, with its line breaks, quoted as it will be sent.
  - *Sent*: the card says it was confirmed and sent as the person's answer, through the fleet chat, and its note stays in the conversation.
  - *Changed*: a preview asked with another answer than the card's, or for another question, is refused, and nothing was previewed.
- **Each write follows its mark.**
  - *An agent may do it alone* (`resident-pause`): the chat does it and says so, while no outside text has entered the conversation.
  - *A person confirms* (`resident-resume`): the console's own preview inline, confirmed in the person's own session.
  - *A person confirms, on its card* (`parked-answer`): it drafts the answer as a card; nothing is sent until the person confirms the console's preview in their session.
  - *A person only* (`list-add`): it describes it and links Projects, Lists; it sends nothing.
- After outside text enters a conversation, the first kind waits for a confirm too.

**Panels.** `p-chat-confirm`, `p-chat-audit`, `p-chat-answer`, `p-chat-marks`.

**The server provides.** Each action's mark from the action policy, the preview and its 5-minute ticket for the signed-in person, and audit rows with the person and the fleet chat.

**Who sees what.** Operators only.

**Why it works this way.** A model's context can hold text from anyone who can open an issue. The marks already say what an agent may do; the outside-text rule closes the one gap a chat adds, a write asked for by text the person never read.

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

**Fixture note.** labeler's pause, entry digest, forge profile and crash loop are the fixture's, and so is gh-2f6a on acme/api#131. The 15:36, 15:37 and 15:40 audit rows, pausing triage, the answers, their reasons and triage's question are sample data.
