export default {
  async fetch(request, env) {
    const allowedOrigin = "https://green-frog-cfea.ravansaraoffice.workers.dev";
    const origin = request.headers.get("Origin");
    const headers = {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Methods": "POST, OPTIONS, GET",
      "Access-Control-Allow-Headers": "Content-Type",
      "Vary": "Origin",
      "Cache-Control": "no-store"
    };

    if (origin && origin !== allowedOrigin) {
      return new Response(JSON.stringify({ error: "Origin not allowed" }), { status: 403, headers });
    }
    if (origin === allowedOrigin) headers["Access-Control-Allow-Origin"] = allowedOrigin;

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers });
    }
    if (request.method === "GET") {
      return new Response(JSON.stringify({
        status: "Mana multi-agent experiment is ready",
        mode: "two-agent collaboration",
        deployed: false
      }), { headers });
    }
    if (request.method !== "POST") {
      return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers });
    }
    if (!env.AI) {
      return new Response(JSON.stringify({ error: "Cloudflare AI binding is missing" }), { status: 503, headers });
    }

    try {
      const body = await request.json();
      const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
      if (!prompt || prompt.length > 4000) {
        return new Response(JSON.stringify({ error: "متن باید بین ۱ تا ۴۰۰۰ نویسه باشد." }), { status: 400, headers });
      }

      const model = "@cf/google/gemma-4-26b-a4b-it";

      // Agent 2: independent reviewer. It does not access the internet or execute actions.
      const companionResult = await env.AI.run(model, {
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
      const manaResult = await env.AI.run(model, {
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
      console.error("Mana multi-agent experiment error:", String(error));
      return new Response(JSON.stringify({
        error: "در اجرای آزمایش همکاری مانا و همراهش مشکلی پیش آمد."
      }), { status: 500, headers });
    }
  }
};

// Harmless build trigger: no runtime behavior change.
