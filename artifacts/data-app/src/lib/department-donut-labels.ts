/** Label geometry only: shares retain the dashboard's one-decimal rounding.
 * Packing labels into separate left/right lanes keeps small, adjacent slices
 * readable without changing the donut radius or employee counts.
 */
export function departmentDonutLabels(
  data: { name: string; value: number }[],
  geometry: {
    cx: number;
    cy: number;
    innerRadius: number;
    outerRadius: number;
  },
) {
  const { cx, cy, innerRadius, outerRadius } = geometry;
  if (
    ![cx, cy, innerRadius, outerRadius].every(Number.isFinite) ||
    outerRadius <= 0
  )
    return [];
  const total = data.reduce((sum, row) => sum + row.value, 0);
  if (total <= 0) return [];
  const sweep = 360 - data.filter((row) => row.value !== 0).length * 2;
  let end = 0;
  const labels = data.map((row, index) => {
    const share = (row.value / total) * 100;
    const start = end + (index > 0 && row.value !== 0 ? 2 : 0);
    end = start + (row.value / total) * sweep;
    const angle = ((-(start + end) / 2) * Math.PI) / 180;
    const radius = (innerRadius + outerRadius) / 2;
    return {
      name: row.name,
      text: `${share.toFixed(1)}%`,
      outside: share < 6,
      side: Math.cos(angle) >= 0 ? 1 : -1,
      x: cx + radius * Math.cos(angle),
      y: cy + radius * Math.sin(angle),
      leaderX: cx + (Math.cos(angle) >= 0 ? 1 : -1) * (outerRadius + 5),
      anchorX: cx + outerRadius * Math.cos(angle),
      anchorY: cy + outerRadius * Math.sin(angle),
      fontSize: 12,
    };
  });
  // ShareDonut uses a 2px top/side margin, cx=50%, cy=46%. These bounds
  // follow the actual Recharts geometry after the responsive legend reflows.
  const width = cx * 2;
  const bottom = 2 + (cy - 2) / 0.46;
  for (const side of [-1, 1]) {
    const lane = labels
      .filter((l) => l.outside && l.side === side)
      .sort((a, b) => a.anchorY - b.anchorY);
    if (!lane.length) continue;
    let gap = 15;
    let slots: number[] = [];
    let x = 0;
    let fontSize = 11;
    // Dense legends leave less vertical plot space. Adapt the callout text
    // and spacing together rather than allowing labels to overlap.
    do {
      fontSize = Math.min(11, gap - 3);
      const textWidth = fontSize * 3.1;
      x =
        side > 0
          ? Math.min(cx + outerRadius + 10, width - textWidth - 4)
          : Math.max(cx - outerRadius - 10, textWidth + 4);
      const distance = Math.abs(x - cx);
      const clearance = Math.sqrt(
        Math.max(0, (outerRadius + 4) ** 2 - distance ** 2),
      );
      slots = [];
      for (let y = fontSize / 2 + 3; y <= bottom - fontSize / 2 - 3; y += gap) {
        // Keep each label outside the circle even when a narrow chart leaves
        // too little horizontal space beside the ring at its widest point.
        if (Math.abs(y - cy) >= clearance) slots.push(y);
      }
      if (slots.length >= lane.length || gap <= 4) break;
      gap -= 0.5;
    } while (true);
    let previous = -1;
    lane.forEach((label, index) => {
      const last = slots.length - (lane.length - index);
      let closest = previous + 1;
      for (let i = closest; i <= last; i++) {
        if (
          Math.abs(slots[i] - label.anchorY) <
          Math.abs(slots[closest] - label.anchorY)
        )
          closest = i;
      }
      closest = Math.min(last, closest);
      label.x = x;
      label.y = slots[closest];
      label.fontSize = fontSize;
      previous = closest;
    });
  }
  return labels;
}
