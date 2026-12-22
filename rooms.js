// ระบบหลายห้อง: เลือกห้องจาก ?room=XXXXXX
// ห้องหลักใช้ path "room" เดิม ส่วนห้องอื่นอยู่ที่ "room/rooms/<code>"
// การสลับห้องจะโหลดหน้าใหม่ เพื่อไม่ให้ listener / player / คิวของห้องเก่าค้างอยู่

const CODE_RE = /^\d{6}$/;
const RECENT_KEY = "termq_recent_rooms";
const MEMBER_WINDOW_MS = 35000; // ให้ตรงกับ ACTIVE_WINDOW_MS ของฝั่ง Server (35 วิ)

const params = new URLSearchParams(window.location.search);
const requested = params.get("room") || "";

export const ROOM_ID = CODE_RE.test(requested) ? requested : null;
export const ROOM_ROOT = ROOM_ID ? `room/rooms/${ROOM_ID}` : "room";
export const roomStorageKey = key => (ROOM_ID ? `${key}@${ROOM_ID}` : key);

const $ = id => document.getElementById(id);
const roomLabel = code => (code ? `ห้อง ${code}` : "ห้องหลัก");

function roomUrl(code, extra) {
    const url = new URL(window.location.href);
    url.search = "";
    url.hash = "";
    if (code) url.searchParams.set("room", code);
    if (extra) url.searchParams.set(extra[0], extra[1]);
    return url.toString();
}

function goToRoom(code) {
    if ((code || null) === ROOM_ID) {
        closeModals();
        return;
    }
    window.location.assign(roomUrl(code));
}

function readRecent() {
    try {
        const list = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
        return Array.isArray(list) ? list.filter(code => CODE_RE.test(code)) : [];
    } catch {
        return [];
    }
}

function writeRecent(list) {
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 6))); } catch { }
}

function drawQr(target) {
    if (!target) return;
    if (typeof window.qrcode !== "function") {
        target.textContent = "สร้าง QR ไม่สำเร็จ";
        return;
    }
    const qr = window.qrcode(0, "M");
    qr.addData(roomUrl(ROOM_ID));
    qr.make();
    target.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 8, scalable: true });
}

// คอม / Smart TV / iPad / แท็บเล็ต แสดง QR ตลอด ส่วนมือถือกดดูเอง
function isBigScreenDevice() {
    const ua = navigator.userAgent || "";
    const root = document.documentElement;
    if (root.classList.contains("is-smart-tv") || root.classList.contains("is-ipad")) return true;
    if (/iPhone|iPod|Mobi/i.test(ua)) return false;
    if (/Android/i.test(ua)) return true; // Android ที่ UA ไม่มี "Mobile" คือแท็บเล็ต
    return Boolean(window.matchMedia?.("(hover: hover) and (pointer: fine)").matches);
}

/* ---------- Modals ---------- */
let lastFocus = null;

const openModal = () => document.querySelector(".room-modal.open");

function showModal(id) {
    closeModals();
    lastFocus = document.activeElement;
    const modal = $(id);
    if (!modal) return;
    modal.classList.add("open");
    setTimeout(() => modal.querySelector("[data-autofocus]")?.focus(), 60);
}

function closeModals() {
    const modal = openModal();
    if (!modal) return;
    modal.classList.remove("open");
    lastFocus?.focus?.();
}

function renderRecent() {
    const list = $("room-switch-list");
    if (!list) return;
    list.textContent = "";
    [null, ...readRecent()].forEach(code => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "btn btn-soft room-switch-btn";
        const current = code === ROOM_ID;
        button.textContent = current ? `${roomLabel(code)} (อยู่ตอนนี้)` : roomLabel(code);
        if (current) button.setAttribute("aria-current", "true");
        button.addEventListener("click", () => goToRoom(code));
        list.appendChild(button);
    });
}

function showRoomError(message) {
    const error = $("room-error");
    if (!error) return;
    error.textContent = message;
    error.hidden = !message;
}

/* ---------- Database ---------- */
let api = null;

export async function roomExists(db, fb, code) {
    const snap = await fb.get(fb.ref(db, `room/rooms/${code}/meta`));
    return snap.exists();
}

