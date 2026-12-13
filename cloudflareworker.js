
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
        if (!env.ELEVENLABS_API_KEY) {
          return new Response(JSON.stringify({ ok: false, stage: "secret", error: "ELEVENLABS_API_KEY is missing" }), { status: 503, headers });
        }
        try {
          const testResponse = await fetch(
            "https://api.elevenlabs.io/v1/text-to-speech/lJPIq7Xs1yPxOPRpdkpA?output_format=mp3_44100_128",
            {
              method: "POST",
              headers: { "xi-api-key": env.ELEVENLABS_API_KEY, "Content-Type": "application/json" },
              body: JSON.stringify({ text: "سلام، من یار من هستم.", model_id: "eleven_v3", language_code: "fa" }),
              signal: AbortSignal.timeout(20000)
            }
          );
          if (!testResponse.ok) {
            const detail = (await testResponse.text()).slice(0, 500);
            return new Response(JSON.stringify({ ok: false, stage: "elevenlabs", status: testResponse.status, detail }), { status: 502, headers });
          }
          const audio = await testResponse.arrayBuffer();
          return new Response(JSON.stringify({ ok: audio.byteLength > 0, stage: "complete", status: testResponse.status, audio_bytes: audio.byteLength }), { headers });
        } catch (error) {
          return new Response(JSON.stringify({ ok: false, stage: "network_or_timeout", error: String(error) }), { status: 504, headers });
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

      const body = await request.json();

      if (body.action === "tts") {
        const text = body.text;
        if (typeof text !== "string" || !text.trim() || text.length > 4500) {
          return new Response(
            JSON.stringify({ error: "متن برای پخش صدا خالی است یا از ۴۵۰۰ نویسه بیشتر است." }),
            { status: 400, headers }
          );
        }
        if (!env.ELEVENLABS_API_KEY) {
          return new Response(
            JSON.stringify({ error: "کلید سرویس صدا در سرور تنظیم نشده است." }),
            { status: 503, headers }
          );
        }

        const voiceId = "lJPIq7Xs1yPxOPRpdkpA";
        const ttsController = new AbortController();
        let ttsTimeoutId;
        try {
          // A hard server-side deadline covers both the ElevenLabs request and MP3 download.
          const ttsOperation = (async () => {
            const ttsResponse = await fetch(
              `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}?output_format=mp3_44100_128`,
              {
                method: "POST",
                headers: {
                  "xi-api-key": env.ELEVENLABS_API_KEY,
                  "Content-Type": "application/json"
                },
                body: JSON.stringify({
                  text: text.trim(),
                  model_id: "eleven_v3",
                  language_code: "fa"
                }),
                signal: ttsController.signal
              }
            );

            if (!ttsResponse.ok) {
              const detail = await ttsResponse.text();
              console.error("ElevenLabs TTS error:", ttsResponse.status, detail);
              throw new Error(`ElevenLabs HTTP ${ttsResponse.status}: ${detail.slice(0, 300)}`);
            }

            const audioBytes = await ttsResponse.arrayBuffer();
            if (!audioBytes.byteLength) {
              throw new Error("ElevenLabs returned an empty audio file");
            }
            return { audioBytes, contentType: ttsResponse.headers.get("Content-Type") || "audio/mpeg" };
          })();

          const timeoutOperation = new Promise((_, reject) => {
            ttsTimeoutId = setTimeout(() => {
              ttsController.abort();
              reject(new Error("TTS_HARD_TIMEOUT_30000"));
            }, 30000);
          });

          const { audioBytes, contentType } = await Promise.race([ttsOperation, timeoutOperation]);
          clearTimeout(ttsTimeoutId);

          const audioHeaders = new Headers();
          audioHeaders.set("Content-Type", contentType);
          audioHeaders.set("Cache-Control", "no-store");
          audioHeaders.set("Access-Control-Allow-Origin", allowedOrigin);
          audioHeaders.set("Access-Control-Allow-Methods", "POST, OPTIONS, GET");
          audioHeaders.set("Access-Control-Allow-Headers", "Content-Type");
          audioHeaders.set("Vary", "Origin");
          audioHeaders.set("Content-Length", String(audioBytes.byteLength));
          return new Response(audioBytes, { status: 200, headers: audioHeaders });
        } catch (ttsError) {
          clearTimeout(ttsTimeoutId);
          const detail = String(ttsError && ttsError.message ? ttsError.message : ttsError).slice(0, 240);
          console.error("ElevenLabs TTS request or audio download failed:", detail);
          const isTimeout = detail.includes("TTS_HARD_TIMEOUT_30000") || (ttsController.signal.aborted);
          return new Response(
            JSON.stringify({
              error: isTimeout
                ? "سرویس صدا در ۳۰ ثانیه پاسخ کامل نداد؛ دوباره تلاش کن."
                : "خطای ارتباط با ElevenLabs: " + detail
            }),
            { status: isTimeout ? 504 : 502, headers }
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
