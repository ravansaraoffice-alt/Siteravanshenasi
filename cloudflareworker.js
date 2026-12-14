
export default {
  async fetch(request, env) {
    const allowedOrigin = "https://ravansaraoffice-alt.github.io";
    const origin = request.headers.get("Origin");

    const headers = {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Methods": "POST, OPTIONS, GET",
      "Access-Control-Allow-Headers": "Content-Type",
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
      if (url.searchParams.get("test") === "tts") {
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
        try {
          const bytes = new Uint8Array(audioBuffer);
          let binary = "";
          const chunkSize = 0x8000;
          for (let i = 0; i < bytes.length; i += chunkSize) {
            binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
          }
          const audioBase64 = btoa(binary);
          const result = await env.AI.run("@cf/openai/whisper-large-v3-turbo", {
            audio: audioBase64,
            task: "transcribe",
            language: "fa",
            vad_filter: true,
            beam_size: 5,
            condition_on_previous_text: false,
            initial_prompt: "این فایل گفتگوی کوتاه روزمره با زبان فارسی معیار ایران است. فقط همان کلماتی را که واقعاً شنیده می‌شوند، به خط فارسی بنویس. حدس نزن و کلمه یا جمله اضافه نکن."
          });
          const transcript = typeof result.text === "string" ? result.text.trim() : "";
          if (!transcript) throw new Error("Empty transcription");
          const info = result.transcription_info || {};
          const segments = Array.isArray(result.segments) ? result.segments : [];
          const diagnostic = {
            detected_language: info.language || null,
            language_probability: typeof info.language_probability === "number" ? info.language_probability : null,
            audio_duration_seconds: typeof info.duration === "number" ? info.duration : null,
            duration_after_vad_seconds: typeof info.duration_after_vad === "number" ? info.duration_after_vad : null,
            word_count: typeof result.word_count === "number" ? result.word_count : null,
            segment_count: segments.length,
            average_log_probability: segments.length && typeof segments[0].avg_logprob === "number"
              ? segments.reduce((sum, item) => sum + (typeof item.avg_logprob === "number" ? item.avg_logprob : 0), 0) / segments.length
              : null,
            no_speech_probability: segments.length && typeof segments[0].no_speech_prob === "number"
              ? segments.reduce((sum, item) => sum + (typeof item.no_speech_prob === "number" ? item.no_speech_prob : 0), 0) / segments.length
              : null
          };
          return new Response(JSON.stringify({ text: transcript, diagnostic }), { headers });
        } catch (error) {
          console.error("Whisper transcription failed:", String(error));
          return new Response(JSON.stringify({ error: "تبدیل صدای شما به متن انجام نشد؛ دوباره امتحان کن." }), { status: 502, headers });
        }
      }

      const body = await request.json();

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
        const text = body.text;
        if (typeof text !== "string" || !text.trim() || text.length > 4500) {
          return new Response(
            JSON.stringify({ error: "متن برای پخش صدا خالی است یا از ۴۵۰۰ نویسه بیشتر است." }),
            { status: 400, headers }
          );
        }
        if (!env.CILLA_API_KEY) {
          return new Response(
            JSON.stringify({ error: "کلید سرویس Cilla در سرور تنظیم نشده است." }),
            { status: 503, headers }
          );
        }

        const controller = new AbortController();
        let timeoutId;
        try {
          const operation = (async () => {
            const response = await fetch("https://api.oncillaai.com/v1/audio/speech", {
              method: "POST",
              headers: {
                "x-api-key": env.CILLA_API_KEY,
                "Content-Type": "application/json",
                "Accept": "audio/mpeg"
              },
              body: JSON.stringify({
                model: "cilla-lite",
                input: text.trim(),
                voice: "mana",
                response_format: "mp3"
              }),
              signal: controller.signal
            });

            if (!response.ok) {
              const detail = (await response.text()).slice(0, 400);
              console.error("Cilla TTS error:", response.status, detail);
              throw new Error("Cilla HTTP " + response.status + ": " + detail);
            }

            const audioBytes = await response.arrayBuffer();
            if (!audioBytes.byteLength) throw new Error("Cilla returned an empty audio file");
            return { audioBytes, contentType: response.headers.get("Content-Type") || "audio/mpeg" };
          })();

          const timeout = new Promise((_, reject) => {
            timeoutId = setTimeout(() => {
              controller.abort();
              reject(new Error("CILLA_TTS_TIMEOUT"));
            }, 75000);
          });

          const { audioBytes, contentType } = await Promise.race([operation, timeout]);
          clearTimeout(timeoutId);
          const audioHeaders = new Headers(headers);
          audioHeaders.set("Content-Type", contentType);
          audioHeaders.set("Cache-Control", "no-store");
          audioHeaders.set("Content-Length", String(audioBytes.byteLength));
          return new Response(audioBytes, { status: 200, headers: audioHeaders });
        } catch (ttsError) {
          clearTimeout(timeoutId);
          const detail = String(ttsError && ttsError.message ? ttsError.message : ttsError).slice(0, 300);
          const timedOut = detail.includes("CILLA_TTS_TIMEOUT") || controller.signal.aborted;
          console.error("Cilla TTS failed:", detail);
          return new Response(
            JSON.stringify({
              error: timedOut
                ? "سرویس صدای مانا در ۴۵ ثانیه پاسخ نداد؛ دوباره تلاش کن."
                : "خطای ارتباط با Cilla: " + detail
            }),
            { status: timedOut ? 504 : 502, headers }
          );
        }
      }

      const prompt = body.prompt;

      if (typeof prompt !== "string" || !prompt.trim()) {
        return new Response(
          JSON.stringify({ error: "پیام خالی است." }),
          { status: 400, headers }
        );
      }

      if (prompt.length > 4000) {
        return new Response(
          JSON.stringify({ error: "پیام بیش از حد طولانی است." }),
          { status: 400, headers }
        );
      }

      const result = await env.AI.run(
        "@cf/google/gemma-4-26b-a4b-it",
        {
          messages: [
            {
              role: "system",
              content: "تو یار من هستی؛ یک دستیار هوشمند، دقیق و مهربان. همیشه به زبان فارسی روان و ساده پاسخ بده."
            },
            {
              role: "user",
              content: prompt.trim()
            }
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