// คืน false เมื่อยืนยันได้ว่าไม่มีห้องนี้ (และกำลังพากลับห้องหลัก)
export async function ensureCurrentRoom(db, fb) {
    if (!ROOM_ID) return true;
    try {
        if (await roomExists(db, fb, ROOM_ID)) {
            writeRecent([ROOM_ID, ...readRecent().filter(code => code !== ROOM_ID)]);
            return true;
        }
    } catch (error) {
        console.warn("[TermQ] Room check failed:", error);
        return true; // ปล่อยให้ listener แสดง error จริง (เช่น rules / เครือข่าย)
    }
    writeRecent(readRecent().filter(code => code !== ROOM_ID));
    window.location.replace(roomUrl(null, ["missing", ROOM_ID]));
    return false;
}

async function createRoom() {
    if (!api) return showRoomError("ยังไม่ได้เชื่อมต่อฐานข้อมูล ลองใหม่อีกครั้ง");
    const { db, fb, getUserName } = api;
    const button = $("room-create-btn");
    button.disabled = true;
    button.textContent = "กำลังสร้างห้อง...";
    showRoomError("");
    try {
        for (let attempt = 0; attempt < 5; attempt++) {
            const random = crypto.getRandomValues(new Uint32Array(1))[0];
            const code = String(100000 + (random % 900000));
            const result = await fb.runTransaction(fb.ref(db, `room/rooms/${code}/meta`), current => {
                if (current) return; // เลขซ้ำ สุ่มใหม่
                return { createdAt: fb.serverTimestamp(), createdBy: getUserName() || "ผู้เข้าชม" };
            });
            if (result.committed) return goToRoom(code);
        }
        showRoomError("สุ่มเลขห้องไม่สำเร็จ ลองกดอีกครั้ง");
    } catch (error) {
        console.warn("[TermQ] Create room failed:", error);
        showRoomError("สร้างห้องไม่สำเร็จ: " + (error?.message || error));
    } finally {
        button.disabled = false;
        button.textContent = "+ สร้างห้องใหม่";
    }
}

async function joinRoom(event) {
    event.preventDefault();
    const code = $("room-code-input").value.replace(/\D/g, "");
    if (!CODE_RE.test(code)) return showRoomError("เลขห้องต้องมี 6 หลัก");
    if (!api) return showRoomError("ยังไม่ได้เชื่อมต่อฐานข้อมูล ลองใหม่อีกครั้ง");
    showRoomError("");
    try {
        if (!(await roomExists(api.db, api.fb, code))) return showRoomError(`ไม่พบห้อง ${code}`);
        goToRoom(code);
    } catch (error) {
        showRoomError("เข้าห้องไม่สำเร็จ: " + (error?.message || error));
    }
}

/* ---------- Members ---------- */
let presenceRecords = [];

function renderMembers() {
    if (!api) return;
    const now = api.getServerNow();
    const members = new Map();
    presenceRecords.forEach(record => {
        const lastSeen = Number(record.lastSeen || 0);
        if (!record.clientId || now - lastSeen > MEMBER_WINDOW_MS) return;
        // หนึ่งเครื่องเปิดหลายแท็บ นับเป็นคนเดียว (ใช้ชื่อจากแท็บล่าสุด)
        const id = String(record.clientId).replace(/_[^_]+_[^_]+$/, "");
        const previous = members.get(id);
        if (!previous || lastSeen > previous.lastSeen) {
            members.set(id, { id, lastSeen, name: String(record.userName || "ผู้เข้าชม") });
        }
    });
    const sorted = [...members.values()].sort((a, b) =>
        (b.id === api.clientId) - (a.id === api.clientId) || a.name.localeCompare(b.name, "th"));

    $("members-count").textContent = `${sorted.length} คน`;
    $("members-pill").setAttribute("aria-label", `สมาชิกในห้อง ${sorted.length} คน กดเพื่อดูรายชื่อ`);
    const list = $("members-list");
    list.textContent = "";
    sorted.forEach(member => {
        const item = document.createElement("li");
        item.className = "member-row";
        const name = document.createElement("span");
        name.className = "member-name";
        name.textContent = member.name;
        item.appendChild(name);
        if (member.id === api.clientId) {
            const you = document.createElement("span");
            you.className = "member-you";
            you.textContent = "คุณ";
            item.appendChild(you);
        }
        list.appendChild(item);
    });
    $("members-empty").hidden = sorted.length > 0;
}

