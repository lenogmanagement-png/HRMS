import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";
import { payrollLab } from "./scripts/fte-lab";
import runtimeErrorOverlay from "@replit/vite-plugin-runtime-error-modal";

// Match the web workflow when these variables are absent in a shell or build.
const rawPort = process.env.PORT || "24452";
const port = Number(rawPort);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}
const basePath = process.env.BASE_PATH || "/";

export default defineConfig({
  base: basePath,
  plugins: [
    payrollLab(),
    react(),
    tailwindcss(),
    runtimeErrorOverlay(),
    ...(process.env.NODE_ENV !== "production" &&
    process.env.REPL_ID !== undefined
      ? [
          await import("@replit/vite-plugin-cartographer").then((m) =>
            m.cartographer({
              root: path.resolve(import.meta.dirname, ".."),
            }),
          ),
          await import("@replit/vite-plugin-dev-banner").then((m) =>
            m.devBanner(),
          ),
        ]
      : []),
  ],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      "@assets": path.resolve(
        import.meta.dirname,
        "..",
        "..",
        "attached_assets",
      ),
    },
    dedupe: ["react", "react-dom"],
  },
  root: path.resolve(import.meta.dirname),
  build: {
    outDir: path.resolve(import.meta.dirname, "dist/public"),
    emptyOutDir: true,
  },
  server: {
    proxy: {
      "^/fte-lab/": {
        target: "http://127.0.0.1:29446",
        configure(proxy) {
          proxy.on("proxyReq", (request) => request.removeHeader("cookie"));
        },
      },
      "/api": {
        target: "http://127.0.0.1:8080",
        // Keep the browser's host so the organisation API can validate Origin.
        changeOrigin: false,
      },
    },
    port,
    strictPort: true,
    host: "0.0.0.0",
    allowedHosts: true,
    watch: { ignored: ["**/.local/fte-synthetic/**"] },
    fs: {
      strict: true,
      deny: [
        ".env",
        ".env.*",
        "*.{crt,pem,key}",
        "**/.git/**",
        "**/.local/fte-synthetic/**",
        "**/lenog-fte-test-vault/**",
      ],
    },
  },
  preview: {
    proxy: { "/api": { target: "http://127.0.0.1:8080", changeOrigin: false } },
    port,
    host: "0.0.0.0",
    allowedHosts: true,
  },
});
