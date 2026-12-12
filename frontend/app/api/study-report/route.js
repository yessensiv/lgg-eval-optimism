import { readReport } from "../../../lib/report-reader.mjs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request) {
  const args = new URL(request.url).searchParams;
  const headers = { "Cache-Control": "no-store" };
  try {
    const figure = args.get("figure");
    const result = await readReport({
      dataset: args.get("dataset") ?? "real", source: args.get("source") ?? "auto", match: args.get("match"), figure,
    });
    if (figure) return result
      ? new Response(result, { headers: { ...headers, "Content-Type": "image/png", "X-Content-Type-Options": "nosniff" } })
      : new Response(null, { status: 404, headers });
    return Response.json({ bundle: result }, { headers });
  } catch {
    return Response.json({ error: "Invalid or unreadable report" }, { status: 422, headers });
  }
}
