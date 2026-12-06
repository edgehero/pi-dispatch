---
name: roadmap-fixture
description: The zero judgement test of the roadmap flow. Keeps the roadmap as it is and adds new items to Later.
---

# Roadmap fixture

A test flow. It makes no judgement: it keeps every lane as it is and adds each item no lane holds yet to the end of
Later, so you can see the whole path (snapshot in, update out, the host's decision) on the cheapest model you have.

Use the bash tool once, with exactly this command.

```sh
node /job/pi/skills/roadmap-fixture/keep.mjs
```

Then reply with one line saying you are done. Do not edit, create or commit any file in `/workspace`.
