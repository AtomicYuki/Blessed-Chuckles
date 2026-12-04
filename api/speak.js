// Chuckles voice: turns text into natural speech using Microsoft's free neural voices.
// No API key needed. If this ever fails, the voice page falls back to the browser's own voice.
const crypto = require("crypto");
const WebSocket = require("ws");

const TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
const VERSION = "1-143.0.3650.75";
const VOICES = {
  "en-US": { f: "en-US-AriaNeural", m: "en-US-GuyNeural" },
  "fil-PH": { f: "fil-PH-BlessicaNeural", m: "fil-PH-AngeloNeural" },
};

function gec() {
  let ticks = Math.floor(Date.now() / 1000) + 11644473600;
  ticks -= ticks % 300;
  ticks *= 1e7;
  return crypto.createHash("sha256").update(String(ticks) + TOKEN, "ascii").digest("hex").toUpperCase();
}
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
const uuid = () => crypto.randomUUID().replace(/-/g, "");

function synth(text, voice, lang) {
  return new Promise((resolve, reject) => {
    const url =
      "wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=" + TOKEN +
      "&Sec-MS-GEC=" + gec() + "&Sec-MS-GEC-Version=" + VERSION + "&ConnectionId=" + uuid();
    const ws = new WebSocket(url, {
      headers: {
        Pragma: "no-cache",
        "Cache-Control": "no-cache",
        Origin: "chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0",
        "Accept-Language": "en-US,en;q=0.9",
      },
    });
    const chunks = [];
    const timer = setTimeout(() => { try { ws.close(); } catch (e) {} reject(new Error("timeout")); }, 12000);
    const ts = () => new Date().toUTCString().replace("GMT", "GMT+0000 (Coordinated Universal Time)");
    ws.on("open", () => {
      ws.send("X-Timestamp:" + ts() + "\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n" +
        '{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}\r\n');
      const ssml = "<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='" + lang + "'><voice name='" + voice +
        "'><prosody pitch='-2Hz' rate='-12%' volume='+0%'>" + esc(text) + "</prosody></voice></speak>";
      ws.send("X-RequestId:" + uuid() + "\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:" + ts() + "Z\r\nPath:ssml\r\n\r\n" + ssml);
    });
    ws.on("message", (data, isBinary) => {
      if (isBinary) {
        const buf = Buffer.from(data);
        const hl = buf.readUInt16BE(0);
        const head = buf.slice(2, 2 + hl).toString();
        if (/Path:audio/.test(head)) chunks.push(buf.slice(2 + hl));
      } else if (/Path:turn\.end/.test(data.toString())) {
        clearTimeout(timer);
        try { ws.close(); } catch (e) {}
        resolve(Buffer.concat(chunks));
      }
    });
    ws.on("error", (e) => { clearTimeout(timer); reject(e); });
    ws.on("close", () => { clearTimeout(timer); if (chunks.length) resolve(Buffer.concat(chunks)); });
  });
}

const hits = new Map();
function limited(ip) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  arr.push(now);
  hits.set(ip, arr);
  return arr.length > 40;
}

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const ip = String(req.headers["x-forwarded-for"] || "x").split(",")[0].trim();
  if (limited(ip)) return res.status(429).json({ error: "Slow down" });
  let b = req.body;
  if (typeof b === "string") { try { b = JSON.parse(b); } catch (e) { b = {}; } }
  b = b || {};
  let text = String(b.text || "")
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, "")
    .replace(/[*_#`]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 700);
  if (!text) return res.status(400).json({ error: "No text" });
  const lang = b.lang === "fil-PH" ? "fil-PH" : "en-US";
  const voice = VOICES[lang][b.gender === "m" ? "m" : "f"];
  try {
    const audio = await synth(text, voice, lang);
    if (!audio.length) return res.status(502).json({ error: "No audio" });
    res.setHeader("Content-Type", "audio/mpeg");
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).send(audio);
  } catch (e) {
    console.error("speak failed", String(e).slice(0, 200));
    return res.status(502).json({ error: "Voice unavailable", detail: String(e && e.message || e).slice(0, 160) });
  }
};
