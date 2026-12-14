// TermQ v13 Visual Engine — Vivid High-Contrast Aurora + PC Genre FX (Zero Ovals, Auto-Pause in Fullscreen)
(function () {
    const artworkPaletteCache = new Map();
    let artworkPaletteRequestId = 0;
    const liquidBlobNames = ["blob-a", "blob-b", "blob-c", "blob-d"];
    const liquidBlobZones = [
        { x: [0, 35], y: [0, 35] },
        { x: [55, 90], y: [0, 35] },
        { x: [0, 35], y: [55, 90] },
        { x: [55, 90], y: [55, 90] },
        { x: [25, 65], y: [25, 65] }
    ];
    let liquidBlobTimer = 0;
    let liquidBlobStaggerTimers = [];
    let liquidBlobPreviousZones = [-1, -1, -1, -1];
    let liquidBlobLastVideoId = "";

    function ensureLiquidColorBlobs() {
        const host = document.querySelector(".termq-liquid-fx");
        if (!host) return [];
        return liquidBlobNames.map((name) => {
            let blob = host.querySelector("." + name);
            if (!blob) {
                blob = document.createElement("div");
                blob.className = "termq-color-blob " + name;
                blob.setAttribute("aria-hidden", "true");
                host.appendChild(blob);
            }
            return blob;
        });
    }

    function shuffleQuadrants() {
        const blobs = ensureLiquidColorBlobs();
        if (blobs.length !== 4) return;
        const available = liquidBlobZones.map((_, index) => index);
        for (let i = available.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [available[i], available[j]] = [available[j], available[i]];
        }
        let chosen = available.slice(0, 4);
        // Avoid a blob remaining in its previous zone when another zone is available.
        chosen = chosen.map((zone, index) => {
            if (zone !== liquidBlobPreviousZones[index]) return zone;
            const swapIndex = chosen.findIndex((candidate, j) => j !== index
                && candidate !== liquidBlobPreviousZones[index]
                && candidate !== liquidBlobPreviousZones[j]);
            if (swapIndex >= 0) [chosen[index], chosen[swapIndex]] = [chosen[swapIndex], chosen[index]];
            return chosen[index];
        });
        blobs.forEach((blob, index) => {
            const zoneIndex = chosen[index];
            const zone = liquidBlobZones[zoneIndex];
            const x = zone.x[0] + Math.random() * (zone.x[1] - zone.x[0]);
            const y = zone.y[0] + Math.random() * (zone.y[1] - zone.y[0]);
            const scale = 0.90 + Math.random() * 0.35;
            const apply = () => {
                if (document.hidden || document.documentElement.dataset.perf === "battery") return;
                blob.style.transform = `translate3d(${x.toFixed(2)}vw, ${y.toFixed(2)}vh, 0) scale(${scale.toFixed(3)})`;
            };
            liquidBlobStaggerTimers[index] = window.setTimeout(apply, index * 900);
            liquidBlobPreviousZones[index] = zoneIndex;
        });
    }

    function stopLiquidBlobMotion() {
        if (liquidBlobTimer) window.clearTimeout(liquidBlobTimer);
        liquidBlobTimer = 0;
        liquidBlobStaggerTimers.forEach((timer) => window.clearTimeout(timer));
        liquidBlobStaggerTimers = [];
    }

    function scheduleLiquidBlobMotion() {
        stopLiquidBlobMotion();
        if (document.hidden || document.documentElement.dataset.perf === "battery") return;
        ensureLiquidColorBlobs();
        shuffleQuadrants();
        liquidBlobTimer = window.setTimeout(() => {
            scheduleLiquidBlobMotion();
        }, 5500 + Math.random() * 3000);
    }

    function syncLiquidBlobMotion() {
        if (document.hidden || document.documentElement.dataset.perf === "battery") stopLiquidBlobMotion();
        else scheduleLiquidBlobMotion();
    }

    function initLiquidBlobMotion() {
        ensureLiquidColorBlobs();
        syncLiquidBlobMotion();
        document.addEventListener("visibilitychange", syncLiquidBlobMotion);
        const perfObserver = new MutationObserver(syncLiquidBlobMotion);
        perfObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-perf"] });
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", initLiquidBlobMotion, { once: true });
    } else {
        initLiquidBlobMotion();
    }


    let ambientCanvasMode = "";
    let ambientCanvasFrame = 0;
    let ambientCanvasLastTime = 0;
    let ambientCanvasParticles = [];
    let ambientCanvasResizeHandler = null;
    const isTabletDevice = /iPad/i.test(navigator.userAgent || "")
        || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

    function isFullscreenActive() {
        return Boolean(document.fullscreenElement || document.webkitFullscreenElement);
    }

    function fallbackArtworkPalette(track) {
        const key = String((track && (track.videoId || track.instanceId || track.title)) || "termq");
        let hue = 0;
        for (let i = 0; i < key.length; i++) hue = (hue * 31 + key.charCodeAt(i)) % 360;
        return [
            `hsl(${hue} 94% 60%)`,
            `hsl(${(hue + 92) % 360} 92% 58%)`,
            `hsl(${(hue + 190) % 360} 93% 62%)`,
            `hsl(${(hue + 278) % 360} 88% 60%)`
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
                    const luminances = [];
                    let sampleCount = 0;
                    let lowSaturationCount = 0;
                    let saturationTotal = 0;

                    // Sample every second pixel to detect both the dominant palette and grayscale artwork.
                    for (let i = 0; i < pixels.length; i += 8) {
                        const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2], a = pixels[i + 3];
                        if (a < 180) continue;
                        sampleCount++;
                        const max = Math.max(r, g, b), min = Math.min(r, g, b);
                        const saturation = max ? (max - min) / max : 0;
                        saturationTotal += saturation;
                        if (saturation <= 0.14) lowSaturationCount++;
                        luminances.push(0.2126 * r + 0.7152 * g + 0.0722 * b);

                        if (max < 34 || saturation < 0.12) continue;
                        const rr = Math.round(r / 24) * 24;
                        const gg = Math.round(g / 24) * 24;
                        const bb = Math.round(b / 24) * 24;
                        const key = `${rr},${gg},${bb}`;
                        const item = buckets.get(key) || { r: 0, g: 0, b: 0, count: 0, vivid: 0 };
                        item.r += r; item.g += g; item.b += b; item.count++;
                        item.vivid += saturation * (0.55 + max / 566);
                        buckets.set(key, item);
                    }

                    const isMonochrome = sampleCount > 0
                        && lowSaturationCount / sampleCount >= 0.90
                        && saturationTotal / sampleCount <= 0.085;
                    if (isMonochrome && luminances.length) {
                        luminances.sort((a, b) => a - b);
                        const toneAt = (percentile) => {
                            const index = Math.min(luminances.length - 1, Math.round((luminances.length - 1) * percentile));
                            return Math.max(10, Math.min(250, Math.round(luminances[index])));
                        };
                        const tones = [toneAt(0.22), toneAt(0.54), toneAt(0.88)];
                        const base = tones[1];
                        const hslToRgb = (h, s, l) => {
                            const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2;
                            const rgb = h < 60 ? [c,x,0] : h < 120 ? [x,c,0] : h < 180 ? [0,c,x]
                                : h < 240 ? [0,x,c] : h < 300 ? [x,0,c] : [c,0,x];
                            return rgb.map(value => Math.round((value + m) * 255));
                        };
                        // Monochrome covers still get four vivid accents, with brightness anchored to the artwork.
                        const baseLightness = Math.max(0.34, Math.min(0.66, base / 255));
                        const colors = [
                            hslToRgb(332, 0.96, baseLightness),
                            hslToRgb(24, 0.98, Math.min(0.70, baseLightness + 0.035)),
                            hslToRgb(202, 0.96, Math.max(0.30, baseLightness - 0.025)),
                            hslToRgb(276, 0.94, Math.min(0.68, baseLightness + 0.015))
                        ];
                        resolve(colors.map(([r,g,b]) => `rgb(${r} ${g} ${b})`));
                        return;
                    }

                    // Favor colors that are both common in the artwork and reasonably vivid.
                    const ranked = [...buckets.values()].sort((a, b) =>
                        (b.count * (0.72 + b.vivid / b.count * 0.28)) -
                        (a.count * (0.72 + a.vivid / a.count * 0.28))
                    );
                    const selected = [];
                    for (const item of ranked) {
                        const color = [item.r / item.count, item.g / item.count, item.b / item.count];
                        const distinct = selected.every((c) => Math.hypot(c[0] - color[0], c[1] - color[1], c[2] - color[2]) > 48);
                        if (distinct) selected.push(color);
                        if (selected.length === 4) break;
                    }
                    if (!selected.length) {
                        const fallback = luminances.length
                            ? [Math.round(luminances.reduce((sum, value) => sum + value, 0) / luminances.length)]
                            : [128];
                        selected.push([fallback[0], fallback[0], fallback[0]]);
                    }

                    const rgbToHsl = ([r, g, b]) => {
                        r /= 255; g /= 255; b /= 255;
                        const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min;
                        let h = 0, s = 0;
                        const l = (max + min) / 2;
                        if (delta) {
                            s = delta / (1 - Math.abs(2 * l - 1));
                            if (max === r) h = 60 * (((g - b) / delta) % 6);
                            else if (max === g) h = 60 * ((b - r) / delta + 2);
                            else h = 60 * ((r - g) / delta + 4);
                        }
                        return [(h + 360) % 360, s, l];
                    };
                    const hslToRgb = ([h, s, l]) => {
                        const c = (1 - Math.abs(2 * l - 1)) * s;
                        const x = c * (1 - Math.abs((h / 60) % 2 - 1));
                        const m = l - c / 2;
                        let rgb = h < 60 ? [c,x,0] : h < 120 ? [x,c,0] : h < 180 ? [0,c,x]
                            : h < 240 ? [0,x,c] : h < 300 ? [x,0,c] : [c,0,x];
                        return rgb.map(value => Math.round((value + m) * 255));
                    };
                    const primary = rgbToHsl(selected[0]);
                    const enriched = selected.slice(0, 4).map(color => {
                        const [h, saturation, lightness] = rgbToHsl(color);
                        return hslToRgb([h, Math.min(0.96, Math.max(0.68, saturation * 1.45)), Math.max(0.24, Math.min(0.76, lightness))]);
                    });
                    const usedHues = enriched.map(color => rgbToHsl(color)[0]);
                    for (const offset of [35, -35, 70, 180]) {
                        if (enriched.length >= 4) break;
                        const hue = (primary[0] + offset + 360) % 360;
                        if (usedHues.some(existing => Math.min(Math.abs(existing - hue), 360 - Math.abs(existing - hue)) < 22)) continue;
                        enriched.push(hslToRgb([hue, Math.min(0.94, Math.max(0.72, primary[1] * 1.3)), Math.max(0.38, Math.min(0.66, primary[2]))]));
                        usedHues.push(hue);
                    }
                    while (enriched.length < 3) {
                        const hue = (primary[0] + (enriched.length === 1 ? 35 : -35) + 360) % 360;
                        enriched.push(hslToRgb([hue, 0.86, 0.54]));
                    }
                    while (enriched.length < 4) {
                        const [h, saturation, lightness] = rgbToHsl(enriched[enriched.length - 1]);
                        enriched.push(hslToRgb([(h + 35) % 360, Math.max(0.82, saturation), lightness]));
                    }
                    resolve(enriched.map(([r, g, b]) => `rgb(${r} ${g} ${b})`));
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
            const monochrome = colors.every((value) => {
                const match = String(value).match(/rgb\(\s*(\d+)\s+(\d+)\s+(\d+)\s*\)/i);
                return Boolean(match) && Math.abs(Number(match[1]) - Number(match[2])) <= 4
                    && Math.abs(Number(match[2]) - Number(match[3])) <= 4;
            });
            root.classList.toggle("artwork-monochrome", monochrome);
            root.style.setProperty("--artwork-color-a", colors[0]);
            root.style.setProperty("--artwork-color-b", colors[1]);
            root.style.setProperty("--artwork-color-c", colors[2]);
            root.style.setProperty("--artwork-color-d", colors[3] || colors[0]);
            if (videoId && videoId !== liquidBlobLastVideoId) {
                liquidBlobLastVideoId = videoId;
                syncLiquidBlobMotion();
            }
            root.style.setProperty("--ambient-tint-a", colors[0]);
            root.style.setProperty("--ambient-tint-b", colors[1]);
            root.style.setProperty("--ambient-tint-c", colors[2]);
        });
    }

    function setAmbientCanvasMode(mode, state, allowAmbientCanvas, isIpadDevice = false) {
        const canvas = document.getElementById("termq-ambient-canvas");
        if (!canvas || !allowAmbientCanvas || state.perfMode !== "normal" || !state.nowPlaying || !state.nowPlaying.isPlaying || !mode || isFullscreenActive()) {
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
            const dpr = isIpadDevice ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);
            canvas.width = Math.max(1, Math.round(window.innerWidth * dpr));
            canvas.height = Math.max(1, Math.round(window.innerHeight * dpr));
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        };
        if (ambientCanvasResizeHandler) {
            window.removeEventListener("resize", ambientCanvasResizeHandler);
            ambientCanvasResizeHandler = null;
        }
        resize();
        ambientCanvasResizeHandler = resize;
        window.addEventListener("resize", resize, { passive: true });

        const palettes = {
            fire: ["rgba(255,95,30,.85)", "rgba(255,205,70,.80)"],
            leaves: ["rgba(225,105,40,.78)", "rgba(245,180,60,.74)"],
            rain: ["rgba(95,165,255,.62)", "rgba(170,210,255,.46)"],
            meadow: ["rgba(65,215,125,.72)", "rgba(255,225,105,.84)"],
            aurora: ["rgba(255,80,170,.24)", "rgba(0,210,255,.22)"]
        };
        const isDarkTheme = document.documentElement.getAttribute("data-theme") === "dark";
        const auroraPalette = isDarkTheme
            ? ["rgba(255,220,160,.82)", "rgba(255,190,210,.78)", "rgba(160,220,255,.78)", "rgba(255,240,210,.68)"]
            : ["rgba(235, 160, 45, .62)", "rgba(168, 108, 245, .52)", "rgba(240, 105, 165, .54)"];
        const colors = mode === "aurora" ? auroraPalette : (palettes[mode] || palettes.aurora);
        const count = mode === "aurora" ? (isIpadDevice ? 24 : 38) : mode === "rain" ? 105 : mode === "leaves" ? 34 : mode === "fire" ? 50 : 40;

        const seed = () => ({
            x: Math.random() * window.innerWidth,
            y: Math.random() * window.innerHeight,
            vx: mode === "rain" ? -42 : mode === "leaves" ? (Math.random() - 0.3) * 30 : mode === "aurora" ? (Math.random() - 0.5) * 10 : (Math.random() - 0.5) * 22,
            vy: mode === "rain" ? 270 + Math.random() * 170 : mode === "leaves" ? 32 + Math.random() * 42 : mode === "fire" ? -(42 + Math.random() * 78) : mode === "aurora" ? (Math.random() - 0.5) * 8 : -(12 + Math.random() * 22),
            size: mode === "leaves" ? 7 + Math.random() * 7 : mode === "aurora" ? 1.4 + Math.random() * 1.8 : mode === "fire" ? 2 + Math.random() * 3.5 : 2 + Math.random() * 3,
            rot: Math.random() * 6.28,
            spin: (Math.random() - 0.5) * 1.6,
            alpha: mode === "aurora" ? 0.20 + Math.random() * 0.26 : 0.34 + Math.random() * 0.44,
            colorIdx: mode === "aurora" ? Math.floor(Math.random() * (isDarkTheme ? 4 : 3)) : (Math.random() < 0.5 ? 0 : 1)
        });
        for (let i = 0; i < count; i++) ambientCanvasParticles.push(seed());

        const draw = (time) => {
            if (!ambientCanvasMode || document.hidden || isFullscreenActive() || state.perfMode !== "normal" || !state.nowPlaying || !state.nowPlaying.isPlaying) {
                ambientCanvasFrame = 0;
                return;
            }
            if (isIpadDevice && ambientCanvasLastTime && time - ambientCanvasLastTime < 32) {
                ambientCanvasFrame = requestAnimationFrame(draw);
                return;
            }
            const dt = Math.min(0.04, ambientCanvasLastTime ? (time - ambientCanvasLastTime) / 1000 : 1 / 30);
            ambientCanvasLastTime = time;
            const w = window.innerWidth;
            const h = window.innerHeight;
            const scrollY = window.scrollY || window.pageYOffset || 0;
            ctx.clearRect(0, 0, w, h);

            if (mode === "fire") {
                const g = ctx.createLinearGradient(0, h, 0, h * 0.56);
                g.addColorStop(0, "rgba(255,80,20,.26)");
                g.addColorStop(0.5, "rgba(255,145,35,.10)");
                g.addColorStop(1, "rgba(255,95,35,0)");
                ctx.fillStyle = g;
                ctx.fillRect(0, h * 0.56, w, h * 0.44);
            }
            if (mode === "meadow") {
                const mg = ctx.createLinearGradient(0, h, 0, h * 0.84);
                mg.addColorStop(0, "rgba(25,145,80,.22)");
                mg.addColorStop(1, "rgba(25,145,80,0)");
                ctx.fillStyle = mg;
                ctx.fillRect(0, h * 0.84, w, h * 0.16);
                ctx.strokeStyle = "rgba(80,200,115,.36)";
                ctx.lineWidth = 1.4;
                for (let x = 0; x < w; x += 16) {
                    const sway = Math.sin(time * 0.0018 + x * 0.035) * 8;
                    ctx.beginPath();
                    ctx.moveTo(x, h);
                    ctx.quadraticCurveTo(x + sway, h - 26, x + sway * 1.6, h - 54 - Math.abs(sway));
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
                    if (p.y < h * 0.36) { p.y = h + Math.random() * 20; p.x = Math.random() * w; }
                } else if (mode === "aurora") {
                    p.y += Math.sin(time * 0.0012 + p.rot) * 7 * dt;
                    if (p.x > w + 16) p.x = -16;
                    else if (p.x < -16) p.x = w + 16;
                    if (p.y > h + 16) p.y = -16;
                    else if (p.y < -16) p.y = h + 16;
                } else {
                    if (p.y < -20) { p.y = h + 20; p.x = Math.random() * w; }
                    if (p.x < -20) p.x = w + 20;
                    if (p.x > w + 20) p.x = -20;
                }
                ctx.save();
                ctx.globalAlpha = p.alpha;
                const drawY = mode === "aurora"
                    ? ((p.y - scrollY) % (h + 32) + (h + 32)) % (h + 32) - 16
                    : p.y;
                ctx.translate(p.x, drawY);
                ctx.rotate(mode === "aurora" || mode === "rain" ? 0 : p.rot);
                ctx.fillStyle = colors[p.colorIdx];
                if (mode === "rain") {
                    ctx.strokeStyle = colors[0];
                    ctx.lineWidth = 1.1;
                    ctx.beginPath();
                    ctx.moveTo(0, 0);
                    ctx.lineTo(-4, 13);
                    ctx.stroke();
                } else if (mode === "leaves") {
                    ctx.beginPath();
                    ctx.moveTo(-p.size, 0);
                    ctx.quadraticCurveTo(0, -p.size * 0.65, p.size, 0);
                    ctx.quadraticCurveTo(0, p.size * 0.65, -p.size, 0);
                    ctx.fill();
                } else if (mode === "fire" || mode === "meadow") {
                    ctx.beginPath();
                    ctx.arc(0, 0, p.size, 0, Math.PI * 2);
                    ctx.fill();
                } else if (mode === "aurora") {
                    const twinkle = 0.72 + 0.28 * Math.sin(time * 0.0012 + p.rot * 1.7);
                    const radius = p.size * (1.15 + 0.12 * Math.sin(time * 0.0012 + p.rot));
                    ctx.globalAlpha = p.alpha * twinkle;
                    ctx.fillStyle = colors[p.colorIdx];
                    ctx.beginPath();
                    ctx.arc(0, 0, radius, 0, Math.PI * 2);
                    ctx.fill();
                }
                ctx.restore();
            }
            ambientCanvasFrame = requestAnimationFrame(draw);
        };
        ambientCanvasFrame = requestAnimationFrame(draw);
    }

    function updateAmbientFxMode(track, profile, state, allowAmbientCanvas, isIpadDevice = false) {
        const root = document.documentElement;
        const active = Boolean(allowAmbientCanvas && state.perfMode === "normal" && track && track.isPlaying && !isFullscreenActive());
        const genre = String((profile && profile.genre) || "").toLowerCase();
        const title = String((track && track.title) || "").toLowerCase();
        let mode = "aurora";
        if (/metal|hardcore|punk|rock/.test(genre + " " + title)) mode = "fire";
        else if (/indie|folk|lukthung|ลูกทุ่ง/.test(genre + " " + title)) mode = "leaves";
        else if (/sad|ballad|lofi|lo-fi|เศร้า/.test(genre + " " + title)) mode = "rain";
        else if (/chill|acoustic|relax|ambient/.test(genre + " " + title)) mode = "meadow";

        root.classList.toggle("ambient-fx-active", active);
        root.classList.remove(
            "ambient-fx-pop", "ambient-fx-rock", "ambient-fx-rain", "ambient-fx-dance",
            "ambient-fx-bokeh", "ambient-fx-fire", "ambient-fx-leaves", "ambient-fx-meadow", "ambient-fx-clouds", "ambient-fx-aurora"
        );
        if (active) root.classList.add("ambient-fx-" + mode);

        const palettes = {
            fire: ["#ff6b2b", "#ff2e63", "#ffc93c"],
            leaves: ["#e86a2c", "#f5b041", "#9b4dca"],
            rain: ["#2563eb", "#06b6d4", "#8b5cf6"],
            meadow: ["#10b981", "#38bdf8", "#facc15"],
            aurora: ["#ff3e9d", "#00d2ff", "#8b5cf6"]
        };
        const colors = palettes[mode];
        root.style.setProperty("--ambient-tint-a", colors[0]);
        root.style.setProperty("--ambient-tint-b", colors[1]);
        root.style.setProperty("--ambient-tint-c", colors[2]);
        setAmbientCanvasMode(active ? mode : "", state, allowAmbientCanvas, isIpadDevice);
    }

    function updatePulseState(state, detectTrackProfile, getThumbUrl, allowAmbientCanvas, isIpadDevice = false) {
        const track = state.nowPlaying;
        const root = document.documentElement;
        const aura = document.querySelector(".bg-music-aura");
        if (!track || isFullscreenActive()) {
            if (!track) root.classList.remove("artwork-monochrome");
            if (aura) aura.classList.remove("is-active");
            root.classList.remove("music-playing");
            root.style.setProperty("--music-aura-opacity", "0");
            updateAmbientFxMode(null, null, state, allowAmbientCanvas, isIpadDevice);
            return;
        }
        const profile = detectTrackProfile(track.title, track.channel);
        updateAmbientFxMode(track, profile, state, allowAmbientCanvas, isIpadDevice);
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
