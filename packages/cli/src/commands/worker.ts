import { Command } from "commander";
import {
  SupaplaneError,
  type WorkerDeliveryMode,
  type WorkerReportKind,
  type WorkerSpawnArgs,
  type SessionRole,
} from "@echohello/protocol";

import { connectCli, DEFAULT_HTTP_ENDPOINT } from "../connect.js";

function collectOption(value: string, previous: string[]): string[] {
  return [...previous, value];
}

async function callCapabilityRpc(rpc: string, args: unknown): Promise<unknown> {
  const url = process.env.SUPAPLANE_COORDINATION_URL;
  const token = process.env.SUPAPLANE_CAPABILITY_TOKEN;
  if (!url || !token) return undefined;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ rpc, args }),
  });
  const payload = (await response.json()) as {
    ok?: boolean;
    result?: unknown;
    error?: { message?: string };
  };
  if (!response.ok || !payload.ok) {
    throw new SupaplaneError({
      code: "internal",
      message: payload.error?.message ?? `Coordination RPC ${rpc} failed`,
    });
  }
  return payload.result;
}

export const workerCommand = new Command("worker")
  .description("Spawn, supervise, message, review, and report on worker sessions")
  .addCommand(
    new Command("spawn")
      .description("Spawn a worktree-backed worker session")
      .option("--project <id>", "project id")
      .option("--coordinator <id>", "coordinator session id")
      .requiredOption("--provider <id>", "agent provider id")
      .option("--model <id>", "provider model id")
      .option("--mode <id>", "provider mode id")
      .option("--branch <name>", "git branch name")
      .option("--base-ref <ref>", "git base ref (default HEAD)")
      .option("--slug <slug>", "managed worktree directory slug")
      .option("--task <id>", "optional task id")
      .option("--title <text>", "worker session title")
      .option("--prompt <text>", "optional initial prompt")
      .option("--endpoint <url>", "daemon HTTP endpoint", DEFAULT_HTTP_ENDPOINT)
      .option("--json", "output JSON")
      .action(async (opts) => {
        const args: WorkerSpawnArgs = {
          ...(opts.project ? { projectId: String(opts.project) } : {}),
          ...(opts.coordinator ? { coordinatorSessionId: String(opts.coordinator) } : {}),
          providerId: String(opts.provider),
          ...(opts.model ? { modelId: String(opts.model) } : {}),
          ...(opts.mode ? { modeId: String(opts.mode) } : {}),
          ...(opts.branch ? { branch: String(opts.branch) } : {}),
          ...(opts.baseRef ? { baseRef: String(opts.baseRef) } : {}),
          ...(opts.slug ? { worktreeSlug: String(opts.slug) } : {}),
          ...(opts.task ? { taskId: String(opts.task) } : {}),
          ...(opts.title ? { title: String(opts.title) } : {}),
          ...(opts.prompt ? { prompt: String(opts.prompt) } : {}),
        };
        const viaCap = await callCapabilityRpc("worker.spawn", args);
        if (viaCap !== undefined) {
          process.stdout.write(`${JSON.stringify(viaCap, null, 2)}\n`);
          return;
        }
        const client = await connectCli(String(opts.endpoint), "cli-worker-spawn");
        try {
          const result = await client.spawnWorker(args);
          if (opts.json) {
            process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
          } else {
            process.stdout.write(
              `${result.session.sessionId}\t${result.session.providerId}\t${result.session.ownership?.branch ?? "-"}\t${result.workspace.cwd}\n`,
            );
          }
        } finally {
          client.close();
        }
      }),
  )
  .addCommand(
    new Command("list")
      .description("List supervised worker and reviewer sessions")
      .option("--project <id>", "filter by project id")
      .option("--coordinator <id>", "filter by coordinator session id")
      .option("--role <role>", "filter by session role (worker|reviewer|coordinator|standalone)")
      .option("--endpoint <url>", "daemon HTTP endpoint", DEFAULT_HTTP_ENDPOINT)
      .option("--json", "output JSON")
      .action(async (opts) => {
        const client = await connectCli(String(opts.endpoint), "cli-worker-list");
        try {
          const { sessions } = await client.listWorkers({
            ...(opts.project ? { projectId: String(opts.project) } : {}),
            ...(opts.coordinator ? { coordinatorSessionId: String(opts.coordinator) } : {}),
            ...(opts.role ? { role: String(opts.role) as SessionRole } : {}),
          });
          if (opts.json) {
            process.stdout.write(`${JSON.stringify({ sessions }, null, 2)}\n`);
          } else {
            for (const session of sessions) {
              process.stdout.write(
                `${session.sessionId}\t${session.role ?? "worker"}\t${session.providerId}\t${session.status}\t${session.ownership?.branch ?? "-"}\t${session.latestReport?.kind ?? "-"}\n`,
              );
            }
          }
        } finally {
          client.close();
        }
      }),
  )
  .addCommand(
    new Command("message")
      .description("Send or steer a message to a worker session")
      .argument("<session-id>", "worker session id")
      .argument("<prompt...>", "message text")
      .option("--mode <mode>", "delivery mode: auto, send, or steer", "auto")
      .option("--endpoint <url>", "daemon HTTP endpoint", DEFAULT_HTTP_ENDPOINT)
      .option("--json", "output JSON")
      .action(async (sessionId: string, promptParts: string[], opts) => {
        const client = await connectCli(String(opts.endpoint), "cli-worker-message");
        try {
          const result = await client.messageWorker({
            sessionId,
            prompt: promptParts.join(" "),
            mode: String(opts.mode) as WorkerDeliveryMode,
            attachments: [],
          });
          if (opts.json) {
            process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
          } else {
            process.stdout.write(`${sessionId}\t${result.delivered}\tresumed=${result.resumed}\n`);
          }
        } finally {
          client.close();
        }
      }),
  )
  .addCommand(
    new Command("interrupt")
      .description("Interrupt a running worker session")
      .argument("<session-id>", "worker session id")
      .option("--endpoint <url>", "daemon HTTP endpoint", DEFAULT_HTTP_ENDPOINT)
      .action(async (sessionId: string, opts) => {
        const client = await connectCli(String(opts.endpoint), "cli-worker-interrupt");
        try {
          await client.interruptWorker(sessionId);
          process.stdout.write(`interrupted ${sessionId}\n`);
        } finally {
          client.close();
        }
      }),
  )
  .addCommand(
    new Command("stop")
      .description("Stop a worker session and optionally remove its managed worktree")
      .argument("<session-id>", "worker session id")
      .option("--remove-worktree", "remove the daemon-managed worktree")
      .option("--delete-branch", "delete the worker git branch")
      .option("--endpoint <url>", "daemon HTTP endpoint", DEFAULT_HTTP_ENDPOINT)
      .option("--json", "output JSON")
      .action(async (sessionId: string, opts) => {
        const client = await connectCli(String(opts.endpoint), "cli-worker-stop");
        try {
          const result = await client.stopWorker({
            sessionId,
            removeWorktree: Boolean(opts.removeWorktree),
            deleteBranch: Boolean(opts.deleteBranch),
          });
          if (opts.json) {
            process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
          } else {
            process.stdout.write(`${result.session.sessionId}\t${result.session.status}\n`);
          }
        } finally {
          client.close();
        }
      }),
  )
  .addCommand(
    new Command("report")
      .description("Submit a compact structured worker report (summary <= 1 KiB)")
      .requiredOption("--kind <kind>", "report kind: checkpoint, blocked, or done")
      .requiredOption("--summary <text>", "compact summary (<= 1 KiB)")
      .option("--session <id>", "worker session id (inferred from session capability token if set)")
      .option("--details <text>", "optional details")
      .option("--commit <sha>", "commit sha (repeatable)", collectOption, [])
      .option("--file <path>", "changed file path (repeatable)", collectOption, [])
      .option("--endpoint <url>", "daemon HTTP endpoint", DEFAULT_HTTP_ENDPOINT)
      .option("--json", "output JSON")
      .action(async (opts) => {
        const args = {
          ...(opts.session ? { sessionId: String(opts.session) } : {}),
          kind: String(opts.kind) as WorkerReportKind,
          summary: String(opts.summary),
          ...(opts.details ? { details: String(opts.details) } : {}),
          commits: opts.commit as string[],
          changedFiles: opts.file as string[],
          findings: [],
          verification: [],
        };
        const viaCap = await callCapabilityRpc("worker.report", args);
        if (viaCap !== undefined) {
          process.stdout.write(`${JSON.stringify(viaCap, null, 2)}\n`);
          return;
        }
        const client = await connectCli(String(opts.endpoint), "cli-worker-report");
        try {
          const result = await client.submitWorkerReport(args);
          if (opts.json) {
            process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
          } else {
            process.stdout.write(
              `${result.report.reportId}\t${result.report.kind}\t${result.report.summary}\n`,
            );
          }
        } finally {
          client.close();
        }
      }),
  )
  .addCommand(
    new Command("route-feedback")
      .description("Route review feedback back to an owning worker (resuming if dormant)")
      .argument("<session-id>", "target worker session id")
      .argument("<feedback...>", "feedback text")
      .option("--source <id>", "source reviewer/coordinator session id")
      .option("--mode <mode>", "delivery mode: auto, send, or steer", "auto")
      .option("--endpoint <url>", "daemon HTTP endpoint", DEFAULT_HTTP_ENDPOINT)
      .option("--json", "output JSON")
      .action(async (sessionId: string, feedbackParts: string[], opts) => {
        const client = await connectCli(String(opts.endpoint), "cli-worker-route-feedback");
        try {
          const result = await client.routeFeedback({
            sessionId,
            feedback: feedbackParts.join(" "),
            ...(opts.source ? { sourceSessionId: String(opts.source) } : {}),
            findings: [],
            verification: [],
            mode: String(opts.mode) as WorkerDeliveryMode,
          });
          if (opts.json) {
            process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
          } else {
            process.stdout.write(
              `${result.session.sessionId}\t${result.delivered}\tresumed=${result.resumed}\n`,
            );
          }
        } finally {
          client.close();
        }
      }),
  )
  .addCommand(
    new Command("review")
      .description("Spawn a read-only detached-snapshot reviewer session for a worker")
      .argument("<target-session-id>", "target worker session id")
      .requiredOption("--provider <id>", "reviewer provider id")
      .option("--model <id>", "provider model id")
      .option("--commit <ref>", "commit ref to snapshot")
      .option("--prompt <text>", "optional review prompt")
      .option("--endpoint <url>", "daemon HTTP endpoint", DEFAULT_HTTP_ENDPOINT)
      .option("--json", "output JSON")
      .action(async (targetSessionId: string, opts) => {
        const client = await connectCli(String(opts.endpoint), "cli-worker-review");
        try {
          const result = await client.spawnReviewer({
            targetSessionId,
            providerId: String(opts.provider),
            ...(opts.model ? { modelId: String(opts.model) } : {}),
            ...(opts.commit ? { commitRef: String(opts.commit) } : {}),
            ...(opts.prompt ? { prompt: String(opts.prompt) } : {}),
          });
          if (opts.json) {
            process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
          } else {
            process.stdout.write(
              `${result.session.sessionId}\t${result.session.providerId}\t${result.workspace.cwd}\n`,
            );
          }
        } finally {
          client.close();
        }
      }),
  );
