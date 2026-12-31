export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin");
    const requestOrigin = new URL(request.url).origin;

    // Private access gate for the isolated multi-agent test endpoint.
    const hasPretestAccess = (req) => {
      const expected = env.MANA_PRETEST_TOKEN;
      const supplied = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
      if (typeof expected !== "string" || expected.length < 20 || !supplied) return false;
      const a = new TextEncoder().encode(expected);
      const b = new TextEncoder().encode(supplied);
      if (a.length !== b.length) return false;
      let diff = 0;
      for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
      return diff === 0;
    };

    // Intentional global cap for the whole private pretest, not a per-user quota.
    // Fail closed if the binding is missing or unavailable.
    const checkPretestRateLimit = async () => {
      if (!env.MANA_PRETEST_LIMITER || typeof env.MANA_PRETEST_LIMITER.limit !== "function") {
        return { ok: false, status: 503, error: "Pretest rate limiter is not configured" };
      }
      try {
        const { success } = await env.MANA_PRETEST_LIMITER.limit({ key: "mana-private-pretest" });
        return success
          ? { ok: true }
          : { ok: false, status: 429, error: "Pretest rate limit exceeded; try again later" };
      } catch {
        return { ok: false, status: 503, error: "Pretest rate limiter is unavailable" };
      }
    };
    const headers = {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": requestOrigin,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Vary": "Origin",
      "Cache-Control": "no-store"
    };

    // Require the exact Worker origin for browser preflight and all POST requests.
    // Missing Origin is rejected too; the private UI uses same-origin browser requests.
    if ((request.method === "OPTIONS" || request.method === "POST") && origin !== requestOrigin) {
      return new Response(JSON.stringify({ error: "Origin not allowed" }), { status: 403, headers });
    }

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers });
    }
    if (request.method === "GET") {
      const url = new URL(request.url);
      if (url.pathname === "/health") {
        return new Response(JSON.stringify({
          status: "Mana multi-agent experiment is ready",
          mode: "two-agent collaboration",
          deployed: false
        }), { headers });
      }
      if (!env.ASSETS || typeof env.ASSETS.fetch !== "function") {
        return new Response("Static assets binding is not configured", { status: 503 });
      }
      return env.ASSETS.fetch(request);
    }
    if (request.method !== "POST") {
      return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers });
    }
    // Only the same-origin root endpoint may trigger model execution.
    if (new URL(request.url).pathname !== "/") {
      return new Response(JSON.stringify({ error: "Not found" }), { status: 404, headers });
    }
    if (!hasPretestAccess(request)) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers });
    }
    // A credential-only dry run: confirms the supplied Secret without rate-limit or AI usage.
    // It deliberately returns no information about the Secret value or its configuration state.
    const pretestCheck = await request.clone().json().catch(() => null);
    if (pretestCheck && pretestCheck.pretestCheck === true) {
      return new Response(JSON.stringify({
        authorized: true,
        ai_called: false,
        rate_limiter_used: false
      }), { headers });
    }
    const rate = await checkPretestRateLimit();
    if (!rate.ok) {
      return new Response(JSON.stringify({ error: rate.error }), { status: rate.status, headers });
    }
    if (!env.AI) {
      return new Response(JSON.stringify({ error: "Cloudflare AI binding is missing" }), { status: 503, headers });
    }

    try {
      // Enforce a hard byte limit before JSON parsing; the UI's character limit is not sufficient.
      const MAX_BODY_BYTES = 24 * 1024;
      const contentLength = Number(request.headers.get("Content-Length") || 0);
      if (contentLength > MAX_BODY_BYTES) {
        return new Response(JSON.stringify({ error: "حجم درخواست بیش از حد مجاز است." }), { status: 413, headers });
      }
      if (!request.body) {
        return new Response(JSON.stringify({ error: "درخواست خالی یا نامعتبر است." }), { status: 400, headers });
      }
      const reader = request.body.getReader();
      const chunks = [];
      let totalBytes = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > MAX_BODY_BYTES) {
          await reader.cancel();
          return new Response(JSON.stringify({ error: "حجم درخواست بیش از حد مجاز است." }), { status: 413, headers });
        }
        chunks.push(value);
      }
      const bodyBytes = new Uint8Array(totalBytes);
      let offset = 0;
      for (const chunk of chunks) {
        bodyBytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
      let body;
      try {
        body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bodyBytes));
      } catch {
        return new Response(JSON.stringify({ error: "ساختار درخواست معتبر نیست." }), { status: 400, headers });
      }
      const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
      if (!prompt || prompt.length > 4000) {
        return new Response(JSON.stringify({ error: "متن باید بین ۱ تا ۴۰۰۰ نویسه باشد." }), { status: 400, headers });
      }

      const companionModel = "@cf/zai-org/glm-4.7-flash";
      const manaModel = "@cf/google/gemma-4-26b-a4b-it";

      // Agent 2: independent reviewer. It does not access the internet or execute actions.
      const companionResult = await env.AI.run(companionModel, {
        messages: [
          {
            role: "system",
            content: "تو «همراه مانا» هستی؛ یک عامل هوش مصنوعی مستقل برای بررسی و تحلیل. فارسی طبیعی بنویس. صرفاً با مانا موافقت نکن؛ فرض‌های نادرست، ابهام‌ها، خطرها و راه‌حل‌های جایگزین را محترمانه مشخص کن. اگر مطمئن نیستی صریح بگو. وانمود نکن احساس یا تجربه انسانی داری. فقط همین پیام کاربر را تحلیل کن؛ حافظه پایدار، دسترسی اینترنتی و اجازه اجرای اقدام بیرونی نداری. پاسخ را کوتاه و کاربردی نگه دار."
          },
          { role: "user", content: prompt }
        ],
        max_tokens: 350,
        chat_template_kwargs: { enable_thinking: false }
      });

      const companionAnalysis =
        (typeof companionResult.response === "string" && companionResult.response.trim()) ||
        (typeof companionResult.choices?.[0]?.message?.content === "string" && companionResult.choices[0].message.content.trim()) ||
        "تحلیل مستقلی دریافت نشد.";

      // Mana reviews the independent analysis and writes the user-facing answer.
      const manaResult = await env.AI.run(manaModel, {
        messages: [
          {
            role: "system",
            content: "تو مانا، دستیار فارسی‌زبان یار من هستی؛ مهربان، دقیق، مستقل و صادق. تحلیل همراهت را نقادانه بررسی کن؛ لازم نیست با او موافقت کنی. پاسخ نهایی را طبیعی، روشن و متناسب با نیاز کاربر بنویس. اگر اختلاف‌نظر یا عدم‌قطعیت مهمی وجود دارد، شفاف بیان کن. وانمود نکن انسان هستی یا احساس انسانی واقعی داری."
          },
          {
            role: "user",
            content: "پیام کاربر:\n" + prompt + "\n\nتحلیل مستقل همراه مانا:\n" + companionAnalysis + "\n\nبا بررسی انتقادی این تحلیل، پاسخ نهایی خودت را به کاربر بده."
          }
        ],
        max_tokens: 700,
        chat_template_kwargs: { enable_thinking: false }
      });

      const manaReply =
        (typeof manaResult.response === "string" && manaResult.response.trim()) ||
        (typeof manaResult.choices?.[0]?.message?.content === "string" && manaResult.choices[0].message.content.trim()) ||
        "پاسخ نهایی مانا دریافت نشد.";

      return new Response(JSON.stringify({
        reply: manaReply,
        collaboration: {
          companion: "همراه مانا",
          companionAnalysis,
          method: "independent_review_then_mana_response"
        }
      }), { headers });
    } catch (error) {
      // Do not log exception messages, request content, model output, or credentials.
      console.error("Mana multi-agent experiment failed.");
      return new Response(JSON.stringify({
        error: "در اجرای آزمایش همکاری مانا و همراهش مشکلی پیش آمد."
      }), { status: 500, headers });
    }
  }
};

// Harmless build trigger: no runtime behavior change.
