// Release checks are offline. Never log a connection string or its credentials.
export function publicHttpsOrigin(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port ||
        url.pathname !== "/" || url.search || url.hash ||
        !url.hostname.includes(".") || /^[0-9.]+$/.test(url.hostname) || /(^|\.)(localhost|example\.(com|net|org)|local|test|invalid)\.?$/i.test(url.hostname)) return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function postgresTarget(value) {
  try {
    const url = new URL(value);
    if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname ||
        !url.username || !url.password || !/^\/[^/]+$/.test(url.pathname) ||
        !["require", "verify-ca", "verify-full"].includes(url.searchParams.get("sslmode"))) return null;
    const host = url.hostname;
    const direct = /^db\.([a-z0-9]+)\.supabase\.co$/.exec(host);
    const pooler = host.endsWith(".pooler.supabase.com");
    const userRef = pooler ? /^.+\.([a-z0-9]+)$/.exec(decodeURIComponent(url.username))?.[1] : null;
    if (pooler && !userRef) return null;
    const port = url.port || "5432";
    return {
      identity: direct || userRef ? `supabase:${direct?.[1] ?? userRef}` : `${host}:${port}`,
      database: decodeURIComponent(url.pathname.slice(1)),
      schema: url.searchParams.get("schema") || "public",
      transaction: url.searchParams.get("pgbouncer") === "true" || (pooler && port !== "5432"),
    };
  } catch {
    return null;
  }
}

export function samePostgresDatabase(a, b) {
  return a.identity === b.identity && a.database === b.database && a.schema === b.schema;
}
