import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

import type { Logger } from "pino";
import { z } from "zod";
import {
  DaemonError,
  ProjectStateSchema,
  WorkspaceStateSchema,
  type ProjectState,
  type WorkspaceKind,
  type WorkspaceState,
} from "@echohello/protocol";

const PersistedProjectIndexSchema = z.object({
  version: z.literal(1),
  projects: z.array(ProjectStateSchema),
  workspaces: z.array(WorkspaceStateSchema),
});

export interface ProjectRegistryOptions {
  supaplaneHome?: string;
  logger?: Logger;
}

export interface OpenWorkspaceOptions {
  projectId?: string;
  parentWorkspaceId?: string | null;
  kind?: WorkspaceKind;
  managedByDaemon?: boolean;
  branch?: string;
  summary?: string;
  repoName?: string;
}

interface GitDirectoryInfo {
  isGit: boolean;
  gitCommonDir?: string;
  rootCwd: string;
  kind: WorkspaceKind;
  branch?: string;
}

/** Deterministic project identifier derived from canonical git-common-dir or root path. */
export function deterministicProjectId(canonicalIdentityPath: string): string {
  const hash = createHash("sha256").update(canonicalIdentityPath).digest("hex").slice(0, 16);
  return `prj_${hash}`;
}

/** Deterministic workspace identifier derived from resolved workspace cwd. */
export function deterministicWorkspaceId(resolvedCwd: string): string {
  const hash = createHash("sha256").update(resolvedCwd).digest("hex").slice(0, 16);
  return `ws_${hash}`;
}

function canonicalPath(input: string): string {
  const resolved = resolve(input);
  try {
    return realpathSync(resolved);
  } catch {
    return resolved;
  }
}

function inspectGitDirectory(cwd: string): GitDirectoryInfo {
  const resolved = resolve(cwd);
  if (!existsSync(resolved)) {
    return { isGit: false, rootCwd: resolved, kind: "directory" };
  }
  try {
    const stdout = execFileSync(
      "git",
      ["-C", resolved, "rev-parse", "--git-common-dir", "--show-toplevel", "--abbrev-ref", "HEAD"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000 },
    );
    const lines = stdout.split(/\r?\n/u);
    const commonDirRaw = lines[0]?.trim();
    const toplevelRaw = lines[1]?.trim();
    const branchRaw = lines[2]?.trim();
    if (!commonDirRaw || !toplevelRaw) {
      return { isGit: false, rootCwd: resolved, kind: "directory" };
    }
    const gitCommonDir = canonicalPath(resolve(resolved, commonDirRaw));
    const toplevel = resolve(toplevelRaw);
    const gitPointerPath = join(toplevel, ".git");
    let kind: WorkspaceKind = "local_checkout";
    try {
      if (lstatSync(gitPointerPath).isFile()) {
        kind = "worktree";
      }
    } catch {
      // Bare or unusual git layout; keep local_checkout.
    }
    const rootCwd =
      basename(gitCommonDir) === ".git" ? dirname(gitCommonDir) : canonicalPath(toplevel);
    const branch = branchRaw && branchRaw !== "HEAD" ? branchRaw : undefined;
    return {
      isGit: true,
      gitCommonDir,
      rootCwd,
      kind,
      ...(branch !== undefined ? { branch } : {}),
    };
  } catch {
    return { isGit: false, rootCwd: resolved, kind: "directory" };
  }
}

/**
 * Persistent registry of projects and workspaces with deterministic IDs
 * (`prj_<sha256>` / `ws_<sha256>`). When constructed with `supaplaneHome`,
 * state is persisted atomically (`0o600` temp+rename) to
 * `<supaplaneHome>/projects/index.json` so topology survives daemon restarts.
 */
export class ProjectRegistry {
  readonly #projects = new Map<string, ProjectState>();
  readonly #workspaces = new Map<string, WorkspaceState>();
  readonly #workspaceIdByCwd = new Map<string, string>();
  readonly #indexPath: string | undefined;
  readonly #logger: Logger | undefined;

  constructor(options: ProjectRegistryOptions = {}) {
    this.#logger = options.logger?.child({ module: "project-registry" });
    this.#indexPath =
      options.supaplaneHome !== undefined
        ? join(options.supaplaneHome, "projects", "index.json")
        : undefined;
    this.#loadFromDisk();
  }

