export type HostAlias = string;

export type WorkerStatus = "working" | "waiting" | "idle" | "failed";

export type ReportState = "working" | "final" | "needs_you" | "blocked";

export type Report = {
  worker: string;
  state: ReportState;
  summary: string;
  pr: number | null;
  head: string | null;
  checks: string;
  needs: string;
  lesson: string;
};

export type Worker = {
  id: string;
  role: "implementer" | "reviewer";
  host: HostAlias;
  hostId: string;
  workspaceId: string;
  terminalId: string;
  branch: string;
  pr: number | null;
  status: WorkerStatus;
  needsYou: boolean;
  waitingOn: string | null;
  lastActiveAt: string;
  lastReport: Report | null;
  nudgedAt: string | null;
  workingSince?: string | null;
  archived: boolean;
};

export type InboxEvent = {
  key: string;
  kind: string;
  ref: string;
  head: string | null;
  to: string;
  at: string;
  body: string;
};

export type Captain = {
  name: string;
  host: HostAlias;
  hostId: string;
  workspaceId: string;
  terminalId: string;
  daemonTerminalId: string | null;
  project: string;
  githubAccount: string;
  repo: string;
  mergeMethod: "squash" | "merge" | "rebase";
  archived: boolean;
};
