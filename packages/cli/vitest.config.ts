import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.{ts,tsx}"],
    globalSetup: ["tests/global-setup.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**"],
      exclude: ["src/version.d.ts"],
      reporter: ["text", "lcov"],
      // A ratchet, set just below what the suite reaches. The program runs in process (run.ts,
      // called with test streams), so this measurement sees it. What only a real process shows is
      // tested against the built bundle in tests/process.test.ts and tests/tty.test.ts, which it
      // does not see: that leaves index.ts, the few lines that call run with the real process.
      thresholds: { statements: 96, branches: 87, functions: 97, lines: 98 },
    },
  },
});
