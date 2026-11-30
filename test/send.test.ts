import { test } from "node:test";
import assert from "node:assert/strict";
import { deliver, formatFromCaptain, formatPeerMessage, checkNotSelf, SelfSend } from "../src/send.ts";
import { freshCaptain } from "./helpers.ts";

const target = { hostId: "h", workspaceId: "w", terminalId: "t" };

function recorder(waitResult: { state: string } | null = { state: "idle" }) {
  const calls: string[] = [];
  return {
    calls,
    deps: {
      agentsWait: async () => { calls.push("wait"); return waitResult; },
      terminalsSend: async (input: { text?: string; keys?: string }) => {
        calls.push(input.keys ? `keys:${input.keys}` : `text:${input.text}`);
      },
    },
  };
}

test("formatFromCaptain prefixes the sender", () => {
  assert.equal(formatFromCaptain("a", "hi"), "[From Captain a] hi");
});

test("queue waits for the agent to be idle before typing", async () => {
  const { calls, deps } = recorder();
  assert.equal(await deliver(target, "hello", "queue", deps), "sent");
  assert.deepEqual(calls, ["wait", "text:hello"]);
});

test("queue that never sees idle does not type into a busy agent", async () => {
  const { calls, deps } = recorder(null);
  assert.equal(await deliver(target, "hello", "queue", deps), "pending");
  assert.deepEqual(calls, ["wait"]);
});

test("steer types straight away", async () => {
  const { calls, deps } = recorder();
  await deliver(target, "hello", "steer", deps);
  assert.deepEqual(calls, ["text:hello"]);
});

test("interrupt sends escape first", async () => {
  const { calls, deps } = recorder();
  await deliver(target, "stop", "interrupt", deps);
  assert.deepEqual(calls, ["keys:esc", "text:stop"]);
});

test("a captain cannot message its own terminal", () => {
  const captain = freshCaptain();
  assert.throws(() => checkNotSelf(captain, captain.terminalId), SelfSend);
  assert.doesNotThrow(() => checkNotSelf(captain, "someone-else"));
});

test("a peer message tells the receiving Captain exactly how to answer", () => {
  assert.equal(
    formatPeerMessage("harness", "demo", "CI landed"),
    '[From Captain harness] CI landed (to answer: captain send demo --to captain:harness "<reply>")',
  );
});
