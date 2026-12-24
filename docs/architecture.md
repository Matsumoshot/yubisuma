# 指スマのアーキテクチャ

[ゲーム仕様書](game-spec.md)に定めた2〜6人の対戦を、サーバーが進行する。ゲームの状態と勝敗を決める処理は、React・Socket.IO・Node.jsのAPIに依存しないTypeScriptの純粋関数として実装する。これにより、通信や画面を用意する前に、同じ入力で同じ対戦を再現できる。

**Phase 8 の自動検証範囲**は、React の画面から Socket.IO を経由する2〜6人の対戦、観戦、再戦、切断・復帰。ブラウザによる検証の範囲と実機での確認手順は [Phase 8](phase8.md) にまとめた。

## 1. 責務と依存関係

| 層 | 責務 |
| --- | --- |
| React | 公開状態を描画し、選択を送る。ターン結果の表示時間も管理する |
| Socket.IO | イベントの検証、接続と参加者の対応付け、復帰期限、ルームごとの更新順序と配信を管理する |
| ルーム管理 | ルームコード、入室順、所属と権限、抽選、ルームごとの最新状態を管理する |
| ゲームロジック | 初期化、操作の検証、ターン解決、勝敗判定、公開状態の生成を担う |

ルーム管理が現在の状態と操作をゲームロジックに渡し、成功時に返された新しい状態を保存する。ゲームロジックは接続や画面を参照せず、渡された状態も変更しない。保存先や配信方法を変えても、判定処理とそのテストを再利用できる。

## 2. ディレクトリ構成

```text
shared/
└── src/
    ├── game.d.ts               基本型、操作要求、エラーコード、ゲームの公開状態
    ├── room.d.ts               招待コード、ルームの公開状態とエラーコード
    └── events.d.ts             送受信イベント、個別応答、配信する公開状態
backend/
├── src/
│   ├── index.ts                HTTPサーバーの起動
│   ├── game/
│   │   ├── types.ts            サーバー内部の型
│   │   ├── createGame.ts       ゲーム初期化
│   │   ├── validateAction.ts   提出者、宣言権、入力範囲、確定状況の検証
│   │   ├── submitAction.ts     選択の受付と全員確定時の解決の呼び出し
│   │   ├── resolveTurn.ts      集計、正誤判定、手の更新、宣言順と勝敗の決定
│   │   └── createGameView.ts   内部状態から公開項目を抽出
│   ├── room/
│   │   ├── types.ts            内部ルーム状態、操作結果
│   │   ├── roomManager.ts      ルームの管理とゲームロジックの呼び出し
│   │   └── startGame.ts        最初の宣言者の抽選と初期化の呼び出し
│   └── socket/
│       ├── server.ts           Socket.IOの受付、ルーム別の処理順、公開状態の配信
│       └── sessions.ts         トークンの発行、切断中のセッション、復帰期限
├── tests/
│   ├── game/
│   │   ├── createGame.test.ts
│   │   ├── validateAction.test.ts
│   │   ├── submitAction.test.ts
│   │   ├── resolveTurn.test.ts
│   │   ├── createGameView.test.ts
│   │   └── gameScenario.test.ts
│   ├── room/
│   │   ├── roomManager.test.ts
│   │   └── startGame.test.ts
│   └── socket/
│       └── server.test.ts
├── package.json
├── package-lock.json
├── tsconfig.json
├── tsconfig.build.json
└── .oxlintrc.json
```

`backend/` と `frontend/` は独立したnpmパッケージとして管理する。[共有型](../shared/src/)は型宣言だけを持ち、`import type` で参照する。クライアントがサーバーの実装を読み込まずに利用でき、共有部分のJavaScriptビルドは不要になる。`frontend/src/` に通信クライアントと画面を配置する。

## 3. ルーム管理とゲーム開始

### Phase 6-A のルーム管理

[RoomManager](../backend/src/room/roomManager.ts) は招待コードをキーとする `Map` をインスタンスごとに持つ。サーバー内で1つのインスタンスを共有し、各[内部ルーム](../backend/src/room/types.ts)にホストID、入室順の参加者、対戦ごとの `GameState` を保持する。ルームの状態はゲームの有無と `game.phase` から求める。

