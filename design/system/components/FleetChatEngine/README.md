How the fleet chat is built: an AI library on top, the pi harness underneath, and the console's tools and marks in between.

**How a person uses it.**
- **How the chat is built**, five layers, top to bottom:
  1. *Your browser*: the chat panel and page read the AI SDK UI message stream and draw its parts with the console's own components.
  2. *The console*: `POST /api/chat` signs the person in, checks the role, keeps each conversation's resume state, and turns an approval into the console's own preview and ticket.
  3. *The fleet chat resident*: an AI SDK `HarnessAgent` with `@ai-sdk/harness-pi`. Its tools are the console's tools, each with approval set from its mark; its skills are setup, starters, triggers and why a run failed; its model login is its entry's keys or a subscription sign-in.
  4. *pi*: `pi-coding-agent` 1.8.0, the same pi as every job, with `permissionMode` `allow-reads`.
  5. *Its sandbox*: a pi-dispatch sandbox as pi's files and shell, holding the docs and skills read-only, with no secret and no network but the model's.
- **Why this way**: the AI SDK on top, pi underneath, and the login first.
- **Its tools**: each with what it does and its approval: none for a read, you confirm, you answer (buttons or a form in the chat), or a person only (not a tool).
- **Pinned versions**: `ai`, `@ai-sdk/harness`, `@ai-sdk/harness-pi`, and pi as the job image.
- **The library, checked** (2 Dec 2026): the AI SDK harness with pi, used; pi's own `pi-client` as the fallback; `pi-web-ui`, not used (behind pi, no harness); the AI SDK's React parts, not needed.

**Panels.** `p-chat-engine`, `p-chat-engine-why`, `p-chat-engine-versions`, `p-chat-engine-libs`, `p-chat-engine-tools`.

**The server provides.** The resident's engine, model login and pinned versions, and each tool with its mark.

**Who sees what.** Operators and viewers read how it is built; only operators chat.

**Why it works this way.** pi runs in the resident's own process and uses the sandbox as its files and shell, so pi's bash and file tools never touch the host. The console's tools run in the resident with an agent token, so the console's marks decide every write. A question to the person is a tool too, since the pi harness gives no structured output.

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

**Fixture note.** The versions are the current npm releases on 2 Dec 2026; the harness packages are experimental. The tool list is an example, not the whole set.
