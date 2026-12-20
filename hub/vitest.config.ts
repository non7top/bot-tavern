import { defineConfig } from "vitest/config";

// Every hub registers as `operator`, whose bridge socket path is fixed by name, so test files that start one cannot overlap.
export default defineConfig({ test: { fileParallelism: false } });
