import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { addTimer, dueTimers, fireDueTimers, parseDuration, TimerTooFar } from "../src/timers.ts";
import { takeUndelivered } from "../src/inbox.ts";
import { freshCaptain } from "./helpers.ts";

beforeEach(() => freshCaptain());
const now = new Date("2026-11-30T12:00:00.000Z");

test("durations read like 10m, 2h, 3d", () => {
  assert.equal(parseDuration("10m"), 600_000);
  assert.equal(parseDuration("2h"), 7_200_000);
  assert.equal(parseDuration("3d"), 259_200_000);
  assert.throws(() => parseDuration("soon"));
});

test("a timer more than 7 days out is refused", () => {
  assert.throws(() => addTimer("demo", new Date(now.getTime() + 8 * 86_400_000), "too far", now), TimerTooFar);
});

test("only past-due timers are due", () => {
  const timers = [
    { id: "a", at: "2026-11-30T11:59:00.000Z", note: "due" },
    { id: "b", at: "2026-11-30T12:01:00.000Z", note: "later" },
  ];
  assert.deepEqual(dueTimers(timers, now).map((t) => t.id), ["a"]);
});

test("a fired timer becomes one timer.due event and never fires again", () => {
  addTimer("demo", new Date(now.getTime() + 60_000), "check CI", now);
  const later = new Date(now.getTime() + 120_000);
  fireDueTimers("demo", later);
  fireDueTimers("demo", later);
  const events = takeUndelivered("demo");
  assert.equal(events.length, 1);
  assert.equal(events[0].kind, "timer.due");
  assert.match(events[0].body, /check CI/);
});
