# 指スマのアーキテクチャ

[ゲーム仕様書](game-spec.md)に定めた2〜6人の対戦を、サーバーが進行する。ゲームの状態と勝敗を決める処理は、React・Socket.IO・Node.jsのAPIに依存しないTypeScriptの純粋関数として実装する。これにより、通信や画面を用意する前に、同じ入力で同じ対戦を再現できる。

**Phase 5 までの実装範囲**はゲームの初期化、入力検証と受付、ターン解決、勝敗判定、公開状態の生成とそのテスト。2〜6人の対戦を開始から終了まで検証できる。通信と画面は後続フェーズで扱う。

## 1. 責務と依存関係

| 層 | 責務 |
| --- | --- |
| React | 公開状態を描画し、選択を送る。ターン結果の表示時間も管理する |
| Socket.IO | 送受信、接続管理、受信データの形式の検証を担う |
| ルーム管理 | ルームコード、入室順、参加者の識別、抽選、ルームごとの最新状態と更新順序を管理する |
| ゲームロジック | 初期化、操作の検証、ターン解決、勝敗判定、公開状態の生成を担う |

ルーム管理が現在の状態と操作をゲームロジックに渡し、成功時に返された新しい状態を保存する。ゲームロジックは接続や画面を参照せず、渡された状態も変更しない。保存先や配信方法を変えても、判定処理とそのテストを再利用できる。

## 2. ディレクトリ構成

```text
shared/
└── src/game.d.ts               公開状態の型と共通の基本型
backend/
├── src/
│   ├── game/
│   │   ├── types.ts            サーバー内部の型
│   │   ├── createGame.ts       ゲーム初期化
│   │   ├── validateAction.ts   提出者、宣言権、入力範囲、確定状況の検証
│   │   ├── submitAction.ts     選択の受付と全員確定時の解決の呼び出し
│   │   ├── resolveTurn.ts      集計、正誤判定、手の更新、宣言順と勝敗の決定
│   │   └── createGameView.ts   内部状態から公開項目を抽出
│   └── room/
│       └── startGame.ts        最初の宣言者の抽選と初期化の呼び出し
├── tests/
│   ├── game/
│   │   ├── createGame.test.ts
│   │   ├── validateAction.test.ts
│   │   ├── submitAction.test.ts
│   │   ├── resolveTurn.test.ts
│   │   ├── createGameView.test.ts
│   │   └── gameScenario.test.ts
│   └── room/startGame.test.ts
├── package.json
├── package-lock.json
├── tsconfig.json
├── tsconfig.build.json
└── .oxlintrc.json
```

後続フェーズでは、実際に必要になった時点で次のファイルを追加する。

| 配置予定 | 役割 |
| --- | --- |
| `backend/src/room/{roomManager,types}.ts` | ルームと対戦状態の管理 |
| `backend/src/socket/handlers.ts`、`backend/src/index.ts` | 通信の受付とサーバー起動 |
| `shared/src/events.ts` | 送受信するイベントの型 |
| `frontend/src/components/`、`features/{game,room}/`、`hooks/`、`lib/socket.ts` | 表示、画面ごとの操作、通信クライアント |

`backend/` と `frontend/` は独立したnpmパッケージとして管理する。[shared/src/game.d.ts](../shared/src/game.d.ts) は型宣言だけを持ち、`import type` で参照する。クライアントがサーバーの実装を読み込まずに公開型を利用でき、共有部分のJavaScriptビルドは不要になる。

## 3. ゲーム開始

1. ルーム管理はゲームIDと、入室順に並んだ参加者の一覧を用意する。
2. [startGame](../backend/src/room/startGame.ts) が Node.js の `randomInt(人数)` で先頭からの位置を1つ選ぶ。抽選のために配列を並べ替えない。テスト時には位置を返す関数を指定できる。
3. [createGame](../backend/src/game/createGame.ts) に `{ gameId, players, firstDeclarerId }` を渡す。参加者が2〜6人で、IDが一意であり、宣言者が一覧に含まれることを検証する。違反時は例外を投げ、対戦を開始しない。
4. 全員の残りの手を2本とし、第1ターンを開始する。`phase` は `playing`、`turn.actions` は空、`lastResult` は `null` とする。参加者ごとにIDと名前をコピーし、別の対戦やルーム側のデータと可変の参照を共有しない。

抽選をゲームロジックの外に置くと、テストや対戦の再現時に初期宣言者を直接指定できる。ゲームIDの生成も呼び出し側で行う。

## 4. サーバー内部の型

型の定義は [backend/src/game/types.ts](../backend/src/game/types.ts) を参照する。

