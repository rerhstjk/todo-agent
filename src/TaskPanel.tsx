import { useEffect, useState } from "react";
import type { ApiTask, TaskEditFields } from "./chat-client.ts";
import { TaskCalendar } from "./TaskCalendar.tsx";
import type { ReminderPermission } from "./use-reminders.ts";
import {
  compareTasks,
  deadline,
  dueBucket,
  effortHours,
  effortText,
  endOfWeek,
  isOverdue,
  startOfWeek,
  reminderDetail,
  startMoment,
  startText,
  toDateString,
  urgency,
  type DueBucket,
} from "./task-dates.ts";

type Priority = "high" | "normal" | "low";
type Status = "open" | "overdue" | "done" | "trash";
type TimeFilter = "all" | "today" | "tomorrow" | "week" | "more";
type PriorityFilter = "all" | Priority;
type EffortFilter = "all" | "short" | "medium" | "long" | "none";

const PRIORITY_LABELS: Record<Priority, string> = { high: "高", normal: "中", low: "低" };

const STATUSES: { value: Status; label: string; empty: string }[] = [
  { value: "open", label: "待办", empty: "没有符合条件的待办，改改上面的筛选试试。" },
  { value: "overdue", label: "逾期", empty: "没有逾期的任务，节奏保持得不错。" },
  { value: "done", label: "已完成", empty: "还没有完成的任务。" },
  {
    value: "trash",
    label: "废纸篓",
    empty: "废纸篓是空的。删除的任务会先放在这里，可以恢复或清倒。",
  },
];

const TIME_OPTIONS: { value: TimeFilter; label: string }[] = [
  { value: "all", label: "全部时间" },
  { value: "today", label: "今天" },
  { value: "tomorrow", label: "明天" },
  { value: "week", label: "本周" },
  { value: "more", label: "更多" },
];

const EFFORT_OPTIONS: { value: EffortFilter; label: string }[] = [
  { value: "all", label: "全部工作量" },
  { value: "short", label: "1 小时以内" },
  { value: "medium", label: "1–3 小时" },
  { value: "long", label: "3 小时以上" },
  { value: "none", label: "未估算" },
];

const GROUP_META: Record<DueBucket | "done", { label: string }> = {
  overdue: { label: "逾期" },
  today: { label: "今天" },
  tomorrow: { label: "明天" },
  week: { label: "本周" },
  more: { label: "更多" },
  done: { label: "已完成" },
};

const OPEN_GROUPS: Exclude<DueBucket, "overdue">[] = ["today", "tomorrow", "week", "more"];

/** 时间筛选按日期判断，不再复用分组桶：本周包含今天，也不排除今天已经过点的任务。 */
function matchesTimeFilter(
  task: ApiTask,
  filter: TimeFilter,
  today: string,
  weekStart: string,
  weekEnd: string,
): boolean {
  if (filter === "all") return true;
  const date = task.startDate ?? task.dueDate;
  if (filter === "more") {
    if (!date) return true;
    return date > weekEnd && dueBucket(task, today, weekEnd) !== "tomorrow";
  }
  if (!date) return false;
  if (filter === "today") return date === today;
  if (filter === "tomorrow") return dueBucket(task, today, weekEnd) === "tomorrow";
  return date >= weekStart && date <= weekEnd;
}

type EditDraft = {
  title: string;
  startDate: string;
  hour: string;
  minute: string;
  priority: "low" | "normal" | "high";
  effort: string;
  note: string;
  remind: boolean;
  remindBefore: string;
};

/** 从已有的自定义提醒时刻反推「开始前多少分钟」；默认按 30 分钟。 */
function reminderMinutesBefore(task: ApiTask): string {
  const at = task.reminderAt?.[0];
  if (!task.startDate || !task.startTime || !at) return "30";
  const start = new Date(`${task.startDate}T${task.startTime}`);
  const reminder = new Date(at);
  const minutes = Math.round((start.getTime() - reminder.getTime()) / 60_000);
  return Number.isFinite(minutes) && minutes >= 0 && minutes <= 1440 ? String(minutes) : "30";
}

/** 把「开始前 N 分钟」换算成 YYYY-MM-DDTHH:mm。 */
function buildReminderAt(date: string, time: string, minutes: number): string | null {
  const moment = new Date(`${date}T${time}`);
  if (Number.isNaN(moment.getTime())) return null;
  moment.setMinutes(moment.getMinutes() - minutes);
  const year = moment.getFullYear();
  const month = String(moment.getMonth() + 1).padStart(2, "0");
  const day = String(moment.getDate()).padStart(2, "0");
  const hour = String(moment.getHours()).padStart(2, "0");
  const minute = String(moment.getMinutes()).padStart(2, "0");
  return `${year}-${month}-${day}T${hour}:${minute}`;
}

function BellIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M12 3a5 5 0 0 0-5 5v3.2l-1.7 3h13.4l-1.7-3V8a5 5 0 0 0-5-5Z" />
      <path d="M10 18a2 2 0 0 0 4 0" />
    </svg>
  );
}

