import { App, MarkdownView, normalizePath, Notice } from "obsidian";
import * as fs from "fs";
import * as path from "path";

/**
 * 工作区文件扫描与导入：把 DSH 工作区中生成的文件复制进 Obsidian 库。
 */

export interface WorkspaceFile {
  absPath: string;
  relPath: string;
  name: string;
  size: number;
  mtime: number;
  isMarkdown: boolean;
}

/** 扫描时跳过的大型/无关目录 */
const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  ".obsidian",
  ".obsidian-bridge",
  ".npm-cache",
  ".venv",
  "venv",
  "__pycache__",
  ".idea",
  ".vscode",
  "dist",
  "build",
  ".next",
  "target",
  "coverage",
  ".cache",
  "tmp",
  ".tmp",
]);

const MAX_FILE_BYTES = 60 * 1024 * 1024;
const MAX_DEPTH = 10;

export function scanWorkspace(root: string): WorkspaceFile[] {
  const out: WorkspaceFile[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > MAX_DEPTH) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (ent.name.startsWith(".") && ent.isDirectory()) continue;
      const abs = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (SKIP_DIRS.has(ent.name)) continue;
        walk(abs, depth + 1);
      } else if (ent.isFile()) {
        try {
          const stat = fs.statSync(abs);
          if (stat.size > MAX_FILE_BYTES) continue;
          out.push({
            absPath: abs,
            relPath: path.relative(root, abs),
            name: ent.name,
            size: stat.size,
            mtime: stat.mtimeMs,
            isMarkdown: ent.name.toLowerCase().endsWith(".md"),
          });
        } catch {
          /* ignore */
        }
      }
    }
  };
  walk(root, 0);
  out.sort((a, b) => b.mtime - a.mtime);
  return out;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

async function ensureFolders(app: App, folderPath: string): Promise<void> {
  const parts = normalizePath(folderPath).split("/").filter(Boolean);
  let cur = "";
  for (const part of parts) {
    cur = cur ? `${cur}/${part}` : part;
    if (!app.vault.getAbstractFileByPath(cur)) {
      try {
        await app.vault.createFolder(cur);
      } catch {
        /* 并发创建时忽略 */
      }
    }
  }
}

/** 把工作区文件复制进库中，返回库内路径（自动去重命名） */
export async function importFileIntoVault(
  app: App,
  importFolder: string,
  f: WorkspaceFile
): Promise<string> {
  const folder = normalizePath(importFolder || "DSH导入");
  const rel = normalizePath(f.relPath);
  const target = normalizePath(`${folder}/${rel}`);

  const ext = path.extname(target);
  const base = target.slice(0, -ext.length) || target;
  let candidate = target;
  let i = 1;
  while (app.vault.getAbstractFileByPath(candidate)) {
    candidate = `${base} ${i}${ext}`;
    i += 1;
  }

  const parent = candidate.includes("/") ? candidate.slice(0, candidate.lastIndexOf("/")) : "";
  if (parent) await ensureFolders(app, parent);

  if (f.isMarkdown) {
    const content = fs.readFileSync(f.absPath, "utf8");
    await app.vault.create(candidate, content);
  } else {
    const buf = fs.readFileSync(f.absPath);
    const arrayBuffer = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
    await app.vault.createBinary(candidate, arrayBuffer);
  }
  return candidate;
}

/** 在当前笔记光标处插入指向导入文件的链接 */
export async function insertLinkToActiveNote(app: App, vaultPath: string, displayName: string): Promise<void> {
  const view = app.workspace.getActiveViewOfType(MarkdownView);
  if (!view) {
    new Notice("当前没有打开的 Markdown 笔记，无法插入链接");
    return;
  }
  const editor = view.editor;
  const link = vaultPath.toLowerCase().endsWith(".md")
    ? `[[${vaultPath}|${displayName}]]`
    : `![[${vaultPath}]]`;
  editor.replaceSelection(link);
}
