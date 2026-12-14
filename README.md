
# 📄 pdfme-designer-v2

**pdfme-designer-v2** は、[pdfme](https://pdfme.com/) のテンプレートエディタ（Designer）をベースに、
**リスト構造の編集をより直感的に行えるよう拡張したアプリケーション**です。

開発マシンの Docker コンテナで起動して利用します。

---

## 🚀 特徴

* pdfme 公式エディタ（`@pdfme/ui` の Designer）をそのまま利用
* **リスト機能**：基準要素（名前が `xxx0` の要素）を指定し、`count`（行数）と `span`（行間隔 mm）から `xxx1`〜`xxxN` を自動生成
  * 定義はテンプレート JSON の `meta.list` に保存されるため、再読込しても編集を続けられる
  * **基準要素への自動追従**：基準要素を移動・変更すると、リスト要素も自動で再生成される（Menu で ON/OFF 可。OFF の場合は「反映」ボタンで手動反映）
* 入力データ用の TypeScript 型定義を出力（画面左下の「型定義」）
* SPA 配信・事前圧縮（gzip / brotli）・長期キャッシュにより初期表示を高速化

---

## 🧰 動作環境

| 項目 | バージョン |
|---|---|
| Node.js | 24.22.3（Volta で固定） |
| npm | 11.19.1 |
| Nuxt | 4.x |
| pdfme | 6.x |
| UI | nuxt-hs-ui 5.x / @nuxt/ui 4.x |
| Docker イメージ | node:24.22.3-alpine |

---

## 🛠 セットアップ手順

### 1. 環境変数ファイルの作成

```bash
cp .env.example .env
```

必要に応じて `.env` の `APP_PORT` などを変更してください。

### 2. 依存パッケージのインストール

```bash
npm install
```

### 3. ビルド

```bash
npm run build
```

### 4. Docker コンテナ起動

```bash
docker compose --env-file .env up -d
```

（`xx_cmd-docker-up.bat` でも起動できます）

コンテナはビルド済みの `.output` だけを読み取り専用でマウントして起動します。
依存パッケージは `.output/server` に同梱されるため、`node_modules` のマウントは不要です。
**ソースを変更した場合は `npm run build` を実行してからコンテナを再起動してください。**

### 4. ブラウザでアクセス

👉 http://localhost:{APP_PORT}

（ポート番号は `.env` の `APP_PORT` で指定します）

### 開発サーバー

```bash
npm run dev
```

（`.env.local` を読み込みます。`xx_cmd-run-dev.bat` でも起動できます）

---

## 📋 テンプレート JSON の `meta`

pdfme 標準のテンプレートに、以下の `meta` を追加して保存します。

```jsonc
{
  "schemas": [[ /* ... */ ]],
  "basePdf": "data:application/pdf;base64,...",
  "pdfmeVersion": "6.x.x",
  "meta": {
    "note": "備考",
    "updateAt": "2026-01-01T00:00:00+09:00",
    "list": [
      {
        "targetList": ["rowIndex0", "rowProductName0"], // 基準要素（名前の末尾が 0）
        "count": 20,                                      // 行数（基準要素を含む）
        "span": 9                                         // 行間隔（mm）
      }
    ]
  }
}
```

* リスト対象にできるのは、`text` 型で名前が「数字以外 + `0`」で終わる要素です
* `xxx1`〜 の要素は自動生成されるため、直接編集しても基準要素の内容で上書きされます
* リスト機能は 1 ページ目の要素が対象です
* pdfme 5.x で作成したテンプレートもそのまま読み込めます

---

## 📝 補足

* **フォント**：`public/assets/font/` の IPA ゴシック（`ipag` / `ipagp`）を使用します。
  pdfme 6 は localhost やプライベート IP の URL からフォントを取得できないため、アプリ側で取得したバイナリを pdfme に渡しています。
* **ベース PDF の描画**：pdfme 6 は Web Worker（`@pdfme/converter` の `clawpdf-worker`）で描画します。
  Vite がこのファイルをビルド出力にコピーしないため、`nuxt.config.ts` の `nitro.publicAssets` で `/_nuxt/assets/` から配信しています。
  初回のみ約 5MB（brotli 圧縮後）を読み込みます。
* **色の定義**：nuxt-hs-ui 5 系はモジュールから色を注入しないため、`app/assets/main.css` の `@theme static` で定義しています。
  `nuxt.config.ts` の `theme` を変更する場合は、`main.css` 側も合わせて変更してください。

---

## 📜 ライセンス

* 本リポジトリのソースコード： [MIT License](./LICENSE)
* 同梱フォント（`public/assets/font/ipag.ttf`, `ipagp.ttf`）： [IPAフォントライセンスv1.0](./public/assets/font/IPA_Font_License_Agreement_v1.0.txt)
* Font Awesome Free： Icons CC BY 4.0 / Fonts SIL OFL 1.1 / Code MIT License（[詳細](https://fontawesome.com/license/free)）
