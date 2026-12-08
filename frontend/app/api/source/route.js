import { readSourceFile } from "../../../lib/source-reader.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request) {
  try {
    const source = await readSourceFile(new URL(request.url).searchParams.get("file"));
    if (source) return Response.json(source, { headers: { "Cache-Control": "no-store" } });
  } catch {
    // The repository source may be absent from a standalone deployment.
  }
  return Response.json({ error: "Source file unavailable" }, { status: 404 });
}
