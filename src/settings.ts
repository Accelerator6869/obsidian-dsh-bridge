import { App, Notice, PluginSettingTab, Setting } from "obsidian";
import type DSHBridgePlugin from "./main";

/** 内置任务模板（撰写 / 续写 / 修正）。{instruction} 为用户指令，{content} 为文档内容。 */
export const BUILTIN_TEMPLATES: Record<string, string> = {
  write:
    "请根据以下要求撰写文档（Markdown 格式）。\n要求：{instruction}\n\n【已有内容（可参考或扩写）】\n{content}\n\n直接输出完整的文档内容，不要输出任何解释、评论或多余说明。",
  continue:
    "请续写下面的文档，保持原有语言、风格与结构，自然衔接，不要重复已有内容。\n直接输出续写后的完整文档，不要输出任何解释。\n\n【已有内容】\n{content}",
  revise:
    "请修正并润色下面的文档：修正错别字与语法错误、改善表达与逻辑、保持原意和标题结构。\n直接输出修正后的完整文档，不要输出任何解释。\n\n【文档】\n{content}",
};

export interface DSHBridgeSettings {
  /** Node.js 可执行文件路径（留空自动检测） */
  nodePath: string;
  /** dsh CLI 路径（.cmd 或 @deepseek-ai/dsh/lib/bin.js，留空自动检测） */
  dshCliPath: string;
  /** DSH 工作区根目录（留空自动检测） */
  workspacePath: string;
  /** DSH 数据目录（留空默认 ~/.dsh） */
  dshHome: string;
  /** 导入 DSH 工作区文件时写入库中的目标文件夹 */
  importFolder: string;
  /** 会话导入的子文件夹（位于 importFolder 下） */
  sessionFolder: string;
  /** headless 任务超时（分钟） */
  timeoutMinutes: number;
  /** 启动时自动检测 DSH 环境 */
  autoDetect: boolean;
  /** 用户自定义模板（可覆盖内置键名） */
  templates: Record<string, string>;
}

export const DEFAULT_SETTINGS: DSHBridgeSettings = {
  nodePath: "",
  dshCliPath: "",
  workspacePath: "",
  dshHome: "",
  importFolder: "DSH导入",
  sessionFolder: "会话",
  timeoutMinutes: 15,
  autoDetect: true,
  templates: {},
};

export class DSHBridgeSettingTab extends PluginSettingTab {
  plugin: DSHBridgePlugin;

  constructor(app: App, plugin: DSHBridgePlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h2", { text: "DSH Bridge — 连接设置" });

    new Setting(containerEl)
      .setName("Node.js 路径")
      .setDesc("用于运行 dsh CLI。留空则自动检测（常见安装路径 / PATH）。")
      .addText((text) =>
        text
          .setPlaceholder("例如 E:\\Program Files\\nodejs\\node.exe")
          .setValue(this.plugin.settings.nodePath)
          .onChange(async (value) => {
            this.plugin.settings.nodePath = value.trim();
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("dsh CLI 路径")
      .setDesc("dsh 命令（dsh.cmd）或 @deepseek-ai/dsh 的 lib/bin.js 路径。留空自动检测。")
      .addText((text) =>
        text
          .setPlaceholder("例如 C:\\Program Files\\nodejs\\node_global\\dsh.cmd")
          .setValue(this.plugin.settings.dshCliPath)
          .onChange(async (value) => {
            this.plugin.settings.dshCliPath = value.trim();
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("DSH 工作区路径")
      .setDesc("DSH 生成文件的根目录（如 E:\\dsh_workspace）。留空自动从 DSH 数据中检测。")
      .addText((text) =>
        text
          .setPlaceholder("E:\\dsh_workspace")
          .setValue(this.plugin.settings.workspacePath)
          .onChange(async (value) => {
            this.plugin.settings.workspacePath = value.trim();
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("DSH 数据目录（DSH_HOME）")
      .setDesc("存放会话等数据的目录。留空默认 ~/.dsh。")
      .addText((text) =>
        text
          .setPlaceholder("C:\\Users\\<用户名>\\.dsh")
          .setValue(this.plugin.settings.dshHome)
          .onChange(async (value) => {
            this.plugin.settings.dshHome = value.trim();
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("导入文件夹")
      .setDesc("从 DSH 导入的内容在库中存放的顶层文件夹。")
      .addText((text) =>
        text
          .setValue(this.plugin.settings.importFolder)
          .onChange(async (value) => {
            this.plugin.settings.importFolder = value.trim() || "DSH导入";
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("任务超时（分钟）")
      .setDesc("单个 DSH 撰写 / 修正任务的超时时间。")
      .addText((text) =>
        text
          .setValue(String(this.plugin.settings.timeoutMinutes))
          .onChange(async (value) => {
            const n = parseInt(value, 10);
            if (!Number.isNaN(n) && n > 0) {
              this.plugin.settings.timeoutMinutes = n;
              await this.plugin.saveSettings();
            }
          })
      );

    new Setting(containerEl)
      .setName("环境检测")
      .setDesc("检查 Node.js 与 dsh CLI 是否可用，并回填自动检测到的路径。")
      .addButton((btn) =>
        btn.setButtonText("立即检测").setCta().onClick(async () => {
          const result = await this.plugin.detectEnvironment(true);
          const msg = result.ok
            ? `检测成功：\nNode = ${result.nodePath}\ndsh = ${result.dshBin || result.dshCmd}`
            : `检测失败：\n${result.errors.join("\n")}`;
          new Notice(msg, 10000);
        })
      );

    containerEl.createEl("h3", { text: "任务模板" });
    containerEl.createEl("p", {
      text: "模板中的 {instruction} 与 {content} 会被替换为用户指令与文档内容。",
      cls: "setting-item-description",
    });

    const allTemplates = { ...BUILTIN_TEMPLATES, ...this.plugin.settings.templates };
    for (const name of Object.keys(allTemplates)) {
      const value = allTemplates[name];
      const isBuiltin = name in BUILTIN_TEMPLATES;
      const setting = new Setting(containerEl).setName(
        `${name}${isBuiltin ? "（内置）" : "（自定义）"}`
      );
      setting.addTextArea((ta) => {
        ta.setValue(value);
        ta.onChange(async (v) => {
          this.plugin.settings.templates[name] = v;
          await this.plugin.saveSettings();
        });
        ta.inputEl.rows = 4;
        ta.inputEl.addClass("dsh-bridge-input-wide");
      });
      if (!isBuiltin) {
        setting.addExtraButton((btn) =>
          btn.setIcon("trash").setTooltip("删除此模板").onClick(async () => {
            delete this.plugin.settings.templates[name];
            await this.plugin.saveSettings();
            this.display();
          })
        );
      }
    }

    new Setting(containerEl).addButton((btn) =>
      btn.setButtonText("新增模板").onClick(async () => {
        const name = window.prompt("模板名称（英文或拼音，如 summarize）");
        if (name && !(name in allTemplates) && name.trim()) {
          this.plugin.settings.templates[name.trim()] =
            "请对以下内容做{instruction}。\n\n【内容】\n{content}";
          await this.plugin.saveSettings();
          this.display();
        }
      })
    );
  }
}
