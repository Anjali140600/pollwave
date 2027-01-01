import { defineConfig } from "@playwright/test";
export default defineConfig({
  use: {
    baseURL: process.env.TEST_URL || "http://127.0.0.1:8080",
    channel: process.env.BROWSER_CHANNEL || "chrome",
  },
  workers: 1,
  timeout: 60000,
});
