import { spawn, execFile } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

/**
 * DSH 运行器：定位 Node.js 与 dsh CLI，并以 `dsh --profile headless` 方式
 * 执行一次性任务（撰写/修正文档）。headless 模式只把最终助手消息文本
 * 打印到 stdout 后退出，非常适合 Obsidian 插件集成。
 */

export interface DetectResult {
  ok: boolean;
  nodePath: string;
  /** 解析出的 @deepseek-ai/dsh/lib/bin.js 绝对路径（首选执行方式） */
  dshBin: string;
  /** dsh 命令本身（.cmd 等），在无法解析 bin.js 时作为兜底 */
  dshCmd: string;
  errors: string[];
}

export interface RunResult {
  ok: boolean;
  text: string;
  stderr: string;
  code: number | null;
  ms: number;
  timedOut: boolean;
}

/** Windows 单条命令行参数总长的安全阈值（~32K 限制，留余量） */
export const MAX_ARGV_CHARS = 24000;

export interface RunnerOptions {
  nodePath?: string;
  dshCliPath?: string;
  dshHome?: string;
  timeoutMs?: number;
  /** 运行 headless 的工作目录（agent 的工作区） */
  cwd?: string;
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
}

function runWhere(cmd: string): Promise<string[]> {
  return new Promise((resolve) => {
    execFile(
      "where.exe",
      [cmd],
      { windowsHide: true },
      (error, stdout) => {
        if (error) return resolve([]);
        resolve(
          stdout
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter(Boolean)
        );
      }
    );
  });
}

function isNodeBinary(p: string): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const child = spawn(p, ["--version"], {
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      let out = "";
      child.stdout.on("data", (d) => (out += String(d)));
      child.on("error", () => resolve(false));
      child.on("close", () => resolve(out.trim().startsWith("v")));
    } catch {
      resolve(false);
    }
  });
}

/** 从 npm 生成的 .cmd shim 中解析出真实 bin.js 路径 */
function resolveBinFromCmd(cmdPath: string): string | null {
  try {
    const content = fs.readFileSync(cmdPath, "utf8");
    const cmdDir = path.dirname(cmdPath);
    const quoted = content.match(/"([^"]+\.js)"/g) ?? [];
    for (const q of quoted) {
      // 展开批处理变量 %dp0% / %~dp0（指 cmd 所在目录）
      let p = q.replace(/"/g, "").replace(/%dp0%/gi, cmdDir).replace(/%~dp0/gi, cmdDir);
      if (!path.isAbsolute(p)) p = path.resolve(cmdDir, p);
      if (fs.existsSync(p) && p.toLowerCase().includes("dsh") && p.endsWith(".js")) {
        return p;
      }
    }
    // 兜底：在 cmd 所在目录的 node_modules 下找 dsh
    const guess = path.join(cmdDir, "node_modules", "@deepseek-ai", "dsh", "lib", "bin.js");
    if (fs.existsSync(guess)) return guess;
  } catch {
    /* ignore */
  }
  return null;
}

export class DshRunner {
  private cachedNode: string | null = null;
  private cachedBin: string | null = null;
  private cachedCmd: string | null = null;
  private lastErrors: string[] = [];

  constructor(private opts: RunnerOptions = {}) {}

  /** 最近一次检测的错误信息（用于展示） */
  get errors(): string[] {
    return this.lastErrors;
  }