  open(cwd: string, options: OpenWorkspaceOptions = {}): WorkspaceState {
    const resolved = resolve(cwd);
    const existingId = this.#workspaceIdByCwd.get(resolved);
    if (existingId !== undefined) {
      const existing = this.#workspaces.get(existingId);
      if (existing !== undefined) {
        const patched = this.#applyOpenPatch(existing, options);
        if (patched !== existing) {
          this.#workspaces.set(existingId, patched);
          this.#persist();
        }
        return patched;
      }
    }

    const now = Date.now();
    const gitInfo =
      options.projectId !== undefined && options.managedByDaemon === true
        ? undefined
        : inspectGitDirectory(resolved);

    const project = this.#ensureProjectForOpen(resolved, gitInfo, options, now);
    const kind: WorkspaceKind = options.kind ?? gitInfo?.kind ?? "directory";
    const branch = options.branch ?? gitInfo?.branch;
    const workspace: WorkspaceState = {
      workspaceId: deterministicWorkspaceId(resolved),
      cwd: resolved,
      kind,
      projectId: project.projectId,
      ...(options.parentWorkspaceId !== undefined
        ? { parentWorkspaceId: options.parentWorkspaceId }
        : {}),
      ...(options.managedByDaemon !== undefined
        ? { managedByDaemon: options.managedByDaemon }
        : {}),
      repoName: options.repoName ?? project.name,
      ...(branch !== undefined ? { branch } : {}),
      dirty: false,
      freshness: "active",
      ...(options.summary !== undefined ? { summary: options.summary } : {}),
      updatedAt: now,
    };

    this.#workspaces.set(workspace.workspaceId, workspace);
    this.#workspaceIdByCwd.set(resolved, workspace.workspaceId);
    this.#persist();
    return workspace;
  }

  openProject(rootCwd: string): { project: ProjectState; workspace: WorkspaceState } {
    const workspace = this.open(rootCwd);
    const projectId = workspace.projectId;
    if (projectId === undefined) {
      throw new DaemonError({ message: "Opened workspace did not receive a projectId" });
    }
    const project = this.#projects.get(projectId);
    if (project === undefined) {
      throw new DaemonError({ message: `Project missing after open: ${projectId}` });
    }
    return { project, workspace };
  }

  getProject(projectId: string): ProjectState | undefined {
    return this.#projects.get(projectId);
  }

  findProjectByCwd(cwd: string): ProjectState | undefined {
    const resolved = resolve(cwd);
    const workspaceId = this.#workspaceIdByCwd.get(resolved);
    if (workspaceId !== undefined) {
      const workspace = this.#workspaces.get(workspaceId);
      if (workspace?.projectId !== undefined) {
        return this.#projects.get(workspace.projectId);
      }
    }
    const gitInfo = inspectGitDirectory(resolved);
    const identityPath = gitInfo.gitCommonDir ?? canonicalPath(gitInfo.rootCwd);
    return this.#projects.get(deterministicProjectId(identityPath));
  }

  updateProject(
    projectId: string,
    patch: Partial<Omit<ProjectState, "projectId">>,
  ): ProjectState | undefined {
    const project = this.#projects.get(projectId);
    if (project === undefined) return undefined;
    const updated: ProjectState = {
      ...project,
      ...patch,
      updatedAt: patch.updatedAt ?? Date.now(),
    };
    this.#projects.set(projectId, updated);
    this.#persist();
    return updated;
  }

