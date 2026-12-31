import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { publicHttpsOrigin, postgresTarget, samePostgresDatabase } from "./release-target.mjs";
import { supportLink } from "../app/lib/support-link.mjs";
import { flyReleaseFindings } from "./fly-release-config.mjs";
import { reviewShopifySecuritySurface } from "./shopify-security-surface.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(__dirname, "..");


const EXPECTED_API_VERSION = "2026-04";
const EXPECTED_CONFIG_NAME = "bridgepoint";
const EXPECTED_UI_EXTENSION_PACKAGE = "2026.4";
const EXPECTED_SCOPES = [
  "read_customers",
  "read_orders",
  "read_store_credit_accounts",
  "read_store_credit_account_transactions",
  "write_store_credit_account_transactions",
];

const strictEnv = process.argv.includes("--strict-env");
const envFileArgIndex = process.argv.indexOf("--env-file");
const requestedEnvFile =
  envFileArgIndex >= 0 && process.argv[envFileArgIndex + 1]
    ? process.argv[envFileArgIndex + 1]
    : null;

const results = [];

function readTextFile(relativePath) {
  return readFileSync(resolve(projectRoot, relativePath), "utf8");
}

function readJsonFile(relativePath) {
  return JSON.parse(readTextFile(relativePath));
}

function addResult(status, label, detail) {
  results.push({ status, label, detail });
}

function pass(label, detail = "") {
  addResult("pass", label, detail);
}

function warn(label, detail = "") {
  addResult("warn", label, detail);
}

function fail(label, detail = "") {
  addResult("fail", label, detail);
}

function extractTomlString(content, key) {
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = content.match(new RegExp(`^${escapedKey}\\s*=\\s*"([^"]+)"\\s*$`, "m"));
  return match?.[1] ?? null;
}

function extractTomlArray(content, key) {
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = content.match(new RegExp(`^${escapedKey}\\s*=\\s*\\[(.*)\\]\\s*$`, "m"));

  if (!match) {
    return [];
  }

  return [...match[1].matchAll(/"([^"]+)"/g)].map((item) => item[1]);
}

function normalizeScopes(value) {
  return new Set(
    String(value ?? "")
      .split(",")
      .map((scope) => scope.trim())
      .filter(Boolean),
  );
}

function sameScopeSet(actualValue) {
  const actual = normalizeScopes(actualValue);

  if (actual.size !== EXPECTED_SCOPES.length) {
    return false;
  }

  return EXPECTED_SCOPES.every((scope) => actual.has(scope));
}

function parseEnvFile(relativePath) {
  const absolutePath = resolve(projectRoot, relativePath);

  if (!existsSync(absolutePath)) {
    return {};
  }

  const env = {};
  const content = readFileSync(absolutePath, "utf8");

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();

    if (!line || line.startsWith("#")) {
      continue;
    }

    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);

    if (!match) {
      continue;
    }

    const [, key, rawValue] = match;
    env[key] = rawValue.replace(/^["']|["']$/g, "");
  }

  return env;
}

function getReleaseEnv() {
  const envFiles = requestedEnvFile ? [requestedEnvFile] : [".env.production", ".env"];
  const fileEnv = envFiles.reduce(
    (accumulator, envFile) => ({
      ...accumulator,
      ...parseEnvFile(envFile),
    }),
    {},
  );

  return {
    ...fileEnv,
    ...process.env,
  };
}

function envIssue(label, detail) {
  if (strictEnv) {
    fail(label, detail);
  } else {
    warn(label, `${detail} (--strict-env では失敗扱い)`);
  }
}

function checkRequiredEnv(env, key) {
  if (!env[key]) {
    envIssue(`env:${key}`, "本番 secret として設定してください。");
    return;
  }

  pass(`env:${key}`, "値は設定されています。");
}

