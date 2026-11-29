import { resolve } from "node:path";
import express, { type ErrorRequestHandler } from "express";
import { chatRequestSchema, type ChatMessage, type ChatMode } from "../shared/chat.ts";
import { contextWindow } from "./agent.ts";
import type { ChatStore } from "./chat-store.ts";
import { defaultSnapshots, type TaskSnapshots } from "./snapshots.ts";
import type { TaskStore } from "./task-store.ts";
import { taskRouter, trashRouter } from "./tasks.ts";

interface AppDependencies {
  reply(messages: ChatMessage[], mode?: ChatMode): Promise<string>;
  tasks: TaskStore;
  snapshots?: TaskSnapshots;
  chats?: ChatStore;
}

export function createApp({ reply, tasks, snapshots = defaultSnapshots, chats }: AppDependencies) {
  const app = express();
  app.use(express.json({ limit: "1mb" }));

  app.post("/api/chat", async (req, res) => {
    const input = chatRequestSchema.safeParse(req.body);
    if (!input.success) {
      return res.status(400).json({ error: "请提供对话记录，并以用户消息结尾。" });
    }
    // 记下这轮对话开始前的清单，供「编辑历史消息」回滚。
    const snapshotId = snapshots.capture(tasks);
    if (snapshotId) res.setHeader("X-Task-Snapshot", snapshotId);

    const { messages, mode, conversationId, editFrom } = input.data;
    // 上下文超出预算时告诉前端，让用户知道模型已经看不到最早的消息了。
    const droppedMessages = messages.length - contextWindow(messages).length;
    if (droppedMessages > 0) res.setHeader("X-Context-Dropped", String(droppedMessages));
    if (chats && conversationId && !chats.exists(conversationId)) {
      return res.status(404).json({ error: "找不到这段对话，可能已经被删除。" });
    }

    const answer = await reply(messages, mode);
    let activeConversationId = conversationId;
    if (chats) {
      const userMessage = messages.at(-1);
      if (userMessage) {
        if (!activeConversationId) activeConversationId = chats.createConversation(userMessage);
        if (editFrom !== undefined) chats.truncate(activeConversationId, editFrom);
        chats.append(activeConversationId, userMessage);
        chats.append(activeConversationId, { role: "assistant", content: answer });
      }
    }
    // 会话 id 放在响应头里，响应体保持原来的 { reply } 契约。
    if (activeConversationId) res.setHeader("X-Conversation-Id", activeConversationId);
    res.json({ reply: answer });
  });

  app.get("/api/conversations", (req, res) => {
    if (!chats) return res.json({ conversations: [] });
    const query = typeof req.query.q === "string" ? req.query.q : "";
    res.json({ conversations: chats.list(query) });
  });

  app.get("/api/conversations/:id", (req, res) => {
    if (!chats) return res.status(404).json({ error: "找不到这段对话。" });
    const conversation = chats.get(req.params.id);
    if (!conversation) return res.status(404).json({ error: "找不到这段对话。" });
    res.json(conversation);
  });

  app.delete("/api/conversations/:id", (req, res) => {
    if (!chats || !chats.remove(req.params.id)) {
      return res.status(404).json({ error: "找不到这段对话。" });
    }
    res.status(204).end();
  });

  app.post("/api/snapshots/:id/restore", (req, res) => {
    if (!snapshots.restore(tasks, req.params.id)) {
      return res.status(404).json({ error: "找不到这个对话快照，可能已经过期。" });
    }
    res.json({ restored: true, count: tasks.list().length });
  });

  app.use("/api/tasks", taskRouter(tasks));
  app.use("/api/trash", trashRouter(tasks));
  app.use("/api", (_req, res) => res.status(404).json({ error: "接口不存在。" }));
  app.use(handleApiError);

  app.use(express.static(resolve("public")));
  app.get("/assets/chat.js", (_req, res) => res.sendFile(resolve("dist/chat.js")));
  return app;
}

const handleApiError: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error.type === "entity.parse.failed") {
    return res.status(400).json({ error: "请求需要使用有效的 JSON。" });
  }
  if (error.type === "entity.too.large") {
    return res.status(413).json({ error: "对话太长，请刷新后开始新的对话。" });
  }
  console.error(error);
  if (error && (error as { exposeToClient?: boolean }).exposeToClient) {
    return res.status(502).json({ error: (error as Error).message });
  }
  res.status(500).json({ error: "服务暂时无法处理请求，请稍后重试。" });
};
