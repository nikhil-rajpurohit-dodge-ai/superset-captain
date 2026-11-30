import { appendFileSync, closeSync, existsSync, openSync, readSync, statSync, writeFileSync } from "node:fs";
import { ledgerPath, readJson, writeJsonAtomic } from "./ledger.ts";
import type { InboxEvent } from "./types.ts";

export type NewEvent = Omit<InboxEvent, "key" | "at">;

export function eventKey(e: { kind: string; ref: string; head: string | null }): string {
  return `${e.kind}|${e.ref}|${e.head ?? ""}`;
}

// Append-only log plus a seen-key set: a restarted daemon never re-emits what it already sent.
export function appendEvent(name: string, e: NewEvent): boolean {
  const key = eventKey(e);
  const seenPath = ledgerPath(name, "seen-keys.json");
  const seen = readJson<string[]>(seenPath, []);
  if (seen.includes(key)) return false;
  seen.push(key);
  writeJsonAtomic(seenPath, seen.slice(-5000));
  const event: InboxEvent = { ...e, key, at: new Date().toISOString() };
  appendFileSync(ledgerPath(name, "inbox.jsonl"), JSON.stringify(event) + "\n");
  return true;
}

export function takeUndelivered(name: string): InboxEvent[] {
  const inbox = ledgerPath(name, "inbox.jsonl");
  if (!existsSync(inbox)) return [];
  const offsetPath = ledgerPath(name, "inbox.offset");
  const offset = existsSync(offsetPath) ? Number(readJson<number>(offsetPath, 0)) : 0;
  const size = statSync(inbox).size;
  if (size <= offset) return [];
  const buffer = Buffer.alloc(size - offset);
  const fd = openSync(inbox, "r");
  readSync(fd, buffer, 0, buffer.length, offset);
  closeSync(fd);
  const text = buffer.toString("utf8");
  const complete = text.lastIndexOf("\n") + 1;
  if (complete === 0) return [];
  writeFileSync(offsetPath, JSON.stringify(offset + Buffer.byteLength(text.slice(0, complete))));
  return text
    .slice(0, complete)
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as InboxEvent);
}

export function pendingBytes(name: string): number {
  const inbox = ledgerPath(name, "inbox.jsonl");
  if (!existsSync(inbox)) return 0;
  const offsetPath = ledgerPath(name, "inbox.offset");
  const offset = existsSync(offsetPath) ? Number(readJson<number>(offsetPath, 0)) : 0;
  return statSync(inbox).size - offset;
}
