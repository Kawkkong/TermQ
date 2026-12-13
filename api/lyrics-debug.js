// Temporary TermQ lyrics diagnostics endpoint.
// Remove api/lyrics-debug.js and lyrics-debug.html after diagnosis.
const normalize = (value) => String(value || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const clean = (value) => String(value || "").trim().slice(0, 160);

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }

  const title = clean(req.query.title || req.query.q);
  const artist = clean(req.query.artist);
  if (!title) return res.status(400).json({ error: "กรุณาระบุชื่อเพลง เช่น ?title=ซมซาน&artist=LOSO" });

  const diagnostics = { input: { title, artist }, lrclib: [], lyricsOvh: [], errors: [] };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 9000);
  try {
    const queries = [...new Set([
      [title, artist].filter(Boolean).join(" "),
      title
    ])];
    for (const q of queries) {
      try {
        const url = new URL("https://lrclib.net/api/search");
        url.searchParams.set("q", q);
        const response = await fetch(url, {
          signal: controller.signal,
          headers: { Accept: "application/json", "User-Agent": "TermQ-Lyrics-Diagnostics/1.0" }
        });
        const body = await response.text();
        let data;
        try { data = JSON.parse(body); } catch { data = null; }
        diagnostics.lrclib.push({
          query: q,
          httpStatus: response.status,
          resultCount: Array.isArray(data) ? data.length : 0,
          results: Array.isArray(data) ? data.slice(0, 12).map((item) => ({
            trackName: item.trackName || "",
            artistName: item.artistName || "",
            duration: item.duration ?? null,
            hasSyncedLyrics: Boolean(item.syncedLyrics),
            hasPlainLyrics: Boolean(item.plainLyrics),
            syncedPreview: String(item.syncedLyrics || "").slice(0, 180),
            plainPreview: String(item.plainLyrics || "").slice(0, 180)
          })) : [],
          responsePreview: data ? undefined : body.slice(0, 300)
        });
      } catch (error) {
        diagnostics.errors.push({ provider: "lrclib", query: q, message: error.message });
      }
    }

    if (artist) {
      try {
        const url = `https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`;
        const response = await fetch(url, { signal: controller.signal, headers: { Accept: "application/json" } });
        const data = await response.json().catch(() => ({}));
        diagnostics.lyricsOvh.push({
          httpStatus: response.status,
          found: Boolean(data.lyrics),
          preview: String(data.lyrics || data.error || "").slice(0, 500)
        });
      } catch (error) {
        diagnostics.errors.push({ provider: "lyrics.ovh", message: error.message });
      }
    }
    const hasMatch = diagnostics.lrclib.some(x => x.results.length) || diagnostics.lyricsOvh.some(x => x.found);
    return res.status(200).json({ ok: true, hasMatch, diagnostics });
  } catch (error) {
    return res.status(502).json({ ok: false, error: error.message, diagnostics });
  } finally {
    clearTimeout(timeout);
  }
};
