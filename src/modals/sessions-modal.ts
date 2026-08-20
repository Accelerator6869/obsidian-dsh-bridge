import { MarkdownRenderer, Modal, Notice, Setting, normalizePath } from "obsidian";
import type DSHBridgePlugin from "../main";
import { formatTime, type SessionMeta } from "../paths";
import { readSessionFile, type SessionContent } from "../sessions";

/** 从 DSH 会话导入：会话列表 → 详情（问题/最终回答/工具）→ 导入为笔记或复制 */
export class SessionsImportModal extends Modal {
  private sessions: SessionMeta[] = [];
  private filtered: SessionMeta[] = [];
  private search = "";
  private listEl!: HTMLElement;

  constructor(private plugin: DSHBridgePlugin) {
    super(plugin.app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("dsh-bridge-modal", "dsh-bridge-sessions");

    const dshHome = this.plugin.resolveDshHome();
    contentEl.createEl("h2", { text: "从 DSH 会话导入" });
    contentEl.createEl("p", { text: `DSH 数据目录：${dshHome}`, cls: "dsh-bridge-muted" });

    this.sessions = this.plugin.listDshSessions();
    if (this.sessions.length === 0) {
      contentEl.createEl("p", {
        text: "未找到任何会话。确认 DSH 数据目录正确，或先运行一次 DSH 任务。",
        cls: "dsh-bridge-warn",
      });
      return;
    }

    new Setting(contentEl).setName("搜索").addText((text) => {
      text.setPlaceholder("按标题 / 工作区 / 会话 ID 过滤…");
      text.onChange((v) => {
        this.search = v.trim().toLowerCase();
        this.applyFilter();
      });
    });

    this.listEl = contentEl.createDiv({ cls: "dsh-bridge-session-list" });
    this.applyFilter();
  }

  private applyFilter(): void {
    this.filtered = this.sessions.filter((s) => {
      if (!this.search) return true;
      const hay = `${s.title} ${s.workspacePath} ${s.id} ${s.cwd}`.toLowerCase();
      return hay.includes(this.search);
    });
    this.renderList();
  }

  private renderList(): void {
    this.listEl.empty();
    if (this.filtered.length === 0) {
      this.listEl.createEl("p", { text: "（没有匹配的会话）", cls: "dsh-bridge-muted" });
      return;
    }
    for (const s of this.filtered) {
      const row = this.listEl.createDiv({ cls: "dsh-bridge-session-row" });
      row.createEl("div", {
        text: s.title || "(无标题)",
        cls: "dsh-bridge-session-title",
      });
      row.createEl("small", {
        text: `${formatTime(s.createdAt)} · ${s.workspacePath || s.workspaceKey} · ${s.id}${
          s.turns ? ` · ${s.turns} 轮` : ""
        }${s.tokens ? ` · ${s.tokens} tokens` : ""}`,
        cls: "dsh-bridge-muted",
      });
      row.addEventListener("click", () => this.openDetail(s));
    }
  }

  private openDetail(meta: SessionMeta): void {
    const { contentEl } = this;
    contentEl.empty();

    contentEl.createEl("h2", { text: meta.title || meta.id });
    contentEl.createEl("p", {
      text: `${formatTime(meta.createdAt)} · 工作区 ${meta.workspacePath || meta.workspaceKey} · ${meta.id}`,
      cls: "dsh-bridge-muted",
    });

    let content: SessionContent | null = null;
    try {
      content = readSessionFile(meta.file);
    } catch (error) {
      contentEl.createEl("p", {
        text: `读取会话失败：${error instanceof Error ? error.message : String(error)}`,
        cls: "dsh-bridge-warn",
      });
      this.backButton();
      return;
    }
    if (content) content.title = meta.title;

    const detail = contentEl.createDiv({ cls: "dsh-bridge-session-detail" });

    detail.createEl("h3", { text: "原始问题" });
    detail.createEl("pre", {
      text: content.prompt || "（无）",
      cls: "dsh-bridge-source",
    });

    detail.createEl("h3", { text: "最终回答" });
    if (content.finalAnswer.trim()) {
      const preview = detail.createDiv();
      void MarkdownRenderer.render(
        this.app,
        content.finalAnswer,
        preview,
        meta.workspacePath || "",
        this.plugin
      );
    } else {
      detail.createEl("p", { text: "（该会话没有最终文本回答）", cls: "dsh-bridge-muted" });
    }

    if (content.tools.length > 0) {
      detail.createEl("h3", { text: "使用的工具" });
      detail.createEl("p", { text: content.tools.join("、"), cls: "dsh-bridge-muted" });
    }

    if (content.turns.length > 1) {
      detail.createEl("h3", { text: "全部回答轮次" });
      content.turns.forEach((t, i) => {
        const block = detail.createDiv({ cls: "dsh-bridge-turn" });
        block.createEl("strong", { text: `第 ${i + 1} 轮` });
        block.createEl("pre", { text: t.slice(0, 2000) + (t.length > 2000 ? "\n…" : "") });
      });
    }

    const actions = contentEl.createDiv({ cls: "dsh-bridge-actions dsh-bridge-footer" });
    const saveBtn = actions.createEl("button", {
      text: "导入为笔记",
      cls: "mod-cta dsh-bridge-btn",
    });
    saveBtn.addEventListener("click", () => void this.importAsNote(meta, content));
    const copyBtn = actions.createEl("button", { text: "复制最终回答", cls: "dsh-bridge-btn" });
    copyBtn.addEventListener("click", () => {
      navigator.clipboard.writeText(content.finalAnswer).then(
        () => new Notice("已复制"),
        () => new Notice("复制失败")
      );
    });
    this.backButton();
  }

  private backButton(): void {
    const back = this.contentEl.createEl("button", {
      text: "← 返回列表",
      cls: "dsh-bridge-btn",
    });
    back.addEventListener("click", () => {
      this.contentEl.empty();
      this.onOpen();
    });
  }

  private async importAsNote(meta: SessionMeta, content: SessionContent): Promise<void> {
    try {
      const folder = normalizePath(
        `${this.plugin.settings.importFolder}/${this.plugin.settings.sessionFolder}`
      );
      const safeTitle = (meta.title || meta.id).replace(/[\\/:*?"<>|#^\[\]]/g, " ").trim() || meta.id;
      const filePath = normalizePath(`${folder}/${safeTitle}.md`);
      if (this.app.vault.getAbstractFileByPath(filePath)) {
        new Notice("同名笔记已存在，请重命名后再试");
        return;
      }
      const lines = [
        "---",
        `title: ${JSON.stringify(meta.title || meta.id)}`,
        "source: dsh-session",
        `session_id: "${meta.id}"`,
        `workspace: ${JSON.stringify(meta.workspacePath || meta.workspaceKey)}`,
        `created: ${JSON.stringify(formatTime(meta.createdAt))}`,
        content.tools.length > 0 ? `tools: [${content.tools.map((t) => JSON.stringify(t)).join(", ")}]` : "",
        "---",
        "",
        content.finalAnswer ? content.finalAnswer.trim() : content.prompt,
        "",
      ].filter((l) => l !== null);
      await this.app.vault.create(filePath, lines.join("\n"));
      new Notice(`已导入：${filePath}`);
      this.close();
    } catch (error) {
      new Notice(`导入失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
