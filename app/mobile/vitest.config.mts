import { defineConfig } from "vitest/config";

// モバイルの自動テスト。画面は描かず、計算・API・端末への保存の部品だけを Node で確かめる。
// 端末の機能（expo-*・AsyncStorage など）は、テストの中で vi.mock で置き換える
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    env: { TZ: "Asia/Tokyo" },
  },
  define: { __DEV__: "true" },
});
