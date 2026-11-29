import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type ChatRole = "user" | "assistant";

export type StoredMessage = {
  role: ChatRole;
  content: string;
  at?: string;
};

export type ConversationSummary = {
  id: string;
  title: string;
  updatedAt: number;
  messageCount: number;
};

export type ConversationDetail = ConversationSummary & {
  messages: StoredMessage[];
};

const TITLE_LENGTH = 30;
const LIST_LIMIT = 50;

function titleFrom(content: string): string {
  const title = content.replace(/\s+/g, " ").trim().slice(0, TITLE_LENGTH);
  return title || "新对话";
}

/** 对话和消息存在 SQLite 里，刷新页面或重启服务后还能找回来。 */
export class ChatStore {
  private readonly db: DatabaseSync;

  constructor(filename: string) {
    mkdirSync(dirname(filename), { recursive: true });
    this.db = new DatabaseSync(filename);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS messages (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        at TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_messages_conversation
        ON messages(conversation_id, seq);
    `);
  }

  createConversation(firstMessage: StoredMessage): string {
    const id = randomUUID();
    const now = Date.now();
    this.db
      .prepare("INSERT INTO conversations (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)")
      .run(id, titleFrom(firstMessage.content), now, now);
    return id;
  }

  exists(id: string): boolean {
    return this.db.prepare("SELECT 1 FROM conversations WHERE id = ?").get(id) !== undefined;
  }

  append(conversationId: string, message: StoredMessage): void {
    const now = Date.now();
    this.db
      .prepare(
        "INSERT INTO messages (conversation_id, role, content, at, created_at) VALUES (?, ?, ?, ?, ?)",
      )
      .run(conversationId, message.role, message.content, message.at ?? null, now);
    this.db
      .prepare("UPDATE conversations SET updated_at = ? WHERE id = ?")
      .run(now, conversationId);
  }

  /** 编辑历史消息时，只保留前 keep 条，再追加改写后的用户消息。 */
  truncate(conversationId: string, keep: number): void {
    const safeKeep = Math.max(0, Math.trunc(keep));
    this.db
      .prepare(
        `DELETE FROM messages
         WHERE conversation_id = ?
           AND seq NOT IN (
             SELECT seq FROM messages WHERE conversation_id = ? ORDER BY seq LIMIT ?
           )`,
      )
      .run(conversationId, conversationId, safeKeep);
  }

  list(query = ""): ConversationSummary[] {
    const keyword = query.trim();
    const pattern = `%${keyword.replace(/[\\%_]/g, "\\$&")}%`;
    return this.db
      .prepare(
        `SELECT c.id, c.title, c.updated_at AS updatedAt,
                (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS messageCount
         FROM conversations c
         WHERE ? = ''
            OR c.title LIKE ? ESCAPE '\\'
            OR EXISTS (
              SELECT 1 FROM messages m
              WHERE m.conversation_id = c.id AND m.content LIKE ? ESCAPE '\\'
            )
         ORDER BY c.updated_at DESC, c.rowid DESC
         LIMIT ${LIST_LIMIT}`,
      )
      .all(keyword, pattern, pattern) as ConversationSummary[];
  }

  get(id: string): ConversationDetail | undefined {
    const conversation = this.db
      .prepare(
        `SELECT c.id, c.title, c.updated_at AS updatedAt,
                (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS messageCount
         FROM conversations c WHERE c.id = ?`,
      )
      .get(id) as ConversationSummary | undefined;
    if (!conversation) return undefined;
    const messages = this.db
      .prepare("SELECT role, content, at FROM messages WHERE conversation_id = ? ORDER BY seq ASC")
      .all(id) as { role: ChatRole; content: string; at: string | null }[];
    return {
      ...conversation,
      messages: messages.map((message) => ({
        role: message.role,
        content: message.content,
        ...(message.at ? { at: message.at } : {}),
      })),
    };
  }

  /** 删除一段对话及其全部消息；不存在时返回 false。 */
  remove(id: string): boolean {
    this.db.exec("BEGIN");
    try {
      this.db.prepare("DELETE FROM messages WHERE conversation_id = ?").run(id);
      const result = this.db.prepare("DELETE FROM conversations WHERE id = ?").run(id);
      this.db.exec("COMMIT");
      return Number(result.changes) > 0;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  close(): void {
    this.db.close();
  }
}

export function createChatStore(filename = "data/chat.db"): ChatStore {
  return new ChatStore(filename);
}
