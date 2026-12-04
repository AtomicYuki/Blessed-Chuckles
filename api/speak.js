// Chuckles voice: natural, calm speech using Google Gemini text to speech.
// Uses the same GEMINI_API_KEY the chat already uses. If it fails, the page falls back to the browser voice.
const MODELS = [process.env.GEMINI_TTS_MODEL, "gemini-2.5-flash-preview-tts", "gemini-2.5-pro-preview-tts"].filter(Boolean);
const VOICES = { f: "Sulafat", m: "Charon" };

function wav(pcm, rate) {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVE", 8); h.write("fmt ", 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write("data", 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

const hits = new Map();
function limited(ip) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  arr.push(now);
  hits.set(ip, arr);
  return arr.length > 150;
}

async function tts(model, text, voice) {
  const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent", {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
    body: JSON.stringify({
      contents: [{ parts: [{ text: "Say this in a calm, soft, slow, warm and comforting voice, like a kind friend sitting beside someone: " + text }] }],
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
      },
    }),
  });
  if (!r.ok) throw new Error(model + " " + r.status + " " + (await r.text()).slice(0, 120));
  const d = await r.json();
  const part = d.candidates && d.candidates[0] && d.candidates[0].content && d.candidates[0].content.parts && d.candidates[0].content.parts[0];
  const b64 = part && part.inlineData && part.inlineData.data;
  if (!b64) throw new Error(model + " no audio");
  return wav(Buffer.from(b64, "base64"), 24000);
}

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const ip = String(req.headers["x-forwarded-for"] || "x").split(",")[0].trim();
  if (limited(ip)) return res.status(429).json({ error: "Slow down" });
  if (!process.env.GEMINI_API_KEY) return res.status(500).json({ error: "No key" });
  let b = req.body;
  if (typeof b === "string") { try { b = JSON.parse(b); } catch (e) { b = {}; } }
  b = b || {};
  const text = String(b.text || "")
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, "")
    .replace(/[*_#`]/g, "").replace(/\s+/g, " ").trim().slice(0, 700);
  if (!text) return res.status(400).json({ error: "No text" });
  const voice = VOICES[b.gender === "m" ? "m" : "f"];
  let last = "";
  for (const m of [MODELS[0], MODELS[0], MODELS[1] || MODELS[0]]) {
    try {
      const audio = await tts(m, text, voice);
      res.setHeader("Content-Type", "audio/wav");
      res.setHeader("Cache-Control", "no-store");
      return res.status(200).send(audio);
    } catch (e) { last = String(e.message || e); console.error("speak failed", last); }
  }
  return res.status(502).json({ error: "Voice unavailable", detail: last.slice(0, 200) });
};
