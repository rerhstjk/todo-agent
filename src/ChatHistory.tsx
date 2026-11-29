import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ChatMessage } from "../shared/chat.ts";
import { parseChatTasks, type ChatTaskRow } from "./task-message.ts";
import { quickRepliesFor } from "./suggestions.ts";
import { toDateString } from "./task-dates.ts";

interface ChatHistoryProps {
  messages: ChatMessage[];
  pending: boolean;
  onEditMessage: (index: number, text: string) => void;
  onQuickReply: (text: string) => void;
}

export function ChatHistory({ messages, pending, onEditMessage, onQuickReply }: ChatHistoryProps) {
  const viewport = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState<number | null>(null);
  // 只有最新一轮的提问可以改；改更早的内容会连带回滚好几轮操作，容易让人误以为任务丢了。
  const lastUserIndex = messages.reduce(
    (last, message, index) => (message.role === "user" ? index : last),
    -1,
  );
  const [draft, setDraft] = useState("");
  const [pickingTime, setPickingTime] = useState(false);
  const [pickDate, setPickDate] = useState(() => toDateString(new Date()));
  const [pickHour, setPickHour] = useState("");
  const [pickMinute, setPickMinute] = useState("");

  useEffect(() => {
    if (viewport.current) viewport.current.scrollTop = viewport.current.scrollHeight;
  }, [messages, pending]);

  // 新一轮对话开始后，原来的编辑位置可能已经失效。
  useEffect(() => {
    if (pending) setEditing(null);
  }, [pending]);

  useEffect(() => {
    setPickingTime(false);
    setPickHour("");
    setPickMinute("");
  }, [messages.length]);

  // 打开选时间面板后滚到底部，保证日期/时刻/确定按钮都在可视区。
  useEffect(() => {
    if (!pickingTime) return;
    const frame = requestAnimationFrame(() => {
      if (viewport.current) viewport.current.scrollTop = viewport.current.scrollHeight;
    });
    return () => cancelAnimationFrame(frame);
  }, [pickingTime]);

  function startEditing(index: number, content: string) {
    setEditing(index);
    setDraft(content);
  }

  function commit(event: FormEvent) {
    event.preventDefault();
    if (editing === null) return;
    const text = draft.trim();
    if (!text) return;
    onEditMessage(editing, text);
    setEditing(null);
  }

  return (
    <div className="scroll" ref={viewport}>
      {messages.length === 0 ? (
        <section className="welcome">
          <img src="/logo.png" alt="" />
          <h1>小明智能体</h1>
          <p>用中文说就行：记任务、报进度、问今天或本周的安排。</p>
        </section>
      ) : (
        <div className="thread" role="log" aria-label="对话记录" aria-live="polite">
          {messages.map((message, index) => (
            <div key={index} className={`message ${message.role}`}>
              <small>{message.role === "user" ? "你" : "小明智能体"}</small>
              {editing === index ? (
                <form className="message-edit" onSubmit={commit}>
                  <textarea
                    value={draft}
                    autoFocus
                    aria-label="编辑消息内容"
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        event.preventDefault();
                        setEditing(null);
                      } else if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                        event.preventDefault();
                        event.currentTarget.form?.requestSubmit();
                      }
                    }}
                  />
                  <footer className="message-edit-actions">
                    <button type="button" onClick={() => setEditing(null)}>
                      取消
                    </button>
                    <button type="submit" className="primary" disabled={!draft.trim()}>
                      保存并重新发送
                    </button>
                  </footer>
                  <p className="message-edit-hint">
                    发送后会先回滚清单到这条消息之前，再重新生成回复。
                  </p>
                </form>
              ) : (
                <>
                  {message.role === "assistant" ? (
                    <AssistantContent content={message.content} />
                  ) : (
                    <div>{message.content}</div>
                  )}
                  {message.role === "assistant" &&
                    index === messages.length - 1 &&
                    !pending &&
                    quickRepliesFor(message.content).length > 0 && (
                      <div className="message-quick" aria-label="快捷回复">
                        <span className="message-quick-label">快捷回复</span>
                        {quickRepliesFor(message.content).map((item) =>
                          item.action === "pick-time" ? (
                            <button
                              key="pick-time"
                              type="button"
                              className="quick-chip pick-time"
                              title="打开日历选日期，也可以加一个时刻"
                              onClick={() => {
                                setPickDate(toDateString(new Date()));
                                setPickHour("");
                                setPickMinute("");
                                setPickingTime(true);
                              }}
                            >
                              {item.label}
                            </button>
                          ) : (
                            <button
                              key={item.text}
                              type="button"
                              className="quick-chip"
                              title={`点一下直接发送：${item.text}`}
                              onClick={() => onQuickReply(item.text)}
                            >
                              {item.label}
                            </button>
                          ),
                        )}
                        {pickingTime && (
                          <div className="message-quick-picker">
                            <label className="picker-field picker-date">
                              <span className="picker-label">开始日期</span>
                              <input
                                type="date"
                                value={pickDate}
                                onChange={(event) => setPickDate(event.target.value)}
                              />
                            </label>
                            <div className="picker-field picker-time-field">
                              <span className="picker-label">开始时刻</span>
                              <span className="picker-time">
                                <input
                                  type="number"
                                  inputMode="numeric"
                                  min={0}
                                  max={23}
                                  placeholder="时"
                                  aria-label="选择小时"
                                  value={pickHour}
                                  onChange={(event) => setPickHour(event.target.value)}
                                />
                                <span className="picker-colon">:</span>
                                <input
                                  type="number"
                                  inputMode="numeric"
                                  min={0}
                                  max={59}
                                  step={5}
                                  placeholder="分"
                                  aria-label="选择分钟"
                                  value={pickMinute}
                                  onChange={(event) => setPickMinute(event.target.value)}
                                />
                              </span>
                            </div>
                            <div className="picker-actions">
                              <button
                                type="button"
                                className="picker-confirm"
                                disabled={!pickDate}
                                onClick={() => {
                                  if (!pickDate) return;
                                  const hourNumber = pickHour === "" ? undefined : Number(pickHour);
                                  const minuteNumber =
                                    pickMinute === "" ? undefined : Number(pickMinute);
                                  const validHour =
                                    hourNumber === undefined
                                      ? minuteNumber === undefined
                                        ? undefined
                                        : 0
                                      : hourNumber >= 0 && hourNumber <= 23
                                        ? hourNumber
                                        : undefined;
                                  const validMinute =
                                    minuteNumber === undefined
                                      ? hourNumber === undefined
                                        ? undefined
                                        : 0
                                      : minuteNumber >= 0 && minuteNumber <= 59
                                        ? minuteNumber
                                        : undefined;
                                  const time =
                                    validHour !== undefined && validMinute !== undefined
                                      ? `${String(validHour).padStart(2, "0")}:${String(validMinute).padStart(2, "0")}`
                                      : "";
                                  const text = time ? `${pickDate} ${time}` : pickDate;
                                  setPickingTime(false);
                                  setPickHour("");
                                  setPickMinute("");
                                  onQuickReply(text);
                                }}
                              >
                                确定
                              </button>
                              <button
                                type="button"
                                className="picker-cancel"
                                onClick={() => setPickingTime(false)}
                              >
                                取消
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  {index === lastUserIndex && !pending && (
                    <button
                      type="button"
                      className="edit-message"
                      aria-label="编辑这条消息"
                      title="编辑后从这里重新发送"
                      onClick={() => startEditing(index, message.content)}
                    >
                      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                        <path
                          d="M4 20h4.5L20 8.5a2.1 2.1 0 0 0-3-3L5.5 17 4 20Z"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.8"
                          strokeLinejoin="round"
                        />
                        <path
                          d="M14.5 6.5l3 3"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.8"
                        />
                      </svg>
                    </button>
                  )}
                </>
              )}
            </div>
          ))}
          {pending && <p role="status">正在回复…</p>}
        </div>
      )}
    </div>
  );
}

