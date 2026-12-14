// https://nuxt.com/docs/api/configuration/nuxt-config
import dayjs from "dayjs/esm/index";
import p from "./package.json";
import { execSync } from "child_process";
import { fileURLToPath } from "node:url";
try {
  const npmVersion = execSync("npm -v").toString().trim();
  console.info(
    `nuxt.config.ts run!  node-v: ${process.version}   npm-v:${npmVersion}`
  );
} catch (err) {
  console.error(err);
}
// ----------------------------------------------------------------------------
const env: "development" | "staging" | "production" = (() => {
  const e = String(process.env.APP_ENV);
  if (e === "development") return e;
  if (e === "staging") return e;
  if (e === "production") return e;
  return "development";
})();
const startAt = dayjs().format();

export default defineNuxtConfig({
  compatibilityDate: "2025-07-15",
  // エディタは完全にクライアント側で動作するため SPA として配信する
  // （SSR + ハイドレーションのコストを削減し、サーバーバンドルも小さくする）
  ssr: false,
  sourcemap: {
    server: false,
    client: false,
  },
  devtools: { enabled: false },
  devServer: {
    host: "0.0.0.0",
    port: parseInt(process.env.APP_PORT || "80", 10),
  },
  ui: {
    // カラーモードは light 完全固定
    // @nuxtjs/color-mode 自体を無効化し、<html> に .dark が付与されないようにする
    // (nuxt-hs-ui 5系コンポーネント内の dark:xxx クラスも発火しない)
    colorMode: false,
  },
  build: {
    // モジュールをトランスパイル対象にして Vite が中を素通りしないように
    transpile: ["nuxt-hs-ui"],
  },
  features: {
    inlineStyles: true,
  },
  vite: {
    // 依存最適化から除外（pre-bundleで #build を追わないように）
    optimizeDeps: { exclude: ["nuxt-hs-ui"] },
    // SSRバンドル時は外部化しない（必要に応じて）
    ssr: { noExternal: ["nuxt-hs-ui"] },
  },
  modules: [
    "@nuxt/eslint",
    "@nuxt/ui",
    "@pinia/nuxt",
    "pinia-plugin-persistedstate/nuxt",
    [
      "nuxt-hs-ui",
      {
        // nuxt-hs-ui 5系: ここは型定義(ThemeColor)と GetColorCode 用。
        // コンポーネントの実際の色は main.css の @theme static の --color-* を参照するため、
        // 値を変更する場合は main.css 側も合わせて変更すること
        theme: {
          text: "#000000",
          white: "#FFFFFF",
          main0: "#183C5E",
          main1: "#2C5A85",
          main2: "#487CB4",
          main3: "#A7CDED",
          main4: "#C4E1FF",
          accent1: "#FF6600",
          accent2: "#FFAC7C",
          info: "#2BABB5",
          link: "#6200EE",
          download: "#11691F",
          success: "#2BB60C",
          warn: "#EAB000",
          error: "#D80329",
          dark: "#224466",
          back0: "#FFFFFF",
          back1: "#EDEDED",
          back2: "#D5D9DD",
          back3: "#BCCCD5",
          back4: "#7487A3",
        },
      },
    ],
  ],
  nitro: {
    preset: "node-server",
    // ビルド時に public 配下を gzip / brotli で事前圧縮し、配信時に自動選択させる
    // （pdfme を含む JS チャンクやフォント(ttf)の転送量を大幅に削減）
    compressPublicAssets: { gzip: true, brotli: true },
    publicAssets: [
      {
        // pdfme v6 はベースPDFの描画に Web Worker(@pdfme/converter の clawpdf-worker)を使う。
        // ライブラリ側は `new URL("assets/clawpdf-worker-*.js", import.meta.url)` で参照するが、
        // Vite がこの資産をビルド出力にコピーしないため、
        // チャンク(/_nuxt/*.js)から見た相対パス /_nuxt/assets/ に配置して解決させる。
        dir: fileURLToPath(
          new URL("./node_modules/@pdfme/converter/dist/assets", import.meta.url)
        ),
        baseURL: "/_nuxt/assets",
        maxAge: 60 * 60 * 24 * 30,
      },
    ],
    ignore: [
      "app/**/_*", // app直下の _* を無視
      "app/**/_*/**", // app直下の _* ディレクトリ以下を無視
      "server/api/**/_*/**", // API以下の _* ディレクトリを無視
      "server/api/**/_*", // API以下の _* ファイルを無視
    ],
  },
  routeRules: {
    // フォント等の静的アセットはブラウザに長期キャッシュさせる（2回目以降の再取得を防ぐ）
    "/assets/**": {
      headers: { "cache-control": "public, max-age=2592000, immutable" },
    },
  },
  css: ["~/assets/main.css"],
  runtimeConfig: {
    // const { server: sConfig, public: pConfig } = useRuntimeConfig();
    server: {},
    // const { public: pConfig } = useRuntimeConfig();
    public: {
      startAt,
      url: String(process.env.APP_URL) || "",
      app: {
        nameKey: String(process.env.APP_NAME_KEY),
        version: String(p.version),
        env: env,
      },
      // ----------------------------------------------------------------------------
    },
  },
});