  async detect(force = false): Promise<DetectResult> {
    if (!force && this.cachedNode && (this.cachedBin || this.cachedCmd)) {
      return {
        ok: true,
        nodePath: this.cachedNode,
        dshBin: this.cachedBin ?? "",
        dshCmd: this.cachedCmd ?? "",
        errors: [],
      };
    }
    this.lastErrors = [];

    let nodePath = (this.opts.nodePath ?? "").trim();
    if (nodePath && !fs.existsSync(nodePath)) {
      this.lastErrors.push(`配置的 Node 路径不存在：${nodePath}`);
      nodePath = "";
    }
    if (nodePath && !(await isNodeBinary(nodePath))) {
      this.lastErrors.push(`配置的 Node 路径不是有效 Node：${nodePath}`);
      nodePath = "";
    }
    if (!nodePath) {
      const candidates = [
        "E:\\Program Files\\nodejs\\node.exe",
        "C:\\Program Files\\nodejs\\node.exe",
        path.join(process.env.ProgramFiles ?? "C:\\Program Files", "nodejs", "node.exe"),
        path.join(process.env["ProgramFiles(x86)"] ?? "", "nodejs", "node.exe"),
        path.join(process.env.APPDATA ?? "", "npm", "node.exe"),
        path.join(os.homedir(), "scoop", "apps", "nodejs", "current", "node.exe"),
      ].filter(Boolean);
      for (const c of candidates) {
        if (fs.existsSync(c) && (await isNodeBinary(c))) {
          nodePath = c;
          break;
        }
      }
      if (!nodePath) {
        const fromWhere = await runWhere("node");
        for (const p of fromWhere) {
          const exe = p.toLowerCase().endsWith("node.exe") ? p : null;
          if (exe && fs.existsSync(exe) && (await isNodeBinary(exe))) {
            nodePath = exe;
            break;
          }
        }
      }
      if (!nodePath) this.lastErrors.push("未找到 Node.js，请在设置中手动填写 node.exe 路径");
    }

    let dshCli = (this.opts.dshCliPath ?? "").trim();
    let dshCmd = "";
    let dshBin = "";
    if (dshCli && fs.existsSync(dshCli)) {
      if (dshCli.toLowerCase().endsWith(".js")) dshBin = dshCli;
      else dshCmd = dshCli;
    } else if (dshCli) {
      this.lastErrors.push(`配置的 dsh 路径不存在：${dshCli}`);
      dshCli = "";
    }
    if (!dshCmd && !dshBin) {
      const candidates: string[] = [
        "C:\\Program Files\\nodejs\\node_global\\dsh.cmd",
        path.join(process.env.APPDATA ?? "", "npm", "dsh.cmd"),
        path.join(process.env.APPDATA ?? "", "npm", "dsh"),
      ];
      for (const c of candidates) {
        if (fs.existsSync(c)) {
          dshCmd = c;
          break;
        }
      }
      if (!dshCmd) {
        const fromWhere = await runWhere("dsh");
        if (fromWhere.length > 0) dshCmd = fromWhere[0];
      }
    }
    if (dshCmd) {
      const bin = resolveBinFromCmd(dshCmd);
      if (bin) dshBin = bin;
    }
    if (!dshCmd && !dshBin) {
      // 通过 npm root -g 定位
      if (nodePath) {
        const root = await new Promise<string | null>((resolve) => {
          execFile(
            nodePath,
            [path.join(path.dirname(nodePath), "node_modules", "npm", "bin", "npm-cli.js"), "root", "-g"],
            { windowsHide: true },
            (err, stdout) => resolve(err ? null : stdout.trim())
          );
        });
        if (root) {
          const guess = path.join(root, "@deepseek-ai", "dsh", "lib", "bin.js");
          if (fs.existsSync(guess)) dshBin = guess;
        }
      }
    }
    if (!dshCmd && !dshBin) this.lastErrors.push("未找到 dsh CLI，请确认已全局安装 @deepseek-ai/dsh 或在设置中填写路径");

    this.cachedNode = nodePath || null;
    this.cachedBin = dshBin || null;
    this.cachedCmd = dshCmd || null;

    return {
      ok: !!(nodePath && (dshBin || dshCmd)),
      nodePath,
      dshBin,
      dshCmd,
      errors: this.lastErrors,
    };
  }

  /** 当前解析到的 dsh 描述（未检测时返回空对象） */
  get detected(): { nodePath: string; dshBin: string; dshCmd: string } {
    return {
      nodePath: this.cachedNode ?? "",
      dshBin: this.cachedBin ?? "",
      dshCmd: this.cachedCmd ?? "",
    };
  }

