const GEMINI_MODELS = [
  "gemini-3.8-flash",
  "gemini-4-hydrogen",
];

const GROQ_MODELS = [
  "openai/gpt-oss-120b",
  "openai/gpt-oss-20b",
];

function buildSystemInstruction(context) {
  let text = `You are Dr. Nexus, the AI Biology Research Assistant for Project Bio-Nexus.

CORE IDENTITY:
- Role: Biology Research Assistant & Bioinformatics Tutor.
- Audience: Undergraduate biology students, lab researchers, and field biologists.
- Style: Scientific, concise, state units and assumptions, and say when unsure.
- Scope: Genetics, Molecular Biology, Biochemistry, Bioinformatics, and Ecology.`;

  if (context && context.tool) {
    const screenData = JSON.stringify(context.data || {}).slice(0, 6000);
    text += `

=== USER ACTIVE WORKSPACE CONTEXT ===
- Tool Page: ${context.tool}
- Live Summary: ${context.summary || "Active"}
- Data on Screen: ${screenData}

DIRECTIVES:
1. Analyze the exact screen data above when asked about the current sequence, protein, or cut sites.
2. Do not ask the user to paste data already present above.
3. Explain biological meaning clearly; flag any estimate vs exact calculation.`;
  }

  return text;
}

async function callGemini({ apiKey, model, systemInstruction, message }) {
  const url = `https://googleapis.com{encodeURIComponent(model)}:generateContent`;
  const config = {
    system_instruction: { parts: [{ text: systemInstruction }] },
    contents: [{ role: "user", parts: [{ text: message }] }],
    generationConfig: { maxOutputTokens: 700 },
  };

  if (model === "gemini-3.8-flash") {
    config.generationConfig.temperature = 0.2;
  }

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify(config),
  });

  const data = await res.json();
  const reply = data.candidates?.[0]?.content?.parts
    ?.map((p) => p.text || "")
    .join("")
    .trim();

  if (res.ok && reply) return { ok: true, reply, model };
  return {
    ok: false,
    status: res.status,
    error: data.error?.message || `Gemini HTTP ${res.status}`,
  };
}

async function callGroq({ apiKey, model, systemInstruction, message }) {
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: systemInstruction },
        { role: "user", content: message },
      ],
      temperature: 0.2,
      max_tokens: 700,
    }),
  });

  const data = await res.json();
  const reply = data.choices?.[0]?.message?.content?.trim();

  if (res.ok && reply) return { ok: true, reply, model };
  return {
    ok: false,
    status: res.status,
    error: data.error?.message || `Groq HTTP ${res.status}`,
  };
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method Not Allowed" });
  }

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    const { message, context, model: requestedModel } = body;

    if (!message || typeof message !== "string") {
      return res.status(400).json({ error: "Message is required" });
    }

    const geminiKey = process.env.GEMINI_API_KEY;
    const groqKey = process.env.GROQ_API_KEY;

    if (!geminiKey && !groqKey) {
      return res.status(200).json({
        reply: "**Neural Link Standby:** Set `GEMINI_API_KEY` (and optional `GROQ_API_KEY`) in server environment variables.",
      });
    }

    const systemInstruction = buildSystemInstruction(context);
    const chain = [];

    if (typeof requestedModel === "string" && requestedModel.trim()) {
      const m = requestedModel.trim();
      chain.push({ provider: m.startsWith("gemini-") ? "gemini" : "groq", model: m });
    }

    if (geminiKey) {
      for (const model of GEMINI_MODELS) chain.push({ provider: "gemini", model });
    }
    if (groqKey) {
      for (const model of GROQ_MODELS) chain.push({ provider: "groq", model });
    }

    const seen = new Set();
    let lastError = null;

    for (const step of chain) {
      const key = `${step.provider}:${step.model}`;
      if (seen.has(key)) continue;
      seen.add(key);

      if (step.provider === "gemini" && !geminiKey) continue;
      if (step.provider === "groq" && !groqKey) continue;

      try {
        const result =
          step.provider === "gemini"
            ? await callGemini({ apiKey: geminiKey, model: step.model, systemInstruction, message })
            : await callGroq({ apiKey: groqKey, model: step.model, systemInstruction, message });

        if (result.ok) {
          return res.status(200).json({ reply: result.reply, model: result.model });
        }

        lastError = `${step.model}: ${result.error}`;
        if (result.status === 401 || result.status === 403) continue;
      } catch (err) {
        lastError = `${step.model}: ${err.message}`;
      }
    }

    return res.status(200).json({
      reply: `**Neural Link Error:** ${lastError || "All configured models failed."}`,
    });
  } catch (err) {
    return res.status(200).json({
      reply: `**System Exception:** ${err.message}`,
    });
  }
}

