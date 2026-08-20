import { MarkdownView, Notice, Plugin } from "obsidian";
import { DshRunner, type DetectResult } from "./dsh";
import {
  BUILTIN_TEMPLATES,
  DEFAULT_SETTINGS,
  DSHBridgeSettingTab,
  type DSHBridgeSettings,
} from "./settings";
import {
  detectDefaultWorkspace,
  listSessions,
  resolveDshHome,
  type SessionMeta,
} from "./paths";
import { importFileIntoVault, type WorkspaceFile } from "./importer";
import { PromptModal, type TaskMode, type TaskRequest } from "./modals/prompt-modal";
import { ResultModal, type TaskContext } from "./modals/result-modal";
import { WorkspaceImportModal } from "./modals/workspace-modal";
import { SessionsImportModal } from "./modals/sessions-modal";

interface PluginData {
  settings: DSHBridgeSettings;
  imported: Record<string, number>;
}

export default class DSHBridgePlugin extends Plugin {
  settings: DSHBridgeSettings = { ...DEFAULT_SETTINGS };
  /** 已导入的工作区文件（绝对路径 → 时间戳） */
  imported: Record<string, number> = {};

  private runner!: DshRunner;
  private statusItem!: HTMLElement;
  private statusTimer: number | null = null;

  async onload(): Promise<void> {
    await this.loadSettings();
    this.runner = this.createRunner();

    this.statusItem = this.addStatusBarItem();
    this.statusItem.addClass("dsh-bridge-status");
    this.statusText("DSH 未检测");

    this.addSettingTab(new DSHBridgeSettingTab(this.app, this));

    this.addRibbonIcon("bot", "DSH Bridge：撰写 / 修正文档", () => this.openPrompt("write"));
    this.addRibbonIcon("download", "DSH Bridge：导入 DSH 生成的内容", () => {
      new WorkspaceImportModal(this).open();
    });

    this.addCommand({
      id: "dsh-write",
      name: "撰写文档（DSH）",
      callback: () => this.openPrompt("write"),
    });
    this.addCommand({
      id: "dsh-continue",
      name: "续写文档（DSH）",
      editorCallback: () => this.openPrompt("continue"),
    });
    this.addCommand({
      id: "dsh-revise",
      name: "修正 / 润色文档（DSH）",
      editorCallback: () => this.openPrompt("revise"),
    });
    this.addCommand({
      id: "dsh-custom",
      name: "自定义任务（DSH）",
      callback: () => this.openPrompt("custom"),
    });
    this.addCommand({
      id: "dsh-import-workspace",
      name: "导入 DSH 工作区文件",
      callback: () => new WorkspaceImportModal(this).open(),
    });
    this.addCommand({
      id: "dsh-import-sessions",
      name: "从 DSH 会话导入",
      callback: () => new SessionsImportModal(this).open(),
    });
    this.addCommand({
      id: "dsh-detect",
      name: "检测 DSH 环境",
      callback: () => void this.detectEnvironment(true),
    });

    if (this.settings.autoDetect) {
      void this.detectEnvironment(false);
    }
  }

  onunload(): void {
    if (this.statusTimer !== null) window.clearTimeout(this.statusTimer);
  }

  createRunner(): DshRunner {
    return new DshRunner({
      nodePath: this.settings.nodePath,
      dshCliPath: this.settings.dshCliPath,
      dshHome: this.settings.dshHome,
      cwd: this.settings.workspacePath || undefined,
      timeoutMs: this.settings.timeoutMinutes * 60_000,
    });
  }

  async loadSettings(): Promise<void> {
    const data = (await this.loadData()) as PluginData | null;
    this.settings = { ...DEFAULT_SETTINGS, ...(data?.settings ?? {}) };
    this.imported = data?.imported ?? {};
  }

  async saveSettings(): Promise<void> {
    this.runner = this.createRunner();
    await this.saveData({ settings: this.settings, imported: this.imported });
  }

  // ---- 状态栏 ----

  statusText(text: string): void {
    this.statusItem.setText(text);
    if (this.statusTimer !== null) window.clearTimeout(this.statusTimer);
    if (text !== "DSH 就绪") {
      this.statusTimer = window.setTimeout(() => this.statusItem.setText("DSH 就绪"), 90_000);
    }
  }

