import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(
  new URL("../artifacts/data-app/package.json", import.meta.url),
);
const { createServer: createViteServer, resolveConfig } = require("vite");

test("development API proxy preserves the browser Host and Origin for organisation requests", async () => {
  // No application, credentials, database or employee data is used here.
  const backend = createServer((req, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ host: req.headers.host, origin: req.headers.origin }));
  });
  let vite, frontend;
  try {
    await new Promise((resolve) => backend.listen(0, "127.0.0.1", resolve));
    const target = `http://127.0.0.1:${backend.address().port}`;
    const config = await resolveConfig(
      {
        configFile: new URL("../artifacts/data-app/vite.config.ts", import.meta.url).pathname,
      },
      "serve",
    );
    const proxy = config.server.proxy["/api"];
    // Exercise the configured proxy behaviour with an isolated local backend.
    vite = await createViteServer({
      configFile: false,
      server: {
        middlewareMode: true,
        hmr: false,
        proxy: { "/api": typeof proxy === "string" ? target : { ...proxy, target } },
      },
    });
    frontend = createServer(vite.middlewares);
    await new Promise((resolve) => frontend.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${frontend.address().port}`;
    const response = await fetch(origin + "/api/hrms/organisation-chart/admin/matching/preview", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ options: {} }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { host: new URL(origin).host, origin });
  } finally {
    if (frontend) await new Promise((resolve) => frontend.close(resolve));
    await vite?.close();
    await new Promise((resolve) => backend.close(resolve));
  }
});
