import { Command } from "commander";
import type { CoordinatorEnsureArgs } from "@echohello/protocol";

import { connectCli, DEFAULT_HTTP_ENDPOINT } from "../connect.js";
import { formatProjectFleetLine, summarizeProjectFleet } from "../coordination.js";

export const coordinatorCommand = new Command("coordinator")
  .description("Manage project-level coordinator sessions")
  .addCommand(
    new Command("ensure")
      .description("Ensure a project coordinator session exists and return its identity")
      .option("--project <id>", "existing project id")
      .option("--cwd <path>", "project root directory (defaults to current directory)")
      .requiredOption("--provider <id>", "agent provider id")
      .option("--model <id>", "provider model id")
      .option("--mode <id>", "provider mode id")
      .option("--title <text>", "coordinator session title")
      .option("--prompt <text>", "optional initial prompt")
      .option("--max-workers <count>", "maximum concurrent workers")
      .option("--endpoint <url>", "daemon HTTP endpoint", DEFAULT_HTTP_ENDPOINT)
      .option("--json", "output JSON")
      .action(async (opts) => {
        const client = await connectCli(String(opts.endpoint), "cli-coordinator-ensure");
        try {
          const args: CoordinatorEnsureArgs = {
            ...(opts.project
              ? { projectId: String(opts.project) }
              : { rootCwd: String(opts.cwd ?? process.cwd()) }),
            providerId: String(opts.provider),
            ...(opts.model ? { modelId: String(opts.model) } : {}),
            ...(opts.mode ? { modeId: String(opts.mode) } : {}),
            ...(opts.title ? { title: String(opts.title) } : {}),
            ...(opts.prompt ? { initialPrompt: String(opts.prompt) } : {}),
            ...(opts.maxWorkers ? { maxConcurrentWorkers: Number(opts.maxWorkers) } : {}),
          };
          const result = await client.ensureCoordinator(args);
          if (opts.json) {
            process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
          } else {
            process.stdout.write(
              `${result.project.projectId}\t${result.session.sessionId}\t${result.session.providerId}\t${result.session.status}\t${result.workspace.cwd}\n`,
            );
          }
        } finally {
          client.close();
        }
      }),
  )
  .addCommand(
    new Command("list")
      .description("List projects and their coordinator sessions")
      .option("--endpoint <url>", "daemon HTTP endpoint", DEFAULT_HTTP_ENDPOINT)
      .option("--json", "output JSON")
      .action(async (opts) => {
        const client = await connectCli(String(opts.endpoint), "cli-coordinator-list");
        try {
          const { projects } = await client.listProjects();
          if (opts.json) {
            process.stdout.write(`${JSON.stringify({ projects }, null, 2)}\n`);
          } else {
            for (const project of projects) {
              process.stdout.write(
                `${project.projectId}\t${project.name}\t${project.coordinatorSessionId ?? "-"}\t${project.rootCwd}\n`,
              );
            }
          }
        } finally {
          client.close();
        }
      }),
  )
  .addCommand(
    new Command("status")
      .description("Show project coordinator and supervised fleet status")
      .option("--project <id>", "filter by project id")
      .option("--endpoint <url>", "daemon HTTP endpoint", DEFAULT_HTTP_ENDPOINT)
      .option("--json", "output JSON")
      .action(async (opts) => {
        const client = await connectCli(String(opts.endpoint), "cli-coordinator-status");
        try {
          const [{ projects }, { sessions }] = await Promise.all([
            client.listProjects(),
            client.listWorkers(opts.project ? { projectId: String(opts.project) } : {}),
          ]);
          const matched = opts.project
            ? projects.filter((p) => p.projectId === String(opts.project))
            : projects;
          const summaries = matched.map((project) => ({
            project,
            fleet: summarizeProjectFleet(project, sessions),
          }));
          if (opts.json) {
            process.stdout.write(
              `${JSON.stringify(
                { projects: matched, sessions, fleet: summaries.map((entry) => entry.fleet) },
                null,
                2,
              )}\n`,
            );
          } else {
            for (const { project, fleet } of summaries) {
              process.stdout.write(`${formatProjectFleetLine(fleet)}\n`);
              for (const child of sessions.filter((s) => s.projectId === project.projectId)) {
                const branch = child.ownership?.branch ?? "-";
                const report = child.latestReport
                  ? `${child.latestReport.kind}: ${child.latestReport.summary}`
                  : "-";
                process.stdout.write(
                  `  ${child.sessionId}\t${child.role ?? "worker"}\t${child.providerId}\t${child.status}\t${branch}\t${report}\n`,
                );
              }
            }
          }
        } finally {
          client.close();
        }
      }),
  );
