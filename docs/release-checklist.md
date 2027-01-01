# BridgePoint リリース前チェックリスト

## P0: Shopify セキュリティ（#49）

- [ ] [#49 の運用手順・経路一覧](./shopify-security-49.md)で公開バージョンと配布形態を確認し、Network access の適否を記録。対象なら 2027-01-01 までに宣言を含むバージョンをリリース。
- [ ] 本番送信元を実測し、過去30日の照合後に IP 許可リストを強制。許可内の主要経路・許可外の 403 を確認してから #48 の審査に進む。内部目標 2027-01-07 午前（JST）、組織外カスタム配布は別の 2027-01-01 要件に注意。

## 1. リポジトリ内で完了させる項目

- [x] 手動付与ページ
- [x] customer details block / action
- [x] 設定画面
- [x] KPI ダッシュボード
- [x] 二重付与防止 lock 基盤
- [x] `orders/paid` webhook 起点の自動付与
- [x] Flow テンプレート画面
- [x] 4 プラン billing config
  - Free: 月 100 件まで
  - Advanced: $9 / 月 500 件まで
  - Premium: $19 / 月 1000 件まで
  - Unlimited: $39 / 無制限
  - limited plan の超過は $0.10 / 件、cap $100
- [x] subscription と usage overage の実地確認
- [x] 公開用 legal pages
- [x] Partner Dashboard / listing 用ドラフト文案
- [x] `.env.example`
- [x] 開発 preview の固定導線
- [x] ホストに依存しない Docker / Postgres 構成と、既存 Fly.io の migration 承認ガード
- [x] privacy / compliance webhook の保存データ export / redact / shop delete 実装
- [x] 課金未承認ショップ向け gate
  - `/app/about` と `/app/billing` 以外の加盟店向け画面はプラン承認後に利用可能（内部の `/app/release-readiness` は本番では `/app/about` に移動）
  - customer details action の手動付与 API は未承認時 402
  - `orders/paid` webhook は未承認時に自動付与を skip
- [x] Shopify API version を本番向け stable `2026-04` に統一
- [x] 本番環境変数 / Partner Dashboard 反映前の `release:precheck`

## 2. 本番インフラで必要な項目

- [ ] 既存 Supabase プロジェクトの状態、バックアップ、復元可否を確認する（過去の疎通記録は現状を証明しない）
- [ ] Fly.io Tokyo＋既存 Supabase Postgres の稼働状態を確認し、隔離 staging で遅延・メモリ・復帰時の webhook を測る（統合ブランチの suspend 設定は PR #50 由来）
- [ ] 本番 Fly.io の公開ドメイン、料金、停止時の切り戻し先を確認する
- [ ] TLS、`/healthz`、`/readyz`、法務ページ、`/support` を検証済みの本番 URL で実測する
- [ ] 本番 DB と migration の接続方式・バックアップを確認し、ホストの保護された設定欄に環境変数を登録する
- [ ] 公開サポート窓口を確定し、`SUPPORT_URL` を設定する
- [ ] 本番値で `release:precheck -- --strict-env` を通す（staging では Shopify の課金テスト設定を維持）

## 3. Shopify Partner Dashboard で必要な項目

- [ ] Distribution method を確定する
- [ ] App name / branding を BridgePoint に更新する
- [ ] App URL を検証済みの本番 origin に合わせる
- [ ] Redirect URL を同じ origin の `/auth/callback` に揃える
- [ ] App listing を作成する
- [ ] Pricing を Partner Dashboard に反映する。先にこのアプリで既存 Billing API が申請可能か確認する
  - Free
  - Advanced $9
  - Premium $19
  - Unlimited $39
  - limited plan の超過は $0.10 / 件、cap $100
- [ ] Protected customer data request を完了する
- [ ] Data protection details を入力する
- [ ] Partner Dashboard の各入力欄へドラフト文案を反映する
  - 2026-05-14 に `docs/partner-dashboard-copy.md` と `docs/app-store-listing-copy.md` を最新化済み
- [ ] Shopify app config と UI extensions を検証済みの本番 URL で deploy する（承認後）
  - 2026-05-10 に `bridgepoint-3` をリリース済み
- [ ] Test credentials をレビュー向けに用意する
- [ ] Screencast を用意する

## 4. 追加検証

- [ ] 本番 URL で embedded app が開くことを確認する
- [ ] 本番 URL 経由で OAuth が通ることを確認する
- [ ] 本番 URL 経由で手動付与が成功することを確認する
- [ ] 本番 URL 経由で `orders/paid` webhook が動くことを確認する
- [ ] legal pages の公開 URL を listing に設定する
- [ ] billing の課金導線を最終確認する
- [ ] 本番環境で usage record が auto grant の注文超過時だけ積まれることを確認する

## 5. ローンチ順序

1. DB の復旧可否と公開窓口を確認し、本番を変更せず staging を構築する。
2. Shopify の配布・保護対象データ・課金方式を確認し、staging でインストールから付与・再送まで通す。
3. Webhook 応答が 5 秒以内に収まることを実測する。収まらない場合は受信時に永続化し、別処理で付与する構成に変えてから公開する。
4. ホストと Shopify URL の切替、スクリーンショット、審査用情報、実本番の検証、提出は [本番手順](deployment.md) に沿って個別に実施する。

## 6. 公開判断

以下が揃った時点で、public release の最終判断に進む。

- 本番 URL が安定している
- Protected customer data review が通っている
- listing と pricing が揃っている
- review 用情報が揃っている
- 本番 URL で embedded app / legal page / billing 導線が通っている