| 操作 | 受付条件と結果 |
| --- | --- |
| `createRoom(host)` | 作成者をホストとして登録し、招待コードを発行する |
| `joinRoom(code, player)` | 待機中かつ6人未満で、IDが未登録なら入室順の末尾に追加する |
| `leaveRoom(code, playerId)` | 待機中の本人を除き、残った先頭の人をホストとする。空なら削除する |
| `getRoom(code, playerId)` | そのルームの参加者に最新の公開状態を返す |
| `startGame(code, playerId)` | 待機中のホストが2〜6人で開始する |
| `submitAction(code, playerId, request)` | 所属を確認し、そのルームの最新状態で入力を処理する |
| `rematch(code, playerId)` | 終了後のホストが同じメンバーと順番で、新しいゲームを開始する |
| `removeDisconnectedPlayers(code, playingGameId, playerIds)` | 通信層からのみ呼び出し、進行中のゲームID（それ以外は `null`）と所属を確認する。対象者を一括で除き待機に戻す。空なら削除する |

招待コードは `randomInt` で選んだ値を36進数の大文字6桁に変換する。使用中なら次の候補に進み、末尾の次は先頭に戻る。既存ルームを上書きせず、削除されたコードは再利用できる。対戦IDには開始・再戦のたびに新しいUUIDを発行し、古い入力を識別する。

成功時は `{ ok: true, room }` を返す。空のルームを削除したときだけ `room` は `null`。それ以外は[RoomView](../shared/src/room.d.ts) とし、参加者のIDと名前をコピーする。`waiting` の `game` は `null`、`playing` と `finished` では `createGameView` で作成した公開状態だけを含める。未解決の選択を保持する内部オブジェクトは呼び出し側に渡さない。

拒否時は `{ ok: false, error }` を返し、状態を変更しない。ルーム側で `ROOM_FULL`、`NOT_HOST`、`ROOM_NOT_WAITING` などを判定する。親指、予想、ゲームID、ターン番号などの検証はゲームロジックに委ね、そのエラーコードを引き継ぐ。

### 状態の分離

ルームの取得から検証、ゲームロジックの呼び出し、成功時の保存までを同期的に処理する。操作ごとに対象の招待コードで現在の状態を引き直し、そのルームの項目だけを更新する。複数のルームに同じターン番号があっても、別のゲームIDの操作は受け付けない。

ルーム、セッション、タイマーは単一のNode.jsプロセスのメモリに保持する。複数プロセス間では共有せず、再起動時に失われる。`RoomManager` はソケットやトークンを保持しない。

### 初回と再戦の共通処理

1. ルーム管理はゲームIDと、入室順に並んだ参加者の一覧を用意する。
2. [startGame](../backend/src/room/startGame.ts) が Node.js の `randomInt(人数)` で先頭からの位置を1つ選ぶ。抽選のために配列を並べ替えない。テスト時には位置を返す関数を指定できる。
3. [createGame](../backend/src/game/createGame.ts) に `{ gameId, players, firstDeclarerId }` を渡す。参加者が2〜6人で、IDが一意であり、宣言者が一覧に含まれることを検証する。違反時は例外を投げ、対戦を開始しない。
4. 全員の残りの手を2本とし、第1ターンを開始する。`phase` は `playing`、`turn.actions` は空、`lastResult` は `null` とする。参加者ごとにIDと名前をコピーし、別の対戦やルーム側のデータと可変の参照を共有しない。

抽選をゲームロジックの外に置くと、テストや対戦の再現時に初期宣言者を直接指定できる。ゲームIDの生成も呼び出し側で行う。

### Phase 6-B の通信契約

