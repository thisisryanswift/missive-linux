import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.{ts,mts}"],
    exclude: ["dist/**", "node_modules/**"],
  },
});
