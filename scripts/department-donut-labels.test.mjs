import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(
  process.cwd() + "/artifacts/api-server/package.json",
);
const built = await require("esbuild").build({
  entryPoints: ["artifacts/data-app/src/lib/department-donut-labels.ts"],
  bundle: true,
  write: false,
  platform: "node",
  format: "esm",
});
const { departmentDonutLabels } = await import(
  "data:text/javascript;base64," +
    Buffer.from(built.outputFiles[0].text).toString("base64")
);
const data = [
  { name: "Engineering", value: 2 },
  { name: "Operations", value: 60 },
  { name: "Finance", value: 20 },
  { name: "Quality", value: 4 },
  { name: "IT", value: 2 },
  { name: "Safety", value: 1 },
  { name: "Administration", value: 1 },
];
const before = JSON.stringify(data);
for (const geometry of [
  { cx: 180, cy: 82, innerRadius: 45, outerRadius: 78 },
  { cx: 124, cy: 70, innerRadius: 38, outerRadius: 65 },
  { cx: 100, cy: 50, innerRadius: 27, outerRadius: 47 },
]) {
  const labels = departmentDonutLabels(data, geometry);
  assert.equal(labels.length, data.length);
  assert.equal(labels[0].text, "2.2%");
  assert.equal(labels[0].outside, true);
  for (const label of labels) {
    assert.ok(
      [label.x, label.y, label.anchorX, label.anchorY].every(Number.isFinite),
    );
    if (!label.outside)
      assert.ok(
        Math.abs(
          Math.hypot(label.x - geometry.cx, label.y - geometry.cy) -
            (geometry.innerRadius + geometry.outerRadius) / 2,
        ) < 0.001,
      );
  }
  for (const side of [-1, 1]) {
    const lane = labels
      .filter((l) => l.outside && l.side === side)
      .sort((a, b) => a.y - b.y);
    for (let i = 1; i < lane.length; i++)
      assert.ok(lane[i].y - lane[i - 1].y >= lane[i].fontSize + 2);
  }
}
const changed = departmentDonutLabels(
  [
    { name: "Engineering", value: 20 },
    { name: "Others", value: 70 },
  ],
  { cx: 124, cy: 70, innerRadius: 38, outerRadius: 65 },
);
assert.equal(changed[0].text, "22.2%");
assert.equal(changed[0].outside, false);
assert.deepEqual(
  departmentDonutLabels([], {
    cx: 124,
    cy: 70,
    innerRadius: 38,
    outerRadius: 65,
  }),
  [],
);
assert.equal(JSON.stringify(data), before);
console.log(
  "PASS: Engineering 2.2%, every department retained, collision-free small-label lanes, unchanged large-label radius, dynamic data/geometry, and input preservation.",
);
