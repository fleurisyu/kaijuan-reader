// Find the longest page ending at a known text offset. Only measure one
// candidate per step, and never cross an explicit page break.
export function previousPageStart(text, end, fits) {
  if (end <= 0) return 0;
  const stop = text[end - 1] === "\f" ? end - 1 : end;
  let low = Math.max(0, end - 4096);
  const pageBreak = text.slice(low, stop).lastIndexOf("\f");
  if (pageBreak >= 0) low += pageBreak + 1;
  let high = Math.min(stop, end - 1);
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (fits(text.slice(mid, stop))) high = mid;
    else low = mid + 1;
  }
  if (low > 0 && /[\uDC00-\uDFFF]/.test(text[low])) low--;
  return low;
}