[イベント型](../shared/src/events.d.ts)はサーバー側で `Server<ClientToServerEvents, ServerToClientEvents>`、クライアント側で `Socket<ServerToClientEvents, ClientToServerEvents>` として使用する。[Socket.IOの型定義](https://socket.io/docs/v4/typescript/)に加え、[通信層](../backend/src/socket/server.ts)で受信引数を検証する。操作内容の検証は既存の `validateAction` に委ねる。

| クライアントからのイベント | 応答関数の前に渡すデータ | 成功時の個別応答 |
| --- | --- | --- |
| `room:create` | `{ name }` | `SessionReply` |
| `room:join` | `{ code, name }` | `SessionReply` |
| `room:leave` | なし | `CommandReply` |
| `game:start` | なし | `CommandReply` |
| `game:submit` | `{ gameId, turnNumber, action }` | `CommandReply` |
| `game:rematch` | なし | `CommandReply` |
| `session:prepare` | `{ sessionToken }` | `SessionReply`（次のトークンの予約のみ） |
| `session:resume` | `{ sessionToken }` | `SessionReply` |

各要求の最後に応答関数（`Acknowledge` または `AcknowledgeSession`）が必要で、クライアントは `emitWithAck` を利用できる。応答先がない要求は処理しない。成功時の `CommandReply` は `{ ok: true }`、`SessionReply` は `{ ok: true, playerId, sessionToken }`。失敗時はどちらも `{ ok: false, error }` を要求元だけに返す。

| エラーコードの例 | 発生条件とクライアントの扱い |
| --- | --- |
| `INVALID_REQUEST` | 引数の個数や形式が不正。データなしのイベントには空オブジェクトも渡さない。操作者のIDは送らない |
| `NOT_IN_ROOM`、`ALREADY_JOINED`、`NOT_HOST` | 未参加、参加済み、ホスト権限なし。本人の参加状況と最新の `hostId` を確認する |
| `INVALID_SESSION` | トークンが使用済み、期限切れ、接続中などで復帰できない。復帰失敗を本人に表示する |
| `GAME_PAUSED` | 切断者がいる。開始・選択・再戦を止め、`pause` の切断者と期限を表示する |
| `INVALID_GAME`、`INVALID_TURN`、`ALREADY_SUBMITTED`、`GAME_ALREADY_FINISHED` | 以前の対戦・ターンへの入力、確定済みの選択、終了後の入力。最新の公開状態に合わせる |
| `INTERNAL_ERROR` | 処理中の想定外の例外。サーバーは処理名だけを記録し、入力、例外の詳細、スタックトレースを返さない。クライアントは自動再送を避ける |

全コードは [CommandError](../shared/src/events.d.ts)、[RoomErrorCode](../shared/src/room.d.ts)、[ActionErrorCode](../shared/src/game.d.ts) に定義する。入力や権限の検証で拒否された操作は保存・配信しない。切断や応答待ちのタイムアウトでackが届かない場合、操作が成立したかはackだけでは判断できない。

サーバーからの配信は `room:state` のみ。クライアントは作成・参加・復帰を要求する前に購読する。成功した更新ごとに、要求元への応答を返す前に、[Socket.IOのルーム](https://socket.io/docs/v4/rooms/) `room:<正規化した招待コード>` 内の全員へ最新の `RoomSnapshot` を送る。退出時は配信先から本人を先に外す。

`RoomSnapshot` は `RoomView` に `pause` を加えたもの。全員が接続中なら `null`、切断者がいれば `{ disconnectedPlayerIds, deadline }` とする。`deadline` は次の期限のUnix時刻（ミリ秒）。`phase` は `waiting`、`playing`、`finished` のまま保つ。配信に `GameState`、`turn.actions`、ソケットID、トークン、タイマーを含めない。

### 本人確認と再接続

1. 作成・参加時に `randomUUID()` でプレイヤーIDを生成し、接続ごとにルームコード、本人のID、トークンを保持する。操作のたびにこの接続から本人と対象ルームを特定する。余分な `playerId` を含む要求は受け付けない。
2. [セッション管理](../backend/src/socket/sessions.ts)で `randomBytes(32)` の乱数をBase64URLで符号化したトークンを発行する。[OWASPのセッション管理ガイド](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)を参考に、識別子と秘密情報を分ける。トークンは本人への応答に限定し、URLやログに残さない。外部公開時はHTTPS/WSSを使う。
3. サーバーが切断を検知すると、`PendingSessions` に席を登録し、各自60秒の期限を設定する。ブラウザは `session:prepare` で新しいトークンを先に受け取り、同じ接続で元のトークンを使って `session:resume` を送る。サーバーは期限と所属を再確認し、成功時に古いトークンとタイマーを破棄して同じ席の配信を再開する。
4. [切断時のルール](game-spec.md#切断と再接続)に従い、待機中・終了後は期限切れの人だけを退出させる。終了後にメンバーが変わったら待機に戻す。対戦中は未復帰者がいる間、ゲームロジックに操作を渡さない。最初の期限切れで未復帰者をまとめて退出させ、対戦を破棄する。復帰または退出が確定した人のタイマーは解除する。

### ルーム単位の更新順序

単一プロセスとSocket.IO標準のメモリアダプターを使い、各イベントを受信した順に、検証、状態更新、配信先の変更、公開状態の送出まで同期的に実行する。例えば、同じHTTPロングポーリングのリクエストで `room:leave` と `room:create` を続けて受けても、先に退出と旧ルームの配信停止が完了する。最後の選択が重なっても、後続の操作は解決済みの最新状態に対して検証される。

既存ルームでは参加、本人の操作、切断、復帰の処理前に、対象ルームの復帰期限をサーバー時刻で確認する。タイマーの実行が遅れても期限切れの復帰を拒否できる。別のルームの復帰待ちは他の対戦の進行を妨げない。将来、非同期の保存先やアダプターを使う場合は、同じ接続と同じルームの両方でこの処理順を保証する仕組みが必要になる。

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

`resolveTurn` は、確定前なら `TURN_NOT_READY`、保存済みの結果と同じかそれより古いターンなら `TURN_ALREADY_RESOLVED` を返す。純粋関数は過去の呼び出しを記憶しないため、`RoomManager` が入力を順に処理し、状態を更新してから次の入力を扱う。

### 公開情報

[createGameView(state)](../backend/src/game/createGameView.ts) は `GameState` を受け取り、[GameView](../shared/src/game.d.ts) を返す純粋関数。参加中の人と勝ち抜けた観戦者に同じ内容を公開する。通信層はこの戻り値だけを対戦状態として配信し、`GameState` や `submitAction` の戻り値はサーバー内に留める。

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

UIは結果の表示時間を独自に管理できる。復帰時も、最新の公開状態から選択済みかどうかと直前の結果を確認できる。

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

ビルド後に `backend/` で `npm start` を実行するとサーバーが起動する。待受ポートは `PORT`（既定値 `3000`）、ブラウザから許可する接続元は `CLIENT_ORIGIN`（既定値 `http://localhost:5173`）で指定する。OriginヘッダーのないNode.jsクライアントも接続できる。参加者の認証には上記のセッションを使用する。

PowerShellでポートと接続元を変える場合は、次のように起動する。

```powershell
$env:PORT = '3100'
$env:CLIENT_ORIGIN = 'http://localhost:5174'
npm.cmd start
```

接続先はこの例では `http://localhost:3100`。許可する接続元にはブラウザで開くフロントエンドのオリジンを指定する。WebSocketとHTTPロングポーリングの両方で接続時に確認する。[起動処理](../backend/src/index.ts)と [createGameServer](../backend/src/socket/server.ts) は独立している。テストでは生成したサーバーを `server.http.listen(0, '127.0.0.1')` で起動し、終了時に `await server.close()` で復帰タイマーと通信を停止する。

| 対象 | 主な検証項目 |
| --- | --- |
| 初期化 | 2〜6人の各人数、0・1・7人の拒否、ID重複、宣言者不在、全員2本、第1ターン、入力の不変性、対戦間の独立性 |
| 抽選 | 各位置と宣言者IDの対応、抽選回数、入室順の維持、空の候補、範囲外の抽選結果。乱数の偏りに依存するテストは行わない |
| 入力検証 | 0と上限、負数、小数、残り1本で2本を選択、宣言権の不一致、二重送信、古いターン |
| 解決・終了 | 合計0本と12本、正解と不正解、連続した勝ち抜け、末尾からの循環、残り2人から1人への遷移 |
| 公開状態 | 予想・親指・提出順を変えた場合の公開JSONの一致、内部項目の除外、参照の独立性、直前の結果と現在の確定状況の分離、終了時の敗者 |
| 対戦シナリオ | 2〜6人での開始から終了、入室順と異なる提出順、正解と不正解、勝ち抜け後の観戦、最終結果の公開 |
| ルーム管理 | コードの衝突、参加上限、入退室、ホストの引き継ぎ、開始権限、未公開情報の保護、複数ルームの分離、再戦と旧入力の拒否 |
| 通信 | 接続元の制限、連続した退出と作成、同時参加・同時入力、配信先の分離、ID詐称の拒否、未解決の選択とトークンの非公開、観戦から再戦、内部例外後の操作 |
| 復帰 | 60秒の境界、複数人の切断、復帰の競合、トークン更新、期限処理の遅延、待機・終了時の席の保持、中断後の再開 |

[シナリオテスト](../backend/tests/game/gameScenario.test.ts)では `startGame` の抽選結果を固定し、各入力の前に公開状態を照合する。解決ごとに結果を検証し、最後に手が残る人と公開された敗者が一致することを確認する。[通信の結合テスト](../backend/tests/socket/server.test.ts)ではテストごとに `127.0.0.1` の空きポートを使い、複数の `socket.io-client` を接続する。復帰期限の検証ではVitestで時刻とタイマーを進める。

## 8. 実装順序

| Phase | 内容 |
| --- | --- |
| 1 | バックエンドのTypeScript、Vitest、Oxlint、ビルド環境 |
| 2 | 基本型、初期宣言者の外部抽選、初期化、単体テスト |
| 3 | 入力検証と選択の受付 |
| 4 | ターン解決、宣言順、勝敗判定 |
| 5 | 公開状態の生成と対戦シナリオのテスト |
| 6-A | メモリ上のルーム管理、ゲーム操作の受付、再戦 |
| 6-B | Socket.IO通信、本人確認、ルームごとの更新順序と配信、切断・再接続、結合テスト |
| 7 | Reactによる対戦画面 |
| 8 | 複数端末でのオンライン対戦検証 |
| 9 | カードと特殊ルールの追加 |

### Phase 7 への引き継ぎと残課題

1. `socket.io-client` で接続し、作成・参加・復帰の前に `room:state` を購読する。受信した `RoomSnapshot` 全体を最新状態として保持し、個別応答の `playerId` で本人を識別する。退出成功時は自分宛ての配信が止まるので、画面上のルームとトークンを消す。
2. `phase === 'playing'` で、接続中かつ `pause === null`、本人の手が残り未確定のときに限り入力を有効にする。`game:submit` に `{ gameId: game.id, turnNumber: game.turn.turnNumber, action }` を送る。宣言者の `action` は `{ type: 'declare', thumbs, prediction }`、他の参加者は `{ type: 'normal', thumbs }` とする。
3. `game.lastResult` があれば、`game.id` と `game.lastResult.turnNumber` の組で識別し、同じ結果を何度も演出しない。終了時は `phase === 'finished'` と `game.loserId` を使う。勝ち抜け後も購読を続け、再戦時には前の入力と演出をリセットする。
4. 通信が切れたら入力を止め、再接続時に最新のトークンで復帰する。復帰後は `submittedPlayerIds` を確認する。本人の確定内容も復帰時には取得できない。

Phase 7 では画面とトークンの保管方法、通信失敗時の表示を実装する。Phase 8 では複数の実端末で接続、切断、復帰を確認する。現状はトークンを紛失した場合やサーバー再起動後に席を復元する仕組みはない。

## 9. Phase 7 の対戦画面

- frontend/src/client.ts は共有イベント型で Socket.IO の送受信を制限する。App が useSyncExternalStore で購読する際に room:state を登録してから接続し、解除時には同じリスナーを外す。先行する公開状態と本人への応答を別々に保持し、両方がそろってから入室する。
- 同時に送る操作は1件。切断した接続の応答を無視し、8秒で応答がなければ再接続する。確定操作は自動再送しない。復帰用トークンをタブの sessionStorage に保存し、復帰成功時に更新、退出や失効で破棄する。保存が禁止された場合はメモリだけで保持する。
- App.tsx はホームと待機室を担当し、playing と finished は Match.tsx に渡す。公開状態が waiting に戻ると対戦画面を破棄する。切断者と最初の期限は pause を使い、残り秒数が0になってもサーバーからの更新を待つ。
- Match はゲームID、Controls はターン番号で作り直す。未確定入力だけを手元に置き、提出済み、勝ち抜け、敗者を公開状態から表示する。直前の結果は resultDuration（既定3秒）の間表示する。同じターンの配信ではタイマーを延長せず、終了時は最終結果を保持する。

## 10. 復帰成功時の応答が届かない場合

復帰がサーバーで成功しても、個別応答が届く前に接続が切れると、以前の画面には使用済みトークンしか残らなかった。このため、ブラウザは復帰に使う接続で先に次のトークンを予約する。

1. `session:prepare` は切断中で期限内の本人にだけ新トークンを返す。予約は接続ごとに1件。準備の段階では席を移さず、配信や操作を許可せず、復帰期限も変更しない。
2. ブラウザは新旧のトークンを同じタブの `sessionStorage` に一度に保存してから、元のトークンで `session:resume` を送る。サーバーは同じ接続で同じ席を予約した場合だけ予約済みトークンを採用する。従来のクライアントが直接 `session:resume` を送った場合はその場で発行する。
3. 成功応答を受け取ったら、新トークンだけを残す。応答を受け取れなかった場合は次の接続で新トークンを先に試し、無効なら元のトークンを一度試す。復帰がすでに成立していれば古いトークンは無効のまま。ゲーム操作は自動再送しない。
4. 旧接続がまだ有効なら、サーバーは使用中のトークンの集合を確認して準備要求に `SESSION_ACTIVE` を返す。画面は操作を止め、1秒ごとに再試行する。既定の死活監視の間隔25秒と応答待ち20秒を考慮し、50秒経過後も使用中なら元の画面の確認を促す。サーバーの復帰期限は切断を検知してから60秒で変わらない。

準備イベントに対応したサーバーを先に更新する。初回の作成・参加時の応答を失った場合、タブを閉じて保存情報を失った場合、サーバーが再起動した場合は、この復帰手順で席を復元できない。
