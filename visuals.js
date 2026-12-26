// TermQ v70 Visual Engine — iPad 1:1 Aspect Ratio Fix + Dynamic Artwork-Tinted FX in Light Mode + PC Cursor Parallax + 5 New FX (Stars, Bokeh, Petals, Snow, Caustics; No Bubbles)
(function () {
    const isSmartTvDevice = /SMART-TV|SmartTV|Tizen|Web0S|WebOS|BRAVIA|HbbTV|NetCast|Viera|GoogleTV|Android TV/i.test(navigator.userAgent || "");
    const artworkPaletteCache = new Map();
    let artworkPaletteRequestId = 0;
    const liquidCanvasWidth = 160;
    const liquidCanvasHeight = 160;
    const isLiquidBlobIpad = /iPad/i.test(navigator.userAgent || "")
        || ((/Macintosh|MacIntel/i.test(navigator.platform || navigator.userAgent || "")) && (navigator.maxTouchPoints || 0) > 1);
    const isTouchScrollDevice = isLiquidBlobIpad || /Android|iPhone|iPod|Mobile/i.test(navigator.userAgent || "");
    const liquidBlobItems = [];
    let liquidBlobCanvas = null;
    let liquidBlobContext = null;
    let liquidBlobFrame = 0;
    let liquidBlobLastFrame = 0;
    let liquidBlobLastRender = 0;
    let liquidBlobLastVideoId = "";
    let liquidBlobColorTargets = [];
    let liquidBgColor = "#ffffff";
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

    function brightenForLightMode(color) {
        const r = color[0] / 255, g = color[1] / 255, b = color[2] / 255;
        const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min;
        let h = 0, s = 0, l = (max + min) / 2;
        if (delta !== 0) {
            s = delta / (1 - Math.abs(2 * l - 1));
            if (max === r) h = ((g - b) / delta) % 6;
            else if (max === g) h = (b - r) / delta + 2;
            else h = (r - g) / delta + 4;
            h /= 6;
            if (h < 0) h += 1;
        }
        s = s < 0.08 ? s : Math.min(0.92, Math.max(0.52, s * 1.25));
        l = Math.max(0.66, Math.min(0.80, l * 0.45 + 0.50));
        const c = (1 - Math.abs(2 * l - 1)) * s;
        const x = c * (1 - Math.abs((h * 6) % 2 - 1));
        const m = l - c / 2;
        let rr = 0, gg = 0, bb = 0;
        if (h < 1 / 6) { rr = c; gg = x; }
        else if (h < 2 / 6) { rr = x; gg = c; }
        else if (h < 3 / 6) { gg = c; bb = x; }
        else if (h < 4 / 6) { gg = x; bb = c; }
        else if (h < 5 / 6) { rr = x; bb = c; }
        else { rr = c; bb = x; }
        return [Math.round((rr + m) * 255), Math.round((gg + m) * 255), Math.round((bb + m) * 255)];
    }

    function mixRgb(c1, c2, ratio) {
        const t = Math.max(0, Math.min(1, ratio));
        return [
            Math.round(c1[0] * (1 - t) + c2[0] * t),
            Math.round(c1[1] * (1 - t) + c2[1] * t),
            Math.round(c1[2] * (1 - t) + c2[2] * t)
        ];
    }

    function liquidColorCss(color, alpha = 1) {
        return "rgba(" + Math.round(color[0]) + "," + Math.round(color[1]) + "," + Math.round(color[2]) + "," + alpha + ")";
    }

    function getArtworkRgbList() {
        if (liquidBlobColorTargets.length >= 3) {
            return liquidBlobColorTargets.slice(0, 3);
        }
        return getLiquidCanvasColors().slice(0, 3).map(parseLiquidColor);
    }

    function enforceParticleThemeContrast(rgb, isDarkTheme, mode, index = 0) {
        const r = Math.max(0, Math.min(255, rgb[0])) / 255;
        const g = Math.max(0, Math.min(255, rgb[1])) / 255;
        const b = Math.max(0, Math.min(255, rgb[2])) / 255;
        const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min;
        let h = 0, s = 0, l = (max + min) / 2;
        if (delta > 0) {
            s = delta / (1 - Math.abs(2 * l - 1));
            if (max === r) h = ((g - b) / delta) % 6;
            else if (max === g) h = (b - r) / delta + 2;
            else h = (r - g) / delta + 4;
            h = (h * 60 + 360) % 360;
        }
        if (isDarkTheme) {
            const whiteFx = mode === "snow" || mode === "stars";
            l = Math.max(whiteFx ? 0.88 : 0.76, Math.min(whiteFx ? 0.98 : 0.94, l));
            s = whiteFx ? Math.max(0.10, Math.min(0.45, s)) : Math.max(0.58, Math.min(0.95, s));
            h = (h + (index % 2 === 0 ? 32 : -32) + 360) % 360;
        } else {
            let minL = 0.22, maxL = 0.38;
            if (mode === "snow" || mode === "bokeh" || mode === "petals") { minL = 0.34; maxL = 0.46; }
            l = Math.max(minL, Math.min(maxL, l));
            s = Math.max(0.68, Math.min(0.94, s));
            h = (h + (index % 2 === 0 ? 38 : -38) + 360) % 360;
        }
        const chroma = (1 - Math.abs(2 * l - 1)) * s, hp = h / 60;
        const x = chroma * (1 - Math.abs((hp % 2) - 1)), m = l - chroma / 2;
        let rr = 0, gg = 0, bb = 0;
        if (hp < 1) { rr = chroma; gg = x; }
        else if (hp < 2) { rr = x; gg = chroma; }
        else if (hp < 3) { gg = chroma; bb = x; }
        else if (hp < 4) { gg = x; bb = chroma; }
        else if (hp < 5) { rr = x; bb = chroma; }
        else { rr = chroma; bb = x; }
        return [Math.round((rr + m) * 255), Math.round((gg + m) * 255), Math.round((bb + m) * 255)];
    }

    function getDynamicFxColors(mode, isDarkTheme) {
        const art = getArtworkRgbList();
        const themeHints = {
            fire: [[255, 95, 30], [255, 205, 70], [255, 130, 50]],
            leaves: [[225, 105, 40], [245, 180, 60], [185, 110, 55]],
            rain: [[95, 165, 255], [170, 210, 255], [120, 180, 245]],
            meadow: [[65, 215, 125], [255, 225, 105], [110, 220, 160]],
            stars: isDarkTheme ? [[255, 255, 255], [196, 220, 255], [255, 228, 185]] : [[120, 95, 215], [75, 145, 235], [225, 140, 75]],
            bokeh: [[255, 115, 185], [95, 195, 255], [255, 210, 115]],
            petals: [[255, 155, 195], [255, 195, 218], [245, 125, 175]],
            snow: isDarkTheme ? [[255, 255, 255], [215, 235, 255], [235, 245, 255]] : [[145, 185, 235], [180, 210, 248], [160, 195, 240]],
            caustics: [[95, 225, 255], [130, 245, 220], [115, 185, 255]],
            aurora: [[255, 220, 160], [255, 190, 210], [160, 220, 255]]
        };
        const hints = themeHints[mode] || themeHints.stars;
        const alphaMap = {
            fire: isDarkTheme ? [0.90, 0.86, 0.82] : [0.94, 0.90, 0.86],
            leaves: isDarkTheme ? [0.88, 0.84, 0.80] : [0.94, 0.90, 0.86],
            rain: isDarkTheme ? [0.78, 0.72, 0.74] : [0.82, 0.74, 0.76],
            meadow: isDarkTheme ? [0.86, 0.92, 0.84] : [0.90, 0.94, 0.86],
            stars: isDarkTheme ? [0.96, 0.92, 0.90] : [0.94, 0.90, 0.92],
            bokeh: isDarkTheme ? [0.48, 0.46, 0.44] : [0.50, 0.48, 0.46],
            petals: isDarkTheme ? [0.92, 0.88, 0.84] : [0.94, 0.90, 0.88],
            snow: isDarkTheme ? [0.96, 0.90, 0.92] : [0.94, 0.90, 0.92],
            caustics: isDarkTheme ? [0.50, 0.48, 0.46] : [0.50, 0.48, 0.46],
            aurora: isDarkTheme ? [0.92, 0.88, 0.86] : [0.90, 0.84, 0.86]
        };
        const alphas = (alphaMap[mode] || [0.75, 0.70, 0.65]).map(alpha => Math.min(0.94, alpha));
        const hintRatio = isDarkTheme ? 0.50 : 0.42;
        const rgbColors = [0, 1, 2].map((i) => {
            const blended = mixRgb(art[i % art.length], hints[i % hints.length], hintRatio);
            return enforceParticleThemeContrast(blended, isDarkTheme, mode, i);
        });
        return { rgb: rgbColors, css: rgbColors.map((color, i) => liquidColorCss(color, alphas[i])) };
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
        const minFrameInterval = isLiquidBlobIpad ? 1000 / 20 : 1000 / 50;
        if (liquidBlobLastRender && now - liquidBlobLastRender < minFrameInterval) {
            liquidBlobFrame = requestAnimationFrame(liquidBlobAnimationFrame);
            return;
        }
        const dt = liquidBlobLastFrame ? Math.min(isLiquidBlobIpad ? 0.033 : 0.05, (now - liquidBlobLastFrame) / 1000) : 0;
        liquidBlobLastFrame = now;
        liquidBlobLastRender = now;
        const ease = 1 - Math.exp(-dt * 0.48);
        const isDarkTheme = document.documentElement.dataset.theme === "dark";
        const bg = isDarkTheme ? liquidBgColor : "#FFFFFF";
        liquidBlobContext.fillStyle = bg;
        liquidBlobContext.fillRect(0, 0, liquidCanvasWidth, liquidCanvasHeight);
        if (liquidBlobColorTargets.length !== 4) liquidBlobColorTargets = getLiquidCanvasColors().map(parseLiquidColor);

        if (liquidBlobColorTargets.length >= 3) {
            const c0 = isDarkTheme ? liquidBlobColorTargets[0] : brightenForLightMode(liquidBlobColorTargets[0]);
            const c1 = isDarkTheme ? liquidBlobColorTargets[1] : brightenForLightMode(liquidBlobColorTargets[1]);
            const c2 = isDarkTheme ? liquidBlobColorTargets[2] : brightenForLightMode(liquidBlobColorTargets[2]);
            const underlayAlpha = isDarkTheme ? 0.14 : 0.24;
            const underlay = liquidBlobContext.createLinearGradient(0, 0, liquidCanvasWidth, liquidCanvasHeight);
            underlay.addColorStop(0, liquidColorCss(c0, underlayAlpha));
            underlay.addColorStop(0.5, liquidColorCss(c1, underlayAlpha));
            underlay.addColorStop(1, liquidColorCss(c2, underlayAlpha));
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
            for (let channel = 0; channel < 3; channel++) {
                current[channel] += (targetColor[channel] - current[channel]) * Math.min(1, ease * 1.8);
            }
            const drawColor = isDarkTheme ? current : brightenForLightMode(current);
            const x = item.x * liquidCanvasWidth;
            const y = item.y * liquidCanvasHeight;
            const radius = item.radius * 135;
            const gradient = liquidBlobContext.createRadialGradient(x, y, 0, x, y, radius);
            gradient.addColorStop(0, liquidColorCss(drawColor, isDarkTheme ? 0.86 : 0.78));
            gradient.addColorStop(0.55, liquidColorCss(drawColor, isDarkTheme ? 0.44 : 0.42));
            gradient.addColorStop(1, liquidColorCss(drawColor, 0));
            liquidBlobContext.fillStyle = gradient;
            liquidBlobContext.fillRect(0, 0, liquidCanvasWidth, liquidCanvasHeight);
        });


        liquidBlobFrame = requestAnimationFrame(liquidBlobAnimationFrame);
    }

    function syncLiquidBlobMotion() {
        if (isSmartTvDevice || document.hidden || document.documentElement.dataset.perf !== "normal") {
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
            liquidBgColor = style.getPropertyValue("--bg-mid").trim() || (document.documentElement.dataset.theme === "dark" ? "#111827" : "#FFFFFF");
        };
        updateLiquidBgColor();
        syncLiquidBlobMotion();
        document.addEventListener("visibilitychange", syncLiquidBlobMotion);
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

    // Ambient Canvas & PC Cursor Parallax State
    let ambientCanvasMode = "";
    let ambientCanvasFrame = 0;
    let ambientCanvasLastTime = 0;
    let ambientCanvasParticles = [];
    let ambientShootingStars = [];
    let ambientNextMeteorAt = 0;
    let ambientCanvasResizeHandler = null;
    let ambientCanvasOrientationHandler = null;
    let lastAmbientArgs = null;
    let parallaxTargetX = 0;
    let parallaxTargetY = 0;
    let parallaxX = 0;
    let parallaxY = 0;
    let parallaxBound = false;

    function bindPcCursorParallax() {
        if (parallaxBound) return;
        const finePointer = window.matchMedia && window.matchMedia("(hover: hover) and (pointer: fine)").matches;
        const mobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "");
        if (!finePointer || mobileUa || isSmartTvDevice) return;
        parallaxBound = true;
        window.addEventListener("pointermove", (e) => {
            const nx = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 2;
            const ny = (e.clientY / Math.max(1, window.innerHeight) - 0.5) * 2;
            parallaxTargetX = Math.max(-1, Math.min(1, nx)) * 5.5;
            parallaxTargetY = Math.max(-1, Math.min(1, ny)) * 5.5;
        }, { passive: true });
        window.addEventListener("pointerleave", () => {
            parallaxTargetX = 0;
            parallaxTargetY = 0;
        }, { passive: true });
    }

    function isFullscreenActive() {
        return Boolean(document.fullscreenElement || document.webkitFullscreenElement);
    }

    function fallbackArtworkPalette(track) {
        const key = String((track && (track.videoId || track.instanceId || track.title)) || "termq");
        let hue = 0;
        for (let i = 0; i < key.length; i++) hue = (hue * 31 + key.charCodeAt(i)) % 360;
        return [
            `hsl(${hue} 92% 62%)`,
            `hsl(${(hue + 88) % 360} 88% 60%)`,
            `hsl(${(hue + 185) % 360} 90% 64%)`,
            `hsl(${(hue + 275) % 360} 86% 62%)`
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
                    canvas.width = 48;
                    canvas.height = 48;
                    const ctx = canvas.getContext("2d", { willReadFrequently: true });
                    if (!ctx) throw new Error("Canvas unavailable");

                    const cropY = Math.round(img.naturalHeight * 0.13);
                    const cropH = Math.max(1, img.naturalHeight - cropY * 2);
                    ctx.drawImage(img, 0, cropY, img.naturalWidth, cropH, 0, 0, 48, 48);
                    const pixels = ctx.getImageData(0, 0, 48, 48).data;
                    const buckets = new Map();
                    const luminances = [];
                    let sampleCount = 0;
                    let lowSaturationCount = 0;
                    let saturationTotal = 0;

                    for (let i = 0; i < pixels.length; i += 4) {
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
                        resolve([gray(low * 0.72), gray(mid), gray(high), gray((mid + high) / 2)]);
                        return;
                    }

                    const ranked = [...buckets.values()].sort((a, b) =>
                        (b.count * (0.85 + (b.vivid / b.count) * 0.15)) -
                        (a.count * (0.85 + (a.vivid / a.count) * 0.15))
                    );
                    const selected = [];
                    const bucketColor = (item) => [item.r / item.count, item.g / item.count, item.b / item.count];
                    const colorHue = (color) => {
                        const [r, g, b] = color.map(v => v / 255);
                        const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min;
                        if (!delta) return 0;
                        const hue = max === r ? 60 * (((g - b) / delta) % 6)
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
                        const secondaryIndex = ranked.findIndex((item, idx) => idx > 0
                            && hueDistance(colorHue(primaryColor), colorHue(bucketColor(item))) >= 28
                            && Math.hypot(...bucketColor(item).map((v, c) => v - primaryColor[c])) > 34);
                        if (secondaryIndex > 0) selected.push(bucketColor(ranked[secondaryIndex]));
                        for (const item of ranked) {
                            const color = bucketColor(item);
                            const distinct = selected.every(c => Math.hypot(c[0] - color[0], c[1] - color[1], c[2] - color[2]) > 48);
                            if (distinct) selected.push(color);
                            if (selected.length === 4) break;
                        }
                    }
                    if (!selected.length) selected.push([140, 140, 160]);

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
                        const rgb = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x]
                            : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
                        return rgb.map(v => Math.round((v + m) * 255));
                    };

                    const [baseHue, baseSat, baseLight] = rgbToHsl(selected[0]);
                    const clampLight = v => Math.max(0.16, Math.min(0.88, v));
                    let enriched;
                    if (selected.length < 3) {
                        enriched = [
                            hslToRgb([baseHue, Math.min(0.86, baseSat * 1.12), clampLight(baseLight)]),
                            hslToRgb([(baseHue + 36) % 360, Math.min(0.84, Math.max(0.45, baseSat)), clampLight(baseLight + 0.10)]),
                            hslToRgb([(baseHue - 42 + 360) % 360, Math.min(0.84, Math.max(0.45, baseSat)), clampLight(baseLight - 0.10)]),
                            hslToRgb([(baseHue + 20) % 360, Math.min(0.78, Math.max(0.36, baseSat * 0.85)), clampLight(baseLight + 0.16)])
                        ];
                    } else {
                        enriched = selected.slice(0, 4).map(color => {
                            const [h, s, l] = rgbToHsl(color);
                            return hslToRgb([h, Math.min(0.86, s * 1.12), clampLight(l)]);
                        });
                        while (enriched.length < 4) {
                            const offsetHue = enriched.length % 2 === 0 ? -32 : 32;
                            enriched.push(hslToRgb([(baseHue + offsetHue + 360) % 360, Math.min(0.84, baseSat), clampLight(baseLight + 0.12)]));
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
            const applyPalette = () => {
                if (requestId !== artworkPaletteRequestId || String(getCurrentVideoId() || "") !== videoId) return;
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
            };
            if (document.hidden) applyPalette();
            else requestAnimationFrame(applyPalette);
        });
    }

    function cleanupAmbientResizeListeners() {
        if (ambientCanvasResizeHandler) {
            window.removeEventListener("resize", ambientCanvasResizeHandler);
            if (window.visualViewport) window.visualViewport.removeEventListener("resize", ambientCanvasResizeHandler);
            ambientCanvasResizeHandler = null;
        }
        if (ambientCanvasOrientationHandler) {
            window.removeEventListener("orientationchange", ambientCanvasOrientationHandler);
            ambientCanvasOrientationHandler = null;
        }
    }

    function setAmbientCanvasMode(mode, state, allowAmbientCanvas, isIpadDevice = false) {
        lastAmbientArgs = { mode, state, allowAmbientCanvas, isIpadDevice };
        const canvas = document.getElementById("termq-ambient-canvas");
        if (isSmartTvDevice || !canvas || !allowAmbientCanvas || state.perfMode !== "normal" || !state.nowPlaying || !state.nowPlaying.isPlaying || !mode || isFullscreenActive()) {
            if (ambientCanvasFrame) cancelAnimationFrame(ambientCanvasFrame);
            ambientCanvasFrame = 0;
            ambientCanvasMode = "";
            ambientCanvasParticles = [];
            ambientShootingStars = [];
            const c = canvas && canvas.getContext("2d");
            if (c) c.clearRect(0, 0, canvas.width, canvas.height);
            cleanupAmbientResizeListeners();
            return;
        }
        if (ambientCanvasMode === mode && ambientCanvasFrame) return;
        if (ambientCanvasFrame) cancelAnimationFrame(ambientCanvasFrame);
        ambientCanvasMode = mode;
        ambientCanvasLastTime = 0;
        ambientCanvasParticles = [];
        ambientShootingStars = [];
        ambientNextMeteorAt = performance.now() + 2600 + Math.random() * 3500;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        bindPcCursorParallax();

        let canvasCssWidth = 0;
        let canvasCssHeight = 0;
        const resize = (force = false) => {
            const rect = canvas.getBoundingClientRect();
            const nextWidth = Math.max(1, Math.round(Math.max(rect.width || 0, window.innerWidth || 0)));
            const nextHeight = Math.max(1, Math.round(Math.max(rect.height || 0, window.innerHeight || 0)));
            if (!force && isTouchScrollDevice && nextWidth === canvasCssWidth && Math.abs(nextHeight - canvasCssHeight) <= 140) return;
            canvasCssWidth = nextWidth;
            canvasCssHeight = nextHeight;
            const dpr = isIpadDevice ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);
            canvas.width = Math.max(1, Math.round(canvasCssWidth * dpr));
            canvas.height = Math.max(1, Math.round(canvasCssHeight * dpr));
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        };
        cleanupAmbientResizeListeners();
        resize();
        ambientCanvasResizeHandler = resize;
        window.addEventListener("resize", resize, { passive: true });
        ambientCanvasOrientationHandler = () => {
            resize();
            window.setTimeout(() => resize(true), 250);
        };
        window.addEventListener("orientationchange", ambientCanvasOrientationHandler, { passive: true });
        if (window.visualViewport && !isTouchScrollDevice) {
            window.visualViewport.addEventListener("resize", resize, { passive: true });
        }

        const isDesktopMotion = window.matchMedia && window.matchMedia("(hover: hover) and (pointer: fine)").matches && !isIpadDevice && !/Android|iPhone|iPod|Mobile/i.test(navigator.userAgent || "");
        const showRichFx = isDesktopMotion || isIpadDevice;

        const countMap = {
            rain: isIpadDevice ? 64 : 100,
            fire: isIpadDevice ? 34 : 48,
            leaves: isIpadDevice ? 22 : 34,
            meadow: isIpadDevice ? 26 : 38,
            stars: isIpadDevice ? 48 : 82,
            bokeh: isIpadDevice ? 18 : 30,
            petals: isIpadDevice ? 24 : 38,
            snow: isIpadDevice ? 46 : 78,
            caustics: isIpadDevice ? 20 : 32,
            aurora: isIpadDevice ? 26 : 38
        };
        const count = countMap[mode] || 36;

        const seed = () => {
            const depth = Math.random();
            const isNear = depth >= 0.52;
            const dir = Math.random() < 0.5 ? -1 : 1;
            return {
                x: Math.random() * canvasCssWidth,
                y: Math.random() * canvasCssHeight,
                vx: mode === "rain" ? -42
                    : mode === "bokeh" ? dir * (6 + depth * 14)
                    : mode === "petals" ? (14 + Math.random() * 24) * (Math.random() < 0.7 ? 1 : -1)
                    : mode === "snow" ? (Math.random() - 0.5) * (isNear ? 24 : 10)
                    : mode === "stars" ? (Math.random() - 0.5) * 3
                    : mode === "caustics" ? (Math.random() - 0.5) * 14
                    : mode === "leaves" ? (Math.random() - 0.3) * 30
                    : (Math.random() - 0.5) * 14,
                vy: mode === "rain" ? 270 + Math.random() * 170
                    : mode === "bokeh" ? -(4 + Math.random() * 12)
                    : mode === "petals" ? 24 + Math.random() * 34
                    : mode === "snow" ? (isNear ? 48 + Math.random() * 34 : 16 + Math.random() * 18)
                    : mode === "stars" ? (Math.random() - 0.5) * 3
                    : mode === "caustics" ? -(6 + Math.random() * 12)
                    : mode === "leaves" ? 32 + Math.random() * 42
                    : mode === "fire" ? -(42 + Math.random() * 78)
                    : -(10 + Math.random() * 18),
                size: mode === "bokeh" ? (isNear ? 26 + Math.random() * 34 : 10 + Math.random() * 16)
                    : mode === "petals" ? 5.5 + Math.random() * 5.5
                    : mode === "snow" ? (isNear ? 3.2 + Math.random() * 3.0 : 1.2 + Math.random() * 1.4)
                    : mode === "stars" ? 0.9 + depth * 2.1
                    : mode === "caustics" ? 2 + Math.random() * 3
                    : mode === "leaves" ? 7 + Math.random() * 7
                    : mode === "fire" ? 2 + Math.random() * 3.5
                    : 1.6 + Math.random() * 2.2,
                rot: Math.random() * Math.PI * 2,
                spin: (Math.random() - 0.5) * (mode === "petals" ? 2.4 : 1.5),
                flipPhase: Math.random() * Math.PI * 2,
                flipSpeed: 1.4 + Math.random() * 2.2,
                alpha: mode === "bokeh" ? (isNear ? 0.16 + Math.random() * 0.16 : 0.24 + Math.random() * 0.20)
                    : mode === "snow" ? (isNear ? 0.45 + Math.random() * 0.35 : 0.28 + Math.random() * 0.28)
                    : mode === "stars" ? 0.35 + Math.random() * 0.55
                    : 0.32 + Math.random() * 0.42,
                colorIdx: Math.floor(Math.random() * 3),
                depth,
                trailX: 0,
                trailY: 0
            };
        };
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
            const w = canvasCssWidth;
            const h = canvasCssHeight;
            const scrollY = window.scrollY || window.pageYOffset || 0;
            const darkNow = document.documentElement.getAttribute("data-theme") === "dark";
            const fxPalette = getDynamicFxColors(mode, darkNow);
            const colors = fxPalette.css;
            const rgbColors = fxPalette.rgb;

            if (isDesktopMotion) {
                const pEase = 1 - Math.exp(-dt * 6);
                parallaxX += (parallaxTargetX - parallaxX) * pEase;
                parallaxY += (parallaxTargetY - parallaxY) * pEase;
            } else {
                parallaxX = 0;
                parallaxY = 0;
            }

            ctx.clearRect(0, 0, w, h);

            // Background atmospheric layers per theme (all gradients start at alpha 0 on edges & follow artwork colors)
            if (mode === "fire" && showRichFx) {
                const startY = Math.floor(h * 0.50);
                const g = ctx.createLinearGradient(0, startY, 0, h);
                g.addColorStop(0, liquidColorCss(rgbColors[0], 0));
                g.addColorStop(0.55, liquidColorCss(rgbColors[1], darkNow ? 0.16 : 0.10));
                g.addColorStop(1, liquidColorCss(rgbColors[0], darkNow ? 0.34 : 0.20));
                ctx.fillStyle = g;
                ctx.fillRect(0, startY, w, h - startY);
            }

            if (mode === "rain" && showRichFx) {
                const mistStartY = Math.floor(h * 0.44);
                const mistGrad = ctx.createLinearGradient(0, mistStartY, 0, h);
                mistGrad.addColorStop(0, liquidColorCss(rgbColors[0], 0));
                mistGrad.addColorStop(0.45, liquidColorCss(rgbColors[1], darkNow ? 0.05 : 0.06));
                mistGrad.addColorStop(1, liquidColorCss(rgbColors[0], darkNow ? 0.14 : 0.13));
                ctx.fillStyle = mistGrad;
                ctx.fillRect(0, mistStartY, w, h - mistStartY);
                ctx.strokeStyle = liquidColorCss(rgbColors[1], 0.24);
                ctx.lineWidth = 1;
                for (let ripple = 0; ripple < 6; ripple++) {
                    const rx = ((time * 0.032 + ripple * w / 6) % (w + 80)) - 40;
                    const phase = (time * 0.0014 + ripple) % 1;
                    ctx.globalAlpha = (1 - phase) * 0.32;
                    ctx.beginPath();
                    ctx.ellipse(rx, h - 5, 3 + phase * 20, 1 + phase * 4.5, 0, 0, Math.PI * 2);
                    ctx.stroke();
                }
                ctx.globalAlpha = 1;
            }

            if (mode === "caustics" && showRichFx) {
                ctx.save();
                ctx.globalCompositeOperation = darkNow ? "screen" : "source-over";
                for (let band = 0; band < 4; band++) {
                    ctx.beginPath();
                    const baseY = h * (0.18 + band * 0.21) - parallaxY * (0.4 + band * 0.2);
                    ctx.moveTo(-40, baseY);
                    for (let x = -40; x <= w + 40; x += 34) {
                        const wave = Math.sin(x * 0.008 + time * 0.0009 + band * 1.4) * 22
                            + Math.cos(x * 0.014 - time * 0.0006 + band) * 10;
                        ctx.lineTo(x - parallaxX * 0.5, baseY + wave);
                    }
                    ctx.strokeStyle = colors[band % colors.length];
                    ctx.lineWidth = 18 - band * 2.5;
                    ctx.lineCap = "round";
                    ctx.stroke();
                }
                ctx.restore();
            }

            if (mode === "meadow") {
                const startY = Math.floor(h * 0.84);
                const mg = ctx.createLinearGradient(0, startY, 0, h);
                mg.addColorStop(0, liquidColorCss(rgbColors[0], 0));
                mg.addColorStop(1, liquidColorCss(rgbColors[0], darkNow ? 0.20 : 0.14));
                ctx.fillStyle = mg;
                ctx.fillRect(0, startY, w, h - startY);
                ctx.strokeStyle = liquidColorCss(rgbColors[0], darkNow ? 0.34 : 0.28);
                for (let layer = 0; layer < 2; layer++) {
                    ctx.globalAlpha = layer ? 0.45 : 0.9;
                    ctx.lineWidth = layer ? 2.0 : 1.2;
                    for (let x = -8; x < w + 12; x += layer ? 12 : 17) {
                        const sway = Math.sin(time * (layer ? 0.00125 : 0.0018) + x * 0.035) * (layer ? 12 : 7);
                        ctx.beginPath();
                        ctx.moveTo(x, h);
                        ctx.quadraticCurveTo(x + sway, h - (layer ? 18 : 26), x + sway * 1.5, h - (layer ? 36 : 52) - Math.abs(sway));
                        ctx.stroke();
                    }
                }
                ctx.globalAlpha = 1;
            }

            // Shooting stars for "stars" theme
            if (mode === "stars" && showRichFx) {
                if (time >= ambientNextMeteorAt && ambientShootingStars.length < 2) {
                    ambientNextMeteorAt = time + 3400 + Math.random() * 4800;
                    ambientShootingStars.push({
                        x: w * (0.25 + Math.random() * 0.7),
                        y: h * (0.04 + Math.random() * 0.35),
                        vx: -(460 + Math.random() * 240),
                        vy: 180 + Math.random() * 140,
                        life: 0,
                        maxLife: 0.65 + Math.random() * 0.35
                    });
                }
                for (let i = ambientShootingStars.length - 1; i >= 0; i--) {
                    const m = ambientShootingStars[i];
                    m.life += dt;
                    m.x += m.vx * dt;
                    m.y += m.vy * dt;
                    const progress = m.life / m.maxLife;
                    if (progress >= 1) {
                        ambientShootingStars.splice(i, 1);
                        continue;
                    }
                    const fade = Math.sin(progress * Math.PI);
                    const tailX = m.x - m.vx * 0.14;
                    const tailY = m.y - m.vy * 0.14;
                    const mg = ctx.createLinearGradient(m.x, m.y, tailX, tailY);
                    mg.addColorStop(0, darkNow ? `rgba(255,255,255,${0.9 * fade})` : liquidColorCss(rgbColors[0], 0.72 * fade));
                    mg.addColorStop(1, liquidColorCss(rgbColors[0], 0));
                    ctx.save();
                    ctx.strokeStyle = mg;
                    ctx.lineWidth = 2;
                    ctx.lineCap = "round";
                    ctx.beginPath();
                    ctx.moveTo(m.x, m.y);
                    ctx.lineTo(tailX, tailY);
                    ctx.stroke();
                    ctx.restore();
                }
            }

            // Particle Loop
            for (const p of ambientCanvasParticles) {
                p.trailX = p.x;
                p.trailY = p.y;
                const resetTrailAfterWrap = () => { p.trailX = p.x; p.trailY = p.y; };
                p.x += p.vx * dt;
                p.y += p.vy * dt;
                p.rot += p.spin * dt;
                p.flipPhase += p.flipSpeed * dt;

                if (mode === "rain") {
                    if (showRichFx) p.vy = (270 + p.depth * 190) * (p.depth < 0.5 ? 0.78 : 1.18);
                    if (p.y > h + 16) { p.y = -16; p.x = Math.random() * (w + 120); resetTrailAfterWrap(); }
                } else if (mode === "leaves" || mode === "petals") {
                    p.x += Math.sin(time * 0.0018 + p.rot) * (mode === "petals" ? 18 : 14) * dt;
                    if (p.y > h + 24) { p.y = -24; p.x = Math.random() * w; resetTrailAfterWrap(); }
                    if (p.x < -30) { p.x = w + 30; resetTrailAfterWrap(); }
                    if (p.x > w + 30) { p.x = -30; resetTrailAfterWrap(); }
                } else if (mode === "snow") {
                    p.x += Math.sin(time * 0.0012 + p.rot) * (p.depth >= 0.52 ? 16 : 7) * dt;
                    if (p.y > h + 16) { p.y = -16; p.x = Math.random() * w; resetTrailAfterWrap(); }
                    if (p.x < -20) { p.x = w + 20; resetTrailAfterWrap(); }
                    if (p.x > w + 20) { p.x = -20; resetTrailAfterWrap(); }
                } else if (mode === "fire") {
                    if (p.y < h * 0.36) { p.y = h + Math.random() * 20; p.x = Math.random() * w; resetTrailAfterWrap(); }
                } else if (mode === "bokeh") {
                    if (p.y < -p.size - 20) { p.y = h + p.size + 16; p.x = Math.random() * w; resetTrailAfterWrap(); }
                    if (p.x < -p.size - 20) { p.x = w + p.size + 16; resetTrailAfterWrap(); }
                    if (p.x > w + p.size + 20) { p.x = -p.size - 16; resetTrailAfterWrap(); }
                } else {
                    if (p.x > w + 20) { p.x = -20; resetTrailAfterWrap(); }
                    else if (p.x < -20) { p.x = w + 20; resetTrailAfterWrap(); }
                    if (p.y > h + 20) { p.y = -20; resetTrailAfterWrap(); }
                    else if (p.y < -20) { p.y = h + 20; resetTrailAfterWrap(); }
                }

                const trailDx = p.trailX - p.x;
                const trailDy = p.trailY - p.y;
                const pScale = 0.35 + p.depth * 0.85;
                const drawX = p.x - parallaxX * pScale;
                const baseDrawY = mode === "aurora" || mode === "stars"
                    ? ((p.y - scrollY * 0.15) % (h + 32) + (h + 32)) % (h + 32) - 16
                    : p.y;
                const drawY = baseDrawY - parallaxY * pScale;

                ctx.save();
                ctx.globalAlpha = p.alpha;
                ctx.globalCompositeOperation = darkNow && (mode === "stars" || mode === "fire" || mode === "bokeh" || mode === "caustics")
                    ? "screen" : "source-over";
                ctx.translate(drawX, drawY);
                ctx.fillStyle = colors[p.colorIdx % colors.length];

                if (mode === "rain") {
                    ctx.strokeStyle = colors[0];
                    ctx.lineWidth = isDesktopMotion ? (0.7 + p.depth * 1.4) : 1.1;
                    ctx.beginPath();
                    ctx.moveTo(0, 0);
                    ctx.lineTo(-4, 13);
                    ctx.stroke();
                } else if (mode === "stars") {
                    const twinkle = 0.45 + 0.55 * Math.sin(time * 0.0022 + p.rot * 2.5);
                    ctx.globalAlpha = p.alpha * twinkle;
                    ctx.beginPath();
                    ctx.arc(0, 0, p.size, 0, Math.PI * 2);
                    ctx.fill();
                    if (p.depth > 0.72) {
                        ctx.strokeStyle = colors[p.colorIdx % colors.length];
                        ctx.lineWidth = 0.8;
                        const arm = p.size * 2.6;
                        ctx.beginPath();
                        ctx.moveTo(-arm, 0); ctx.lineTo(arm, 0);
                        ctx.moveTo(0, -arm); ctx.lineTo(0, arm);
                        ctx.stroke();
                    }
                } else if (mode === "bokeh") {
                    const grad = ctx.createRadialGradient(0, 0, p.size * 0.15, 0, 0, p.size);
                    grad.addColorStop(0, colors[p.colorIdx % colors.length]);
                    grad.addColorStop(0.75, colors[p.colorIdx % colors.length]);
                    grad.addColorStop(1, liquidColorCss(rgbColors[p.colorIdx % rgbColors.length], 0));
                    ctx.fillStyle = grad;
                    ctx.beginPath();
                    ctx.arc(0, 0, p.size, 0, Math.PI * 2);
                    ctx.fill();
                } else if (mode === "petals") {
                    ctx.rotate(p.rot);
                    const flipScale = 0.35 + 0.65 * Math.abs(Math.cos(p.flipPhase));
                    ctx.scale(1, flipScale);
                    ctx.beginPath();
                    ctx.moveTo(0, -p.size);
                    ctx.bezierCurveTo(p.size * 0.9, -p.size * 0.6, p.size * 0.8, p.size * 0.6, 0, p.size);
                    ctx.bezierCurveTo(-p.size * 0.8, p.size * 0.6, -p.size * 0.9, -p.size * 0.6, 0, -p.size);
                    ctx.fill();
                } else if (mode === "snow") {
                    if (p.depth >= 0.52) {
                        const sg = ctx.createRadialGradient(0, 0, 0, 0, 0, p.size * 1.45);
                        sg.addColorStop(0, colors[0]);
                        sg.addColorStop(1, liquidColorCss(rgbColors[0], 0));
                        ctx.fillStyle = sg;
                        ctx.beginPath();
                        ctx.arc(0, 0, p.size * 1.45, 0, Math.PI * 2);
                        ctx.fill();
                    } else {
                        ctx.beginPath();
                        ctx.arc(0, 0, p.size, 0, Math.PI * 2);
                        ctx.fill();
                    }
                } else if (mode === "caustics") {
                    const shimmer = 0.5 + 0.5 * Math.sin(time * 0.002 + p.rot);
                    ctx.globalAlpha = p.alpha * shimmer;
                    ctx.beginPath();
                    ctx.arc(0, 0, p.size, 0, Math.PI * 2);
                    ctx.fill();
                } else if (mode === "leaves") {
                    ctx.rotate(p.rot);
                    ctx.beginPath();
                    ctx.moveTo(-p.size, 0);
                    ctx.quadraticCurveTo(0, -p.size * 0.65, p.size, 0);
                    ctx.quadraticCurveTo(0, p.size * 0.65, -p.size, 0);
                    ctx.fill();
                } else if (mode === "fire" || mode === "meadow") {
                    if (mode === "fire" && showRichFx && trailDx * trailDx + trailDy * trailDy < 1600) {
                        ctx.save();
                        ctx.globalAlpha = p.alpha * 0.42;
                        ctx.strokeStyle = colors[0];
                        ctx.lineWidth = p.size * 1.15;
                        ctx.lineCap = "round";
                        ctx.beginPath();
                        ctx.moveTo(trailDx, trailDy);
                        ctx.lineTo(0, 0);
                        ctx.stroke();
                        ctx.restore();
                    }
                    ctx.beginPath();
                    ctx.arc(0, 0, p.size, 0, Math.PI * 2);
                    ctx.fill();
                } else {
                    const twinkle = 0.72 + 0.28 * Math.sin(time * 0.0012 + p.rot * 1.7);
                    ctx.globalAlpha = p.alpha * twinkle;
                    ctx.beginPath();
                    ctx.arc(0, 0, p.size, 0, Math.PI * 2);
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
        const active = Boolean(track && track.isPlaying && !isFullscreenActive() && (isSmartTvDevice || (allowAmbientCanvas && state.perfMode === "normal")));
        const genre = String((profile && profile.genre) || "").toLowerCase();
        const title = String((track && track.title) || "").toLowerCase();
        const channel = String((track && track.channel) || "").toLowerCase();
        const tags = `${genre} ${title} ${channel}`;

        let mode = (profile && profile.fxMode) || "";
        if (!mode) {
            if (/rock|metal|punk|hardcore|ร็อก|ร็อค|big ass|bodyslam|potato|silly fools|clash|loso|cocktail|retrospect|sweet mullet|lomosonic|taitosmit|paradox|zeal|genierock|linkin park/.test(tags)) mode = "fire";
            else if (/snow|winter|christmas|december|หนาว|หิมะ|ธันวา|คริสต์มาส/.test(tags)) mode = "snow";
            else if (/rain|sad|ballad|เศร้า|อกหัก|ร้องไห้|เหงา|คิดถึง|ฝน|ไม่เคย|goodbye|three man down|tilly birds|bowkylion|jeff satur|atom|adele/.test(tags)) mode = "rain";
            else if (/dream|lofi|lo-fi|rnb|r&b|night|midnight|moon|star|ดาว|คืน|ดึก|ฝัน|พระจันทร์|จักรวาล|keshi|joji|frank ocean|billie eilish|the toys|hybs/.test(tags)) mode = "stars";
            else if (/city\s*pop|synthwave|retro|disco|neon|dance|edm|club|party|the weeknd|dua lipa|polycat|ink waruntorn|dept|safeplanet/.test(tags)) mode = "bokeh";
            else if (/love|romance|sweet|crush|flower|sakura|t-?pop|รัก|ชอบ|จีบ|หวาน|ดอกไม้|แฟน|billkin|pp krit|nont tanont|proxie|4eve|pixxie|ed sheeran|taylor swift|lauv|sabrina carpenter|bruno mars/.test(tags)) mode = "petals";
            else if (/sea|ocean|water|wave|chill|indie|ambient|summer|ทะเล|น้ำ|คลื่น|ชิล|สบาย|อินดี้|phum viphurit|scrubb|tattoo colour|whal|anatomy rabbit|lany|coldplay/.test(tags)) mode = "caustics";
            else if (/folk|lukthung|autumn|ลูกทุ่ง|เพื่อชีวิต|ใบไม้|ฤดู/.test(tags)) mode = "leaves";
            else if (/nature|forest|meadow|ป่า|หญ้า|ภูเขา|ดอย/.test(tags)) mode = "meadow";
            else mode = "stars";
        }

        root.classList.toggle("ambient-fx-active", active);
        root.classList.remove(
            "ambient-fx-pop", "ambient-fx-rock", "ambient-fx-rain", "ambient-fx-dance",
            "ambient-fx-bokeh", "ambient-fx-wind", "ambient-fx-fire", "ambient-fx-leaves",
            "ambient-fx-meadow", "ambient-fx-clouds", "ambient-fx-aurora", "ambient-fx-bubbles",
            "ambient-fx-stars", "ambient-fx-petals", "ambient-fx-snow", "ambient-fx-caustics"
        );
        if (active) root.classList.add("ambient-fx-" + mode);

        // Only set fallback ambient-tint if artwork colors aren't already applied
        const hasArtworkColor = Boolean(root.style.getPropertyValue("--artwork-color-a").trim());
        if (!hasArtworkColor) {
            const palettes = {
                fire: ["#ff6b2b", "#ff2e63", "#ffc93c"],
                leaves: ["#e86a2c", "#f5b041", "#9b4dca"],
                rain: ["#2563eb", "#06b6d4", "#8b5cf6"],
                meadow: ["#10b981", "#38bdf8", "#facc15"],
                stars: ["#818cf8", "#c084fc", "#38bdf8"],
                bokeh: ["#f472b6", "#38bdf8", "#fbbf24"],
                petals: ["#ff85b3", "#fbcfe8", "#c084fc"],
                snow: ["#93c5fd", "#e0f2fe", "#c7d2fe"],
                caustics: ["#06b6d4", "#34d399", "#60a5fa"],
                aurora: ["#ff3e9d", "#00d2ff", "#8b5cf6"]
            };
            const colors = palettes[mode] || palettes.stars;
            root.style.setProperty("--ambient-tint-a", colors[0]);
            root.style.setProperty("--ambient-tint-b", colors[1]);
            root.style.setProperty("--ambient-tint-c", colors[2]);
        }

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
        const profile = detectTrackProfile(track.title, track.channel, track.description || "", track.tags || []);
        updateAmbientFxMode(track, profile, state, allowAmbientCanvas, isIpadDevice);
        root.style.setProperty("--pulse-duration", "9s");
        root.style.setProperty("--pulse-c1", profile.pulseColors[0]);
        root.style.setProperty("--pulse-c2", profile.pulseColors[1]);

        applyTrackArtworkPalette(track, getThumbUrl, () => state.nowPlaying && state.nowPlaying.videoId);

        const active = (isSmartTvDevice || state.perfMode === "normal") && Boolean(track.isPlaying);
        root.classList.toggle("music-playing", active);
        root.style.setProperty("--music-aura-opacity", active ? "1" : "0");
        if (aura) aura.classList.toggle("is-active", active);
    }

    function resumeAllVisualLoops() {
        syncLiquidBlobMotion();
        const args = lastAmbientArgs;
        if (args && args.mode && !ambientCanvasFrame && !document.hidden && !isFullscreenActive()
            && args.state && args.state.perfMode === "normal"
            && args.state.nowPlaying && args.state.nowPlaying.isPlaying) {
            setAmbientCanvasMode(args.mode, args.state, args.allowAmbientCanvas, args.isIpadDevice);
        }
    }

    document.addEventListener("visibilitychange", resumeAllVisualLoops);
    window.addEventListener("pageshow", resumeAllVisualLoops);
    window.addEventListener("focus", resumeAllVisualLoops);
    document.addEventListener("fullscreenchange", resumeAllVisualLoops);
    document.addEventListener("webkitfullscreenchange", resumeAllVisualLoops);

    window.TermQVisuals = {
        extractArtworkPalette,
        applyTrackArtworkPalette,
        updateAmbientFxMode,
        setAmbientCanvasMode,
        updatePulseState
    };
})();
