import { test } from "node:test";
import assert from "node:assert/strict";
import { pickProject, repoFromRemote } from "../src/commands/new.ts";

test("owner/repo is read from https and ssh GitHub remotes", () => {
  assert.equal(repoFromRemote("https://github.com/nikhil008-git/cli-harness.git"), "nikhil008-git/cli-harness");
  assert.equal(repoFromRemote("https://github.com/nikhil008-git/cli-harness"), "nikhil008-git/cli-harness");
  assert.equal(repoFromRemote("git@github.com:owner/my.app.git\n"), "owner/my.app");
  assert.equal(repoFromRemote("https://gitlab.com/owner/app.git"), null);
});

test("the Paradev project is matched by folder first, then by repo name", () => {
  const projects = [
    { id: "p1", name: "cli-harness", repoPath: "/Users/n/projects/other-clone" },
    { id: "p2", name: "renamed", repoPath: "/Users/n/projects/cli-harness" },
  ];
  assert.equal(pickProject(projects, "/Users/n/projects/cli-harness", "cli-harness")?.id, "p2");
  assert.equal(pickProject(projects, "/elsewhere", "cli-harness")?.id, "p1");
  assert.equal(pickProject(projects, "/elsewhere", "nothing"), null);
});
