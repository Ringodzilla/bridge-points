# orders/paid 安全な再実行と照合 (#49)

## 動作と制限

- 初回は既存の shop/key UNIQUE 予約、失敗時は shop/key/sourceType/status/failureCategory/retryCount/再実行期限を条件にした単一 UPDATE (Prisma updateMany) の count=1 のみ実行する。手動・日次は共通処理。retryCount は原子的に増加し、結果記録も同一 status/count を条件に行う。日次は nextRetryAt も条件。DBトランザクションをネットワーク呼出し中には保持しない。
- 旧版の TEMPORARY は通信断でも付くため再送禁止。期限内の処理要求時に UNKNOWN へ移す。最新版の GraphQL HTTP 200・dataなし・全エラーが構造化 THROTTLED のみ自動再実行できる。SDKが例外として投げる場合も原則 UNKNOWN。ユーザーエラーの明示的拒否は PERMANENT（再送不可）。タイムアウト/500/レスポンスJSON欠損/その他エラーは UNKNOWN。手動 override を廃止。
- 付与金額、注文、顧客、通貨、ルール、期限、attemptStartedAt、attemptEndedAt を保存。再実行で付与期限/30日ウィンドウを延長しない。店舗設定や課金を再確認（確認後の変更には分散トランザクションがない）。旧版と異なる付与条件なら再送停止。旧実行者と新版が同時稼働しないようにしてから有効化すること。
- pending/retrying が1時間以上更新されない場合は UNKNOWN に隔離（古い worker に再送権を付与しない）。DB記録失敗などで Shopify に付与されたが lock を完了できない危険は残る。Shopify と DB を単一トランザクションにできないため、自動再送で帳尻を合わせない。usage billing 未完了は credit を再送する口実にならない。本変更は汎用手動付与の冪等性を保証しない。
- Prisma schema/migration変更なし。ルールバージョン変更や lock の削除は禁止（将来ルールバージョン横断の一意性マイグレーションを別途設計）。この PR を先に本番に push/merge/deploy する指示ではない。日次 cron は未有効化。

## 読み取り専用のオフライン照合

```sh
node scripts/order-paid-reconciliation.mjs tests/fixtures/order-paid-reconciliation.json
```

このCLIはネットワーク・DBに接続しない。入力は隔離された読み取りエクスポートで、結果は標準出力。全行の mayGrant は false。synthetic fixture 6件で付与済み1・UNKNOWN候補1・記録漏れ2（うち simulation 1）・明示的拒否1・UNKNOWN証明なし1。候補は同額/同時刻であっても証明ではない。

後日開発ストアで読み取り専用コレクタを実装・検証してから実データ照合する。Shop単位で UTCの停止開始〜復帰＋重複を許容する余白を固定し、orders の updated_at/created_at を組み合わせてカーソル全ページを取得、実際の paid 時刻/状態、顧客、取消・返金を確認する（created_atだけでは以前作成・間に支払われた注文を漏らす）。read_orders は通常直近60日、過去注文には read_all_orders 承認が必要。Webhook時点の状態/総額は後の編集・返金で変わるため推定して付与しない。注文全件の取得完了、DB 全ルールバージョンの lock と manual log の取得、顧客の全通貨アカウントの関連期間の transaction 履歴が欠損なく確認できたときだけ completeness flags を true にする。ページエラー・カーソル不整合・アクセス権不足・履歴範囲不明は false。入力に個人名/メール/トークンを入れず、ID・金額など必要情報のみに限定。JSONの schema は同梱fixtureが契約であり、ID形式を含む collector 側の検証は未実装。amount/expiry は公式APIとDBの値を同一の正規化規則で揃える。sourceType simulation を本付与から除外し、transaction ID は他 lock/手動付与履歴に重複していないか照合する。結果なしは付与なしを証明しない。

2026-04 の storeCreditAccountCredit に外部注文参照や idempotency key は文書化されていない。残高比較だけでは消費・返金・別付与を区別できない。UNKNOWN の照合には customer/account/amount/currency/expiry/time と、保存済み transaction ID を用いる。実行時刻や account ID が失われたときは照合に限界がある。結果不明の具体的なオペレーター判定と安全な修正フローは別の承認対象で、本変更に自動付与や自動引落は含めない。

- https://shopify.dev/docs/api/usage/response-codes
- https://shopify.dev/docs/api/admin-graphql/2026-04/mutations/storeCreditAccountCredit
- https://shopify.dev/docs/api/admin-graphql/2026-04/input-objects/StoreCreditAccountCreditInput
- https://shopify.dev/docs/api/admin-graphql/2026-04/objects/StoreCreditAccountCreditTransaction
- https://shopify.dev/docs/api/usage/idempotent-requests
- https://shopify.dev/docs/api/admin-graphql/2026-04/objects/Order

## 検証

`npm run ci:local` は毎回作成した一時 SQLite に実際の Prisma Client を接続する。追加で統合ブランチでは、ネイティブ PostgreSQL の専用ローカル DB と PostgreSQL 用 Prisma Client を用いるテストを実行できる。

```sh
# initdb / pg_ctl / createdb / psql が必要。root では実行しない。
bash scripts/test-order-paid-native-postgres.sh
# バイナリを別ディレクトリに配置した場合：
# PG_BIN=/path/to/bin PG_SHARE=/path/to/share bash scripts/test-order-paid-native-postgres.sh
```

ローカルのランダムな認証情報、新規テスト DB、2 接続を使用し、実際の PostgreSQL バックエンド PID と結果を記録する。本番接続は参照しない。初回と日次の各同時実行、手動／日次競合、応答喪失と UNKNOWN、明示的 throttle、期限・旧版・予約なしなどを検証する。Shopify、課金、店舗認証はモックであり、実 Shopify SDK/UI、店舗インストール、結果照合コレクタ、IP allowlist、停止中 webhook の配送は未検証。日次 cron は有効化しない。
