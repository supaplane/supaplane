import type { SessionStatus } from "@echohello/protocol";

export interface QueuedFollowUp {
  text: string;
  automatic: boolean;
}

export function turnInProgress(status: SessionStatus): boolean {
  return status === "running" || status === "waiting";
}

export function canSendFollowUp(status: SessionStatus): boolean {
  return status === "idle" || status === "done" || status === "error";
}

export function shouldSendQueuedFollowUp(
  queued: QueuedFollowUp | undefined,
  previous: SessionStatus | undefined,
  next: SessionStatus,
): boolean {
  return (
    queued?.automatic === true &&
    previous !== undefined &&
    turnInProgress(previous) &&
    (next === "idle" || next === "done")
  );
}
