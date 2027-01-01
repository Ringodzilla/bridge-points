import { describe, expect, it } from "vitest";
import { publicHttpsOrigin, postgresTarget, samePostgresDatabase } from "../../scripts/release-target.mjs";
import { supportLink } from "../../app/lib/support-link.mjs";

describe("provider-neutral release configuration", () => {
  it("accepts public HTTPS on either host and normalizes the root slash", () => {
    expect(publicHttpsOrigin("https://bridgepoint-shopify-app.fly.dev")).toBe("https://bridgepoint-shopify-app.fly.dev");
    expect(publicHttpsOrigin("https://staging.bridgepoint-demo.net/")).toBe("https://staging.bridgepoint-demo.net");
  });

  it.each(["http://host.bridgepoint-demo.net", "https://host.bridgepoint-demo.net/path", "https://a:b@host.bridgepoint-demo.net",
    "https://host.bridgepoint-demo.net?x=1", "https://a.example.com", "https://127.0.0.1"])("rejects invalid production origin %s", (url) => {
    expect(publicHttpsOrigin(url)).toBeNull();
  });

  it("allows the direct host and session pooler to represent the same real DB", () => {
    const direct = postgresTarget("postgresql://postgres:pwd@db.proj123.supabase.co:5432/postgres?sslmode=require");
    const pooled = postgresTarget("postgresql://postgres.proj123:pwd@aws-0-ap-northeast-1.pooler.supabase.com:5432/postgres?sslmode=require");
    expect(pooled?.transaction).toBe(false);
    expect(samePostgresDatabase(direct, pooled)).toBe(true);
    expect(samePostgresDatabase(direct, { ...pooled, schema: "other" })).toBe(false);
    expect(samePostgresDatabase(direct, { ...pooled, identity: "supabase:another" })).toBe(false);
  });

  it("identifies transaction pooling and rejects URL without TLS", () => {
    expect(postgresTarget("postgresql://postgres.proj123:pwd@aws-0-ap-northeast-1.pooler.supabase.com:6543/postgres?sslmode=require")?.transaction).toBe(true);
    expect(postgresTarget("postgresql://postgres:pwd@db.proj123.supabase.co/postgres")).toBeNull();
    expect(postgresTarget("file:./test.db")).toBeNull();
  });

  it("only publishes a safe support contact and no example addresses", () => {
    expect(supportLink("https://help.bridgepoint-demo.net/contact")).toBe("https://help.bridgepoint-demo.net/contact");
    expect(supportLink("mailto:help@bridgepoint-demo.net")).toBe("mailto:help@bridgepoint-demo.net");
    expect(supportLink("mailto:test@example.com")).toBeNull();
    expect(supportLink("mailto:a%0d%0a@bridgepoint-demo.net")).toBeNull();
    expect(supportLink("javascript:alert(1)")).toBeNull();
  });
});
