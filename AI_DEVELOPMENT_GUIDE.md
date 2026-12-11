# AI 開発・保守ガイド（鼬窟 ― 千夜のある一日 ―）

このドキュメントは、今後 AI アシスタントまたは開発者が本ゲームへ機能追加・シナリオ改修・素材差し替え・バグ修正を行う際に、**PWA 機能・画面スケーリング・フルスクリーン・セーブデータ保護を壊さずに継続開発するためのルール**をまとめたものです。

---

## 1. 変更してはいけない基本アーキテクチャ

1. **ブラウザ版と PWA 版は同一コードベース**
   - 別ビルド・別 HTML に分岐させず、`index.html`（外枠シェル）＋ `desktop-game.html`（ゲーム本体）の構成を維持すること。
2. **GitHub Pages サブディレクトリ互換の相対パス厳守**
   - HTML / CSS / JS / `manifest.webmanifest` / `sw.js` 内のパスはすべて `./` 始まりの相対パスを使うこと。
   - `/assets/...` や `/sw.js` のようなルート絶対パスは、GitHub Pages の `https://user.github.io/<repo>/` 環境で 404 になるため禁止。
3. **統一画面スケーリング（1280×720）とフルスクリーン制御を維持**
   - `whole-canvas.js` / `whole-canvas-touch.js` が 1280×720（16:9）の基準解像度スケーリングとフルスクリーン API を担当している。
   - **スマートフォン PWA（`data-smartphone-pwa="true"`）** ではフルスクリーン切替ボタン（`#fullscreen-btn`, `#fullscreen-rec`, `#railFullscreenBtn`）を自動非表示にし、横画面プレイを標準とする仕様を壊さないこと。
   - PC ブラウザ / PC PWA / タブレット / スマホブラウザではフルスクリーンボタンを残すこと。

---

## 2. PWA とキャッシュ分離の厳守事項

1. **キャッシュ名プレフィックスとスコープの厳守**
   - `sw.js` のキャッシュ名は必ず `itachikutsu-chiya-` プレフィックス（`itachikutsu-chiya-core-<version>`, `itachikutsu-chiya-media-<version>`）を使用すること。
   - 同一ドメイン（例: `https://<user>.github.io/`）に公開される他のゲームのキャッシュや `localStorage` を削除・上書きしてはならない。
   - Service Worker 登録は必ず `navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' })` を維持すること。
2. **プレイ中の強制リロード禁止**
   - `sw.js` の `install` イベントで無条件に `self.skipWaiting()` を呼ばないこと。
   - 更新は `waiting` 状態で待機し、`pwa-manager.js` がタイトル画面上でユーザー承認（`SKIP_WAITING` メッセージ送信）を得た場合のみ切り替えること。
3. **オフライン音声再生（HTTP Range 対応）の維持**
   - `.wav` / `.mp3` の再生には `sw.js` 内の `206 Partial Content` Range 応答処理が必要。これを削除しないこと。
4. **アイコン・マニフェスト構成**
   - `manifest.webmanifest` の `id`（`./?app=itachikutsu-chiya`）を変更すると、既存ユーザーの PWA 識別が別アプリ扱いになるため変更禁止。
   - アイコンは `purpose: "any"` と `purpose: "maskable"` を分けて定義し、iOS 用 `apple-touch-icon` は PNG（`./icons/apple-touch-icon.png`）を維持すること。

---

## 3. セーブデータ保護の厳守事項

以下の `localStorage` キー構造との後方互換性を必ず維持すること。

- `itachikutsu-story-v3`
- `itachikutsu-reading-v1`
- `itachikutsu-history-v1`
- `itachikutsu-endings-v1`
- `itachikutsu-audio-settings-v1`
- `itachikutsu-prototype-v1`
- レビュー用キー（`itachikutsu-*-review-v1`）

**ルール:**
- 新しい項目をセーブデータへ追加する場合は、旧セーブ読み込み時にデフォルト値へフォールバックさせること。
- 新しい `localStorage` キーを追加した場合は、`pwa-manager.js` 内の `SAVE_KEYS` 配列にも追加し、セーブ引継ぎ（書き出し／読み込み）の対象に含めること。
- キャッシュクリア処理や更新処理で `localStorage.clear()` を絶対に呼ばないこと。

---

## 4. 変更後の必須チェックリスト（コード・素材更新時）

ゲーム内容・UI・音声・画像を変更した後は、必ず以下の手順を実施すること。

1. **新ファイルを追加した場合の確認**
   - `assets/` 配下に追加した画像・音声は、`scripts/update-pwa-version.mjs` が自動的に `MEDIA_ASSETS` へ取り込む。
   - ルート直下に新しい HTML / JS / CSS を追加した場合のみ、`scripts/update-pwa-version.mjs` の `CORE_FILES` 配列に追加する。
2. **バージョンとプリキャッシュ一覧を再生成する**
   ```bash
   npm run pwa:update
   ```
   これにより `sw.js` 内の `/* PWA_MANIFEST_START */ ... /* PWA_MANIFEST_END */` と `pwa-version.json` が最新のハッシュとアセット一覧に自動更新される。
3. **構文チェックを実行する**
   ```bash
   npm run lint
   ```
4. **動作確認する項目**
   - 通常ブラウザでゲーム起動・進行・セーブ・フルスクリーン切替が正常であること。
   - タイトル画面に「アプリとしてインストール」「記録の引継ぎ」が表示され、ロゴやボタンと重ならないこと。
   - `sw.js` の `APP_VERSION` が変更前と異なる値に更新されていること。

---

## 5. トラブルシューティングの指針

- **更新が反映されない場合**: `npm run pwa:update` の実行漏れ、または `sw.js` が古いキャッシュから返されていないか（`updateViaCache: 'none'` およびサーバー側の `Cache-Control: no-store`）を確認する。
- **スマホ復帰後に音が止まる／鳴らない場合**: `game-audio.js` の `visibilitychange` / `pagehide` / `pageshow` と `audioContext.state === 'interrupted'` 復帰処理が維持されているか確認する。
- **サブディレクトリ環境で 404 が出る場合**: HTML・CSS・JS・`manifest.webmanifest`・`sw.js` に先頭 `/` の絶対パスが混入していないか `grep` で確認する。
