/**
 * Isolated Ditfa Live test proxy for steep-water-528c.
 * Keeps the API key in the Worker secret DITFA_API_KEY.
 * This is a diagnostic first pass; Ditfa's exact Live multipart schema
 * must be confirmed against the provider's current API documentation.
 * Build trigger: deploy this branch to the isolated test Worker only.
 * Trigger commit: 2026-12-21.
 * Second trigger after Cloudflare branch selection: 2026-12-21.
 */
const ALLOWED_ORIGIN = "https://ravansaraoffice-alt.github.io";

function cors(origin) {
  const allowed = origin === ALLOWED_ORIGIN ? origin : ALLOWED_ORIGIN;
  return {
    "Access-Control-Allow-Origin": allowed,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin"
  };
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const headers = cors(origin);

    if (origin && origin !== ALLOWED_ORIGIN) {
      return new Response("Forbidden", { status: 403 });
    }

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers });
    }

    const url = new URL(request.url);
    if (url.pathname !== "/live") {
      return new Response(JSON.stringify({ status: "Ditfa Live test proxy ready" }), {
        headers: { ...headers, "Content-Type": "application/json; charset=utf-8" }
      });
    }

    if (request.method !== "POST") {
      return new Response(JSON.stringify({ error: "Use POST /live" }), {
        status: 405,
        headers: { ...headers, "Content-Type": "application/json; charset=utf-8" }
      });
    }

    if (!env.DITFA_API_KEY) {
      return new Response(JSON.stringify({ error: "Missing Worker secret DITFA_API_KEY" }), {
        status: 500,
        headers: { ...headers, "Content-Type": "application/json; charset=utf-8" }
      });
    }

    let input;
    try {
      input = await request.json();
    } catch {
      return new Response(JSON.stringify({ error: "Request body must be JSON" }), {
        status: 400,
        headers: { ...headers, "Content-Type": "application/json; charset=utf-8" }
      });
    }

    const text = typeof input.text === "string" ? input.text.trim() : "";
    if (!text) {
      return new Response(JSON.stringify({ error: "Missing text" }), {
        status: 400,
        headers: { ...headers, "Content-Type": "application/json; charset=utf-8" }
      });
    }

    const form = new FormData();
    form.append("model", "ditfa/fa-live-v1");
    form.append("text", text);
    form.append("language", "fa");

    let upstream;
    try {
      upstream = await fetch("https://gateway.ditfa.com/v1/audio/live", {
        method: "POST",
        headers: { Authorization: "Bearer " + env.DITFA_API_KEY },
        body: form
      });
    } catch (error) {
      return new Response(JSON.stringify({ error: "Could not reach Ditfa gateway", detail: String(error) }), {
        status: 502,
        headers: { ...headers, "Content-Type": "application/json; charset=utf-8" }
      });
    }

    const responseHeaders = new Headers(headers);
    responseHeaders.set("Content-Type", upstream.headers.get("Content-Type") || "application/octet-stream");
    responseHeaders.set("Cache-Control", "no-store");
    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders
    });
  }
};