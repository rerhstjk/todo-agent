import { z } from "zod";

const messageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().trim().min(1),
  // 客户端发送时带上 ISO 时间，模型才能判断「两分钟后」是相对哪一刻说的。
  at: z.string().max(40).optional(),
});

export type ChatMessage = z.infer<typeof messageSchema>;

export const chatModes = ["auto", "rules", "llm"] as const;
export type ChatMode = (typeof chatModes)[number];

export const chatRequestSchema = z.object({
  // 前端可以按这一轮的开关指定模式：规则模式走规则引擎，智能模式强制走模型。
  mode: z.enum(chatModes).optional(),
  // 续聊同一段对话时带上会话 id；编辑历史消息时用 editFrom 截断。
  conversationId: z.string().min(1).max(80).optional(),
  editFrom: z.number().int().min(0).optional(),
  messages: z
    .array(messageSchema)
    .min(1)
    .refine((messages) => messages.at(-1)?.role === "user"),
});