function AssistantContent({ content }: { content: string }) {
  const parsed = parseChatTasks(content);
  if (!parsed) return <div>{content}</div>;

  return (
    <div className="chat-tasks-block">
      {parsed.intro.map((line, index) => (
        <p key={`intro-${index}`} className="chat-tasks-intro">
          {line}
        </p>
      ))}
      <div className="chat-tasks" role="list">
        {parsed.rows.map((row, index) => (
          <ChatTaskItem key={`task-${index}`} row={row} />
        ))}
      </div>
      {parsed.outro.map((line, index) => (
        <p key={`outro-${index}`} className="chat-tasks-outro">
          {line}
        </p>
      ))}
    </div>
  );
}

function ChatTaskItem({ row }: { row: ChatTaskRow }) {
  return (
    <div className={`chat-task ${row.mark === "✓" ? "done" : "open"}`} role="listitem">
      {row.number && <span className="chat-task-number">{row.number}</span>}
      <span className="chat-task-mark" aria-label={row.mark === "✓" ? "已完成" : "待办"}>
        {row.mark}
      </span>
      <div className="chat-task-body">
        <span className="chat-task-title">{row.title}</span>
        <span className="chat-task-meta">
          {row.mark === "✓" ? "已完成" : "待办"}
          {row.details ? ` · ${row.details}` : ""}
        </span>
        {row.subtasks.map((subtask, index) => (
          <span
            key={`sub-${index}`}
            className={`chat-task-sub ${subtask.mark === "✓" ? "done" : ""}`}
          >
            <span className="chat-task-sub-mark">{subtask.mark}</span>
            {subtask.title}
          </span>
        ))}
      </div>
    </div>
  );
}
