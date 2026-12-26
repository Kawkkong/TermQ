// เอฟเฟกต์กดปุ่ม
// ทุกอุปกรณ์ (ยกเว้น Smart TV): ยุบตอนกด เด้งตอนปล่อย นิ้วกดค้างแล้วยุบค้างพร้อมแถบสี
// PC สเปคสูง + เมาส์: เพิ่ม hover เด้ง และระลอกแสงจากจุดที่คลิก
(() => {
    const SMART_TV = /SMART-TV|SmartTV|Tizen|Web0S|WebOS|BRAVIA|HbbTV|NetCast|Viera|GoogleTV|Android TV/i;
    if (SMART_TV.test(navigator.userAgent || "") || !Element.prototype.animate) return;

    const SELECTOR = 'button, [role="button"], summary, label.chat-media-btn, select';
    const FLAT = '.section-header';          // หัวการ์ด: แค่จางลง ไม่ขยาย ไม่มีวงแหวน
    const ICON = '.volume-mute-btn';             // ปุ่มวอลุ่ม: ขยับเฉพาะไอคอนให้อยู่กลาง
    const root = document.documentElement;
    root.classList.add("fx-press");           // ปิด :active ยุบของ CSS ไม่ให้เด้งซ้อนสองครั้ง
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
        :where(${SELECTOR}) { -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; }
        tq-fx { position: absolute; inset: 0; overflow: hidden; border-radius: inherit; pointer-events: none; display: block; }
        tq-fx.held { background: rgba(18, 14, 32, 0.14); opacity: 0; }
        tq-fx.held.off { opacity: 0.35; }
        :root[data-theme="dark"] tq-fx.held { background: rgba(0, 0, 0, 0.26); }
        tq-fx i { position: absolute; border-radius: 50%;
            background: radial-gradient(circle, rgba(18, 14, 32, 0.16) 0%, transparent 70%); }
        :root[data-theme="dark"] tq-fx i { background: radial-gradient(circle, rgba(255, 255, 255, 0.16) 0%, transparent 70%); }
    `;
    document.head.appendChild(style);
    const refresh = () => root.classList.toggle("fx-rich", rich());
    refresh();
    new MutationObserver(refresh).observe(root, { attributes: true, attributeFilter: ["data-perf"] });
    mouse.addEventListener?.("change", refresh);

    const isAndroid = () => root.classList.contains("is-android") || /Android/i.test(navigator.userAgent || "");
    const findButton = target => {
        const el = target instanceof Element ? target.closest(SELECTOR) : null;
        if (el && el.matches(".autodj-pool-remove")) return null;
        if (el && isAndroid() && el.matches(ICON)) return null;
        return el && !el.disabled && el.getAttribute("aria-disabled") !== "true" ? el : null;
    };

    // ชั้นเอฟเฟกต์เป็นลูกของปุ่ม: เลื่อนหน้าแล้วตามไปด้วย และไม่ล้นออกนอกขอบ
    function layerIn(el) {
        const layer = document.createElement("tq-fx");
        layer.setAttribute("aria-hidden", "true");
        const restore = getComputedStyle(el).position === "static";
        if (restore) el.style.position = "relative";
        el.appendChild(layer);
        layer.done = () => {
            layer.remove();
            if (restore && !el.querySelector(":scope > tq-fx")) el.style.position = "";
        };
        return layer;
    }

    function ripple(el, x, y) {
        const box = el.getBoundingClientRect();
        const layer = layerIn(el);
        const size = Math.hypot(box.width, box.height) * 2;
        const dot = document.createElement("i");
        Object.assign(dot.style, {
            width: size + "px", height: size + "px",
            left: (x - box.left - size / 2) + "px", top: (y - box.top - size / 2) + "px"
        });
        layer.appendChild(dot);
        const animation = dot.animate(
            [{ transform: "scale(0)", opacity: 0.4 }, { transform: "scale(1)", opacity: 0 }],
            { duration: 500, easing: "cubic-bezier(.2,.7,.3,1)" }
        );
        animation.onfinish = animation.oncancel = layer.done;
    }

    function press(key, el, touch) {
        release(key, false);
        const flat = el.matches(FLAT);
        const icon = el.matches(ICON);
        const android = isAndroid();
        // ปุ่มวอลุ่ม: ยืดหยุ่นทั้งกรอบ (ไอคอนถูกวาดใหม่ตอนกด จึงขยับไอคอนไม่ได้)
        const target = (icon && el.closest(".volume-control-pill")) || el;
        const wide = android ? false : target.offsetWidth > 160;
        const depth = wide ? 0.975 : icon ? 0.86 : touch ? 0.91 : 0.94;
        const frame = android && touch ? (flat || reduced.matches ? { opacity: 0.84 } : { scale: depth, filter: "brightness(0.88)" }) : (flat || reduced.matches ? { opacity: 0.7 } : { scale: depth });
        const animation = target.animate([frame], { duration: 130, easing: "cubic-bezier(.2,.8,.3,1)", fill: "forwards" });
        let held = null;
        // ในช่องค้นหาไม่ใส่แถบสี (ดูเป็นสีเทา งง) และบน Android ข้าม DOM injection/getComputedStyle
        if (!android && touch && !el.matches(".section-header, select") && !el.closest(".search-popover, .search-row")) {
            held = layerIn(el);
            held.className = "held";
            held.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 90, easing: "ease-out", fill: "forwards" });
        }
        active.set(key, { el, target, animation, held, flat, android, depth, touch, at: performance.now() });
        // เมนูเลือกของระบบอาจกลืนจังหวะปล่อยนิ้ว จึงคืนรูปเอง
        if (el.matches("select")) release(key, true);
    }

    function release(key, pop) {
        const item = active.get(key);
        if (!item) return;
        active.delete(key);
        const { el, target, animation, held, flat, android, depth, touch, at } = item;
        if (held) {
            const currentOpacity = parseFloat(getComputedStyle(held).opacity) || 1;
            const fadeOut = held.animate([{ opacity: currentOpacity }, { opacity: 0 }], { duration: 180, easing: "ease-out", fill: "forwards" });
            fadeOut.onfinish = fadeOut.oncancel = held.done;
        }
        setTimeout(() => {
            // เด้งต่อจากขนาดปัจจุบันครั้งเดียว แบบยืดหยุ่น (บน Android ข้าม getComputedStyle เพื่อลด reflow)
            const from = android ? (depth ?? 0.96) : (parseFloat(getComputedStyle(target).scale) || 1);
            animation.cancel();
            if (flat || reduced.matches) {
                if (android && touch) target.animate(flat ? [{ opacity: 0.84 }, { opacity: 1 }] : [{ filter: "brightness(0.88)" }, { filter: "brightness(1)" }], { duration: 140, easing: "ease-out" });
                return;
            }
            const rest = !android && rich() && el.matches(":hover") && !el.matches(ICON) ? 1.02 : 1;
            const fromFrame = android && touch ? { scale: from, filter: "brightness(0.88)" } : { scale: from };
            const toFrame = android && touch ? { scale: rest, filter: "brightness(1)" } : { scale: rest };
            target.animate(
                [fromFrame, toFrame],
                { duration: pop ? 280 : 180, easing: pop ? "cubic-bezier(.34,1.9,.5,1)" : "ease-out" }
            );
        }, Math.max(0, 55 - (performance.now() - at)));
    }

    const options = { capture: true, passive: true };
    document.addEventListener("pointerdown", event => {
        if (event.pointerType === "touch" || event.button !== 0) return;
        const el = findButton(event.target);
        if (!el) return;
        if (rich() && event.pointerType === "mouse" && !el.matches(`${FLAT}, ${ICON}`)) ripple(el, event.clientX, event.clientY);
        press(event.pointerId, el, false);
    }, options);
    document.addEventListener("pointerup", event => release(event.pointerId, true), options);
    document.addEventListener("pointercancel", event => release(event.pointerId, false), options);

    const touches = new Map(); // identifier -> จุดเริ่มแตะ
    document.addEventListener("touchstart", event => {
        for (const t of event.changedTouches) {
            const el = findButton(t.target);
            if (!el) continue;
            touches.set(t.identifier, { el, x: t.clientX, y: t.clientY, off: false });
            press("t" + t.identifier, el, true);
        }
    }, options);
    document.addEventListener("touchmove", event => {
        for (const t of event.changedTouches) {
            const state = touches.get(t.identifier);
            if (!state || state.off) continue;
            const box = state.el.getBoundingClientRect();
            const outside = t.clientX < box.left || t.clientX > box.right || t.clientY < box.top || t.clientY > box.bottom;
            if (!outside && Math.hypot(t.clientX - state.x, t.clientY - state.y) < 12) continue;
            // ลากออกแล้ว: ปุ่มยังยุบค้าง แต่สีจางลง บอกว่าปล่อยตอนนี้จะไม่ใช่การกด
            state.off = true;
            const held = active.get("t" + t.identifier)?.held;
            if (held) held.animate([{ opacity: 1 }, { opacity: 0.35 }], { duration: 110, easing: "ease-out", fill: "forwards" });
        }
    }, options);
    const endTouch = cancelled => event => {
        for (const t of event.changedTouches) {
            const state = touches.get(t.identifier);
            if (!state) continue;
            touches.delete(t.identifier);
            const clicked = !cancelled && !state.off;
            release("t" + t.identifier, clicked);
            if (clicked && !isAndroid()) navigator.vibrate?.(10); // สั่นสั้นๆ บน Android ข้ามเพื่อไม่ให้สะดุด
        }
    };
    document.addEventListener("touchend", endTouch(false), options);
    document.addEventListener("touchcancel", endTouch(true), options);
    // กดค้างแล้วไม่ให้เมนูเลือกข้อความของระบบเด้งขึ้นมาแทรก
    document.addEventListener("contextmenu", event => {
        if (touches.size && findButton(event.target)) event.preventDefault();
    }, true);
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
