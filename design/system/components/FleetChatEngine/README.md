How the fleet chat is built: an AI library on top, the pi harness underneath, and the console's tools and marks in between.

**How a person uses it.**
- **How the chat is built**, five layers, top to bottom:
  1. *Your browser*: the chat panel and page read the AI SDK UI message stream and draw its parts with the console's own components.
  2. *The console*: `POST /api/chat` signs the person in, checks the role, keeps each conversation's resume state, and turns an approval into the console's own preview and ticket.
  3. *The fleet chat resident*: an AI SDK `HarnessAgent` with `@ai-sdk/harness-pi`. Its tools are the console's tools, each with approval set from its mark; its skills are setup, starters, triggers and why a run failed; its model login is the one made at setup.
  4. *pi*: `pi-coding-agent` 1.7.0, the same pi as every job, with `permissionMode` `allow-reads`.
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

**Assumed until decided** (#1191's questions):
1. It reads everything an operator reads (suggestion b). Once run text, a kept file or a question's words enter a conversation, every write in that conversation needs a person's confirm.
2. Operators only. A viewer gets no chat.
3. It acts only while a person is in the chat; nothing on a schedule.
4. One per deployment, held by one worker under a lease, as a resident is.
5. Residents: pause, resume and restart only. No resident entry is added or changed.
6. The fleet switch stops it like every resident; a person resumes the fleet from the console.

**Fixture note.** The versions are the current npm releases on 2 Dec 2026; the harness packages are experimental. The tool list is an example, not the whole set.
