# 指スマ

2〜6 人がブラウザから招待コードで集まり、対戦、観戦、再戦できる。ルールは[ゲーム仕様](docs/game-spec.md)、通信と画面構成は[設計書](docs/architecture.md)を参照。

## ローカル対戦

Node.js 24 と npm を使い、リポジトリ直下から端末を2つ開く。

```sh
cd backend
npm ci
npm run build
npm start
```

```sh
cd frontend
npm ci
npm run dev
```

1. http://localhost:5173 を通常ウィンドウとプライベートウィンドウで開く。
2. 片方で名前を入力してルームを作成し、もう片方で名前と招待コードを入力して参加する。
3. ホストが開始する。全員が親指を選び、宣言者は合計も予想して確定する。全員が0本、予想も0本にすると正解を続けて終了と再戦を確認できる。
4. 対戦中に片方の画面を再読み込みすると、切断検知から60秒未満なら同じ席に復帰できる。タブを閉じると復帰情報を失う。

バックエンドは PORT（既定 3000）と CLIENT_ORIGIN（既定 http://localhost:5173）を参照する。フロントは VITE_SERVER_URL（既定 http://localhost:3000）を起動・ビルド時に参照する。別端末では Vite を `npm run dev -- --host` で起動し、両 URL の localhost を開発機の LAN アドレスに揃える。信頼できるネットワークでのみ利用する。

## 検証

両パッケージで `npm test`、`npm run format:check`、`npm run lint`、`npm run typecheck`、`npm run build` を実行する。
両方の npm ci 後、frontend で `npx playwright install chromium`、`npm run e2e` を実行する。既定ポートでサーバーを自動起動または再利用する。既存の Chromium は CHROMIUM_PATH、画面保存先は SHOTS で指定できる。

### Phase 8 の対戦検証

[検証手順と実機チェック項目](docs/phase8.md) に、2〜6人の対戦、複数ルーム、通信断、復帰応答の欠落、期限切れの確認方法をまとめた。新しい画面は復帰時に `session:prepare` を使うため、バックエンドを先に更新してから画面を更新する。

## 画面例（幅360px）

[ホーム](docs/phase7/home.png) ・ [待機室](docs/phase7/room.png) ・ [対戦](docs/phase7/battle.png) ・ [ターン結果](docs/phase7/result.png) ・ [最終結果](docs/phase7/finish.png)