/** 小时/分钟两个格子分别校验，提交时再拼成 HH:mm。 */
function buildStartTime(hourText: string, minuteText: string): string | null {
  if (hourText.trim() === "" && minuteText.trim() === "") return null;
  const hour = Number(hourText === "" ? 0 : hourText);
  const minute = Number(minuteText === "" ? 0 : minuteText);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return null;
  if (!Number.isInteger(minute) || minute < 0 || minute > 59) return null;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export function TaskPanel({
  tasks,
  loading,
  error,
  onToggle,
  onToggleSubtask,
  onDelete,
  onRefresh,
  updatedAt,
  notice,
  undo,
  onUndo,
  onBatchDone,
  onBatchDelete,
  reminder,
  reminderOn,
  onToggleReminders,
  onEdit,
  onCreate,
  onReorder,
  onAddSubtask,
  trash,
  trashLoading,
  onRestoreTrashed,
  onEmptyTrash,
}: {
  tasks: ApiTask[];
  loading: boolean;
  error: string;
  notice?: string;
  /** 最近一次删除的提示与可撤销数量。 */
  undo?: { count: number; label: string } | null;
  onToggle: (task: ApiTask) => void;
  onToggleSubtask: (task: ApiTask, subtaskId: string) => void;
  onDelete: (task: ApiTask) => void;
  onRefresh: () => void;
  /** 最近一次成功拉取清单的本地时间戳。 */
  updatedAt?: number | null;
  onUndo: () => void;
  onBatchDone: (tasks: ApiTask[]) => void;
  onBatchDelete: (tasks: ApiTask[]) => void;
  reminder: ReminderPermission;
  reminderOn: boolean;
  onToggleReminders: () => void;
  /** 面板内联编辑：保存标题、开始时间、优先级、工作量和备注。 */
  onEdit: (task: ApiTask, fields: TaskEditFields) => void | Promise<void>;
  /** 面板新建任务：保存标题、开始时间、优先级、工作量和备注。 */
  onCreate: (fields: TaskEditFields) => void | Promise<void>;
  /** 排序：按新顺序回写 position；sort 表示来自排序菜单，manual 表示拖动。 */
  onReorder: (ids: string[], reason?: "sort" | "manual") => void | Promise<void>;
  /** 在编辑表单里直接给任务加一条子任务。 */
  onAddSubtask: (task: ApiTask, title: string) => void | Promise<void>;
  /** 废纸篓里的任务（列表接口单独返回，不在 tasks 里）。 */
  trash: ApiTask[];
  trashLoading: boolean;
  onRestoreTrashed: (task: ApiTask) => void;
  onEmptyTrash: () => void;
}) {
  const [view, setView] = useState<"list" | "calendar">("list");
  const [status, setStatus] = useState<Status>("open");
  const [timeFilter, setTimeFilter] = useState<TimeFilter>("all");
  const [priorityFilter, setPriorityFilter] = useState<PriorityFilter>("all");
  const [effortFilter, setEffortFilter] = useState<EffortFilter>("all");
  const [query, setQuery] = useState("");
  const [tagFilter, setTagFilter] = useState("all");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [showFilters, setShowFilters] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState<EditDraft | null>(null);
  const [editError, setEditError] = useState("");
  const [dragId, setDragId] = useState<string | null>(null);
  const [previewRows, setPreviewRows] = useState<ApiTask[] | null>(null);
  const [emptyArmed, setEmptyArmed] = useState(false);

  useEffect(() => {
    if (!sortMenuOpen) return;
    function close(event: PointerEvent) {
      const target = event.target as Element | null;
      if (!target?.closest(".sort-wrap")) setSortMenuOpen(false);
    }
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [sortMenuOpen]);
  const [subtaskDraft, setSubtaskDraft] = useState("");
  const activeFilters =
    (tagFilter !== "all" ? 1 : 0) +
    (timeFilter !== "all" ? 1 : 0) +
    (priorityFilter !== "all" ? 1 : 0) +
    (effortFilter !== "all" ? 1 : 0);
  // 每隔半分钟重算一次，让「过了开始时间」自动进入逾期，不用手动刷新。
  const [, setNowTick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setNowTick((value) => value + 1), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!emptyArmed) return;
    const timer = window.setTimeout(() => setEmptyArmed(false), 4000);
    return () => window.clearTimeout(timer);
  }, [emptyArmed]);

  // 切换状态时收起编辑、多选和筛选，避免把上一页的状态带过去。
  useEffect(() => {
    setEditingId(null);
    setCreating(false);
    setDraft(null);
    setSelectMode(false);
    setSelected(new Set());
    setEmptyArmed(false);
    if (status === "trash") setShowFilters(false);
  }, [status]);

  const today = toDateString(new Date());
  const weekStart = startOfWeek();
  const weekEnd = endOfWeek();

  const allTags = [...new Set(tasks.flatMap((task) => task.tags ?? []))].sort((a, b) =>
    a.localeCompare(b, "zh-CN"),
  );
  const keyword = query.trim().toLowerCase();

  // 搜索、标签、时间、优先级、工作量先叠加，再在结果里算状态数量。
  const pool = tasks.filter((task) => {
    if (tagFilter !== "all" && !(task.tags ?? []).includes(tagFilter)) return false;
    if (keyword) {
      const haystack = [task.title, task.note ?? "", ...(task.tags ?? [])].join(" ").toLowerCase();
      if (!haystack.includes(keyword)) return false;
    }

    const priority = task.priority ?? "normal";
    if (priorityFilter !== "all" && priority !== priorityFilter) return false;

    const hours = effortHours(task);
    if (effortFilter === "none" && hours !== undefined) return false;
    if (effortFilter === "short" && !(hours !== undefined && hours <= 1)) return false;
    if (effortFilter === "medium" && !(hours !== undefined && hours > 1 && hours <= 3))
      return false;
    if (effortFilter === "long" && !(hours !== undefined && hours > 3)) return false;

    if (!matchesTimeFilter(task, timeFilter, today, weekStart, weekEnd)) return false;
    return true;
  });

  const sorted = [...pool].sort(compareTasks);
  const openTasks = sorted.filter(
    (task) => !task.done && (timeFilter !== "all" || !isOverdue(task)),
  );
  const overdueTasks = sorted.filter((task) => isOverdue(task));
  const doneTasks = sorted.filter((task) => task.done);
  const trashPool = trash.filter((task) => {
    if (tagFilter !== "all" && !(task.tags ?? []).includes(tagFilter)) return false;
    if (!keyword) return true;
    const haystack = [task.title, task.note ?? "", ...(task.tags ?? [])].join(" ").toLowerCase();
    return haystack.includes(keyword);
  });
  const counts: Record<Status, number> = {
    open: openTasks.length,
    overdue: overdueTasks.length,
    done: doneTasks.length,
    trash: trashPool.length,
  };

  const visible =
    status === "open"
      ? openTasks
      : status === "overdue"
        ? overdueTasks
        : status === "done"
          ? doneTasks
          : trashPool;
  const emptyText =
    status === "trash" && trashLoading
      ? "正在读取废纸篓…"
      : (STATUSES.find((item) => item.value === status)?.empty ?? "");

  const groups: { key: DueBucket | "done"; tasks: ApiTask[] }[] =
    status === "open"
      ? OPEN_GROUPS.map((key) => ({
          key,
          tasks: visible.filter((task) => dueBucket(task, today, weekEnd) === key),
        }))
      : [{ key: status === "done" ? "done" : "overdue", tasks: visible }];
  const shownGroups = groups.filter((group) => group.tasks.length > 0);
  // 只要清单里有过手动顺序，就按平铺顺序展示，避免分组把卡片又按日期拆开。
  const hasManualOrder = tasks.some((task) => typeof task.position === "number");
  const flatOpen = status === "open" && timeFilter !== "all";
  const flatList = hasManualOrder || flatOpen;
  // 拖动时先按当前分组的顺序摊平，拖动预览和落库都用这份顺序。
  const dragBase =
    status === "trash"
      ? []
      : status === "open" && !flatList
        ? shownGroups.flatMap((group) => group.tasks)
        : visible;
  const listEmpty = visible.length === 0 && !previewRows;
  const selectedTasks = visible.filter((task) => selected.has(task.id));

  function toggleSelected(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function selectVisible() {
    setSelected(
      new Set(selectedTasks.length === visible.length ? [] : visible.map((task) => task.id)),
    );
  }

  function beginCreate() {
    setCreating(true);
    setView("list");
    setStatus("open");
    setEditingId(null);
    setSelected(new Set());
    setSelectMode(false);
    setShowFilters(false);
    setSortMenuOpen(false);
    setSubtaskDraft("");
    setDraft({
      title: "",
      startDate: "",
      hour: "",
      minute: "",
      priority: "normal",
      effort: "",
      note: "",
      remind: false,
      remindBefore: "30",
    });
  }

  async function submitCreate() {
    if (!draft) return;
    const title = draft.title.trim();
    if (!title) return;
    const effort = draft.effort.trim();
    await onCreate({
      title,
      startDate: draft.startDate || null,
      startTime: buildStartTime(draft.hour, draft.minute),
      priority: draft.priority,
      effort: effort === "" ? null : Number(effort),
      note: draft.note.trim() === "" ? null : draft.note,
    });
    setCreating(false);
    setDraft(null);
  }

  function beginEdit(task: ApiTask) {
    setEditingId(task.id);
    setSubtaskDraft("");
    setDraft({
      title: task.title,
      startDate: task.startDate ?? "",
      hour: task.startTime ? task.startTime.slice(0, 2) : "",
      minute: task.startTime ? task.startTime.slice(3, 5) : "",
      priority: task.priority ?? "normal",
      effort: typeof task.effort === "number" ? `${task.effort}` : "",
      note: task.note ?? "",
      remind: task.remind === true || (task.reminderAt?.length ?? 0) > 0,
      remindBefore: reminderMinutesBefore(task),
    });
    setEditError("");
  }

  async function submitEdit(task: ApiTask) {
    if (!draft) return;
    const title = draft.title.trim();
    if (!title) return;
    const effort = draft.effort.trim();
    const startTime = buildStartTime(draft.hour, draft.minute);
    let reminderAt: string | null = null;
    if (draft.remind) {
      if (!draft.startDate || !startTime) {
        setEditError("要设提醒，需要先填开始日期和具体时刻。");
        return;
      }
      const minutes = Math.min(1440, Math.max(0, Number(draft.remindBefore) || 30));
      reminderAt = buildReminderAt(draft.startDate, startTime, minutes);
      if (!reminderAt) {
        setEditError("提醒时间算不出来，检查一下开始日期和时刻。");
        return;
      }
    }
    await onEdit(task, {
      title,
      startDate: draft.startDate || null,
      startTime,
      priority: draft.priority,
      effort: effort === "" ? null : Number(effort),
      note: draft.note.trim() === "" ? null : draft.note,
      remind: draft.remind,
      reminderAt: draft.remind && reminderAt ? [reminderAt] : null,
    });
    setEditingId(null);
    setDraft(null);
    setEditError("");
  }

  /** 拖动经过某一行时实时预览新位置：光标在上半区插到前面，下半区插到后面。 */
  function previewDuringDrag(targetId: string, clientY: number, element: HTMLElement) {
    if (!dragId || dragId === targetId) return;
    const list = previewRows ?? dragBase;
    const from = list.findIndex((task) => task.id === dragId);
    const targetIndex = list.findIndex((task) => task.id === targetId);
    if (from < 0 || targetIndex < 0) return;

    const rect = element.getBoundingClientRect();
    const after = clientY > rect.top + rect.height / 2;
    const next = [...list];
    const [moved] = next.splice(from, 1);
    if (!moved) return;
    let insertAt = targetIndex + (after ? 1 : 0);
    if (from < insertAt) insertAt -= 1;
    insertAt = Math.max(0, Math.min(next.length, insertAt));
    next.splice(insertAt, 0, moved);

    if (next.every((task, index) => task.id === list[index]?.id)) return;
    setPreviewRows(next);
  }

  function commitDragOrder() {
    if (!dragId) return;
    const ids = (previewRows ?? dragBase).map((task) => task.id);
    setDragId(null);
    setPreviewRows(null);
    if (ids.length > 0) void onReorder(ids, "manual");
  }

  function priorityWeight(task: ApiTask): number {
    return task.priority === "high" ? 0 : task.priority === "low" ? 2 : 1;
  }

  function sortMoment(task: ApiTask): number {
    return startMoment(task) ?? deadline(task) ?? Number.POSITIVE_INFINITY;
  }

  function compareByTime(a: ApiTask, b: ApiTask): number {
    const left = sortMoment(a);
    const right = sortMoment(b);
    if (left !== right) return left < right ? -1 : 1;
    return priorityWeight(a) - priorityWeight(b);
  }

  /** 点一下菜单就按对应字段重排，并把顺序写回 position。 */
  function applySort(kind: "time" | "priority" | "effort") {
    const list = [...visible];
    list.sort((a, b) => {
      if (kind === "priority") {
        return priorityWeight(a) - priorityWeight(b) || compareByTime(a, b);
      }
      if (kind === "effort") {
        const left = effortHours(a) ?? Number.POSITIVE_INFINITY;
        const right = effortHours(b) ?? Number.POSITIVE_INFINITY;
        if (left !== right) return left < right ? -1 : 1;
        return compareByTime(a, b);
      }
      return compareByTime(a, b);
    });
    setSortMenuOpen(false);
    const ids = list.map((task) => task.id);
    if (ids.length > 0) void onReorder(ids, "sort");
  }

  function renderTrashRow(task: ApiTask) {
    const subtasks = task.subtasks ?? [];
    const priority = task.priority ?? "normal";
    return (
      <div className="panel-row panel-row-trash" key={task.id} role="row">
        <div className="cell-title" role="cell">
          <span className="trash-mark" aria-hidden="true">
            🗑
          </span>
          <div className="task-body">
            <div className="task-main">
              <span className="task-title">{task.title}</span>
              {(task.tags ?? []).map((tag) => (
                <span className="tag-pill" key={tag}>
                  #{tag}
                </span>
              ))}
              {subtasks.length > 0 && (
                <span className="subtask-count">子任务 {subtasks.length} 条</span>
              )}
            </div>
            {task.note && (
              <p className="task-note" title={task.note}>
                {task.note}
              </p>
            )}
          </div>
        </div>
        <span className="cell-start" role="cell">
          {startText(task)}
        </span>
        <span className="cell-effort" role="cell">
          {effortText(task)}
        </span>
        <span className="cell-priority" role="cell">
          <span className={`priority ${priority}`}>{PRIORITY_LABELS[priority]}</span>
        </span>
        <span className="cell-delete" role="cell">
          <button
            className="restore"
            aria-label={`恢复「${task.title}」`}
            title="恢复到清单"
            onClick={() => onRestoreTrashed(task)}
          >
            恢复
          </button>
        </span>
      </div>
    );
  }

  function renderRow(task: ApiTask) {
    const subtasks = task.subtasks ?? [];
    const finished = subtasks.filter((item) => item.done).length;
    const overdue = isOverdue(task);
    const priority = task.priority ?? "normal";
    const urgent = urgency(task);
    const editing = editingId === task.id;
    const bucket = dueBucket(task, today, weekEnd);
    const repeat =
      task.repeat === "daily"
        ? "每天"
        : task.repeat === "weekly"
          ? "每周"
          : task.repeat === "monthly"
            ? "每月"
            : "";
    return (
      <div key={task.id} className={`panel-row-wrap${editing ? " editing" : ""}`}>
        <div
          role="row"
          className={`panel-row${task.done ? " done" : ""}${dragId === task.id ? " dragging" : ""} urgency-${urgent.level}`}
          onDragOver={(event) => {
            if (!dragId) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
            previewDuringDrag(task.id, event.clientY, event.currentTarget);
          }}
          onDrop={(event) => {
            event.preventDefault();
            commitDragOrder();
          }}
        >
          <div className="cell-title" role="cell">
            <span
              className="drag-handle"
              draggable={!editing}
              role="button"
              tabIndex={0}
              aria-label={`拖动「${task.title}」调整顺序`}
              title="拖动调整顺序"
              onDragStart={(event) => {
                setDragId(task.id);
                setPreviewRows(dragBase);
                event.dataTransfer.effectAllowed = "move";
              }}
              onDragEnd={() => {
                setDragId(null);
                setPreviewRows(null);
              }}
            >
              ⠿
            </span>
            {selectMode && (
              <input
                type="checkbox"
                className="row-select"
                aria-label={`选择「${task.title}」`}
                checked={selected.has(task.id)}
                onChange={() => toggleSelected(task.id)}
              />
            )}
            <button
              className="check"
              aria-label={
                task.done ? `把「${task.title}」重新打开` : `把「${task.title}」标记为完成`
              }
              aria-pressed={task.done}
              onClick={() => onToggle(task)}
            >
              {task.done ? "✓" : ""}
            </button>
            <div className="task-body">
              <div className="task-main">
                <button
                  type="button"
                  className="task-title-button"
                  title="点击编辑"
                  onClick={() => beginEdit(task)}
                >
                  {task.title}
                </button>
                {flatList && status === "open" && (
                  <span className={`mini-group group-${bucket}`}>{GROUP_META[bucket].label}</span>
                )}
                {repeat && <span className="repeat-tag">{repeat}</span>}
                {reminderDetail(task) !== "" && (
                  <span
                    className="bell"
                    title={`已设置提醒：${reminderDetail(task)}`}
                    aria-label={`已设置提醒：${reminderDetail(task)}`}
                  >
                    <BellIcon />
                  </span>
                )}
                {(task.tags ?? []).map((tag) => (
                  <span className="tag-pill" key={tag}>
                    #{tag}
                  </span>
                ))}
                {subtasks.length > 0 && (
                  <span className="subtask-count">
                    子任务 {finished}/{subtasks.length}
                  </span>
                )}
              </div>
              {task.note && (
                <p className="task-note" title={task.note}>
                  {task.note}
                </p>
              )}
              {subtasks.length > 0 && (
                <ul className="subtask-list">
                  {subtasks.map((subtask) => (
                    <li key={subtask.id} className={subtask.done ? "done" : ""}>
                      <button
                        className="subtask-check"
                        aria-label={
                          subtask.done
                            ? `把子任务「${subtask.title}」重新打开`
                            : `完成子任务「${subtask.title}」`
                        }
                        aria-pressed={subtask.done}
                        onClick={() => onToggleSubtask(task, subtask.id)}
                      >
                        {subtask.done ? "✓" : "○"}
                      </button>
                      <span className="subtask-title">{subtask.title}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
          <span
            className={`cell-start${overdue ? " overdue" : ""}`}
            role="cell"
            title={urgent.label || undefined}
          >
            {startText(task)}
          </span>
          <span className="cell-effort" role="cell">
            {effortText(task)}
          </span>
          <span className="cell-priority" role="cell">
            <span className={`priority ${priority}`}>{PRIORITY_LABELS[priority]}</span>
          </span>
          <span className="cell-delete" role="cell">
            <button
              className="edit"
              aria-label={`编辑「${task.title}」`}
              title="编辑"
              onClick={() => beginEdit(task)}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M4 20h4l10-10-4-4L4 16v4Z" />
                <path d="m14.5 5.5 4 4" />
              </svg>
            </button>
            <button
              className="delete"
              aria-label={`删除「${task.title}」`}
              onClick={() => onDelete(task)}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          </span>
        </div>
        {editing && draft && (
          <form
            className="task-edit"
            onSubmit={(event) => {
              event.preventDefault();
              void submitEdit(task);
            }}
          >
            <label className="task-edit-wide">
              标题
              <input
                value={draft.title}
                onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                maxLength={200}
                autoFocus
              />
            </label>
            <label>
              开始日期
              <input
                type="date"
                title="点击选择日期"
                value={draft.startDate}
                onClick={(event) => {
                  try {
                    event.currentTarget.showPicker?.();
                  } catch {
                    // 浏览器不支持或被拦截时仍可手动输入。
                  }
                }}
                onChange={(event) => setDraft({ ...draft, startDate: event.target.value })}
              />
            </label>
            <label>
              开始时刻
              <span className="time-parts">
                <input
                  type="number"
                  min={0}
                  max={23}
                  step={1}
                  inputMode="numeric"
                  aria-label="开始时刻的小时"
                  placeholder="时"
                  value={draft.hour}
                  onChange={(event) =>
                    setDraft({ ...draft, hour: event.target.value.replace(/\D/g, "").slice(0, 2) })
                  }
                  onBlur={() =>
                    setDraft((current) => {
                      if (!current) return current;
                      const value = current.hour.trim();
                      if (value === "") return current;
                      const hour = Math.min(23, Math.max(0, Number(value) || 0));
                      return { ...current, hour: String(hour).padStart(2, "0") };
                    })
                  }
                />
                <span className="time-colon" aria-hidden="true">
                  :
                </span>
                <input
                  type="number"
                  min={0}
                  max={59}
                  step={5}
                  inputMode="numeric"
                  aria-label="开始时刻的分钟"
                  placeholder="分"
                  value={draft.minute}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      minute: event.target.value.replace(/\D/g, "").slice(0, 2),
                    })
                  }
                  onBlur={() =>
                    setDraft((current) => {
                      if (!current) return current;
                      const value = current.minute.trim();
                      if (value === "") return current;
                      const minute = Math.min(59, Math.max(0, Number(value) || 0));
                      return { ...current, minute: String(minute).padStart(2, "0") };
                    })
                  }
                />
              </span>
            </label>
            <label>
              优先级
              <select
                value={draft.priority}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    priority: event.target.value as EditDraft["priority"],
                  })
                }
              >
                <option value="high">高</option>
                <option value="normal">中</option>
                <option value="low">低</option>
              </select>
            </label>
            <label>
              工作量（小时）
              <input
                type="number"
                min="0"
                max="100"
                step="0.5"
                value={draft.effort}
                onChange={(event) => setDraft({ ...draft, effort: event.target.value })}
                placeholder="未估算"
              />
            </label>
            <div className="task-edit-wide task-edit-reminder">
              <div className="reminder-row">
                <span className="reminder-label">
                  <BellIcon />
                  提醒
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={draft.remind}
                  aria-label="开启提醒"
                  className={`reminder-switch${draft.remind ? " active" : ""}`}
                  onClick={() => {
                    setEditError("");
                    setDraft({ ...draft, remind: !draft.remind });
                  }}
                >
                  <span className="reminder-knob" />
                </button>
                {draft.remind && (
                  <label className="reminder-lead">
                    开始前
                    <input
                      type="number"
                      min={0}
                      max={1440}
                      step={5}
                      value={draft.remindBefore}
                      onChange={(event) =>
                        setDraft({
                          ...draft,
                          remindBefore: event.target.value.replace(/\D/g, "").slice(0, 4),
                        })
                      }
                      aria-label="提前多少分钟提醒"
                    />
                    分钟
                  </label>
                )}
              </div>
              {!draft.startDate || !buildStartTime(draft.hour, draft.minute) ? (
                <p className="reminder-hint">先填写开始日期和具体时刻，才能设置提醒。</p>
              ) : null}
              {editError && <p className="task-edit-error">{editError}</p>}
            </div>
            <div className="task-edit-wide task-edit-subtasks">
              <span className="task-edit-label">子任务</span>
              {task.subtasks && task.subtasks.length > 0 ? (
                <ul className="task-edit-subtask-list">
                  {task.subtasks.map((subtask) => (
                    <li key={subtask.id} className={subtask.done ? "done" : ""}>
                      <span aria-hidden="true">{subtask.done ? "✓" : "○"}</span>
                      {subtask.title}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="task-edit-empty">还没有子任务，可以在这里加一条。</p>
              )}
              <div className="task-edit-subtask-add">
                <input
                  value={subtaskDraft}
                  maxLength={200}
                  placeholder="子任务标题，例如 整理数据"
                  aria-label="新子任务标题"
                  onChange={(event) => setSubtaskDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter") return;
                    event.preventDefault();
                    const title = subtaskDraft.trim();
                    if (!title) return;
                    void onAddSubtask(task, title);
                    setSubtaskDraft("");
                  }}
                />
                <button
                  type="button"
                  disabled={!subtaskDraft.trim()}
                  onClick={() => {
                    const title = subtaskDraft.trim();
                    if (!title) return;
                    void onAddSubtask(task, title);
                    setSubtaskDraft("");
                  }}
                >
                  添加子任务
                </button>
              </div>
            </div>
            <label className="task-edit-wide">
              备注
              <textarea
                rows={2}
                value={draft.note}
                maxLength={2000}
                onChange={(event) => setDraft({ ...draft, note: event.target.value })}
                placeholder="补充说明，会显示在任务标题下方"
              />
            </label>
            <div className="task-edit-actions">
              <button type="submit">保存</button>
              <button
                type="button"
                onClick={() => {
                  setEditingId(null);
                  setDraft(null);
                  setSubtaskDraft("");
                }}
              >
                取消
              </button>
            </div>
          </form>
        )}
      </div>
    );
  }

  return (
    <aside className="panel" aria-label="待办清单">
      <div className="panel-head">
        <div>
          <h2>全部任务</h2>
          <p className="panel-subtitle">用中文说一声就能新建、完成或删除任务。</p>
        </div>
        <div className="panel-head-actions">
          <button
            className="new-task"
            type="button"
            aria-label="新建任务"
            title="新建任务"
            onClick={beginCreate}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
          <button
            className={`ghost${reminderOn ? " active" : ""}`}
            type="button"
            aria-pressed={reminderOn}
            onClick={onToggleReminders}
            disabled={reminder === "unsupported"}
            title={
              reminder === "denied"
                ? "浏览器已拒绝通知权限，可在站点设置里重新允许"
                : reminder === "unsupported"
                  ? "当前浏览器不支持系统通知"
                  : "任务快开始时弹出浏览器通知"
            }
          >
            {reminder === "unsupported"
              ? "无提醒"
              : reminder === "denied"
                ? "提醒被拒"
                : reminderOn
                  ? "提醒已开"
                  : "开启提醒"}
          </button>
          <button
            className="ghost"
            onClick={onRefresh}
            disabled={loading}
            aria-label="刷新任务清单"
            title="重新读取清单，不会清空输入框和当前筛选"
          >
            {loading ? "刷新中…" : "刷新清单"}
          </button>
          {typeof updatedAt === "number" && (
            <span className="panel-updated" aria-label="最近一次更新时间">
              刚刚更新{" "}
              {new Date(updatedAt).toLocaleTimeString("zh-CN", {
                hour: "2-digit",
                minute: "2-digit",
                hour12: false,
              })}
            </span>
          )}
        </div>
      </div>
      <div className="panel-views" role="tablist" aria-label="清单视图">
        <button
          role="tab"
          aria-selected={view === "list"}
          className={view === "list" ? "active" : ""}
          onClick={() => setView("list")}
        >
          清单
        </button>
        <button
          role="tab"
          aria-selected={view === "calendar"}
          className={view === "calendar" ? "active" : ""}
          onClick={() => setView("calendar")}
        >
          日历
        </button>
      </div>
      {notice && (
        <p className="panel-notice" role="status">
          {notice}
        </p>
      )}
      {undo && (
        <div className="panel-undo" role="status">
          <span>{undo.label}</span>
          <button type="button" onClick={onUndo}>
            撤销
          </button>
        </div>
      )}
      <div className="panel-toolbar">
        {view === "list" && (
          <div className="panel-tabs" role="tablist" aria-label="任务状态">
            {STATUSES.map((item) => (
              <button
                key={item.value}
                role="tab"
                aria-selected={status === item.value}
                className={status === item.value ? "active" : ""}
                onClick={() => setStatus(item.value)}
              >
                {item.label} {counts[item.value]}
              </button>
            ))}
          </div>
        )}
        <div className="panel-tools">
          <input
            className="panel-search"
            type="search"
            value={query}
            placeholder="搜索标题、备注或标签…"
            aria-label="搜索任务"
            onChange={(event) => setQuery(event.target.value)}
          />
          {status !== "trash" && (
            <button
              type="button"
              className={`panel-toggle${showFilters || activeFilters > 0 ? " active" : ""}`}
              aria-expanded={showFilters}
              onClick={() => setShowFilters((value) => !value)}
            >
              筛选{activeFilters > 0 ? ` ${activeFilters}` : ""}
            </button>
          )}
          {view === "list" && status === "trash" && (
            <button
              type="button"
              className={`panel-toggle${emptyArmed ? " danger" : ""}`}
              disabled={trash.length === 0}
              onClick={() => {
                if (!emptyArmed) {
                  setEmptyArmed(true);
                  return;
                }
                setEmptyArmed(false);
                onEmptyTrash();
              }}
            >
              {emptyArmed ? `确认清倒 ${trash.length} 项` : "清倒"}
            </button>
          )}
          {view === "list" && status !== "trash" && (
            <>
              <button
                type="button"
                className={`panel-toggle${selectMode ? " active" : ""}`}
                aria-pressed={selectMode}
                onClick={() => {
                  setSelectMode((value) => !value);
                  setSelected(new Set());
                }}
              >
                {selectMode ? "退出多选" : "多选"}
              </button>
              <div className="sort-wrap">
                <button
                  type="button"
                  className={`panel-toggle${sortMenuOpen ? " active" : ""}`}
                  aria-haspopup="menu"
                  aria-expanded={sortMenuOpen}
                  onClick={() => setSortMenuOpen((open) => !open)}
                >
                  排序
                </button>
                {sortMenuOpen && (
                  <div className="sort-menu" role="menu" aria-label="排序方式">
                    <button type="button" role="menuitem" onClick={() => applySort("time")}>
                      按开始时间
                    </button>
                    <button type="button" role="menuitem" onClick={() => applySort("effort")}>
                      按工作量
                    </button>
                    <button type="button" role="menuitem" onClick={() => applySort("priority")}>
                      按优先级
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
        {showFilters && status !== "trash" && (
          <div className="panel-filters">
            <select
              aria-label="按标签筛选"
              className="panel-select"
              value={tagFilter}
              onChange={(event) => setTagFilter(event.target.value)}
            >
              <option value="all">全部标签</option>
              {allTags.map((tag) => (
                <option key={tag} value={tag}>
                  #{tag}
                </option>
              ))}
            </select>
            {view === "list" && (
              <select
                aria-label="按时间筛选"
                className="panel-select"
                value={timeFilter}
                onChange={(event) => setTimeFilter(event.target.value as TimeFilter)}
              >
                {TIME_OPTIONS.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            )}
            <select
              aria-label="按优先级筛选"
              className="panel-select"
              value={priorityFilter}
              onChange={(event) => setPriorityFilter(event.target.value as PriorityFilter)}
            >
              <option value="all">全部优先级</option>
              <option value="high">高优先级</option>
              <option value="normal">中优先级</option>
              <option value="low">低优先级</option>
            </select>
            <select
              aria-label="按工作量筛选"
              className="panel-select"
              value={effortFilter}
              onChange={(event) => setEffortFilter(event.target.value as EffortFilter)}
            >
              {EFFORT_OPTIONS.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {view === "list" && selectMode && status !== "trash" && (
        <div className="panel-batch">
          <button type="button" className="batch-select" onClick={selectVisible}>
            <span
              className={`batch-check${
                selectedTasks.length === visible.length && visible.length > 0 ? " checked" : ""
              }`}
              aria-hidden="true"
            >
              {selectedTasks.length === visible.length && visible.length > 0 ? "✓" : ""}
            </span>
            {selectedTasks.length === visible.length ? "取消全选" : `全选当前 ${visible.length} 项`}
          </button>
          {selectedTasks.length > 0 && (
            <>
              <span className="batch-count">已选 {selectedTasks.length} 项</span>
              <button
                type="button"
                onClick={() => {
                  onBatchDone(selectedTasks);
                  setSelected(new Set());
                }}
              >
                完成
              </button>
              <button
                type="button"
                className="danger"
                onClick={() => {
                  onBatchDelete(selectedTasks);
                  setSelected(new Set());
                }}
              >
                删除
              </button>
              <button type="button" className="batch-cancel" onClick={() => setSelected(new Set())}>
                取消
              </button>
            </>
          )}
        </div>
      )}
      {creating && draft && view === "list" && (
        <form
          className="task-edit task-edit-new"
          onSubmit={(event) => {
            event.preventDefault();
            void submitCreate();
          }}
        >
          <div className="task-edit-head">
            <span>新建任务</span>
            <button
              type="button"
              className="task-edit-close"
              aria-label="取消新建"
              onClick={() => {
                setCreating(false);
                setDraft(null);
              }}
            >
              ×
            </button>
          </div>
          <label className="task-edit-wide">
            标题
            <input
              value={draft.title}
              onChange={(event) => setDraft({ ...draft, title: event.target.value })}
              maxLength={200}
              autoFocus
              placeholder="要做什么？"
            />
          </label>
          <label>
            开始日期
            <input
              type="date"
              title="点击选择日期"
              value={draft.startDate}
              onClick={(event) => {
                try {
                  event.currentTarget.showPicker?.();
                } catch {
                  // 浏览器不支持或被拦截时仍可手动输入。
                }
              }}
              onChange={(event) => setDraft({ ...draft, startDate: event.target.value })}
            />
          </label>
          <label>
            开始时刻
            <span className="time-parts">
              <input
                type="number"
                min={0}
                max={23}
                step={1}
                inputMode="numeric"
                aria-label="新建任务开始时刻的小时"
                placeholder="时"
                value={draft.hour}
                onChange={(event) =>
                  setDraft({ ...draft, hour: event.target.value.replace(/\D/g, "").slice(0, 2) })
                }
              />
              <span className="time-colon" aria-hidden="true">
                :
              </span>
              <input
                type="number"
                min={0}
                max={59}
                step={5}
                inputMode="numeric"
                aria-label="新建任务开始时刻的分钟"
                placeholder="分"
                value={draft.minute}
                onChange={(event) =>
                  setDraft({ ...draft, minute: event.target.value.replace(/\D/g, "").slice(0, 2) })
                }
              />
            </span>
          </label>
          <label>
            优先级
            <select
              value={draft.priority}
              onChange={(event) =>
                setDraft({ ...draft, priority: event.target.value as EditDraft["priority"] })
              }
            >
              <option value="high">高</option>
              <option value="normal">中</option>
              <option value="low">低</option>
            </select>
          </label>
          <label>
            工作量（小时）
            <input
              type="number"
              min="0"
              max="100"
              step="0.5"
              value={draft.effort}
              onChange={(event) => setDraft({ ...draft, effort: event.target.value })}
              placeholder="未估算"
            />
          </label>
          <p className="task-edit-hint">保存后可以在编辑里继续添加子任务。</p>
          <label className="task-edit-wide">
            备注
            <textarea
              rows={2}
              value={draft.note}
              maxLength={2000}
              onChange={(event) => setDraft({ ...draft, note: event.target.value })}
              placeholder="补充说明，会显示在任务标题下方"
            />
          </label>
          <div className="task-edit-actions">
            <button type="submit" disabled={!draft.title.trim()}>
              保存
            </button>
            <button
              type="button"
              onClick={() => {
                setCreating(false);
                setDraft(null);
              }}
            >
              取消
            </button>
          </div>
        </form>
      )}
      {view === "calendar" ? (
        <TaskCalendar tasks={pool} onToggle={onToggle} />
      ) : (
        <div
          className={`panel-table${creating ? " creating" : ""}`}
          role="table"
          aria-label="任务表格"
        >
          <div className="panel-row panel-row-head" role="row">
            <span role="columnheader">任务名称</span>
            <span role="columnheader">开始时间</span>
            <span role="columnheader">工作量</span>
            <span role="columnheader">优先级</span>
            <span role="columnheader" aria-label="操作" />
          </div>
          {listEmpty ? (
            <p className="panel-empty">
              {status === "trash" ? emptyText : loading ? "正在读取清单…" : emptyText}
            </p>
          ) : status === "trash" ? (
            <div className="panel-group panel-trash" role="rowgroup">
              {visible.map(renderTrashRow)}
            </div>
          ) : previewRows ? (
            <div className="panel-group panel-sorting" role="rowgroup">
              {previewRows.map(renderRow)}
            </div>
          ) : flatList ? (
            <div className="panel-group" role="rowgroup">
              {visible.map(renderRow)}
            </div>
          ) : (
            shownGroups.map((group) => (
              <div className={`panel-group group-${group.key}`} key={group.key} role="rowgroup">
                <div className="panel-group-head">
                  <span className="group-tag">{GROUP_META[group.key].label}</span>
                  <span className="group-count">{group.tasks.length}</span>
                </div>
                {group.tasks.map(renderRow)}
              </div>
            ))
          )}
        </div>
      )}
      <p className="panel-note">
        {status === "trash"
          ? "废纸篓最多保留 20 条，超过后会自动清理最早删除的。"
          : "可以直接在对话里说「牛奶买好了」让小明更新清单。"}
      </p>
    </aside>
  );
}
