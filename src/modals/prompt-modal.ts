import { App, Modal, Setting } from "obsidian";
import type DSHBridgePlugin from "../main";
import { BUILTIN_TEMPLATES } from "../settings";

export type TaskMode = "write" | "continue" | "revise" | "custom";

export const MODE_LABELS: Record<TaskMode, string> = {
  write: "撰写文档",
  continue: "续写文档",
  revise: "修正 / 润色文档",
  custom: "自定义任务",
};

export interface TaskRequest {
  mode: TaskMode;
  template: string;
  instruction: string;
  /** true = 只处理当前选区；false = 整篇文档 */
  useSelection: boolean;
}

/** 收集任务参数：任务类型、模板、指令、处理范围 */
export class PromptModal extends Modal {
  private mode: TaskMode = "write";
  private template = BUILTIN_TEMPLATES.write;
  private instruction = "";
  private useSelection = false;

  constructor(
    private plugin: DSHBridgePlugin,
    private initialMode: TaskMode = "write"
  ) {
    super(plugin.app);
    this.mode = initialMode;
    this.template = this.templateFor(initialMode);
  }

  private templateFor(mode: TaskMode): string {
    if (mode === "custom") {
      const all = { ...BUILTIN_TEMPLATES, ...this.plugin.settings.templates };
      const first = Object.keys(all)[0];
      return first ? all[first] : "";
    }
    return this.plugin.settings.templates[mode] ?? BUILTIN_TEMPLATES[mode];
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("dsh-bridge-modal");
    contentEl.createEl("h2", { text: "DSH 任务" });

    const allTemplates = { ...BUILTIN_TEMPLATES, ...this.plugin.settings.templates };

    new Setting(contentEl)
      .setName("任务类型")
      .addDropdown((dd) => {
        for (const [key, label] of Object.entries(MODE_LABELS)) {
          dd.addOption(key, label);
        }
        dd.setValue(this.mode).onChange(async (v: TaskMode) => {
          this.mode = v;
          this.template = this.templateFor(v);
          templateSelect.setValue(this.template);
          templateSetting.settingEl.style.display = v === "custom" ? "" : "none";
        });
      });

    let templateSelect: any = null;
    const templateSetting = new Setting(contentEl)
      .setName("模板")
      .addDropdown((dd) => {
        templateSelect = dd;
        for (const [key, value] of Object.entries(allTemplates)) {
          dd.addOption(key, key);
        }
        dd.setValue(Object.keys(allTemplates).find((k) => allTemplates[k] === this.template) ?? "write");
        dd.onChange((key) => {
          this.template = allTemplates[key] ?? "";
        });
      });
    if (this.mode !== "custom") templateSetting.settingEl.style.display = "none";

    new Setting(contentEl)
      .setName("指令")
      .setDesc("对模型的额外要求，例如：以中文正式风格写作、控制在 800 字以内。")
      .addTextArea((ta) => {
        ta.setPlaceholder("（可选）具体写作/修改要求…");
        ta.setValue(this.instruction);
        ta.onChange((v) => (this.instruction = v));
        ta.inputEl.rows = 4;
        ta.inputEl.addClass("dsh-bridge-input-wide");
      });

    new Setting(contentEl)
      .setName("处理范围")
      .setDesc("任务基于当前选区还是整篇文档。")
      .addDropdown((dd) => {
        dd.addOption("selection", "当前选区");
        dd.addOption("full", "整篇文档");
        dd.setValue("full").onChange((v) => (this.useSelection = v === "selection"));
      });

    new Setting(contentEl).addButton((btn) =>
      btn
        .setButtonText("开始运行")
        .setCta()
        .onClick(async () => {
          this.close();
          await this.plugin.runTask({
            mode: this.mode,
            template: this.template,
            instruction: this.instruction.trim(),
            useSelection: this.useSelection,
          });
        })
    );
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
