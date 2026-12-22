import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts", "datagen/**/*.test.ts", "server/**/*.test.ts"],
    environment: "node",
    setupFiles: [],
  },
});
