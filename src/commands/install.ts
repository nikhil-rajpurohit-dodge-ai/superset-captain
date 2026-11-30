import { existsSync, lstatSync, mkdirSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { claudeConfigDir } from "../transcript.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

function link(target: string, path: string): void {
  mkdirSync(dirname(path), { recursive: true });
  if (existsSync(path) || lstatSync(path, { throwIfNoEntry: false })) rmSync(path, { recursive: false, force: true });
  symlinkSync(target, path);
}

export async function installCommand(): Promise<void> {
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major !== 24 || minor < 22) console.warn(`warning: Node ${process.versions.node}; captain wants >=24.22.1 <25`);
  const skills = readdirSync(join(ROOT, "skills"));
  for (const name of skills) link(join(ROOT, "skills", name), join(claudeConfigDir(), "skills", name));
  const bin = join(homedir(), ".local", "bin", "captain");
  link(join(ROOT, "bin", "captain.ts"), bin);
  console.log(`skills → ${skills.map((name) => join(claudeConfigDir(), "skills", name)).join(", ")}\ncaptain → ${bin}`);
  if (!(process.env.PATH ?? "").split(":").includes(join(homedir(), ".local", "bin"))) {
    console.warn("warning: ~/.local/bin is not on PATH; add it to your shell profile");
  }
}
