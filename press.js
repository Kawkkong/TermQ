// เอฟเฟกต์กดปุ่ม
// ทุกอุปกรณ์ (ยกเว้น Smart TV): ยุบตอนกด เด้งตอนปล่อย มีวงแหวนยืนยันว่ากดแล้ว
// PC สเปคสูง + เมาส์: เพิ่ม hover เด้ง และระลอกแสงจากจุดที่คลิก
(() => {
    const SMART_TV = /SMART-TV|SmartTV|Tizen|Web0S|WebOS|BRAVIA|HbbTV|NetCast|Viera|GoogleTV|Android TV/i;
    if (SMART_TV.test(navigator.userAgent || "") || !Element.prototype.animate) return;

    const SELECTOR = 'button, [role="button"], summary, label.chat-media-btn, .search-row';
    const FLAT = '.search-row, .section-header'; // แถว/หัวการ์ด: แค่จางลง ไม่ขยาย ไม่มีวงแหวน
    const ICON = '.volume-mute-btn';             // ปุ่มวอลุ่ม: ขยับเฉพาะไอคอนให้อยู่กลาง
    const root = document.documentElement;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const mouse = window.matchMedia("(hover: hover) and (pointer: fine)");
    const strong = (navigator.hardwareConcurrency || 0) >= 8 && (navigator.deviceMemory || 8) >= 8;
    const lite = () => root.dataset.perf === "battery";
    const rich = () => strong && mouse.matches && !lite() && !reduced.matches;
    const active = new Map(); // pointerId หรือชื่อปุ่มคีย์บอร์ด -> สถานะ

    const style = document.createElement("style");
    style.textContent = `
        :where(${SELECTOR}) { -webkit-tap-highlight-color: transparent; touch-action: manipulation; }
        html.fx-rich :is(${SELECTOR}):not(:disabled):not(${FLAT}, ${ICON}):hover { scale: 1.02; }
        ${ICON}:active { transform: none !important; }
        [aria-pressed="true"] { box-shadow: inset 0 0 0 2px currentColor; }
        .tq-fx { position: fixed; z-index: 2147483647; pointer-events: none; overflow: hidden; box-sizing: border-box; }
        .tq-fx.ring { border: 2px solid currentColor; }
        .tq-fx i { position: absolute; border-radius: 50%;
            background: radial-gradient(circle, currentColor 0%, transparent 70%); }
    `;
    document.head.appendChild(style);
    const refresh = () => root.classList.toggle("fx-rich", rich());
    refresh();
    new MutationObserver(refresh).observe(root, { attributes: true, attributeFilter: ["data-perf"] });
    mouse.addEventListener?.("change", refresh);

    const findButton = target => {
        const el = target instanceof Element ? target.closest(SELECTOR) : null;
        return el && !el.disabled && el.getAttribute("aria-disabled") !== "true" ? el : null;
    };

    // ชั้นเอฟเฟกต์วางทับปุ่ม จึงไม่แตะ layout ของปุ่มเดิม
    function overlay(el, className) {
        const box = el.getBoundingClientRect();
        if (!box.width || !box.height) return null;
        const layer = document.createElement("span");
        layer.className = "tq-fx " + className;
        layer.setAttribute("aria-hidden", "true");
        const css = getComputedStyle(el);
        Object.assign(layer.style, {
            left: box.left + "px", top: box.top + "px",
            width: box.width + "px", height: box.height + "px",
            borderRadius: css.borderRadius, color: css.color
        });
        (document.fullscreenElement || document.body).appendChild(layer);
        return { layer, box };
    }

    const removeAfter = (animation, node) => { animation.onfinish = animation.oncancel = () => node.remove(); };

    function ripple(el, x, y) {
        const fx = overlay(el, "ripple");
        if (!fx) return;
        const { layer, box } = fx;
        const size = Math.hypot(box.width, box.height) * 2;
        const dot = document.createElement("i");
        Object.assign(dot.style, {
            width: size + "px", height: size + "px",
            left: (x - box.left - size / 2) + "px", top: (y - box.top - size / 2) + "px"
        });
        layer.appendChild(dot);
        removeAfter(dot.animate(
            [{ transform: "scale(0)", opacity: 0.45 }, { transform: "scale(1)", opacity: 0 }],
            { duration: 550, easing: "cubic-bezier(.2,.7,.3,1)" }
        ), layer);
    }

    function ring(el) {
        if (lite() || reduced.matches || !el.isConnected) return;
        const fx = overlay(el, "ring");
        if (!fx) return;
        removeAfter(fx.layer.animate(
            [{ transform: "scale(1)", opacity: 0.7 }, { transform: "scale(1.08)", opacity: 0 }],
            { duration: 380, easing: "ease-out" }
        ), fx.layer);
    }

    function press(key, el) {
        release(key, false);
        const flat = el.matches(FLAT);
        const icon = el.matches(ICON);
        const target = (icon && el.querySelector("svg")) || el;
        const depth = icon ? 0.88 : el.offsetWidth > 160 ? 0.98 : 0.95; // ปุ่มกว้างยุบน้อยกว่า
        const frame = flat || reduced.matches ? { opacity: 0.7 } : { scale: depth };
        const animation = target.animate([frame], { duration: 90, easing: "ease-out", fill: "forwards" });
        active.set(key, { el, target, animation, depth, flat, icon, at: performance.now() });
    }

    function release(key, pop) {
        const item = active.get(key);
        if (!item) return;
        active.delete(key);
        const { el, target, animation, depth, flat, icon, at } = item;
        // แตะเร็วมากก็ยังเห็นการยุบ
        setTimeout(() => {
            animation.cancel();
            if (!pop || flat) return;
            if (!icon) ring(el);
            if (reduced.matches) return;
            const rest = !icon && rich() && el.matches(":hover") ? 1.02 : 1;
            target.animate(
                [{ scale: depth }, { scale: rest + 0.025, offset: 0.6 }, { scale: rest }],
                { duration: 220, easing: "ease-out" }
            );
        }, Math.max(0, 90 - (performance.now() - at)));
    }

    const options = { capture: true, passive: true };
    document.addEventListener("pointerdown", event => {
        if (event.button !== 0) return;
        const el = findButton(event.target);
        if (!el) return;
        if (rich() && event.pointerType === "mouse" && !el.matches(`${FLAT}, ${ICON}`)) ripple(el, event.clientX, event.clientY);
        press(event.pointerId, el);
    }, options);
    document.addEventListener("pointerup", event => release(event.pointerId, true), options);
    // นิ้วเลื่อนจอ = ยกเลิก ไม่ต้องเด้ง
    document.addEventListener("pointercancel", event => release(event.pointerId, false), options);
    document.addEventListener("pointerover", event => {
        if (!rich() || event.pointerType !== "mouse") return;
        const el = findButton(event.target);
        if (!el || el.contains(event.relatedTarget) || el.matches(`${FLAT}, ${ICON}`)) return;
        el.animate([{ scale: 1 }, { scale: 1.02 }], { duration: 160, easing: "ease-out" });
    }, options);
    document.addEventListener("keydown", event => {
        if (event.repeat || (event.key !== "Enter" && event.key !== " ")) return;
        const el = findButton(event.target);
        if (el) press(event.key, el);
    }, options);
    document.addEventListener("keyup", event => release(event.key, true), options);
    window.addEventListener("blur", () => [...active.keys()].forEach(key => release(key, false)));
})();
