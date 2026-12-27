import { test } from "node:test";
import assert from "node:assert/strict";
import { readStatus, stkPush } from "../src/lib/leetec.js";

const want = { amount: 50, reference: "BIOMEDS-abc123" };
test("LeeTec: unlocks only on SUCCESS with the right amount and reference", () => {
  assert.equal(readStatus({ data: { status: "SUCCESS", amount: 50, receipt: "R1" } }, want).status, "completed");
  assert.equal(readStatus({ transaction: { status: "SUCCESS", amount: "50" } }, want).status, "completed");
  assert.equal(readStatus({ status: "SUCCESS", amount: 1 }, want).status, "pending");
  assert.equal(readStatus({ status: "SUCCESS" }, want).status, "pending");
  assert.equal(readStatus({ status: "SUCCESS", amount: 50, accountReference: "OTHER" }, want).status, "pending");
  assert.equal(readStatus({ status: "PENDING", amount: 50 }, want).status, "pending");
  assert.equal(readStatus({ success: true }, want).status, "pending");
  assert.equal(readStatus({ status: "FAILED" }, want).status, "failed");
});
test("LeeTec: request matches the documented fields", async () => {
  let seen;
  globalThis.fetch = async (url, init) => { seen = { url, init }; return new Response("{}", { status: 200 }); };
  await stkPush({ LEETEC_API_KEY: "k" }, { phone: "254700000000", amount: 50, reference: "r", requestId: "q" });
  assert.equal(seen.url, "https://leetec.online/api/v1/stkpush");
  assert.equal(seen.init.headers.Authorization, "Bearer k");
  assert.deepEqual(JSON.parse(seen.init.body), { phoneNumber: "254700000000", amount: 50, accountReference: "r", requestId: "q" });
});
