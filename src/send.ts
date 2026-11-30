import type { Captain } from "./types.ts";

export type DeliveryMode = "steer" | "queue" | "interrupt";
export type Target = { hostId: string; workspaceId: string; terminalId: string };
export type DeliveryDeps = {
  agentsWait(input: Target & { until: "idle"; timeoutS: number }): Promise<{ state: string } | null>;
  terminalsSend(input: Target & { text?: string; keys?: string }): Promise<void>;
};

export class SelfSend extends Error {
  constructor() {
    super("a Captain cannot send a message to its own terminal");
    this.name = "SelfSend";
  }
}

export function formatFromCaptain(from: string, text: string): string {
  return `[From Captain ${from}] ${text}`;
}

export function formatPeerMessage(from: string, to: string, text: string): string {
  return `${formatFromCaptain(from, text)} (to answer: captain send ${to} --to captain:${from} "<reply>")`;
}

// Injected text reads as the human's typing in the transcript, so a Captain typing into
// its own terminal could fake the human's words. Refuse it.
export function checkNotSelf(captain: Captain, targetTerminalId: string): void {
  if (targetTerminalId === captain.terminalId) throw new SelfSend();
}

// Steer types now (Claude reads it at its next step). Queue waits for the turn to end so the
// message never cuts into work. Interrupt stops the turn first.
export async function deliver(
  target: Target,
  text: string,
  mode: DeliveryMode,
  deps: DeliveryDeps,
  queueTimeoutS = 600,
): Promise<"sent" | "pending"> {
  if (mode === "queue") {
    const settled = await deps.agentsWait({ ...target, until: "idle", timeoutS: queueTimeoutS });
    if (settled === null) return "pending";
  }
  if (mode === "interrupt") await deps.terminalsSend({ ...target, keys: "esc" });
  await deps.terminalsSend({ ...target, text });
  return "sent";
}
