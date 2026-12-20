import assert from "node:assert/strict";
import worker from "../src/worker.mjs";

const health = await worker.fetch(new Request("https://relay.test/api/health"), {});
assert.equal(health.status, 200);
assert.equal((await health.json()).configured, false);

const tooShort = await worker.fetch(new Request("https://relay.test/api/audit", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ text: "太短" })
}), { AI_API_KEY: "secret" });
assert.equal(tooShort.status, 400);

let seenAuthorization = "";
let seenBody = null;
globalThis.fetch = async (url, options) => {
  seenAuthorization = options.headers.authorization;
  seenBody = JSON.parse(options.body);
  return new Response(JSON.stringify({ choices: [{ message: { content: "{\"items\":[{\"type\":\"evidence_missing\",\"severity\":2,\"quote\":\"因此结论成立\",\"title\":\"缺少证据\"}]}" } }] }), { status: 200, headers: { "content-type": "application/json" } });
};
const validText = "这是一个用于测试的论文段落，作者认为现有材料足以支持结论，因此结论成立。".repeat(3);
const ok = await worker.fetch(new Request("https://relay.test/api/audit", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ text: validText })
}), { AI_API_KEY: "secret-test-key", AI_MODEL: "test-model" });
assert.equal(ok.status, 200);
const payload = await ok.json();
assert.equal(payload.mode, "live");
assert.equal(payload.items.length, 1);
assert.equal(seenAuthorization, "Bearer secret-test-key");
assert.equal(seenBody.model, "test-model");
assert.equal(seenBody.response_format.type, "json_object");

globalThis.fetch = async () => new Response("{}", { status: 429 });
const limited = await worker.fetch(new Request("https://relay.test/api/audit", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: validText })
}), { AI_API_KEY: "secret" });
assert.equal(limited.status, 429);
assert.equal((await limited.json()).code, "UPSTREAM_RATE_LIMITED");

console.log("worker tests passed: health, validation, hidden key, structured response, rate limit mapping");
