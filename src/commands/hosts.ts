import { addHost, allowedHosts, configPath } from "../config.ts";
import { hostsList } from "../superset.ts";

// `captain hosts` lists the allowed hosts; `captain hosts add <alias> <host id>` allows one.
export async function hostsCommand(argv: string[] = []): Promise<void> {
  if (argv[0] === "add") {
    const [, alias, hostId] = argv;
    if (!alias || !hostId) throw new Error("usage: captain hosts add <alias> <host id from `superset hosts list`>");
    addHost(alias, hostId);
    console.log(`allowed ${alias} → ${hostId}`);
    return;
  }
  const allowed = allowedHosts();
  if (allowed.length === 0) console.log(`No hosts allowed yet. Add one: captain hosts add mac <host id> (saved in ${configPath()})`);
  const live = await hostsList();
  for (const { alias, hostId } of allowed) {
    const host = live.find((h) => h.id === hostId);
    const state = host ? (host.online ? "online" : "offline") : "unknown";
    console.log(`${alias.padEnd(8)} ${hostId}  ${host?.name ?? "?"}  ${state}`);
  }
}
