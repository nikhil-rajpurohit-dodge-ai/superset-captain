import type { NewEvent } from "./inbox.ts";
import type { Report, Worker } from "./types.ts";

export type ObservedState = "working" | "idle" | "blocked" | "unknown" | "gone";

export type WorkerDiff = { updates: Worker[]; events: NewEvent[]; nudges: string[] };

function minuteBucket(now: Date): string {
  return now.toISOString().slice(0, 16);
}

function summaryHash(text: string): string {
  let hash = 0;
  for (const char of text) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return (hash >>> 0).toString(36);
}

function reportBody(worker: Worker, report: Report): string {
  const pr = report.pr ? ` PR #${report.pr}` : "";
  const needs = report.needs && report.needs !== "none" ? ` Needs: ${report.needs}.` : "";
  return `${worker.id} (${report.state})${pr}: ${report.summary}.${needs} Checks: ${report.checks}`;
}

const LONG_TURN_MS = 2 * 60 * 60 * 1000;

function sameReport(a: Report, b: Report | null): boolean {
  return b !== null && a.state === b.state && a.summary === b.summary && a.head === b.head;
}

// Pure: compares the registry with what Paradev reports and decides events and nudges.
export function diffWorkers(
  previous: Worker[],
  observed: Record<string, ObservedState>,
  reports: Record<string, Report | null>,
  now: Date,
): WorkerDiff {
  const events: NewEvent[] = [];
  const nudges: string[] = [];
  const updates = previous.map((before) => {
    if (before.archived) return before;
    const state = observed[before.terminalId] ?? "unknown";
    const worker: Worker = { ...before };
    if (state === "unknown") return worker;
    if (state !== "working") worker.workingSince = null;

    if (state === "gone") {
      if (before.status !== "failed") {
        events.push({ kind: "worker.dead", ref: worker.id, head: minuteBucket(now), to: "captain", body: `${worker.id}: its terminal is gone` });
      }
      worker.status = "failed";
      return worker;
    }
    if (state === "working") {
      worker.status = "working";
      worker.lastActiveAt = now.toISOString();
      if (before.status !== "working" || !before.workingSince) worker.workingSince = now.toISOString();
      // A prompt Paradev cannot see (a Codex trust or approval screen) looks like a turn that never ends.
      const since = worker.workingSince!;
      if (now.getTime() - Date.parse(since) >= LONG_TURN_MS) {
        events.push({ kind: "worker.stuck", ref: worker.id, head: since, to: "captain", body: `${worker.id} has shown "working" for over 2 hours without a report; read its screen` });
      }
      return worker;
    }
    if (state === "blocked") {
      if (before.status !== "idle" || !before.needsYou) {
        events.push({ kind: "worker.blocked", ref: worker.id, head: minuteBucket(now), to: "captain", body: `${worker.id} is waiting for input (a question or a permission prompt)` });
      }
      worker.status = "idle";
      worker.needsYou = true;
      return worker;
    }

    // idle: a turn ended if we saw it working, or if a turn too short to see left a new report.
    const report = reports[worker.id] ?? null;
    const newReport = report !== null && !sameReport(report, before.lastReport);
    if (before.status !== "working" && !newReport) return worker;
    if (!report) {
      if (before.nudgedAt === null) {
        nudges.push(worker.id);
        worker.nudgedAt = now.toISOString();
        worker.status = "idle";
      } else {
        events.push({ kind: "worker.stuck", ref: worker.id, head: before.nudgedAt, to: "captain", body: `${worker.id} ended a turn twice without a report` });
        worker.status = "idle";
      }
      return worker;
    }
    worker.lastReport = report;
    worker.nudgedAt = null;
    if (report.pr !== null) worker.pr = report.pr;
    worker.needsYou = report.state === "needs_you";
    if (report.state === "working") {
      worker.status = "waiting";
      worker.waitingOn = worker.pr ? `#${worker.pr} checks and review` : "its next event";
    } else {
      worker.status = "idle";
      worker.waitingOn = null;
    }
    events.push({
      kind: report.state === "blocked" ? "worker.blocked" : "worker.report",
      ref: worker.id,
      head: `${report.head ?? "none"}:${report.state}:${summaryHash(report.summary)}`,
      to: "captain",
      body: reportBody(worker, report),
    });
    return worker;
  });
  return { updates, events, nudges };
}
