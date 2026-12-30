import { defineConfig } from "vitest/config";

// Native addons and module mocks need the Node/Vitest runtime.
export default defineConfig({ test: { include: ["src/**/*.test.ts", "src/**/*.native.ts"] } });