  listProjects(): ProjectState[] {
    return [...this.#projects.values()];
  }

  listWorkspaces(projectId?: string): WorkspaceState[] {
    const all = [...this.#workspaces.values()];
    return projectId === undefined ? all : all.filter((ws) => ws.projectId === projectId);
  }

  refresh(workspaceId: string): WorkspaceState | undefined {
    const workspace = this.#workspaces.get(workspaceId);
    if (workspace === undefined) return undefined;
    const updated: WorkspaceState = { ...workspace, updatedAt: Date.now() };
    this.#workspaces.set(workspaceId, updated);
    this.#persist();
    return updated;
  }

  get(workspaceId: string): WorkspaceState | undefined {
    return this.#workspaces.get(workspaceId);
  }

  /**
   * Re-attach a previously issued workspace ID to its cwd after a restart.
   * Returns undefined unless the ID still names exactly that directory, so
   * callers never rebind a session to a different workspace.
   */
  restore(workspaceId: string, cwd: string): WorkspaceState | undefined {
    if (resolve(cwd) !== cwd) return undefined;
    const existing = this.#workspaces.get(workspaceId);
    if (existing !== undefined) return existing.cwd === cwd ? existing : undefined;
    if (this.#workspaceIdByCwd.has(cwd)) return undefined;
    if (deterministicWorkspaceId(cwd) !== workspaceId) return undefined;
    return this.open(cwd);
  }

  update(
    workspaceId: string,
    patch: Partial<Omit<WorkspaceState, "workspaceId" | "cwd">>,
  ): WorkspaceState | undefined {
    const workspace = this.#workspaces.get(workspaceId);
    if (workspace === undefined) return undefined;
    const updated: WorkspaceState = { ...workspace, ...patch, updatedAt: Date.now() };
    this.#workspaces.set(workspaceId, updated);
    this.#persist();
    return updated;
  }

  removeWorkspace(workspaceId: string): boolean {
    const workspace = this.#workspaces.get(workspaceId);
    if (workspace === undefined) return false;
    this.#workspaces.delete(workspaceId);
    this.#workspaceIdByCwd.delete(workspace.cwd);
    this.#persist();
    return true;
  }

  list(): WorkspaceState[] {
    return [...this.#workspaces.values()];
  }

  #ensureProjectForOpen(
    resolvedCwd: string,
    gitInfo: GitDirectoryInfo | undefined,
    options: OpenWorkspaceOptions,
    now: number,
  ): ProjectState {
    if (options.projectId !== undefined) {
      const existing = this.#projects.get(options.projectId);
      if (existing !== undefined) return existing;
    }
    const rootCwd = gitInfo?.rootCwd ?? resolvedCwd;
    const identityPath = gitInfo?.gitCommonDir ?? canonicalPath(rootCwd);
    const projectId = options.projectId ?? deterministicProjectId(identityPath);
    const existing = this.#projects.get(projectId);
    if (existing !== undefined) return existing;

    const project: ProjectState = {
      projectId,
      name: options.repoName ?? basename(rootCwd),
      rootCwd,
      ...(gitInfo?.gitCommonDir !== undefined ? { gitCommonDir: gitInfo.gitCommonDir } : {}),
      coordinatorSessionId: null,
      contextRevision: 0,
      updatedAt: now,
    };
    this.#projects.set(projectId, project);
    return project;
  }

  #applyOpenPatch(workspace: WorkspaceState, options: OpenWorkspaceOptions): WorkspaceState {
    const needsUpdate =
      (options.projectId !== undefined && workspace.projectId !== options.projectId) ||
      (options.parentWorkspaceId !== undefined &&
        workspace.parentWorkspaceId !== options.parentWorkspaceId) ||
      (options.kind !== undefined && workspace.kind !== options.kind) ||
      (options.managedByDaemon !== undefined &&
        workspace.managedByDaemon !== options.managedByDaemon) ||
      (options.branch !== undefined && workspace.branch !== options.branch) ||
      (options.summary !== undefined && workspace.summary !== options.summary);
    if (!needsUpdate) return workspace;
    return {
      ...workspace,
      ...(options.projectId !== undefined ? { projectId: options.projectId } : {}),
      ...(options.parentWorkspaceId !== undefined
        ? { parentWorkspaceId: options.parentWorkspaceId }
        : {}),
      ...(options.kind !== undefined ? { kind: options.kind } : {}),
      ...(options.managedByDaemon !== undefined
        ? { managedByDaemon: options.managedByDaemon }
        : {}),
      ...(options.branch !== undefined ? { branch: options.branch } : {}),
      ...(options.summary !== undefined ? { summary: options.summary } : {}),
      updatedAt: Date.now(),
    };
  }

  #loadFromDisk(): void {
    if (this.#indexPath === undefined || !existsSync(this.#indexPath)) return;
    try {
      const raw = readFileSync(this.#indexPath, "utf8");
      const parsed = PersistedProjectIndexSchema.parse(JSON.parse(raw));
      for (const project of parsed.projects) {
        this.#projects.set(project.projectId, project);
      }
      for (const workspace of parsed.workspaces) {
        this.#workspaces.set(workspace.workspaceId, workspace);
        this.#workspaceIdByCwd.set(resolve(workspace.cwd), workspace.workspaceId);
      }
    } catch (err) {
      this.#logger?.warn({ err, indexPath: this.#indexPath }, "failed to load project index");
    }
  }

  #persist(): void {
    if (this.#indexPath === undefined) return;
    try {
      const dir = dirname(this.#indexPath);
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const payload = {
        version: 1 as const,
        projects: [...this.#projects.values()],
        workspaces: [...this.#workspaces.values()],
      };
      const tmp = `${this.#indexPath}.${randomUUID()}.tmp`;
      writeFileSync(tmp, JSON.stringify(payload, null, 2), { mode: 0o600, flag: "wx" });
      renameSync(tmp, this.#indexPath);
    } catch (err) {
      this.#logger?.warn({ err, indexPath: this.#indexPath }, "failed to persist project index");
    }
  }
}
