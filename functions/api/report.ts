// POST /api/report
//
// Called by the desktop reporter. Requires a bearer token stored as a
// Cloudflare Pages secret (REPORT_TOKEN). The payload is validated and
// narrowed to a fixed schema before it is written to KV.

import {
  type TelemetryEnv,
  bearer,
  corsHeaders,
  json,
  readBody,
  sanitiseReport,
  tokenMatches,
  KEY,
} from "../_lib/telemetry";

interface Context {
  request: Request;
  env: TelemetryEnv;
}

export const onRequestOptions = async ({ env }: Context): Promise<Response> =>
  new Response(null, { status: 204, headers: corsHeaders(env) });

export const onRequestPost = async ({ request, env }: Context): Promise<Response> => {
  if (!env.REPORT_TOKEN) {
    return json({ error: "reporter token is not configured" }, 503);
  }

  if (!tokenMatches(bearer(request), env.REPORT_TOKEN)) {
    return json({ error: "unauthorised" }, 401, { "WWW-Authenticate": "Bearer" });
  }

  if (!(request.headers.get("Content-Type") || "").toLowerCase().includes("application/json")) {
    return json({ error: "expected application/json" }, 415);
  }

  let body: unknown;
  try {
    body = await readBody(request);
  } catch (error) {
    return json({ error: (error as Error).message }, 400);
  }

  const report = sanitiseReport(body);
  if (!report) {
    return json({ error: "no usable fields" }, 422);
  }

  await env.TELEMETRY.put(KEY, JSON.stringify(report), {
    // Don't keep a tombstone forever if the reporter disappears.
    expirationTtl: 60 * 60 * 24 * 30,
  });

  return new Response(null, {
    status: 204,
    headers: {
      "Cache-Control": "no-store",
      ...corsHeaders(env),
    },
  });
};

export const onRequestGet = async ({ env }: Context): Promise<Response> =>
  json({ error: "method not allowed" }, 405, corsHeaders(env));
