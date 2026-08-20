import * as fs from "fs";
import { decompress } from "fzstd";

/**
 * 读取 DSH 会话（session.jsonl.zstd，zstd 压缩的 JSONL）。
 * 提取：用户首条真实消息、每轮最终助手文本、最终答案、标题。
 */

export interface SessionContent {
  title: string;
  prompt: string;
  /** 按轮次的最终助手文本 */
  turns: string[];
  /** 最后一条助手文本 */
  finalAnswer: string;
  /** 会话中出现的工具调用名 */
  tools: string[];
}

/** 跳过系统注入的上下文消息（runtime context / system-reminder 等） */
function isInjectedUserMessage(text: string): boolean {
  const t = text.trim();
  return (
    t.startsWith("Current runtime context.") ||
    t.startsWith("<system-reminder>") ||
    t.startsWith("<available_skills>")
  );
}

export function extractSessionContent(events: any[]): SessionContent {
  const turns: string[] = [];
  let current: string[] = [];
  let prompt = "";
  const tools = new Set<string>();

  const flush = () => {
    const t = current.join("").trim();
    if (t) turns.push(t);
    current = [];
  };

  for (const ev of events) {
    switch (ev.type) {
      case "turn/start":
        flush();
        break;
      case "user/message": {
        const data = ev.data ?? {};
        if (data.source?.kind !== "user") break;
        const text = (data.content ?? [])
          .filter((b: any) => b.type === "text")
          .map((b: any) => b.text)
          .join("");
        if (!prompt && text && !isInjectedUserMessage(text)) prompt = text;
        break;
      }
      case "assistant/message": {
        const blocks = ev.data?.message?.content ?? [];
        const text = blocks
          .filter((b: any) => b.type === "text")
          .map((b: any) => b.text)
          .join("");
        if (text.trim()) current.push(text);
        break;
      }
      case "tool/call": {
        const name = ev.data?.name;
        if (name) tools.add(name);
        break;
      }
      case "turn/end":
        flush();
        break;
    }
  }
  flush();

  return {
    title: "",
    prompt: prompt.trim(),
    turns,
    finalAnswer: turns.length > 0 ? turns[turns.length - 1] : "",
    tools: [...tools],
  };
}

export function readSessionFile(file: string): SessionContent {
  const buf = fs.readFileSync(file);
  const out = decompress(new Uint8Array(buf));
  const text = Buffer.from(out).toString("utf8");
  const events: any[] = text
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    })
    .filter((e) => e !== null);
  return extractSessionContent(events);
}
