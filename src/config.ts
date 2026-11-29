import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { HostAlias } from "./types.ts";

// `blocked` lists hosts that belong to someone else: typing into their terminals would act as them.
export type Config = { hosts: Record<HostAlias, string>; blocked?: string[] };

export class HostNotAllowed extends Error {
  constructor(host: string) {
    super(`host not allowed: ${host} (allowed hosts live in ${configPath()})`);
    this.name = "HostNotAllowed";
  }
}

export function captainHome(): string {
  return process.env.SUPERSET_CAPTAIN_HOME ?? join(homedir(), ".superset-captain");
}

export function configPath(): string {
  return join(captainHome(), "config.json");
}

export function loadConfig(): Config {
  const path = configPath();
  if (!existsSync(path)) return { hosts: {}, blocked: [] };
  return JSON.parse(readFileSync(path, "utf8")) as Config;
}

export function saveConfig(config: Config): void {
  mkdirSync(captainHome(), { recursive: true, mode: 0o700 });
  writeFileSync(configPath(), JSON.stringify(config, null, 2) + "\n");
}

export function addHost(alias: HostAlias, hostId: string): void {
  const config = loadConfig();
  if ((config.blocked ?? []).includes(hostId)) throw new HostNotAllowed(hostId);
  saveConfig({ ...config, hosts: { ...config.hosts, [alias]: hostId } });
}

export function resolveHost(aliasOrId: string): { alias: HostAlias; hostId: string } {
  const { hosts, blocked = [] } = loadConfig();
  if (blocked.includes(aliasOrId)) throw new HostNotAllowed(aliasOrId);
  for (const [alias, hostId] of Object.entries(hosts)) {
    if (alias === aliasOrId || hostId === aliasOrId) {
      if (blocked.includes(hostId)) throw new HostNotAllowed(aliasOrId);
      return { alias, hostId };
    }
  }
  throw new HostNotAllowed(aliasOrId);
}

export function allowedHosts(): { alias: HostAlias; hostId: string }[] {
  const { hosts, blocked = [] } = loadConfig();
  return Object.entries(hosts)
    .filter(([, hostId]) => !blocked.includes(hostId))
    .map(([alias, hostId]) => ({ alias, hostId }));
}
