import type { Report, ReportState } from "./types.ts";

const STATES: ReportState[] = ["working", "final", "needs_you", "blocked"];
const TURN_START = /^(User|Assistant): /;

function lastAssistantTurn(text: string): string[] | null {
  let current: { role: string; lines: string[] } | null = null;
  let lastAssistant: string[] | null = null;
  for (const line of text.split("\n")) {
    const match = TURN_START.exec(line);
    if (match) {
      current = { role: match[1], lines: [line.slice(match[0].length)] };
      if (current.role === "Assistant") lastAssistant = current.lines;
      continue;
    }
    current?.lines.push(line);
  }
  return lastAssistant;
}

function noneToNull(value: string | undefined): string | null {
  if (value === undefined) return null;
  const trimmed = value.trim();
  return trimmed === "" || trimmed.toLowerCase() === "none" ? null : trimmed;
}

// Only the agent's final message counts: an older report must not look current.
export function parseReport(agentsReadText: string): Report | null {
  const turn = lastAssistantTurn(agentsReadText);
  if (!turn) return null;
  const start = turn.findLastIndex((line) => line.trim() === "CAPTAIN-REPORT");
  if (start === -1) return null;
  const fields: Record<string, string> = {};
  for (const line of turn.slice(start + 1)) {
    if (line.trim() === "") break;
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    fields[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
  }
  const state = fields.state as ReportState;
  if (!fields.worker || !STATES.includes(state)) return null;
  const pr = noneToNull(fields.pr);
  const prNumber = pr === null ? null : Number(pr.replace(/^#/, ""));
  return {
    worker: fields.worker,
    state,
    summary: fields.summary ?? "",
    pr: prNumber !== null && Number.isInteger(prNumber) ? prNumber : null,
    head: noneToNull(fields.head),
    checks: fields.checks ?? "",
    needs: fields.needs ?? "none",
    lesson: fields.lesson ?? "none",
  };
}
