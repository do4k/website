// GET /api/now
//
// Public, read-only view of the latest desktop snapshot. Cached for 30s at
// the edge so a popular portfolio does not hammer KV.

import { type TelemetryEnv, corsHeaders, json, KEY, type Report } from "../_lib/telemetry";

interface Context {
  request: Request;
  env: TelemetryEnv;
}

const STALE_AFTER_MS = 20 * 60 * 1000;

export const onRequestOptions = async ({ env }: Context): Promise<Response> =>
  new Response(null, { status: 204, headers: corsHeaders(env) });

export const onRequestGet = async ({ env }: Context): Promise<Response> => {
  const headers = {
    ...corsHeaders(env),
    "Cache-Control": "public, max-age=30, s-maxage=30",
  };

  let report: Report | null = null;
  try {
    const raw = await env.TELEMETRY.get(KEY);
    if (raw) report = JSON.parse(raw) as Report;
  } catch {
    return json({ stale: true, error: "telemetry unavailable" }, 200, headers);
  }

  if (!report || !report.reportedAt) {
    return json({ stale: true }, 200, headers);
  }

  const age = Date.now() - new Date(report.reportedAt).getTime();
  return json({ ...report, stale: !Number.isFinite(age) || age > STALE_AFTER_MS }, 200, headers);
};
