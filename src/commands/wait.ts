import { parse, positional } from "../args.ts";
import { takeUndelivered } from "../inbox.ts";
import { ledgerPath, readCaptain, writeJsonAtomic } from "../ledger.ts";

// The Captain runs this as a background command; its exit is what wakes the Captain.
export async function waitCommand(argv: string[]): Promise<void> {
  const { values, positionals } = parse(argv, { "timeout-min": { type: "string" } });
  const name = positional(positionals, 0, "name");
  readCaptain(name);
  const deadline = Date.now() + Number(values["timeout-min"] ?? 50) * 60_000;
  while (Date.now() < deadline) {
    writeJsonAtomic(ledgerPath(name, "waiter.json"), new Date().toISOString());
    const events = takeUndelivered(name);
    if (events.length > 0) {
      console.log(JSON.stringify(events, null, 2));
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  console.log("[]");
  console.log("no events; re-arm captain wait");
}
