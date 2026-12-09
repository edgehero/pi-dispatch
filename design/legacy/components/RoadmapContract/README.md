How a roadmap flow works (#1254): the snapshot it reads, the plan it writes, the bounds and refusals, the outcomes, and the pinned issue it mirrors to.

**Proposed by #1254.** Nothing on this card is built yet; the owner questions on #1254 decide what is.

**How a person uses it.** It is the contract a flow author reads, as `INT-PRIORITIES-PLAN-CONTRACT` is for the portfolio manager. **What the flow reads**: `/job/roadmap.json`, whose only text is the person's goals and decision notes; each item carries its facts, the forge's dependency links (`blockedBy`, `blocks`) and how long similar runs took. **What the flow writes**: `/outbox/roadmap.json`, the lanes as refs, a reason per ref, a forecast per ref for the timeline, dependencies it proposes, the basis, and an optional goals proposal. **Bounds and refusals** and **What an update can record** list every rule and outcome word. **On the forge**: the pinned issue the flow keeps.

**Panels.** `p-rc-snapshot`, `p-rc-plan`, `p-rc-rules`, `p-rc-outcomes`, `p-rc-mirror`.

**Why it works this way.**
- One judge, shared by the worker and the console, as `parsePlan` is: a plan breaking a bound applies nothing and its refusal names the field and rule.
- `basis` makes a plan written while a person changed the roadmap refuse as stale, never overwrite the person.
- Unknown keys are refused: a misspelled lane would otherwise read as empty and drop items.

**Fixture note.** The snapshot, the plan and the refusal sentences are sample data.
