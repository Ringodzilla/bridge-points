import prisma from "../db.server";

export async function loader() {
  const headers = { "Cache-Control": "no-store" };
  try {
    // Read only; verify that the session table exists without retrieving any records.
    await prisma.$queryRaw`SELECT 1 FROM "Session" LIMIT 0`;
    return Response.json({ status: "ready" }, { headers });
  } catch {
    return Response.json({ status: "unavailable" }, { status: 503, headers });
  }
}
