/* api/chat.js - Dr. Nexus Core powered by Gemini */

const GEMINI_MODELS = [
  "gemini-4-hydrogen",
  "gemini-3.5-flash-lite",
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
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const config = {
    system_instruction: { parts: [{ text: systemInstruction }] },
    contents: [{ role: "user", parts: [{ text: message }] }],
    generationConfig: { temperature: 0.2, maxOutputTokens: 700 },
  };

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

    const geminiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
    if (!geminiKey) {
      return res.status(200).json({
        reply: "**Neural Link Standby:** Set `GEMINI_API_KEY` in Vercel environment variables and redeploy.",
      });
    }

    const systemInstruction = buildSystemInstruction(context);
    const models = [];

    if (typeof requestedModel === "string" && requestedModel.trim().startsWith("gemini-")) {
      models.push(requestedModel.trim());
    }
    for (const model of GEMINI_MODELS) {
      if (!models.includes(model)) models.push(model);
    }

    const errors = [];

    for (const model of models) {
      try {
        const result = await callGemini({ apiKey: geminiKey, model, systemInstruction, message });
        if (result.ok) {
          return res.status(200).json({ reply: result.reply, model: result.model });
        }
        errors.push(`${model}: ${result.error}`);
      } catch (err) {
        errors.push(`${model}: ${err.message}`);
      }
    }

    return res.status(200).json({
      reply: `**Neural Link Error:** ${errors.join(" | ") || "Gemini request failed."}`,
    });
  } catch (err) {
    return res.status(200).json({
      reply: `**System Exception:** ${err.message}`,
    });
  }
}
