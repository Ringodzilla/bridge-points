# Shopify セキュリティ対応・リリース判定（#49）

対象: [#49](https://github.com/Ringodzilla/bridge-points/issues/49)。
本番設定 [#43](https://github.com/Ringodzilla/bridge-points/issues/43) →
スモーク [#44](https://github.com/Ringodzilla/bridge-points/issues/44) →
審査 [#48](https://github.com/Ringodzilla/bridge-points/issues/48) の各段階で使用する。
この文書はコード監査の記録であり、本番設定の完了証跡ではない。

## 1. Network access：コード上は対象外、本番バージョンは要照合

| 条件 | 根拠（main およびローンチ用ローカル差分） |
|---|---|
| テーマ app block / app embed | `extensions/` は customer action と customer block のみ。両方 `ui_extension`、ターゲットは `admin.customer-details.*.render`。 |
| Script tags | アプリ・拡張・運用スクリプト・CI で ScriptTag 作成や REST script_tags 経路を確認せず。 |
| App proxy | `shopify.app.bridgepoint.toml` に `[app_proxy]` なし。 |
| `write_themes` | 必須／任意 scope に存在しない。 |
| `write_open_pixels` / web pixel | 該当 scope と pixel extension のいずれもなし。 |

この構成では `[network_access]` を追加しない。Dev Dashboard の **公開中のバージョン** と実際の scope／Extension／app proxy／過去の ScriptTag 導入有無を照合して確定する。対象構成に変更する場合は同じ変更で外部ホストを棚卸しし、`[network_access].allowed_sources`（外部接続がなければ空配列）を宣言する。開発ストアの Network access testing で CSP・離脱プロンプトを確認し、宣言を含む **新バージョンをリリース**。管理画面だけのホストを許可リストへ混ぜない。[Shopify ネットワークアクセス宣言](https://shopify.dev/docs/apps/build/security/storefront/declare-network-access)

リポジトリのガードは TOML と代表的な ScriptTag API 呼び出しを検査し、見慣れない拡張も要レビューとする。新しい機能が正当でも、適用要件の判定とガードの更新なしには通さない。ガードは実ストアのデプロイ状態、別リポジトリ、SDK の任意の呼び出し、ストア内に残る旧設定まで証明しない。

## 2. Admin API 経路一覧

| 経路 | 根拠・トークンの扱い | 強制後 |
|---|---|---|
| 管理画面（ホーム、設定、アプリ概要、課金ゲート、Flow 設定画面・シミュレーション） | `app/routes/app*.tsx` → `authenticate.admin` → サーバー SDK、`store-credit.server.ts` / `billing.server.ts`。 | 本番サーバーの送信元を許可。 |
| インストール／認証 | `auth.$.tsx`、`app/shopify.server.ts`。認証・セッションの準備そのものと、認証後に SDK が Admin API を呼ぶ経路は別。 | 認証後のサーバー API は許可対象。初回と再インストールをテスト。 |
| 手動付与（App Home および顧客詳細アクション） | `app.manual-credit.tsx` / `api.customer-details.manual-credit.tsx` → サーバー SDK、付与 mutation。拡張の `fetch` 先は BridgePoint。 | 許可。Admin UI Extension から開始しても Direct API 例外ではない。 |
| 残高・履歴（顧客詳細ブロック） | `api.customer-details.store-credit-summary.tsx` → サーバー SDK、残高・履歴 query。 | 許可。同上。 |
| 注文自動付与 | `webhooks.orders.paid.tsx`。Shopify→サーバーの受信と、サーバー→Shopify の課金チェック・付与は別。 | 受信にこの許可設定は不要。後者は同じサーバー送信元を許可。 |
| 課金の申込・契約照会、従量記録 | `app.billing.tsx` / `billing.server.ts`。SDK の request/check/createUsageRecord、サーバー GraphQL の契約照会と usage mutation。 | 現行機能として残す間は許可。価格・プランの変更は別判断。 |
| 手動再試行／予約された再試行 | `app._index.tsx` / `api.internal.order-paid-retries.tsx`。後者はアプリ独自の認証を使う HTTP 呼び出し。実際の Admin API は同じホスト上の `processDueOrderPaidRetries` → `unauthenticated.admin(shop)`。 | 本番サーバーだけ許可。外部スケジューラに Shopify トークンを渡さない。実運用のスケジューラ有無は未確認。 |
| その他 webhook | uninstall、scopes update、privacy callbacks の受信・ローカル処理。現行の該当 route に Admin API 発信はない。 | 許可対象に追加しない。 |
| ローカル開発 | サーバー SDK の呼び出し元は開発端末／ホスト。Shopify の dev-store dev preview は例外。 | 専用開発アプリと開発ストアに分離。本番トークンを使う日常運用は廃止対象。例外経由の成功を本番検証に数えない。 |
| CI・リポジトリの運用スクリプト | 現在の Quality Gate は lint・型・テスト・build・ローカル設定チェック、ローンチ用 HTTP smoke はアプリの公開 HTTP に発信するのみ。Prisma は DB。Shopify CLI の設定検証・デプロイは別。 | 通常の CI・スクリプトに本番トークンを持たせたり、送信元を広く許可したりしない。repo 外ジョブは Dashboard のログと照合。 |
| Shopify Flow | `app.flow-setup.tsx` は Flow 標準の Send Admin API request 用の設定例と、サーバー側シミュレーション。アプリのトークンを他ストアへ送る HTTP や Flow JavaScript は active code/config で確認せず。 | 既存マーチャントの Flow は別途確認。該当処理があれば、付与先の正規 API 経路を単一本番ホストへ移すか、必要権限と再試行安全性が確認できる Shopify 標準処理へ。Flow と webhook を同時に有効にして二重付与しない。 |

Shopify が例外とする拡張・埋め込み画面の Direct API と、アプリの HTTP を経由する SDK 呼び出しを混同しない。本番のトークンで外部から Admin API を呼ぶ新しい実行基盤を増やす場合は、送信元・IPv4/IPv6・許可範囲・監視／運用責任を設計に明記する。
参照: [Shopify IP 許可リスト](https://shopify.dev/docs/apps/build/dev-dashboard/ip-allowlist)。

## 3. 本番送信元・選択肢

- コード上は Fly アプリ / 主リージョン `nrt`。Fly の **受信 IPv4** やアプリの DNS、公開 HTTPS の HTTP 応答から送信元は特定できない。2026-12-22 時点で公開ルートと法務ページは HTTP 503。原因、実稼働リージョン、固定 egress 割当、Dev Dashboard 配布形態／公開状態と強制状態は未確認。
- 権限のある Fly セッションで、読み取りのみの `fly status -a bridgepoint-shopify-app` と `fly ips list -a bridgepoint-shopify-app` を照合。割当の対象リージョン・IPv4/IPv6 を確認し、Shopify Dev Dashboard の実際のリクエスト元と突き合わせる。固定割当がなければ Fly の既定値は動的。2026-12-31 の方針は追加費用ゼロの AS40509 + JP、Fly suspend（別 PR #50）。これは選定済みの方針であり、強制済み・実測済みの証拠ではない。
- Fly 継続で既に固定割当がある場合や費用が許容される場合は、実測した IPv4 /32・IPv6 /128 を優先。未割当から固定ペアを増やすと 1 リージョン **$0.005/時、30日約 $3.60**（VM、DB、転送、税は別）。Fly Free のクレジット対象外。月 $3 の仮価格なら egress だけで一社の売上を超える。
- 動的 egress を続けるなら、選定した AS40509 と日本限定で実測した送信元を照合する。固定割当の追加費用はないが、同一 ASN・国にいる他顧客と送信元の範囲を共有し、Shopify の地理判定で正規通信が拒否される場合がある。AS40509 + JP に実際の全ての正規経路（IPv4/IPv6）が含まれることを確認できるまで Enforce しない。観測が異なれば方針を再評価し、無断で範囲を拡大しない。
- Shopify 内完結の設計はトークン発信がゼロになった新構成でのみ全拒否を再検討。**現行では全拒否しない**。延命と構成変更を分離し、後者が内部目標を遅らせるなら先に報告。ホスティング・課金・機能削減は採用決定まで変更しない。

参照: [Fly egress](https://docs.fly.io/networking/egress-ips)・[Fly 料金](https://docs.fly.io/about/pricing#static-egress-ips)・[Fly Free 条件](https://docs.fly.io/about/free-plan)。

## 4. 未完了の本番ゲート（#43 / #44 / #48）

1. 配布形態、公開・導入状況、強制状態、公開バージョンの scope・Extension・app proxy を読み取り確認。過去の ScriptTag と外部ジョブ、各ストアに残る BridgePoint 関連 Flow の有無を確認。公開用 SDK の設定だけでは「App Store 公開済み」の証拠ではない。
2. Network access: 公開版も対象外なら根拠を Issue #49 に記録。対象だった場合は **2027-01-01** 期限で宣言・テスト・リリース。対象外でも組織外カスタム配布なら IP 側の独立した **2027-01-01** 要件に注意。
3. 選んだ egress 案を実環境に合わせて検証。アプリの HTTP 503 が続く場合は本番復旧がスモークの前提。原因を特定し、別料金・構成移行・切替は承認前に実行しない。
4. Dev Dashboard の Test against recent traffic（30日）に加え、対象ホストの代表トラフィックを確認。履歴がない／少ないときは「ブロック0件」を適合の証拠にしない。強制 ON と保存の前に正規経路を確認する。
5. 承認後に強制 ON・保存し、許可外からの認可された無害な読み取りが 403 になることを確認。許可側で認証、残高、手動付与、現行で有効な自動付与／再試行と課金を隔離されたテストストア・テストモードで確認。本番マーチャントに書き込まない。テストの成功／失敗と戻す判断基準を記録。
6. 保存結果、許可したアドレス／ASN・国、確認日、確認経路と例外を #49 に記録。トークン・キー・認証ヘッダーは文書、Issue、ログに残さない。内部目標 **2027-01-07 午前（JST）**、公表の未強制な公開済みアプリ強制削除 **2027-01-15**。[Shopify 告知](https://shopify.dev/changelog/posts/public-apps-without-an-ip-allowlist-will-be-uninstalled)
