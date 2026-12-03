import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const alias = { "@": path.resolve(path.dirname(fileURLToPath(import.meta.url)), "src") };

export default defineConfig({
  test: {
    projects: [
      {
        plugins: [react()],
        resolve: { alias },
        test: {
          name: "unit",
          globals: true,
          environment: "jsdom",
          include: ["src/**/*.test.{ts,tsx}"],
          exclude: ["**/node_modules/**", "**/*.db.test.ts"],
          setupFiles: ["test/setup.ts"],
        },
      },
      {
        resolve: { alias },
        test: {
          name: "db",
          globals: true,
          environment: "node",
          include: ["src/**/*.db.test.ts", "supabase/**/*.db.test.ts"],
          exclude: ["**/node_modules/**"],
          globalSetup: "test/db/global-setup.ts",
          pool: "forks",
        },
      },
    ],
  },
});
