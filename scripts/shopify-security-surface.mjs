// BridgePoint #49: fail closed on changes to the reviewed Admin-only surface.
// This is a repository gate, not a claim about deployed Shopify versions.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "smol-toml";

const STOREFRONT_SCOPES = new Set([
  "write_themes",
  "write_open_pixels",
  "write_script_tags",
]);
const SOURCE_FILE = /\.(?:[cm]?[jt]sx?|graphql|gql|[cm]?sh|ya?ml)$/i;
const SCRIPT_TAG_WRITE = /\bscriptTag(?:Create|Update|Delete)\b|\/script_tags(?:\/|\.json\b)|\b(?:rest\.resources\.)?ScriptTag\s*\(/i;

function asArray(value) {
  return Array.isArray(value) ? value : value == null ? [] : [value];
}

export function appConfigFindings(config) {
  const findings = [];
  const scopes = [config.access_scopes?.scopes, config.access_scopes?.optional_scopes]
    .flatMap(asArray)
    .flatMap((scope) => String(scope).split(",").map((item) => item.trim()));
  for (const scope of new Set(scopes)) {
    if (STOREFRONT_SCOPES.has(scope)) findings.push(`scope: ${scope}`);
  }
  if (Object.hasOwn(config, "app_proxy")) findings.push("app proxy");
  if (Object.hasOwn(config, "network_access")) {
    findings.push("network_access declaration: review the Admin-only baseline");
  }
  return findings;
}

export function extensionFindings(config) {
  const entries = asArray(config.extensions ?? config);
  const findings = [];
  for (const entry of entries) {
    const targets = asArray(entry.targeting)
      .map(({ target } = {}) => target)
      .concat(asArray(entry.target));
    if (entry.type !== "ui_extension" || targets.length === 0 ||
      targets.some((target) => typeof target !== "string" || !target.startsWith("admin."))) {
      findings.push("extension is not a reviewed Admin UI surface");
    }
  }
  if (entries.length === 0) findings.push("extension has no reviewed targets");
  return findings;
}

export function usesScriptTags(source) {
  return SCRIPT_TAG_WRITE.test(source);
}

function* filesUnder(root, directories) {
  for (const directory of directories) {
    for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory() && !entry.name.startsWith(".") &&
        entry.name !== "node_modules" && entry.name !== "dist" && entry.name !== "build") {
        yield* filesUnder(root, [path]);
      } else if (entry.isFile()) {
        yield path;
      }
    }
  }
}

export function reviewShopifySecuritySurface(root) {
  const findings = [];
  const read = (path) => readFileSync(join(root, path), "utf8");
  const inspect = (path, review) => {
    let config;
    try {
      config = parse(read(path));
    } catch {
      findings.push(`${path}: unreadable TOML`);
      return;
    }
    findings.push(...review(config).map((issue) => `${path}: ${issue}`));
  };
  for (const path of readdirSync(root).filter((name) => /^shopify\.app(?:\.[^.]+)?\.toml$/.test(name))) {
    inspect(path, appConfigFindings);
  }
  for (const path of filesUnder(root, ["app", "extensions", "scripts", ".github/workflows"])) {
    if (/(^|[\\/])shopify\.extension\.toml$/.test(path)) {
      inspect(path, extensionFindings);
    } else if (SOURCE_FILE.test(path) && !path.endsWith("shopify-security-surface.mjs") &&
      usesScriptTags(read(path))) {
      findings.push(`${path}: script-tag API usage needs storefront network-access review`);
    }
  }
  return findings;
}
