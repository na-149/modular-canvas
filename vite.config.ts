import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    host: true, // コンテナ外（ホストのブラウザ）からアクセスできるように
    port: 5173,
    // Docker では API_PROXY_TARGET=http://backend:3000、ローカル実行時は localhost:3000
    // xfwd: X-Forwarded-For を付けて、バックエンドのログに元のクライアント IP を残す
    proxy: {
      "/api": { target: process.env.API_PROXY_TARGET ?? "http://localhost:3000", xfwd: true },
    },
    // Windows のバインドマウントではファイル変更イベントが届かないためポーリング
    watch: { usePolling: process.env.CHOKIDAR_USEPOLLING === "true" },
  },
});
