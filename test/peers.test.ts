import { test } from "node:test";
import assert from "node:assert/strict";
import { findCaptains } from "../src/commands/peers.ts";
import type { Workspace } from "../src/superset.ts";

const ws = (name: string, tags: string[]): Workspace => ({ id: name, name, branch: "", tags, worktreePath: null, projectName: null });

test("a Captain workspace with its tag is a peer; crew workspaces are not", () => {
  const peers = findCaptains({
    vm: [ws("Captain: demo", ["captain-demo"]), ws("crew: health", ["captain-demo"])],
    mac: [ws("Captain: web", ["captain-web"]), ws("Captain: fake", [])],
  });
  assert.deepEqual(peers.map((p) => `${p.name}@${p.host}`).sort(), ["demo@vm", "web@mac"]);
});
