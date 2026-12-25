/**
 * The class of what pays for a random pool's drawn model, as its choice, a checkpoint and a parked session store it: null for a
 * pickup that asked nobody, `api` an API key, `subscription` a login's plan, and `credit` the credit that comes with that plan (issue
 * #1606, `REQ-PLAN-CREDIT`). The first three are as old as the stores. The fourth is written only by a container that may have started on
 * the credit: a build before it finds a class it does not know, and refuses to go on, rather than run on the plan or on an API key.
 *
 * To the draw itself a credit is its login: the same login, the same sign-in, the same binding. So everything that compares classes
 * compares `classOf`, and which of the two pays is the job's own (`payerOf`, job-logins.mjs). It imports nothing.
 */
export const STORED_BILLING = Object.freeze([null, "api", "subscription", "credit"]);
export const classOf = (billing) => (billing === "credit" ? "subscription" : billing);
export const storedBilling = (billing, payer) => (billing === "subscription" && payer === "credit" ? "credit" : billing);
/** A class with the binding it needs: a login's digest, and none for an API key. */
export const billingValid = (billing, binding) => STORED_BILLING.includes(billing) && (classOf(billing) === "subscription" ? typeof binding === "string" && /^[a-f0-9]{64}$/.test(binding) : binding === null);