function checkConfigToml() {
  const surfaceFindings = reviewShopifySecuritySurface(projectRoot);
  if (surfaceFindings.length === 0) {
    pass("Shopify Admin-only surface (#49)", "ローカル構成のみ。公開バージョンと IP 強制は Dev Dashboard で別確認。");
  } else {
    for (const finding of surfaceFindings) {
      fail("Shopify security surface (#49)", finding);
    }
  }

  const config = readTextFile("shopify.app.bridgepoint.toml");
  const applicationUrl = extractTomlString(config, "application_url");
  const apiVersion = extractTomlString(config, "api_version");
  const scopes = extractTomlString(config, "scopes");
  const redirectUrls = extractTomlArray(config, "redirect_urls");

  const appOrigin = publicHttpsOrigin(applicationUrl);
  const redirectUrl = appOrigin && `${appOrigin}/auth/callback`;

  appOrigin
    ? pass("app config application_url", appOrigin)
    : fail("app config application_url", "公開 HTTPS origin が必要です。");

  apiVersion === EXPECTED_API_VERSION
    ? pass("webhook api_version", apiVersion)
    : fail("webhook api_version", `expected ${EXPECTED_API_VERSION}, got ${apiVersion}`);

  redirectUrl && redirectUrls.length === 1 && redirectUrls[0] === redirectUrl
    ? pass("auth redirect_urls", redirectUrl)
    : fail("auth redirect_urls", "application_url と同じ origin の /auth/callback を1件設定してください。");

  sameScopeSet(scopes)
    ? pass("access scopes", scopes)
    : fail("access scopes", `expected ${EXPECTED_SCOPES.join(",")}, got ${scopes}`);

  for (const topic of [
    'topics = [ "orders/paid" ]',
    'compliance_topics = [ "customers/data_request" ]',
    'compliance_topics = [ "customers/redact" ]',
    'compliance_topics = [ "shop/redact" ]',
  ]) {
    config.includes(topic) ? pass(`webhook ${topic}`) : fail(`webhook ${topic}`, "subscription missing");
  }
  return { appOrigin, clientId: extractTomlString(config, "client_id") };
}

function checkShopifyServer() {
  const server = readTextFile("app/shopify.server.ts");

  server.includes("ApiVersion.April26")
    ? pass("shopify.server apiVersion", "ApiVersion.April26")
    : fail("shopify.server apiVersion", "ApiVersion.April26 が見つかりません。");

  if (server.includes("ApiVersion.October25")) {
    fail("shopify.server old apiVersion", "ApiVersion.October25 が残っています。");
  }
}

function checkExtensions() {
  for (const extension of [
    "extensions/bridge-points-customer-action",
    "extensions/bridge-points-customer-block",
  ]) {
    const tomlPath = `${extension}/shopify.extension.toml`;
    const packagePath = `${extension}/package.json`;
    const toml = readTextFile(tomlPath);
    const packageJson = readJsonFile(packagePath);
    const apiVersion = extractTomlString(toml, "api_version");
    const uiExtensionsVersion = packageJson.dependencies?.["@shopify/ui-extensions"];

    apiVersion === EXPECTED_API_VERSION
      ? pass(`${tomlPath} api_version`, apiVersion)
      : fail(`${tomlPath} api_version`, `expected ${EXPECTED_API_VERSION}, got ${apiVersion}`);

    uiExtensionsVersion?.startsWith(EXPECTED_UI_EXTENSION_PACKAGE)
      ? pass(`${packagePath} @shopify/ui-extensions`, uiExtensionsVersion)
      : fail(
          `${packagePath} @shopify/ui-extensions`,
          `expected ${EXPECTED_UI_EXTENSION_PACKAGE}.x, got ${uiExtensionsVersion}`,
        );
  }
}

function checkPackageScripts() {
  const packageJson = readJsonFile("package.json");
  const scripts = packageJson.scripts ?? {};

  for (const scriptName of ["dev:bridge", "config:link", "deploy", "env"]) {
    const script = scripts[scriptName] ?? "";

    script.includes(`--config ${EXPECTED_CONFIG_NAME}`)
      ? pass(`script:${scriptName}`, script)
      : fail(`script:${scriptName}`, `--config ${EXPECTED_CONFIG_NAME} が必要です。`);
  }

  scripts["config:use"] === `npm run shopify -- app config use ${EXPECTED_CONFIG_NAME}`
    ? pass("script:config:use", scripts["config:use"])
    : fail("script:config:use", `app config use ${EXPECTED_CONFIG_NAME} を使ってください。`);

  scripts["release:validate-config"]?.includes(`--config ${EXPECTED_CONFIG_NAME}`)
    ? pass("script:release:validate-config", scripts["release:validate-config"])
    : fail("script:release:validate-config", "Shopify CLI config validate script が必要です。");
}

