// 「笔记」列表的分层与删除范围文案。列表不显示笔具名称，只用内容层级、
// 文字提示与颜色区分原文、个人批注和 AI 记录。这里保持纯函数，便于单测。

export const NOTE_LABELS = Object.freeze({
  quote: "原文",
  note: "我的批注",
  ai: "AI 记录",
});

const usable = (record) =>
  Number.isFinite(record?.start) &&
  Number.isFinite(record?.end) &&
  record.end > record.start;

// 相同起止位置合并为一项；部分交叉各自保留，按原文位置排列。
// 高亮被擦除后，回答仍按自己的起止位置单独成组，入口不会消失。
export function noteGroups({ text = "", marks = [], answers = [] } = {}) {
  const groups = new Map();
  const groupFor = (start, end) => {
    const key = start + ":" + end;
    if (!groups.has(key))
      groups.set(key, {
        key,
        start,
        end,
        quote: text.slice(start, end),
        tools: [],
        markIds: [],
        notes: [],
        answers: [],
      });
    return groups.get(key);
  };
  for (const mark of marks) {
    if (!usable(mark)) continue;
    const group = groupFor(mark.start, mark.end);
    if (mark.id && !group.markIds.includes(mark.id)) group.markIds.push(mark.id);
    if (mark.tool && !group.tools.includes(mark.tool))
      group.tools.push(mark.tool);
    const note = typeof mark.note === "string" ? mark.note.trim() : "";
    if (note && mark.tool === "pen")
      group.notes.push({ id: mark.id, text: note });
  }
  for (const answer of answers) {
    if (!usable(answer)) continue;
    groupFor(answer.start, answer.end).answers.push({
      id: answer.id,
      mark: answer.mark || "",
      question: answer.question || "",
      summary: answer.summary || "",
      mode: answer.mode || "",
      status: answer.status || "",
      created: answer.created || 0,
    });
  }
  const list = [...groups.values()].sort(
    (a, b) => a.start - b.start || a.end - b.end,
  );
  for (const group of list) {
    group.answers.sort((a, b) => a.created - b.created);
    group.hasNote = group.notes.length > 0;
    group.hasAi = group.answers.length > 0 || group.tools.includes("marker");
  }
  return list;
}

// 擦除前先说明要删除哪一层；带个人批注时把内容原样展示给读者确认。
export function eraseCopy(mark, answerCount = 0) {
  const pen = mark?.tool === "pen";
  const note = pen && typeof mark?.note === "string" ? mark.note.trim() : "";
  return {
    layer: pen ? "钢笔批注" : "荧光高亮",
    title: pen ? "擦掉这处钢笔批注？" : "擦掉这处荧光高亮？",
    note,
    keep: pen
      ? "只会删除这一层钢笔线及其中的笔记；同段的荧光高亮与所有 AI 记录都会保留。"
      : answerCount
        ? "只会删除这一层荧光高亮；关联的 " +
          answerCount +
          " 条 AI 记录会保留，仍可从「笔记」查到。"
        : "只会删除这一层荧光高亮；同段的钢笔批注与 AI 记录都会保留。",
    confirm: pen ? "擦除钢笔批注" : "擦除荧光高亮",
  };
}

// 「移出并清空」前逐项列出将删除的范围。copies/letters 为笔记本与信笺预留，
// 当前没有对应数据时不显示；有数据时沿用同一文案结构。
export function clearScopeLines({
  pen = 0,
  marker = 0,
  notes = 0,
  answers = 0,
  tags = 0,
  bookmark = 0,
  progress = 0,
  letters = 0,
  copies = 0,
} = {}) {
  const lines = [
    "勾画 " +
      (pen + marker) +
      " 处（钢笔 " +
      pen +
      " 处、荧光 " +
      marker +
      " 处）",
    "个人批注 " + notes + " 条",
    "AI 记录 " + answers + " 条",
  ];
  if (letters) lines.push("整书信笺 " + letters + " 张");
  if (tags) lines.push("彩签 " + tags + " 枚");
  if (bookmark) lines.push("返回书签 " + bookmark + " 枚");
  if (progress) lines.push("阅读进度与最后阅读位置");
  if (copies)
    lines.push(
      "跨书笔记本中的 " +
        copies +
        " 份独立副本需另行管理，不会随本书一起删除",
    );
  return lines;
}
