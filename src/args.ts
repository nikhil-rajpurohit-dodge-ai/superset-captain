import { parseArgs, type ParseArgsOptionsConfig } from "node:util";

export function parse<const T extends ParseArgsOptionsConfig>(argv: string[], options: T) {
  return parseArgs({ args: argv, options, allowPositionals: true, strict: true });
}

export function required(values: Record<string, unknown>, ...names: string[]): void {
  const missing = names.filter((name) => values[name] === undefined || values[name] === "");
  if (missing.length > 0) throw new Error(`missing --${missing.join(", --")}`);
}

export function positional(positionals: string[], index: number, label: string): string {
  const value = positionals[index];
  if (!value) throw new Error(`missing <${label}>`);
  return value;
}

export async function pollUntil<T>(
  probe: () => Promise<T | null>,
  { timeoutMs, intervalMs }: { timeoutMs: number; intervalMs: number },
): Promise<T | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await probe();
    if (value !== null) return value;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  return null;
}

export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}