  // ---- DSH 路径解析 ----

  resolveDshHome(): string {
    return resolveDshHome(this.settings.dshHome);
  }

  resolveWorkspace(): string {
    return this.settings.workspacePath || detectDefaultWorkspace(this.resolveDshHome());
  }

  listDshSessions(): SessionMeta[] {
    return listSessions(this.resolveDshHome());
  }

  isImported(absPath: string): boolean {
    return !!this.imported[absPath];
  }

  markImported(absPath: string): void {
    this.imported[absPath] = Date.now();
  }

  // ---- 环境检测 ----

  async detectEnvironment(force: boolean): Promise<DetectResult> {
    this.statusText("检测 DSH 环境…");
    const res = await this.runner.detect(force);
    if (res.ok) {
      if (!this.settings.nodePath) this.settings.nodePath = res.nodePath;
      if (!this.settings.dshCliPath) this.settings.dshCliPath = res.dshBin || res.dshCmd;
      if (!this.settings.workspacePath) {
        const ws = detectDefaultWorkspace(this.resolveDshHome());
        if (ws) this.settings.workspacePath = ws;
      }
      await this.saveSettings();
      this.statusText("DSH 就绪");
      if (force) new Notice(`DSH 环境检测成功\nNode: ${res.nodePath}\ndsh: ${res.dshBin || res.dshCmd}`);
    } else {
      this.statusText("DSH 未就绪");
      if (force) new Notice(`DSH 环境检测失败：\n${res.errors.join("\n")}`, 10000);
    }
    return res;
  }

  // ---- 任务 ----

  openPrompt(mode: TaskMode): void {
    new PromptModal(this, mode).open();
  }

  /**
   * 运行一次 DSH 任务：收集文档内容 → 构建 headless 任务 → 运行 → 弹出结果。
   */
  async runTask(request: TaskRequest): Promise<void> {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view) {
      new Notice("请先打开一个 Markdown 笔记");
      return;
    }
    const editor = view.editor;
    const selection = editor.getSelection();
    const content =
      request.useSelection && selection ? selection : editor.getValue();
    const template =
      request.template ||
      this.settings.templates[request.mode] ||
      BUILTIN_TEMPLATES[request.mode] ||
      BUILTIN_TEMPLATES.write;

    const workspace = this.resolveWorkspace();
    const envCheck = await this.runner.detect(false);
    if (!envCheck.ok) {
      new Notice(`DSH 环境未就绪：\n${envCheck.errors.join("\n")}`, 10000);
      return;
    }

    const { task, cleanup } = await this.runner.buildTask(
      template,
      content,
      request.instruction,
      workspace || process.cwd()
    );
    const startedAt = Date.now();
    this.statusText("DSH 运行中…");
    const notice = new Notice("DSH 正在处理（可通过状态栏查看进度），完成后自动弹出结果…", 0);

    let lastStderr = "";
    const result = await this.runner.runHeadless(task, {
      cwd: workspace || process.cwd(),
      onStderr: (chunk) => {
        const lines = chunk.split(/\r?\n/).filter(Boolean);
        if (lines.length > 0) lastStderr = lines[lines.length - 1];
        if (lastStderr) this.statusText(`DSH：${lastStderr.slice(0, 36)}`);
      },
    });
    notice.hide();
    cleanup?.();

    if (result.timedOut) {
      this.statusText("DSH 任务超时");
      new Notice("任务超时已终止，可在设置中调大超时时间", 8000);
      return;
    }
    if (!result.ok) {
      this.statusText("DSH 任务失败");
      const errText = result.stderr || lastStderr || "未知错误";
      new Notice(`DSH 任务失败：${errText.slice(0, 500)}`, 10000);
      return;
    }
    this.statusText("DSH 完成");
    new ResultModal(this, result, {
      request,
      editor,
      file: view.file,
      hadSelection: !!selection && request.useSelection,
      startedAt,
    } satisfies TaskContext).open();
  }

  // ---- 导入 ----

  async importWorkspaceFile(f: WorkspaceFile): Promise<string> {
    return importFileIntoVault(this.app, this.settings.importFolder, f);
  }
}