| 型 | 意味と制約 |
| --- | --- |
| `GameId`、`PlayerId` | 対戦と参加者の識別子。プレイヤーIDと通信の接続IDは分離する |
| `Participant`、`Player` | 入室時のID・名前と、それに残りの手を加えた対戦中の情報 |
| `HandCount`、`ThumbCount` | 残りの手と出す親指。それぞれ0・1・2のいずれか |
| `PlayerAction` | `normal` は親指の数、`declare` は親指の数と予想数を持つ |
| `TurnState` | ターン番号、宣言者ID、確定した人のIDをキーとする非公開の選択内容 |
| `TurnResult` | ターン番号、宣言者ID、予想、合計、正誤、公開した各人の親指、今回勝ち抜けた人のIDまたは `null` |
| `GameState` | `phase` で進行中の `PlayingGameState` と終了後の `FinishedGameState` を区別する |

進行中は現在のターンを持ち、直前の結果がなければ `lastResult` は `null` になる。終了後は最終結果と敗者IDが必須で、次の入力を受け付けるターンを持たない。

参加者の順序は `players` に保持する。`remainingHands` が0なら勝ち抜けと判断し、別のフラグは持たない。勝ち抜けた人も一覧に残すことで、入室順や結果表示に必要な情報を維持できる。

## 5. ターン進行と情報公開の設計

### 操作の受付

クライアントが送る `SubmitActionRequest` は `gameId`、`turnNumber`、`action` の3項目とする。サーバーは接続中のセッションからプレイヤーIDを特定し、対象のルームに所属していることを確認する。

ルームごとに操作を順に処理し、最新の状態に対して毎回検証する。ゲームやターンの不一致、終了後の操作、勝ち抜けた人の操作、二重送信を拒否する。宣言者だけが予想を付けられ、親指と予想は同時に確定する。数値は整数で、残りの手に応じた範囲に収まるかを実行時にも確認する。

無効な操作では状態を変更せず、`INVALID_TURN`、`ALREADY_SUBMITTED`、`INVALID_THUMBS` などのエラーコードを返す。クライアントはコードに応じた説明を表示する。

[submitAction](../backend/src/game/submitAction.ts) は `(state, playerId, request)` を受け取る。[validateAction](../backend/src/game/validateAction.ts) が `request` の形式と内容を検証する。受け付けた選択は必要な値をコピーして記録する。

- 成功時は `{ ok: true, state, allSubmitted }` を返す。`allSubmitted` は今回の入力で対象ターンの全員が確定したかを示す。`false` なら `state` は入力待ち、`true` なら `state` は解決後の次ターンまたは終了状態で、`lastResult` に今回の結果が入る。
- 拒否時は `{ ok: false, error }` を返す。呼び出し側は現在の状態を維持する。
- `allPlayersSubmitted(state)` は渡された進行中のターンを調べる。解決直後の次ターンでは、まだ誰も提出していないので `false` になる。

### 解決と次のターン

1. 有効な操作を `turn.actions` に記録する。残りの手が1本以上の全員が確定するまで待つ。親指0本も有効な入力なので、提出の有無はIDの登録で判断する。
2. 最後の入力が確定したら、そのターンを一度だけ解決する。親指の合計と予想を比較し、正解時だけ宣言者の手を1本減らす。公開する選択と判定を `TurnResult` にまとめる。
3. 残りの手がある人が1人になれば、その人を敗者として終了する。続行時は入室順で次の宣言者を決め、ターン番号を増やして選択を空に戻す。どちらの場合も結果は `lastResult` に残す。

例えば入室順が A → B → C → D で B が勝ち抜けていれば、宣言順は A → C → D → A となる。A がこのターンで勝ち抜けても次の宣言者は C で、以降は C と D の確定だけを待つ。

[resolveTurn](../backend/src/game/resolveTurn.ts) は手を減らす前の参加順で集計し、次の人を決める。今回勝ち抜ける宣言者の親指も集計に含めるためである。参加者が2人のときに宣言者が勝ち抜ければ、次の人がそのまま敗者となる。選択内容の検証には受付時と同じ `validateSelection` を使う。

### 重複解決の防止

最後の入力の受付と解決を `submitAction` 内で一度に行い、全員確定済みの中間状態を呼び出し側に渡さない。次の入力は返された最新状態に対して検証する。解決前の再送は `ALREADY_SUBMITTED`、次ターンへの旧入力の再送は `INVALID_TURN`、終了後は `GAME_ALREADY_FINISHED` で拒否する。

`resolveTurn` は、確定前なら `TURN_NOT_READY`、保存済みの結果と同じかそれより古いターンなら `TURN_ALREADY_RESOLVED` を返す。純粋関数は過去の呼び出しを記憶しないため、オンライン対戦ではルーム管理が入力を順に処理し、状態を更新してから次の入力を扱う。

### 公開情報

[createGameView(state)](../backend/src/game/createGameView.ts) は `GameState` を受け取り、[GameView](../shared/src/game.d.ts) を返す純粋関数。参加中の人と勝ち抜けた観戦者に同じ内容を公開する。通信層を追加するときはこの戻り値だけを対戦状態として配信し、`GameState` や `submitAction` の戻り値はサーバー内に留める。

