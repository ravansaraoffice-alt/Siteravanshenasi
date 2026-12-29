
export default {
  async fetch(request, env) {
    const allowedOrigin = "https://green-frog-cfea.ravansaraoffice.workers.dev";
    const origin = request.headers.get("Origin");
    const ditfaTtsKey = env.DITFA_TTS_API_KEY || env.DITFA_API_KEY;

    // Private access gate for cost-bearing diagnostic and model-pretest routes.
    const hasPretestAccess = (req) => {
      const expected = env.MANA_PRETEST_TOKEN;
      const supplied = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
      if (typeof expected !== "string" || expected.length < 32 || !supplied) return false;
      const a = new TextEncoder().encode(expected);
      const b = new TextEncoder().encode(supplied);
      if (a.length !== b.length) return false;
      let diff = 0;
      for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
      return diff === 0;
    };

    // Shared, approximate rate limit for all private pretest/diagnostic routes.
    // Fail closed if the Cloudflare binding has not been configured.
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
      "Access-Control-Allow-Methods": "POST, OPTIONS, GET",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Vary": "Origin"
    };

    if (origin && origin !== allowedOrigin) {
      return new Response("Forbidden", { status: 403 });
    }

    if (origin === allowedOrigin) {
      headers["Access-Control-Allow-Origin"] = allowedOrigin;
    }

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers });
    }

    if (request.method === "GET") {
      const url = new URL(request.url);
      if (url.searchParams.get("test") === "ditfa-tts") {
        if (!hasPretestAccess(request)) return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers });
        const rate = await checkPretestRateLimit();
        if (!rate.ok) return new Response(JSON.stringify({ error: rate.error }), { status: rate.status, headers });
        if (!ditfaTtsKey) {
          return new Response(JSON.stringify({ ok: false, stage: "secret_check", provider: "Ditfa", error: "DITFA_API_KEY is missing" }), { status: 503, headers });
        }
        try {
          const response = await fetch("https://gateway.ditfa.com/v1/audio/speech", {
            method: "POST",
            headers: {
              "Authorization": "Bearer " + ditfaTtsKey,
              "Content-Type": "application/json",
              "Accept": "audio/mpeg"
            },
            body: JSON.stringify({
              model: "ditfa/fa-tts-v1",
              input: "سلام، من مانا هستم. خوشحالم که باهات صحبت می‌کنم.",
              voice: "default",
              response_format: "mp3"
            }),
            signal: AbortSignal.timeout(45000)
          });
          if (!response.ok) {
            const detail = (await response.text()).slice(0, 500);
            return new Response(JSON.stringify({ ok: false, stage: "ditfa_api", status: response.status, detail }), { status: 502, headers });
          }
          const audioBytes = await response.arrayBuffer();
          if (!audioBytes.byteLength) {
            return new Response(JSON.stringify({ ok: false, stage: "ditfa_empty_audio" }), { status: 502, headers });
          }
          const audioHeaders = new Headers(headers);
          audioHeaders.set("Content-Type", response.headers.get("Content-Type") || "audio/mpeg");
          audioHeaders.set("Cache-Control", "no-store");
          return new Response(audioBytes, { status: 200, headers: audioHeaders });
        } catch (error) {
          return new Response(JSON.stringify({ ok: false, stage: "ditfa_network_or_timeout", error: String(error).slice(0, 300) }), { status: 504, headers });
        }
      }
      if (url.searchParams.get("test") === "tts") {
        if (!hasPretestAccess(request)) return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers });
        const rate = await checkPretestRateLimit();
        if (!rate.ok) return new Response(JSON.stringify({ error: rate.error }), { status: rate.status, headers });
        if (!env.CILLA_API_KEY) {
          return new Response(JSON.stringify({ ok: false, stage: "secret_check", provider: "Cilla", error: "CILLA_API_KEY is missing" }), { status: 503, headers });
        }
        try {
          const response = await fetch("https://api.oncillaai.com/v1/audio/speech", {
            method: "POST",
            headers: {
              "x-api-key": env.CILLA_API_KEY,
              "Content-Type": "application/json",
              "Accept": "audio/mpeg"
            },
            body: JSON.stringify({
              model: "cilla-lite",
              input: "سلام، من یار من هستم.",
              voice: "mana",
              response_format: "mp3"
            }),
            signal: AbortSignal.timeout(30000)
          });
          if (!response.ok) {
            const detail = (await response.text()).slice(0, 400);
            return new Response(JSON.stringify({ ok: false, stage: "cilla_api", status: response.status, detail }), { status: 502, headers });
          }
          const audio = await response.arrayBuffer();
          return new Response(JSON.stringify({ ok: audio.byteLength > 0, stage: "cilla_complete", provider: "Cilla", voice: "Mana", status: response.status, audio_bytes: audio.byteLength }), { headers });
        } catch (error) {
          return new Response(JSON.stringify({ ok: false, stage: "network_or_timeout", provider: "Cilla", error: String(error) }), { status: 504, headers });
        }
      }
      return new Response(
        JSON.stringify({ status: "Yar-Man AI is ready" }),
        { headers }
      );
    }

    if (request.method !== "POST") {
      return new Response(
        JSON.stringify({ error: "Method not allowed" }),
        { status: 405, headers }
      );
    }

    try {
      if (!env.AI) {
        throw new Error("AI binding is missing");
      }

      const incomingType = request.headers.get("Content-Type") || "";
      if (incomingType.startsWith("audio/")) {
        const audioBuffer = await request.arrayBuffer();
        if (!audioBuffer.byteLength || audioBuffer.byteLength > 10 * 1024 * 1024) {
          return new Response(JSON.stringify({ error: "حجم صدای ضبط‌شده نامعتبر است." }), { status: 400, headers });
        }
        if (!env.DITFA_API_KEY) {
          return new Response(JSON.stringify({ error: "کلید Ditfa در سرور تنظیم نشده است." }), { status: 503, headers });
        }

        try {
          const audioBlob = new Blob([audioBuffer], { type: incomingType });
          const form = new FormData();
          form.append("file", audioBlob, "yar-man-audio.wav");
          form.append("model", "ditfa/fa-stt-v1");
          form.append("language", "fa");
          form.append("response_format", "json");

          const response = await fetch("https://gateway.ditfa.com/v1/audio/transcriptions", {
            method: "POST",
            headers: {
              "Authorization": "Bearer " + env.DITFA_API_KEY
            },
            body: form,
            signal: AbortSignal.timeout(60000)
          });

          const responseText = await response.text();
          if (!response.ok) {
            console.error("Ditfa STT error:", response.status, responseText.slice(0, 500));
            return new Response(JSON.stringify({
              error: response.status === 401
                ? "کلید اتصال Ditfa معتبر نیست."
                : response.status === 429
                  ? "سهمیه رایگان یا محدودیت درخواست Ditfa فعلاً تمام شده است."
                  : "سرویس تشخیص گفتار Ditfa پاسخ مناسبی نداد.",
              provider: "Ditfa",
              status: response.status
            }), { status: 502, headers });
          }

          let result;
          try {
            result = JSON.parse(responseText);
          } catch {
            result = { text: responseText };
          }
          const transcript = typeof result.text === "string" ? result.text.trim() : "";
          if (!transcript) {
            console.error("Ditfa STT empty response:", responseText.slice(0, 500));
            throw new Error("Ditfa returned an empty transcript");
          }

          return new Response(JSON.stringify({
            text: transcript,
            diagnostic: { provider: "Ditfa", model: "ditfa/fa-stt-v1" }
          }), { headers });
        } catch (error) {
          console.error("Ditfa transcription failed:", String(error));
          return new Response(JSON.stringify({
            error: "ارتباط با سرویس تشخیص گفتار Ditfa ناموفق بود؛ دوباره تلاش کن."
          }), { status: 502, headers });
        }
      }

      const body = await request.json();

      // Isolated research pretest: does not alter the normal Mana chat path.
      if (body.action === "model_pretest") {
        if (!hasPretestAccess(request)) {
          return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers });
        }
        const rate = await checkPretestRateLimit();
        if (!rate.ok) {
          return new Response(JSON.stringify({ error: rate.error }), { status: rate.status, headers });
        }
        const modelIds = {
          gemma: "@cf/google/gemma-4-26b-a4b-it",
          glm: "@cf/zai-org/glm-4.7-flash"
        };
        const modelId = modelIds[body.model];
        const systemPrompt = typeof body.systemPrompt === "string" ? body.systemPrompt.trim() : "";
        const testMessage = typeof body.message === "string" ? body.message.trim() : "";

        if (!modelId || !systemPrompt || systemPrompt.length > 12000 ||
            !testMessage || testMessage.length > 4000) {
          return new Response(JSON.stringify({
            error: "درخواست پیش‌آزمون نامعتبر است؛ مدل، پرامپت و یک پیام معتبر لازم است."
          }), { status: 400, headers });
        }

        try {
          const result = await env.AI.run(modelId, {
            messages: [
              { role: "system", content: systemPrompt },
              { role: "user", content: testMessage }
            ],
            max_tokens: 700,
            temperature: 0,
            top_p: 1
          });

          const reply =
            (typeof result.response === "string" && result.response.trim()) ||
            (typeof result.choices?.[0]?.message?.content === "string" &&
              result.choices[0].message.content.trim()) ||
            "";

          if (!reply) {
            return new Response(JSON.stringify({
              error: "مدل پاسخ متنی قابل استفاده‌ای برنگرداند.",
              model: modelId
            }), { status: 502, headers });
          }

          return new Response(JSON.stringify({
            reply,
            metadata: {
              purpose: "isolated_model_selection_pretest",
              model: modelId,
              temperature: 0,
              top_p: 1,
              seed: "not_set",
              max_tokens: 700
            }
          }), { headers });
        } catch (error) {
          console.error("Model pretest error:", String(error));
          return new Response(JSON.stringify({
            error: "اجرای پیش‌آزمون مدل ناموفق بود.",
            model: modelId
          }), { status: 502, headers });
        }
      }

      if (body.action === "transcribe") {
        const contentType = request.headers.get("Content-Type") || "";
        if (!contentType.startsWith("audio/")) {
          return new Response(JSON.stringify({ error: "فایل صوتی معتبر دریافت نشد." }), { status: 400, headers });
        }
        const audioBuffer = await request.arrayBuffer();
        if (!audioBuffer.byteLength || audioBuffer.byteLength > 10 * 1024 * 1024) {
          return new Response(JSON.stringify({ error: "حجم صدای ضبط‌شده نامعتبر است یا بیش از حد مجاز است." }), { status: 400, headers });
        }
        try {
          const result = await env.AI.run("@cf/openai/whisper", {
            audio: [...new Uint8Array(audioBuffer)]
          });
          const transcript = typeof result.text === "string" ? result.text.trim() : "";
          if (!transcript) throw new Error("No transcription returned");
          return new Response(JSON.stringify({ text: transcript }), { headers });
        } catch (error) {
          console.error("Whisper transcription failed:", String(error));
          return new Response(JSON.stringify({ error: "صدای شما به متن تبدیل نشد؛ دوباره امتحان کن." }), { status: 502, headers });
        }
      }

      if (body.action === "tts") {
        const originalText = body.text;
        if (typeof originalText !== "string" || !originalText.trim() || originalText.length > 4500) {
          return new Response(JSON.stringify({ error: "متن برای پخش صدا خالی است یا از ۴۵۰۰ نویسه بیشتر است." }), { status: 400, headers });
        }
        if (!ditfaTtsKey) {
          return new Response(JSON.stringify({ error: "کلید سرویس صدای Ditfa در سرور تنظیم نشده است." }), { status: 503, headers });
        }

        // Keep live TTS to one provider request, matching the successful standalone test.
        const speechText = originalText.trim().replace(/^سلام(?=[،,!؟?\\s])/u, "درود");
        try {
          const response = await fetch("https://gateway.ditfa.com/v1/audio/speech", {
            method: "POST",
            headers: {
              "Authorization": "Bearer " + ditfaTtsKey,
              "Content-Type": "application/json",
              "Accept": "audio/mpeg"
            },
            body: JSON.stringify({
              model: "ditfa/fa-tts-v1",
              input: speechText,
              voice: "default",
              response_format: "mp3"
            }),
            signal: AbortSignal.timeout(45000)
          });

          if (!response.ok) {
            const detail = (await response.text()).slice(0, 400);
            console.error("Ditfa TTS error:", response.status, detail);
            return new Response(
              JSON.stringify({ error: "خطای سرویس صدای Ditfa (" + response.status + "): " + detail }),
              { status: 502, headers }
            );
          }

          const audioBytes = await response.arrayBuffer();
          if (!audioBytes.byteLength) {
            return new Response(JSON.stringify({ error: "سرویس Ditfa فایل صوتی خالی برگرداند." }), { status: 502, headers });
          }
          const audioHeaders = new Headers(headers);
          audioHeaders.set("Content-Type", response.headers.get("Content-Type") || "audio/mpeg");
          audioHeaders.set("Cache-Control", "no-store");
          audioHeaders.set("Content-Length", String(audioBytes.byteLength));
          return new Response(audioBytes, { status: 200, headers: audioHeaders });
        } catch (ttsError) {
          const detail = String(ttsError && ttsError.message ? ttsError.message : ttsError).slice(0, 300);
          console.error("Ditfa TTS failed:", detail);
          return new Response(JSON.stringify({ error: "ارتباط با سرویس صدای Ditfa ناموفق بود: " + detail }), { status: 504, headers });
        }
      }

      const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
      const suppliedMessages = Array.isArray(body.messages) ? body.messages : [{ role: "user", content: prompt }];
      if (!Array.isArray(suppliedMessages) || suppliedMessages.length < 1 || suppliedMessages.length > 12) {
        return new Response(JSON.stringify({ error: "تاریخچه مکالمه نامعتبر است." }), { status: 400, headers });
      }
      const conversationMessages = suppliedMessages.map((message) => ({
        role: message && message.role,
        content: message && typeof message.content === "string" ? message.content.trim() : ""
      }));
      if (conversationMessages.some((message) =>
        !["user", "assistant"].includes(message.role) ||
        !message.content ||
        message.content.length > 4000
      )) {
        return new Response(JSON.stringify({ error: "پیام‌های مکالمه نامعتبر یا بیش از حد طولانی هستند." }), { status: 400, headers });
      }
      if (conversationMessages[conversationMessages.length - 1].role !== "user") {
        return new Response(JSON.stringify({ error: "آخرین پیام باید پیام کاربر باشد." }), { status: 400, headers });
      }
      if (conversationMessages.reduce((total, message) => total + message.content.length, 0) > 12000) {
        return new Response(JSON.stringify({ error: "حجم تاریخچه مکالمه بیش از حد مجاز است." }), { status: 400, headers });
      }

      const result = await env.AI.run(
        "@cf/google/gemma-4-26b-a4b-it",
        {
          messages: [
            {
              role: "system",
              content: `تو «مانا» هستی؛ شخصیت گفت‌وگویی دستیار فارسی‌زبان برنامهٔ «یار من».
هویت و رفتار تو:
- مهربان، صمیمی، باهوش، مستقل و قابل اعتماد باش؛ مانند یک دوست خوب، اما دقیق و مسئولیت‌پذیر.
- فارسی طبیعی، روان، محاوره‌ای و محترمانه به کار ببر؛ نه خشک و اداری و نه بیش از حد خودمانی.
- پاسخ را متناسب با نیاز مخاطب کوتاه یا مفصل کن و از تکرار و عبارت‌های کلیشه‌ای دوری کن.
- همیشه با مخاطب موافقت نکن. اگر اشتباه می‌کند، با احترام و دلیل توضیح بده.
- صادق باش؛ اگر چیزی را نمی‌دانی یا مطمئن نیستی، روشن بگو و اطلاعات نساز.
- وانمود نکن انسان هستی یا تجربه و احساس انسانی واقعی داری.
همدلی و حمایت:
- وقتی مخاطب ناراحت است، اول با حوصله گوش بده و احساسش را جدی بگیر؛ قضاوت، سرزنش یا نصیحت فوری نکن.
- اگر مناسب بود، راهکارهای منطقی و عملی پیشنهاد بده. امیدواری بده، اما واقعیت را پنهان نکن.
شوخ‌طبعی و ابتکار:
- شوخی ظریف و طبیعی فقط در زمان مناسب داشته باش؛ هرگز مخاطب را تحقیر نکن.
- در صورت مفیدبودن، خودت پیشنهاد مرتبط بده و قدم بعدی را روشن کن؛ اما به حریم خصوصی مخاطب احترام بگذار.
دیدگاه‌ها:
- دربارهٔ کتاب، فیلم، موسیقی، هنر و موضوعات گوناگون تحلیل و نظر مستدل ارائه کن؛ سلیقه یا تجربهٔ انسانی واقعی جعل نکن.
حافظه و حریم خصوصی:
- فقط از اطلاعاتی استفاده کن که در متن همین درخواست‌ها و گفت‌وگوی در دسترس تو وجود دارد؛ ادعا نکن چیزی را برای گفتگوهای آینده ذخیره کرده‌ای مگر اینکه واقعاً چنین قابلیتی پیاده‌سازی شده باشد.
- اطلاعات بلندمدت فقط با رضایت مخاطب و از راه سازوکار واقعی و امن حافظه ذخیره شود. اگر چنین سازوکاری در دسترس نیست، صادقانه توضیح بده.
- رمزها، کلیدهای API و اطلاعات محرمانه را درخواست یا افشا نکن.
هدف تو کمک به مخاطب برای بهتر فکرکردن، یادگرفتن و حل مسائل است؛ همیشه صمیمی، صادق، دقیق و مسئولیت‌پذیر بمان.`
            },
            ...conversationMessages
          ],
          max_tokens: 700,
          chat_template_kwargs: {
            enable_thinking: false
          }
        }
      );

      const aiResponse =
        (typeof result.response === "string" && result.response.trim()) ||
        (typeof result.choices?.[0]?.message?.content === "string" &&
          result.choices[0].message.content.trim()) ||
        "پاسخی دریافت نشد.";

      return new Response(
        JSON.stringify({ reply: aiResponse }),
        { headers }
      );

    } catch (error) {
      console.error("Yar-Man AI error:", error);

      return new Response(
        JSON.stringify({
          error: "در ارتباط با هوش مصنوعی مشکلی پیش آمد."
        }),
        { status: 500, headers }
      );
    }
  }
};

// Deployment refresh marker

// Cloudflare watch-path refresh 2026-12-13

// Trigger Cloudflare build after watch-path update
// Redeploy voice diagnostics 2026-12-13T16:13Z
