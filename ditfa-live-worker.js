/**
 * Isolated Ditfa Live test proxy for steep-water-528c.
 * Keeps the API key in the Worker secret DITFA_API_KEY.
 * The upstream timeout is 120 seconds and remains active until the response stream finishes.
 */
const ALLOWED_ORIGIN = "https://ravansaraoffice-alt.github.io";
const UPSTREAM_URL = "https://gateway.ditfa.com/v1/audio/live";
const UPSTREAM_TIMEOUT_MS = 120000;

function cors(origin) {
  return {
    "Access-Control-Allow-Origin": origin === ALLOWED_ORIGIN ? origin : ALLOWED_ORIGIN,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin"
  };
}

function jsonResponse(payload, status, headers) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...headers,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const headers = cors(origin);

    if (origin && origin !== ALLOWED_ORIGIN) {
      return jsonResponse({ error: "Origin not allowed" }, 403, headers);
    }

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers });
    }

    const url = new URL(request.url);
    if (url.pathname !== "/live") {
      return jsonResponse({ status: "Ditfa Live test proxy ready" }, 200, headers);
    }

    if (request.method !== "POST") {
      return jsonResponse({ error: "Use POST /live" }, 405, headers);
    }

    if (!env.DITFA_API_KEY) {
      return jsonResponse({ error: "Missing Worker secret DITFA_API_KEY" }, 500, headers);
    }

    let input;
    try {
      input = await request.json();
    } catch {
      return jsonResponse({ error: "Request body must be valid JSON" }, 400, headers);
    }

    const text = typeof input.text === "string" ? input.text.trim() : "";
    if (!text) {
      return jsonResponse({ error: "Missing text" }, 400, headers);
    }

    const form = new FormData();
    form.append("model", "ditfa/fa-live-v1");
    form.append("text", text);
    form.append("language", "fa");

    if (Array.isArray(input.history) && input.history.length) {
      form.append("history", JSON.stringify(input.history));
    }

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort("Upstream timeout");
    }, UPSTREAM_TIMEOUT_MS);

    let upstream;
    try {
      upstream = await fetch(UPSTREAM_URL, {
        method: "POST",
        headers: {
          Authorization: "Bearer " + env.DITFA_API_KEY,
          Accept: "application/x-ndjson, application/json, text/event-stream, */*"
        },
        body: form,
        signal: controller.signal
      });
    } catch (error) {
      clearTimeout(timer);
      return jsonResponse({
        error: timedOut ? "Ditfa gateway timed out before response" : "Could not reach Ditfa gateway",
        detail: String(error)
      }, timedOut ? 504 : 502, headers);
    }

    if (!upstream.ok) {
      clearTimeout(timer);
      const errorText = await upstream.text().catch(() => "");
      return new Response(errorText || JSON.stringify({ error: "Upstream error " + upstream.status }), {
        status: upstream.status,
        headers: {
          ...headers,
          "Content-Type": upstream.headers.get("Content-Type") || "application/json; charset=utf-8",
          "Cache-Control": "no-store"
        }
      });
    }

    if (!upstream.body) {
      clearTimeout(timer);
      return jsonResponse({ error: "Ditfa returned an empty response stream" }, 502, headers);
    }

    const reader = upstream.body.getReader();
    const stream = new ReadableStream({
      async pull(target) {
        try {
          const { value, done } = await reader.read();
          if (done) {
            clearTimeout(timer);
            target.close();
            return;
          }
          target.enqueue(value);
        } catch (error) {
          clearTimeout(timer);
          const detail = timedOut
            ? "Ditfa stream timed out after 120 seconds"
            : "Ditfa stream interrupted: " + String(error);
          console.error("[Ditfa Live diagnostic]", detail);
          try {
            target.enqueue(new TextEncoder().encode(
              JSON.stringify({
                type: "error",
                error: {
                  stage: "upstream_stream",
                  message: detail
                }
              }) + "\n"
            ));
            target.close();
          } catch {
            target.error(error);
          }
        }
      },
      async cancel(reason) {
        clearTimeout(timer);
        try {
          await reader.cancel(reason);
        } catch {}
        controller.abort("Client cancelled stream");
      }
    });

    const responseHeaders = new Headers(headers);
    responseHeaders.set(
      "Content-Type",
      upstream.headers.get("Content-Type") || "application/x-ndjson; charset=utf-8"
    );
    responseHeaders.set("Cache-Control", "no-store");
    responseHeaders.set("X-Accel-Buffering", "no");

    return new Response(stream, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders
    });
  }
};