サーバーと共有する基本型は `GameId`、`PlayerId`、`HandCount`、`ThumbCount`。公開用のプレイヤーと結果は内部型から独立して定義する。型を指定するだけでは実行時の余分なプロパティが残るため、公開する項目を明示して新しいオブジェクトや配列を作る。将来、手札などの内部情報を追加しても自動的に公開されることはない。

| 公開型 | 含める情報 |
| --- | --- |
| `PublicPlayer` | プレイヤーID、名前、残りの手。勝ち抜けた人も入室順に残す |
| `PublicTurnState` | ターン番号、宣言者ID、確定済みプレイヤーIDの一覧 |
| `PublicTurnResult` | 解決したターンの番号、宣言者ID、予想、合計、正誤、各参加者の親指、今回勝ち抜けた人のIDまたは `null` |
| `PlayingGameView` | ゲームID、進行中の状態、プレイヤーの公開情報、`PublicTurnState`、直前の結果 |
| `FinishedGameView` | ゲームID、終了状態、プレイヤーの公開情報、敗者ID、最終結果 |

- **選択中**は `turn.actions` を含めず、`turn.submittedPlayerIds` に参加中の確定者だけを入室順で並べる。0本でも確定済みとする。本人の選択も含め、現在の親指と予想は公開しない。
- **解決後**は `lastResult` で親指と予想を一斉に公開する。今回勝ち抜けた人の親指も含む。次のターンの選択中も直前の結果を維持する。初回や、結果の番号が現在以降の場合は `null` とする。
- **終了時**は `phase` が `finished` になり、`loserId` と最終結果が入る。次の `turn` は存在しない。

UIは結果の表示時間を独自に管理できる。切断時の挙動は[ゲーム仕様書の保留事項](game-spec.md#保留事項)に従い、今後決める。

## 6. カードと特殊ルールの追加方針

入力制限、合計計算、正誤判定、手の更新、終了判定を分けておく。カード仕様が決まった段階で、必要な処理にだけ効果を適用する。例えば、選べる親指の数を変える効果は入力検証に、合計を変える効果は正誤判定の前に適用できる。

カードの定義や使用条件は `game/cards/`、複数のカードで共通する効果処理は必要に応じて `game/effects/` に配置する。手札のような非公開情報はサーバーで保持し、受信者ごとに公開範囲を決める。MVPにはカード用の状態や汎用の効果処理を追加しない。

## 7. 開発環境とテスト方針

`backend/` で依存関係を復元し、以下のコマンドで検証する。Windows PowerShell で `npm.ps1` を実行できない場合は `npm.cmd` を使用できる。

```sh
npm ci
npm run format:check
npm test
npm run lint
npm run typecheck
npm run build
```

Vitestでゲームロジックと抽選を分けてテストする。Oxlintはソースとテストを検査し、警告も失敗として扱う。TypeScriptの型チェックは両方を対象とし、ビルドは `src/` のみをNode.js向けESモジュールとして `dist/` に出力する。

| 対象 | 主な検証項目 |
| --- | --- |
| 初期化 | 2〜6人の各人数、0・1・7人の拒否、ID重複、宣言者不在、全員2本、第1ターン、入力の不変性、対戦間の独立性 |
| 抽選 | 各位置と宣言者IDの対応、抽選回数、入室順の維持、空の候補、範囲外の抽選結果。乱数の偏りに依存するテストは行わない |
| 入力検証 | 0と上限、負数、小数、残り1本で2本を選択、宣言権の不一致、二重送信、古いターン |
| 解決・終了 | 合計0本と12本、正解と不正解、連続した勝ち抜け、末尾からの循環、残り2人から1人への遷移 |
| 公開状態 | 予想・親指・提出順を変えた場合の公開JSONの一致、内部項目の除外、参照の独立性、直前の結果と現在の確定状況の分離、終了時の敗者 |
| 対戦シナリオ | 2〜6人での開始から終了、入室順と異なる提出順、正解と不正解、勝ち抜け後の観戦、最終結果の公開 |

[シナリオテスト](../backend/tests/game/gameScenario.test.ts)では `startGame` の抽選結果を固定し、各入力の前に公開状態を照合する。解決ごとに結果を検証し、最後に手が残る人と公開された敗者が一致することを確認する。同時送信時のルーム単位の処理順は通信を実装する段階で検証する。

## 8. 実装順序

| Phase | 内容 |
| --- | --- |
| 1 | バックエンドのTypeScript、Vitest、Oxlint、ビルド環境 |
| 2 | 基本型、初期宣言者の外部抽選、初期化、単体テスト |
| 3 | 入力検証と選択の受付 |
| 4 | ターン解決、宣言順、勝敗判定 |
| 5 | 公開状態の生成と対戦シナリオのテスト |
| 6 | ルーム管理とSocket.IO通信 |
| 7 | Reactによる対戦画面 |
| 8 | 複数端末でのオンライン対戦検証 |
| 9 | カードと特殊ルールの追加 |