export function connectRooms(options) {
    api = options;
    const { db, fb } = options;
    fb.onValue(fb.ref(db, `${ROOM_ROOT}/presence`), snap => {
        presenceRecords = Object.values(snap.val() || {});
        renderMembers();
    }, error => console.warn("[TermQ] Member list failed:", error));
    setInterval(() => { if (!document.hidden) renderMembers(); }, 15000);
}

/* ---------- QR ในโหมดเต็มจอ (TV) ---------- */
// การ์ดเครื่องเล่นถูก render ใหม่ด้วย innerHTML จึงต้องเติมกลับเมื่อหาย
function ensureFullscreenQr() {
    const stage = $("player-stage") || document.querySelector(".player-stage");
    if (!stage) return;
    const fullscreen = stage.classList.contains("is-pseudo-fullscreen")
        || document.fullscreenElement === stage || document.webkitFullscreenElement === stage;
    const existing = stage.querySelector(".room-fs-qr");
    if (!fullscreen) {
        existing?.remove();
        return;
    }
    if (existing) return;
    const box = document.createElement("div");
    box.className = "room-fs-qr";
    const qr = document.createElement("div");
    qr.className = "room-qr";
    const label = document.createElement("span");
    label.textContent = roomLabel(ROOM_ID);
    box.append(qr, label);
    drawQr(qr);
    stage.appendChild(box);
}

/* ---------- Init ---------- */
export function initRoomUI() {
    const bigScreen = isBigScreenDevice();
    document.documentElement.classList.toggle("shows-room-qr", bigScreen);

    $("room-pill-label").textContent = roomLabel(ROOM_ID);
    $("room-card-title").textContent = roomLabel(ROOM_ID);
    $("room-modal-title").textContent = `ตอนนี้อยู่${roomLabel(ROOM_ID)}`;
    $("room-code-hint").textContent = ROOM_ID ? `เลขห้อง ${ROOM_ID}` : "สแกนเพื่อเข้าห้องหลัก";
    drawQr($("room-modal-qr"));
    if (bigScreen) drawQr($("room-card-qr"));

    $("room-pill").addEventListener("click", () => {
        showRoomError("");
        $("room-code-input").value = "";
        renderRecent();
        showModal("room-modal");
    });
    $("room-card").addEventListener("click", () => $("room-pill").click());
    $("members-pill").addEventListener("click", () => {
        renderMembers();
        showModal("members-modal");
    });
    document.querySelectorAll(".room-modal").forEach(modal => {
        modal.addEventListener("click", event => {
            if (event.target === modal || event.target.closest("[data-close]")) closeModals();
        });
    });
    $("room-create-btn").addEventListener("click", createRoom);
    $("room-join-form").addEventListener("submit", joinRoom);
    $("room-copy-btn").addEventListener("click", async () => {
        const button = $("room-copy-btn");
        try {
            await navigator.clipboard.writeText(roomUrl(ROOM_ID));
            button.textContent = "คัดลอกแล้ว";
        } catch {
            window.prompt("คัดลอกลิงก์ห้อง", roomUrl(ROOM_ID));
        }
        setTimeout(() => { button.textContent = "คัดลอกลิงก์"; }, 1600);
    });

    // ขณะเปิดหน้าต่างห้อง ไม่ให้คีย์ลัดเพลง (ข้าม/ซิงก์) ทำงานทะลุด้านหลัง
    window.addEventListener("keydown", event => {
        if (!openModal()) return;
        event.stopPropagation();
        if (event.key === "Escape") {
            event.preventDefault();
            closeModals();
        }
    }, true);

    const card = $("now-playing-card");
    if (bigScreen && card) {
        new MutationObserver(ensureFullscreenQr)
            .observe(card, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
        document.addEventListener("fullscreenchange", ensureFullscreenQr);
        document.addEventListener("webkitfullscreenchange", ensureFullscreenQr);
    }
}

export function missingRoomCode() {
    const code = params.get("missing");
    if (!code || !CODE_RE.test(code)) return null;
    window.history.replaceState(null, "", roomUrl(ROOM_ID));
    return code;
}
