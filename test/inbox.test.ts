import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { appendEvent, takeUndelivered } from "../src/inbox.ts";
import { freshCaptain } from "./helpers.ts";

beforeEach(() => freshCaptain());

const event = { kind: "worker.report", ref: "w1", head: "abc", to: "captain", body: "done" };

test("the same kind, ref and head is delivered once", () => {
  assert.equal(appendEvent("demo", event), true);
  assert.equal(appendEvent("demo", event), false);
  assert.equal(appendEvent("demo", { ...event, head: "def" }), true);
});

test("takeUndelivered hands each event over exactly once", () => {
  appendEvent("demo", event);
  const first = takeUndelivered("demo");
  assert.equal(first.length, 1);
  assert.equal(first[0].key, "worker.report|w1|abc");
  assert.deepEqual(takeUndelivered("demo"), []);
});

test("restart does not re-emit delivered events", async () => {
  appendEvent("demo", event);
  takeUndelivered("demo");
  const fresh = await import(`../src/inbox.ts?restart=${Date.now()}`);
  assert.deepEqual(fresh.takeUndelivered("demo"), []);
  assert.equal(fresh.appendEvent("demo", event), false);
});
