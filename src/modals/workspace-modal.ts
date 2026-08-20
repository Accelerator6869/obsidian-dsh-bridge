import { App, Modal, Notice, Setting } from "obsidian";
import type DSHBridgePlugin from "../main";
import { formatBytes, insertLinkToActiveNote, scanWorkspace, type WorkspaceFile } from "../importer";

/** 导入 DSH 工作区文件：搜索、多选、导入为笔记或插入链接 */
export class WorkspaceImportModal extends Modal {
  private files: WorkspaceFile[] = [];
  private filtered: WorkspaceFile[] = [];
  private search = "";
  private onlyNew = true;
  private selected = new Set<string>();
  private listEl!: HTMLElement;

  constructor(private plugin: DSHBridgePlugin) {
    super(plugin.app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("dsh-bridge-modal", "dsh-bridge-workspace");

    const ws = this.plugin.resolveWorkspace();
    contentEl.createEl("h2", { text: "导入 DSH 工作区文件" });
    contentEl.createEl("p", {
      text: `工作区：${ws || "（未配置）"}`,
      cls: "dsh-bridge-muted",
    });
    if (!ws) {
      contentEl.createEl("p", {
        text: "请先在设置中配置 DSH 工作区路径，或在命令面板运行“检测 DSH 环境”。",
        cls: "dsh-bridge-warn",
      });
      return;
    }
    this.files = scanWorkspace(ws);

    new Setting(contentEl)
      .setName("搜索")
      .addText((text) => {
        text.setPlaceholder("按文件名过滤…");
        text.onChange((v) => {
          this.search = v.trim().toLowerCase();
          this.applyFilter();
        });
      })
      .addToggle((toggle) =>
        toggle
          .setValue(this.onlyNew)
          .setTooltip("仅显示未导入的文件")
          .onChange((v) => {
            this.onlyNew = v;
            this.applyFilter();
          })
      );

    const btnRow = contentEl.createDiv({ cls: "dsh-bridge-actions" });
    this.makeButton(btnRow, "全选", () => {
      for (const f of this.filtered) this.selected.add(f.absPath);
      this.renderList();
    });
    this.makeButton(btnRow, "清空", () => {
      this.selected.clear();
      this.renderList();
    });

    this.listEl = contentEl.createDiv({ cls: "dsh-bridge-file-list" });
    this.applyFilter();

    const footer = contentEl.createDiv({ cls: "dsh-bridge-actions dsh-bridge-footer" });
    const count = () => this.selected.size;
    this.makeButton(footer, `导入为笔记（${count()}）`, () => void this.doImport(true), true);
    this.makeButton(footer, "插入链接到当前笔记", () => void this.doImport(false));
    this.makeButton(footer, "取消", () => this.close());
  }

  private makeButton(parent: HTMLElement, label: string, onClick: () => void, cta = false): void {
    const btn = parent.createEl("button", {
      text: label,
      cls: cta ? "mod-cta dsh-bridge-btn" : "dsh-bridge-btn",
    });
    btn.addEventListener("click", onClick);
  }

  private applyFilter(): void {
    this.filtered = this.files.filter((f) => {
      if (this.onlyNew && this.plugin.isImported(f.absPath)) return false;
      if (this.search && !f.name.toLowerCase().includes(this.search)) return false;
      return true;
    });
    this.renderList();
  }

  private renderList(): void {
    this.listEl.empty();
    if (this.filtered.length === 0) {
      this.listEl.createEl("p", { text: "（没有匹配的文件）", cls: "dsh-bridge-muted" });
      return;
    }
    for (const f of this.filtered) {
      const imported = this.plugin.isImported(f.absPath);
      const row = this.listEl.createDiv({
        cls: "dsh-bridge-file-row" + (this.selected.has(f.absPath) ? " is-selected" : ""),
      });
      const cb = row.createEl("input", { type: "checkbox" });
      cb.checked = this.selected.has(f.absPath);
      cb.addEventListener("change", () => {
        if (cb.checked) this.selected.add(f.absPath);
        else this.selected.delete(f.absPath);
        row.toggleClass("is-selected", cb.checked);
      });
      const nameEl = row.createDiv({ cls: "dsh-bridge-file-name" });
      nameEl.createEl("span", { text: f.name });
      nameEl.createEl("small", {
        text: `  ${f.relPath} · ${formatBytes(f.size)} · ${new Date(f.mtime).toLocaleString()}`,
      });
      if (imported) {
        row.createEl("span", { text: "已导入", cls: "dsh-bridge-badge" });
      }
    }
  }

  private async doImport(asNotes: boolean): Promise<void> {
    const selected = this.filtered.filter((f) => this.selected.has(f.absPath));
    if (selected.length === 0) {
      new Notice("未选择任何文件");
      return;
    }
    let ok = 0;
    const fails: string[] = [];
    for (const f of selected) {
      try {
        const vaultPath = await this.plugin.importWorkspaceFile(f);
        this.plugin.markImported(f.absPath);
        if (!asNotes) await insertLinkToActiveNote(this.app, vaultPath, f.name);
        ok += 1;
      } catch (error) {
        fails.push(`${f.relPath}：${error instanceof Error ? error.message : String(error)}`);
      }
    }
    await this.plugin.saveSettings();
    new Notice(
      asNotes ? `已导入 ${ok} 个文件为笔记${fails.length ? `，失败 ${fails.length} 个` : ""}` : `已插入 ${ok} 个链接${fails.length ? `，失败 ${fails.length} 个` : ""}`,
      8000
    );
    if (fails.length > 0) console.error("[dsh-bridge] 导入失败：", fails);
    this.applyFilter();
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
