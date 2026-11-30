import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export type TranscriptEntry = { at: string; text: string };

export function projectDirName(cwd: string): string {
  return cwd.replace(/[^a-zA-Z0-9]/g, "-");
}

// Keeps only what a person typed: user entries with text, never tool results.
export function parseTranscript(jsonl: string): TranscriptEntry[] {
  const entries: TranscriptEntry[] = [];
  for (const line of jsonl.split("\n")) {
    if (line.trim() === "") continue;
    let record: {
      type?: string; timestamp?: string; isMeta?: boolean; isCompactSummary?: boolean;
      isSidechain?: boolean; isVisibleInTranscriptOnly?: boolean; message?: { content?: unknown };
    };
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    // Compaction summaries and sidechains are written as user entries but no person typed them.
    if (record.type !== "user" || record.isMeta || record.isCompactSummary || record.isSidechain || record.isVisibleInTranscriptOnly) continue;
    if (!record.timestamp) continue;
    const content = record.message?.content;
    if (typeof content === "string") {
      entries.push({ at: record.timestamp, text: content });
      continue;
    }
    if (!Array.isArray(content)) continue;
    if (content.some((part) => part?.type === "tool_result")) continue;
    const text = content
      .filter((part) => part?.type === "text" && typeof part.text === "string")
      .map((part) => part.text as string)
      .join("\n");
    if (text !== "") entries.push({ at: record.timestamp, text });
  }
  return entries;
}

export function claudeConfigDir(): string {
  return process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude");
}

// The Captain's newest session file for its worktree, on this host.
export function captainTranscript(worktreePath: string): TranscriptEntry[] {
  const dir = join(claudeConfigDir(), "projects", projectDirName(worktreePath));
  if (!existsSync(dir)) return [];
  const newest = readdirSync(dir)
    .filter((file) => file.endsWith(".jsonl"))
    .map((file) => ({ file, mtime: statSync(join(dir, file)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime)[0];
  return newest ? parseTranscript(readFileSync(join(dir, newest.file), "utf8")) : [];
}
