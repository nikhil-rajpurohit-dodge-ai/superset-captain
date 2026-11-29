import { ghFor } from "../github.ts";
import { readCaptain } from "../ledger.ts";

// `captain gh <name> -- <gh args>`: gh bound to the captain's GitHub account.
export async function ghCommand(argv: string[]): Promise<void> {
  const [name, separator, ...args] = argv;
  if (!name || separator !== "--") throw new Error("usage: captain gh <name> -- <gh args…>");
  const result = await ghFor(readCaptain(name).githubAccount)(args);
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  process.exitCode = result.code;
}