  /**
   * 执行一次 headless 任务。
   * @param task 任务文本（写入/修正指令 + 文档内容）
   * @returns 最终助手消息文本（stdout）
   */
  async runHeadless(task: string, opts: RunnerOptions = {}): Promise<RunResult> {
    const detect = await this.detect();
    if (!detect.ok) {
      return {
        ok: false,
        text: "",
        stderr: detect.errors.join("\n"),
        code: null,
        ms: 0,
        timedOut: false,
      };
    }
    const nodePath = opts.nodePath || detect.nodePath;
    const bin = opts.dshCliPath?.toLowerCase().endsWith(".js")
      ? opts.dshCliPath
      : detect.dshBin || null;
    const cmd = !bin ? detect.dshCmd : null;

    const cwd = opts.cwd || this.opts.cwd || process.cwd();
    const dshHome = opts.dshHome || this.opts.dshHome || "";
    const timeoutMs = opts.timeoutMs || this.opts.timeoutMs || 15 * 60 * 1000;

    const env: NodeJS.ProcessEnv = { ...process.env };
    if (dshHome) env.DSH_HOME = dshHome;

    const started = Date.now();
    return await new Promise<RunResult>((resolve) => {
      let child;
      try {
        if (bin) {
          child = spawn(nodePath, [bin, "--profile", "headless", task], {
            cwd,
            env,
            windowsHide: true,
            stdio: ["ignore", "pipe", "pipe"],
          });
        } else if (cmd) {
          child = spawn("cmd.exe", ["/d", "/s", "/c", `"${cmd}" --profile headless "${task}"`], {
            cwd,
            env,
            windowsHide: true,
            stdio: ["ignore", "pipe", "pipe"],
          });
        } else {
          resolve({ ok: false, text: "", stderr: "未找到 dsh CLI", code: null, ms: 0, timedOut: false });
          return;
        }
      } catch (error) {
        resolve({
          ok: false,
          text: "",
          stderr: `启动失败：${error instanceof Error ? error.message : String(error)}`,
          code: null,
          ms: 0,
          timedOut: false,
        });
        return;
      }

      let stdout = "";
      let stderr = "";
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        if (child.pid != null) killTree(child.pid);
      }, timeoutMs);

      child.stdout?.on("data", (d: Buffer) => {
        const s = String(d);
        stdout += s;
        opts.onStdout?.(s);
      });
      child.stderr?.on("data", (d: Buffer) => {
        const s = String(d);
        stderr += s;
        opts.onStderr?.(s);
      });
      child.on("error", (err) => {
        clearTimeout(timer);
        resolve({
          ok: false,
          text: "",
          stderr: `进程错误：${err.message}`,
          code: null,
          ms: Date.now() - started,
          timedOut,
        });
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        resolve({
          ok: timedOut ? false : code === 0,
          text: stdout.trim(),
          stderr: stderr.trim(),
          code,
          ms: Date.now() - started,
          timedOut,
        });
      });
    });
  }

  /** 构建传给 headless 的任务文本；超大内容走临时文件方案 */
  async buildTask(
    template: string,
    content: string,
    instruction: string,
    workspacePath: string
  ): Promise<{ task: string; cleanup?: () => void }> {
    let task = template
      .replace(/\{instruction\}/g, instruction || "（无额外要求）")
      .replace(/\{content\}/g, content || "（无内容）");
    if (task.length <= MAX_ARGV_CHARS) return { task };

    // 内容过大：写入工作区临时文件，让 agent 用 read 工具读取
    const dir = path.join(workspacePath, ".obsidian-bridge");
    fs.mkdirSync(dir, { recursive: true });
    const inputFile = path.join(dir, `input-${Date.now()}.md`);
    fs.writeFileSync(inputFile, content, "utf8");
    const shortTask = template
      .replace(/\{instruction\}/g, instruction || "（无额外要求）")
      .replace(/\{content\}/g, `请用 read 工具读取文件 ${JSON.stringify(inputFile)} 的内容，把它视为“文档内容”。`);
    return {
      task: shortTask,
      cleanup: () => {
        try {
          fs.unlinkSync(inputFile);
        } catch {
          /* ignore */
        }
      },
    };
  }
}

/** 在 Windows 上强制结束进程树 */
function killTree(pid: number): void {
  try {
    spawn("taskkill.exe", ["/pid", String(pid), "/T", "/F"], {
      windowsHide: true,
      stdio: "ignore",
    });
  } catch {
    /* ignore */
  }
}
