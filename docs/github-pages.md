# RadExam モバイル版の公開

配信先は https://ywurij.github.io/RadExam/ です。GitHub Pages は同じホストの他のサイトとブラウザの保存領域を共有します。信頼できないプロジェクトを同じホストで公開しないでください。配信先を変更する場合は初回公開前に `src/lib/mobileSite.mjs`、ワークフローのリポジトリ条件、OAuth 設定を合わせてください。

## 初回設定

1. GitHub の Settings → Pages で Source を GitHub Actions に設定します。既存サイトや独自ドメインの有無、github-pages 環境でリリースタグからデプロイできることを確認します。
2. Google の Web クライアントの承認済み JavaScript 生成元に `https://ywurij.github.io`、Microsoft Entra の SPA リダイレクト URI に `https://ywurij.github.io/RadExam/sync/` を追加します。旧配信元の登録は残します。
3. Settings → Secrets and variables → Actions → Variables に Web 用の `NEXT_PUBLIC_GOOGLE_CLIENT_ID` と `NEXT_PUBLIC_MICROSOFT_CLIENT_ID` を登録します。両方が設定されるまで公開は停止します。デスクトップ用のシークレットは渡しません。
4. 既定ブランチに反映後、Actions → Publish mobile PWA → Run workflow で初回公開します。以後は package.json と一致するバージョンタグ（例 `v0.1.16`）でデスクトップ版とは独立して公開します。

## 検証と移行

- Node 22 で `npm ci`、`npm test`、`npm run build:pages` を実行します。配信対象は `out/` のみです。ローカル検証では localhost の `/RadExam/` 配下にマウントします。ビルドは既存ターゲットと同じ .next を使用するため順に実行します。
- Pages では Next.js のレスポンスヘッダーを設定できません。HTML の meta で CSP と参照元ポリシーを適用します。frame-ancestors、COOP、Permissions-Policy などのヘッダーは再現されません。
- PC の「端末間共有」から QR を読み取り、ホーム画面に追加後、アプリ内で「オフライン利用可能」を確認します。ブラウザの保存領域は消去されることがあるため定期的にバックアップします。
- iPhone、iPad、Android で機内モードからの再起動、問題画像、参照 PDF、解説保存、オンライン復帰後の両クラウドへの接続と同期を確認します。更新時は編集を保存して「新版に更新する」を選びます。全タブを閉じた場合も次回起動時に新版へ切り替わります。
- 移行前に旧版の未同期変更を確認し、端末ごとにバックアップを保存します。復元は全置換です。新旧版の並行編集は避けます。Vercel の Git 自動デプロイは vercel.json で無効にします。既に公開中の配信は別途、Pages 公開後に Vercel で停止します。
