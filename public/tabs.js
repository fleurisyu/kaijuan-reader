// 彩签在封面、阅读页侧边与完整列表三处出现，按 D-07 使用三套规则：
// 封面按原文位置平铺或叠放，侧边按最近使用，完整列表始终按原文位置。
// 这里只放纯函数，便于脱离界面单测阈值与边界。

export const COVER_TOP = 0.185; // 首枚距封面顶边 18.5%
export const COVER_STEP = 0.24; // 平铺间距（封面高度比例）
export const COVER_TAG_HEIGHT = 0.2; // 单枚彩签约占封面高度
export const FLAT_LIMIT = 4; // 1 至 4 枚平铺，第 5 枚起叠放
export const SIDE_LIMIT = 4; // 阅读页侧边只保留最近 4 枚
export const STACK_GAP = 12; // 后两层各露 12px
export const STACK_DEPTH = 3; // 完整显示 1 枚 + 后两层

export const showable = (tags = []) => tags.filter((tag) => tag && !tag.unlocated);

export const byPosition = (a, b) =>
  a.start - b.start || (a.created ?? 0) - (b.created ?? 0);

// 最近使用优先；没有使用记录时按创建时间从新到旧补足。
export const byRecent = (a, b) =>
  (b.usedAt ?? 0) - (a.usedAt ?? 0) ||
  (b.created ?? 0) - (a.created ?? 0) ||
  a.start - b.start;

export function countLabel(total) {
  return total > 99 ? "99+" : String(total);
}

// 完整列表：可定位的按原文位置，无法定位的排在最后单独提示。
export function listTags(tags = []) {
  const located = showable(tags).sort(byPosition);
  return [...located, ...tags.filter((tag) => tag?.unlocated)];
}

export function coverTags(tags = []) {
  const list = showable(tags).sort(byPosition);
  const total = list.length;
  if (!total) return { mode: "none", total, items: [], layers: [], label: "" };
  if (total <= FLAT_LIMIT) {
    // 首枚固定 18.5%；平铺与叠放起点一致，随书缩放。
    const span = Math.max(0, 0.92 - COVER_TAG_HEIGHT - COVER_TOP);
    const step = total > 1 ? Math.min(COVER_STEP, span / (total - 1)) : COVER_STEP;
    return {
      mode: "flat",
      total,
      items: list.map((tag, index) => ({ tag, top: COVER_TOP + index * step })),
      layers: [],
      label: "",
    };
  }
  // 第 5 枚起叠放：最近使用的一枚完整显示，后两层向下各露 12px。
  const layers = [...list]
    .sort(byRecent)
    .slice(0, STACK_DEPTH)
    .map((tag, index) => ({ tag, offset: index * STACK_GAP }));
  return { mode: "stack", total, items: [], layers, label: countLabel(total) };
}

export function sideTags(tags = [], limit = SIDE_LIMIT) {
  const list = showable(tags).sort(byRecent);
  return {
    items: list.slice(0, limit),
    total: list.length,
    label: countLabel(list.length),
  };
}

// 点签即记一次使用；只改这一枚的 usedAt，不动正文、进度与书签。
export function usageTime(tags = [], id, now = Date.now()) {
  return tags.map((tag) => (tag.id === id ? { ...tag, usedAt: now } : tag));
}

export function cleanName(value) {
  return [...String(value ?? "").trim()].slice(0, 4).join("") || "书签";
}
