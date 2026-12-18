// Keep original ranges intact in storage. Only split the displayed text where
// a pen line or a highlighter stroke starts or ends.
export function markedRuns(marks, start, end) {
  const events = [];
  for (const mark of marks) {
    if (mark.start >= end || mark.end <= start) continue;
    events.push({ at: Math.max(start, mark.start), mark, entering: true });
    events.push({ at: Math.min(end, mark.end), mark, entering: false });
  }
  events.sort((a, b) => a.at - b.at || Number(a.entering) - Number(b.entering));
  const layers = { pen: null, marker: null };
  const runs = [];
  let from = start;
  for (const { at, mark, entering } of events) {
    if (from < at && (layers.pen || layers.marker)) {
      runs.push({ start: from, end: at, ...layers });
    }
    layers[mark.tool] = entering ? mark : null;
    from = at;
  }
  return runs;
}
