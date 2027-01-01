import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  appConfigFindings,
  extensionFindings,
  reviewShopifySecuritySurface,
  usesScriptTags,
} from "../../scripts/shopify-security-surface.mjs";

describe("Shopify security boundary (#49)", () => {
  it("keeps checkout/app proxy, script tags and other storefront execution out of the reviewed Admin-only baseline", () => {
    const root = fileURLToPath(new URL("../../", import.meta.url));
    const findings = reviewShopifySecuritySurface(root);
    expect(findings, "Reassess #49 and the deployed config before adding a storefront surface.").toEqual([]);
  });

  it("flags primary and optional storefront scopes without assuming single-line TOML", () => {
    expect(appConfigFindings({
      access_scopes: {
        scopes: "read_customers, write_themes",
        optional_scopes: ["write_open_pixels", "write_script_tags"],
      },
    })).toEqual(["scope: write_themes", "scope: write_open_pixels", "scope: write_script_tags"]);
  });

  it("flags an app proxy and sends a proposed declaration for review", () => {
    expect(appConfigFindings({ app_proxy: {}, network_access: { allowed_sources: [] } }))
      .toEqual(["app proxy", "network_access declaration: review the Admin-only baseline"]);
  });

  it("allows customer Admin targets, but not themes, pixels or a mixed UI extension", () => {
    expect(extensionFindings({ extensions: [
      { type: "ui_extension", targeting: [{ target: "admin.customer-details.block.render" }] },
    ] })).toEqual([]);
    for (const extension of [
      { type: "theme" },
      { type: "web_pixel_extension" },
      { type: "ui_extension", targeting: [
        { target: "admin.customer-details.block.render" },
        { target: "purchase.checkout.block.render" },
      ] },
    ]) {
      expect(extensionFindings({ extensions: [extension] })).not.toEqual([]);
    }
  });

  it("flags ScriptTag API operations but not ordinary Admin queries", () => {
    expect(usesScriptTags("mutation { scriptTagCreate(input: $input) { userErrors { message } } }")).toBe(true);
    expect(usesScriptTags("resource: /admin/api/current/script_tags.json")).toBe(true);
    expect(usesScriptTags("query { currentAppInstallation { activeSubscriptions { id } } }")).toBe(false);
  });
});
