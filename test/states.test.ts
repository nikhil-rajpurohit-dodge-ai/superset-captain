import { test } from "node:test";
import assert from "node:assert/strict";
import { diffWorkers } from "../src/states.ts";
import type { Report } from "../src/types.ts";
import { worker } from "./helpers.ts";

const now = new Date("2026-11-30T12:00:00.000Z");
const report = (state: Report["state"], extra: Partial<Report> = {}): Report => ({
  worker: "w1", state, summary: "did it", pr: 4, head: "sha1", checks: "ok", needs: "none", lesson: "none", ...extra,
});

test("a worker finishing with a final report raises one worker.report and goes idle", () => {
  const result = diffWorkers([worker()], { "t-1": "idle" }, { w1: report("final") }, now);
  assert.equal(result.events.length, 1);
  assert.equal(result.events[0].kind, "worker.report");
  assert.equal(result.updates[0].status, "idle");
  assert.equal(result.updates[0].pr, 4);
  assert.deepEqual(result.nudges, []);
});

test("needs_you in a report sets the Needs you flag", () => {
  const result = diffWorkers([worker()], { "t-1": "idle" }, { w1: report("needs_you", { needs: "pick A or B" }) }, now);
  assert.equal(result.updates[0].needsYou, true);
  assert.equal(result.events[0].kind, "worker.report");
});

test("a report that says working leaves the worker waiting on its PR", () => {
  const result = diffWorkers([worker()], { "t-1": "idle" }, { w1: report("working") }, now);
  assert.equal(result.updates[0].status, "waiting");
  assert.equal(result.updates[0].waitingOn, "#4 checks and review");
});

test("idle without a report is nudged once, then raised as stuck", () => {
  const first = diffWorkers([worker()], { "t-1": "idle" }, { w1: null }, now);
  assert.deepEqual(first.nudges, ["w1"]);
  assert.equal(first.events.length, 0);
  const nudged = { ...first.updates[0], status: "working" as const };
  const second = diffWorkers([nudged], { "t-1": "idle" }, { w1: null }, now);
  assert.deepEqual(second.nudges, []);
  assert.equal(second.events[0].kind, "worker.stuck");
});

test("a vanished terminal raises worker.dead once and marks the worker failed", () => {
  const first = diffWorkers([worker()], { "t-1": "gone" }, {}, now);
  assert.equal(first.events[0].kind, "worker.dead");
  assert.equal(first.updates[0].status, "failed");
  assert.equal(diffWorkers(first.updates, { "t-1": "gone" }, {}, now).events.length, 0);
});

test("an agent waiting on input raises worker.blocked", () => {
  const result = diffWorkers([worker()], { "t-1": "blocked" }, { w1: null }, now);
  assert.equal(result.events[0].kind, "worker.blocked");
  assert.equal(result.updates[0].needsYou, true);
});

test("archived workers are ignored", () => {
  const result = diffWorkers([worker({ archived: true })], { "t-1": "gone" }, {}, now);
  assert.equal(result.events.length, 0);
});

test("a whole turn finished between two polls is still noticed through its new report", () => {
  const waiting = worker({ status: "waiting", waitingOn: "#4 checks and review", lastReport: report("working") });
  const result = diffWorkers([waiting], { "t-1": "idle" }, { w1: report("final", { summary: "fixed review" }) }, now);
  assert.equal(result.events.length, 1);
  assert.equal(result.events[0].kind, "worker.report");
  assert.equal(result.updates[0].status, "idle");
});

test("an idle worker showing the same report again raises nothing", () => {
  const idle = worker({ status: "idle", lastReport: report("final") });
  assert.equal(diffWorkers([idle], { "t-1": "idle" }, { w1: report("final") }, now).events.length, 0);
});

test("a turn that has looked 'working' for 2 hours raises one stuck event for that turn", () => {
  const started = worker({ status: "idle" });
  const first = diffWorkers([started], { "t-1": "working" }, {}, now).updates[0];
  assert.equal(first.workingSince, now.toISOString());

  const hourLater = new Date(now.getTime() + 60 * 60_000);
  assert.equal(diffWorkers([first], { "t-1": "working" }, {}, hourLater).events.length, 0);

  const twoHoursLater = new Date(now.getTime() + 121 * 60_000);
  const stuck = diffWorkers([first], { "t-1": "working" }, {}, twoHoursLater).events;
  assert.equal(stuck.length, 1);
  assert.equal(stuck[0].kind, "worker.stuck");
  assert.equal(stuck[0].head, now.toISOString());
});

test("the same summary moving from working to needs_you is a new event", () => {
  const w = worker({ status: "working", lastReport: report("working", { summary: "same" }) });
  const first = diffWorkers([w], { "t-1": "idle" }, { w1: report("working", { summary: "same" }) }, now).events;
  const second = diffWorkers([w], { "t-1": "idle" }, { w1: report("needs_you", { summary: "same" }) }, now).events;
  assert.notEqual(first[0]?.head, second[0]?.head);
});
