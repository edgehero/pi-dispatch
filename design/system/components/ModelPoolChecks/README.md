Models tells you, before a run draws it, that a random pool's candidate cannot run. Today the first sign is a real job that draws it and ends after one call (#1106: an OpenRouter workspace budget was spent).

**How a person uses it.**
- **The banner** names a candidate that cannot run, the rows whose runs would draw it (each a link to its trigger), and until when.
- **Random model pools.** One line per candidate under each pool, with how it was checked and when. The lines are as on ModelsScreen's Random model pools, with the check added.
- **Two checks:**
  - *Free.* Where the provider answers a key read without a model call. OpenRouter's `GET /api/v1/key` names the budget that applies to the key (its own or the workspace's), with limit, spend, what is left and the reset. Doctor makes it on every run, so it costs nothing.
  - *Paid.* For any other candidate: one call of at most 16 output tokens per candidate, started by a person from Check row N or with `pi-dispatch doctor --check-pools --cap-usd <amount>`, behind a paid preview. It runs where the row's jobs run (its run.worker, else whichever host picks it up) and reaches the model the way such a job does: the job image, its egress, and the key resolved as a job resolves it. A candidate a current free read already speaks for is left out. The preview names each call's most possible cost: the runner bounds even a short call by its 8,192-token allowance, so a dear model needs a few cents. A blank cap is the least that admits every candidate.
- **Doctor** writes the same lines: a failing `models.key-read` for a key whose candidates cannot run, with the fix, and one line naming the candidates no free read speaks for, with the command that checks them.
- **How a check line reads.** Nine states, one line each: can run, little room (less than one job cap left), budget spent, key refused, answered, call failed, not checked, key from run.secrets, and an old result.

**Panels.** `p-model-problems`, `p-model-pools`, `p-model-pool-check`, `p-model-pool-doctor`, `p-model-pool-states`.

**The server provides.**
- Per pool candidate: its provider, where its key comes from (the worker's own environment or a run.secrets name; never a value).
- The latest free read: limit, spend, left and reset, with the host and time it was read.
- The latest paid check: outcome, the worker's reason when it failed, its cost, host and time.
- Doctor's model pool checks per host.
- For a paid check: the candidates it would call with each one's bound, those left out and why, the per-call cap, the windows it holds against, where it runs and a 5-minute ticket.

**Who sees what.** Viewers and agents read every line. Only an operator on a writable console sees Check row N and the preview. Starting a paid check is a person's action: an agent token can read the lines but cannot start one.

**Why it works this way.**
- A check informs and changes nothing. The pool is the reviewed triggers file; the fix is the person's.
- The paid check resolves keys as a job does, so a pass means a job's call would pass, and a key that only a job can resolve is still checked.
- Since #1106 a spending-limit refusal during a job cools the model down and the pool skips it. This card is about knowing earlier, not about the job's outcome.

**Decided (2026-12-04).**
- A check never takes a candidate out of the pool, and a failed call writes no cooldown.
- Doctor makes the free read directly, on every run, with the worker's own keys; a run.secrets key needs the paid check.
- The paid check is a console action and a doctor flag, `pi-dispatch doctor --check-pools --cap-usd <cap>`, one call per candidate.
- A candidate a current free read speaks for is left out of the paid check.
- Little room is less than the job cap a run of that trigger holds.
- Built by #1108: the cap is each candidate's own bound, not a flat $0.05; the check runs where the row's jobs run, not on a host the person picks; the doctor and paid-check card is the console's slot preview and doctor's own output.

**Fixture note.** Rows 3 and 6, their pools, the keys, the budget amounts and reset, the check times and costs, and the derived doctor id `models.15` are sample data. The $0.05152 bound is claude-opus-5-5's at the pinned pi's rates, and $0.06 the cap a blank field gives it. Row 3's pool is as on ModelsScreen. mini1's doctor version is as on Fleet.
