// TermQ v13 Visual Engine — Vivid High-Contrast Aurora + PC Genre FX (Zero Ovals, Auto-Pause in Fullscreen)
(function () {
    const isSmartTvDevice = /SMART-TV|SmartTV|Tizen|Web0S|WebOS|BRAVIA|HbbTV|NetCast|Viera|GoogleTV|Android TV/i.test(navigator.userAgent || "");
    const artworkPaletteCache = new Map();
    let artworkPaletteRequestId = 0;
    const liquidCanvasWidth = 160;
    const liquidCanvasHeight = 160;
    const isLiquidBlobIpad = /iPad/i.test(navigator.userAgent || "")
        || ((/Macintosh|MacIntel/i.test(navigator.platform || navigator.userAgent || "")) && (navigator.maxTouchPoints || 0) > 1);
    const liquidBlobItems = [];
    let liquidBlobCanvas = null;
    let liquidBlobContext = null;
    let liquidBlobFrame = 0;
    let liquidBlobLastFrame = 0;
    let liquidBlobLastRender = 0;
    let liquidBlobLastVideoId = "";
    let liquidBlobColorTargets = [];
    let liquidBgColor = "#f8fafc";
    let liquidScrollPausedUntil = 0;
    let liquidScrollResumeTimer = 0;
    const liquidColorProbe = document.createElement("canvas");
    liquidColorProbe.width = liquidColorProbe.height = 1;
    const liquidColorProbeContext = liquidColorProbe.getContext("2d", { willReadFrequently: true });

    function getLiquidCanvasColors() {
        const rootStyle = getComputedStyle(document.documentElement);
        return ["a", "b", "c", "d"].map(key => rootStyle.getPropertyValue("--artwork-color-" + key).trim() || ["#ff3d91", "#3c9dff", "#9635ff", "#18c99a"]["abcd".indexOf(key)]);
    }

    function parseLiquidColor(value) {
        const context = liquidColorProbeContext;
        context.fillStyle = "#000";
        context.fillStyle = value;
        context.fillRect(0, 0, 1, 1);
        const pixel = context.getImageData(0, 0, 1, 1).data;
        return [pixel[0], pixel[1], pixel[2]];
    }

    function liquidColorCss(color, alpha = 1) {
        return "rgba(" + Math.round(color[0]) + "," + Math.round(color[1]) + "," + Math.round(color[2]) + "," + alpha + ")";
    }

    function randomLiquidBlobTarget(index) {
        let tx = 0.5;
        let ty = 0.5;
        for (let attempt = 0; attempt < 15; attempt++) {
            tx = -0.06 + Math.random() * 1.12;
            ty = -0.06 + Math.random() * 1.12;
            const spaced = liquidBlobItems.every((other, otherIndex) =>
                otherIndex === index || Math.hypot(tx - other.tx, ty - other.ty) >= 0.42
            );
            if (spaced) break;
        }
        return { tx, ty, tr: 0.92 + Math.random() * 0.26 };
    }

    function pickLiquidBlobTarget(item, index, now = performance.now()) {
        const target = randomLiquidBlobTarget(index);
        item.tx = target.tx;
        item.ty = target.ty;
        item.tr = target.tr;
        item.nextPickAt = now + 6000 + Math.random() * 3000;
    }

    function retargetAllLiquidBlobs(explicitColors) {
        const now = performance.now();
        liquidBlobItems.forEach((item, index) => pickLiquidBlobTarget(item, index, now));
        const rawColors = Array.isArray(explicitColors) && explicitColors.length >= 3 ? explicitColors : getLiquidCanvasColors();
        liquidBlobColorTargets = rawColors.slice(0, 4).map(parseLiquidColor);
    }

    function stopLiquidBlobMotion() {
        if (liquidBlobFrame) cancelAnimationFrame(liquidBlobFrame);
        liquidBlobFrame = 0;
        liquidBlobLastFrame = 0;
        liquidBlobLastRender = 0;
    }

    function liquidBlobAnimationFrame(now) {
        liquidBlobFrame = 0;
        if (document.hidden || document.documentElement.dataset.perf !== "normal") return;
        const minFrameInterval = isLiquidBlobIpad ? 1000 / 30 : 1000 / 50;
        if (liquidBlobLastRender && now - liquidBlobLastRender < minFrameInterval) {
            liquidBlobFrame = requestAnimationFrame(liquidBlobAnimationFrame);
            return;
        }
        const dt = liquidBlobLastFrame ? Math.min(isLiquidBlobIpad ? 0.033 : 0.05, (now - liquidBlobLastFrame) / 1000) : 0;
        liquidBlobLastFrame = now;
        liquidBlobLastRender = now;
        const ease = 1 - Math.exp(-dt * 0.48);
        if (isLiquidBlobIpad && now < liquidScrollPausedUntil) { liquidBlobFrame = requestAnimationFrame(liquidBlobAnimationFrame); return; }
        const bg = liquidBgColor;
        liquidBlobContext.clearRect(0, 0, liquidCanvasWidth, liquidCanvasHeight);
        liquidBlobContext.fillStyle = bg;
        liquidBlobContext.fillRect(0, 0, liquidCanvasWidth, liquidCanvasHeight);
        if (liquidBlobColorTargets.length !== 4) liquidBlobColorTargets = getLiquidCanvasColors().map(parseLiquidColor);
        if (liquidBlobColorTargets.length >= 3) {
            const isDarkTheme = document.documentElement.dataset.theme === "dark";
            const underlayAlpha = isDarkTheme ? 0.14 : 0.24;
            const underlay = liquidBlobContext.createLinearGradient(0, 0, liquidCanvasWidth, liquidCanvasHeight);
            underlay.addColorStop(0, liquidColorCss(liquidBlobColorTargets[0], underlayAlpha));
            underlay.addColorStop(0.5, liquidColorCss(liquidBlobColorTargets[1], underlayAlpha));
            underlay.addColorStop(1, liquidColorCss(liquidBlobColorTargets[2], underlayAlpha));
            liquidBlobContext.fillStyle = underlay;
            liquidBlobContext.fillRect(0, 0, liquidCanvasWidth, liquidCanvasHeight);
        }
        liquidBlobItems.forEach((item, index) => {
            if (now >= item.nextPickAt) pickLiquidBlobTarget(item, index, now);
            item.x += (item.tx - item.x) * ease;
            item.y += (item.ty - item.y) * ease;
            item.radius += (item.tr - item.radius) * ease;
            const current = item.color;
            const targetColor = liquidBlobColorTargets[index] || item.color;
            for (let channel = 0; channel < 3; channel++) current[channel] += (targetColor[channel] - current[channel]) * Math.min(1, ease * 1.8);
            const x = item.x * liquidCanvasWidth;
            const y = item.y * liquidCanvasHeight;
            const radius = item.radius * 135;
            const gradient = liquidBlobContext.createRadialGradient(x, y, 0, x, y, radius);
            gradient.addColorStop(0, liquidColorCss(current, 0.86));
            gradient.addColorStop(0.55, liquidColorCss(current, 0.44));
            gradient.addColorStop(1, liquidColorCss(current, 0));
            liquidBlobContext.fillStyle = gradient;
            liquidBlobContext.fillRect(0, 0, liquidCanvasWidth, liquidCanvasHeight);
        });
        liquidBlobFrame = requestAnimationFrame(liquidBlobAnimationFrame);
    }

    function syncLiquidBlobMotion() {
        if (isSmartTvDevice) {
            stopLiquidBlobMotion();
            return;
        }
        if (document.hidden || document.documentElement.dataset.perf !== "normal") {
            stopLiquidBlobMotion();
            return;
        }
        if (!liquidBlobCanvas) liquidBlobCanvas = document.getElementById("termq-liquid-canvas");
        if (!liquidBlobCanvas) return;
        if (!liquidBlobContext) {
            liquidBlobCanvas.width = liquidCanvasWidth;
            liquidBlobCanvas.height = liquidCanvasHeight;
            liquidBlobContext = liquidBlobCanvas.getContext("2d", { alpha: false });
        }
        if (!liquidBlobContext) return;
        if (liquidBlobItems.length !== 4) {
            const initialColors = getLiquidCanvasColors().map(parseLiquidColor);
            liquidBlobColorTargets = initialColors.map(color => color.slice());
            for (let index = 0; index < 4; index++) {
                const target = randomLiquidBlobTarget(index);
                liquidBlobItems.push({
                    x: target.tx, y: target.ty, radius: target.tr,
                    tx: target.tx, ty: target.ty, tr: target.tr,
                    nextPickAt: performance.now() + 6000 + Math.random() * 3000,
                    color: initialColors[index].slice()
                });
            }
        }
        if (!liquidBlobFrame) {
            liquidBlobLastFrame = 0;
            liquidBlobLastRender = 0;
            liquidBlobFrame = requestAnimationFrame(liquidBlobAnimationFrame);
        }
    }

    function initLiquidBlobMotion() {
        liquidBlobCanvas = document.getElementById("termq-liquid-canvas");
        const updateLiquidBgColor = () => {
            const style = getComputedStyle(document.documentElement);
            liquidBgColor = style.getPropertyValue("--bg-mid").trim() || (document.documentElement.dataset.theme === "dark" ? "#111827" : "#f8fafc");
        };
        updateLiquidBgColor();
        syncLiquidBlobMotion();
        document.addEventListener("visibilitychange", syncLiquidBlobMotion);
        if (isLiquidBlobIpad) {
            const pauseForScroll = () => {
                liquidScrollPausedUntil = performance.now() + 140;
                if (liquidScrollResumeTimer) clearTimeout(liquidScrollResumeTimer);
                liquidScrollResumeTimer = window.setTimeout(() => {
                    liquidScrollPausedUntil = 0; liquidBlobLastFrame = 0;
                    if (!liquidBlobFrame) syncLiquidBlobMotion();
                }, 145);
            };
            document.addEventListener("touchmove", pauseForScroll, { passive: true });
            window.addEventListener("scroll", pauseForScroll, { passive: true });
        }
        const themeObserver = new MutationObserver(records => {
            if (records.some(record => record.attributeName === "data-theme")) updateLiquidBgColor();
        });
        themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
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
            let triedFallback = false;
            img.onload = () => {
                try {
                    const canvas = document.createElement("canvas");
                    canvas.width = 40;
                    canvas.height = 40;
                    const ctx = canvas.getContext("2d", { willReadFrequently: true });
                    if (!ctx) throw new Error("Canvas unavailable");
                    const cropY = Math.round(img.naturalHeight * 0.13);
                    const cropH = Math.max(1, img.naturalHeight - cropY * 2);
                    ctx.drawImage(img, 0, cropY, img.naturalWidth, cropH, 0, 0, 40, 40);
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

                        if (max < 15) continue;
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
                        && (lowSaturationCount / sampleCount >= 0.70 || saturationTotal / sampleCount <= 0.15);
                    if (isMonochrome && luminances.length) {
                        const sortedLuma = [...luminances].sort((x, y) => x - y);
                        const at = (p) => sortedLuma[Math.min(sortedLuma.length - 1, Math.floor((sortedLuma.length - 1) * p))];
                        const gray = (value) => {
                            const n = Math.max(8, Math.min(248, Math.round(value)));
                            return `rgb(${n} ${n} ${n})`;
                        };
                        const low = at(0.18), mid = at(0.52), high = at(0.88);
                        const accentBucket = [...buckets.values()].sort((x, y) => y.vivid - x.vivid)[0];
                        let accent = null;
                        if (accentBucket && accentBucket.count >= Math.max(3, sampleCount * 0.015)) {
                            const ar = Math.round(accentBucket.r / accentBucket.count), ag = Math.round(accentBucket.g / accentBucket.count), ab = Math.round(accentBucket.b / accentBucket.count);
                            const amax = Math.max(ar, ag, ab), amin = Math.min(ar, ag, ab);
                            if ((amax ? (amax - amin) / amax : 0) <= 0.28) accent = `rgb(${ar} ${ag} ${ab})`;
                        }
                        resolve([gray(low * 0.72), gray(mid), gray(high), accent || gray((mid + high) / 2)]);
                        return;
                    }

                    // Favor colors that are both common in the artwork and reasonably vivid.
                    const ranked = [...buckets.values()].sort((a, b) =>
                        (b.count * (0.85 + (b.vivid / b.count) * 0.15)) -
                        (a.count * (0.85 + (a.vivid / a.count) * 0.15))
                    );
                    const selected = [];
                    const bucketColor = (item) => [item.r / item.count, item.g / item.count, item.b / item.count];
                    const colorHue = (color) => {
                        const [r, g, b] = color.map(value => value / 255);
                        const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min;
                        if (!delta) return 0;
                        let hue = max === r ? 60 * (((g - b) / delta) % 6)
                            : max === g ? 60 * ((b - r) / delta + 2)
                                : 60 * ((r - g) / delta + 4);
                        return (hue + 360) % 360;
                    };
                    const hueDistance = (a, b) => {
                        const diff = Math.abs(a - b) % 360;
                        return Math.min(diff, 360 - diff);
                    };
                    if (ranked.length) {
                        const primaryColor = bucketColor(ranked[0]);
                        selected.push(primaryColor);
                        const secondaryIndex = ranked.findIndex((item, index) => index > 0
                            && hueDistance(colorHue(primaryColor), colorHue(bucketColor(item))) >= 25
                            && Math.hypot(...bucketColor(item).map((value, channel) => value - primaryColor[channel])) > 32);
                        if (secondaryIndex > 0) selected.push(bucketColor(ranked[secondaryIndex]));
                        for (const item of ranked) {
                            const color = bucketColor(item);
                            const distinct = selected.every(c => Math.hypot(c[0] - color[0], c[1] - color[1], c[2] - color[2]) > 48);
                            if (distinct) selected.push(color);
                            if (selected.length === 4) break;
                        }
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
                    let enriched;
                    if (selected.length < 3) {
                        const [baseHue, baseSat, baseLight] = primary;
                        const clampLight = value => Math.max(0.10, Math.min(0.90, value));
                        enriched = [
                            hslToRgb([baseHue, Math.min(0.84, baseSat * 1.12), clampLight(baseLight)]),
                            hslToRgb([(baseHue + 32) % 360, Math.min(0.84, Math.max(0.42, baseSat)), clampLight(baseLight + 0.10)]),
                            hslToRgb([(baseHue - 36 + 360) % 360, Math.min(0.84, Math.max(0.42, baseSat)), clampLight(baseLight - 0.14)]),
                            hslToRgb([(baseHue + 18) % 360, Math.min(0.78, Math.max(0.34, baseSat * 0.82)), clampLight(baseLight + 0.14)])
                        ];
                    } else {
                        enriched = selected.slice(0, 4).map(color => {
                            const [hue, saturation, lightness] = rgbToHsl(color);
                            return hslToRgb([hue, Math.min(0.84, saturation * 1.12), Math.max(0.12, Math.min(0.88, lightness))]);
                        });
                        while (enriched.length < 4) {
                            const [baseHue, baseSat, baseLight] = rgbToHsl(enriched[0]);
                            const lightOffset = enriched.length % 2 === 0 ? -0.12 : 0.12;
                            const hueOffset = enriched.length % 2 === 0 ? -10 : 10;
                            enriched.push(hslToRgb([(baseHue + hueOffset + 360) % 360, Math.min(0.84, baseSat), Math.max(0.10, Math.min(0.90, baseLight + lightOffset))]));
                        }
                    }
                    resolve(enriched.map(([r, g, b]) => `rgb(${r} ${g} ${b})`));
                } catch {
                    resolve(fallbackArtworkPalette(track));
                }
            };
            img.onerror = () => {
                if (!triedFallback) {
                    triedFallback = true;
                    img.src = `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/mqdefault.jpg?termq_cors=1`;
                    return;
                }
                resolve(fallbackArtworkPalette(track));
            };
            const baseUrl = getThumbUrl(videoId);
            img.src = baseUrl + (baseUrl.includes("?") ? "&" : "?") + "termq_cors=1";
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
            if (videoId) liquidBlobLastVideoId = videoId;
            retargetAllLiquidBlobs(colors);
            root.style.setProperty("--ambient-tint-a", colors[0]);
            root.style.setProperty("--ambient-tint-b", colors[1]);
            root.style.setProperty("--ambient-tint-c", colors[2]);
        });
    }

    function setAmbientCanvasMode(mode, state, allowAmbientCanvas, isIpadDevice = false) {
        const canvas = document.getElementById("termq-ambient-canvas");
        if (isSmartTvDevice || !canvas || !allowAmbientCanvas || state.perfMode !== "normal" || !state.nowPlaying || !state.nowPlaying.isPlaying || !mode || isFullscreenActive()) {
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
            aurora: ["rgba(255,80,170,.24)", "rgba(0,210,255,.22)"], bubbles: ["rgba(90,190,245,.72)", "rgba(205,155,255,.68)", "rgba(255,165,205,.66)"]
        };
        const isDarkTheme = document.documentElement.getAttribute("data-theme") === "dark";
        const auroraPalette = isDarkTheme
            ? ["rgba(255,220,160,.82)", "rgba(255,190,210,.78)", "rgba(160,220,255,.78)", "rgba(255,240,210,.68)"]
            : ["rgba(235, 160, 45, .62)", "rgba(168, 108, 245, .52)", "rgba(240, 105, 165, .54)"];
        const colors = mode === "aurora" ? auroraPalette : (palettes[mode] || palettes.bubbles);
        const isDesktopMotion = window.matchMedia && window.matchMedia("(hover: hover) and (pointer: fine)").matches && !isIpadDevice && !/Android|iPhone|iPod|Mobile/i.test(navigator.userAgent || "");
        const showRichFx = isDesktopMotion || isIpadDevice;
        const count = mode === "aurora" ? (isIpadDevice ? 28 : 38) : mode === "rain" ? (isIpadDevice ? 68 : 105) : mode === "leaves" ? (isIpadDevice ? 24 : 34) : mode === "fire" ? (isIpadDevice ? 36 : 50) : mode === "wind" ? (isIpadDevice ? 20 : 30) : mode === "bubbles" ? (isIpadDevice ? 18 : 34) : (isIpadDevice ? 28 : 40);

        const seed = () => ({
            x: Math.random() * window.innerWidth,
            y: Math.random() * window.innerHeight,
            vx: mode === "rain" ? -42 : mode === "leaves" ? (Math.random() - 0.3) * 30 : mode === "aurora" ? (Math.random() - 0.5) * 10 : (Math.random() - 0.5) * 22,
            vy: mode === "rain" ? 270 + Math.random() * 170 : mode === "bubbles" ? -(10 + Math.random() * 18) : mode === "leaves" ? 32 + Math.random() * 42 : mode === "fire" ? -(42 + Math.random() * 78) : mode === "aurora" ? (Math.random() - 0.5) * 8 : -(12 + Math.random() * 22),
            size: mode === "bubbles" ? (isIpadDevice ? 6 + Math.random() * 13 : 8 + Math.random() * 16) : mode === "leaves" ? 7 + Math.random() * 7 : mode === "aurora" ? 1.4 + Math.random() * 1.8 : mode === "fire" ? 2 + Math.random() * 3.5 : 2 + Math.random() * 3,
            rot: Math.random() * 6.28,
            spin: (Math.random() - 0.5) * 1.6,
            alpha: mode === "aurora" ? 0.20 + Math.random() * 0.26 : mode === "bubbles" ? (isIpadDevice ? 0.16 + Math.random() * 0.16 : 0.24 + Math.random() * 0.20) : 0.34 + Math.random() * 0.44,
            colorIdx: mode === "aurora" ? Math.floor(Math.random() * (isDarkTheme ? 4 : 3)) : (Math.random() < 0.5 ? 0 : 1), depth: Math.random(), trailX: 0, trailY: 0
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

            if (mode === "fire" && showRichFx) {
                const g = ctx.createLinearGradient(0, h, 0, h * 0.48);
                g.addColorStop(0, "rgba(255,80,20,.40)");
                g.addColorStop(0.5, "rgba(255,145,35,.18)");
                g.addColorStop(1, "rgba(255,95,35,0)");
                ctx.fillStyle = g;
                ctx.fillRect(0, h * 0.56, w, h * 0.44);
                if (showRichFx) {
                    ctx.save(); ctx.strokeStyle = "rgba(255,190,100,.18)"; ctx.lineWidth = 2;
                    for (let heat = 0; heat < 5; heat++) {
                        const y = h * (.58 + heat * .065);
                        ctx.beginPath(); ctx.moveTo(0, y);
                        for (let x = 0; x <= w; x += 42) ctx.lineTo(x, y + Math.sin(time * .002 + x * .012 + heat) * 7);
                        ctx.stroke();
                    }
                    ctx.restore();
                }
            }
            if (mode === "wind" && showRichFx) {
                for (let band = 0; band < 9; band++) { const y = h * (.18 + band * .075) + Math.sin(time * .00055 + band) * 24; ctx.beginPath(); ctx.moveTo(-40, y); ctx.quadraticCurveTo(w * .32, y - 65 + Math.sin(time * .0007 + band) * 35, w * .58, y + 8); ctx.quadraticCurveTo(w * .82, y + 75, w + 40, y - 20); ctx.strokeStyle = "rgba(170,215,255,.13)"; ctx.lineWidth = 1.2 + (band % 3) * .5; ctx.stroke(); }
            }
            if (mode === "rain" && showRichFx) {
                const mistStartY = Math.floor(h * 0.42);
                const mistGrad = ctx.createLinearGradient(0, mistStartY, 0, h);
                mistGrad.addColorStop(0, "rgba(200, 220, 255, 0)");
                mistGrad.addColorStop(0.45, isDarkTheme ? "rgba(170, 200, 240, 0.06)" : "rgba(220, 235, 255, 0.08)");
                mistGrad.addColorStop(1, isDarkTheme ? "rgba(150, 185, 230, 0.16)" : "rgba(210, 228, 250, 0.18)");
                ctx.fillStyle = mistGrad;
                ctx.fillRect(0, mistStartY, w, h - mistStartY);
                for (let cloud = 0; cloud < 3; cloud++) {
                    const drift = ((time * (.006 + cloud * .002) + cloud * w * .46) % (w + 260)) - 130;
                    const fog = ctx.createRadialGradient(drift, h * (.78 + cloud * .06), 8, drift, h * (.78 + cloud * .06), w * .42);
                    fog.addColorStop(0, "rgba(190,215,240,.15)");
                    fog.addColorStop(1, "rgba(190,215,240,0)");
                    ctx.fillStyle = fog;
                    ctx.fillRect(0, 0, w, h);
                }
                ctx.strokeStyle = "rgba(170,205,235,.24)"; ctx.lineWidth = 1;
                for (let ripple = 0; ripple < 7; ripple++) { const rx = ((time * .035 + ripple * w / 7) % (w + 80)) - 40; const phase = (time * .0015 + ripple) % 1; ctx.globalAlpha = (1 - phase) * .35; ctx.beginPath(); ctx.ellipse(rx, h - 5, 3 + phase * 22, 1 + phase * 5, 0, 0, Math.PI * 2); ctx.stroke(); } ctx.globalAlpha = 1;
            }
            if (mode === "bubbles") {
                ctx.save(); ctx.globalCompositeOperation = "screen";
                for (let halo = 0; halo < 2; halo++) {
                    const y = h * (.72 + halo * .13) + Math.sin(time * .00035 + halo) * 12;
                    const glow = ctx.createLinearGradient(0, y - 55, 0, h);
                    glow.addColorStop(0, "rgba(150,205,245,0)");
                    glow.addColorStop(1, isDarkTheme ? "rgba(110,175,235,.10)" : "rgba(110,155,215,.09)");
                    ctx.fillStyle = glow; ctx.fillRect(0, y - 55, w, h - y + 55);
                }
                ctx.restore();
            }
            if (mode === "aurora" && showRichFx) {
                ctx.save(); ctx.globalCompositeOperation = "screen";
                for (let ribbon = 0; ribbon < 3; ribbon++) {
                    ctx.beginPath(); const base = h * (.22 + ribbon * .13);
                    ctx.moveTo(-20, base);
                    for (let x = 0; x <= w + 20; x += 36) ctx.lineTo(x, base + Math.sin(x * .004 + time * .00035 + ribbon) * (30 + ribbon * 10));
                    ctx.strokeStyle = ["rgba(80,220,210,.10)","rgba(160,120,255,.10)","rgba(255,110,190,.08)"][ribbon];
                    ctx.lineWidth = 24 - ribbon * 4; ctx.shadowBlur = isIpadDevice ? 0 : 28; ctx.shadowColor = isIpadDevice ? "transparent" : ctx.strokeStyle; ctx.stroke();
                }
                ctx.restore();
            }
            if (mode === "meadow") {
                const mg = ctx.createLinearGradient(0, h, 0, h * 0.84);
                mg.addColorStop(0, "rgba(25,145,80,.22)");
                mg.addColorStop(1, "rgba(25,145,80,0)");
                ctx.fillStyle = mg;
                ctx.fillRect(0, h * 0.84, w, h * 0.16);
                ctx.strokeStyle = "rgba(80,200,115,.36)";
                ctx.lineWidth = 1.4;
                for (let layer = 0; layer < 2; layer++) {
                    ctx.globalAlpha = layer ? .48 : 1; ctx.lineWidth = layer ? 2.1 : 1.2;
                    for (let x = -8; x < w + 12; x += layer ? 11 : 16) {
                        const sway = Math.sin(time * (layer ? .00125 : .0018) + x * .035) * (layer ? 13 : 8);
                        ctx.beginPath(); ctx.moveTo(x, h);
                        ctx.quadraticCurveTo(x + sway, h - (layer ? 18 : 26), x + sway * 1.6, h - (layer ? 38 : 54) - Math.abs(sway)); ctx.stroke();
                    }
                }
                ctx.globalAlpha = 1;
            }

            for (const p of ambientCanvasParticles) {
                p.trailX = p.x; p.trailY = p.y;
                p.x += p.vx * dt;
                p.y += p.vy * dt;
                p.rot += p.spin * dt;
                if (mode === "rain") {
                    if (showRichFx) p.vy = (270 + p.depth * 190) * (p.depth < .5 ? .78 : 1.18);
                    if (p.y > h + 16) { p.y = -16; p.x = Math.random() * (w + 120); }
                } else if (mode === "wind") {
                    p.x += (24 + Math.sin(time * .001 + p.rot) * 22) * dt; p.y += Math.sin(time * .0014 + p.rot) * 18 * dt;
                    if (p.x > w + 30) { p.x = -30; p.y = Math.random() * h; }
                } else if (mode === "leaves") {
                    p.x += Math.sin(time * 0.002 + p.rot) * 14 * dt;
                    if (p.y > h + 24) { p.y = -24; p.x = Math.random() * w; }
                    if (p.x < -30) p.x = w + 30;
                    if (p.x > w + 30) p.x = -30;
                } else if (mode === "fire") {
                    if (p.y < h * 0.36) { p.y = h + Math.random() * 20; p.x = Math.random() * w; }
                } else if (mode === "bubbles") {
                    p.x += Math.sin(time * .0008 + p.rot) * 7 * dt;
                    if (p.y < -p.size - 8) { p.y = h + p.size; p.x = Math.random() * w; }
                    if (p.x < -p.size) p.x = w + p.size;
                    if (p.x > w + p.size) p.x = -p.size;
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
                    ctx.lineWidth = isDesktopMotion ? (.7 + p.depth * 1.4) : 1.1;
                    ctx.beginPath();
                    ctx.moveTo(0, 0);
                    ctx.lineTo(-4, 13);
                    ctx.stroke();
                } else if (mode === "wind") {
                    ctx.strokeStyle = "rgba(185,225,255,.38)"; ctx.lineWidth = .8 + p.depth * 1.2; ctx.beginPath(); ctx.moveTo(-10, 0); ctx.quadraticCurveTo(0, -4 - p.size, 14 + p.size * 2, 0); ctx.stroke();
                    ctx.fillStyle = "rgba(255,210,220,.55)"; ctx.beginPath(); ctx.arc(14 + p.size * 2, 0, 1.5, 0, Math.PI * 2); ctx.fill();
                } else if (mode === "leaves") {
                    ctx.beginPath();
                    ctx.moveTo(-p.size, 0);
                    ctx.quadraticCurveTo(0, -p.size * 0.65, p.size, 0);
                    ctx.quadraticCurveTo(0, p.size * 0.65, -p.size, 0);
                    ctx.fill();
                } else if (mode === "fire" || mode === "meadow") {
                    if (mode === "fire" && showRichFx) { ctx.save(); ctx.globalAlpha = p.alpha * .42; ctx.strokeStyle = colors[0]; ctx.lineWidth = p.size * 1.2; ctx.beginPath(); ctx.moveTo(p.trailX - p.x, p.trailY - p.y); ctx.lineTo(0, 0); ctx.stroke(); ctx.restore(); }
                    ctx.beginPath();
                    ctx.arc(0, 0, p.size, 0, Math.PI * 2);
                    ctx.fill();
                } else if (mode === "bubbles") {
                    const pulse = 0.82 + 0.18 * Math.sin(time * .001 + p.rot);
                    const radius = p.size * (.92 + .08 * pulse);
                    ctx.fillStyle = isDarkTheme ? "rgba(190,225,255,.035)" : "rgba(255,255,255,.14)";
                    ctx.strokeStyle = isDarkTheme ? "rgba(180,225,255,.46)" : "rgba(110,160,215,.36)";
                    ctx.lineWidth = isIpadDevice ? (0.85 + p.depth * 0.45) : (1.05 + p.depth * 0.6);
                    ctx.beginPath(); ctx.arc(0, 0, radius, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
                    ctx.globalAlpha = Math.min(0.62, p.alpha * 1.15);
                    ctx.fillStyle = "rgba(255,255,255,.72)";
                    ctx.beginPath(); ctx.ellipse(-radius * .32, -radius * .38, Math.max(1.2, radius * .17), Math.max(2, radius * .28), -.45, 0, Math.PI * 2); ctx.fill();
                    ctx.globalAlpha = p.alpha * .6;
                    ctx.beginPath(); ctx.arc(radius * .42, radius * .35, Math.max(1, radius * .07), 0, Math.PI * 2); ctx.fill();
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
        const channel = String((track && track.channel) || "").toLowerCase();
        const tags = `${genre} ${title} ${channel}`;
        let mode = "bubbles";
        if (/rock|metal|punk|hardcore|ร็อก|ร็อค|big ass|bodyslam|potato|silly fools|clash|loso|cocktail|retrospect|sweet mullet|lomosonic|taitosmit|paradox|zeal|genierock/.test(tags)) mode = "fire";
        else if (/sad|ballad|lofi|lo-fi|เศร้า|อกหัก|ร้องไห้|เหงา|คิดถึง|ฝน|ฝุ่น|ไม่เคย|goodbye|three man down|tilly birds|bowkylion|jeff satur|billkin|nont tanont|atom/.test(tags)) mode = "rain";
        else if (/wind|sky|breeze|cloud|sea|ocean|ลม|ฟ้า|เมฆ|ทะเล|acoustic|chill/.test(tags)) mode = "wind";
        else if (/indie|folk|lukthung|ลูกทุ่ง|เพื่อชีวิต|tattoo colour|scrubb|polycat/.test(tags)) mode = "leaves";
        else if (/relax|ambient|nature|ป่า|หญ้า/.test(tags)) mode = "meadow";

        root.classList.toggle("ambient-fx-active", active);
        root.classList.remove(
            "ambient-fx-pop", "ambient-fx-rock", "ambient-fx-rain", "ambient-fx-dance",
            "ambient-fx-bokeh", "ambient-fx-wind", "ambient-fx-fire", "ambient-fx-leaves", "ambient-fx-meadow", "ambient-fx-clouds", "ambient-fx-aurora", "ambient-fx-bubbles"
        );
        if (active) root.classList.add("ambient-fx-" + mode);

        const palettes = {
            fire: ["#ff6b2b", "#ff2e63", "#ffc93c"],
            leaves: ["#e86a2c", "#f5b041", "#9b4dca"],
            rain: ["#2563eb", "#06b6d4", "#8b5cf6"],
            meadow: ["#10b981", "#38bdf8", "#facc15"],
            wind: ["#7dd3fc", "#c4b5fd", "#fbcfe8"],
            aurora: ["#ff3e9d", "#00d2ff", "#8b5cf6"], bubbles: ["#5bc0eb", "#a78bfa", "#f9a8d4"]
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
