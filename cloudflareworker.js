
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
