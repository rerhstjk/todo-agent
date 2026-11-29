import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { ChatStore } from "./chat-store.ts";

const dirs: string[] = [];

after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function store(): ChatStore {
  const dir = mkdtempSync(join(tmpdir(), "xiaoming-chat-"));
  dirs.push(dir);
  return new ChatStore(join(dir, "chat.db"));
}

test("对话和消息按顺序保存，列表按最近更新排序", () => {
  const chats = store();
  const first = chats.createConversation({ role: "user", content: "记一下买牛奶" });
  chats.append(first, { role: "user", content: "记一下买牛奶" });
  chats.append(first, { role: "assistant", content: "已记下「买牛奶」。" });
  const second = chats.createConversation({ role: "user", content: "今天有哪些任务到期？" });
  chats.append(second, { role: "user", content: "今天有哪些任务到期？" });

  const list = chats.list();
  assert.equal(list.length, 2);
  assert.equal(list[0]?.id, second);
  assert.equal(list[0]?.title, "今天有哪些任务到期？");
  assert.equal(list[1]?.title, "记一下买牛奶");
  assert.equal(list[1]?.messageCount, 2);

  const detail = chats.get(first);
  assert.deepEqual(
    detail?.messages.map((message) => [message.role, message.content]),
    [
      ["user", "记一下买牛奶"],
      ["assistant", "已记下「买牛奶」。"],
    ],
  );
  chats.close();
});

test("可以按标题或消息内容搜索，并转义 LIKE 通配符", () => {
  const chats = store();
  const id = chats.createConversation({ role: "user", content: "帮我把「100% 完成」记一下" });
  chats.append(id, { role: "user", content: "帮我把「100% 完成」记一下" });
  chats.append(id, { role: "assistant", content: "已记下。" });

  assert.equal(chats.list("100%").length, 1);
  assert.equal(chats.list("已记下").length, 1);
  assert.equal(chats.list("不存在的词").length, 0);
  assert.equal(chats.list("%").length, 1);
  chats.close();
});

test("编辑历史消息时按条数截断，再追加新消息", () => {
  const chats = store();
  const id = chats.createConversation({ role: "user", content: "第一条" });
  chats.append(id, { role: "user", content: "第一条" });
  chats.append(id, { role: "assistant", content: "回复一" });
  chats.append(id, { role: "user", content: "第二条" });
  chats.append(id, { role: "assistant", content: "回复二" });

  chats.truncate(id, 1);
  chats.append(id, { role: "user", content: "改写后的第一条" });
  const detail = chats.get(id);
  assert.deepEqual(
    detail?.messages.map((message) => message.content),
    ["第一条", "改写后的第一条"],
  );
  chats.close();
});

test("重新打开数据库后仍能读到会话", () => {
  const dir = mkdtempSync(join(tmpdir(), "xiaoming-chat-"));
  dirs.push(dir);
  const filename = join(dir, "chat.db");
  const first = new ChatStore(filename);
  const id = first.createConversation({ role: "user", content: "记一下买牛奶" });
  first.append(id, { role: "user", content: "记一下买牛奶", at: "2026-11-29T12:00:00.000Z" });
  first.close();

  const second = new ChatStore(filename);
  const detail = second.get(id);
  assert.equal(detail?.title, "记一下买牛奶");
  assert.equal(detail?.messages[0]?.at, "2026-11-29T12:00:00.000Z");
  assert.equal(second.exists("missing"), false);
  second.close();
});

test("可以删除一段对话及其全部消息", () => {
  const chats = store();
  const first = chats.createConversation({ role: "user", content: "要删掉的对话" });
  chats.append(first, { role: "user", content: "要删掉的对话" });
  chats.append(first, { role: "assistant", content: "已记下。" });
  const second = chats.createConversation({ role: "user", content: "保留的对话" });
  chats.append(second, { role: "user", content: "保留的对话" });

  assert.equal(chats.remove(first), true);
  assert.equal(chats.get(first), undefined);
  assert.deepEqual(
    chats.list().map((item) => item.id),
    [second],
  );
  assert.equal(chats.remove(first), false);
  chats.close();
});
