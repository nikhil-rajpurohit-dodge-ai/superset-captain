import { test } from "node:test";
import assert from "node:assert/strict";
import { toPrState } from "../src/github.ts";

test("gh pr view JSON becomes PrState with check runs, status contexts and bots told apart", () => {
  const state = toPrState({
    number: 4, headRefOid: "abc", state: "OPEN", mergeable: "MERGEABLE", isDraft: true,
    statusCheckRollup: [
      { __typename: "CheckRun", name: "typecheck", status: "COMPLETED", conclusion: "FAILURE" },
      { __typename: "CheckRun", name: "test", status: "IN_PROGRESS", conclusion: "" },
      { __typename: "StatusContext", context: "vercel", state: "SUCCESS" },
    ],
    reviews: [{ author: { login: "greptile-apps" }, authorAssociation: "NONE", state: "COMMENTED", submittedAt: "2026-11-30T11:00:00Z", body: "x" }],
    comments: [{ author: { login: "nikhil008-git" }, authorAssociation: "OWNER", createdAt: "2026-11-30T11:05:00Z", body: "y" }],
    commits: [{ committedDate: "2026-11-30T10:00:00Z" }, { committedDate: "2026-11-30T10:30:00Z" }],
  });
  assert.deepEqual(state.checks, [
    { name: "typecheck", status: "completed", conclusion: "failure" },
    { name: "test", status: "pending", conclusion: null },
    { name: "vercel", status: "completed", conclusion: "success" },
  ]);
  assert.equal(state.reviews[0].isBot, true);
  assert.equal(state.comments[0].isBot, false);
  assert.equal(state.lastPushAt, "2026-11-30T10:30:00Z");
  assert.equal(state.isDraft, true);
});

test("only owners, members and collaborators count as trusted feedback", () => {
  const state = toPrState({
    number: 1, headRefOid: "a", state: "OPEN", mergeable: "MERGEABLE", isDraft: false, statusCheckRollup: [], reviews: [], commits: [],
    comments: ["OWNER", "MEMBER", "COLLABORATOR", "CONTRIBUTOR", "NONE"].map((a, i) => ({ author: { login: `u${i}` }, authorAssociation: a, createdAt: "2026-11-30T11:00:00Z", body: "x" })),
  });
  assert.deepEqual(state.comments.map((c) => c.trusted), [true, true, true, false, false]);
});
