import { parse, positional } from "../args.ts";
import { readCaptain } from "../ledger.ts";
import { addTimer, parseDuration, readTimers } from "../timers.ts";

export async function timerCommand(argv: string[]): Promise<void> {
  const { values, positionals } = parse(argv, { in: { type: "string" }, note: { type: "string" }, list: { type: "boolean" } });
  const name = positional(positionals, 0, "captain");
  readCaptain(name);
  if (values.list) {
    const timers = readTimers(name);
    console.log(timers.length === 0 ? "No timers." : timers.map((t) => `${t.id}  ${t.at}  ${t.note}`).join("\n"));
    return;
  }
  if (!values.in || !values.note) throw new Error("usage: captain timer <captain> --in <10m|2h|3d> --note <text> | --list");
  const now = new Date();
  const timer = addTimer(name, new Date(now.getTime() + parseDuration(values.in)), values.note, now);
  console.log(`timer ${timer.id} fires at ${timer.at}`);
}
