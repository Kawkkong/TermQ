// TermQ v11 Visual Engine — Aurora/Liquid Mesh Flow + Vivid PC Genre Canvas Effects
(function () {
    const artworkPaletteCache = new Map();
    let artworkPaletteRequestId = 0;

    let ambientCanvasMode = "";
    let ambientCanvasFrame = 0;
    let ambientCanvasLastTime = 0;
    let ambientCanvasParticles = [];
    let ambientCanvasResizeHandler = null;

    function fallbackArtworkPalette(track) {
        const key = String((track && (track.videoId || track.instanceId || track.title)) || "termq");
        let hue = 0;
        for (let i = 0; i < key.length; i++) hue = (hue * 31 + key.charCodeAt(i)) % 360;
        return [
            `hsl(${hue} 88% 62%)`,
            `hsl(${(hue + 48) % 360} 84% 58%)`,
            `hsl(${(hue + 112) % 360} 86% 62%)`
        ];
    }

    function extractArtworkPalette(track, getThumbUrl) {
        const videoId = String((track && track.videoId) || "");
        if (!videoId) return Promise.resolve(fallbackArtworkPalette(track || {}));
        if (artworkPaletteCache.has(videoId)) return artworkPaletteCache.get(videoId);

        const task = new Promise((resolve) => {
            const img = new Image();
            img.crossOrigin = "anonymous";
            img.decoding = "async";
            img.onload = () => {
                try {
                    const canvas = document.createElement("canvas");
                    canvas.width = 40;
                    canvas.height = 40;
                    const ctx = canvas.getContext("2d", { willReadFrequently: true });
                    if (!ctx) throw new Error("Canvas unavailable");
                    ctx.drawImage(img, 0, 0, 40, 40);
                    const pixels = ctx.getImageData(0, 0, 40, 40).data;
                    const buckets = new Map();
                    for (let i = 0; i < pixels.length; i += 16) {
                        const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2], a = pixels[i + 3];
                        if (a < 180) continue;
                        const max = Math.max(r, g, b), min = Math.min(r, g, b);
                        if (max < 42 || max - min < 22) continue;
                        const rr = Math.round(r / 32) * 32;
                        const gg = Math.round(g / 32) * 32;
                        const bb = Math.round(b / 32) * 32;
                        const key = `${rr},${gg},${bb}`;
                        const item = buckets.get(key) || { r: 0, g: 0, b: 0, count: 0, score: 0 };
                        item.r += r; item.g += g; item.b += b; item.count++;
                        item.score += (max - min) * (0.5 + max / 510);
                        buckets.set(key, item);
                    }
                    const ranked = [...buckets.values()].sort((a, b) => (b.score / b.count) - (a.score / a.count));
                    const selected = [];
                    for (const item of ranked) {
                        const color = [item.r / item.count, item.g / item.count, item.b / item.count];
                        const distinct = selected.every((c) => Math.hypot(c[0] - color[0], c[1] - color[1], c[2] - color[2]) > 72);
                        if (distinct) selected.push(color);
                        if (selected.length === 3) break;
                    }
                    if (!selected.length) throw new Error("No vivid thumbnail colors");
                    while (selected.length < 3) selected.push(selected[selected.length - 1]);
                    resolve(selected.map(([r, g, b]) => `rgb(${Math.round(r)} ${Math.round(g)} ${Math.round(b)})`));
                } catch {
                    resolve(fallbackArtworkPalette(track));
                }
            };
            img.onerror = () => resolve(fallbackArtworkPalette(track));
            img.src = getThumbUrl(videoId);
        });

        artworkPaletteCache.set(videoId, task);
        if (artworkPaletteCache.size > 80) artworkPaletteCache.delete(artworkPaletteCache.keys().next().value);
        return task;
    }

    function applyTrackArtworkPalette(track, getThumbUrl, getCurrentVideoId) {
        const root = document.documentElement;
        const requestId = ++artworkPaletteRequestId;
        const videoId = String((track && track.videoId) || "");
        extractArtworkPalette(track || {}, getThumbUrl).then((colors) => {
            if (requestId !== artworkPaletteRequestId || String(getCurrentVideoId() || "") !== videoId) return;
            root.style.setProperty("--artwork-color-a", colors[0]);
            root.style.setProperty("--artwork-color-b", colors[1]);
            root.style.setProperty("--artwork-color-c", colors[2]);
        });
    }

    function setAmbientCanvasMode(mode, state, isDesktopDevice) {
        const canvas = document.getElementById("termq-ambient-canvas");
        if (!canvas || !isDesktopDevice || state.perfMode !== "normal" || !state.nowPlaying || !state.nowPlaying.isPlaying || !mode) {
            if (ambientCanvasFrame) cancelAnimationFrame(ambientCanvasFrame);
            ambientCanvasFrame = 0;
            ambientCanvasMode = "";
            ambientCanvasParticles = [];
            const c = canvas && canvas.getContext("2d");
            if (c) c.clearRect(0, 0, canvas.width, canvas.height);
            if (ambientCanvasResizeHandler) {
                window.removeEventListener("resize", ambientCanvasResizeHandler);
                ambientCanvasResizeHandler = null;
            }
            return;
        }
        if (ambientCanvasMode === mode && ambientCanvasFrame) return;
        if (ambientCanvasFrame) cancelAnimationFrame(ambientCanvasFrame);
        ambientCanvasMode = mode;
        ambientCanvasLastTime = 0;
        ambientCanvasParticles = [];
        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        const resize = () => {
            const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
            canvas.width = Math.max(1, Math.round(window.innerWidth * dpr));
            canvas.height = Math.max(1, Math.round(window.innerHeight * dpr));
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        };
        resize();
        ambientCanvasResizeHandler = resize;
        window.addEventListener("resize", resize, { passive: true });

        const palettes = {
            fire: ["rgba(255,110,30,.85)", "rgba(255,205,80,.78)"],
            leaves: ["rgba(215,110,45,.78)", "rgba(240,175,65,.72)"],
            rain: ["rgba(110,170,245,.62)", "rgba(175,210,255,.45)"],
            meadow: ["rgba(95,210,130,.72)", "rgba(250,225,115,.82)"],
            clouds: ["rgba(255,255,255,.35)", "rgba(215,195,255,.28)"]
        };
        const colors = palettes[mode] || palettes.clouds;
        const count = mode === "rain" ? 110 : mode === "leaves" ? 36 : mode === "fire" ? 55 : mode === "meadow" ? 42 : 16;

        const seed = () => ({
            x: Math.random() * window.innerWidth,
            y: Math.random() * window.innerHeight,
            vx: mode === "rain" ? -42 : mode === "leaves" ? (Math.random() - 0.3) * 32 : mode === "clouds" ? 12 + Math.random() * 16 : (Math.random() - 0.5) * 24,
            vy: mode === "rain" ? 280 + Math.random() * 180 : mode === "leaves" ? 35 + Math.random() * 45 : mode === "fire" ? -(45 + Math.random() * 85) : mode === "clouds" ? 0 : -(12 + Math.random() * 24),
            size: mode === "leaves" ? 7 + Math.random() * 8 : mode === "clouds" ? 45 + Math.random() * 55 : mode === "fire" ? 2 + Math.random() * 4 : 2 + Math.random() * 3.5,
            rot: Math.random() * 6.28,
            spin: (Math.random() - 0.5) * 1.8,
            alpha: mode === "clouds" ? 0.16 + Math.random() * 0.18 : 0.35 + Math.random() * 0.45,
            colorIdx: Math.random() < 0.5 ? 0 : 1
        });
        for (let i = 0; i < count; i++) ambientCanvasParticles.push(seed());

        const draw = (time) => {
            if (!ambientCanvasMode || document.hidden || state.perfMode !== "normal" || !state.nowPlaying || !state.nowPlaying.isPlaying) {
                ambientCanvasFrame = 0;
                return;
            }
            const dt = Math.min(0.04, ambientCanvasLastTime ? (time - ambientCanvasLastTime) / 1000 : 1 / 60);
            ambientCanvasLastTime = time;
            const w = window.innerWidth;
            const h = window.innerHeight;
            ctx.clearRect(0, 0, w, h);

            if (mode === "fire") {
                const g = ctx.createLinearGradient(0, h, 0, h * 0.55);
                g.addColorStop(0, "rgba(255,85,20,.26)");
                g.addColorStop(0.5, "rgba(255,145,35,.10)");
                g.addColorStop(1, "rgba(255,95,35,0)");
                ctx.fillStyle = g;
                ctx.fillRect(0, h * 0.55, w, h * 0.45);
            }
            if (mode === "meadow") {
                const mg = ctx.createLinearGradient(0, h, 0, h * 0.82);
                mg.addColorStop(0, "rgba(35,135,75,.22)");
                mg.addColorStop(1, "rgba(35,135,75,0)");
                ctx.fillStyle = mg;
                ctx.fillRect(0, h * 0.82, w, h * 0.18);
                ctx.strokeStyle = "rgba(85,185,110,.35)";
                ctx.lineWidth = 1.5;
                for (let x = 0; x < w; x += 16) {
                    const sway = Math.sin(time * 0.0018 + x * 0.035) * 9;
                    ctx.beginPath();
                    ctx.moveTo(x, h);
                    ctx.quadraticCurveTo(x + sway, h - 28, x + sway * 1.7, h - 58 - Math.abs(sway));
                    ctx.stroke();
                }
            }

            for (const p of ambientCanvasParticles) {
                p.x += p.vx * dt;
                p.y += p.vy * dt;
                p.rot += p.spin * dt;
                if (mode === "rain") {
                    if (p.y > h + 16) { p.y = -16; p.x = Math.random() * (w + 120); }
                } else if (mode === "leaves") {
                    p.x += Math.sin(time * 0.002 + p.rot) * 14 * dt;
                    if (p.y > h + 24) { p.y = -24; p.x = Math.random() * w; }
                    if (p.x < -30) p.x = w + 30;
                    if (p.x > w + 30) p.x = -30;
                } else if (mode === "fire") {
                    if (p.y < h * 0.35) { p.y = h + Math.random() * 20; p.x = Math.random() * w; }
                } else if (mode === "clouds") {
                    if (p.x > w + p.size * 3) { p.x = -p.size * 3; p.y = Math.random() * h * 0.65; }
                } else {
                    if (p.y < -20) { p.y = h + 20; p.x = Math.random() * w; }
                    if (p.x < -20) p.x = w + 20;
                    if (p.x > w + 20) p.x = -20;
                }
                ctx.save();
                ctx.globalAlpha = p.alpha;
                ctx.translate(p.x, p.y);
                ctx.rotate(mode === "clouds" || mode === "rain" ? 0 : p.rot);
                ctx.fillStyle = colors[p.colorIdx];
                if (mode === "rain") {
                    ctx.strokeStyle = colors[0];
                    ctx.lineWidth = 1.2;
                    ctx.beginPath();
                    ctx.moveTo(0, 0);
                    ctx.lineTo(-4, 14);
                    ctx.stroke();
                } else if (mode === "leaves") {
                    ctx.beginPath();
                    ctx.ellipse(0, 0, p.size, p.size * 0.45, 0, 0, Math.PI * 2);
                    ctx.fill();
                } else if (mode === "fire" || mode === "meadow") {
                    ctx.beginPath();
                    ctx.arc(0, 0, p.size, 0, Math.PI * 2);
                    ctx.fill();
                } else {
                    ctx.beginPath();
                    ctx.ellipse(0, 0, p.size * 2.2, p.size * 0.85, 0, 0, Math.PI * 2);
                    ctx.fill();
                }
                ctx.restore();
            }
            ambientCanvasFrame = requestAnimationFrame(draw);
        };
        ambientCanvasFrame = requestAnimationFrame(draw);
    }

    function updateAmbientFxMode(track, profile, state, isDesktopDevice) {
        const root = document.documentElement;
        const active = Boolean(isDesktopDevice && state.perfMode === "normal" && track && track.isPlaying);
        const genre = String((profile && profile.genre) || "").toLowerCase();
        const title = String((track && track.title) || "").toLowerCase();
        let mode = "clouds";
        if (/metal|hardcore|punk|rock/.test(genre + " " + title)) mode = "fire";
        else if (/indie|folk|lukthung|ลูกทุ่ง/.test(genre + " " + title)) mode = "leaves";
        else if (/sad|ballad|lofi|lo-fi|เศร้า/.test(genre + " " + title)) mode = "rain";
        else if (/chill|acoustic|relax|ambient/.test(genre + " " + title)) mode = "meadow";

        root.classList.toggle("ambient-fx-active", active);
        root.classList.remove(
            "ambient-fx-pop", "ambient-fx-rock", "ambient-fx-rain", "ambient-fx-dance",
            "ambient-fx-bokeh", "ambient-fx-fire", "ambient-fx-leaves", "ambient-fx-meadow", "ambient-fx-clouds"
        );
        if (active) root.classList.add("ambient-fx-" + mode);

        const palettes = {
            fire: ["#ff8a3d", "#e84b35", "#ffc45c"],
            leaves: ["#c8793d", "#e4a84d", "#8d6545"],
            rain: ["#426fbd", "#6878c9", "#91b7d8"],
            meadow: ["#319b70", "#8abf70", "#e5c879"],
            clouds: ["#8b83d8", "#e59cbe", "#78b9df"]
        };
        const colors = palettes[mode];
        root.style.setProperty("--ambient-tint-a", colors[0]);
        root.style.setProperty("--ambient-tint-b", colors[1]);
        root.style.setProperty("--ambient-tint-c", colors[2]);
        setAmbientCanvasMode(active ? mode : "", state, isDesktopDevice);
    }

    function updatePulseState(state, detectTrackProfile, getThumbUrl, isDesktopDevice) {
        const track = state.nowPlaying;
        const root = document.documentElement;
        const aura = document.querySelector(".bg-music-aura");
        if (!track) {
            if (aura) aura.classList.remove("is-active");
            root.classList.remove("music-playing");
            root.style.setProperty("--music-aura-opacity", "0");
            updateAmbientFxMode(null, null, state, isDesktopDevice);
            return;
        }
        const profile = detectTrackProfile(track.title, track.channel);
        updateAmbientFxMode(track, profile, state, isDesktopDevice);
        root.style.setProperty("--pulse-duration", "9s");
        root.style.setProperty("--pulse-c1", profile.pulseColors[0]);
        root.style.setProperty("--pulse-c2", profile.pulseColors[1]);

        applyTrackArtworkPalette(track, getThumbUrl, () => state.nowPlaying && state.nowPlaying.videoId);

        const active = state.perfMode === "normal" && Boolean(track.isPlaying);
        root.classList.toggle("music-playing", active);
        root.style.setProperty("--music-aura-opacity", active ? "1" : "0");
        if (aura) aura.classList.toggle("is-active", active);
    }

    window.TermQVisuals = {
        extractArtworkPalette,
        applyTrackArtworkPalette,
        updateAmbientFxMode,
        setAmbientCanvasMode,
        updatePulseState
    };
})();
