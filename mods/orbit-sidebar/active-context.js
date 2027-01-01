/**
 * Resolve the displayed terminal, not the parent pane behind a terminal peek.
 * @param {ReturnType<typeof import('herdr').focused>} focus
 * @param {ReturnType<typeof import('herdr').panes>} panes
 * @param {ReturnType<typeof import('herdr').agents>} agents
 */
export function activeContext(focus, panes, agents) {
  const terminal = focus?.shown ?? focus?.terminal;
  if (!terminal) return null;
  const pane = panes.find((item) => item.terminal === terminal) ?? null;
  const agent = agents.find((item) => item.address === terminal) ?? null;
  return { terminal, pane, agent, cwd: focus.cwd ?? pane?.cwd ?? null };
}

export const CONTEXT_CARD = { border: 1, paddingX: 9, paddingY: 6, gap: 3, title: 17, metrics: 25, bar: 7, row: 16 };

/** @param {'rail' | 'empty' | 'usage'} state @param {number} [detailRows] @param {boolean} [stackMetrics] */
export function contextPanelHeight(state, detailRows = 0, stackMetrics = false) {
  const { border, paddingY, gap, title, metrics, bar, row } = CONTEXT_CARD;
  if (state === "rail") return 42;
  const base = border + 2 * paddingY + title;
  if (state === "empty") return base + gap + row;
  return base + metrics + bar + 2 * gap + detailRows * (row + gap) + (stackMetrics ? row + gap : 0);
}

/** @param {number[]} counts @param {number} capacity @param {number} trackPx */
export function contextBarWidths(counts, capacity, trackPx) {
  const used = counts.reduce((sum, count) => sum + count, 0);
  if (used <= 0 || capacity <= 0 || trackPx <= 0) return counts.map(() => 0);
  const exact = counts.map((count) => count / Math.max(used, capacity) * trackPx);
  const occupied = used / Math.max(used, capacity) * trackPx;
  const visible = counts.filter((count) => count > 0).length;
  // Keep ordinary fills proportional. Fund small segments from the larger ones
  // before taking any free space; only an overall sub-minimum fill grows.
  const minimum = Math.min(3, trackPx / visible);
  const extra = Math.max(0, occupied - visible * minimum);
  const surplus = exact.reduce((sum, width) => sum + Math.max(0, width - minimum), 0);
  return exact.map((width) => width === 0 ? 0
    : minimum + (surplus > 0 ? Math.max(0, width - minimum) * extra / surplus : 0));
}
