import assert from "node:assert/strict";
import { test } from "node:test";
import { postSetupLogin } from "../src/console/setup-login-api.mjs";

// Issue #1193 (#1226's read): the browser sign-in writes the auth store, so its audit row comes first and a sign-in that
// cannot be audited never starts, as every console write.
function ctxWith({ appendThrows = false } = {}) {
  const order = [];
  const answers = [];
  const ctx = {
    body: { connection: "claude-main" },
    session: { name: "ops" },
    actor: () => ({ name: "ops", role: "operator", session: "s1" }),
    deps: {
      audit: { append: (row) => { if (appendThrows) throw Object.assign(new Error("disk"), { code: "EIO" }); order.push(["audit", row.kind, row.target, row.outcome, row.action]); } },
      setupLogins: { start: ({ person, connection }) => (order.push(["start", person, connection]), { id: "l1", connection }) },
    },
    json: (status, body) => (answers.push([status, body]), undefined),
  };
  return { ctx, order, answers };
}

test("a browser sign-in is audited before it starts, and does not start when the audit cannot be written", async () => {
  const ok = ctxWith();
  await postSetupLogin(ok.ctx);
  assert.deepEqual(ok.order[0], ["audit", "subscription-login", "claude-main", "ok", "write"], "the row first");
  assert.deepEqual(ok.order[1], ["start", "ops", "claude-main"]);
  assert.deepEqual(ok.answers, [[200, { id: "l1", connection: "claude-main" }]]);
  const broken = ctxWith({ appendThrows: true });
  await postSetupLogin(broken.ctx);
  assert.equal(broken.order.some(([what]) => what === "start"), false, "never started");
  assert.equal(broken.answers[0][0], 503);
  assert.match(broken.answers[0][1].error, /audit log could not be written/);
});
