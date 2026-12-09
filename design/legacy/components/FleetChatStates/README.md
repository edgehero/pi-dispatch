The fleet chat as a resident with the console side, its states, what it never does, and who may chat.

**How a person uses it.**
- **As a resident.** Its chip as on its resident page (no resident list draws it: Overview, Automation and Projects leave it out), then one line each: what it runs on (an AI SDK `HarnessAgent` with the pi harness), the console side (its entry's model keys or a subscription sign-in, and a console token the worker makes at each start, keeps outside the container and withdraws before each stop), what it never holds, its models and day hold, what it reaches, who holds it, and where conversations are kept.
- **Fleet paused.** The banner the chat page shows when the fleet switch stopped it.
- **What it never does**, one line each.
- **Who may chat**: operators; viewers get no chat; an agent token is refused.
- **How the fleet chat reads**: running, fleet paused, day hold spent, stopped, starting, entry refused, no model login yet, and a login that expired.

**Panels.** `p-chat-as-resident`, `p-chat-paused`, `p-chat-never`, `p-chat-who`, `p-chat-states`.

**The server provides.** The resident's entry and status as for any resident, plus its side and whether its console token is current; the fleet switch; the loader's refusal for an entry that pairs the console side with a forge token.

**Why it works this way.** A resident holds one kind of credential. The console side is a third kind, so the fleet chat never holds a forge token or a key that jobs use, and the loader refuses an entry that tries.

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

**Fixture note.** fleet-chat, mini1, its model, day hold, spend, uptime and beat are sample data.
