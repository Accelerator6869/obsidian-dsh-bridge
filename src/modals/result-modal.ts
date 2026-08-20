import {
  Editor,
  MarkdownRenderer,
  MarkdownView,
  Modal,
  Notice,
  Setting,
  TFile,
  normalizePath,
} from "obsidian";

/** Obsidian 全局暴露的 moment（用于默认文件名） */
const momentNow = () => (window as any).moment?.().format("YYYY-MM-DD HHmm") ?? String(Date.now());
import type DSHBridgePlugin from "../main";
import type { RunResult } from "../dsh";
import { MODE_LABELS, type TaskRequest } from "./prompt-modal";

export interface TaskContext {
  request: TaskRequest;
  editor: Editor | null;
  file: TFile | null;
  hadSelection: boolean;
  startedAt: number;
}

/** 结果预览：预览/源码切换 + 应用动作（替换选区、插入、追加、新建笔记、复制、重新生成） */
export class ResultModal extends Modal {
  private view: "preview" | "source" = "preview";
  private bodyEl: HTMLElement;
  private filename = "";

  constructor(
    private plugin: DSHBridgePlugin,
    private result: RunResult,
    private ctx: TaskContext
  ) {
    super(plugin.app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("dsh-bridge-modal", "dsh-bridge-result");

    const modeLabel = MODE_LABELS[this.ctx.request.mode] ?? "任务";
    const sec = Math.round(this.result.ms / 1000);
    contentEl.createEl("h2", {
      text: `${modeLabel} · ${this.result.ok ? "完成" : "失败"}（${sec}s）`,
    });

    const tabs = contentEl.createDiv({ cls: "dsh-bridge-tabs" });
    const makeTab = (label: string, key: "preview" | "source") => {
      const el = tabs.createEl("button", { text: label, cls: "dsh-bridge-tab" });
      if (key === this.view) el.addClass("is-active");
      el.addEventListener("click", () => {
        this.view = key;
        tabs.querySelectorAll(".dsh-bridge-tab").forEach((t) => t.removeClass("is-active"));
        el.addClass("is-active");
        this.renderBody();
      });
    };
    makeTab("预览", "preview");
    makeTab("Markdown 源码", "source");

    this.bodyEl = contentEl.createDiv({ cls: "dsh-bridge-result-body" });
    this.renderBody();

    contentEl.createEl("h3", { text: "应用到" });

    const actions = contentEl.createDiv({ cls: "dsh-bridge-actions" });
    this.makeButton(actions, "替换选区", () =>
      this.applyToEditor((editor) => {
        if (!this.ctx.hadSelection) new Notice("当前没有选区，将插入到光标处");
        editor.replaceSelection(this.result.text);
      })
    );
    this.makeButton(actions, "插入到光标处", () =>
      this.applyToEditor((editor) => editor.replaceSelection(this.result.text))
    );
    this.makeButton(actions, "追加到文末", () =>
      this.applyToEditor((editor) => {
        const end = editor.offsetToPos(editor.getValue().length);
        editor.replaceRange("\n\n" + this.result.text + "\n", end);
      })
    );
    this.makeButton(actions, "保存为新笔记", () => this.promptNewNote());
    this.makeButton(actions, "复制全文", () => {
      navigator.clipboard.writeText(this.result.text).then(
        () => new Notice("已复制"),
        () => new Notice("复制失败")
      );
    });
    this.makeButton(actions, "重新生成", () => {
      this.close();
      void this.plugin.runTask(this.ctx.request);
    });
  }

  private makeButton(parent: HTMLElement, label: string, onClick: () => void): void {
    const btn = parent.createEl("button", { text: label, cls: "mod-cta dsh-bridge-btn" });
    btn.addEventListener("click", () => {
      try {
        onClick();
        this.close();
      } catch (error) {
        new Notice(`操作失败：${error instanceof Error ? error.message : String(error)}`);
      }
    });
  }

  private applyToEditor(fn: (editor: Editor) => void): void {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    const editor = view?.editor ?? this.ctx.editor;
    if (!editor) {
      new Notice("没有可编辑的笔记");
      return;
    }
    fn(editor);
    new Notice("已应用");
  }

  private renderBody(): void {
    this.bodyEl.empty();
    if (this.view === "source") {
      this.bodyEl.createEl("pre", { text: this.result.text, cls: "dsh-bridge-source" });
      return;
    }
    if (!this.result.text.trim()) {
      this.bodyEl.createEl("p", { text: "（空结果）", cls: "dsh-bridge-muted" });
      return;
    }
    const container = this.bodyEl.createDiv();
    void MarkdownRenderer.render(
      this.app,
      this.result.text,
      container,
      this.ctx.file?.path ?? "",
      this.plugin
    );
  }

  private promptNewNote(): void {
    const { contentEl } = this;
    const form = contentEl.createDiv({ cls: "dsh-bridge-new-note" });
    form.createEl("h3", { text: "保存为新笔记" });
    const now = momentNow();
    const modeName = MODE_LABELS[this.ctx.request.mode] ?? "任务";
    const base = normalizePath(`${this.plugin.settings.importFolder}/${modeName}`);
    this.filename = `${base}/${now} ${modeName}.md`;

    new Setting(form)
      .setName("笔记路径")
      .addText((text) => {
        text.setValue(this.filename).onChange((v) => (this.filename = v.trim()));
        text.inputEl.addClass("dsh-bridge-input-wide");
      });

    new Setting(form).addButton((btn) =>
      btn.setButtonText("保存").setCta().onClick(async () => {
        try {
          const path = normalizePath(this.filename || `${base}/未命名.md`);
          if (this.app.vault.getAbstractFileByPath(path)) {
            new Notice("该路径已存在，请换一个名字");
            return;
          }
          const frontmatter = [
            "---",
            "title: " + JSON.stringify(modeName),
            "source: dsh-bridge",
            "created: " + momentNow(),
            "instruction: " + JSON.stringify(this.ctx.request.instruction || ""),
            "---",
            "",
          ].join("\n");
          await this.app.vault.create(path, frontmatter + this.result.text + "\n");
          new Notice(`已保存：${path}`);
          this.close();
        } catch (error) {
          new Notice(`保存失败：${error instanceof Error ? error.message : String(error)}`);
        }
      })
    );
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
