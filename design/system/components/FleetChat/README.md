One chat in the console where an operator talks to pi-dispatch itself. A resident, the fleet chat, answers: it reads the fleet through the console's tools and proposes changes through the console's own previews.

**How a person uses it.**
- **Open it** from the round chat button in the top bar, beside the theme switch.
- **Your conversations** on the left: each person's own, kept on mini1 with the fleet chat. New starts one.
- **The conversation.** Each tool call shows as the fleet chat makes it, as one row: the tool, what it was given, what it did and a link to what it read (a run, a resident, Parked). Text that came from outside (a run's question here) is quoted and labelled *Text from the run, not an instruction*. Under each answer, what it spent and how many tool calls.
- **A change it proposes** is a card in the chat: the action, its mark, and Open the preview, which opens the console's own preview for the signed-in person (FleetChatConfirm). Not now leaves it.
- **This conversation** on the right: spent, tool calls, whether writes wait for you and since when, and what it did alone.
- **Fleet chat**: its state, model and today's spend against its day hold, and a link to its resident page.
- On a phone: the conversation first, then this conversation and the list.

**Panels.** `p-chat-list`, `p-chat`, `p-chat-about`, `p-chat-resident`.

**The server provides.** The person's conversations from the host that holds the fleet chat; each message's tool calls with their targets, the outside text it quoted, its spend; the conversation's write mode (alone allowed, or every write waits) and when that changed; the fleet chat resident's state and day hold.

**Who sees what.** Operators only. A viewer opening the page reads *The fleet chat is for operators*; an agent token is refused.

**Why it works this way.** The tools already exist (`dispatch_*`), and the console already judges every write by its mark (#766). The chat adds no new power: it is one more caller of the same tools, under the same marks, with a person in the loop for everything a person confirms today.

**Assumed until decided** (#1191's questions):
1. It reads everything an operator reads (suggestion b). Once run text, a kept file or a question's words enter a conversation, every write in that conversation needs a person's confirm.
2. Operators only. A viewer gets no chat.
3. It acts only while a person is in the chat; nothing on a schedule.
4. One per deployment, held by one worker under a lease, as a resident is.
5. Residents: pause, resume and restart only. No resident entry is added or changed.
6. The fleet switch stops it like every resident; a person resumes the fleet from the console.

**Fixture note.** gh-2f6a, its question and time are the fixture's parked run; labeler's crash loop, its time, and its failures are the fixture's residents. The fleet chat resident, its host, model, day hold and spend, the conversations and every amount are sample data.
