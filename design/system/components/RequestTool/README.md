How an agent writes a request (#1232): the fields `request_approval` and `await_human_input` gain, the bounds and refusals, and where each part goes.

**Built:** by #1238: the runner judges a call (`image/runner/src/request-fields.mjs`, over the shared contract `worker/src/request-contract.mjs`), and the worker scrubs the fields and keeps them in the request's private state. The cards that draw them are #1239's. Decided on #1232, 5 Dec.

**How a person uses it.** It is the contract a flow or skill author reads. **What the agent sends** is one call with every field. **What it gets back** lists each bound and the sentence the agent reads when it breaks one. **Where each part goes** says which reader sees which part.

**Panels.** `p-tool-call`, `p-tool-desc`, `p-tool-back`, `p-tool-where`.

**The server provides.** Nothing new on a page: the runner validates the call, the worker scrubs and keeps the fields in the request's private state.

**Why it works this way.**
- The summary now explains the request on its own, and each choice says what it does: the person reads both on the card (decided 5 Dec).
- Every field is optional, so a flow that sends none parks as today, and an older runner's request draws today's card.
- A call that breaks a bound is refused whole, with every broken bound named (fail loudly), and the run can call again; a field dropped silently would hide part of what the agent meant.
- The fields live in private state bound to the request, never in the run record, which holds no free text by construction (INT-RUN-HISTORY-FILE-CONTRACT).
- An approval's own choices stay Approve and Decline, with the host's authority. An extra choice resumes with that choice and no authority, as a question does (REQ-APPROVAL-GATES).

**Fixture note.** The call and the refusal sentences are sample data.
