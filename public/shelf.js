// 书架的位置与状态规则放在纯函数里，便于脱离界面单测。
// 叠放视图只露最多 5 本，选中书始终居中；展开视图保持同一顺序。

export const STACK_SIZE = 5; // 叠放时同时出现的书册数
export const MOTION_MS = 280; // 侧边切书的过渡时长

export function visibleOrders(length, current, expanded) {
  if (!length) return [];
  if (expanded) return Array.from({ length }, (_, index) => index - current);
  const reach = Math.min(2, Math.floor(length / 2));
  return Array.from(
    { length: Math.min(STACK_SIZE, length) },
    (_, index) => index - reach,
  );
}

// 移出后仍保留记录的书分为三种：试读书可一键恢复、等待重新导入正文、
// 正文已移出但阅读记录还在。状态文案与恢复方式都由这一处决定。
export function retiredState(item, sample = false) {
  if (item.removed && sample)
    return {
      kind: "sample",
      label: "试读书已移出，阅读记录保留",
      action: "恢复试读书",
    };
  if (item.removed && item.pendingText)
    return {
      kind: "waiting",
      label: "正文已移出，阅读记录已暂存",
      action: "导入正文恢复",
    };
  if (item.removed)
    return {
      kind: "removed",
      label: "正文已移出，阅读记录保留",
      action: "重新导入恢复",
    };
  if (item.pendingText)
    return {
      kind: "waiting",
      label: "阅读记录已恢复，等待导入正文",
      action: "导入正文恢复",
    };
  return { kind: "active", label: "在书架上", action: "" };
}

export function retiredSummary(count) {
  return count > 0 ? "已移出的书（" + count + "）" : "已移出的书";
}

// 三层书脊书架：桌面每层 8 本、窄屏每层 4 本，每架 3 层。
// 第 25 本（窄屏第 13 本）另起一架；顺序始终按书籍列表从左至右、从上至下。
export const SPINE_ROWS = 3;
export const SPINE_PER_ROW = 8;
export const SPINE_PER_ROW_NARROW = 4;
export const PULL_MS = 260; // 书脊抽出后才摊开

export const spinePerRow = (isNarrow) =>
  isNarrow ? SPINE_PER_ROW_NARROW : SPINE_PER_ROW;
export const rackCapacity = (perRow = SPINE_PER_ROW) => perRow * SPINE_ROWS;
export function rackCount(total, perRow = SPINE_PER_ROW) {
  if (!total) return 0;
  return Math.ceil(total / rackCapacity(perRow));
}
export const rackOf = (index, perRow = SPINE_PER_ROW) =>
  Math.max(0, Math.floor(index / rackCapacity(perRow)));
export const clampRack = (rack, total, perRow = SPINE_PER_ROW) =>
  Math.min(Math.max(0, rackCount(total, perRow) - 1), Math.max(0, rack));

// 每一层给出该架的绝对书序；超出本架的位置不返回。
export function rackRows(total, perRow = SPINE_PER_ROW, rack = 0) {
  const start = clampRack(rack, total, perRow) * rackCapacity(perRow);
  return Array.from({ length: SPINE_ROWS }, (_, row) => {
    const from = start + row * perRow;
    return Array.from({ length: perRow }, (_, col) => from + col).filter(
      (index) => index < total,
    );
  });
}

// 书脊宽度有限：先用字号和字间距收，再省略，悬停由界面显示全称。
// 竖排不做横排回退；高字比按 1.12 估算，与 line-height 对应。
export function spineTitle(title, { height = 150 } = {}) {
  const chars = Array.from(String(title ?? "").trim() || "无题");
  // 上下留出金线与书脊边，窄屏书脊更矮时留白也收紧，否则只剩一两个字。
  const usable = Math.max(26, height - Math.max(12, Math.round(height * 0.12)));
  const minFont = height < 90 ? 8 : 9;
  const font = Math.min(
    15,
    Math.max(minFont, Math.floor(usable / (chars.length * 1.12))),
  );
  const capacity = Math.max(1, Math.floor(usable / (font * 1.12)));
  const kept = chars.length > capacity ? chars.slice(0, capacity - 1) : chars;
  const shown = kept.join("") + (chars.length > capacity ? "…" : "");
  return {
    font,
    shown,
    truncated: shown !== chars.join(""),
    letterSpacing: chars.length > 8 ? "0.02em" : chars.length > 5 ? "0.06em" : "0.12em",
  };
}

// 书名浮层贴边时按视口夹回：返回需要的横向位移，0 表示已在屏内。
export function tipShift({ left, right }, width, edge = 8) {
  if (left < edge) return edge - left;
  if (right > width - edge) return width - edge - right;
  return 0;
}

// 书脊高度小幅错落，按书号固定，重排后不会跳动。
export function spineHeight(id, { min = 86, max = 100 } = {}) {
  let hash = 0;
  for (const char of String(id ?? "")) hash = (hash * 31 + char.charCodeAt(0)) % 1009;
  return min + (hash % (max - min + 1));
}