function checkProductionEnv(appOrigin, clientId) {
  const env = getReleaseEnv();
  for (const key of ["SHOPIFY_API_KEY", "SHOPIFY_API_SECRET", "DATABASE_URL", "DIRECT_URL", "SUPPORT_URL"]) {
    checkRequiredEnv(env, key);
  }

  if (env.SHOPIFY_API_KEY && env.SHOPIFY_API_KEY !== clientId) {
    envIssue("env:SHOPIFY_API_KEY", "Shopify app config の client_id と一致しません。");
  }

  if (appOrigin && publicHttpsOrigin(env.SHOPIFY_APP_URL) === appOrigin) {
    pass("env:SHOPIFY_APP_URL", appOrigin);
  } else {
    envIssue("env:SHOPIFY_APP_URL", "Shopify 設定と同じ公開 HTTPS origin が必要です。");
  }

  if (sameScopeSet(env.SCOPES)) {
    pass("env:SCOPES", EXPECTED_SCOPES.join(","));
  } else {
    envIssue("env:SCOPES", "Shopify 設定と同じ scope が必要です。");
  }

  if (env.SHOPIFY_BILLING_TEST_MODE === "false") {
    pass("env:SHOPIFY_BILLING_TEST_MODE", "false");
  } else {
    envIssue("env:SHOPIFY_BILLING_TEST_MODE", "公開時は false が必要です。");
  }

  const support = supportLink(env.SUPPORT_URL);
  if (env.SUPPORT_URL && (!support || (new URL(support).origin === appOrigin && new URL(support).pathname.replace(/\/$/, "") === "/support"))) {
    envIssue("env:SUPPORT_URL", "公開窓口の HTTPS URL または mailto: が必要です。/support 自体は指定できません。");
  }

  const runtime = postgresTarget(env.DATABASE_URL);
  const migration = postgresTarget(env.DIRECT_URL);
  if (env.DATABASE_URL && !runtime) envIssue("env:DATABASE_URL", "TLS が必須の有効な Postgres URL が必要です。");
  if (env.DIRECT_URL && (!migration || migration.transaction)) envIssue("env:DIRECT_URL", "TLS 付きの direct または session 接続が必要です。");
  if (runtime && migration && !samePostgresDatabase(runtime, migration)) {
    envIssue("env:Postgres target", "実行時と migration が同じ DB・schema を参照していません。");
  }
}

function printResults(appOrigin) {
  console.log("BridgePoint release precheck");
  console.log("");

  for (const result of results) {
    const marker = result.status === "pass" ? "PASS" : result.status === "warn" ? "WARN" : "FAIL";
    console.log(`${marker} ${result.label}${result.detail ? ` - ${result.detail}` : ""}`);
  }

  console.log("");
  console.log("Partner Dashboard に反映する値");
  console.log(`App URL: ${appOrigin ?? "(invalid)"}`);
  console.log(`Redirect URL: ${appOrigin ? `${appOrigin}/auth/callback` : "(invalid)"}`);
  console.log(`Webhook API version: ${EXPECTED_API_VERSION}`);
  console.log(`Scopes: ${EXPECTED_SCOPES.join(",")}`);
  console.log("");
  console.log(
    strictEnv
      ? "strict-env: enabled"
      : "strict-env: disabled。環境変数も失敗扱いにする場合は `npm run release:precheck -- --strict-env` を使ってください。",
  );
}

if (envFileArgIndex >= 0 && (!requestedEnvFile || requestedEnvFile.startsWith("--") || !existsSync(resolve(projectRoot, requestedEnvFile)))) {
  fail("env file", "指定した環境ファイルが見つかりません。");
}
const { appOrigin, clientId } = checkConfigToml();
const flyFindings = flyReleaseFindings(readTextFile("fly.toml"));
if (flyFindings.length === 0) {
  pass("Fly.io suspend policy", "nrt, suspend, auto-start, scale-to-zero, migration approval guard");
} else {
  for (const finding of flyFindings) fail("Fly.io suspend policy", finding);
}
checkShopifyServer();
checkExtensions();
checkPackageScripts();
checkProductionEnv(appOrigin, clientId);
printResults(appOrigin);

if (results.some((result) => result.status === "fail")) {
  process.exitCode = 1;
}
