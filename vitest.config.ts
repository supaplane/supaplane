import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      ".github/workflows/**/*.test.ts",
      "scripts/**/*.test.ts",
      "packages/cast/src/**/*.{test,spec}.{ts,tsx,js,jsx}",
      "packages/protocol/src/**/*.{test,spec}.{ts,tsx,js,jsx}",
      "packages/client/src/**/*.{test,spec}.{ts,tsx,js,jsx}",
      "packages/server/src/**/*.{test,spec}.{ts,tsx,js,jsx}",
      "packages/cli/src/**/*.{test,spec}.{ts,tsx,js,jsx}",
      "packages/web/src/**/*.{test,spec}.{ts,tsx,js,jsx}",
      "packages/app/src/**/*.{test,spec}.{ts,tsx,js,jsx}",
    ],
    exclude: ["**/dist/**", "**/node_modules/**"],
    setupFiles: ["./vitest.setup.ts"],
  },
});
