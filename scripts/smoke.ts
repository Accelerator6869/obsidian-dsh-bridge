/**
 * 冒烟测试：验证插件核心链路（与 Obsidian 无关，可独立运行）。
 * - DshRunner 环境检测（node + dsh bin 解析）
 * - headless 任务执行（真实调用一次 DSH）
 * - 工作区检测 / 会话列表 / 会话内容读取（zstd）
 */
import { DshRunner } from "../src/dsh";
import { detectDefaultWorkspace, listSessions, resolveDshHome } from "../src/paths";
import { readSessionFile } from "../src/sessions";

async function main(): Promise<void> {
  console.log("=== 1. 环境检测 ===");
  const runner = new DshRunner({ dshHome: "", timeoutMs: 300_000 });
  const det = await runner.detect(true);
  console.log(
    JSON.stringify(
      {
        ok: det.ok,
        nodePath: det.nodePath,
        dshBin: det.dshBin,
        dshCmd: det.dshCmd,
        errors: det.errors,
      },
      null,
      2
    )
  );

  console.log("=== 2. 工作区检测 ===");
  const ws = detectDefaultWorkspace("");
  console.log("workspace:", ws || "(无)");

  console.log("=== 3. 会话列表 ===");
  const home = resolveDshHome("");
  console.log("DSH_HOME:", home);
  const sessions = listSessions("");
  console.log("count:", sessions.length);
  console.log(
    JSON.stringify(
      sessions.slice(0, 3).map((s) => ({
        id: s.id,
        title: s.title,
        createdAt: new Date(s.createdAt).toISOString(),
        workspacePath: s.workspacePath,
        turns: s.turns,
      })),
      null,
      2
    )
  );

  console.log("=== 4. headless 任务 ===");
  if (det.ok) {
    const task =
      "请只用一句话回答：1+1 等于几？不要使用任何工具，直接输出答案文本。";
    const result = await runner.runHeadless(task, { cwd: ws || process.cwd() });
    console.log(
      JSON.stringify(
        {
          ok: result.ok,
          code: result.code,
          ms: result.ms,
          timedOut: result.timedOut,
          text: result.text.slice(0, 500),
          stderrTail: result.stderr.slice(-600),
        },
        null,
        2
      )
    );
  } else {
    console.log("环境不可用，跳过 headless 测试");
  }

  console.log("=== 5. 会话内容读取 ===");
  if (sessions.length > 0) {
    try {
      const content = readSessionFile(sessions[0].file);
      console.log(
        JSON.stringify(
          {
            prompt: content.prompt.slice(0, 200),
            turns: content.turns.length,
            finalAnswer: content.finalAnswer.slice(0, 300),
            tools: content.tools,
          },
          null,
          2
        )
      );
    } catch (error) {
      console.error("会话读取失败：", error instanceof Error ? error.message : error);
    }
  } else {
    console.log("无会话可读");
  }

  console.log("=== 冒烟测试完成 ===");
}

main().catch((e) => {
  console.error("SMOKE FAILED:", e);
  process.exit(1);
});
