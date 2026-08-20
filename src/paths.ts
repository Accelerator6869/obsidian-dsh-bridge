import * as fs from "fs";
import * as os from "os";
import * as path from "path";

/**
 * DSH 数据发现：解析 DSH_HOME 下的 workspace.json / session_projcache.json，
 * 以及 sessions/<workspaceKey>/<sessionId>/session.jsonl.zstd 目录结构。
 */

export interface WorkspaceInfo {
  id: string;
  path: string;
  title: string;
  sessionIds: string[];
  createdAt: number;
  updatedAt: number;
}

export interface SessionMeta {
  id: string;
  /** 会话文件绝对路径（session.jsonl.zstd） */
  file: string;
  workspaceKey: string;
  workspacePath: string;
  title: string;
  cwd: string;
  createdAt: number;
  turns: number;
  steps: number;
  tokens: number;
}

export function resolveDshHome(configured: string): string {
  const c = (configured || "").trim();
  if (c) return c;
  const env = process.env.DSH_HOME;
  if (env && env.trim()) return env.trim();
  return path.join(os.homedir(), ".dsh");
}

/** 工作区路径 → sessions 目录 key（与 DSH 内部约定一致） */
export function workspaceKeyOf(p: string): string {
  return "--" + p.replace(/[\\:]/g, "-") + "--";
}

export function readWorkspaces(dshHome: string): WorkspaceInfo[] {
  const file = path.join(dshHome, "storages", "workspace.json");
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    const table = raw?.tables?.workspaces ?? {};
    const out: WorkspaceInfo[] = [];
    for (const [id, info] of Object.entries<any>(table)) {
      out.push({
        id,
        path: info.path ?? "",
        title: info.title ?? path.basename(info.path ?? ""),
        sessionIds: Array.isArray(info.sessionIds) ? info.sessionIds : [],
        createdAt: Date.parse(info.createdAt ?? "") || 0,
        updatedAt: Date.parse(info.updatedAt ?? "") || 0,
      });
    }
    return out;
  } catch {
    return [];
  }
}

interface ProjEntry {
  identity?: { createdAt?: number; cwd?: string };
  rows?: {
    title?: { val?: string | null };
    sessionStats?: { val?: { turns?: number; steps?: number } };
    tokenUsage?: { val?: { totals?: { outputTokens?: number } } };
  };
}

function readProjCache(dshHome: string): Map<string, ProjEntry> {
  const map = new Map<string, ProjEntry>();
  try {
    const file = path.join(dshHome, "storages", "session_projcache.json");
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    const table = raw?.tables?.sessions ?? {};
    for (const [id, entry] of Object.entries<any>(table)) map.set(id, entry);
  } catch {
    /* 无缓存也能工作（此时退回文件扫描） */
  }
  return map;
}

/**
 * 列出所有已知会话（按创建时间倒序）。
 * 数据来源：workspace.json + projcache + sessions 目录扫描。
 */
export function listSessions(dshHome: string): SessionMeta[] {
  const home = resolveDshHome(dshHome);
  const workspaces = readWorkspaces(home);
  const proj = readProjCache(home);

  const wsByKey = new Map<string, WorkspaceInfo>();
  for (const ws of workspaces) wsByKey.set(workspaceKeyOf(ws.path), ws);

  const meta: SessionMeta[] = [];
  const sessionsRoot = path.join(home, "sessions");
  if (fs.existsSync(sessionsRoot)) {
    for (const wsDir of fs.readdirSync(sessionsRoot, { withFileTypes: true })) {
      if (!wsDir.isDirectory()) continue;
      const wsPath = path.join(sessionsRoot, wsDir.name);
      for (const sessDir of fs.readdirSync(wsPath, { withFileTypes: true })) {
        if (!sessDir.isDirectory()) continue;
        const file = path.join(wsPath, sessDir.name, "session.jsonl.zstd");
        if (!fs.existsSync(file)) continue;
        const id = sessDir.name;
        const projEntry = proj.get(id);
        const ws = wsByKey.get(wsDir.name);
        const stat = fs.statSync(file);
        meta.push({
          id,
          file,
          workspaceKey: wsDir.name,
          workspacePath: ws?.path ?? "",
          title: projEntry?.rows?.title?.val ?? "",
          cwd: projEntry?.identity?.cwd ?? "",
          createdAt: projEntry?.identity?.createdAt ?? stat.mtimeMs,
          turns: projEntry?.rows?.sessionStats?.val?.turns ?? 0,
          steps: projEntry?.rows?.sessionStats?.val?.steps ?? 0,
          tokens: projEntry?.rows?.tokenUsage?.val?.totals?.outputTokens ?? 0,
        });
      }
    }
  }
  meta.sort((a, b) => b.createdAt - a.createdAt);
  return meta;
}

export function formatTime(ms: number): string {
  if (!ms) return "—";
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 检测默认工作区：优先最近更新的 workspace，其次环境变量/常见路径 */
export function detectDefaultWorkspace(dshHome: string): string {
  const ws = readWorkspaces(dshHome);
  if (ws.length > 0) {
    ws.sort((a, b) => b.updatedAt - a.updatedAt);
    if (fs.existsSync(ws[0].path)) return ws[0].path;
  }
  for (const candidate of ["E:\\dsh_workspace", "D:\\dsh_workspace", path.join(os.homedir(), "dsh_workspace")]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return "";
}
