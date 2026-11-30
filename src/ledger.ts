import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { captainHome } from "./config.ts";
import type { Captain, Worker } from "./types.ts";

const TEMPLATE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "templates");
const DRIVE_FILES = ["AGENTS.md", "CREW.md", "NOTES.md", "DECISIONS.md", "DIGEST.md", "roster.md"];
const DRIVE_FOLDERS = ["skills", "reports", "renders", "handoffs"];

export function captainsRoot(): string {
  return join(captainHome(), "captains");
}

export function ledgerDir(name: string): string {
  return join(captainsRoot(), name);
}

export function ledgerPath(name: string, file: string): string {
  return join(ledgerDir(name), file);
}

function fill(template: string, captain: Captain): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => String((captain as Record<string, unknown>)[key] ?? ""));
}

export function initLedger(name: string, captain: Captain): void {
  const dir = ledgerDir(name);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  for (const file of DRIVE_FILES) {
    const target = join(dir, file);
    if (!existsSync(target)) writeFileSync(target, fill(readFileSync(join(TEMPLATE_DIR, file), "utf8"), captain));
  }
  for (const folder of DRIVE_FOLDERS) mkdirSync(join(dir, folder), { recursive: true });
  if (!existsSync(join(dir, "captain.json"))) writeCaptain(captain);
}

export function readJson<T>(path: string, fallback: T): T {
  if (!existsSync(path)) return fallback;
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

export function writeJsonAtomic(path: string, value: unknown): void {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n");
  renameSync(tmp, path);
}

const LOCK_STALE_MS = 30_000;

// Serializes read-modify-write between the daemon and CLI commands on one ledger file.
export function updateJson<T>(path: string, fallback: T, change: (value: T) => T): T {
  const lock = `${path}.lock`;
  const deadline = Date.now() + 10_000;
  for (;;) {
    try {
      closeSync(openSync(lock, "wx"));
      break;
    } catch {
      const age = Date.now() - (statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now());
      if (age > LOCK_STALE_MS) rmSync(lock, { force: true });
      else if (Date.now() > deadline) throw new Error(`ledger file busy: ${lock}`);
      else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
  try {
    const next = change(readJson<T>(path, fallback));
    writeJsonAtomic(path, next);
    return next;
  } finally {
    rmSync(lock, { force: true });
  }
}

export function readCaptain(name: string): Captain {
  const path = ledgerPath(name, "captain.json");
  if (!existsSync(path)) throw new Error(`no captain named ${name} on this host (${path})`);
  return readJson<Captain>(path, {} as Captain);
}

export function writeCaptain(captain: Captain): void {
  writeJsonAtomic(ledgerPath(captain.name, "captain.json"), captain);
}

export function readCrew(name: string): Worker[] {
  return readJson<Worker[]>(ledgerPath(name, "crew.json"), []);
}

export function writeCrew(name: string, crew: Worker[]): void {
  writeJsonAtomic(ledgerPath(name, "crew.json"), crew);
}

export function updateCrew(name: string, change: (crew: Worker[]) => Worker[]): Worker[] {
  return updateJson<Worker[]>(ledgerPath(name, "crew.json"), [], change);
}

export function listLocalCaptains(): string[] {
  if (!existsSync(captainsRoot())) return [];
  return readdirSync(captainsRoot()).filter((name) => existsSync(ledgerPath(name, "captain.json")));
}
