import { randomUUID } from "node:crypto";
import { appendEvent } from "./inbox.ts";
import { ledgerPath, readJson, writeJsonAtomic } from "./ledger.ts";

export type Timer = { id: string; at: string; note: string };

const MAX_MS = 7 * 24 * 60 * 60 * 1000;
const UNITS: Record<string, number> = { m: 60_000, h: 3_600_000, d: 86_400_000 };

export class TimerTooFar extends Error {
  constructor() {
    super("timers can be at most 7 days out");
    this.name = "TimerTooFar";
  }
}

export function parseDuration(text: string): number {
  const match = /^(\d+)([mhd])$/.exec(text.trim());
  if (!match) throw new Error(`not a duration: ${text} (use 10m, 2h or 3d)`);
  return Number(match[1]) * UNITS[match[2]];
}

const timersPath = (name: string) => ledgerPath(name, "timers.json");

export function readTimers(name: string): Timer[] {
  return readJson<Timer[]>(timersPath(name), []);
}

export function addTimer(name: string, at: Date, note: string, now: Date): Timer {
  if (at.getTime() - now.getTime() > MAX_MS) throw new TimerTooFar();
  const timer: Timer = { id: randomUUID().slice(0, 8), at: at.toISOString(), note };
  writeJsonAtomic(timersPath(name), [...readTimers(name), timer]);
  return timer;
}

export function dueTimers(timers: Timer[], now: Date): Timer[] {
  return timers.filter((t) => Date.parse(t.at) <= now.getTime());
}

export function fireDueTimers(name: string, now: Date): Timer[] {
  const timers = readTimers(name);
  const due = dueTimers(timers, now);
  if (due.length === 0) return [];
  for (const timer of due) {
    appendEvent(name, { kind: "timer.due", ref: timer.id, head: null, to: "captain", body: `Timer: ${timer.note}` });
  }
  writeJsonAtomic(timersPath(name), timers.filter((t) => !due.includes(t)));
  return due;
}
