import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
        import {
            getDatabase, ref, set, update, get, push, remove, onValue, onDisconnect, runTransaction, query, limitToLast, serverTimestamp
        } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
        import { ROOM_ID, ROOM_ROOT, roomStorageKey, initRoomUI, ensureCurrentRoom, cleanupExpiredRooms, connectRooms, missingRoomCode } from "./rooms.js?v=6";

        const MAX_QUOTA = 10;
        const BONUS_QUOTA = 5;
        const ABSOLUTE_MAX_QUOTA = MAX_QUOTA + BONUS_QUOTA;
        const COOLDOWN_MS = 5 * 60 * 1000;
        const MIN_AUTODJ_DURATION_SEC = 75; // กันคลิป YouTube Shorts (<= 60-74 วิ)
        const MIN_SEARCH_DURATION_SEC = 65; // กรองคลิป Short ออกจากการค้นหาด้วย
        const MAX_AUTODJ_DURATION_SEC = 7 * 60; // ไม่สุ่มเพลงที่ยาวเกิน 7 นาที (420 วินาที)
        const LOCAL_CACHE_KEY = "termq_yt_search_cache_v9";
        const LOCAL_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
        const SHARED_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
        const AUTODJ_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // รีเฟรชคลัง Auto-DJ ทุก 6 ชม. ไม่ซ้ำวน
        const AUTODJ_NO_REPEAT_WINDOW = 100;

        // กรองคลิป Shorts และรวมเพลง/อัลบั้มเต็ม/ไลฟ์ยาว
        const SHORT_TITLE_RE = /(#shorts?\b|\bshorts\b|\byoutube\s*shorts\b)/i;
        const LONG_TRACK_TITLE_RE = /(\b\d+\s*(hr|hrs|hour|hours)\b|\bfull\s*album\b|\bplaylist\b|\bnonstop\b|\bnon-stop\b|\bcompilation\b|รวมเพลง|ฟังยาว|ต่อเนื่อง|ยาวๆ|ทั้งอัลบั้ม|เมดเลย์|medley)/i;
        const AUTO_DJ_LIVE_RE = /(\blive\b|\blivestream\b|\blive\s*stream\b|\bstreaming\s*now\b|\bradio\b|\b24\s*\/\s*7\b|\bconcert\b|\blive\s*session\b|\bperformance\b|ไลฟ์|ถ่ายทอดสด|เพลงสด|คอนเสิร์ต|ร้องสด)/i;
        // กรองเพลง AI จากชื่อคลิป คำอธิบาย และแท็ก ทั้งไทยและอังกฤษ
        const AUTO_DJ_AI_RE = /(\bai\s*[-_/]?\s*(music|song|songs|track|generated|cover|version|voice|vocal|vocals|singer|artist|remix|band|beat|beats)\b|\b(ai[- ]generated|generated\s+(by|with)\s+ai|made\s+(by|with)\s+ai|created\s+(by|with)\s+ai|composed\s+(by|with)\s+ai)\b|\b(suno(\s*ai)?|udio(\s*ai)?|aiva|riffusion|boomy|mubert|soundraw|beatoven|elevenlabs|rvc\s*cover|synthetic\s*(media|voice|music))\b|(\[|\(|\||#)\s*ai\s*(\]|\)|$|\s)|#(aimusic|aisong|aicover|aigenerated|sunoai|suno|udio)\b|เพลง\s*(จาก\s*)?ai|ดนตรี\s*ai|เสียง\s*ai|เอไอ|สร้าง(ขึ้น)?ด้วย\s*ai|ทำด้วย\s*ai|แต่งด้วย\s*ai|คัฟเวอร์\s*ai|ใช้\s*ai\s*(สร้าง|แต่ง|ทำ|ร้อง)|ปัญญาประดิษฐ์)/i;
        // บล็อก MEOWX แม้เปลี่ยนรูปแบบการเขียนชื่อช่อง และบล็อกช่อง AI ที่ระบุชัด
        const AUTO_DJ_AI_CHANNEL_BLOCK_RE = /(meow[\s._-]*x|\bai\s*(music|song|songs|cover|covers|records|studio)\b)/i;
        const AUTO_DJ_BLOCKED_CHANNEL_IDS = new Set([]);

        // ตรวจจับว่าเป็นคอมพิวเตอร์หรือไม่ (คอมใช้โหมดปกติจัดเต็มโดยอัตโนมัติ, มือถือเริ่มที่ประหยัดแบต)
        const isAndroidDevice = /Android/i.test(navigator.userAgent || "");
        const isIpadDevice = /iPad/i.test(navigator.userAgent || "") || ((/Macintosh|MacIntel/i.test(navigator.platform || navigator.userAgent || "")) && (navigator.maxTouchPoints || 0) > 1);
        const isSmartTv = /SMART-TV|SmartTV|Tizen|Web0S|WebOS|BRAVIA|HbbTV|NetCast|Viera|GoogleTV|Android TV/i.test(navigator.userAgent || "");
        document.documentElement.classList.toggle("is-android", isAndroidDevice);
        document.documentElement.classList.toggle("is-ipad", isIpadDevice);
        document.documentElement.classList.toggle("is-smart-tv", isSmartTv);
        const isDesktopDevice = (() => {
            try {
                const finePointer = window.matchMedia && window.matchMedia("(hover: hover) and (pointer: fine)").matches;
                const mobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "");
                return Boolean(finePointer && !mobileUa && !isSmartTv);
            } catch {
                return !isSmartTv;
            }
        })();

        // Chat Media Limits
        const MAX_CHAT_HISTORY = 50;
        const MAX_VIDEO_BYTES = 3.5 * 1024 * 1024;
        const MAX_GIF_BYTES = 2.5 * 1024 * 1024;

        // Adaptive Precision Sync Constants
        // เครื่องที่เพิ่มเพลงเป็น Master; เครื่องอื่นตรวจเวลาเป็นช่วง ๆ และแก้เฉพาะเมื่อคลาดมาก
        const IS_IOS_DEVICE = /iPad|iPhone|iPod/i.test(navigator.userAgent || "")
            || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
        const isHardwareVolumeMobile = (isAndroidDevice || IS_IOS_DEVICE) && !isSmartTv;
        document.documentElement.classList.toggle("is-hw-volume-mobile", isHardwareVolumeMobile);
        const SYNC_FAST_MS = isSmartTv ? 1500 : (IS_IOS_DEVICE ? 1050 : (isAndroidDevice ? 850 : 700));
        const SYNC_LOCKED_BATTERY_MS = 1800;
        const SYNC_LOCKED_NORMAL_MS = 1500;
        const SYNC_OWNER_MS = 850;
        const SYNC_DEADBAND_SEC = isSmartTv ? 0.22 : (IS_IOS_DEVICE ? 0.25 : (isAndroidDevice ? 0.08 : 0.06));
        const SYNC_SOFT_SEEK_SEC = isSmartTv ? 0.50 : (IS_IOS_DEVICE ? 0.25 : (isAndroidDevice ? 0.12 : 0.35));
        const SYNC_HARD_SEEK_SEC = isSmartTv ? 1.00 : (IS_IOS_DEVICE ? 0.85 : (isAndroidDevice ? 0.60 : 0.75));
        const HARD_SEEK_COOLDOWN_MS = isSmartTv ? 8000 : (IS_IOS_DEVICE ? 8000 : (isAndroidDevice ? 6000 : 3800));
        const BURST_SETTLE_MS = 260;
        const OWNER_DRIFT_BROADCAST_SEC = 0.35;

        const BANGKOK_DATE_FMT = (() => {
            try {
                return new Intl.DateTimeFormat("en-CA", {
                    timeZone: "Asia/Bangkok",
                    year: "numeric",
                    month: "2-digit",
                    day: "2-digit"
                });
            } catch {
                return null;
            }
        })();

        function safeGetStorage(key) {
            try {
                const value = localStorage.getItem(key);
                if (value) return value;
            } catch { }
            if (key === "termq_nickname") {
                try {
                    const match = document.cookie.split("; ").find((part) => part.startsWith("termq_nickname="));
                    return match ? decodeURIComponent(match.slice("termq_nickname=".length)) : "";
                } catch { }
            }
            return "";
        }
        function safeSetStorage(key, val) {
            try { localStorage.setItem(key, val); } catch { }
            if (key === "termq_nickname") {
                try {
                    document.cookie = "termq_nickname=" + encodeURIComponent(String(val || "")) + "; max-age=31536000; path=/; SameSite=Lax";
                } catch { }
            }
        }

        // Stable per-browser identity: usernames are display names and may be duplicated.
        function getTermQClientId() {
            let id = safeGetStorage("termq_client_id");
            if (!id) {
                try {
                    id = typeof crypto !== "undefined" && crypto.randomUUID
                        ? crypto.randomUUID()
                        : "client_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 12);
                } catch {
                    id = "client_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 12);
                }
                safeSetStorage("termq_client_id", id);
            }
            return id;
        }
        const termqClientId = getTermQClientId();
        // Distinct per-tab presence key; a second tab must not overwrite this tab's heartbeat.
        const termqPresenceId = `${termqClientId}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

        const savedVolRaw = Number(safeGetStorage("termq_volume"));
        const initialVol = isHardwareVolumeMobile
            ? 100
            : (Number.isFinite(savedVolRaw) && safeGetStorage("termq_volume") !== ""
                ? Math.min(100, Math.max(0, savedVolRaw))
                : 80);
        const savedTheme = safeGetStorage("termq_theme");
        const initialTheme = (savedTheme === "dark" || savedTheme === "light") ? savedTheme : "light";
        const savedPerf = safeGetStorage("termq_perf_mode");
        const initialPerfMode = (savedPerf === "normal" || savedPerf === "battery")
            ? savedPerf
            : (isDesktopDevice ? "normal" : "battery");
        const savedQuality = safeGetStorage("termq_quality") || "default";
        const AUDIO_OFFSET_STORAGE_KEY = "termq_audio_offset_ms_v4";
        const DEFAULT_AUDIO_OFFSET_MS = isAndroidDevice ? 320 : 0;
        const savedAudioOffsetRaw = safeGetStorage(AUDIO_OFFSET_STORAGE_KEY);
        let deviceAudioOffsetMs = savedAudioOffsetRaw !== "" && Number.isFinite(Number(savedAudioOffsetRaw))
            ? Math.max(-1000, Math.min(1000, Math.round(Number(savedAudioOffsetRaw))))
            : DEFAULT_AUDIO_OFFSET_MS;

        const state = {
            currentUser: safeGetStorage("termq_nickname"),
            userAvatar: safeGetStorage("termq_user_avatar") || "",
            users: {},
            nowPlaying: null,
            queue: [],
            history: [],
            chatMessages: [],
            pendingChatMedia: null,
            pendingCustomTrack: null,
            apiQuotaExhausted: false,
            volume: initialVol,
            isMuted: true,
            theme: initialTheme,
            perfMode: initialPerfMode,
            videoQuality: savedQuality
        };

        // Keep the display awake only while shared playback is actively running.
        let screenWakeLockSentinel = null;
        let wakeLockRequestInFlight = false;

        function shouldHoldScreenWakeLock() {
            return Boolean("wakeLock" in navigator && !document.hidden && state.nowPlaying && state.nowPlaying.isPlaying);
        }

        async function requestScreenWakeLock() {
            if (!shouldHoldScreenWakeLock() || screenWakeLockSentinel || wakeLockRequestInFlight) return;
            wakeLockRequestInFlight = true;
            try {
                const sentinel = await navigator.wakeLock.request("screen");
                if (!shouldHoldScreenWakeLock()) {
                    sentinel.release().catch(() => {});
                    return;
                }
                screenWakeLockSentinel = sentinel;
                sentinel.addEventListener("release", () => {
                    if (screenWakeLockSentinel === sentinel) screenWakeLockSentinel = null;
                });
            } catch {
                // Wake Lock may be unavailable or denied (for example, by Low Power Mode).
            } finally {
                wakeLockRequestInFlight = false;
            }
        }

        async function releaseScreenWakeLock() {
            if (!screenWakeLockSentinel) return;
            const sentinel = screenWakeLockSentinel;
            screenWakeLockSentinel = null;
            try { await sentinel.release(); } catch { }
        }

        function syncScreenWakeLock() {
            if (shouldHoldScreenWakeLock()) requestScreenWakeLock();
            else releaseScreenWakeLock();
        }

        let audioUnlocked = true;
        // Visitors join the shared timeline automatically; playback starts muted on this device.
        let listenerPlaybackEnabled = true;
        let lastFollowerJoinSyncInstanceId = null;
        let serverClockReady = false;
        let joinPlaybackInProgress = false;
        let sessionPlayedIds = [];
        let unmuteCheckTimer = null;

        // Keyboard Search Navigation State
        let currentSearchItems = [];
        let lastRenderedSearchQueryKey = "";

        function normalizeQueryKey(value) {
            return String(value || "").normalize("NFKC").toLocaleLowerCase("th").replace(/\\s+/g, " ").trim();
        }
        let selectedSearchIndex = -1;
        let searchKeyboardNavActive = false;
        let searchRequestId = 0;
        let lastFullSearchQuery = "";
        let activeSearchController = null;

        // Monotonic Server Clock with 5-Sample Median Calibration
        let clockAnchorServerMs = Date.now();
        let clockAnchorPerfMs = performance.now();
        let serverOffsetSamples = [];
        let clockCalibrated = false;
        let activeClockCalibrationPromise = null;

        function updateServerClockOffset(offsetMs) {
            if (clockCalibrated) return;
            const val = Number(offsetMs || 0);
            const previousSorted = [...serverOffsetSamples].sort((a, b) => a - b);
            const previousMedian = previousSorted.length
                ? previousSorted[Math.floor(previousSorted.length / 2)]
                : val;
            const filteredVal = serverOffsetSamples.length >= 3 && Math.abs(val - previousMedian) > 350
                ? previousMedian + (val - previousMedian) * 0.25
                : val;
            serverOffsetSamples.push(filteredVal);
            if (serverOffsetSamples.length > 5) serverOffsetSamples.shift();
            const sorted = [...serverOffsetSamples].sort((a, b) => a - b);
            const medianOffset = sorted[Math.floor(sorted.length / 2)];
            clockAnchorServerMs = Date.now() + medianOffset;
            clockAnchorPerfMs = performance.now();
        }

        // Interpolated Playback Clock for sub-100ms drift reading
        let lastObservedYtTime = -1;
        let lastObservedYtPerf = 0;

        function getInterpolatedPlayerTime() {
            if (!ytPlayer || !ytPlayerReady || typeof ytPlayer.getCurrentTime !== "function") return 0;
            const raw = Number(ytPlayer.getCurrentTime());
            if (!Number.isFinite(raw)) return 0;
            const nowPerf = performance.now();
            const pState = typeof ytPlayer.getPlayerState === "function" ? ytPlayer.getPlayerState() : -1;
            if (pState !== window.YT.PlayerState.PLAYING) {
                lastObservedYtTime = raw;
                lastObservedYtPerf = nowPerf;
                return raw;
            }
            if (Math.abs(raw - lastObservedYtTime) > 0.001) {
                lastObservedYtTime = raw;
                lastObservedYtPerf = nowPerf;
                return raw;
            }
            return lastObservedYtTime + Math.min(0.30, Math.max(0, (nowPerf - lastObservedYtPerf) / 1000));
        }

        function resetInterpolatedPlayerClock() {
            lastObservedYtTime = -1;
            lastObservedYtPerf = 0;
        }

        function seekPlayerTo(positionSec, allowSeekAhead = true) {
            if (!ytPlayer || typeof ytPlayer.seekTo !== "function") return;
            resetInterpolatedPlayerClock();
            try {
                ytPlayer.seekTo(Math.max(0, Number(positionSec) || 0), allowSeekAhead);
            } finally {
                resetInterpolatedPlayerClock();
            }
        }

        function loadPlayerVideoById(options) {
            if (!ytPlayer || typeof ytPlayer.loadVideoById !== "function") return;
            resetInterpolatedPlayerClock();
            try {
                ytPlayer.loadVideoById(options);
            } finally {
                resetInterpolatedPlayerClock();
            }
        }

        async function calibratePreciseServerClock() {
            if (!db || !termqPresenceId) return false;
            if (activeClockCalibrationPromise) return activeClockCalibrationPromise;
            activeClockCalibrationPromise = (async () => {
                const ownRef = ref(db, ROOM_ROOT + "/presence/" + termqPresenceId);
                let best = null;
                for (let i = 0; i < 6; i++) {
                    const t0 = performance.now();
                    await update(ownRef, { lastSeen: serverTimestamp() });
                    const t1 = performance.now();
                    const snap = await get(ownRef);
                    const serverTs = Number(snap.val()?.lastSeen || 0);
                    const rtt = t1 - t0;
                    if (serverTs > 0 && rtt < 1500 && (!best || rtt < best.rtt)) {
                        best = { rtt, serverTs, midPerf: t0 + rtt / 2 };
                    }
                }
                if (!best) return false;
                clockAnchorServerMs = best.serverTs;
                clockAnchorPerfMs = best.midPerf;
                serverClockReady = true;
                clockCalibrated = true;
                return true;
            })().finally(() => { activeClockCalibrationPromise = null; });
            return activeClockCalibrationPromise;
        }

        function getServerNow() {
            return clockAnchorServerMs + (performance.now() - clockAnchorPerfMs);
        }

        function getEffectiveAudioLatencySec() {
            return deviceAudioOffsetMs / 1000;
        }

        function getSharedAudioLatencySec() {
            return 0;
        }

        function updateDeviceAudioOffsetUI() {
            const value = document.getElementById("audio-offset-val");
            if (value) value.textContent = `${deviceAudioOffsetMs > 0 ? "+" : ""}${(deviceAudioOffsetMs / 1000).toFixed(2)} วิ`;
        }

        let audioOffsetApplyTimer = null;

        function adjustDeviceAudioOffset(deltaMs) {
            const direction = Number(deltaMs) < 0 ? -1 : 1;
            deviceAudioOffsetMs = Math.max(-1000, Math.min(1000, deviceAudioOffsetMs + (direction * 50)));
            safeSetStorage(AUDIO_OFFSET_STORAGE_KEY, String(deviceAudioOffsetMs));
            updateDeviceAudioOffsetUI();
            clearTimeout(audioOffsetApplyTimer);
            audioOffsetApplyTimer = setTimeout(() => {
                audioOffsetApplyTimer = null;
                resetInterpolatedPlayerClock();
                // The offset is device-local; align this player without publishing to Firebase.
                if (state.nowPlaying && ytPlayer && ytPlayerReady) {
                    // Cancel any older convergence run so the latest offset is always applied.
                    activeConvergeRunId++;
                    isConvergingSync = false;
                    activeConvergePromise = null;
                    convergeSyncToGreen({ silent: true, maxAttempts: 4, manual: true }).catch(error => {
                        console.warn("[TermQ] Device audio offset convergence failed:", error);
                    });
                }
            }, 350);
            return deviceAudioOffsetMs;
        }

        function bindDeviceAudioOffsetControls() {
            const minus = document.getElementById("audio-offset-minus");
            const plus = document.getElementById("audio-offset-plus");
            if (minus && minus.dataset.offsetBound !== "true") {
                minus.dataset.offsetBound = "true";
                minus.addEventListener("click", () => adjustDeviceAudioOffset(-50));
            }
            if (plus && plus.dataset.offsetBound !== "true") {
                plus.dataset.offsetBound = "true";
                plus.addEventListener("click", () => adjustDeviceAudioOffset(50));
            }
            updateDeviceAudioOffsetUI();
        }

        function bindManualSyncInteractions() {
            const button = document.getElementById("manual-sync-btn");
            const actions = button?.closest(".np-heading-actions");
            if (!button || !actions || button.dataset.syncBound === "true") return;
            button.dataset.syncBound = "true";
            button.style.userSelect = "none";
            button.style.webkitUserSelect = "none";
            button.style.webkitTouchCallout = "none";
            let pressStartedAt = 0;
            let longPressHandled = false;
            let activePointerId = null;
            const closePanel = () => actions.classList.remove("is-offset-open");
            button.addEventListener("pointerdown", event => {
                if (event.button !== undefined && event.button !== 0) return;
                pressStartedAt = performance.now();
                longPressHandled = false;
                activePointerId = event.pointerId;
            });
            button.addEventListener("pointerup", event => {
                if (activePointerId !== null && event.pointerId !== activePointerId) return;
                const elapsed = performance.now() - pressStartedAt;
                const wasLongPressHandled = longPressHandled;
                activePointerId = null;
                pressStartedAt = 0;
                longPressHandled = false;
                if (elapsed >= 420) {
                    actions.classList.toggle("is-offset-open");
                    event.preventDefault();
                    return;
                }
                if (elapsed < 400 && !wasLongPressHandled) {
                    event.preventDefault();
                    handleManualSync();
                }
            });
            const cancelPress = event => {
                if (activePointerId !== null && event.pointerId !== activePointerId) return;
                activePointerId = null;
                pressStartedAt = 0;
                longPressHandled = false;
            };
            button.addEventListener("pointercancel", cancelPress);
            button.addEventListener("pointerleave", cancelPress);
            button.addEventListener("click", event => {
                event.preventDefault();
                event.stopImmediatePropagation();
            }, true);
            button.addEventListener("contextmenu", event => event.preventDefault());
            if (document.documentElement.dataset.offsetDismissBound !== "true") {
                document.documentElement.dataset.offsetDismissBound = "true";
                document.addEventListener("click", event => {
                    const openActions = document.querySelector(".np-heading-actions.is-offset-open");
                    if (openActions && !openActions.contains(event.target)) openActions.classList.remove("is-offset-open");
                });
                document.addEventListener("keydown", event => {
                    const openActions = document.querySelector(".np-heading-actions.is-offset-open");
                    if (event.key === "Escape" && openActions) {
                        openActions.classList.remove("is-offset-open");
                        event.stopImmediatePropagation();
                    }
                }, true);
            }
            bindDeviceAudioOffsetControls();
        }

        let db = null;
        let autoDjPoolPrewarmed = false;
        let firebaseInitError = "";
        let presenceHeartbeatId = null;
        let presenceUnsubscribe = null;
        let onlinePresenceCount = 0;
        let previousPresenceCount = 0;
        const onlinePresenceClientIds = new Set();
        let presenceInitialized = false;
        let playbackWatchdogId = null;
        let autoDjRetryTimer = null;
        let autoDjRetryAttempts = 0;
        let ytApiReady = false;
        let ytPlayer = null;
        let ytPlayerReady = false;
        let playerReadyWatchdogTimer = null;
        let playerPlaybackRecoveryTimer = null;
        let playerReadyRecoveryAttempts = 0;
        let playerPlaybackRecoveryAttempts = 0;
        let playerBufferingStallCount = 0;
        let coordinatedStartTimer = null;
        let lastPlaylistImportCount = 0;
        let currentLoadedInstanceId = null;
        let currentPlayerOwnerMode = null;
        let lastOwnerWriteAt = 0;
        let ownerInitialSyncedInstance = null;
        let isAdvancing = false;
        let consecutiveOverlengthSkips = 0;
        let lastAutoDjSeekPublishAt = 0;
        let lastAutoDjObservedPosition = null;
        let ignoreAutoDjSeekUntil = 0;

        let preselectedNextTrack = null;
        let prefetchedLyricsKey = "";
        let autoDjPreselectPromise = null;
        let autoDjPreselectedForInstanceId = null;

        let syncTimerId = null;
        let lockedStreakCount = 0;
        let lastSyncDotMode = "";
        let lastSyncTitleMsBucket = -1;
        let driftSamples = [];
        let latestStableDrift = null;
        let latestStableDriftInstanceId = null;
        let pendingSeekCheck = null;
        let adaptiveSeekCheckTimer = null;
        let initialPrecisionSeekInstanceId = null;
        let lastHardSeekAt = 0;
        let lastInitialJoinSyncAt = 0;
        let iosAutoHardSeekTrack = "", iosAutoHardSeekTimes = [], iosAutoHardSeekBlockedUntil = 0;
        let lastMicroBurstAt = 0;
        let burstActiveUntil = 0;
        let burstRestoreTimer = null;
        let postPlayLockTimer = null;
        const savedSeekLeadRaw = Number(safeGetStorage("termq_seek_lead_sec_v1"));
        let adaptiveSeekLeadSec = (safeGetStorage("termq_seek_lead_sec_v1") !== "" && Number.isFinite(savedSeekLeadRaw))
            ? Math.min(1.2, Math.max(-0.5, savedSeekLeadRaw))
            : (isAndroidDevice ? 0.16 : IS_IOS_DEVICE ? 0.30 : 0.20);
        let activeConvergeRunId = 0;
        let activeConvergePromise = null;
        let isConvergingSync = false;
        let currentChatDateKey = "";
        let unsubscribeChatListener = null;
        let unreadChatCount = 0;
        let cooldownTimerId = null;

        function stopSyncLoop() {
            if (syncTimerId !== null) {
                clearTimeout(syncTimerId);
                syncTimerId = null;
            }
        }

        function resetSyncRuntime() {
            stopSyncLoop();
            lockedStreakCount = 0;
            lastSyncDotMode = "";
            lastSyncTitleMsBucket = -1;
            driftSamples = [];
            pendingSeekCheck = null;
            clearTimeout(adaptiveSeekCheckTimer);
            adaptiveSeekCheckTimer = null;
            initialPrecisionSeekInstanceId = null;
            lastHardSeekAt = 0;
            lastMicroBurstAt = 0;
            burstActiveUntil = 0;
            clearTimeout(burstRestoreTimer);
            clearTimeout(postPlayLockTimer);
            burstRestoreTimer = null;
            postPlayLockTimer = null;
            if (ytPlayer && ytPlayerReady && typeof ytPlayer.setPlaybackRate === "function") {
                try { ytPlayer.setPlaybackRate(1); } catch { }
            }
        }

        function median3(arr) {
            const sorted = [...arr].sort((a, b) => a - b);
            return sorted[Math.floor(sorted.length / 2)];
        }

        async function measureStableDrift(trackInstance, edges = 2) {
            if (!ytPlayer || !ytPlayerReady || typeof ytPlayer.getCurrentTime !== "function") return null;
            const samples = [];
            const wait = ms => new Promise(r => setTimeout(r, ms));
            for (let edge = 0; edge < edges; edge++) {
                if (!state.nowPlaying || state.nowPlaying.instanceId !== trackInstance) return null;
                let prevRaw = Number(ytPlayer.getCurrentTime());
                if (!Number.isFinite(prevRaw)) return null;
                const startedAt = performance.now();
                let captured = false;
                while (performance.now() - startedAt < 650) {
                    await wait(15);
                    if (!state.nowPlaying || state.nowPlaying.instanceId !== trackInstance) return null;
                    let pState = -1;
                    try { pState = ytPlayer.getPlayerState(); } catch { }
                    if (pState !== window.YT.PlayerState.PLAYING) return null;
                    const curRaw = Number(ytPlayer.getCurrentTime());
                    if (Number.isFinite(curRaw) && curRaw > prevRaw + 0.005) {
                        const nowPerf = performance.now();
                        lastObservedYtTime = curRaw;
                        lastObservedYtPerf = nowPerf;
                        samples.push(curRaw - getTargetPlaybackSec(state.nowPlaying));
                        captured = true;
                        break;
                    }
                }
                if (!captured) {
                    samples.push(getInterpolatedPlayerTime() - getTargetPlaybackSec(state.nowPlaying));
                }
            }
            if (!samples.length || !state.nowPlaying || state.nowPlaying.instanceId !== trackInstance) return null;
            const stableDrift = samples.length >= 3
                ? median3(samples)
                : samples.reduce((sum, value) => sum + value, 0) / samples.length;
            latestStableDrift = stableDrift;
            latestStableDriftInstanceId = trackInstance;
            return stableDrift;
        }

        function getTodayDateKey() {
            const nowDate = new Date(getServerNow());
            if (BANGKOK_DATE_FMT) {
                try {
                    const parts = BANGKOK_DATE_FMT.formatToParts(nowDate);
                    const y = parts.find((p) => p.type === "year").value;
                    const m = parts.find((p) => p.type === "month").value;
                    const d = parts.find((p) => p.type === "day").value;
                    return `${y}-${m}-${d}`;
                } catch { }
            }
            const y = nowDate.getFullYear();
            const m = String(nowDate.getMonth() + 1).padStart(2, "0");
            const d = String(nowDate.getDate()).padStart(2, "0");
            return `${y}-${m}-${d}`;
        }

        function isCurrentTrackOwner(track) {
            if (!track || track.isAutoDj || track.isCentralClock) return false;
            const ownerId = track.addedById || "";
            if (ownerId) return ownerId === termqClientId;
            return Boolean(state.currentUser && track.addedBy === state.currentUser);
        }

        // UI control rights are separate from who publishes the central playback clock.
        function isCurrentTrackController(track) {
            if (!track || track.isAutoDj) return false;
            const ownerId = track.addedById || "";
            if (ownerId) return ownerId === termqClientId;
            return Boolean(state.currentUser && track.addedBy === state.currentUser);
        }

        // Auto-DJ can be advanced by any connected client. Firebase's instanceId
        // transaction is the single-winner lock, so playback won't depend on the
        // device that originally started the Auto-DJ session staying online.
        function isCurrentTrackAdvancer(track) {
            if (!track) return false;
            if (track.isAutoDj) return true;
            if (track.isCentralClock) {
                const coordinatorId = track.playbackOwnerId || "";
                // The song's contributor can also skip their own track; the original
                // coordinator remains responsible for automatic end-of-track advances.
                return track.addedById === termqClientId || coordinatorId === termqClientId;
            }
            return isCurrentTrackOwner(track);
        }

        function getRoomTimelineSec(track) {
            if (!track) return 0;
            const base = Number(track.basePosition || 0);
            if (!track.isPlaying) return Math.max(0, base);
            const refTime = Number(track.updatedAt || track.startedAt || getServerNow());
            const serverNow = getServerNow();
            if (serverNow < refTime) return 0;
            const elapsed = Math.max(0, (serverNow - refTime) / 1000);
            return Math.max(0, base + elapsed);
        }

        function getTargetPlaybackSec(track) {
            return getRoomTimelineSec(track) + getEffectiveAudioLatencySec();
        }

        function getKnownTrackDurationSec(track) {
            if (!track) return 0;
            let ytDur = 0;
            try {
                const activeVid = String(ytPlayer?.getVideoData?.()?.video_id || "");
                if (ytPlayer && ytPlayerReady && activeVid === String(track.videoId || "")
                    && typeof ytPlayer.getDuration === "function") {
                    ytDur = Number(ytPlayer.getDuration()) || 0;
                }
            } catch { }
            if (ytDur > 10) return ytDur;
            const trackDur = Number(track.durationSec || 0);
            if (trackDur > 10) return trackDur;
            const hist = state.history.find(h => h && String(h.videoId) === String(track.videoId));
            const histDur = Number(hist?.durationSec || 0);
            return histDur > 10 ? histDur : 0;
        }

        let lastOverrunRecoverInstanceId = "";
        let lastOverrunRecoverAt = 0;
        function recoverOverrunTrackTimeline(track, rawTargetSec, durationSec) {
            if (!serverClockReady || !presenceInitialized) return false;
            if (!track || !track.isPlaying || !(durationSec > 10)
                || !(rawTargetSec >= durationSec - 1.5)) return false;
            const nowPerf = performance.now();
            if (lastOverrunRecoverInstanceId === track.instanceId
                && nowPerf - lastOverrunRecoverAt < 4000) return true;
            lastOverrunRecoverInstanceId = String(track.instanceId || "");
            lastOverrunRecoverAt = nowPerf;

            resetInterpolatedPlayerClock();
            isConvergingSync = false;
            lockedStreakCount = 0;
            const shouldAdvance = (presenceInitialized && onlinePresenceCount <= 1)
                || rawTargetSec >= durationSec + 2;
            if (shouldAdvance) {
                Promise.resolve(advanceTrack(track.instanceId, { naturalEnd: true })).catch(error => {
                    console.warn("[TermQ] Overrun track advance failed:", error);
                });
                setTimeout(() => {
                    if (!db || !state.nowPlaying || state.nowPlaying.instanceId !== track.instanceId) return;
                    const now = getServerNow();
                    runTransaction(ref(db, ROOM_ROOT + "/nowPlaying"), cur => {
                        if (!cur || cur.instanceId !== track.instanceId) return;
                        return {
                            ...cur, basePosition: 0, updatedAt: now,
                            lastActivePos: 0, lastActiveAt: now, isPlaying: true
                        };
                    }).catch(error => console.warn("[TermQ] Overrun timeline reset failed:", error));
                }, 3000);
            }
            return true;
        }

        // Volume Control Helpers (Per-Device) — Apple-style SVG Icons
        function getVolumeIcon(vol, muted) {
            if (muted || vol <= 0) return "🔇";
            if (vol <= 35) return "🔈";
            if (vol <= 70) return "🔉";
            return "🔊";
        }

        function getVolumeSvg(vol, muted) {
            const base = '<path d="M11 5L6 9H2v6h4l5 4V5z" fill="currentColor"/>';
            if (muted || vol <= 0) {
                return `<svg viewBox="-1 -1 26 26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${base}<line x1="22" y1="9" x2="16" y2="15"/><line x1="16" y1="9" x2="22" y2="15"/></svg>`;
            }
            if (vol <= 35) {
                return `<svg viewBox="-1 -1 26 26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${base}<path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>`;
            }
            if (vol <= 70) {
                return `<svg viewBox="-1 -1 26 26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${base}<path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M18.36 5.64a9 9 0 0 1 0 12.73"/></svg>`;
            }
            return `<svg viewBox="-1 -1 26 26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${base}<path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M18.36 5.64a9 9 0 0 1 0 12.73"/><path d="M21.18 2.82a13 13 0 0 1 0 18.36"/></svg>`;
        }

        let lastAppliedPlayerVolume = null;
        let voiceDuckActive = false;
        let androidAudioPipelineUnmuted = false;
        let androidLastVolumeIpcAt = 0;
        let androidVolumeIpcTimer = null;
        let volumeStorageDebounceTimer = null;

        function resetAndroidVolumeIpcState() {
            clearTimeout(androidVolumeIpcTimer);
            androidVolumeIpcTimer = null;
            androidLastVolumeIpcAt = 0;
            androidAudioPipelineUnmuted = false;
            lastAppliedPlayerVolume = null;
        }
        function flushAndroidVolumeNow() {
            if (!isAndroidDevice || !ytPlayer || !ytPlayerReady) return;
            try {
                const baseVol = isHardwareVolumeMobile ? 100 : state.volume;
                if (state.isMuted || baseVol <= 0) {
                    if (androidAudioPipelineUnmuted) {
                        if (lastAppliedPlayerVolume !== 0) {
                            ytPlayer.setVolume?.(0);
                            lastAppliedPlayerVolume = 0;
                        }
                    } else if (!ytPlayer.isMuted?.()) {
                        ytPlayer.mute?.();
                    }
                    return;
                }

                const targetVol = voiceDuckActive
                    ? Math.min(baseVol, Math.max(8, Math.round(baseVol * 0.15)))
                    : baseVol;

                if (!androidAudioPipelineUnmuted) {
                    // Permanently switch Android to volume-zero muting after the first unMute.
                    androidAudioPipelineUnmuted = true;
                    ytPlayer.unMute?.();
                    if (targetVol === 100) {
                        lastAppliedPlayerVolume = 100;
                    }
                }

                if (targetVol !== 100 && lastAppliedPlayerVolume !== targetVol) {
                    ytPlayer.setVolume?.(targetVol);
                    lastAppliedPlayerVolume = targetVol;
                } else if (targetVol === 100 && lastAppliedPlayerVolume !== 100) {
                    ytPlayer.setVolume?.(100);
                    lastAppliedPlayerVolume = 100;
                }
            } catch { }
        }

        function mutePlayerSafely() {
            if (!ytPlayer || !ytPlayerReady) return;
            try {
                if (isAndroidDevice && androidAudioPipelineUnmuted) {
                    if (lastAppliedPlayerVolume !== 0) {
                        ytPlayer.setVolume?.(0);
                        lastAppliedPlayerVolume = 0;
                    }
                    return;
                }
                if (!ytPlayer.isMuted?.()) ytPlayer.mute?.();
            } catch { }
        }

        function applyVolumeToPlayer({ immediate = false } = {}) {
            if (!ytPlayer || !ytPlayerReady) return;

            if (isAndroidDevice) {
                clearTimeout(androidVolumeIpcTimer);
                if (immediate) {
                    androidVolumeIpcTimer = null;
                    androidLastVolumeIpcAt = performance.now();
                    flushAndroidVolumeNow();
                } else {
                    androidVolumeIpcTimer = setTimeout(() => {
                        androidVolumeIpcTimer = null;
                        androidLastVolumeIpcAt = performance.now();
                        flushAndroidVolumeNow();
                    }, 320);
                }
                return;
            }

            try {
                const baseVol = isHardwareVolumeMobile ? 100 : state.volume;
                if (state.isMuted || baseVol <= 0) {
                    if (!ytPlayer.isMuted?.()) ytPlayer.mute?.();
                    return;
                }
                const targetVol = voiceDuckActive
                    ? Math.min(baseVol, Math.max(8, Math.round(baseVol * 0.15)))
                    : baseVol;
                if (lastAppliedPlayerVolume !== targetVol) {
                    ytPlayer.setVolume?.(targetVol);
                    lastAppliedPlayerVolume = targetVol;
                }
                if (ytPlayer.isMuted?.()) ytPlayer.unMute?.();
            } catch { }
        }
        function syncVoiceDuckingState() {
            const playing = Array.from(document.querySelectorAll(".chat-voice-audio"))
                .some((audio) => !audio.paused && !audio.ended);
            if (playing === voiceDuckActive) return;
            voiceDuckActive = playing;
            applyVolumeToPlayer();
        }

        function updateVolumeUI() {
            const muteBtn = document.getElementById("volume-mute-btn");
            const slider = document.getElementById("volume-slider");
            const pctLabel = document.getElementById("volume-pct");
            const pill = document.querySelector(".volume-control-pill");
            const baseVol = isHardwareVolumeMobile ? 100 : state.volume;
            const muted = Boolean(state.isMuted || baseVol === 0);
            const effectiveVol = muted ? 0 : baseVol;
            const iconKey = muted ? "muted" : (baseVol <= 35 ? "low" : (baseVol <= 70 ? "mid" : "high"));
            if (muteBtn) {
                if (!isHardwareVolumeMobile && muteBtn.dataset.volIconKey !== iconKey) {
                    muteBtn.innerHTML = getVolumeSvg(baseVol, muted);
                    muteBtn.dataset.volIconKey = iconKey;
                }
                const labelText = muted ? "เปิดเสียง" : "ปิดเสียง";
                if (muteBtn.getAttribute("aria-label") !== labelText) {
                    muteBtn.setAttribute("aria-label", labelText);
                }
                const expandedValue = muted ? "false" : "true";
                if (muteBtn.getAttribute("aria-expanded") !== expandedValue) {
                    muteBtn.setAttribute("aria-expanded", expandedValue);
                }
            }
            if (pill) pill.classList.toggle("is-muted", muted);
            if (isHardwareVolumeMobile) return;
            if (slider) {
                const sliderValue = String(effectiveVol);
                const volumePercent = `${effectiveVol}%`;
                if (slider.value !== sliderValue) slider.value = sliderValue;
                if (slider.style.getPropertyValue("--vol-pct") !== volumePercent) {
                    slider.style.setProperty("--vol-pct", volumePercent);
                }
                if (slider.disabled !== muted) slider.disabled = muted;
                const sliderTabIndex = muted ? -1 : 0;
                if (slider.tabIndex !== sliderTabIndex) slider.tabIndex = sliderTabIndex;
                const sliderAriaHidden = muted ? "true" : "false";
                if (slider.getAttribute("aria-hidden") !== sliderAriaHidden) {
                    slider.setAttribute("aria-hidden", sliderAriaHidden);
                }
            }
            if (pctLabel) {
                const percentText = `${effectiveVol}%`;
                if (pctLabel.textContent !== percentText) pctLabel.textContent = percentText;
                const labelAriaHidden = muted ? "true" : "false";
                if (pctLabel.getAttribute("aria-hidden") !== labelAriaHidden) {
                    pctLabel.setAttribute("aria-hidden", labelAriaHidden);
                }
            }
        }

        function setDeviceVolume(newVol, mutedFlag) {
            if (isHardwareVolumeMobile) {
                state.volume = 100;
                state.isMuted = Boolean(mutedFlag);
            } else {
                const clamped = Math.min(100, Math.max(0, Math.round(Number(newVol))));
                state.volume = clamped;
                state.isMuted = Boolean(mutedFlag) || clamped === 0;
            }
            applyVolumeToPlayer();
            if (isAndroidDevice) requestAnimationFrame(() => updateVolumeUI());
            else updateVolumeUI();
            clearTimeout(volumeStorageDebounceTimer);
            volumeStorageDebounceTimer = setTimeout(() => {
                volumeStorageDebounceTimer = null;
                if (!isHardwareVolumeMobile) safeSetStorage("termq_volume", String(state.volume));
                safeSetStorage("termq_muted", state.isMuted ? "1" : "0");
            }, 350);
        }

        // DOM Elements
        const elSystemBanner = document.getElementById("system-banner");
        const elKbToast = document.getElementById("kb-toast");
        const elNowPlaying = document.getElementById("now-playing-card");
        const elQueueList = document.getElementById("queue-list");
        const elQueueEmpty = document.getElementById("queue-empty");
        const elQuotaIndicator = document.getElementById("quota-indicator");
        const elUserNamePill = document.getElementById("user-pill");
        const elCurrentUserLabel = document.getElementById("current-user-label");
        const elThemeTogglePill = document.getElementById("theme-toggle-btn");
        const elPerfTogglePill = document.getElementById("perf-toggle-btn");

        const elChatDateBadge = document.getElementById("chat-date-badge");
        const elChatMessages = document.getElementById("chat-messages");
        const elChatNewMessages = document.getElementById("chat-new-messages");
        const elChatNewMessagesLabel = document.getElementById("chat-new-messages-label");
        const elChatForm = document.getElementById("chat-form");
        const elChatTextInput = document.getElementById("chat-text-input");
        // Mobile users do not have the keyboard shortcut hint.
        const chatMobileQuery = window.matchMedia("(max-width: 719px), (pointer: coarse)");
        const updateChatPlaceholder = () => {
            if (elChatTextInput) {
                elChatTextInput.placeholder = chatMobileQuery.matches
                    ? "พิมพ์แชท หรือวางรูป..."
                    : "กด 1 เพื่อพิมพ์แชท หรือวางรูป...";
            }
        };
        updateChatPlaceholder();
        chatMobileQuery.addEventListener?.("change", updateChatPlaceholder);
        const elChatFileInput = document.getElementById("chat-file-input");
        const elChatMediaBtn = document.getElementById("chat-media-btn");
        const elChatSendBtn = document.getElementById("chat-send-btn");
        const elChatAttachPreview = document.getElementById("chat-attachment-preview");
        const elChatPreviewImg = document.getElementById("chat-preview-img");
        const elChatPreviewVideo = document.getElementById("chat-preview-video");
        const elChatPreviewLabel = document.getElementById("chat-preview-label");
        const elChatRemoveMediaBtn = document.getElementById("chat-remove-media-btn");
        const elChatError = document.getElementById("chat-error");
        const elLightbox = document.getElementById("image-lightbox");
        const elLightboxImg = document.getElementById("lightbox-img");
        const elLightboxPrev=document.getElementById("lightbox-prev"),elLightboxNext=document.getElementById("lightbox-next"),elLightboxCounter=document.getElementById("lightbox-counter");let activeGallery=[],activeGalleryIndex=0;
        function openChatGallery(list,index){activeGallery=list||[];activeGalleryIndex=index||0;renderChatGallery();elLightbox.hidden=false;}
        function renderChatGallery(){if(!activeGallery.length)return;elLightboxImg.src=activeGallery[activeGalleryIndex];if(elLightboxCounter)elLightboxCounter.textContent=(activeGalleryIndex+1)+" / "+activeGallery.length;const multi=activeGallery.length>1;if(elLightboxPrev)elLightboxPrev.hidden=!multi;if(elLightboxNext)elLightboxNext.hidden=!multi;}
        function stepChatGallery(delta){if(!activeGallery.length)return;activeGalleryIndex=(activeGalleryIndex+delta+activeGallery.length)%activeGallery.length;renderChatGallery();}
        elLightboxPrev?.addEventListener("click",e=>{e.stopPropagation();stepChatGallery(-1);});elLightboxNext?.addEventListener("click",e=>{e.stopPropagation();stepChatGallery(1);});document.addEventListener("keydown",e=>{if(elLightbox.hidden)return;if(e.key==="ArrowLeft")stepChatGallery(-1);if(e.key==="ArrowRight")stepChatGallery(1);if(e.key==="Escape"){elLightbox.hidden=true;activeGallery=[];}});let galleryTouchX=0;elLightbox.addEventListener("touchstart",e=>{galleryTouchX=e.touches[0]?.clientX||0;},{passive:true});elLightbox.addEventListener("touchend",e=>{const dx=(e.changedTouches[0]?.clientX||galleryTouchX)-galleryTouchX;if(Math.abs(dx)>45)stepChatGallery(dx<0?1:-1);},{passive:true});

        const elNameModal = document.getElementById("name-modal");
        const elNameForm = document.getElementById("name-form");
        const elUserNameInput = document.getElementById("user-name-input");
        const elNameError = document.getElementById("name-error");
        const elCancelNameBtn = document.getElementById("cancel-name-btn");

        const elSearchArea = document.getElementById("search-area");
        const elSearchInput = document.getElementById("song-search-input");
        const elSearchClearBtn = document.getElementById("search-clear-btn");
        const elSearchSubmitBtn = document.getElementById("search-submit-btn");
        const elSearchPopover = document.getElementById("search-popover");
        const elSearchPopoverClose = document.getElementById("search-popover-close");
        const elCatalogLabel = document.getElementById("catalog-label");
        // Keep the search source visible and distinguish cache from fresh YouTube results.
        const catalogLabelObserver = new MutationObserver(() => {
            const label = elCatalogLabel.textContent || "";
            elCatalogLabel.classList.toggle("source-fresh", label.startsWith("ผลการค้นหาใหม่จาก YouTube"));
            elCatalogLabel.classList.toggle("source-local-cache", label.startsWith("ผลการค้นหาจากแคชในเครื่อง"));
            elCatalogLabel.classList.toggle("source-shared-cache", label.startsWith("ผลการค้นหาจากแคชส่วนกลาง"));
            elCatalogLabel.classList.toggle("source-history", label.startsWith("ผลการค้นหาจากประวัติ/คลังเพลง"));
            elCatalogLabel.classList.toggle("source-status", !/^(ผลการค้นหาใหม่จาก YouTube|ผลการค้นหาจากแคชในเครื่อง|ผลการค้นหาจากแคชส่วนกลาง|ผลการค้นหาจากประวัติ\/คลังเพลง)/.test(label));
        });
        catalogLabelObserver.observe(elCatalogLabel, { childList: true, characterData: true, subtree: true });
        catalogLabelObserver.takeRecords();
        elCatalogLabel.dispatchEvent(new Event("termq-catalog-label-ready"));
        const elCacheBadge = document.getElementById("cache-badge");
        const elCacheRefreshBtn = document.getElementById("cache-refresh-btn");
        const elSearchQuotaError = document.getElementById("search-quota-error");
        const elSearchResults = document.getElementById("search-results");


        const elModal = document.getElementById("custom-modal");
        const elOpenCustomBtn = document.getElementById("open-custom-btn");
        const elCloseModalBtn = document.getElementById("close-modal-btn");
        const elCancelModalBtn = document.getElementById("cancel-modal-btn");
        const elForm = document.getElementById("add-song-form");
        const elUrlInput = document.getElementById("yt-url");
        const elPreviewStrip = document.getElementById("yt-preview");
        const elPreviewImg = document.getElementById("yt-preview-img");
        const elPreviewStatus = document.getElementById("yt-preview-status");
        const elFormError = document.getElementById("form-error");
        const elSubmitBtn = document.getElementById("submit-song-btn");

        let bannerTimer = null;
        function showSystemBanner(msg, isInfo = false, autoHideMs = 0) {
            clearTimeout(bannerTimer);
            elSystemBanner.textContent = (isInfo ? "✨ " : "⚠️ ") + msg;
            elSystemBanner.classList.toggle("info", isInfo);
            elSystemBanner.hidden = false;
            if (autoHideMs > 0) {
                bannerTimer = setTimeout(() => { elSystemBanner.hidden = true; }, autoHideMs);
            }
        }

        function handleFirebaseListenerError(path) {
            return (err) => {
                const detail = err && err.message ? err.message : String(err || "unknown error");
                console.error("TermQ Firebase listener failed:", path, err);
                showSystemBanner("Firebase อ่านข้อมูล " + path + " ไม่สำเร็จ: " + detail);
                if (path.includes("chatByDay")) showChatError("โหลดแชทไม่สำเร็จ: " + detail);
            };
        }

        let kbToastTimer = null;
        function showKbToast(msg) {
            if (!elKbToast) return;
            clearTimeout(kbToastTimer);
            elKbToast.textContent = msg;
            elKbToast.hidden = false;
            kbToastTimer = setTimeout(() => { elKbToast.hidden = true; }, 1400);
        }

        window.onYouTubeIframeAPIReady = () => {
            ytApiReady = true;
            syncYouTubePlayer(false);
        };
        if (window.YT && window.YT.Player) ytApiReady = true;

        // Name Modal
        function openNameModal(allowCancel) {
            elUserNameInput.value = state.currentUser;
            elNameError.hidden = true;
            elCancelNameBtn.hidden = !allowCancel;
            elNameModal.classList.add("open");
            setTimeout(() => elUserNameInput.focus(), 60);
        }
        function closeNameModal() { elNameModal.classList.remove("open"); }
        function drawUserAvatarPreview(){const preview=document.getElementById("user-avatar-preview"),removeButton=document.getElementById("user-avatar-remove-btn");if(!preview)return;preview.replaceChildren();if(state.userAvatar){const img=document.createElement("img");img.alt="รูปโปรไฟล์";img.src=state.userAvatar;preview.appendChild(img);}else preview.textContent=(state.currentUser||"?").trim().slice(0,1).toUpperCase();if(removeButton)removeButton.hidden=!state.userAvatar;}
        async function compressUserAvatar(file){if(!file||!file.type?.startsWith("image/"))throw new Error("กรุณาเลือกไฟล์รูปภาพ");const image=await new Promise((resolve,reject)=>{const objectUrl=URL.createObjectURL(file),img=new Image();img.onload=()=>{URL.revokeObjectURL(objectUrl);resolve(img);};img.onerror=()=>{URL.revokeObjectURL(objectUrl);reject(new Error("เปิดรูปภาพไม่สำเร็จ"));};img.src=objectUrl;});const side=Math.min(image.naturalWidth,image.naturalHeight),canvas=document.createElement("canvas");canvas.width=canvas.height=96;canvas.getContext("2d").drawImage(image,(image.naturalWidth-side)/2,(image.naturalHeight-side)/2,side,side,0,0,96,96);let quality=.75,data=canvas.toDataURL("image/jpeg",quality);while(data.length>15*1024&&quality>.3){quality=Math.max(.3,quality-.08);data=canvas.toDataURL("image/jpeg",quality);}if(data.length>15*1024)throw new Error("ไฟล์รูปยังมีขนาดเกิน 15 KB");return data;}
        async function syncUserAvatarToFirebase(extra={}){state.queue.forEach(track=>{if(track.addedById===termqClientId)track.addedByAvatar=state.userAvatar||"";});if(db){const updates={};updates[ROOM_ROOT+"/presence/"+termqPresenceId+"/avatar"]=state.userAvatar||"";if(extra.userName)updates[ROOM_ROOT+"/presence/"+termqPresenceId+"/userName"]=extra.userName;state.queue.filter(track=>track.addedById===termqClientId&&track.key).forEach(track=>{updates[ROOM_ROOT+"/queue/"+track.key+"/addedByAvatar"]=state.userAvatar||"";});try{await update(ref(db),updates);}catch(error){console.warn("[TermQ] Avatar sync failed:",error);}}renderQueue();}
        const userAvatarInput=document.getElementById("user-avatar-input");
        document.getElementById("user-avatar-pick-btn")?.addEventListener("click",()=>userAvatarInput?.click());
        userAvatarInput?.addEventListener("change",async event=>{try{if(event.target.files?.[0]){state.userAvatar=await compressUserAvatar(event.target.files[0]);safeSetStorage("termq_user_avatar",state.userAvatar);drawUserAvatarPreview();await syncUserAvatarToFirebase();}}catch(error){elNameError.textContent=error.message||"เลือกรูปไม่สำเร็จ";elNameError.hidden=false;}finally{event.target.value="";}});
        document.getElementById("user-avatar-remove-btn")?.addEventListener("click",async()=>{state.userAvatar="";safeSetStorage("termq_user_avatar","");drawUserAvatarPreview();await syncUserAvatarToFirebase();});
        drawUserAvatarPreview();


        elUserNamePill.addEventListener("click", () => openNameModal(Boolean(state.currentUser)));
        elCancelNameBtn.addEventListener("click", closeNameModal);
        elNameForm.addEventListener("submit", async (e) => {
            e.preventDefault();
            const name = elUserNameInput.value.trim();
            const previousName = state.currentUser;
            if (!name) {
                elNameError.textContent = "กรุณาพิมพ์ชื่อเล่นก่อนเข้าห้องนะ";
                elNameError.hidden = false;
                return;
            }
            audioUnlocked = true;
            state.currentUser = name;
            safeSetStorage("termq_nickname", name);
            drawUserAvatarPreview();
            syncUserAvatarToFirebase({userName:name});
            closeNameModal();
            const normalizedName = name.normalize("NFC").trim().toLocaleLowerCase();
            const isPimName = normalizedName === "pim" || normalizedName === "พิม";
            if (isPimName) {
                const card = document.getElementById("pim-love-card");
                if (card) card.hidden = false;
            }
            updateStatusUI();
            renderNowPlaying(false);
            renderQueue();
            renderChat();
            if (db && previousName && previousName !== name) {
                try {
                    const legacyKey = safeUserKey(previousName);
                    const legacyRecord = state.users[legacyKey];
                    if (legacyRecord) {
                        const migration = await runTransaction(ref(db, `${ROOM_ROOT}/users/${getMyUserKey()}`), cur => cur || { ...legacyRecord, displayName: name });
                        if (migration.snapshot && migration.snapshot.exists()) state.users[getMyUserKey()] = migration.snapshot.val();
                    }
                } catch (error) {
                    console.warn("[TermQ] Legacy quota migration failed:", error);
                }
            }
            if (db && previousName !== name) {
                try {
                    const ownedQueue = state.queue.filter(track => track.addedById === termqClientId && track.key);
                    await Promise.all(ownedQueue.map(track => set(ref(db, `${ROOM_ROOT}/queue/${track.key}/addedBy`), name)));
                    if (!state.nowPlaying?.isAutoDj && state.nowPlaying?.addedById === termqClientId) {
                        await runTransaction(ref(db, ROOM_ROOT + "/nowPlaying"), cur => {
                            if (!cur || cur.isAutoDj || cur.addedById !== termqClientId) return;
                            return { ...cur, addedBy: name };
                        });
                    }
                    state.queue.forEach(track => { if (track.addedById === termqClientId) track.addedBy = name; });
                    if (!state.nowPlaying?.isAutoDj && state.nowPlaying?.addedById === termqClientId) state.nowPlaying.addedBy = name;
                    await set(ref(db, `${ROOM_ROOT}/users/${getMyUserKey()}/displayName`), name);
                    await set(ref(db, `${ROOM_ROOT}/presence/${termqPresenceId}/userName`), name);
                    renderQueue();
                    renderNowPlaying(false);
                } catch (error) {
                    console.warn("[TermQ] Nickname propagation failed:", error);
                    showKbToast("เปลี่ยนชื่อแล้ว แต่ซิงก์ชื่อในห้องบางส่วนไม่สำเร็จ");
                }
            }
        });

        const pimLoveClose = document.getElementById("pim-love-close");
        pimLoveClose?.addEventListener("click", () => {
            const card = document.getElementById("pim-love-card");
            if (card) card.hidden = true;
        });

        // Theme, Performance Mode, Quality, Genre Pulse & Fullscreen Helpers
        function applyTheme(theme) {
            state.theme = theme === "dark" ? "dark" : "light";
            document.documentElement.setAttribute("data-theme", state.theme);
            safeSetStorage("termq_theme", state.theme);
            if (elThemeTogglePill) {
                const dark = state.theme === "dark";
                elThemeTogglePill.innerHTML = dark ? '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.9 13A9 9 0 0 1 11 3.1 9 9 0 1 0 20.9 13Z"/></svg>' : '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/></svg>';
                elThemeTogglePill.setAttribute("aria-label", dark ? "เปลี่ยนเป็นโหมดสว่าง" : "เปลี่ยนเป็นโหมดมืด"); elThemeTogglePill.title = dark ? "โหมดมืด" : "โหมดสว่าง";
            }
        }

        function applyPerfMode(mode) {
            state.perfMode = mode === "battery" ? "battery" : "normal";
            document.documentElement.setAttribute("data-perf", state.perfMode);
            safeSetStorage("termq_perf_mode", state.perfMode);
            if (elPerfTogglePill) {
                const normal = state.perfMode === "normal";
                elPerfTogglePill.innerHTML = normal ? '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 2 4 14h7l-1 8 10-13h-7z"/></svg>' : '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="6" width="16" height="12" rx="2"/><path d="M21 10v4M7 14l3-4 2 3 3-4"/></svg>';
                elPerfTogglePill.setAttribute("aria-label", normal ? "เปิดโหมดประหยัดแบต" : "เปิดโหมดปกติ"); elPerfTogglePill.title = normal ? "โหมดปกติ" : "ประหยัดแบต";
                elPerfTogglePill.classList.toggle("active-normal", state.perfMode === "normal");
            }
            updatePulseState();
        }

        function applyVideoQuality(quality) {
            const q = quality || "default";
            state.videoQuality = q;
            safeSetStorage("termq_quality", q);
            fitVideoQuality();
        }

        // YouTube เลือกความละเอียดตามขนาดเครื่องเล่น (คูณความหนาแน่นจอ) เราจึงวาด iframe
        // ตามขนาดของระดับที่เลือก แล้วย่อ/ขยายให้พอดีกรอบ เป็นการ "ชี้นำ" ไม่ใช่การบังคับ
        const QUALITY_HEIGHT = { hd1080: 1080, hd720: 720, large: 480, medium: 360 };
        let videoStageObserver = null;
        function fitVideoQuality() {
            const stage = document.querySelector(".player-stage");
            const frame = stage?.querySelector("iframe");
            if (!frame) return;
            if (!videoStageObserver && window.ResizeObserver) {
                videoStageObserver = new ResizeObserver(() => fitVideoQuality());
                videoStageObserver.observe(stage);
            }
            const target = isSmartTv ? 0 : QUALITY_HEIGHT[state.videoQuality];
            const props = ["width", "height", "left", "top", "right", "bottom", "transform", "transform-origin"];
            if (!target || !stage.clientWidth || !stage.clientHeight) {
                props.forEach(name => frame.style.removeProperty(name));
                return;
            }
            const ratio = stage.clientHeight / stage.clientWidth;
            // ขั้นต่ำของเครื่องเล่น YouTube คือ 200x200
            const height = Math.max(200, Math.round(target / (window.devicePixelRatio || 1)));
            const width = Math.round(height / ratio);
            const values = [width + "px", height + "px", "0", "0", "auto", "auto", `scale(${stage.clientWidth / width})`, "0 0"];
            props.forEach((name, i) => frame.style.setProperty(name, values[i], "important"));
        }

        function updateSeekTimeline(previewSec) {
            const slider = document.getElementById("song-seek-slider");
            const currentLabel = document.getElementById("song-seek-current");
            const durationLabel = document.getElementById("song-seek-duration");
            if (!slider || !currentLabel || !durationLabel) return;
            const duration = ytPlayer && ytPlayerReady && typeof ytPlayer.getDuration === "function"
                ? Number(ytPlayer.getDuration()) : 0;
            const current = Number.isFinite(previewSec)
                ? previewSec
                : (ytPlayer && ytPlayerReady && typeof ytPlayer.getCurrentTime === "function"
                    ? Number(ytPlayer.getCurrentTime()) : getTargetPlaybackSec(state.nowPlaying));
            if (!(duration > 0)) {
                slider.max = "100";
                slider.value = "0";
                slider.disabled = true;
                currentLabel.textContent = formatTime(current);
                durationLabel.textContent = "--:--";
                slider.style.setProperty("--seek-pct", "0%");
                return;
            }
            const safeCurrent = Math.max(0, Math.min(duration, current || 0));
            slider.max = String(duration.toFixed(1));
            slider.value = String(safeCurrent.toFixed(1));
            slider.disabled = false;
            currentLabel.textContent = formatTime(safeCurrent);
            durationLabel.textContent = formatTime(duration);
            slider.style.setProperty("--seek-pct", `${(safeCurrent / duration) * 100}%`);
        }

        async function commitSharedSeek(positionSec) {
            if (!state.nowPlaying || !ytPlayer || !ytPlayerReady || !db) return;
            const track = state.nowPlaying;
            if (!track.isAutoDj && !isCurrentTrackController(track)) return;
            const duration = typeof ytPlayer.getDuration === "function" ? Number(ytPlayer.getDuration()) : 0;
            const target = Math.max(0, Math.min(duration > 0 ? duration : Number(positionSec), Number(positionSec) || 0));
            try {
                const sharedSeekPayload = {
                    ...track,
                    basePosition: Math.max(0, target - getSharedAudioLatencySec()),
                    updatedAt: getServerNow(),
                    seekById: termqClientId,
                    seekToken: makeInstanceId()
                };
                await set(ref(db, ROOM_ROOT + "/nowPlaying"), sharedSeekPayload);
                if (state.nowPlaying && state.nowPlaying.instanceId === track.instanceId) {
                    state.nowPlaying = sharedSeekPayload;
                }
                convergeSyncToGreen({ silent: true, maxAttempts: 6, manual: true }).catch(error => {
                    console.warn("[TermQ] Seek convergence failed:", error);
                });
                showKbToast(`⏩ ข้ามไปที่ ${formatTime(target)} แล้ว`);
            } catch (err) {
                console.warn("[TermQ] Shared seek failed:", err);
                showKbToast("เลื่อนเวลาไม่สำเร็จ ลองอีกครั้ง");
            }
            updateSeekTimeline(target);
            scheduleNextSyncTick();
        }

                function playerHeadingMarkup() {
            return `<div class="section-header-row np-heading-row" style="margin-bottom:0;">
                <h2 class="section-header">กำลังเล่นอยู่</h2>
                <div class="np-heading-actions">
                    <div class="audio-offset-ctrl" id="audio-offset-ctrl" title="จูนดีเลย์เสียงเฉพาะเครื่องนี้ (+ เร่งให้เร็วขึ้น / − ชะลอให้ช้าลง)">
                        <button type="button" class="audio-offset-btn" id="audio-offset-minus" aria-label="ชะลอเสียง 50 มิลลิวินาที">−</button>
                        <span class="audio-offset-val" id="audio-offset-val">${deviceAudioOffsetMs > 0 ? "+" : ""}${(deviceAudioOffsetMs / 1000).toFixed(2)} วิ</span>
                        <button type="button" class="audio-offset-btn" id="audio-offset-plus" aria-label="เร่งเสียง 50 มิลลิวินาที">+</button>
                    </div>
                    <button type="button" class="sync-indicator-btn" id="manual-sync-btn" title="แตะเพื่อซิงก์ทันที · กดค้างเพื่อปรับค่าดีเลย์ (วิ)" aria-label="ซิงก์ทันที กดค้างเพื่อปรับค่าดีเลย์ (วิ)">
                        <span class="sync-dot checking" id="sync-dot" aria-hidden="true"></span><span class="sr-only" id="sync-status">กำลังตรวจสอบ</span>
                    </button>
                </div>
            </div>`;
        }

        function updatePulseState() {
            if (window.TermQVisuals) {
                const allowAmbientCanvas = isDesktopDevice || isIpadDevice;
                window.TermQVisuals.updatePulseState(state, detectTrackProfile, getThumbUrl, allowAmbientCanvas, isIpadDevice);
            }
        }

        function updateFullscreenButton() {
            const button = document.getElementById("fullscreen-btn");
            const exitButton = document.getElementById("fs-exit-btn");
            const stage = document.getElementById("player-stage");
            const active = Boolean(document.fullscreenElement || document.webkitFullscreenElement || stage?.classList.contains("is-pseudo-fullscreen"));
            const icon = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3M21 16v3a2 2 0 0 1-2 2h-3"/></svg>';
            if (button) {
                button.innerHTML = icon;
                button.setAttribute("aria-label", "เต็มจอ");
                button.title = "เต็มจอ (F)";
            }
            if (exitButton) {
                exitButton.innerHTML = icon;
                exitButton.setAttribute("aria-label", "ออกจากเต็มจอ");
                exitButton.title = "เต็มจอ (F)";
            }
        }

        async function togglePlayerFullscreen() {
            const stage = document.getElementById("player-stage");
            if (!stage) return;

            const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
            if (fsEl) {
                try {
                    if (document.exitFullscreen) await document.exitFullscreen();
                    else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
                } catch { }
                stage.classList.remove("is-pseudo-fullscreen");
                updateFullscreenButton();
                return;
            }

            if (stage.classList.contains("is-pseudo-fullscreen")) {
                stage.classList.remove("is-pseudo-fullscreen");
                updateFullscreenButton();
                return;
            }

            try {
                if (stage.requestFullscreen) {
                    await stage.requestFullscreen();
                    updateFullscreenButton();
                    return;
                }
                if (stage.webkitRequestFullscreen) {
                    stage.webkitRequestFullscreen();
                    updateFullscreenButton();
                    return;
                }
            } catch { }
            // Fallback สำหรับมือถือ (เช่น iPhone/iOS) ที่ไม่รองรับ Fullscreen API บน div
            stage.classList.add("is-pseudo-fullscreen");
            updateFullscreenButton();
        }

        if (elThemeTogglePill) {
            elThemeTogglePill.addEventListener("click", () => {
                applyTheme(state.theme === "dark" ? "light" : "dark");
            });
        }
        if (elPerfTogglePill) {
            elPerfTogglePill.addEventListener("click", () => {
                const next = state.perfMode === "normal" ? "battery" : "normal";
                applyPerfMode(next);
                showKbToast(next === "normal" ? "⚡ โหมดปกติ: เปิดอะนิเมชันและไฟ Pulse เต็มรูปแบบ" : "🔋 โหมดประหยัดแบต: ปิดอะนิเมชันเพื่อความลื่นประหยัดไฟ");
            });
        }

        applyTheme(state.theme);
        applyPerfMode(state.perfMode);

        // Helpers
        function safeKey(str) {
            return encodeURIComponent((str || "").trim().toLowerCase()).replace(/\./g, "%2E");
        }
        function safeUserKey(name) {
            return encodeURIComponent((name || "").trim()).replace(/\./g, "%2E");
        }
        function escapeHtml(str) {
            const div = document.createElement("div");
            div.textContent = str || "";
            return div.innerHTML;
        }
        function decodeHtmlEntities(str) {
            const txt = document.createElement("textarea");
            txt.innerHTML = str || "";
            return txt.value;
        }
        function formatTime(totalSec) {
            const sec = Math.max(0, Math.floor(totalSec || 0));
            const m = Math.floor(sec / 60);
            const s = sec % 60;
            return `${m}:${String(s).padStart(2, "0")}`;
        }
        // Real-time Lyrics: timed LRCLIB first, then plain-lyrics fallback.
        const lyricsCache = new Map();
        const lyricsInFlight = new Map();
        let lyricsOpen = false;
        let lyricsTrackKey = "";
        let lyricsRows = [];
        let lyricsFetchKey = "";
        let lyricsFetchController = null;
        let lyricsRequestId = 0;
        let lyricsTicker = null;
        let lyricsActiveIndex = -1;
        let lyricsSynced = true;
        let lyricsUserScrollUntil = 0;
        let lyricsProgrammaticScrollUntil = 0;
        let lyricsScrollGuardBound = false;
        let activeLyricsReqId = 0;
        let activeLyricsVideoId = "";
        let lyricsCacheUnsubscribe = null;
        let lyricsCacheListeningVideoId = "";

        function getLyricsTrackKey(track) {
            return track ? `${String(track.videoId || "")}:\u0000${String(track.instanceId || "")}` : "";
        }

        function isActiveLyricsRequest(videoId, reqId) {
            return Boolean(videoId)
                && String(state.nowPlaying?.videoId || "") === String(videoId)
                && String(activeLyricsVideoId || "") === String(videoId)
                && Number(reqId) === activeLyricsReqId;
        }

        function stopLyricsCacheListener() {
            if (typeof lyricsCacheUnsubscribe === "function") {
                try { lyricsCacheUnsubscribe(); } catch { }
            }
            lyricsCacheUnsubscribe = null;
            lyricsCacheListeningVideoId = "";
        }

        function normalizeSharedLyricsRecord(raw, track) {
            if (!raw || typeof raw !== "object") return null;
            const videoId = String(track?.videoId || "");
            if (!videoId || String(raw.videoId || videoId) !== videoId || !Array.isArray(raw.rows)) return null;
            const rows = sanitizeLyricsRowsForTrack(raw.rows, track);
            return {
                rows,
                synced: Boolean(raw.synced && rows.length && rows.every(row => Number.isFinite(Number(row.time)))),
                found: rows.length > 0,
                source: String(raw.source || "firebase"),
                updatedAt: Number(raw.updatedAt) || 0,
                shared: true
            };
        }

        async function readSharedLyricsCache(track) {
            const videoId = String(track?.videoId || "");
            if (!db || !videoId) return null;
            try {
                const snapshot = await get(ref(db, "room/lyricsCache/" + videoId));
                if (!snapshot.exists()) return null;
                const value = normalizeSharedLyricsRecord(snapshot.val(), track);
                return value?.found ? value : null;
            } catch (error) {
                console.warn("[TermQ] Shared lyrics cache read failed:", error);
                return null;
            }
        }

        function applySharedLyricsSnapshot(snapshot, track, reqId) {
            if (!isActiveLyricsRequest(track?.videoId, reqId) || !snapshot?.exists()) return;
            const incoming = normalizeSharedLyricsRecord(snapshot.val(), track);
            if (!incoming?.found) return;
            const previous = lyricsCache.get(String(track.videoId));
            if (previous?.synced && !incoming.synced) return;
            if (previous?.found && previous.synced === incoming.synced
                && Number(previous.updatedAt || 0) > incoming.updatedAt) return;
            lyricsCache.set(String(track.videoId), incoming);
            lyricsRows = incoming.rows;
            lyricsSynced = incoming.synced;
            lyricsActiveIndex = -1;
            renderLyricsRows(track.videoId, reqId);
            if (lyricsOpen && lyricsSynced) {
                startLyricsTicker();
                syncActiveLyricsLine(track.videoId, reqId, true);
            }
        }

        function subscribeLyricsCache(track, reqId) {
            const videoId = String(track?.videoId || "");
            if (!db || !videoId || lyricsCacheListeningVideoId === videoId) return;
            stopLyricsCacheListener();
            try {
                lyricsCacheListeningVideoId = videoId;
                lyricsCacheUnsubscribe = onValue(
                    ref(db, "room/lyricsCache/" + videoId),
                    snapshot => applySharedLyricsSnapshot(snapshot, track, reqId),
                    error => console.warn("[TermQ] Shared lyrics listener failed:", error)
                );
            } catch (error) {
                lyricsCacheListeningVideoId = "";
                console.warn("[TermQ] Could not subscribe shared lyrics:", error);
            }
        }

        async function persistSharedLyricsCache(videoId, rows, synced, source) {
            if (!db || !videoId || !Array.isArray(rows) || !rows.length) return null;
            const payload = {
                videoId: String(videoId),
                rows,
                synced: Boolean(synced),
                source: String(source || "unknown"),
                updatedAt: Math.round(getServerNow())
            };
            try {
                const tx = await runTransaction(ref(db, "room/lyricsCache/" + videoId), current => {
                    if (current?.synced === true && payload.synced !== true) return;
                    if (current?.synced === true && payload.synced === true) return;
                    return payload;
                });
                const stored = tx.snapshot?.exists() ? tx.snapshot.val() : payload;
                return {
                    rows: Array.isArray(stored?.rows) ? stored.rows : payload.rows,
                    synced: Boolean(stored?.synced),
                    found: Array.isArray(stored?.rows) && stored.rows.length > 0,
                    source: String(stored?.source || payload.source),
                    updatedAt: Number(stored?.updatedAt) || payload.updatedAt,
                    shared: true
                };
            } catch (error) {
                console.warn("[TermQ] Shared lyrics cache write failed:", error);
                return { rows, synced: Boolean(synced), found: true, source: payload.source, updatedAt: payload.updatedAt };
            }
        }

        function isLyricsPlaybackOwner(track) {
            const ownerId = String(track?.playbackOwnerId || track?.addedById || "");
            return Boolean(ownerId && ownerId === termqClientId);
        }

        function bindLyricsManualScrollGuard() {
            if (lyricsScrollGuardBound) return;
            const isLyricsTarget = target => target instanceof Element && Boolean(target.closest("#lyrics-lines"));
            const pauseAutoScroll = event => {
                if (isLyricsTarget(event.target)) lyricsUserScrollUntil = performance.now() + 4000;
            };
            document.addEventListener("wheel", pauseAutoScroll, { passive: true, capture: true });
            document.addEventListener("touchstart", pauseAutoScroll, { passive: true, capture: true });
            document.addEventListener("pointerdown", pauseAutoScroll, { passive: true, capture: true });
            lyricsScrollGuardBound = true;
        }

        function getLrcArtistTag(lrc) {
            const match = String(lrc || "").match(/^\s*\[ar:([^\]]+)\]/im);
            return match ? match[1].trim() : "";
        }

        function getLrcTitleTag(lrc) {
            const match = String(lrc || "").match(/^\s*\[ti:([^\]]+)\]/im);
            return match ? match[1].trim() : "";
        }

        function parseLrcLyrics(lrc) {
            const rows = [];
            String(lrc || "").split(/\r?\n/).forEach(line => {
                const matches = [...line.matchAll(/\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
                const text = line.replace(/\[[^\]]+\]/g, "").trim();
                if (!text || !matches.length) return;
                matches.forEach(match => {
                    const fraction = match[3] ? Number("0." + match[3]) : 0;
                    rows.push({ time: Number(match[1]) * 60 + Number(match[2]) + fraction, text });
                });
            });
            return rows.sort((a, b) => a.time - b.time);
        }

        function cleanLyricsTitle(title) {
            return String(title || "").replace(/\s*[-|｜]\s*(official\s*)?(music\s*)?video.*$/i, "")
                .replace(/\s*\((official|lyrics?|audio|visuali[sz]er|mv|hd).*?\)\s*/ig, "")
                .replace(/\s*\[(official|lyrics?|audio|mv).*?\]\s*/ig, "")
                .replace(/\s*#shorts?\b/ig, "")
                .replace(/\b(?:official\s*)?(?:omv|m\/v|mv)\b/ig, " ")
                .replace(/\b(?:ft|feat|featuring|prod)\.?\s+[^()[\]{}|]+$/ig, "")
                .replace(/\s*[-|｜]\s*(?:official\s*)?(?:mv|lyric(?:s)?\s*video|audio|visualizer).*$/ig, "")
                .trim();
        }


        function normalizeArtistName(value) {
            return String(value || "").toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
        }

        function extractExpectedArtists(track) {
            const values = new Set();
            const add = value => {
                const clean = String(value || "").trim().replace(/^[-–—|\s]+|[-–—|\s]+$/g, "");
                if (!clean) return;
                values.add(clean);
                const normalized = normalizeArtistName(clean);
                if (normalized) {
                    values.add(normalized);
                    const withoutChannelNumber = normalized.replace(/\d+$/, "");
                    if (withoutChannelNumber && withoutChannelNumber !== normalized) values.add(withoutChannelNumber);
                }
            };
            const title = String(track?.title || "");
            const channel = String(track?.channel || "");
            const separators = /\s*(?:-|–|—|\|)\s*|\s+\b(?:by|x|ft\.?|feat\.?)\s+/i;
            title.split(separators).forEach(add);
            const channelArtist = channel
                .replace(/\s*-\s*topic\s*$/i, "")
                .replace(/\b(?:official|vevo|records?|music|channel|lyrics|tv|entertainment)\b/ig, " ")
                .replace(/[()[\]{}]/g, " ")
                .replace(/\s+/g, " ").trim();
            add(channelArtist);
            add(track?.artist);
            return [...values];
        }

        function isArtistMatchForTrack(returnedArtist, expectedArtists, allowVideoIdOnly = false) {
            const returned = String(returnedArtist || "").trim();
            const expected = Array.isArray(expectedArtists) ? expectedArtists : [];
            if (!returned) return Boolean(allowVideoIdOnly);
            if (!expected.length) return false;
            const actual = normalizeArtistName(returned);
            if (!actual) return false;
            for (const candidate of expected) {
                const wanted = normalizeArtistName(candidate);
                if (!wanted) continue;
                if (actual.includes(wanted) || wanted.includes(actual)) return true;
                const actualWords = String(returned).toLocaleLowerCase().split(/[^\p{L}\p{N}]+/u).filter(word => word.length >= 2);
                const wantedWords = String(candidate).toLocaleLowerCase().split(/[^\p{L}\p{N}]+/u).filter(word => word.length >= 2);
                if (actualWords.some(word => wantedWords.includes(word))) return true;
            }
            return false;
        }

        function isLiriqoArtistCompatible(data, expectedArtists, allowVideoIdOnly = false) {
            const artists = [
                data?.artist, data?.author, data?.primary?.artist, data?.primary?.track?.artist,
                data?.track?.artist, data?.result?.artist, data?.metadata?.artist
            ].filter(value => typeof value === "string" && value.trim());
            if (!artists.length) return false;
            return artists.every(artist => isArtistMatchForTrack(artist, expectedArtists, false));
        }

        function getLyricsSearchTerms(track) {
            const rawTitle = cleanLyricsTitle(track?.title || "");
            const split = rawTitle.split(/\s[-–—|｜]\s/).map(part => part.trim()).filter(Boolean);
            const channel = String(track?.channel || track?.artist || "").trim();
            const genericChannel = /^(youtube|topic|vevo|official|music|records?)$/i.test(channel);
            const normalize = value => String(value || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
            let songTitle = rawTitle;
            let parsedArtist = "";

            if (split.length > 1) {
                const left = split[0];
                const right = split.slice(1).join(" - ");
                const channelKey = normalize(channel);
                const leftKey = normalize(left);
                const rightKey = normalize(right);
                // Resolve "Artist - Song" versus "Song - Artist" using the
                // actual YouTube channel/artist metadata whenever possible.
                if (!genericChannel && channelKey && (leftKey.includes(channelKey) || channelKey.includes(leftKey))) {
                    parsedArtist = left;
                    songTitle = right;
                } else if (!genericChannel && channelKey && (rightKey.includes(channelKey) || channelKey.includes(rightKey))) {
                    songTitle = left;
                    parsedArtist = right;
                } else {
                    // Official music uploads most often use "Artist - Song".
                    parsedArtist = left;
                    songTitle = right;
                }
            }

            const artist = parsedArtist || (!genericChannel ? channel : "");
            return {
                title: songTitle,
                artist,
                candidates: [...new Set([songTitle, rawTitle].filter(Boolean))],
                artistCandidates: [...new Set([parsedArtist, !genericChannel ? channel : ""].filter(Boolean))]
            };
        }

        function isTitleMatchForTrack(returnedTitle, track, allowEmpty = false) {
            if (typeof returnedTitle !== "string" || !returnedTitle.trim()) return Boolean(allowEmpty);
            const search = getLyricsSearchTerms(track);
            const artistNames = [...new Set([...(extractExpectedArtists(track) || []), search.artist, track?.artist, track?.channel].filter(value => typeof value === "string" && value.trim()))];
            const clean = value => {
                let result = cleanLyricsTitle(value)
                    .replace(/\([^)]*(?:official\s*(?:m\/?v|mv|omv)|acoustic|lyrics?|audio|live|visuali[sz]er)[^)]*\)/ig, " ")
                    .replace(/\[[^\]]*(?:official\s*(?:m\/?v|mv|omv)|acoustic|lyrics?|audio|live|visuali[sz]er)[^\]]*\]/ig, " ")
                    .replace(/\b(?:ft|feat|featuring)\.?\s+.*$/ig, " ")
                    .replace(/\b(?:official\s*)?(?:omv|m\/v|mv)\b/ig, " ")
                    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
                    .replace(/\s+/g, " ").trim();
                for (const artist of artistNames) {
                    const name = String(artist).trim().toLocaleLowerCase();
                    if (name.length >= 2) result = result.split(name).join(" ");
                }
                return result.toLocaleLowerCase().replace(/\s+/g, " ").trim();
            };
            const actual = clean(returnedTitle);
            const targets = [...new Set([search.title, cleanLyricsTitle(track?.title || "")].map(clean).filter(Boolean))];
            if (!actual || !targets.length) return Boolean(allowEmpty);
            const partTag = value => /(?:\bpart\s*(?:ii|2)\b|ภาค\s*2)/iu.test(value) ? "2" : "";
            const tokens = value => value.split(/[^\p{L}\p{N}]+/u).filter(word => [...word].length >= 2);
            return targets.some(target => {
                const actualPart = partTag(actual), targetPart = partTag(target);
                if (actualPart !== targetPart && (actualPart || targetPart)) return false;
                const a = actual.replace(/\s+/g, ""), t = target.replace(/\s+/g, "");
                if (a === t || (a.length >= 3 && t.includes(a)) || (t.length >= 3 && a.includes(t))) return true;
                const wanted = tokens(target), got = new Set(tokens(actual));
                return wanted.length > 0 && wanted.filter(word => got.has(word)).length / wanted.length >= 0.5;
            });
        }

        function isLiriqoTrackCompatible(data, track, expectedArtists, allowVideoIdOnly = false) {
            if (!isLiriqoArtistCompatible(data, expectedArtists, allowVideoIdOnly)) return false;
            const returnedTitle = [data?.title, data?.name, data?.primary?.title, data?.primary?.name,
                data?.primary?.track?.title, data?.track?.title, data?.result?.title, data?.metadata?.title]
                .find(value => typeof value === "string" && value.trim());
            return isTitleMatchForTrack(returnedTitle, track, false);
        }
        function renderLyricsRows(videoId = String(state.nowPlaying?.videoId || ""), reqId = activeLyricsReqId) {
            if (!isActiveLyricsRequest(videoId, reqId)) return;
            const list = document.getElementById("lyrics-lines");
            const status = document.getElementById("lyrics-status");
            if (!list) return;
            if (!lyricsRows.length) return;
            list.classList.remove("is-empty");
            list.innerHTML = lyricsRows.map((row, index) =>
                `<p class="lyrics-line" data-lyrics-index="${index}">${escapeHtml(row.text)}</p>`
            ).join("");
            if (status) status.textContent = lyricsSynced ? "เนื้อเพลงพร้อมซิงค์" : "เนื้อเพลงทั่วไป · ไม่มีเวลาไทม์สแตมป์";
            lyricsActiveIndex = -1;
            syncActiveLyricsLine(videoId, reqId, true);
            if (lyricsOpen && lyricsSynced) startLyricsTicker();
        }

        function updateLyricsHighlight(forceScroll = false) {
            if (!lyricsOpen || !lyricsRows.length || !lyricsSynced) return;
            let current = -1;
            const playerTime = ytPlayer && ytPlayerReady && typeof ytPlayer.getCurrentTime === "function"
                ? getInterpolatedPlayerTime() : NaN;
            const time = Number.isFinite(playerTime) ? playerTime : getTargetPlaybackSec(state.nowPlaying);
            for (let i = 0; i < lyricsRows.length; i++) {
                if (lyricsRows[i].time <= time + 0.12) current = i;
                else break;
            }
            if (current === lyricsActiveIndex && !forceScroll) return;
            lyricsActiveIndex = current;
            const container = document.getElementById("lyrics-lines");
            if (!container) return;
            container.querySelectorAll(".lyrics-line").forEach((line, index) => {
                line.classList.toggle("is-active", index === current);
                line.classList.toggle("is-past", index < current);
            });
            if (current < 0 || performance.now() < lyricsUserScrollUntil) return;
            const active = container.querySelector(`[data-lyrics-index="${current}"]`);
            if (!active) return;
            const activeRect = active.getBoundingClientRect();
            const containerRect = container.getBoundingClientRect();
            const targetTop = container.scrollTop + activeRect.top - containerRect.top
                - (container.clientHeight / 2) + (active.clientHeight / 2);
            const nextTop = Math.max(0, Math.min(container.scrollHeight - container.clientHeight, targetTop));
            if (Math.abs(container.scrollTop - nextTop) < 3) return;
            lyricsProgrammaticScrollUntil = performance.now() + 900;
            container.scrollTo({ top: nextTop, behavior: (isSmartTv || forceScroll) ? "auto" : "smooth" });
        }

        function syncActiveLyricsLine(videoId = activeLyricsVideoId, reqId = activeLyricsReqId, forceScroll = false) {
            if (!isActiveLyricsRequest(videoId, reqId)) return;
            updateLyricsHighlight(forceScroll);
        }

        function stopLyricsTicker() {
            if (lyricsTicker !== null) {
                clearInterval(lyricsTicker);
                lyricsTicker = null;
            }
        }

        function startLyricsTicker() {
            stopLyricsTicker();
            if (!lyricsOpen) return;
            syncActiveLyricsLine(activeLyricsVideoId, activeLyricsReqId, true);
            lyricsTicker = setInterval(() => syncActiveLyricsLine(activeLyricsVideoId, activeLyricsReqId), isSmartTv ? 300 : 100);
        }

        function extractLiriqoTimedRows(data) {
            const candidates = [];
            const add = value => {
                if (value && typeof value === "object" && !candidates.includes(value)) candidates.push(value);
            };
            add(data?.primary);
            add(data?.track);
            add(data?.result);
            if (Array.isArray(data?.tracks)) data.tracks.forEach(add);
            if (Array.isArray(data?.candidates)) data.candidates.forEach(add);
            if (Array.isArray(data?.results)) data.results.forEach(add);

            for (const candidate of candidates) {
                if (String(candidate?.syncLevel || "").toLowerCase() === "plain" || !Array.isArray(candidate?.timed)) continue;
                const rows = candidate.timed.map(line => {
                    const start = Number(line?.start ?? line?.startTimeMs);
                    const text = String(line?.text || "").trim();
                    if (!text || !Number.isFinite(start) || start < 0) return null;
                    // LiriQo normalized timed[].start is expressed in milliseconds.
                    return { time: start / 1000, text };
                }).filter(Boolean).sort((a, b) => a.time - b.time);
                const uniqueTimes = new Set(rows.map(row => Math.round(row.time * 10)));
                // Reject plain results that expose placeholder timestamps (usually all zero).
                if (rows.length > 1 && rows.some(row => row.time > 0) && uniqueTimes.size > 1) return rows;
            }
            return [];
        }

        function extractLiriqoPlainLyrics(data) {
            const candidates = [];
            const add = value => {
                if (value && typeof value === "object" && !candidates.includes(value)) candidates.push(value);
            };

            add(data?.primary);
            add(data?.track);
            add(data?.result);
            add(data?.data);
            for (const key of ["tracks", "candidates", "results", "lyrics"]) {
                if (Array.isArray(data?.[key])) data[key].forEach(add);
                else add(data?.[key]);
            }

            for (const candidate of candidates) {
                if (typeof candidate === "string" && candidate.trim()) return candidate.trim();

                for (const field of ["plain", "lyrics", "text", "content", "plainLyrics"]) {
                    if (typeof candidate?.[field] === "string" && candidate[field].trim()) {
                        return candidate[field].trim();
                    }
                }

                if (Array.isArray(candidate?.timed) && candidate.timed.length) {
                    const lines = candidate.timed
                        .map(line => String(line?.text || "").trim())
                        .filter(Boolean);
                    if (lines.length) return lines.join("\n");
                }
            }

            for (const field of ["plain", "lyrics", "text", "content", "plainLyrics"]) {
                if (typeof data?.[field] === "string" && data[field].trim()) return data[field].trim();
            }
            return "";
        }

        function parsePlainLyrics(plain) {
            return String(plain || "")
                .replace(/\r/g, "")
                .split("\n")
                .map(text => text.trim())
                .filter(Boolean)
                .map(text => ({ text }));
        }

        async function fetchLrclibLyrics(track, signal) {
            const search = getLyricsSearchTerms(track);
            const duration = Number(track?.duration || track?.durationSec) || 0;
            const cleanQuery = value => String(value || "")
                .replace(/\b(?:ft|feat|featuring|prod)\.?\s+[^()[\]{}|]+/ig, " ")
                .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
                .replace(/\b(?:official\s*(?:mv|music video|video)|lyric(?:s)?\s*video|audio|visualizer)\b/ig, " ")
                .replace(/\s+/g, " ").trim();
            const normalize = value => cleanQuery(value).toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
            const title = cleanQuery(search.title);
            const artist = cleanQuery(search.artist);
            const queries = [...new Set([[title, artist].filter(Boolean).join(" "), title].filter(Boolean))].slice(0, 2);
            const controllers = queries.map(() => new AbortController());
            const timeout = setTimeout(() => controllers.forEach(c => c.abort()), 3500);
            const abortFromCaller = () => controllers.forEach(c => c.abort());
            if (signal?.aborted) abortFromCaller();
            else signal?.addEventListener("abort", abortFromCaller, { once: true });
            try {
                const settled = await Promise.allSettled(queries.map(async (queryText, index) => {
                    const url = new URL("https://lrclib.net/api/search");
                    url.searchParams.set("q", queryText);
                    const response = await fetch(url, { signal: controllers[index].signal });
                    if (!response.ok) throw new Error(`LRCLIB HTTP ${response.status}`);
                    const results = await response.json();
                    if (!Array.isArray(results)) throw new Error("LRCLIB returned invalid data");
                    return results;
                }));
                const allResults = [];
                let hadError = false;
                settled.forEach(result => {
                    if (result.status === "fulfilled") allResults.push(...result.value);
                    else hadError = true;
                });
                const wantedTitle = normalize(title);
                const expectedArtists = extractExpectedArtists(track);
                let activePlayerVideoId = "";
                try { activePlayerVideoId = String(ytPlayer?.getVideoData?.()?.video_id || ""); } catch { }
                const ytDuration = ytPlayer && ytPlayerReady && activePlayerVideoId === String(track?.videoId || "")
                    && typeof ytPlayer.getDuration === "function" ? Number(ytPlayer.getDuration()) || 0 : 0;
                const playerDuration = ytDuration > 30 ? ytDuration : duration;
                const ranked = [...new Map(allResults.map(item => [String(item?.id ?? JSON.stringify([item?.trackName,item?.artistName,item?.duration])), item])).values()]
                    .map(item => {
                        const resultTitle = normalize(item.trackName);
                        const titleMatch = Boolean(wantedTitle && resultTitle === wantedTitle);
                        const itemDuration = Number(item.duration) || 0;
                        const durationDiff = playerDuration > 30 && itemDuration > 30
                            ? Math.abs(itemDuration - playerDuration) : Number.POSITIVE_INFINITY;
                        const artistMatch = isArtistMatchForTrack(item.artistName, expectedArtists, false);
                        return { item, titleMatch, artistMatch, durationDiff };
                    })
                    .filter(entry => entry.titleMatch && entry.artistMatch
                        && (!(ytDuration > 30 && Number(entry.item.duration) > 30) || entry.durationDiff <= 45))
                    .sort((a,b) => a.durationDiff-b.durationDiff);
                let syncedRows = [], plainRows = [];
                for (const { item } of ranked) {
                    if (!syncedRows.length && typeof item.syncedLyrics === "string") {
                        const rows = parseLrcLyrics(item.syncedLyrics);
                        const uniqueTimes = new Set(rows.map(row => Math.round(row.time * 10)));
                        if (rows.length > 1 && rows.some(row => row.time > 0) && uniqueTimes.size > 1) syncedRows = rows;
                    }
                    if (!plainRows.length && typeof item.plainLyrics === "string" && item.plainLyrics.trim()) {
                        plainRows = parsePlainLyrics(item.plainLyrics);
                    }
                    if (syncedRows.length) break;
                }
                return { syncedRows, plainRows: syncedRows.length ? [] : plainRows, hadError };
            } finally {
                clearTimeout(timeout);
                signal?.removeEventListener("abort", abortFromCaller);
            }
        }

        let liriqoCooldownUntil = 0;

        async function fetchLyricsRequest(url, parser, timeoutMs = 4500) {
            const controller = new AbortController();
            let timedOut = false;
            const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
            try {
                const response = await fetch(url, { signal: controller.signal });
                if (!response.ok) return { rows: [], failed: response.status >= 500 || response.status === 429, status: response.status, cooldown: response.status === 429 };
                return { rows: await parser(response), failed: false, status: response.status };
            } catch (error) {
                const cooldown = timedOut || error?.name === "AbortError";
                if (cooldown) liriqoCooldownUntil = Date.now() + 180000;
                return { rows: [], failed: true, cooldown, error };
            } finally { clearTimeout(timer); }
        }

        function applyPreloadedLyricsToCurrentTrack(track, result) {
            const videoId = String(track?.videoId || "");
            if (!track || !result || !videoId || state.nowPlaying?.videoId !== videoId
                || state.nowPlaying?.instanceId !== track.instanceId) return;
            const key = getLyricsTrackKey(state.nowPlaying);
            if (lyricsTrackKey !== key) ensureLyricsTrack(state.nowPlaying);
            const reqId = activeLyricsReqId;
            if (!isActiveLyricsRequest(videoId, reqId) || lyricsTrackKey !== key
                || state.nowPlaying?.instanceId !== track.instanceId) return;
            lyricsRows = result.rows || [];
            lyricsSynced = Boolean(result.synced);
            if (result.found) {
                renderLyricsRows(videoId, reqId);
                if (lyricsOpen && lyricsSynced) {
                    startLyricsTicker();
                    syncActiveLyricsLine(videoId, reqId, true);
                }
            } else if (result.incomplete) {
                const status = document.getElementById("lyrics-status");
                const list = document.getElementById("lyrics-lines");
                if (status) status.textContent = "ค้นหาเนื้อเพลงไม่สำเร็จ";
                if (list) { list.innerHTML = '<div class="lyrics-empty">เชื่อมต่อแหล่งเนื้อเพลงไม่ได้ ลองเปิดใหม่อีกครั้ง</div>'; list.classList.add("is-empty"); }
            } else {
                const status = document.getElementById("lyrics-status");
                const list = document.getElementById("lyrics-lines");
                if (status) status.textContent = "ไม่มีเนื้อเพลง";
                if (list) { list.innerHTML = '<div class="lyrics-empty">ไม่มีเนื้อเพลง</div>'; list.classList.add("is-empty"); }
            }
        }

        const HAN_CHAR_RE = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/u;
        const THAI_CHAR_RE = /[\u0E00-\u0E7F]/u;
        const HAN_RUN_RE = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]+/gu;

        function isThaiTrack(track) {
            return /[\u0E00-\u0E7F]/u.test([track?.title, track?.channel, track?.artist].filter(Boolean).join(" "));
        }

        function sanitizeLyricsRowsForTrack(rows, track) {
            if (!Array.isArray(rows) || !rows.length || !isThaiTrack(track)) return Array.isArray(rows) ? rows : [];
            const hanCount = rows.filter(row => HAN_CHAR_RE.test(String(row?.text || ""))).length;
            const thaiCount = rows.filter(row => THAI_CHAR_RE.test(String(row?.text || ""))).length;
            if (hanCount / rows.length > 0.4 && thaiCount / rows.length < 0.1) return [];
            return rows.map(row => {
                const text = String(row?.text || "").replace(HAN_RUN_RE, "").replace(/[\uFF00-\uFFEF]/gu, "").trim();
                return text ? { ...row, text } : null;
            }).filter(Boolean);
        }

        async function preloadLyricsForTrack(track, options = {}) {
            const videoId = String(track?.videoId || "").trim();
            if (!videoId) return { rows: [], synced: false, found: false, pending: false };
            if (lyricsInFlight.has(videoId)) return lyricsInFlight.get(videoId);
            if (!options.skipSharedRead) {
                const shared = await readSharedLyricsCache(track);
                if (shared?.found) { lyricsCache.set(videoId, shared); return shared; }
            }
            if (!db && lyricsCache.has(videoId)) return lyricsCache.get(videoId);
            if (lyricsInFlight.has(videoId)) return lyricsInFlight.get(videoId);
            const task = (async () => {
                if (db && !options.skipOwnerWait && !isLyricsPlaybackOwner(track)) {
                    await new Promise(resolve => setTimeout(resolve, 900));
                    const sharedAfterOwnerWindow = await readSharedLyricsCache(track);
                    if (sharedAfterOwnerWindow?.found) { lyricsCache.set(videoId, sharedAfterOwnerWindow); return sharedAfterOwnerWindow; }
                }
                const search = getLyricsSearchTerms(track);
                const expectedArtists = extractExpectedArtists(track);
                const thaiSource = isThaiTrack(track) || /(genierock|gmm|big\s*ass)/i.test(`${track?.title || ""} ${track?.channel || ""}`);
                let sourceArtistVerified = false;
                const save = async (rows, synced, cacheEmpty = false, source = "lrclib") => {
                    let cleanRows = sanitizeLyricsRowsForTrack(rows || [], track);
                    const englishOnly = cleanRows.length > 0 && cleanRows.every(row => /^[\x00-\x7F\s\p{P}\p{N}]+$/u.test(String(row.text || "")));
                    if (thaiSource && englishOnly && !sourceArtistVerified) cleanRows = [];
                    let value = { rows: cleanRows || [], synced: Boolean(synced), found: Boolean(cleanRows?.length), source };
                    if (value.found) {
                        const stored = await persistSharedLyricsCache(videoId, value.rows, value.synced, source);
                        if (stored?.found) value = stored;
                        lyricsCache.set(videoId, value);
                        if (lyricsCache.size > 60) lyricsCache.delete(lyricsCache.keys().next().value);
                    } else if (cacheEmpty && !db) {
                        lyricsCache.set(videoId, value);
                    }
                    return value;
                };
                const makeUrl = (path, params = {}) => {
                    const url = new URL("https://api.liriqo-alfarrizi.my.id" + path);
                    Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, String(value)));
                    return url;
                };
                // LRCLIB always runs first; no LiriQo traffic is started until its result is known.
                const lrclib = await fetchLrclibLyrics(track, undefined).catch(error => ({ syncedRows: [], plainRows: [], hadError: true, error }));
                const timedRows = sanitizeLyricsRowsForTrack(lrclib.syncedRows || [], track);
                if (timedRows.length) return save(timedRows, true, false, "lrclib");
                const plainRows = sanitizeLyricsRowsForTrack(lrclib.plainRows || [], track);
                if (plainRows.length) return save(plainRows, false, false, "lrclib");
                const lrclibFailed = Boolean(lrclib.hadError);
                if (Date.now() < liriqoCooldownUntil) {
                    return lrclibFailed ? { rows: [], synced: false, found: false, incomplete: true } : save([], false, true);
                }
                const parseLiriqo = async response => {
                    const data = await response.json();
                    const artists = [data?.artist, data?.author, data?.primary?.artist, data?.primary?.track?.artist, data?.track?.artist, data?.result?.artist, data?.metadata?.artist]
                        .filter(value => typeof value === "string" && value.trim());
                    if (!isLiriqoTrackCompatible(data, track, expectedArtists, false)) return [];
                    if (artists.length) sourceArtistVerified = true;
                    const timed = extractLiriqoTimedRows(data);
                    return timed.length ? timed : parsePlainLyrics(extractLiriqoPlainLyrics(data));
                };
                let result = { rows: [], failed: false, status: 0 };
                const validVideoId = /^[A-Za-z0-9_-]{11}$/.test(videoId);
                if (validVideoId) {
                    result = await fetchLyricsRequest(makeUrl("/v1/lyrics", { v: videoId, full: 1 }), parseLiriqo);
                    if (result.cooldown) liriqoCooldownUntil = Date.now() + 180000;
                    const clean = sanitizeLyricsRowsForTrack(result.rows || [], track);
                    if (clean.length) return save(clean, clean.some(row => Number.isFinite(row.time)), false, "liriqo");
                }
                // Only a 404 on the video-ID endpoint permits one title+artist lookup.
                if (result.status === 404 && Date.now() >= liriqoCooldownUntil) {
                    const query = [search.title, search.artist].filter(Boolean).join(" ").trim();
                    if (query) {
                        const fallback = await fetchLyricsRequest(makeUrl("/v1/lyrics", { Q: query, full: 1 }), parseLiriqo);
                        if (fallback.cooldown) liriqoCooldownUntil = Date.now() + 180000;
                        const clean = sanitizeLyricsRowsForTrack(fallback.rows || [], track);
                        if (clean.length) return save(clean, clean.some(row => Number.isFinite(row.time)), false, "liriqo");
                    }
                }
                if (lrclibFailed && result.failed) return { rows: [], synced: false, found: false, incomplete: true };
                return save([], false, true, "none");
            })();
            lyricsInFlight.set(videoId, task);
            let timeoutId;
            try {
                return await Promise.race([task, new Promise(resolve => {
                    timeoutId = setTimeout(() => resolve({ rows: [], synced: false, found: false, incomplete: true }), 10000);
                })]);
            } finally { clearTimeout(timeoutId); lyricsInFlight.delete(videoId); }
        }
        function setLyricsOpen(open, track = state.nowPlaying) {
            try {
            lyricsOpen = Boolean(open);
            bindLyricsManualScrollGuard();
            const panel = document.getElementById("lyrics-panel");
            const button = document.getElementById("lyrics-toggle");
            if (panel) panel.hidden = !lyricsOpen;
            const playerMetaRow = document.querySelector(".np-added-row");
            const playerActions = playerMetaRow?.querySelector(".np-actions-right");
            playerMetaRow?.classList.toggle("is-lyrics-expanded", lyricsOpen);
            if (playerActions) playerActions.style.removeProperty('--lyrics-control-shift');
            if (button) {
                button.classList.toggle("is-open", lyricsOpen);
                button.setAttribute("aria-expanded", String(lyricsOpen));
                button.setAttribute("aria-pressed", String(lyricsOpen));
                button.setAttribute("aria-label", lyricsOpen ? "ปิดเนื้อเพลง" : "เปิดเนื้อเพลง");
                button.title = lyricsOpen ? "ปิดเนื้อเพลง" : "เปิดเนื้อเพลง";
            }
            if (lyricsOpen) {
                if (track) {
                    if (state.nowPlaying?.instanceId !== track.instanceId) return;
                    const currentKey = getLyricsTrackKey(track);
                    if (lyricsTrackKey !== currentKey) ensureLyricsTrack(track);
                    const cachedVideoId = String(track.videoId || "");
                    const cachedReqId = activeLyricsReqId;
                    const cached = lyricsCache.get(cachedVideoId);
                    if (cached && (!db || cached.shared) && isActiveLyricsRequest(cachedVideoId, cachedReqId)
                        && state.nowPlaying?.instanceId === track.instanceId && lyricsTrackKey === currentKey) {
                        lyricsRows = cached.rows || [];
                        lyricsSynced = Boolean(cached.synced);
                        if (cached.found) renderLyricsRows(cachedVideoId, cachedReqId);
                        else {
                            const list = document.getElementById("lyrics-lines");
                            const status = document.getElementById("lyrics-status");
                            if (status) status.textContent = "ไม่มีเนื้อเพลง";
                            if (list) { list.innerHTML = '<div class="lyrics-empty">ไม่มีเนื้อเพลง</div>'; list.classList.add("is-empty"); }
                        }
                    } else {
                        const list = document.getElementById("lyrics-lines");
                        const status = document.getElementById("lyrics-status");
                        if (status) status.textContent = "กำลังค้นหาเนื้อเพลง…";
                        if (list) {
                            list.innerHTML = '<div class="lyrics-empty">กำลังค้นหาเนื้อเพลง…</div>';
                            list.classList.remove("is-empty");
                        }
                        const panelReqId = activeLyricsReqId;
                        preloadLyricsForTrack(track).then(result => {
                            if (!isActiveLyricsRequest(track.videoId, panelReqId) || state.nowPlaying?.instanceId !== track.instanceId || lyricsTrackKey !== currentKey) return;
                            lyricsRows = result.rows || [];
                            lyricsSynced = Boolean(result.synced);
                            if (result.found) {
                                renderLyricsRows(track.videoId, panelReqId);
                                if (lyricsOpen && lyricsSynced) {
                                    startLyricsTicker();
                                    syncActiveLyricsLine(track.videoId, panelReqId, true);
                                }
                            }
                            else if (result.incomplete) {
                                if (status) status.textContent = "ค้นหาเนื้อเพลงไม่สำเร็จ";
                                if (list) { list.innerHTML = '<div class="lyrics-empty">เชื่อมต่อแหล่งเนื้อเพลงไม่ได้ ลองเปิดใหม่อีกครั้ง</div>'; list.classList.add("is-empty"); }
                            } else {
                                if (status) status.textContent = "ไม่มีเนื้อเพลง";
                                if (list) { list.innerHTML = '<div class="lyrics-empty">ไม่มีเนื้อเพลง</div>'; list.classList.add("is-empty"); }
                            }
                        }).catch(error => {
                            console.warn("[TermQ] Lyrics panel preload failed:", error);
                            if (isActiveLyricsRequest(track.videoId, panelReqId) && state.nowPlaying?.instanceId === track.instanceId && lyricsTrackKey === currentKey) {
                                lyricsRows = [];
                                if (status) status.textContent = "ค้นหาเนื้อเพลงไม่สำเร็จ";
                                if (list) { list.innerHTML = '<div class="lyrics-empty">เชื่อมต่อแหล่งเนื้อเพลงไม่ได้ ลองเปิดใหม่อีกครั้ง</div>'; list.classList.add("is-empty"); }
                            }
                        });
                    }
                }
                startLyricsTicker();
            } else stopLyricsTicker();
            } catch (error) {
                console.warn("[TermQ] setLyricsOpen recovered:", error);
                if (lyricsOpen) {
                    const status = document.getElementById("lyrics-status");
                    const list = document.getElementById("lyrics-lines");
                    if (status) status.textContent = "ค้นหาเนื้อเพลงไม่สำเร็จ";
                    if (list) {
                        list.innerHTML = '<div class="lyrics-empty">ไม่สามารถเปิดเนื้อเพลงได้ ลองอีกครั้ง</div>';
                        list.classList.add("is-empty");
                    }
                }
            }
        }

        function ensureLyricsTrack(track) {
            try {
                if (!track) {
                    activeLyricsReqId++;
                    activeLyricsVideoId = "";
                    stopLyricsCacheListener();
                    lyricsFetchKey = "";
                    lyricsTrackKey = "";
                    lyricsRequestId++;
                    lyricsRows = [];
                    lyricsSynced = false;
                    lyricsActiveIndex = -1;
                    if (lyricsFetchController) lyricsFetchController.abort();
                    lyricsFetchController = null;
                    const emptyList = document.getElementById("lyrics-lines");
                    if (emptyList) emptyList.replaceChildren();
                    stopLyricsTicker();
                    const panel = document.getElementById("lyrics-panel");
                    const button = document.getElementById("lyrics-toggle");
                    if (panel) panel.hidden = true;
                    if (button) button.hidden = true;
                    return;
                }

                const videoId = String(track.videoId || "");
                const key = getLyricsTrackKey(track);
                if (!videoId || !key || key === lyricsTrackKey) return;

                activeLyricsReqId++;
                const reqId = activeLyricsReqId;
                activeLyricsVideoId = videoId;
                stopLyricsCacheListener();
                if (db) lyricsCache.delete(videoId);
                if (lyricsFetchController) lyricsFetchController.abort();
                lyricsFetchController = null;
                lyricsTrackKey = key;
                lyricsFetchKey = key;
                lyricsRequestId++;
                lyricsRows = [];
                lyricsSynced = false;
                lyricsActiveIndex = -1;
                stopLyricsTicker();

                const list = document.getElementById("lyrics-lines");
                const status = document.getElementById("lyrics-status");
                if (list) { list.innerHTML = '<div class="lyrics-empty">กำลังค้นหาเนื้อเพลง…</div>'; list.classList.remove("is-empty"); }
                if (status) status.textContent = "กำลังค้นหาเนื้อเพลง…";
                subscribeLyricsCache(track, reqId);

                const applyResult = result => {
                    if (!isActiveLyricsRequest(videoId, reqId) || state.nowPlaying?.instanceId !== track.instanceId
                        || lyricsTrackKey !== key) return;
                    lyricsRows = result.rows || [];
                    lyricsSynced = Boolean(result.synced);
                    if (result.found) {
                        renderLyricsRows(videoId, reqId);
                        if (lyricsOpen && lyricsSynced) {
                            startLyricsTicker();
                            syncActiveLyricsLine(videoId, reqId, true);
                        }
                    } else if (result.incomplete) {
                        if (status) status.textContent = "ค้นหาเนื้อเพลงไม่สำเร็จ";
                        if (list) { list.innerHTML = '<div class="lyrics-empty">เชื่อมต่อแหล่งเนื้อเพลงไม่ได้ ลองเปิดใหม่อีกครั้ง</div>'; list.classList.add("is-empty"); }
                    } else {
                        if (status) status.textContent = "ไม่มีเนื้อเพลง";
                        if (list) { list.innerHTML = '<div class="lyrics-empty">ไม่มีเนื้อเพลง</div>'; list.classList.add("is-empty"); }
                    }
                };

                (async () => {
                    const shared = await readSharedLyricsCache(track);
                    if (!isActiveLyricsRequest(videoId, reqId) || state.nowPlaying?.instanceId !== track.instanceId) return;
                    if (shared?.found) {
                        lyricsCache.set(videoId, shared);
                        applyResult(shared);
                        return;
                    }
                    if (db && !isLyricsPlaybackOwner(track)) {
                        await new Promise(resolve => setTimeout(resolve, 900));
                        if (!isActiveLyricsRequest(videoId, reqId) || state.nowPlaying?.instanceId !== track.instanceId) return;
                        const sharedAfterOwnerWindow = await readSharedLyricsCache(track);
                        if (sharedAfterOwnerWindow?.found) {
                            lyricsCache.set(videoId, sharedAfterOwnerWindow);
                            applyResult(sharedAfterOwnerWindow);
                            return;
                        }
                    }
                    if (!db && lyricsCache.has(videoId)) {
                        applyResult(lyricsCache.get(videoId));
                        return;
                    }
                    const result = await preloadLyricsForTrack(track, { skipSharedRead: true, skipOwnerWait: true });
                    if (!isActiveLyricsRequest(videoId, reqId) || state.nowPlaying?.instanceId !== track.instanceId) return;
                    applyResult(result);
                })().catch(error => {
                    console.warn("[TermQ] ensureLyricsTrack preload failed:", error);
                    if (!isActiveLyricsRequest(videoId, reqId) || state.nowPlaying?.instanceId !== track.instanceId) return;
                    if (status) status.textContent = "ค้นหาเนื้อเพลงไม่สำเร็จ";
                    if (list) { list.innerHTML = '<div class="lyrics-empty">เชื่อมต่อแหล่งเนื้อเพลงไม่ได้ ลองเปิดใหม่อีกครั้ง</div>'; list.classList.add("is-empty"); }
                });
            } catch (error) {
                console.warn("[TermQ] ensureLyricsTrack recovered:", error);
            }
        }

        function formatClockTime(ts) {
            const d = new Date(ts || Date.now());
            const hh = String(d.getHours()).padStart(2, "0");
            const mm = String(d.getMinutes()).padStart(2, "0");
            return `${hh}:${mm}`;
        }
        function extractYouTubeId(raw) {
            if (!raw) return null;
            const trimmed = raw.trim();
            if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
            const vMatch = trimmed.match(/[?&]v=([a-zA-Z0-9_-]{11})/);
            if (vMatch) return vMatch[1];
            const shortMatch = trimmed.match(/(?:youtu\.be|shorts|embed|live)\/([a-zA-Z0-9_-]{11})/);
            if (shortMatch) return shortMatch[1];
            return null;
        }
        function getThumbUrl(videoId) {
            const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
            const effectiveType = connection && connection.effectiveType;
            const downlink = connection && Number(connection.downlink);
            const saveData = Boolean(connection && connection.saveData);
            const isSlow = saveData || effectiveType === "slow-2g" || effectiveType === "2g" || (downlink > 0 && downlink < 1.2);
            const isMedium = effectiveType === "3g" || (downlink > 0 && downlink < 3);
            const quality = isSlow ? "default" : (isMedium ? "mqdefault" : "hqdefault");
            return `https://i.ytimg.com/vi/${videoId}/${quality}.jpg`;
        }

        function refreshAdaptiveImages() {
            document.querySelectorAll("img[data-video-id]").forEach((img) => {
                const videoId = img.dataset.videoId;
                if (videoId) {
                    const nextSrc = getThumbUrl(videoId);
                    if (img.src !== nextSrc) img.src = nextSrc;
                }
            });
        }

        const networkConnection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
        if (networkConnection && typeof networkConnection.addEventListener === "function") {
            networkConnection.addEventListener("change", refreshAdaptiveImages);
        }
        window.addEventListener("online", refreshAdaptiveImages);
        window.addEventListener("online", () => {
            calibratePreciseServerClock().catch(() => {});
        });
        function parseIsoDurationToSec(iso) {
            if (!iso || typeof iso !== "string") return null;
            const m = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
            if (!m) return null;
            const h = Number(m[1] || 0);
            const min = Number(m[2] || 0);
            const s = Number(m[3] || 0);
            return h * 3600 + min * 60 + s;
        }

        // Thai-only Auto-DJ: trust YouTube's declared audio language, otherwise require Thai script in title.
        function isThaiLanguageAutoDjTrack(item) {
            if (!item) return false;
            const audioLanguage = String(item.defaultAudioLanguage || "").toLowerCase();
            const declaredLanguage = String(item.defaultLanguage || "").toLowerCase();
            const language = audioLanguage || declaredLanguage;
            if (language) return language === "th" || language.startsWith("th-");
            return /[\u0E00-\u0E7F]/.test(String(item.title || ""));
        }

        function isAllowedAutoDjTrack(item) {
            if (!item || !item.videoId) return false;
            if (item.containsSyntheticMedia) return false;
            if (item.channelId && AUTO_DJ_BLOCKED_CHANNEL_IDS.has(item.channelId)) return false;
            const title = item.title || "";
            const channel = item.channel || "";
            const description = item.description || "";
            const tags = Array.isArray(item.tags) ? item.tags.join(" ") : (item.tags || "");
            const basicText = `${title} ${channel}`;
            const fullText = `${title} ${channel} ${description} ${tags}`;
            // Exclude Indian/Hindi and Hindu devotional music from the Auto-DJ pool.
            const INDIAN_MUSIC_RE = /\b(?:india(?:n)?|hindi|bollywood|tollywood|kollywood|bhangra|punjabi|bhajan|bhakti|kirtan|mantra|sanskrit|devotional)\b|เพลงอินเดีย|เพลงฮินดี|บอลลีวูด|ภารตะ|ภาษาฮินดี/i;
            if (INDIAN_MUSIC_RE.test(fullText)) return false;
            if (SHORT_TITLE_RE.test(basicText)) return false;
            if (LONG_TRACK_TITLE_RE.test(basicText)) return false;
            if (AUTO_DJ_LIVE_RE.test(basicText)) return false;
            if (AUTO_DJ_AI_CHANNEL_BLOCK_RE.test(channel) || AUTO_DJ_AI_CHANNEL_BLOCK_RE.test(title)) return false;
            if (AUTO_DJ_AI_RE.test(fullText)) return false;
            if (typeof item.durationSec === "number" && item.durationSec > 0) {
                return item.durationSec >= MIN_AUTODJ_DURATION_SEC && item.durationSec <= MAX_AUTODJ_DURATION_SEC;
            }
            return true;
        }

        const AUTODJ_DISCOVERY_GARBAGE_RE = /\b(?:cover|karaoke|reaction|tutorial|slowed|reverb|nightcore|8d\s*audio|trailer|podcast|full\s*album|compilation)\b|คัฟเวอร์|คาราโอเกะ|รวมเพลง|รีแอ็กชัน|สอนร้อง/i;
        function isOfficialAutoDjSource(item) {
            return /\bofficial\s*(?:music\s*)?(?:mv|video|audio)\b|\blyric\s*video\b|\bvevo\b|\s-\s*topic\b/i.test(String(item?.title || "") + " " + String(item?.channel || ""));
        }
        const AUTODJ_USER_QUEUED_FIELD = "userQueuedDiscovery";

        function normalizeAutoDjSongTitle(title) {
            return String(title || "")
                .normalize("NFKC")
                .toLowerCase()
                .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
                .replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ")
                .replace(/\s+/g, " ")
                .trim();
        }

        function isUserQueuedAutoDjTrack(item) {
            return item?.[AUTODJ_USER_QUEUED_FIELD] === true;
        }

        function collectAutoDjDuplicateSources() {
            const found = [];
            const add = value => {
                const list = Array.isArray(value) ? value
                    : (Array.isArray(value?.items) ? value.items : Object.values(value || {}));
                for (const item of list) if (item?.videoId) found.push(item);
            };
            add(autoDjPoolItems);
            add(autoDjDiscoveredTracks);
            for (const key of [POPULAR_AUTODJ_POOL_KEY]) {
                try {
                    const raw = safeGetStorage(key);
                    if (raw) add(JSON.parse(raw));
                } catch { }
            }
            return found;
        }

        async function absorbUserQueuedTrackIntoAutoDjPool(track) {
            if (!track?.videoId || !track?.title) return false;
            const videoId = String(track.videoId);
            if (autoDjExcludedSongs.has(videoId)) return false;
            if (collectAutoDjDuplicateSources().some(item => String(item.videoId) === videoId)) return false;
            if (db) {
                const [popularSnap, discovered] = await Promise.all([
                    get(ref(db, "room/autoDjPopularPool")), ensureAutoDjDiscoveredPoolMap()
                ]);
                const popularValue = popularSnap.val();
                const popularItems = Array.isArray(popularValue) ? popularValue : (popularValue?.items || []);
                if ([...popularItems, ...Object.values(discovered || {})].some(item => String(item?.videoId || "") === videoId)) return false;
            }
            let metadata = {};
            try {
                const metadataMap = await fetchVideoAiDisclosureMap([videoId]);
                metadata = metadataMap?.[videoId] || {};
            } catch (error) {
                console.warn("[TermQ] Optional metadata lookup failed for user-selected song:", videoId, error);
            }
            const title = decodeHtmlEntities(metadata.title || track.title);
            const channel = decodeHtmlEntities(metadata.channelTitle || track.channel || "YouTube");
            const description = String(metadata.description || track.description || "");
            if (/#shorts\b/i.test(title + " " + description)) return false;
            const durationSec = Number(metadata.durationSec ?? track.durationSec);
            if (durationSec > 0 && (durationSec < MIN_AUTODJ_DURATION_SEC || durationSec > MAX_AUTODJ_DURATION_SEC)) return false;
            const candidate = compactAutoDjTrack({
                videoId, title, channel, description,
                tags: Array.isArray(metadata.tags) ? metadata.tags : (Array.isArray(track.tags) ? track.tags : []),
                lang: detectAutoDjLanguage({ title, channel, description, tags: metadata.tags || track.tags || [] }, metadata),
                ...(durationSec > 0 ? { durationSec } : {}),
                [AUTODJ_USER_QUEUED_FIELD]: true,
                metaChecked: Number.isFinite(durationSec) && durationSec > 0
            });
            if (!candidate) return false;
            if (db) {
                const songRef = ref(db, `room/autoDjDiscoveredPool/${videoId}`);
                if ((await get(songRef)).exists()) return false;
                await set(songRef, candidate);
            }
            autoDjDiscoveredTracks = mergeAutoDjDiscoveredTracks([...autoDjDiscoveredTracks, candidate]);
            autoDjPoolItems = mergeAutoDjDiscoveredTracks([...autoDjPoolItems, candidate]);
            writeAutoDjPoolCache(autoDjPoolItems);
            refreshAutoDjShuffleBagsForPool(autoDjPoolItems).catch(error =>
                console.warn("[TermQ] User-queued discovery shuffle refresh failed:", error));
            renderAutoDjPoolList();
            return true;
        }

        function updateChatDateBadge(dateKey) {
            if (!elChatDateBadge || !dateKey) return;
            const parts = dateKey.split("-");
            if (parts.length === 3) {
                const months = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
                const day = Number(parts[2]);
                const month = Number(parts[1]);
                const year = Number(parts[0]) + 543;
                elChatDateBadge.textContent = day && month >= 1 && month <= 12 ? `${day} ${months[month - 1]} ${year}` : "";
            }
        }

        async function cleanupOldChatDays(todayKey) {
            if (!db) return;
            try {
                const snap = await get(ref(db, ROOM_ROOT + "/chatByDay"));
                const val = snap.val();
                if (val && typeof val === "object") {
                    Object.keys(val).forEach((dayKey) => {
                        if (dayKey !== todayKey) {
                            remove(ref(db, `${ROOM_ROOT}/chatByDay/${dayKey}`)).catch(() => { });
                        }
                    });
                }
                remove(ref(db, ROOM_ROOT + "/chat")).catch(() => { });
            } catch { }
        }

        function subscribeTodayChat() {
            if (!db) return;
            const todayKey = getTodayDateKey();
            if (todayKey === currentChatDateKey && unsubscribeChatListener) return;

            if (typeof unsubscribeChatListener === "function") {
                unsubscribeChatListener();
                unsubscribeChatListener = null;
            }

            currentChatDateKey = todayKey;
            unreadChatCount = 0;
            hasRenderedChatOnce = false;
            updateChatDateBadge(todayKey);
            state.chatMessages = [];
            renderChat();

            const todayChatRef = query(ref(db, `${ROOM_ROOT}/chatByDay/${todayKey}`), limitToLast(MAX_CHAT_HISTORY));
            unsubscribeChatListener = onValue(todayChatRef, (snap) => {
                const msgs = [];
                snap.forEach((child) => {
                    msgs.push({ key: child.key, ...child.val() });
                });
                state.chatMessages = msgs;
                renderChat();
            }, handleFirebaseListenerError("chatByDay"));

            cleanupOldChatDays(todayKey);
        }

        function showChatError(msg) {
            if (!msg) {
                elChatError.hidden = true;
                elChatError.textContent = "";
                return;
            }
            elChatError.textContent = msg;
            elChatError.hidden = false;
        }

        function clearPendingChatMedia() {
            state.pendingChatMedia = null;
            elChatFileInput.value = "";
            elChatAttachPreview.hidden = true;
            elChatPreviewImg.hidden = true;
            elChatPreviewImg.src = "";
            elChatPreviewVideo.hidden = true;
            elChatPreviewVideo.src = "";
            showChatError("");
        }

        function readFileAsDataUrl(file) {
            return new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result);
                reader.onerror = () => reject(new Error("อ่านไฟล์ไม่สำเร็จ"));
                reader.readAsDataURL(file);
            });
        }

        function compressImageToDataUrl(file, maxSide = 820, quality = 0.76) {
            return new Promise((resolve, reject) => {
                const url = URL.createObjectURL(file);
                const img = new Image();
                img.onload = () => {
                    URL.revokeObjectURL(url);
                    let w = img.naturalWidth || img.width;
                    let h = img.naturalHeight || img.height;
                    if (w > maxSide || h > maxSide) {
                        if (w >= h) {
                            h = Math.round((h * maxSide) / w);
                            w = maxSide;
                        } else {
                            w = Math.round((w * maxSide) / h);
                            h = maxSide;
                        }
                    }
                    const canvas = document.createElement("canvas");
                    canvas.width = w;
                    canvas.height = h;
                    const ctx = canvas.getContext("2d");
                    ctx.drawImage(img, 0, 0, w, h);
                    try {
                        resolve(canvas.toDataURL("image/jpeg", quality));
                    } catch (err) {
                        reject(err);
                    }
                };
                img.onerror = () => {
                    URL.revokeObjectURL(url);
                    reject(new Error("ไม่สามารถประมวลผลรูปภาพนี้ได้"));
                };
                img.src = url;
            });
        }

        async function handleSelectedChatFile(file) {
            if (!file) return;
            showChatError("");

            if (file.type.startsWith("image/")) {
                try {
                    elChatPreviewLabel.textContent = "กำลังย่อรูปภาพ...";
                    elChatAttachPreview.hidden = false;
                    elChatPreviewImg.hidden = true;
                    elChatPreviewVideo.hidden = true;

                    let dataUrl = "";
                    if (file.type === "image/gif" && file.size <= MAX_GIF_BYTES) {
                        dataUrl = await readFileAsDataUrl(file);
                    } else {
                        dataUrl = await compressImageToDataUrl(file);
                    }

                    state.pendingChatMedia = { type: "image", data: dataUrl, name: file.name || "รูปภาพ" };
                    elChatPreviewImg.src = dataUrl;
                    elChatPreviewImg.hidden = false;
                    elChatPreviewVideo.hidden = true;
                    elChatPreviewLabel.textContent = `🖼️ ${file.name || "รูปภาพ"}`;
                } catch (err) {
                    clearPendingChatMedia();
                    showChatError(err.message || "ส่งรูปภาพไม่สำเร็จ");
                }
                return;
            }

            if (file.type.startsWith("video/")) {
                if (file.size > MAX_VIDEO_BYTES) {
                    clearPendingChatMedia();
                    showChatError("วิดีโอใหญ่เกิน 3.5 MB กรุณาเลือกคลิปสั้นไม่เกิน 3.5 MB นะครับ");
                    return;
                }
                try {
                    elChatPreviewLabel.textContent = "กำลังเตรียมวิดีโอ...";
                    elChatAttachPreview.hidden = false;
                    elChatPreviewImg.hidden = true;
                    elChatPreviewVideo.hidden = true;

                    const dataUrl = await readFileAsDataUrl(file);
                    state.pendingChatMedia = { type: "video", data: dataUrl, name: file.name || "วิดีโอ" };
                    elChatPreviewVideo.src = dataUrl;
                    elChatPreviewVideo.hidden = false;
                    elChatPreviewImg.hidden = true;
                    elChatPreviewLabel.textContent = `🎬 ${file.name || "วิดีโอ"}`;
                } catch {
                    clearPendingChatMedia();
                    showChatError("อ่านไฟล์วิดีโอไม่สำเร็จ");
                }
                return;
            }

            showChatError("รองรับเฉพาะไฟล์รูปภาพและวิดีโอเท่านั้นครับ");
        }

        let hasRenderedChatOnce = false;
        function updateChatUnreadIndicator() {
            if (!elChatNewMessages || !elChatNewMessagesLabel) return;
            elChatNewMessages.hidden = unreadChatCount <= 0;
            elChatNewMessagesLabel.textContent = `${unreadChatCount} ข้อความใหม่`;
        }

        elChatMessages.addEventListener("scroll", () => {
            const distanceFromBottom = elChatMessages.scrollHeight - elChatMessages.scrollTop - elChatMessages.clientHeight;
            if (distanceFromBottom < 90 && unreadChatCount > 0) {
                unreadChatCount = 0;
                updateChatUnreadIndicator();
            }
        }, { passive: true });

        elChatNewMessages?.addEventListener("click", () => {
            elChatMessages.scrollTo({ top: elChatMessages.scrollHeight, behavior: "smooth" });
            unreadChatCount = 0;
            updateChatUnreadIndicator();
        });

        function renderChat() {
            const previousScrollTop=elChatMessages.scrollTop,wasNearBottom=elChatMessages.scrollHeight-previousScrollTop-elChatMessages.clientHeight<90;
            const existing=new Map(Array.from(elChatMessages.querySelectorAll(".chat-msg[data-chat-key]")).map(node=>[node.dataset.chatKey,node]));
            const previousKeys=new Set(existing.keys()),wanted=new Set(state.chatMessages.map(msg=>String(msg.key||(String(msg.ts||"")+"_"+String(msg.user||"")))));
            const added=state.chatMessages.reduce((n,msg)=>n+(previousKeys.has(String(msg.key||(String(msg.ts||"")+"_"+String(msg.user||""))))?0:1),0);
            existing.forEach((node,key)=>{if(!wanted.has(key))node.remove();});
            syncVoiceDuckingState();
            const empty=elChatMessages.querySelector(".chat-empty");
            if(!state.chatMessages.length){if(!empty){elChatMessages.querySelectorAll(".chat-msg").forEach(node=>node.remove());const placeholder=document.createElement("div");placeholder.className="chat-empty";placeholder.textContent="ยังไม่มีข้อความ";elChatMessages.appendChild(placeholder);}updateChatUnreadIndicator();return;}
            empty?.remove();
            const frag=document.createDocumentFragment();
            state.chatMessages.forEach(msg=>{
                const key=String(msg.key||(String(msg.ts||"")+"_"+String(msg.user||"")));if(existing.has(key))return;
                const mine=msg.senderId?msg.senderId===termqClientId:Boolean(state.currentUser&&msg.user===state.currentUser),wrap=document.createElement("div");
                wrap.dataset.chatKey=key;wrap.className="chat-msg"+(mine?" mine":"");if(hasRenderedChatOnce)wrap.classList.add("chat-msg-enter");
                const avatar=document.createElement(msg.avatar?"img":"span");avatar.className="chat-sender-avatar";if(msg.avatar){avatar.src=msg.avatar;avatar.alt="";}else avatar.textContent=(msg.user||"?").trim().slice(0,1).toUpperCase();
                const meta=document.createElement("div");meta.className="chat-meta";const sender=document.createElement("span");sender.className="chat-sender";sender.textContent=msg.user||"ผู้ร่วมห้อง";const time=document.createElement("span");time.className="chat-time";time.textContent=formatClockTime(msg.ts);meta.append(sender,time);
                const bubble=document.createElement("div");bubble.className="chat-bubble";
                const imageList=msg.mediaType==="images"&&Array.isArray(msg.mediaList)?msg.mediaList:(msg.mediaType==="image"&&msg.mediaData?[msg.mediaData]:[]);
                if(imageList.length){if(!msg.text)bubble.classList.add("is-media-only");if(imageList.length>1){const stack=document.createElement("div");stack.className="chat-media-stack";imageList.slice(0,3).forEach(src=>{const im=document.createElement("img");im.src=src;im.alt="รูปภาพในแชท";stack.appendChild(im);});const count=document.createElement("span");count.className="chat-media-stack-count";count.textContent="1/"+imageList.length;stack.appendChild(count);stack.addEventListener("click",()=>openChatGallery(imageList,0));bubble.appendChild(stack);}else{const img=document.createElement("img");img.className="chat-media-img";img.src=imageList[0];img.alt="รูปภาพในแชท";img.loading="lazy";img.addEventListener("click",()=>openChatGallery(imageList,0));bubble.appendChild(img);}}
                else if(msg.mediaType==="audio"&&msg.mediaData){const audio=document.createElement("audio");audio.className="chat-voice-audio";audio.src=msg.mediaData;audio.preload="metadata";audio.hidden=true;const card=document.createElement("div");card.className="chat-voice-card";const play=document.createElement("button");play.type="button";play.className="chat-voice-play-btn";play.setAttribute("aria-label","เล่นข้อความเสียง");const setIcon=playing=>{play.innerHTML=playing?'<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>':'<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M8 5.8c0-.8.9-1.3 1.6-.9l9.2 5.2a1 1 0 0 1 0 1.8l-9.2 5.2a1 1 0 0 1-1.6-.9z"/></svg>';play.setAttribute("aria-label",playing?"หยุดข้อความเสียง":"เล่นข้อความเสียง");};const track=document.createElement("div");track.className="chat-voice-track";track.setAttribute("role","slider");track.setAttribute("tabindex","0");track.setAttribute("aria-label","เลื่อนตำแหน่งเสียง");const bar=document.createElement("div");bar.className="chat-voice-bar";const fill=document.createElement("span");fill.className="chat-voice-fill";bar.appendChild(fill);track.appendChild(bar);const time=document.createElement("span");time.className="chat-voice-time";const fmt=sec=>{sec=Number.isFinite(sec)?Math.max(0,Math.floor(sec)):0;return Math.floor(sec/60)+":"+String(sec%60).padStart(2,"0");};const total=Number(msg.audioDurationSec)||0;const getVoiceDuration=()=>Number.isFinite(audio.duration)&&audio.duration>0?audio.duration:total;const updateVoice=()=>{const duration=getVoiceDuration();fill.style.width=(duration?Math.min(100,audio.currentTime/duration*100):0)+"%";track.setAttribute("aria-valuemin","0");track.setAttribute("aria-valuemax",String(duration||0));track.setAttribute("aria-valuenow",String(Math.min(audio.currentTime,duration||audio.currentTime)));time.textContent=fmt(audio.currentTime)+" / "+fmt(duration);};play.addEventListener("click",async()=>{if(audio.paused){document.querySelectorAll(".chat-voice-audio").forEach(other=>{if(other!==audio)other.pause();});try{await audio.play();}catch(error){showChatError("เล่นข้อความเสียงไม่ได้");}}else audio.pause();});let voiceEndWatchdog=null,voicePlaybackFinished=false;const clearVoiceEndWatchdog=()=>{if(voiceEndWatchdog!==null){clearInterval(voiceEndWatchdog);voiceEndWatchdog=null;}};const finishVoicePlayback=()=>{if(voicePlaybackFinished)return;voicePlaybackFinished=true;clearVoiceEndWatchdog();try{audio.pause();audio.currentTime=0;}catch{}setIcon(false);updateVoice();syncVoiceDuckingState();};audio.addEventListener("play",()=>{voicePlaybackFinished=false;setIcon(true);syncVoiceDuckingState();clearVoiceEndWatchdog();voiceEndWatchdog=setInterval(()=>{const duration=Number.isFinite(audio.duration)?audio.duration:0;if(duration>0&&audio.currentTime>=duration-0.2)finishVoicePlayback();},200);});audio.addEventListener("pause",()=>{clearVoiceEndWatchdog();setIcon(false);syncVoiceDuckingState();});audio.addEventListener("ended",finishVoicePlayback);audio.addEventListener("error",()=>{clearVoiceEndWatchdog();setIcon(false);syncVoiceDuckingState();});audio.addEventListener("timeupdate",()=>{updateVoice();const duration=Number.isFinite(audio.duration)?audio.duration:0;if(duration>0&&audio.currentTime>=duration-0.2)finishVoicePlayback();});audio.addEventListener("loadedmetadata",updateVoice);audio.addEventListener("durationchange",updateVoice);const seekVoice=clientX=>{const rect=track.getBoundingClientRect(),ratio=Math.max(0,Math.min(1,(clientX-rect.left)/rect.width)),duration=getVoiceDuration();if(duration)audio.currentTime=ratio*duration;};track.addEventListener("click",event=>seekVoice(event.clientX));track.addEventListener("keydown",event=>{if(event.key!=="ArrowLeft"&&event.key!=="ArrowRight"&&event.key!=="Home"&&event.key!=="End")return;event.preventDefault();const duration=getVoiceDuration();if(!duration)return;audio.currentTime=event.key==="Home"?0:event.key==="End"?duration:Math.max(0,Math.min(duration,audio.currentTime+(event.key==="ArrowRight"?5:-5)));updateVoice();});setIcon(false);updateVoice();card.append(play,track,time);bubble.append(audio,card);}
                else if(msg.mediaType==="image"&&msg.mediaData){const img=document.createElement("img");img.className="chat-media-img";img.src=msg.mediaData;img.alt="รูปภาพในแชท";img.loading="eager";img.decoding="async";img.fetchPriority="low";img.addEventListener("click",()=>{elLightboxImg.src=msg.mediaData;elLightbox.hidden=false;});bubble.appendChild(img);}
                else if(msg.mediaType==="video"&&msg.mediaData){const vid=document.createElement("video");vid.className="chat-media-video";vid.src=msg.mediaData;vid.controls=true;vid.playsInline=true;vid.preload="metadata";bubble.appendChild(vid);}
                if(msg.text){const p=document.createElement("p");p.className="chat-text";p.textContent=msg.text;bubble.appendChild(p);}
                const body=document.createElement("div");body.className="chat-body";body.append(meta,bubble);wrap.append(avatar,body);frag.appendChild(wrap);
            });
            if(frag.childNodes.length)elChatMessages.appendChild(frag);
            if(!hasRenderedChatOnce||wasNearBottom)unreadChatCount=0;else if(added>0)unreadChatCount+=added;
            hasRenderedChatOnce=true;updateChatUnreadIndicator();
            if(wasNearBottom||!previousKeys.size)requestAnimationFrame(()=>{elChatMessages.scrollTop=elChatMessages.scrollHeight;});else elChatMessages.scrollTop=previousScrollTop;
        }

        elChatMediaBtn.addEventListener("click", () => { if (!state.currentUser) { openNameModal(false); return; } elChatFileInput.click(); });

        const elChatVoiceBtn=document.getElementById("chat-voice-btn"),elChatRecording=document.getElementById("chat-recording-indicator"),elChatRecordingTime=document.getElementById("chat-recording-time");
        let chatRecorder=null,chatRecordStream=null,chatRecordChunks=[],chatRecordStarted=0,chatRecordTimer=null,chatRecordCancelled=false,chatRecordAutoSend=false;
        function stopChatRecording(cancel=false,autoSend=false){if(!chatRecorder)return;chatRecordCancelled=cancel;chatRecordAutoSend=!cancel&&autoSend;try{if(chatRecorder.state!=="inactive")chatRecorder.stop();}catch{}clearInterval(chatRecordTimer);chatRecordTimer=null;elChatRecording.hidden=true;elChatForm.classList.remove("is-recording");}
        elChatVoiceBtn?.addEventListener("click",async()=>{
            if(chatRecorder){stopChatRecording(false,true);return;}if(!state.currentUser){openNameModal(false);return;}
            if(!navigator.mediaDevices?.getUserMedia||typeof MediaRecorder==="undefined"){showChatError("อุปกรณ์นี้ไม่รองรับการบันทึกเสียง");return;}
            try{
                chatRecordStream=await navigator.mediaDevices.getUserMedia({audio:true});
                const types=["audio/webm;codecs=opus","audio/webm","audio/mp4"],mime=types.find(t=>MediaRecorder.isTypeSupported?.(t));
                chatRecorder=new MediaRecorder(chatRecordStream,mime?{mimeType:mime}:undefined);chatRecordChunks=[];chatRecordCancelled=false;chatRecordAutoSend=false;chatRecordStarted=Date.now();
                chatRecorder.ondataavailable=e=>{if(e.data?.size)chatRecordChunks.push(e.data);};
                chatRecorder.onstop=async()=>{
                    const recorder=chatRecorder;chatRecorder=null;chatRecordStream?.getTracks().forEach(t=>t.stop());chatRecordStream=null;
                    clearInterval(chatRecordTimer);chatRecordTimer=null;elChatRecording.hidden=true;elChatForm.classList.remove("is-recording");
                    elChatVoiceBtn.innerHTML="<svg viewBox=\"0 0 24 24\" width=\"19\" height=\"19\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><rect x=\"9\" y=\"2\" width=\"6\" height=\"12\" rx=\"3\"/><path d=\"M5 10a7 7 0 0 0 14 0M12 17v5m-4 0h8\"/></svg>";
                    if(chatRecordCancelled){chatRecordChunks=[];chatRecordAutoSend=false;return;}
                    const autoSend=chatRecordAutoSend;chatRecordAutoSend=false;const blob=new Blob(chatRecordChunks,{type:recorder?.mimeType||"audio/webm"});chatRecordChunks=[];
                    if(blob.size>600*1024){showChatError("ไฟล์เสียงใหญ่เกิน 600 KB กรุณาบันทึกใหม่ให้สั้นลง");return;}
                    const duration=Math.max(1,Math.min(30,Math.round((Date.now()-chatRecordStarted)/1000))),reader=new FileReader();
                    reader.onload=async()=>{if(autoSend){await sendChatMessagePayload({text:"",media:{type:"audio",data:reader.result,duration}});return;}state.pendingChatMedia={type:"audio",data:reader.result,duration};elChatAttachPreview.hidden=false;elChatPreviewImg.hidden=true;elChatPreviewVideo.hidden=true;elChatPreviewLabel.textContent="🎙️ ข้อความเสียง "+duration+" วินาที";};
                    reader.readAsDataURL(blob);
                };
                chatRecorder.start(250);elChatForm.classList.add("is-recording");elChatRecording.hidden=false;if(elChatRecordingTime)elChatRecordingTime.textContent="0:00";
                elChatVoiceBtn.innerHTML="<svg viewBox=\"0 0 24 24\" width=\"17\" height=\"17\" fill=\"currentColor\" aria-hidden=\"true\"><rect x=\"6\" y=\"6\" width=\"12\" height=\"12\" rx=\"2\"/></svg>";
                chatRecordTimer=setInterval(()=>{const sec=Math.min(30,Math.floor((Date.now()-chatRecordStarted)/1000));if(elChatRecordingTime)elChatRecordingTime.textContent=Math.floor(sec/60)+":"+String(sec%60).padStart(2,"0");if(sec>=30)stopChatRecording(false,true);},250);
            }catch(err){chatRecordStream?.getTracks().forEach(t=>t.stop());chatRecordStream=null;chatRecorder=null;elChatForm.classList.remove("is-recording");elChatRecording.hidden=true;showChatError("เปิดไมโครโฟนไม่ได้: "+(err?.message||"กรุณาอนุญาตการใช้งาน"));}
        });
        document.getElementById("chat-voice-cancel")?.addEventListener("click",()=>stopChatRecording(true,false));

        elChatFileInput.addEventListener("change", async e => { const files=Array.from(e.target.files||[]).slice(0,6); if(files.length>1&&files.every(f=>f.type.startsWith("image/"))){try{const list=[];for(const file of files)list.push(await compressImageToDataUrl(file));state.pendingChatMedia={type:"images",list};elChatPreviewImg.src=list[0];elChatPreviewImg.hidden=false;elChatPreviewVideo.hidden=true;elChatAttachPreview.hidden=false;elChatPreviewLabel.textContent="🖼️ รูปภาพ "+list.length+" รูป";}catch(err){clearPendingChatMedia();showChatError(err.message||"เตรียมรูปภาพไม่สำเร็จ");}}else if(files[0])handleSelectedChatFile(files[0]); });

        elChatRemoveMediaBtn.addEventListener("click", clearPendingChatMedia);

        elChatTextInput.addEventListener("paste", (e) => {
            const items = e.clipboardData && e.clipboardData.items;
            if (!items) return;
            for (const item of items) {
                if (item.type && item.type.startsWith("image/")) {
                    const file = item.getAsFile();
                    if (file) {
                        e.preventDefault();
                        handleSelectedChatFile(file);
                    }
                    break;
                }
            }
        });

        async function sendChatMessagePayload({text="",media=null}={}){
            if(!state.currentUser){openNameModal(false);return false;}
            if(!db){const detail=firebaseInitError;console.error("TermQ chat blocked because Firebase is unavailable:",detail||"db is null");showChatError("Firebase ยังไม่พร้อมใช้งาน"+(detail?": "+detail:" กรุณารีเฟรชหน้าเว็บ"));return false;}
            text=String(text||"").trim();if(!text&&!media)return false;showChatError("");
            elChatSendBtn.disabled=true;elChatForm.classList.remove("chat-form-sending");void elChatForm.offsetWidth;elChatForm.classList.add("chat-form-sending");window.setTimeout(()=>elChatForm.classList.remove("chat-form-sending"),260);
            try{
                const todayKey=getTodayDateKey();if(todayKey!==currentChatDateKey)subscribeTodayChat();
                const payload={user:state.currentUser,senderId:termqClientId,avatar:state.userAvatar||"",text:text||"",ts:getServerNow()};
                if(media){payload.mediaType=media.type;if(media.type==="images")payload.mediaList=media.list;else payload.mediaData=media.data;if(media.duration)payload.audioDurationSec=media.duration;}
                const newMsgRef=push(ref(db,`${ROOM_ROOT}/chatByDay/${todayKey}`));await set(newMsgRef,payload);
                elChatTextInput.value="";if(media===state.pendingChatMedia)clearPendingChatMedia();elChatMessages.scrollTop=elChatMessages.scrollHeight;
                if(state.chatMessages.length>MAX_CHAT_HISTORY){const overflow=state.chatMessages.slice(0,state.chatMessages.length-MAX_CHAT_HISTORY);overflow.forEach(old=>{if(old.key)remove(ref(db,`${ROOM_ROOT}/chatByDay/${todayKey}/${old.key}`)).catch(()=>{});});}
                return true;
            }catch{showChatError("ส่งข้อความไม่สำเร็จ (ไฟล์อาจใหญ่เกินไปหรือการเชื่อมต่อขัดข้อง)");return false;}
            finally{elChatSendBtn.disabled=false;}
        }
        elChatForm.addEventListener("submit",async e=>{e.preventDefault();if(chatRecorder&&chatRecorder.state!=="inactive"){stopChatRecording(false,true);return;}if(!state.currentUser){openNameModal(false);return;}await sendChatMessagePayload({text:elChatTextInput.value.trim(),media:state.pendingChatMedia});});

        elLightbox.addEventListener("click", event => {if(event.target===elLightboxPrev||event.target===elLightboxNext)return;elLightbox.hidden=true;elLightboxImg.src="";activeGallery=[];});


        function getPrimaryArtistKey(track) {
            const title = String(track?.title || "").trim(), channel = String(track?.channel || "").trim();
            const clean = value => String(value || "").replace(/\s*[-–—|]\s*topic\s*$/i, "")
                .replace(/\b(?:official|vevo|genierock|gmm(?:\s*grammy)?|แกรมมี่)\b/ig, " ")
                .replace(/\b(?:music|records|record|entertainment|channel)\b/ig, " ")
                .replace(/\b(?:ft|feat|featuring)\.?\s+.*$/i, "").replace(/\s+/g, " ").trim().toLocaleLowerCase("th");
            const channelKey = clean(channel);
            const parts = title.split(/\s+[-–—|]\s+/).map(clean).filter(Boolean);
            const validChannel = channelKey && !/^(?:youtube|topic|genierock|gmm|vevo|official|music|records)$/.test(channelKey);
            if (parts.length >= 2) {
                if (validChannel) {
                    const match = parts.find(part => part === channelKey || part.includes(channelKey) || channelKey.includes(part));
                    if (match) return match;
                    return channelKey;
                }
                return parts[parts.length - 1];
            }
            if (validChannel) return channelKey;
            return clean(title.replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
                .replace(/\b(?:official\s*(?:music\s*)?video|official\s*audio|lyrics?)\b/ig, " "));
        }

        const GENRE_AFFINITY = {
            rock: { rock: 45, indie: 24, pop: 18, chill: 8 },
            hiphop: { hiphop: 45, rnb: 28, pop: 20, dance: 14 },
            indie: { indie: 45, chill: 30, pop: 24, rock: 18 },
            chill: { chill: 45, indie: 30, rnb: 24, pop: 20 },
            pop: { pop: 45, indie: 24, rnb: 22, chill: 20, dance: 18, rock: 16 },
            dance: { dance: 45, pop: 28, hiphop: 20 },
            lukthung: { lukthung: 45, chill: 20, pop: 16 },
            rnb: { rnb: 45, chill: 30, hiphop: 26, pop: 22 },
            "sad-ballad": { "sad-ballad": 45, chill: 38, indie: 28, pop: 20, rnb: 18 }
        };

        // Language, Genre & Tempo/Pulse Detection for Auto-DJ & Ambient Lights
        const AUTODJ_THAI_WHITELIST = [
    "Smallroom", "Whattheduck", "GeneLab", "Boxx Music", "LOVEiS", "Spicydisc", "GMM",
    "Genierock", "Wayfer", "YUPP!", "High Cloud", "XOXO Entertainment", "SONRAY",
    "Kicks Records", "Muzik Move", "LIT Entertainment", "Tero Music", "White Music",
    "Me Records", "Rats Records", "Parinam Music", "Home Run Music", "Dumb Recordings",
    "Warner Music Thailand", "Sony Music Thailand", "Universal Music Thailand",
    "Def Jam Thailand", "HYPE TRAIN", "Marr",
    "DEPT", "Gavin D", "GAVIN:D", "HYBS", "Phum Viphurit", "Tilly Birds",
    "Three Man Down", "Safeplanet", "Anatomy Rabbit", "Polycat", "Jeff Satur",
    "Bowkylion", "Ink Waruntorn", "Violette Wautier", "Nont Tanont", "4EVE", "BUS",
    "PROXIE", "PiXXiE", "URBOYTJ", "Youngohm", "F.HERO", "PUN", "Scrubb",
    "Whal & Dolph", "Getsunova", "Bodyslam", "Cocktail", "Potato", "Slot Machine",
    "Tattoo Colour", "Lipta", "Season Five", "Fellow Fellow", "Purpeech", "YONLAPA",
    "Valentina Ploy", "WIM", "LANDOKMAI", "Serious Bacon", "No One Else", "THE TOYS",
    "Billkin", "PP Krit", "MILLI", "AUTTA", "Saran", "TaitosmitH", "Paper Planes",
    "Only Monday", "Zom Marie", "Mirrr", "Telex Telexs", "Moving and Cut", "H 3 F",
    "Yented", "Slapkiss", "bamm", "ATLAS", "PERSES", "LYKN", "DICE",
    "Silly Fools", "Big Ass", "Clash", "Loso", "Paradox", "Labanoon", "Klear",
    "Zeal", "RSFRIENDS", "GMM GRAMMY OFFICIAL", "Moderndog", "Retrospect",
    "Sweet Mullet", "Lomosonic", "Pongsit", "Carabao"
];
function detectAutoDjLanguage(track = {}, metadata = {}) {
    const title = String(track.title || metadata.title || "");
    const channel = String(track.channel || metadata.channelTitle || "");
    const description = String(track.description || metadata.description || "");
    const tags = Array.isArray(track.tags) ? track.tags : (Array.isArray(metadata.tags) ? metadata.tags : []);
    const text = [title, channel, description, tags.join(" ")].join(" ");
    if (/[\u0E00-\u0E7F]/.test(text)) return "th";
    const audioLanguage = String(metadata.defaultAudioLanguage || track.defaultAudioLanguage || "").toLowerCase();
    const defaultLanguage = String(metadata.defaultLanguage || track.defaultLanguage || "").toLowerCase();
    if (audioLanguage.startsWith("th") || defaultLanguage.startsWith("th")) return "th";
    const titleLower = title.toLowerCase(), channelLower = channel.toLowerCase();
    if (AUTODJ_THAI_WHITELIST.some(name => {
        const needle = name.toLowerCase();
        return titleLower.includes(needle) || channelLower.includes(needle);
    })) return "th";
    return "intl";
}

function detectTrackProfile(title, channel, description = "", tags = []) {
    const tagStr = Array.isArray(tags) ? tags.join(" ") : String(tags || "");
    const text = String(title || "") + " " + String(channel || "") + " " + String(description || "") + " " + tagStr;
    const lower = text.toLowerCase();
    const lang = detectAutoDjLanguage({ title, channel, description, tags });
    let genre = "pop";
    if (/(rap|hip\s?hop|trap|drill|แร็ป|ฮิปฮอป|illslick|p9d|blvckheart|youngohm|urboytj|f\.hero|milli|saran|autta|twopee|thaitanium|daboyway|lazyloxy|og-?anic|highhot|fiixd|1mill|younggu|diamond\s*mqt|gavin\s*:?\s*d|yupp|high\s*cloud|def\s*jam|hype\s*train|kendrick|drake|travis\s*scott|eminem|kanye|post\s*malone|21\s*savage|metro\s*boomin|playboi\s*carti|future|central\s*cee|j\.\s*cole|tyler)/i.test(lower)) genre = "hiphop";
    else if (/(luk\s?thung|mor\s?lam|ลูกทุ่ง|หมอลำ|เพื่อชีวิต|มนต์แคน|ไผ่\s*พงศธร|คาราบาว|พงษ์สิทธิ์)/i.test(lower)) genre = "lukthung";
    else if (/(เจ็บ|น้ำตา|เสียใจ|พัง|รักเก่า|ไม่รัก|ปล่อย|ขอโทษ|ไม่ไหว|คนแพ้|ช้ำ|ลืม|รักข้างเดียว|ยังรอ|ไม่เคยลืม|heartbreak|tears|lonely|broken|hurt|sorry|goodbye|only\s*monday|no\s*one\s*else|purpeech|nont\s*tanont|getsunova|klear|zom\s*marie|serious\s*bacon|moving\s*and\s*cut|slapkiss|billkin|ballad|slow|sad|เศร้า|ซึ้ง|อกหัก|ร้องไห้|เหงา|คิดถึง|เพลงช้า|three\s*man\s*down|tilly\s*birds|bowkylion|jeff\s*satur|atom|adele|sam\s*smith)/i.test(lower)) genre = "sad-ballad";
    else if (/(r\s*&\s*b|rnb|neo.?soul|dream\s*pop|lo-?fi|อาร์แอนด์บี|keshi|frank\s*ocean|joji|the\s*toys|hybs)/i.test(lower)) genre = "rnb";
    else if (/(city\s*pop|synthwave|retro|disco|edm|dance|club|remix|house|techno|แดนซ์|รีมิกซ์|ตื๊ด|the\s*weeknd|dua\s*lipa|polycat|ink\s*waruntorn)/i.test(lower)) genre = "dance";
    else if (/(rock|metal|punk|hardcore|ร็อก|ร็อค|big\s*ass|bodyslam|potato|silly\s*fools|clash|loso|cocktail|retrospect|sweet\s*mullet|lomosonic|taitosmit|paradox|zeal|linkin\s*park|genierock)/i.test(lower)) genre = "rock";
    else if (/(indie|อินดี้|alternative|bedroom\s*pop|phum\s*viphurit|scrubb|tattoo\s*colour|whal|anatomy\s*rabbit|safeplanet|dept|lany|yonlapa|landokmai|\bwim\b|h\s*3\s*f|mirrr|telex\s*telexs|yented|fellow\s*fellow|whal\s*&\s*dolph|smallroom|whattheduck|rats\s*records|parinam|dumb\s*recordings|mac\s*demarco|clairo|beabadoobee|rex\s*orange\s*county|men\s*i\s*trust|cigarettes\s*after\s*sex|arctic\s*monkeys|tame\s*impala|the\s*1975|laufey|wave\s*to\s*earth|sunset\s*rollercoaster)/i.test(lower)) genre = "indie";
    else if (/(acoustic|chill|ambient|ชิล|สบาย|อะคูสติก|ฟังสบาย)/i.test(lower)) genre = "chill";

    let fxMode = "petals";
    if (genre === "rock") fxMode = "fire";
    else if (/(snow|winter|christmas|december|หนาว|หิมะ|ธันวา|คริสต์มาส)/i.test(lower)) fxMode = "snow";
    else if (genre === "sad-ballad" || /(ฝน|rain|ร้องไห้|อกหัก|เศร้า|ไม่เคย|goodbye)/i.test(lower)) fxMode = "rain";
    else if (genre === "rnb" || /(ดาว|คืน|ดึก|ฝัน|พระจันทร์|จักรวาล|night|midnight|moon|star|dream|lo-?fi|billie\s*eilish)/i.test(lower)) fxMode = "stars";
    else if (genre === "dance" || genre === "hiphop" || /(city\s*pop|synthwave|neon|club|party|retro)/i.test(lower)) fxMode = "bokeh";
    else if (genre === "lukthung" || /(ใบไม้|ฤดู|folk|autumn)/i.test(lower)) fxMode = "leaves";
    else if (/(ป่า|หญ้า|ทุ่ง|ภูเขา|ดอย|nature|forest|meadow)/i.test(lower)) fxMode = "meadow";
    else if (genre === "indie" || genre === "chill" || /(ทะเล|น้ำ|คลื่น|หาด|ocean|sea|water|wave|summer|coldplay)/i.test(lower)) fxMode = "caustics";
    else fxMode = "petals";

    let pulseSec = "1.02s";
    let pulseColors = ["rgba(255, 107, 157, 0.45)", "rgba(139, 124, 255, 0.38)"];
    if (genre === "chill" || genre === "indie" || genre === "sad-ballad") {
        pulseSec = genre === "sad-ballad" ? "1.95s" : "1.75s";
        pulseColors = ["rgba(139, 124, 255, 0.42)", "rgba(96, 165, 250, 0.36)"];
    } else if (genre === "dance" || genre === "rock") {
        pulseSec = "0.72s";
        pulseColors = ["rgba(255, 70, 145, 0.56)", "rgba(56, 189, 248, 0.48)"];
    } else if (genre === "hiphop" || genre === "rnb") {
        pulseSec = genre === "rnb" ? "1.12s" : "0.82s";
        pulseColors = ["rgba(192, 123, 255, 0.52)", "rgba(255, 107, 157, 0.44)"];
    } else if (genre === "lukthung") {
        pulseSec = "0.88s";
        pulseColors = ["rgba(251, 191, 36, 0.42)", "rgba(255, 107, 157, 0.42)"];
    }

    let mood = "upbeat";
    if (genre === "sad-ballad" || fxMode === "rain" || fxMode === "snow") mood = "sad";
    else if (genre === "chill" || genre === "indie" || fxMode === "caustics" || fxMode === "stars") mood = "chill";
    else if (genre === "rock") mood = "hype";

    return { lang, genre, mood, fxMode, pulseSec, pulseColors };
}

        function buildAutoDjQueries(lang, genre, finishedTrack) {
            const map = {
                th: {
                    pop: [
                        "เพลงไทย ป๊อป ฮิต official mv",
                        "เพลงไทย ฟังสบาย ยอดนิยม 2024 2025",
                        "เพลงใหม่ล่าสุด ไทย ป๊อป mv",
                        "เพลงรัก ไทย ฮิตตลอดกาล official",
                        "เพลงไทย เพราะๆ ฮิตติดชาร์ต"
                    ],
                    chill: [
                        "เพลงไทย อินดี้ ชิลๆ สบายๆ official mv",
                        "เพลงอินดี้ไทย ฟังตอนกลางคืน",
                        "เพลงไทย อะคูสติก ฟังสบาย",
                        "เพลงช้า ไทย ซึ้งๆ official mv"
                    ],
                    rock: [
                        "เพลงร็อกไทย ฮิต official mv",
                        "วงร็อกไทย เพลงดัง มันส์ๆ mv",
                        "เพลงร็อกไทย 2000s ฮิต",
                        "เพลงไทย อัลเทอร์เนทีฟ ร็อก mv"
                    ],
                    hiphop: [
                        "เพลงแร็ปไทย ฮิปฮอป official mv",
                        "เพลงฮิปฮอปไทย ใหม่ล่าสุด mv",
                        "เพลงแร็ปไทย ชิลๆ ฮิต"
                    ],
                    dance: [
                        "เพลงแดนซ์ไทย สนุกๆ official mv",
                        "เพลงไทย จังหวะสนุก ปาร์ตี้ mv",
                        "เพลงไทย ติ๊กต๊อก ฮิต เต้น mv"
                    ],
                    lukthung: [
                        "เพลงลูกทุ่ง ฮิต official mv",
                        "เพลงลูกทุ่งอินดี้ ใหม่ล่าสุด mv",
                        "เพลงหมอลำ สนุกๆ official mv"
                    ]
                },
                en: {
                    pop: [
                        "english pop hit songs official music video",
                        "best pop songs 2024 2025 official mv",
                        "feel good pop songs official video",
                        "synth pop indie pop official music video"
                    ],
                    chill: [
                        "english indie chill acoustic songs official video",
                        "indie pop mellow songs official music video",
                        "r&b soul chill songs official video"
                    ],
                    rock: [
                        "english rock hit songs official music video",
                        "alternative rock anthems official video",
                        "modern rock bands hit songs mv"
                    ],
                    hiphop: [
                        "english hip hop rap hit songs official video",
                        "melodic rap r&b hit songs official video"
                    ],
                    dance: [
                        "edm dance pop hit songs official video",
                        "electronic house pop official music video"
                    ]
                },
                jp: {
                    pop: ["jpop hit songs official music video", "japanese pop new songs official mv", "city pop jpop official mv"],
                    chill: ["japanese indie city pop chill official mv", "japanese acoustic ballad official mv"],
                    rock: ["jrock anime hit songs official music video", "japanese rock band official mv"],
                    hiphop: ["japanese hip hop rap official music video"],
                    dance: ["jpop dance electronic official mv"]
                },
                kr: {
                    pop: ["kpop hit songs official mv", "kpop new release official mv", "korean pop idol hit mv"],
                    chill: ["korean indie r&b chill songs official mv", "korean ballad ost official mv"],
                    rock: ["korean rock band songs official mv", "kband hit songs official mv"],
                    hiphop: ["korean hip hop khh official mv"],
                    dance: ["kpop dance hit official mv"]
                }
            };
            const list = [...((map[lang] && map[lang][genre]) || (map[lang] && map[lang].pop) || map.en.pop)];
            // เพิ่มคำค้นจากชื่อศิลปิน/ช่องของเพลงที่เพิ่งจบเพื่อให้สุ่มได้เพลงใหม่ๆ แนวเดียวกันมากขึ้น
            if (finishedTrack && finishedTrack.channel) {
                const cleanChannel = finishedTrack.channel
                    .replace(/\s*-\s*Topic$/i, "")
                    .replace(/\b(Official|Channel|VEVO|Records|Entertainment|Music)\b/gi, "")
                    .trim();
                if (cleanChannel.length >= 2 && cleanChannel.toLowerCase() !== "youtube") {
                    list.push(`${cleanChannel} official mv`);
                }
            }
            return list;
        }

        // Local + Firebase Shared Search Cache
        let localSearchCacheMemo = null;
        function readAllLocalCacheMap() {
            if (localSearchCacheMemo !== null) return localSearchCacheMemo;
            try {
                const raw = safeGetStorage(LOCAL_CACHE_KEY);
                localSearchCacheMemo = raw ? JSON.parse(raw) : {};
                return localSearchCacheMemo;
            } catch {
                localSearchCacheMemo = {};
                return localSearchCacheMemo;
            }
        }

        function readLocalSearchCache(queryKey, ttlMs = LOCAL_CACHE_TTL_MS) {
            const map = readAllLocalCacheMap();
            const hit = map[queryKey];
            if (!hit || Date.now() - hit.ts > ttlMs) return null;
            return hit.items;
        }

        function writeLocalSearchCache(queryKey, items) {
            if (!Array.isArray(items) || !items.length) return;
            try {
                const map = readAllLocalCacheMap();
                map[queryKey] = { ts: Date.now(), items };
                const keys = Object.keys(map);
                if (keys.length > 80) {
                    keys.sort((a, b) => (map[a].ts || 0) - (map[b].ts || 0));
                    keys.slice(0, keys.length - 80).forEach((k) => delete map[k]);
                }
                localSearchCacheMemo = map;
                safeSetStorage(LOCAL_CACHE_KEY, JSON.stringify(map));
            } catch { }
        }

        function searchLocalSuggestions(q = "", { livePreview = true } = {}) {
            const rawQuery=String(q||"").trim(), compactQuery=compactSearchText(rawQuery), tokens=tokenizeSearchText(rawQuery), historyMap=getRoomHistoryMap(), seen=new Set(), fastMatches=[], fuzzyCandidates=[];
            const addCandidate=item=>{
                if(!item?.videoId||seen.has(item.videoId)||SHORT_TITLE_RE.test(item.title||""))return;
                if(typeof item.durationSec==="number"&&item.durationSec>0&&item.durationSec<MIN_SEARCH_DURATION_SEC)return;
                seen.add(item.videoId);
                const normalizedHay=normalizeSearchText([item.title,item.channel,item.artist].join(" ")),compactHay=compactSearchText(normalizedHay);
                const fastHit=!rawQuery||compactHay.includes(compactQuery)||tokens.every(token=>normalizedHay.includes(token)||compactHay.includes(compactSearchText(token)));
                const candidate={videoId:item.videoId,title:item.title,channel:item.channel,durationSec:item.durationSec,viewCount:item.viewCount||0};
                if(fastHit)fastMatches.push(candidate);else fuzzyCandidates.push(candidate);
            };
            if (!rawQuery) {
                state.history.slice(-100).reverse().forEach(addCandidate);
            } else {
                [...state.history].reverse().forEach(addCandidate);
            }
            if(typeof autoDjPoolItems!=="undefined"&&Array.isArray(autoDjPoolItems))autoDjPoolItems.forEach(addCandidate);
            Object.values(readAllLocalCacheMap()).forEach(entry=>{if(entry&&Array.isArray(entry.items))entry.items.forEach(addCandidate)});
            let results=fastMatches;
            if(rawQuery&&fastMatches.length<8&&fuzzyCandidates.length){const fuzzy=fuzzyCandidates.map(item=>({...item,score:scoreLocalMusicMatch(item,rawQuery,historyMap)})).filter(item=>item.score>0);results=fastMatches.concat(fuzzy.sort((a,b)=>(b.score||0)-(a.score||0)));}
            return results.slice(0, rawQuery ? (livePreview ? 100 : 150) : 100).map(({score,...item})=>item);
        }
        async function readSharedSearchCache(queryKey, ttlMs = SHARED_CACHE_TTL_MS) {
            if (!db) return null;
            try {
                const snap = await get(ref(db, `room/searchCacheV4/${queryKey}`));
                const val = snap.val();
                if (!val || !Array.isArray(val.items)) return null;
                if (getServerNow() - (val.ts || 0) > ttlMs) return null;
                return val.items;
            } catch {
                return null;
            }
        }

        async function writeSharedSearchCache(queryKey, items) {
            if (!db || !Array.isArray(items) || !items.length) return;
            try {
                await set(ref(db, `room/searchCacheV4/${queryKey}`), {
                    ts: getServerNow(),
                    items
                });
            } catch { }
        }

        async function fetchVideoAiDisclosureMap(videoIds) {
            const map = {};
            const ytKey = (window.TERMQ_YOUTUBE_API_KEY || "").trim();
            if (!ytKey || ytKey.includes("ใส่_YOUTUBE_API_KEY")) return map;
            const ids = [...new Set((videoIds || []).filter(Boolean))];
            const batches = [];
            for (let i = 0; i < ids.length; i += 50) batches.push(ids.slice(i, i + 50));
            // YouTube videos.list รองรับสูงสุด 50 IDs/คำขอ; ทำงานพร้อมกันเป็นชุดเล็ก ๆ
            // เพื่อไม่ให้ metadata หลายร้อยเพลงถูกดึงทีละ request จนเริ่มเพลงช้า
            for (let offset = 0; offset < batches.length; offset += 4) {
                await Promise.all(batches.slice(offset, offset + 4).map(async (batch) => {
                    try {
                        const url = new URL("https://www.googleapis.com/youtube/v3/videos");
                        url.searchParams.set("part", "snippet,status,contentDetails");
                        url.searchParams.set("id", batch.join(","));
                        url.searchParams.set("key", ytKey);
                        const response = await fetch(url.toString());
                        if (!response.ok) {
                            console.warn("[TermQ] Video metadata lookup failed:", response.status);
                            return;
                        }
                        const data = await response.json();
                        for (const video of (data.items || [])) {
                            map[video.id] = {
                                containsSyntheticMedia: Boolean(video.status && video.status.containsSyntheticMedia),
                                channelId: video.snippet?.channelId || "",
                                channelTitle: decodeHtmlEntities(video.snippet?.channelTitle || ""),
                                title: decodeHtmlEntities(video.snippet?.title || ""),
                                description: decodeHtmlEntities(video.snippet?.description || ""),
                                tags: Array.isArray(video.snippet?.tags) ? video.snippet.tags : [],
                                defaultAudioLanguage: String(video.snippet?.defaultAudioLanguage || "").toLowerCase(),
                                defaultLanguage: String(video.snippet?.defaultLanguage || "").toLowerCase(),
                                durationSec: parseIsoDurationToSec(video.contentDetails?.duration),
                                categoryId: String(video.snippet?.categoryId || "")
                            };
                        }
                    } catch (error) {
                        console.warn("[TermQ] Video metadata lookup error:", error);
                    }
                }));
            }
            return map;
        }

        async function fetchVideoDurationsMap(videoIds, options = {}) {
            const map = {};
            if (!Array.isArray(videoIds) || !videoIds.length || state.apiQuotaExhausted) return map;
            const ytKey = (window.TERMQ_YOUTUBE_API_KEY || "").trim();
            if (!ytKey || ytKey.includes("ใส่_YOUTUBE_API_KEY")) return map;
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 3500);
            const externalSignal = options.signal;
            const abortFromCaller = () => controller.abort();
            if (externalSignal?.aborted) controller.abort();
            else externalSignal?.addEventListener("abort", abortFromCaller, { once: true });
            try {
                const ids = [...new Set(videoIds)].slice(0, 50).join(",");
                const url = `https://www.googleapis.com/youtube/v3/videos?part=contentDetails,statistics,snippet&id=${encodeURIComponent(ids)}&key=${encodeURIComponent(ytKey)}`;
                const res = await fetch(url, { signal: controller.signal });
                if (res.status === 403) {
                    const detail = await res.json().catch(() => ({}));
                    const reason = detail?.error?.errors?.[0]?.reason || detail?.error?.status || "";
                    const message = detail?.error?.message || "";
                    if (/quota|dailyLimit/i.test(reason + " " + message)) state.apiQuotaExhausted = true;
                    else console.warn("[TermQ] Video duration lookup forbidden:", reason || "HTTP 403");
                    return map;
                }
                if (!res.ok) return map;
                const data = await res.json();
                (data.items || []).forEach(it => {
                    const durationSec = parseIsoDurationToSec(it.contentDetails && it.contentDetails.duration);
                    map[it.id] = { durationSec, viewCount: Number(it.statistics?.viewCount || 0), likeCount: Number(it.statistics?.likeCount || 0), categoryId: String(it.snippet?.categoryId || ''), publishedAt: it.snippet?.publishedAt || '' };
                });
            } catch (error) {
                if (controller.signal.aborted && !externalSignal?.aborted) throw new Error("ค้นหาช้าเกินไป ลองกดค้นหาอีกครั้ง");
                if (externalSignal?.aborted) throw error;
            } finally {
                clearTimeout(timeout);
                externalSignal?.removeEventListener("abort", abortFromCaller);
            }
            return map;
        }

        function normalizeSearchText(value) { return String(value||'').normalize('NFKC').toLocaleLowerCase('th-TH').replace(/[\[\](){}【】「」『』]/g,' ').replace(/[^\p{L}\p{N}\s]/gu,' ').replace(/\s+/g,' ').trim(); }
        function tokenizeSearchText(value) { return normalizeSearchText(value).split(/\s+/u).filter(Boolean); }
        function compactSearchText(value) { return normalizeSearchText(value).replace(/\s+/g, ""); }
        function levenshteinDistanceBounded(a, b, maxDist = 2) {
            if (a === b) return 0;
            if (Math.abs(a.length - b.length) > maxDist) return maxDist + 1;
            const d = Array.from({ length: a.length + 1 }, () => Array(b.length + 1).fill(0));
            for (let i = 0; i <= a.length; i++) d[i][0] = i;
            for (let j = 0; j <= b.length; j++) d[0][j] = j;
            for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
                const cost = a[i - 1] === b[j - 1] ? 0 : 1;
                let v = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
                if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, d[i - 2][j - 2] + 1);
                d[i][j] = v;
            }
            return d[a.length][b.length] <= maxDist ? d[a.length][b.length] : maxDist + 1;
        }
        function isFuzzyTokenMatch(token, word) {
            const a = compactSearchText(token), b = compactSearchText(word);
            if (!a || !b) return false;
            if (a === b || b.startsWith(a)) return true;
            if (a.length >= 5 && a.length === b.length && [...a].sort().join("") === [...b].sort().join("")) return true;
            const limit = a.length >= 6 ? 2 : 1;
            return a.length >= 3 && b.length >= 3 && levenshteinDistanceBounded(a, b, limit) <= limit;
        }
        function resolveCorrectedSearchQuery(rawQuery) {
            const raw = String(rawQuery || "").trim(), candidates = new Map();
            const add = value => {
                const label = String(value || "").replace(/\s*[-–—]\s*Topic$/i, "").trim();
                const normalized = normalizeSearchText(label);
                if (normalized.length >= 3 && /[a-z]/i.test(label)) candidates.set(normalized, label);
            };
            AUTODJ_THAI_WHITELIST.forEach(add);
            const pool = typeof autoDjPoolItems !== "undefined" && Array.isArray(autoDjPoolItems) ? autoDjPoolItems : [];
            [...pool, ...(Array.isArray(state.history) ? state.history : [])].forEach(item => { add(item?.artist); add(item?.channel); });
            const entries = [...candidates.entries()].map(([normalized, label]) => ({ compact: compactSearchText(normalized), label, words: tokenizeSearchText(normalized) }));
            const effectiveQuery = raw.split(/\s+/u).filter(Boolean).map(rawToken => {
                const token = normalizeSearchText(rawToken).replace(/\s+/g, "");
                if (!token || !/[a-z]/i.test(token)) return rawToken;
                for (const entry of entries) {
                    if (entry.compact === token) return entry.label;
                    if (!entry.words.includes(token) && (isFuzzyTokenMatch(token, entry.compact) || entry.words.some(word => isFuzzyTokenMatch(token, word)))) return entry.label;
                }
                return rawToken;
            }).join(" ");
            return { effectiveQuery, corrected: effectiveQuery.toLowerCase() !== raw.toLowerCase() };
        }
        function detectSearchQueryIntent(rawQuery) {
            const q = normalizeSearchText(rawQuery);
            return {
                wantsCover: /\bcover\b|คัฟเวอร์/.test(q), wantsKaraoke: /karaoke|คาราโอเกะ/.test(q),
                wantsLive: /\blive\b|สด|คอนเสิร์ต/.test(q),
                wantsRemix: /remix|รีมิกซ์|slowed|reverb|nightcore|instrumental|reaction|รีแอค/.test(q),
                wantsAcoustic: /acoustic|อะคูสติก/.test(q), wantsLyric: /lyrics?|lyric video|เนื้อเพลง/.test(q),
                wantsLongCompilation: /1 hour|10 hours?|full album|รวมเพลง|non stop|medley/.test(q),
                wantsSlowed: /slowed/.test(q), wantsReverb: /reverb/.test(q), wantsNightcore: /nightcore/.test(q),
                wantsInstrumental: /instrumental/.test(q), wantsReaction: /reaction|รีแอค/.test(q)
            };
        }
        function getRoomHistoryMap() { return new Map((state.history||[]).filter(x=>x?.videoId).map(x=>[String(x.videoId),x])); }
        function scoreLocalMusicMatch(item, rawQuery, historyMap = null) {
            const title = normalizeSearchText(item?.title), channel = normalizeSearchText(item?.channel), artist = normalizeSearchText(item?.artist);
            const query = normalizeSearchText(rawQuery), tokens = tokenizeSearchText(rawQuery);
            if (!tokens.length) return 0;
            const hay = [title, channel, artist].join(" "), compactHay = compactSearchText(hay), words = tokenizeSearchText(hay);
            const matchedTokens = tokens.filter(t => compactHay.includes(compactSearchText(t)) || hay.includes(t) || words.some(w => isFuzzyTokenMatch(t, w))).length;
            if (matchedTokens === 0) return 0;
            let score = 0;
            if (title === query) score += 42;
            if (title.startsWith(query)) score += 28;
            if (channel === query || channel.startsWith(query)) score += 24;
            if (compactSearchText(title).includes(compactSearchText(query))) score += 18;
            if (compactSearchText(channel + artist).includes(compactSearchText(query))) score += 14;
            score += matchedTokens * 8;
            if (matchedTokens === tokens.length) score += 30;
            if (tokens.some(t => words.some(w => isFuzzyTokenMatch(t, w)))) score += 8;
            const intent = detectSearchQueryIntent(rawQuery);
            const variants = [["wantsCover",/cover|คัฟเวอร์/i],["wantsKaraoke",/karaoke|คาราโอเกะ/i],["wantsLive",/\blive\b|คอนเสิร์ต/i],["wantsRemix",/remix|slowed|reverb|nightcore|instrumental|reaction|รีแอค/i],["wantsAcoustic",/acoustic/i],["wantsLyric",/lyrics?|เนื้อเพลง/i],["wantsLongCompilation",/1\s*hour|10\s*hours?|full album|รวมเพลง|medley/i]];
            for (const [key, re] of variants) if (re.test(item?.title || "")) score += intent[key] ? 20 : -44;
            const hist = historyMap?.get?.(String(item?.videoId || "")) || {};
            score += Math.max(-12, Math.min(18, Number(hist.completeCount || 0) * 3 + Math.min(Number(hist.playCount || 0), 6)));
            score += Math.min(20, Math.log10(Number(item?.viewCount || 0) + 1) * 2);
            return score;
        }

        function scoreYouTubeSearchItem(item, query, apiIndex = 0, historyMap = null) {
            const title = normalizeSearchText(item?.title), channel = normalizeSearchText(item?.channel);
            const titleCompact = compactSearchText(title), channelCompact = compactSearchText(channel);
            const raw = normalizeSearchText(query), tokens = tokenizeSearchText(query), hay = title + " " + channel;
            const words = tokenizeSearchText(hay), intent = detectSearchQueryIntent(query);
            const history = historyMap?.get?.(String(item?.videoId || "")) || {};
            let score = Math.max(0, 26 - apiIndex * 0.8);
            if (title === raw) score += 42;
            if (title.startsWith(raw)) score += 28;
            if (channel === raw || channel.startsWith(raw)) score += 24;
            const matched = tokens.filter(t => title.includes(t) || channel.includes(t) || titleCompact.includes(compactSearchText(t)) || channelCompact.includes(compactSearchText(t)) || words.some(w => isFuzzyTokenMatch(t, w))).length;
            if (tokens.length > 1 && matched === tokens.length) score += 24;
            else score += matched * 5;
            if (matched === tokens.length && tokens.length) score += 22;
            if (tokens.some(t => words.some(w => isFuzzyTokenMatch(t, w)))) score += 8;

            const rawTitle = String(item?.title || ""), rawChannel = String(item?.channel || "");
            const compactChannel = compactSearchText(rawChannel);
            const trusted = ["GMM GRAMMY OFFICIAL","genierock","RSFRIENDS","Whattheduck","Smallroom","LOVEiS","Boxx Music","GeneLab","Spicydisc","Muzik Move","Tero Music","White Music","Me Records","Warner Music","Sony Music","Universal Music","YUPP","High Cloud","XOXO","Kicks Records","LIT Entertainment","Parinam","Home Run"];
            const isVerifiedMusicChannel = /-\s*Topic\s*$/i.test(rawChannel) || /\bVEVO\b/i.test(rawChannel) || trusted.some(x => compactChannel.includes(compactSearchText(x)));
            const hasOfficialMvBadge = /official\s*(mv|music\s*video|audio|visualizer)|【\s*official\s*mv\s*】|\[\s*official\s*mv\s*\]/i.test(rawTitle);
            const variants = [
                ["wantsCover",/cover|คัฟเวอร์/i],["wantsKaraoke",/karaoke|คาราโอเกะ/i],
                ["wantsLyric",/lyrics?|lyric video|เนื้อเพลง/i],["wantsLive",/\blive\b|คอนเสิร์ต|ร้องสด/i],
                ["wantsRemix",/remix/i],["wantsSlowed",/slowed/i],["wantsReverb",/reverb/i],
                ["wantsNightcore",/nightcore/i],["wantsInstrumental",/instrumental/i],
                ["wantsReaction",/reaction|รีแอค/i],["wantsLongCompilation",/1\s*hour|10\s*hours?|รวมเพลง|full album/i]
            ];
            const isUnofficialVariant = /cover|คัฟเวอร์|karaoke|คาราโอเกะ|เนื้อเพลง|\blyrics?\b|\blive\b|คอนเสิร์ต|ร้องสด|remix|slowed|reverb|nightcore|instrumental|reaction|1\s*hour|รวมเพลง/i.test(rawTitle);
            if (isVerifiedMusicChannel && hasOfficialMvBadge && !isUnofficialVariant) score += 85;
            else if ((isVerifiedMusicChannel || hasOfficialMvBadge) && !isUnofficialVariant) score += 55;
            if (isUnofficialVariant) score += variants.some(([key,re]) => re.test(rawTitle) && intent[key]) ? 25 : -55;
            if (String(item?.categoryId || "") === "10") score += 10;
            if (Number(item?.durationSec) >= 105 && Number(item?.durationSec) <= 390) score += 10;
            if (Number(item?.durationSec) > 600 && !intent.wantsLongCompilation) score -= 28;
            const views = Number(item?.viewCount || 0), likes = Number(item?.likeCount || 0);
            if (views > 0) score += Math.min(38, Math.log10(views + 1) * 4.8);
            if (views >= 5000 && likes > 0) score += Math.min(12, (likes / views) * 280);
            score += Math.max(-12, Math.min(18, Number(history.completeCount || 0) * 3 + Math.min(Number(history.playCount || 0), 6) - Number(history.skipCount || 0) * 5));
            if (typeof autoDjPoolItems !== "undefined" && autoDjPoolItems.some(x => x?.videoId === item?.videoId)) score += 6;
            return score;
        }
        function rankYouTubeSearchItems(items, query) {
            const hist = getRoomHistoryMap();
            return (Array.isArray(items) ? items : []).map((item,index)=>({item,index,score:scoreYouTubeSearchItem(item,query,index,hist)}))
                .sort((x,y)=>y.score-x.score||x.index-y.index).map(x=>x.item);
        }

        async function callYouTubeSearchApi(q, maxResults = 50, options = {}) {
            if (state.apiQuotaExhausted) return null;
            const ytKey = (window.TERMQ_YOUTUBE_API_KEY || "").trim();
            if (!ytKey || ytKey.includes("ใส่_YOUTUBE_API_KEY")) return null;

            const forAutoDj = Boolean(options.forAutoDj);
            const minDur = forAutoDj ? MIN_AUTODJ_DURATION_SEC : MIN_SEARCH_DURATION_SEC;
            const requestedMaxResults = forAutoDj ? maxResults : 50;
            const externalSignal = options.signal;

            const buildSearchUrl = (query, extraParams = []) => {
                const params = [
                    "part=snippet",
                    "type=video",
                    "videoEmbeddable=true",
                    "safeSearch=none",
                    `maxResults=${requestedMaxResults}`,
                    `q=${encodeURIComponent(query)}`,
                    `key=${encodeURIComponent(ytKey)}`,
                    ...extraParams
                ];
                return `https://www.googleapis.com/youtube/v3/search?${params.join("&")}`;
            };

            const fetchSearchData = async (searchUrl) => {
                const requestController = new AbortController();
                const timeout = setTimeout(() => requestController.abort(), 7000);
                const abortFromCaller = () => requestController.abort();
                if (externalSignal?.aborted) requestController.abort();
                else externalSignal?.addEventListener("abort", abortFromCaller, { once: true });

                let response;
                let data;
                try {
                    response = await fetch(searchUrl, { signal: requestController.signal });
                    try {
                        data = await response.json();
                    } catch {
                        throw new Error(`YouTube API ตอบกลับผิดรูปแบบ (HTTP ${response.status})`);
                    }
                } catch (networkError) {
                    if (requestController.signal.aborted && !externalSignal?.aborted) {
                        throw new Error("ค้นหาช้าเกินไป ลองกดค้นหาอีกครั้ง");
                    }
                    if (externalSignal?.aborted) throw networkError;
                    if (networkError?.message?.startsWith("YouTube API ตอบกลับผิดรูปแบบ")) throw networkError;
                    throw new Error("เชื่อมต่อ YouTube API ไม่ได้ (Network/CORS)");
                } finally {
                    clearTimeout(timeout);
                    externalSignal?.removeEventListener("abort", abortFromCaller);
                }

                if (!response.ok) {
                    const apiError = data?.error;
                    const reason = apiError?.errors?.[0]?.reason || apiError?.status || "";
                    const message = apiError?.message || "";
                    if (response.status === 403 && /quota|dailyLimit/i.test(reason + " " + message)) {
                        state.apiQuotaExhausted = true;
                        return null;
                    }
                    if (response.status === 403 && /referer|ipReferer/i.test(reason + " " + message)) {
                        throw new Error("API Key จำกัดเว็บไซต์ที่เรียกใช้ (HTTP 403)");
                    }
                    if (response.status === 400 && /keyInvalid|API key not valid/i.test(reason + " " + message)) {
                        throw new Error("YouTube API Key ไม่ถูกต้อง (HTTP 400)");
                    }
                    throw new Error(`YouTube API ขัดข้อง (HTTP ${response.status}${reason ? ", " + reason : ""})`);
                }
                return data;
            };

            const mapAndFilterItems = async (data) => {
                let items = (data?.items || []).map((it) => ({
                    videoId: it.id.videoId,
                    title: decodeHtmlEntities(it.snippet.title),
                    channel: decodeHtmlEntities(it.snippet.channelTitle)
                }));

                if (items.length > 0) {
                    const durMap = await fetchVideoDurationsMap(items.map((it) => it.videoId), { signal: externalSignal });
                    items = items
                        .map((it) => ({ ...it, ...(durMap[it.videoId] || {}), durationSec: durMap[it.videoId]?.durationSec ?? null, viewCount: durMap[it.videoId]?.viewCount ?? 0 }))
                        .filter((it) => {
                            if (SHORT_TITLE_RE.test(it.title || "")) return false;
                            if (typeof it.durationSec === "number") {
                                if (it.durationSec < minDur) return false;
                                if (forAutoDj && it.durationSec > MAX_AUTODJ_DURATION_SEC) return false;
                                return true;
                            }
                            if (forAutoDj && LONG_TRACK_TITLE_RE.test(it.title || "")) return false;
                            return true;
                        });
                }
                return items;
            };

            const primaryExtraParams = [];
            if (!forAutoDj) primaryExtraParams.push("regionCode=TH", "relevanceLanguage=th");
            if (forAutoDj) {
                if (options.lang === "th") primaryExtraParams.push("regionCode=TH");
                if (options.order) primaryExtraParams.push(`order=${encodeURIComponent(options.order)}`);
            }

            const primaryData = await fetchSearchData(buildSearchUrl(q, primaryExtraParams));
            if (!primaryData) return null;
            let items = await mapAndFilterItems(primaryData);

            // Only a successful, empty primary user search triggers the sequential music-context fallback chain.
            if (!forAutoDj && items.length === 0) {
                const fallbackAttempts = [
                    { query: q, params: ["videoCategoryId=10", "regionCode=TH"] },
                    { query: `${q} song`, params: ["videoCategoryId=10", "regionCode=TH"] },
                    { query: `${q} music`, params: ["videoCategoryId=10"] }
                ];

                for (const attempt of fallbackAttempts) {
                    if (externalSignal?.aborted) throw new Error("การค้นหาถูกยกเลิก");
                    const fallbackData = await fetchSearchData(buildSearchUrl(attempt.query, attempt.params));
                    if (!fallbackData) return null;
                    items = await mapAndFilterItems(fallbackData);
                    if (items.length > 0) break;
                }
            }
            return items;
        }
        // Popular Playlist Song Pool: ใช้ playlistItems.list แทน search.list ตอนเพลงจบ
        const POPULAR_AUTODJ_PLAYLISTS = [];

        const POPULAR_AUTODJ_POOL_KEY = "termq_popular_autodj_pool_v13";
        const POPULAR_AUTODJ_POOL_TTL_MS = 24 * 60 * 60 * 1000;
        const AUTODJ_CUSTOM_PLAYLISTS_KEY = "termq_autodj_custom_playlists_v1";
        function purgeStaleAutoDjLocalCaches() {
            try {
                const prefixes = ["termq_popular_autodj_pool_", "termq_autodj_custom_playlists_"];
                for (let i = localStorage.length - 1; i >= 0; i--) {
                    const key = localStorage.key(i);
                    if (key && prefixes.some(prefix => key.startsWith(prefix))) localStorage.removeItem(key);
                }
                localStorage.removeItem("termq_autodj_discovered_v1");
            } catch (error) {
                console.warn("[TermQ] Auto-DJ stale cache purge failed:", error);
            }
        }
        purgeStaleAutoDjLocalCaches();
        let autoDjCustomPlaylists = [];
        let autoDjExcludedSongs = new Set();
        let autoDjDiscoveredTracks = [];
        // Local cache is an offline fallback only when no Firebase configuration exists.
        if (!window.TERMQ_FIREBASE_CONFIG) {
            try {
                const currentRaw = safeGetStorage(POPULAR_AUTODJ_POOL_KEY);
                const currentCache = currentRaw ? JSON.parse(currentRaw) : {};
                const legacyDiscoveredRaw = safeGetStorage("termq_autodj_discovered_v1");
                const legacyDiscovered = legacyDiscoveredRaw ? JSON.parse(legacyDiscoveredRaw) : [];
                const initialItems = [
                    ...(Array.isArray(currentCache?.items) ? currentCache.items : []),
                    ...(Array.isArray(legacyDiscovered) ? legacyDiscovered : [])
                ];
                autoDjDiscoveredTracks = [...new Map(initialItems
                    .filter(item => isUserQueuedAutoDjTrack(item) || item?.playlistImported === true || isAllowedAutoDjTrack(item))
                    .map(item => [String(item.videoId), compactAutoDjTrack({ ...item, metaChecked: item.metaChecked === true })])).values()];
            } catch { }
        }
        function compactAutoDjTrack(item) {
            if (!item?.videoId) return null;
            return {
                videoId: String(item.videoId), title: String(item.title || "").slice(0, 240),
                channel: String(item.channel || "YouTube").slice(0, 160),
                ...(String(item.description || "").trim() ? { description: String(item.description).slice(0, 1200) } : {}),
                ...(Array.isArray(item.tags) && item.tags.length ? { tags: item.tags.slice(0, 30).map(tag => String(tag).slice(0, 100)) } : {}),
                ...(item.lang === "th" || item.lang === "intl" ? { lang: item.lang } : {}),
                ...(Number(item.durationSec) > 0 ? { durationSec: Number(item.durationSec) } : {}),
                ...(isUserQueuedAutoDjTrack(item) ? { [AUTODJ_USER_QUEUED_FIELD]: true } : {}),
                ...(item.playlistImported === true ? { playlistImported: true } : {}),
                ...(item.metaChecked === true ? { metaChecked: true } : {})
            };
        }
        function writeAutoDjPoolCache(items, ts = Date.now()) {
            try {
                const compactItems = [...new Map((items || []).map(compactAutoDjTrack)
                    .filter(Boolean).map(item => [item.videoId, item])).values()];
                safeSetStorage(POPULAR_AUTODJ_POOL_KEY, JSON.stringify({ version: 14, ts, items: compactItems }));
            } catch (error) {
                console.warn("[TermQ] Auto-DJ local cache is full; Firebase remains the primary pool:", error);
            }
        }
        async function ensureAutoDjDiscoveredPoolMap() {
            if (!db) return {};
            const poolRef = ref(db, "room/autoDjDiscoveredPool");
            const snap = await get(poolRef);
            const value = snap.val();
            if (Array.isArray(value)) {
                const migrated = {};
                for (const item of value) {
                    const compact = compactAutoDjTrack(item);
                    if (compact?.videoId) migrated[compact.videoId] = compact;
                }
                await set(poolRef, migrated);
                return migrated;
            }
            return value && typeof value === "object" ? value : {};
        }
        async function appendAutoDjDiscoveredTracks(items) {
            if (!db || !Array.isArray(items) || !items.length) return 0;
            const existing = await ensureAutoDjDiscoveredPoolMap();
            const updates = {};
            for (const item of items) {
                const compact = compactAutoDjTrack(item);
                if (compact?.videoId && !existing[compact.videoId]) updates[compact.videoId] = compact;
            }
            const entries = Object.entries(updates);
            const WRITE_BATCH_SIZE = 200;
            const writes = [];
            for (let offset = 0; offset < entries.length; offset += WRITE_BATCH_SIZE) {
                const batch = entries.slice(offset, offset + WRITE_BATCH_SIZE);
                const batchUpdates = Object.fromEntries(batch);
                writes.push(update(ref(db, "room/autoDjDiscoveredPool"), batchUpdates));
            }
            if (writes.length) await Promise.all(writes);
            return entries.length;
        }
        function mergeAutoDjDiscoveredTracks(items) {
            return filterAutoDjExcludedSongs([...new Map([...autoDjDiscoveredTracks].reverse().concat(items || [])
                .filter(item => isUserQueuedAutoDjTrack(item) || item?.playlistImported === true || isAllowedAutoDjTrack(item))
                .map(item => [String(item.videoId), compactAutoDjTrack(item)]))
                .values()].filter(Boolean));
        }
        function filterAutoDjExcludedSongs(items) {
            return (items || []).filter(item => item && item.videoId && !autoDjExcludedSongs.has(String(item.videoId)));
        }
        function normalizeAutoDjCustomPlaylists(value) {
            const entries = Array.isArray(value) ? value : Object.values(value || {}), seen = new Set();
            return entries.map(x => typeof x === "string" ? { id: x, title: x } : x).filter(x => {
                const id = String(x && (x.id || x.playlistId) || "").trim();
                if (!/^[A-Za-z0-9_-]{10,}$/.test(id) || seen.has(id)) return false; seen.add(id); return true;
            }).map(x => ({
                id: String(x.id || x.playlistId).trim(),
                title: String(x.title || x.id || x.playlistId).slice(0, 80),
                songCount: Math.max(0, Number(x.songCount || x.videoCount || x.trackCount || 0) || 0)
            }));
        }
        function parseYouTubePlaylistId(input) {
            const value = String(input || "").trim();
            if (/^[A-Za-z0-9_-]{10,}$/.test(value)) return value;
            try {
                const url = new URL(value);
                const host = url.hostname.toLowerCase();
                if (!/(^|\.)youtube\.com$/.test(host)
                    && !/(^|\.)youtube-nocookie\.com$/.test(host)
                    && host !== "youtu.be") return "";
                const id = url.searchParams.get("list") || "";
                return /^[A-Za-z0-9_-]{10,}$/.test(id) ? id : "";
            } catch { return ""; }
        }
        if (!window.TERMQ_FIREBASE_CONFIG) {
            try { autoDjCustomPlaylists = normalizeAutoDjCustomPlaylists(JSON.parse(safeGetStorage(AUTODJ_CUSTOM_PLAYLISTS_KEY) || "[]")); }
            catch { autoDjCustomPlaylists = []; }
        }
        // ไม่จำกัดจำนวนเพลงรวมในคลัง; จำกัดเพียง 2 หน้า/Playlist เพื่อควบคุมจำนวน API calls
        let popularAutoDjPoolPromise = null;

        async function fetchUserPlaylistTracks(playlist) {
            const ytKey = (window.TERMQ_YOUTUBE_API_KEY || "").trim();
            if (!ytKey || ytKey.includes("ใส่_YOUTUBE_API_KEY")) throw new Error("ไม่พบ YouTube API Key");
            const playlistId = String(playlist?.id || "").trim();
            if (!/^[A-Za-z0-9_-]{10,}$/.test(playlistId)) throw new Error("Playlist ID ไม่ถูกต้อง");
            if (playlistId.startsWith("RD")) throw new Error("YouTube Mix/Radio (RD...) อ่านผ่าน YouTube API ไม่ได้ กรุณาใช้ลิงก์ Playlist ปกติ");
            const MAX_PLAYLIST_ITEMS = 1500;
            const rawTracks = [];
            let pageToken = "";
            let page = 0;
            while (rawTracks.length < MAX_PLAYLIST_ITEMS) {
                const params = new URLSearchParams({ part: "snippet", playlistId, maxResults: "50", key: ytKey });
                if (pageToken) params.set("pageToken", pageToken);
                const response = await fetch("https://www.googleapis.com/youtube/v3/playlistItems?" + params.toString());
                const data = await response.json().catch(() => ({}));
                if (!response.ok) {
                    const reason = data?.error?.errors?.[0]?.reason || data?.error?.status || "";
                    if (/quota|dailyLimit/i.test(reason + " " + (data?.error?.message || ""))) state.apiQuotaExhausted = true;
                    throw new Error(`อ่าน Playlist ไม่สำเร็จ: ${data?.error?.message || reason || "HTTP " + response.status} (HTTP ${response.status})`);
                }
                for (const entry of data.items || []) {
                    const snippet = entry?.snippet || {};
                    const videoId = String(snippet.resourceId?.videoId || "");
                    const title = decodeHtmlEntities(snippet.title || "");
                    if (!videoId || !/^[A-Za-z0-9_-]{11}$/.test(videoId)
                        || /^(deleted video|private video)$/i.test(title.trim())
                        || /#shorts\b/i.test(title + " " + (snippet.description || ""))
                        || autoDjExcludedSongs.has(videoId)) continue;
                    rawTracks.push({ videoId, title, channel: decodeHtmlEntities(snippet.videoOwnerChannelTitle || snippet.channelTitle || "YouTube") });
                    if (rawTracks.length >= MAX_PLAYLIST_ITEMS) break;
                }
                page++;
                showKbToast(`กำลังดึง Playlist... (${rawTracks.length.toLocaleString("th-TH")} เพลง)`);
                pageToken = data.nextPageToken || "";
                if (!pageToken || rawTracks.length >= MAX_PLAYLIST_ITEMS) break;
            }
            const unique = [...new Map(rawTracks.map(item => [item.videoId, item])).values()]
                .filter(item => !autoDjExcludedSongs.has(item.videoId));
            const accepted = [];
            for (let offset = 0; offset < unique.length; offset += 50) {
                const batch = unique.slice(offset, offset + 50);
                showKbToast(`กำลังตรวจสอบข้อมูลเพลง... (${Math.min(offset + batch.length, unique.length).toLocaleString("th-TH")}/${unique.length.toLocaleString("th-TH")})`);
                let metadata = {};
                try { metadata = await fetchVideoAiDisclosureMap(batch.map(item => item.videoId)) || {}; }
                catch (error) { console.warn("[TermQ] Playlist metadata unavailable; using playlistItems snippet:", error); }
                for (const item of batch) {
                    const meta = metadata[item.videoId] || {};
                    const title = decodeHtmlEntities(meta.title || item.title);
                    if (/^(deleted video|private video)$/i.test(title.trim()) || /#shorts\b/i.test(title)) continue;
                    const durationSec = Number(meta.durationSec || 0);
                    if (durationSec > 0 && (durationSec < MIN_AUTODJ_DURATION_SEC || durationSec > MAX_AUTODJ_DURATION_SEC)) continue;
                    const channel = decodeHtmlEntities(meta.channelTitle || item.channel);
                    const description = decodeHtmlEntities(meta.description || "");
                    const tags = Array.isArray(meta.tags) ? meta.tags : [];
                    const candidate = compactAutoDjTrack({
                        videoId: item.videoId, title, channel, description, tags,
                        lang: detectAutoDjLanguage({ title, channel, description, tags }, meta),
                        ...(durationSec > 0 ? { durationSec } : {}),
                        playlistImported: true, metaChecked: durationSec > 0
                    });
                    if (candidate && !autoDjExcludedSongs.has(item.videoId)) accepted.push(candidate);
                }
            }
            return accepted;
        }

        async function loadPopularAutoDjSongPool(forceRefresh = false) {
            if (popularAutoDjPoolPromise) return popularAutoDjPoolPromise;
            popularAutoDjPoolPromise = (async () => {
                const byId = new Map();
                if (db) {
                    const excludedSnap = await get(ref(db, "room/autoDjExcludedSongs"));
                    const excluded = excludedSnap.val() || {};
                    autoDjExcludedSongs = new Set(Object.keys(excluded).filter(id => excluded[id] === true));
                }
                const addMany = value => {
                    const list = Array.isArray(value) ? value : Object.values(value || {});
                    for (const raw of list) {
                        if (!raw?.videoId || autoDjExcludedSongs.has(String(raw.videoId))) continue;
                        const item = compactAutoDjTrack({ ...raw, metaChecked: raw.metaChecked === true });
                        if (item && (isUserQueuedAutoDjTrack(item) || item.playlistImported === true || isAllowedAutoDjTrack(item))
                            && !byId.has(item.videoId)) byId.set(item.videoId, item);
                    }
                };
                if (db) {
                    // Firebase is authoritative: never merge browser-local pool state into the shared pool.
                    const discoveredSnap = await get(ref(db, "room/autoDjDiscoveredPool"));
                    addMany(discoveredSnap.val());
                } else {
                    addMany(autoDjDiscoveredTracks);
                    addMany(autoDjPoolItems);
                    try {
                        const cached = JSON.parse(safeGetStorage(POPULAR_AUTODJ_POOL_KEY) || "null");
                        addMany(cached?.items);
                    } catch { }
                }
                const uniquePool = filterAutoDjExcludedSongs([...byId.values()]);
                lastPlaylistImportCount = 0;
                autoDjDiscoveredTracks = uniquePool;
                autoDjPoolItems = uniquePool;
                writeAutoDjPoolCache(uniquePool);
                return uniquePool;
            })();
            try { return await popularAutoDjPoolPromise; }
            finally { popularAutoDjPoolPromise = null; }
        }

        // Persistent Fisher-Yates shuffle bag: one Firebase transaction reserves each track
        // globally across the room. LocalStorage is the offline fallback and UI status mirror.
        const AUTODJ_SHUFFLE_LOCAL_PREFIX = roomStorageKey("termq_autodj_shuffle_v1_");
        const AUTODJ_PLAYED_LOCAL_KEY = roomStorageKey("termq_autodj_played_v1");
        const autoDjShuffleStates = Object.create(null);

        function shuffleArrayFisherYates(items) {
            const result = [...items];
            for (let i = result.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [result[i], result[j]] = [result[j], result[i]];
            }
            return result;
        }

        function readAutoDjShuffleState(lang) {
            if (autoDjShuffleStates[lang]) return autoDjShuffleStates[lang];
            try {
                const raw = safeGetStorage(AUTODJ_SHUFFLE_LOCAL_PREFIX + lang);
                const parsed = raw ? JSON.parse(raw) : null;
                if (parsed && typeof parsed === "object") autoDjShuffleStates[lang] = parsed;
            } catch { }
            return autoDjShuffleStates[lang] || null;
        }

        function saveAutoDjShuffleState(lang, value) {
            autoDjShuffleStates[lang] = value;
            try { safeSetStorage(AUTODJ_SHUFFLE_LOCAL_PREFIX + lang, JSON.stringify(value)); } catch { }
        }

        function spotifyDitherShuffleIds(poolIds, byId) {
            const groups = new Map();
            for (const id of poolIds || []) { const artist = getPrimaryArtistKey(byId?.get(id)); const key = artist || String(id); if (!groups.has(key)) groups.set(key, []); groups.get(key).push(id); }
            const ranked = [];
            for (const ids of groups.values()) { const shuffled = shuffleArrayFisherYates(ids); const n = shuffled.length; const io = Math.random(); shuffled.forEach((id,k) => ranked.push({id,value:(k+io+(Math.random()*0.2-0.1))/n})); }
            ranked.sort((a,b)=>a.value-b.value); return ranked.map(x=>x.id);
        }
        function buildFreshSpotifyShuffleBag(poolIds, byId, recentPlayedIds = []) {
            const recent = new Map();
            const latest = [...new Set(recentPlayedIds || [])].slice(-AUTODJ_NO_REPEAT_WINDOW);
            latest.forEach((id, index) => recent.set(id, latest.length - index));
            let best = null, bestScore = -Infinity;
            for (let i = 0; i < 6; i++) {
                const order = spotifyDitherShuffleIds(poolIds, byId);
                let penalty = 0;
                order.forEach((id, pos) => {
                    const rank = recent.get(id) || 0;
                    if (rank) penalty += (AUTODJ_NO_REPEAT_WINDOW - rank) / (pos + 1);
                });
                if (-penalty > bestScore) { bestScore = -penalty; best = order; }
            }
            return best || shuffleArrayFisherYates(poolIds);
        }
        function normalizeAutoDjShuffleState(current, poolIds, byId = null, recentPlayedIds = []) {
            const poolSet = new Set(poolIds);
            const hasSavedCycle = Boolean(current && (current.version === 2 || current.version === 3)
                && Array.isArray(current.bag) && Array.isArray(current.cyclePlayedIds));
            const previous = hasSavedCycle ? current : {};
            let cyclePlayedIds = Array.isArray(previous.cyclePlayedIds)
                ? [...new Set(previous.cyclePlayedIds.filter((id) => poolSet.has(id)))] : [];
            let bag = Array.isArray(previous.bag)
                ? previous.bag.filter((id) => poolSet.has(id) && !cyclePlayedIds.includes(id)) : [];

            if (!hasSavedCycle) {
                // Fisher-Yates is applied to the very first cycle as well as each reset.
                cyclePlayedIds = [];
                bag = byId ? buildFreshSpotifyShuffleBag(poolIds, byId, recentPlayedIds) : shuffleArrayFisherYates(poolIds);
            } else {
                const inBag = new Set(bag);
                const newlyAddedIds = poolIds.filter((id) => !cyclePlayedIds.includes(id) && !inBag.has(id));
                // A playlist can grow mid-cycle; randomize only its new additions.
                for (const id of shuffleArrayFisherYates(newlyAddedIds)) bag.splice(Math.floor(Math.random()*(bag.length+1)),0,id);
                if (!bag.length && poolIds.length) {
                    cyclePlayedIds = [];
                    bag = byId ? buildFreshSpotifyShuffleBag(poolIds, byId, recentPlayedIds) : shuffleArrayFisherYates(poolIds);
                }
            }

            if (bag.length > 1 && bag[0] === previous.lastVideoId) {
                const other = bag.findIndex((id) => id !== previous.lastVideoId);
                if (other > 0) [bag[0], bag[other]] = [bag[other], bag[0]];
            }
            return {
                version: 3, poolIds, bag, cyclePlayedIds,
                lastChannel: String(previous.lastChannel || ""),
                lastVideoId: String(previous.lastVideoId || ""),
                recentArtists: Array.isArray(previous.recentArtists) ? previous.recentArtists.filter(Boolean).slice(0, 4) : [],
                skippedGenres: Array.isArray(previous.skippedGenres) ? previous.skippedGenres.filter(x => x && x.key && Number(x.remaining) > 0) : [],
                skippedArtists: Array.isArray(previous.skippedArtists) ? previous.skippedArtists.filter(x => x && x.key && Number(x.remaining) > 0) : [],
                updatedAt: Number(previous.updatedAt || 0)
            };
        }


        function chooseAutoDjFromShuffleState(current, pool, preferredGenre, recentIds, context = {}) {
            const byId = new Map(pool.filter(item => item?.videoId).map(item => [String(item.videoId), item]));
            const poolIds = [...byId.keys()];
            if (!poolIds.length) return { state: current, item: null };
            const recentPlayedIds = [
                ...(state.history || []).slice(-AUTODJ_NO_REPEAT_WINDOW).map(item => item?.videoId).filter(Boolean),
                ...sessionPlayedIds.slice(-AUTODJ_NO_REPEAT_WINDOW)
            ];
            const next = normalizeAutoDjShuffleState(current, poolIds, byId, recentPlayedIds);
            const recentSet = recentIds instanceof Set ? recentIds : new Set(recentIds || []);
            const freshBag = next.bag.filter(id => !recentSet.has(String(id)));
            const candidateBag = freshBag.length > 0 ? freshBag : next.bag;
            const candidates = candidateBag.map(id => {
                const item = byId.get(String(id));
                if (!item) return null;
                const itemProfile = detectTrackProfile(item.title, item.channel, item.description, item.tags);
                return {
                    id: String(id), item, genre: itemProfile.genre,
                    mood: itemProfile.mood || "upbeat",
                    artist: getPrimaryArtistKey(item),
                    channel: String(item.channel || "").trim().toLowerCase()
                };
            }).filter(Boolean);
            if (!candidates.length) return { state: next, item: null };
            const exactGenre = candidates.filter(candidate => candidate.genre === preferredGenre);
            const closeGenre = candidates.filter(candidate =>
                Number(GENRE_AFFINITY[preferredGenre]?.[candidate.genre] || 0) >= 25
            );
            const vibePool = exactGenre.length ? exactGenre : (closeGenre.length ? closeGenre : candidates);
            const latestArtist = next.recentArtists[0] || "";
            const recentArtists = next.recentArtists || [];
            const preferredMood = context.mood || ({
                "sad-ballad": "sad", chill: "chill", indie: "chill",
                rock: "hype", dance: "upbeat", hiphop: "upbeat", rnb: "upbeat"
            }[preferredGenre] || "upbeat");
            const scored = vibePool.map(candidate => {
                let score = 0;
                if (candidate.artist && latestArtist && candidate.artist === latestArtist) score -= 120;
                else if (candidate.artist && recentArtists.slice(1, 3).includes(candidate.artist)) score -= 55;
                if (candidate.channel && next.lastChannel && candidate.channel === next.lastChannel) score -= 20;
                if (candidate.mood === preferredMood) score += 12;
                score += Math.random() * 18;
                return { ...candidate, score };
            }).sort((a, b) => b.score - a.score);
            const top = scored.slice(0, 8);
            const chosen = top[Math.floor(Math.random() * top.length)];
            if (!chosen) return { state: next, item: null };
            next.bag = next.bag.filter(id => String(id) !== chosen.id);
            next.cyclePlayedIds.push(chosen.id);
            next.lastVideoId = chosen.id;
            next.lastChannel = chosen.channel;
            if (chosen.artist) next.recentArtists = [chosen.artist, ...next.recentArtists].slice(0, 4);
            next.updatedAt = getServerNow();
            return { state: next, item: chosen.item };
        }
        async function recordAutoDjQuickSkip(track) {
            if (!track?.isAutoDj) return;
            let position = 0;
            try { position = ytPlayer && ytPlayerReady ? Number(ytPlayer.getCurrentTime()) || 0 : getTargetPlaybackSec(track); } catch { }
            if (position >= 30) return;
            recordTrackHistory(track, null, { quickSkipped: true, countPlay: false });
            const profile = detectTrackProfile(track.title, track.channel, track.description, track.tags);
            const lang = track.lang || profile.lang, artist = getPrimaryArtistKey(track);
            const update = current => {
                const next = normalizeAutoDjShuffleState(current, Array.isArray(current?.poolIds) ? current.poolIds : []);
                const bump = (list, key) => {
                    if (!key) return list;
                    const found = list.some(x => x.key === key);
                    return found ? list.map(x => x.key === key ? { ...x, remaining: 3 } : x)
                        : [...list, { key, remaining: 3 }].slice(-20);
                };
                next.skippedGenres = bump(next.skippedGenres, profile.genre);
                next.skippedArtists = bump(next.skippedArtists, artist);
                next.updatedAt = getServerNow();
                return next;
            };
            try {
                if (db) {
                    const tx = await runTransaction(ref(db, ROOM_ROOT + "/autoDjShuffleState/" + lang), update);
                    if (tx.committed && tx.snapshot?.exists()) saveAutoDjShuffleState(lang, tx.snapshot.val());
                } else saveAutoDjShuffleState(lang, update(readAutoDjShuffleState(lang)));
            } catch (error) {
                saveAutoDjShuffleState(lang, update(readAutoDjShuffleState(lang)));
                console.warn("[TermQ] Auto-DJ quick-skip preference update failed:", error);
            }
        }

        async function refreshAutoDjShuffleBagsForPool(pool) {
            const byLanguage = new Map();
            for (const item of pool || []) { const lang = detectTrackProfile(item.title, item.channel, item.description, item.tags).lang; if (!byLanguage.has(lang)) byLanguage.set(lang, []); byLanguage.get(lang).push(item); }
            for (const [lang, items] of byLanguage) {
                const ids = [...new Set(items.map(item => item.videoId))];
                if (db) {
                    try {
                        const tx = await runTransaction(ref(db, ROOM_ROOT + "/autoDjShuffleState/" + lang), current => normalizeAutoDjShuffleState(current, ids, new Map(items.map(item=>[String(item.videoId),item])), [...(state.history||[]).slice(-AUTODJ_NO_REPEAT_WINDOW).map(x=>x?.videoId).filter(Boolean),...sessionPlayedIds.slice(-AUTODJ_NO_REPEAT_WINDOW)]));
                        if (tx.committed && tx.snapshot && tx.snapshot.exists()) saveAutoDjShuffleState(lang, tx.snapshot.val());
                    } catch (error) { console.warn("[TermQ] Shuffle bag refresh failed:", lang, error); }
                } else saveAutoDjShuffleState(lang, normalizeAutoDjShuffleState(readAutoDjShuffleState(lang), ids, new Map(items.map(item=>[String(item.videoId),item])), [...(state.history||[]).slice(-AUTODJ_NO_REPEAT_WINDOW).map(x=>x?.videoId).filter(Boolean),...sessionPlayedIds.slice(-AUTODJ_NO_REPEAT_WINDOW)]));
            }
        }

        async function reserveAutoDjShufflePick(pool, lang, preferredGenre, recentIds, context = {}) {
            const uniquePool = [...new Map(pool.filter((item) => item && item.videoId)
                .map((item) => [String(item.videoId), item])).values()];
            if (db) {
                try {
                    let selectedId = "";
                    const tx = await runTransaction(ref(db, ROOM_ROOT + "/autoDjShuffleState/" + lang), (current) => {
                        const result = chooseAutoDjFromShuffleState(current, uniquePool, preferredGenre, recentIds, context);
                        if (!result.item) return;
                        selectedId = result.item.videoId;
                        return result.state;
                    });
                    if (tx.committed && tx.snapshot && tx.snapshot.exists()) {
                        const saved = tx.snapshot.val();
                        saveAutoDjShuffleState(lang, saved);
                        const reservedId = saved.lastVideoId || selectedId;
                        return uniquePool.find((item) => item.videoId === reservedId) || null;
                    }
                } catch (error) {
                    console.warn("[TermQ] Shared Auto-DJ shuffle reservation failed; using local bag:", error);
                }
            }
            const result = chooseAutoDjFromShuffleState(readAutoDjShuffleState(lang), uniquePool, preferredGenre, recentIds, context);
            if (result.item) {
                saveAutoDjShuffleState(lang, result.state);
                return result.item;
            }
            return null;
        }

        // Keep the language locked and exhaust its shared shuffle bag before repeating.
        async function pickAutoDjTrack(finishedTrack) {
            const popularPool = await Promise.race([
                loadPopularAutoDjSongPool(),
                new Promise(resolve => setTimeout(() => resolve([]), 7000))
            ]);
            const enrichedFinishedTrack = (popularPool || []).find(item =>
                String(item?.videoId || "") === String(finishedTrack?.videoId || "")
            ) || finishedTrack;
            const profile = detectTrackProfile(
                enrichedFinishedTrack.title || finishedTrack.title,
                enrichedFinishedTrack.channel || finishedTrack.channel,
                enrichedFinishedTrack.description || finishedTrack.description || "",
                Array.isArray(enrichedFinishedTrack.tags) && enrichedFinishedTrack.tags.length
                    ? enrichedFinishedTrack.tags : (finishedTrack.tags || [])
            );
            // ใช้ภาษาที่บันทึกมากับเพลงก่อนหน้าเป็นหลัก แล้วค่อยตรวจจากชื่อ/ศิลปิน
            const lockedLanguage = finishedTrack.lang === "th" || finishedTrack.lang === "intl"
                ? finishedTrack.lang : detectAutoDjLanguage(enrichedFinishedTrack);
            const recent = (state.history || []).slice(-AUTODJ_NO_REPEAT_WINDOW)
                .map(item => item && item.videoId).filter(Boolean);
            if (finishedTrack.videoId && !recent.includes(finishedTrack.videoId)) recent.push(finishedTrack.videoId);
            const recentIds = new Set([
                ...recent.slice(-AUTODJ_NO_REPEAT_WINDOW),
                ...sessionPlayedIds.slice(-AUTODJ_NO_REPEAT_WINDOW),
                ...(finishedTrack.videoId ? [String(finishedTrack.videoId)] : [])
            ]);
            const languagePool = filterAutoDjExcludedSongs(popularPool)
                .filter(item => isUserQueuedAutoDjTrack(item) || item?.playlistImported === true || isAllowedAutoDjTrack(item))
                .filter(item => (item.lang === "th" || item.lang === "intl"
                    ? item.lang : detectAutoDjLanguage(item)) === lockedLanguage);
            return reserveAutoDjShufflePick(languagePool, lockedLanguage, profile.genre, recentIds, { mood: profile.mood });
        }
        function recordTrackHistory(track, knownDurationSec, { completed = false, quickSkipped = false, countPlay = true } = {}) {
            if (!track || !track.videoId) return;
            if (!sessionPlayedIds.includes(track.videoId)) {
                sessionPlayedIds.push(track.videoId);
                if (sessionPlayedIds.length > 600) sessionPlayedIds.shift();
            }
            if (track.isAutoDj) {
                try {
                    const raw = safeGetStorage(AUTODJ_PLAYED_LOCAL_KEY);
                    const savedIds = raw ? JSON.parse(raw) : [];
                    const played = Array.isArray(savedIds) ? savedIds.filter(Boolean) : [];
                    if (!played.includes(track.videoId)) played.push(track.videoId);
                    safeSetStorage(AUTODJ_PLAYED_LOCAL_KEY, JSON.stringify(played.slice(-1200)));
                } catch { }
            }
            if (!db) return;
            const profile = detectTrackProfile(track.title, track.channel, track.description, track.tags);
            const existing = state.history.find((h) => h.videoId === track.videoId);
            const dur = typeof knownDurationSec === "number" && knownDurationSec > 0
                ? Math.round(knownDurationSec)
                : (typeof track.durationSec === "number" && track.durationSec > 0
                    ? Math.round(track.durationSec)
                    : (existing && typeof existing.durationSec === "number" ? existing.durationSec : null));

            const data = {
                videoId: track.videoId,
                title: track.title,
                channel: track.channel || "YouTube",
                lang: profile.lang,
                genre: profile.genre,
                lastPlayedAt: getServerNow()
            };
            if (dur !== null) data.durationSec = dur;
            runTransaction(ref(db, `${ROOM_ROOT}/history/${track.videoId}`), current => ({ ...(current || {}), ...data, playCount: Number(current?.playCount || 0) + (countPlay && !completed && !quickSkipped ? 1 : 0), completeCount: Number(current?.completeCount || 0) + (completed ? 1 : 0), skipCount: Number(current?.skipCount || 0) + (quickSkipped ? 1 : 0) })).catch(() => { });
        }

        // Quota & Cooldown
        async function pauseRoomForNoListeners() {
            if (hasOtherActiveRoomClients(45000)) return;
            if (!db || !state.nowPlaying || !state.nowPlaying.isPlaying) return;
            const track = state.nowPlaying;
            const position = ytPlayer && ytPlayerReady && typeof ytPlayer.getCurrentTime === "function"
                ? Math.max(0, (Number(ytPlayer.getCurrentTime()) || 0) - getSharedAudioLatencySec())
                : getRoomTimelineSec(track);
            const now = getServerNow();
            try {
                await runTransaction(ref(db, ROOM_ROOT + "/nowPlaying"), (cur) => {
                    if (!cur || cur.instanceId !== track.instanceId || !cur.isPlaying) return;
                    return { ...cur, isPlaying: false, basePosition: position, updatedAt: now, pausedAt: now, pausedReason: "no-listeners" };
                });
            } catch (err) { console.warn("[TermQ] Pause for empty room failed:", err); }
        }

        let lastCheckpointAt = 0;
        function savePlaybackCheckpointIfPlaying(force = false) {
            const track = state.nowPlaying;
            if (!db || !track || (!force && (!track.isPlaying || onlinePresenceCount <= 0))) return;
            if (!ytPlayer || !ytPlayerReady || typeof ytPlayer.getCurrentTime !== "function") return;
            let playerState = -1;
            try { playerState = ytPlayer.getPlayerState(); } catch { }
            if (!force && playerState !== window.YT.PlayerState.PLAYING) return;
            const playbackOwnerId = track.playbackOwnerId || track.addedById || "";
            const checkpointWriterId = playbackOwnerId && onlinePresenceClientIds.has(playbackOwnerId)
                ? playbackOwnerId
                : [...onlinePresenceClientIds].sort()[0];
            if (!checkpointWriterId || checkpointWriterId !== termqClientId) return;
            const nowPerf = performance.now();
            if (!force && nowPerf - lastCheckpointAt < 15000) return;
            lastCheckpointAt = nowPerf;
            const rawPosition = Number(ytPlayer.getCurrentTime());
            if (!Number.isFinite(rawPosition) || rawPosition < 0) return;
            const pos = Math.max(0, rawPosition - getSharedAudioLatencySec());
            const nowServer = getServerNow();
            const instanceId = track.instanceId;
            runTransaction(ref(db, ROOM_ROOT + "/playbackCheckpoint"), (cur) => {
                if (!force && cur && cur.instanceId === instanceId && nowServer - Number(cur.updatedAt || 0) < 15000) return;
                return { instanceId, position: pos, updatedAt: nowServer };
            }).catch(() => { });
        }

        let resumeRoomForListenerInProgress = false;
        async function resumeRoomForListener() {
            if (!presenceInitialized || !serverClockReady) return;
            const track = state.nowPlaying;
            if (!db || !track || resumeRoomForListenerInProgress) return;
            const now = getServerNow();
            const isPausedForEmpty = track.pausedReason === "no-listeners";
            if (!isPausedForEmpty && (onlinePresenceCount > 1 || hasOtherActiveRoomClients(45000))) return;
            const lastSeenAt = Number(track.lastActiveAt || track.updatedAt || 0);
            const wasAbandoned = Boolean(track.isPlaying && lastSeenAt > 0 && (now - lastSeenAt) > 35000);
            if (!isPausedForEmpty && !wasAbandoned) return;

            resumeRoomForListenerInProgress = true;
            try {
                // Android may be killed without pagehide. Restore the last durable position
                // instead of extrapolating an abandoned timeline beyond the song duration.
                let checkpoint = null;
                try {
                    const checkpointSnap = await get(ref(db, ROOM_ROOT + "/playbackCheckpoint"));
                    checkpoint = checkpointSnap.exists() ? checkpointSnap.val() : null;
                } catch (checkpointError) {
                    console.warn("[TermQ] Playback checkpoint read failed:", checkpointError);
                }

                await runTransaction(ref(db, ROOM_ROOT + "/nowPlaying"), (cur) => {
                    if (!cur || cur.instanceId !== track.instanceId) return;
                    const curPausedEmpty = cur.pausedReason === "no-listeners";
                    if (!curPausedEmpty && (onlinePresenceCount > 1 || hasOtherActiveRoomClients(45000))) return;
                    const curLastAt = Number(cur.lastActiveAt || cur.updatedAt || 0);
                    const curAbandoned = Boolean(cur.isPlaying && curLastAt > 0 && (now - curLastAt) > 35000);
                    if (!curPausedEmpty && !curAbandoned) return;
                    const curBase = Math.max(0, Number(cur.basePosition || 0));
                    const curRef = Number(cur.updatedAt || cur.startedAt || now);
                    const calculatedPosition = cur.isPlaying && now >= curRef
                        ? curBase + Math.max(0, (now - curRef) / 1000)
                        : curBase;
                    const trulyEmpty = curPausedEmpty
                        || (onlinePresenceCount === 1 && previousPresenceCount === 0 && (now - curLastAt) > 45000);
                    const checkpointPosition = checkpoint && checkpoint.instanceId === cur.instanceId
                        ? Number(checkpoint.position) : NaN;
                    const duration = getKnownTrackDurationSec(cur) || Number(cur.durationSec || 0);
                    const hasValidCheckpoint = Number.isFinite(checkpointPosition)
                        && checkpointPosition >= 0 && (!duration || checkpointPosition <= duration + 2);
                    const safeRestorePos = hasValidCheckpoint
                        ? checkpointPosition
                        : Math.max(0, Number(cur.lastActivePos ?? cur.basePosition ?? 0));
                    let resumePos;
                    if (curAbandoned && trulyEmpty) {
                        // Never extrapolate a room timeline while every client was away.
                        resumePos = duration > 10
                            ? (safeRestorePos >= duration - 4 ? 0 : Math.max(0, Math.min(safeRestorePos, duration - 3)))
                            : safeRestorePos;
                        if (duration > 10 && calculatedPosition >= duration) {
                            resumePos = safeRestorePos < duration - 4 ? safeRestorePos : 0;
                        }
                    } else {
                        resumePos = curPausedEmpty ? curBase : calculatedPosition;
                    }
                    if (duration > 10 && resumePos >= duration - 2) {
                        resumePos = Math.max(0, Math.min(safeRestorePos, duration - 5));
                        if (resumePos >= duration - 2) resumePos = 0;
                    }
                    return {
                        ...cur,
                        isPlaying: true,
                        basePosition: resumePos,
                        lastActivePos: resumePos,
                        lastActiveAt: now,
                        ...(duration > 10 ? { durationSec: Math.round(duration) } : {}),
                        updatedAt: now,
                        pausedAt: null,
                        pausedReason: null,
                        startedAt: cur.startedAt || now
                    };
                });
            } catch (err) {
                console.warn("[TermQ] Resume after listener returned failed:", err);
            } finally {
                resumeRoomForListenerInProgress = false;
            }
        }

        let latestPresenceMap = {};
        let presenceSweepIntervalId = null;

        function hasOtherActiveRoomClients(windowMs = 45000) {
            const now = getServerNow();
            const myBaseId = String(termqClientId || "").replace(/_[^_]+_[^_]+$/, "");
            for (const [key, presence] of Object.entries(latestPresenceMap || {})) {
                if (key === termqPresenceId) continue;
                const lastSeen = Number(presence?.lastSeen || 0);
                if (lastSeen > 0 && now - lastSeen <= windowMs) {
                    const otherBaseId = String(presence?.clientId || key).replace(/_[^_]+_[^_]+$/, "");
                    if (!myBaseId || otherBaseId !== myBaseId) return true;
                }
            }
            return false;
        }

        function recomputeRoomPresenceState({ allowStateTransitions = false } = {}) {
            const now = getServerNow();
            let activeCount = 0;
            const previousCount = onlinePresenceCount;
            previousPresenceCount = previousCount;
            onlinePresenceClientIds.clear();
            Object.values(latestPresenceMap || {}).forEach((presence) => {
                const lastSeen = Number(presence?.lastSeen || 0);
                if (lastSeen > 0 && now - lastSeen <= 30000) {
                    activeCount++;
                    if (presence?.clientId) {
                        onlinePresenceClientIds.add(String(presence.clientId).replace(/_[^_]+_[^_]+$/, ""));
                    }
                }
            });
            onlinePresenceCount = activeCount;
            presenceInitialized = true;
            evaluateSkipVotes();
            updateSkipVoteButtonUI();
            if (allowStateTransitions) {
                if (activeCount >= 1) {
                    resumeRoomForListener();
                } else if (previousCount > 0) {
                    pauseRoomForNoListeners();
                }
            }
        }

        async function leaveCurrentRoomPresence() {
            if (presenceHeartbeatId !== null) {
                clearInterval(presenceHeartbeatId);
                presenceHeartbeatId = null;
            }
            if (!db) return;
            const voterId = String(termqClientId || "").replace(/_[^_]+_[^_]+$/, "");
            await Promise.allSettled([
                remove(ref(db, `${ROOM_ROOT}/presence/${termqPresenceId}`)),
                voterId ? remove(ref(db, `${ROOM_ROOT}/skipVotes/voters/${voterId}`)) : Promise.resolve()
            ]);
        }

        async function registerRoomPresence() {
            if (!db) return;
            const ownRef = ref(db, `${ROOM_ROOT}/presence/${termqPresenceId}`);
            try {
                await onDisconnect(ownRef).remove();
                const writePresence = () => {
                    savePlaybackCheckpointIfPlaying();
                    return set(ownRef, {
                        clientId: termqPresenceId, userName: state.currentUser || "ผู้เข้าชม", avatar: state.userAvatar || "", lastSeen: serverTimestamp()
                    });
                };
                await writePresence();
                calibratePreciseServerClock().catch(() => {});
                if (presenceHeartbeatId !== null) clearInterval(presenceHeartbeatId);
                presenceHeartbeatId = setInterval(() => {
                    if (db) writePresence().catch((err) => console.warn("[TermQ] Presence heartbeat failed:", err));
                }, 10000);
                if (presenceSweepIntervalId !== null) clearInterval(presenceSweepIntervalId);
                presenceSweepIntervalId = setInterval(() => {
                    if (!document.hidden && presenceInitialized) recomputeRoomPresenceState({ allowStateTransitions: false });
                }, 10000);
                if (presenceUnsubscribe) presenceUnsubscribe();
                presenceUnsubscribe = onValue(ref(db, ROOM_ROOT + "/presence"), (snap) => {
                    latestPresenceMap = snap.val() || {};
                    recomputeRoomPresenceState({ allowStateTransitions: true });
                }, handleFirebaseListenerError(ROOM_ROOT + "/presence"));
            } catch (err) { console.warn("[TermQ] Presence registration failed:", err); }
        }

        async function markCurrentTrackStarted() {
            if (!db || !state.nowPlaying) return;
            const instanceId = state.nowPlaying.instanceId;
            try {
                await runTransaction(ref(db, ROOM_ROOT + "/nowPlaying"), (cur) => {
                    if (!cur || cur.instanceId !== instanceId || cur.playStartedAt) return;
                    return { ...cur, playStartedAt: getServerNow(), pausedAt: null, pausedReason: null };
                });
            } catch (err) { console.warn("[TermQ] Track start marker failed:", err); }
        }

        function startPlaybackWatchdog() {
            if (playbackWatchdogId !== null) clearInterval(playbackWatchdogId);
            playbackWatchdogId = setInterval(() => {
                const track = state.nowPlaying;
                if (!db || !presenceInitialized || onlinePresenceCount <= 0 || !track || track.pausedReason === "no-listeners") return;
                // Never skip a queued/autoplay-blocked/paused track. Only a real PLAYING
                // IFrame player reaching the end may trigger this missed-ENDED fallback.
                if (!track.isPlaying || !ytPlayer || !ytPlayerReady
                    || typeof ytPlayer.getPlayerState !== "function"
                    || typeof ytPlayer.getDuration !== "function"
                    || typeof ytPlayer.getCurrentTime !== "function") return;
                const duration = getKnownTrackDurationSec(track) || Number(ytPlayer.getDuration());
                const roomPosition = getRoomTimelineSec(track);
                if (duration > 10 && roomPosition >= duration + 2.5) {
                    recoverOverrunTrackTimeline(track, roomPosition, duration);
                    return;
                }
                let playerState = -1;
                try { playerState = ytPlayer.getPlayerState(); } catch { return; }
                if (playerState !== window.YT.PlayerState.PLAYING) return;
                const position = Number(ytPlayer.getCurrentTime());
                if (Number.isFinite(duration) && duration > 0 && Number.isFinite(position)
                    && position >= duration - 1.5) advanceTrack(track.instanceId, { naturalEnd: true });
            }, 5000);
        }

        function evaluateQueueTriggeredCooldowns() {
            if (!db || !state.queue.length) return;
            const queuedOwnerKeys = new Set(state.queue.map(item => safeUserKey(item.addedById || item.addedBy || "")));
            for (const [userKey, record] of Object.entries(state.users || {})) {
                if (!record || Number(record.usedInCycle || 0) < MAX_QUOTA || Number(record.playedInCycle || 0) < MAX_QUOTA
                    || (record.cooldownUntil && getServerNow() < Number(record.cooldownUntil))) continue;
                if (![...queuedOwnerKeys].some(key => key !== userKey)) continue;
                runTransaction(ref(db, `${ROOM_ROOT}/users/${userKey}`), cur => {
                    if (!cur) return;
                    if (cur.cooldownUntil && getServerNow() >= Number(cur.cooldownUntil)) return { ...cur, usedInCycle: 0, playedInCycle: 0, cooldownUntil: null };
                    if (Number(cur.usedInCycle || 0) < MAX_QUOTA || Number(cur.playedInCycle || 0) < MAX_QUOTA
                        || (cur.cooldownUntil && getServerNow() < Number(cur.cooldownUntil))) return;
                    return { ...cur, cooldownUntil: getServerNow() + COOLDOWN_MS };
                }).catch(err => console.warn("[TermQ] Queue-triggered cooldown failed:", err));
            }
        }

        function getMyUserKey() { return safeUserKey(termqClientId); }

        function getMyRecord() {
            if (!state.currentUser) return null;
            const key = getMyUserKey();
            const rec = state.users[key] || state.users[safeUserKey(state.currentUser)] || { usedInCycle: 0, playedInCycle: 0, cooldownUntil: null };
            if (rec.cooldownUntil && getServerNow() >= rec.cooldownUntil) {
                if (db) set(ref(db, `${ROOM_ROOT}/users/${key}`), { usedInCycle: 0, playedInCycle: 0, cooldownUntil: null });
                return { usedInCycle: 0, playedInCycle: 0, cooldownUntil: null };
            }
            return rec;
        }

        function ensureCooldownTimer(active) {
            if (active && cooldownTimerId === null) {
                cooldownTimerId = setInterval(() => {
                    if (!document.hidden) updateStatusUI();
                }, 1000);
            } else if (!active && cooldownTimerId !== null) {
                clearInterval(cooldownTimerId);
                cooldownTimerId = null;
            }
        }

        function getUserQuotaLimit(userId = termqClientId) {
            const userKey = safeUserKey(userId);
            const anotherPersonQueued = state.queue.some(item => safeUserKey(item.addedById || item.addedBy || "") !== userKey);
            return anotherPersonQueued ? MAX_QUOTA : ABSOLUTE_MAX_QUOTA;
        }

        function canUserAddSong() {
            if (!db) return { ok: false, reason: "ยังเริ่มต้น Firebase ไม่สำเร็จ" + (firebaseInitError ? ": " + firebaseInitError : " กรุณารีเฟรชหน้าเว็บ") };
            if (!state.currentUser) return { ok: false, reason: "กรุณาใส่ชื่อเล่นก่อนเพิ่มเพลง" };
            const rec = getMyRecord() || { usedInCycle: 0, cooldownUntil: null };
            if (rec.cooldownUntil && getServerNow() < rec.cooldownUntil) {
                const rem = Math.ceil((rec.cooldownUntil - getServerNow()) / 1000);
                return { ok: false, reason: `ครบโควตา ${MAX_QUOTA} เพลงแล้ว คูลดาวน์อีก ${formatTime(rem)} นาที` };
            }
            const quotaLimit = getUserQuotaLimit();
            if (Number(rec.usedInCycle || 0) >= quotaLimit) {
                return { ok: false, reason: quotaLimit > MAX_QUOTA
                    ? `คุณใช้โควตาสูงสุด ${ABSOLUTE_MAX_QUOTA} เพลงแล้ว`
                    : `คุณเพิ่มครบ ${MAX_QUOTA} เพลงแล้ว รอให้คิวไม่มีเพลงจากคนอื่นจึงจะใช้โควตาสำรองได้` };
            }
            return { ok: true, reason: "" };
        }

        function makeInstanceId() {
            return "t_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
        }

        async function enqueueTrack(trackInfo, { fromSearchSelection = false } = {}) {
            // ใช้การกดเพิ่มเพลงเป็น user gesture เพื่อเตรียมสิทธิ์เล่นเสียงไว้ล่วงหน้า
            // เมื่อเพลงในคิวขึ้นมา จะสั่งเล่นผ่าน YouTube player เดิมโดยไม่ต้องกด Play ซ้ำ
            audioUnlocked = true;
            clearTimeout(unmuteCheckTimer);
            const tapOverlay = document.getElementById("tap-unmute-overlay");
            if (tapOverlay) tapOverlay.hidden = true;
            if (ytPlayer && ytPlayerReady) {
                try {
                    applyVolumeToPlayer();
                    if (state.nowPlaying && state.nowPlaying.isPlaying) ytPlayer.playVideo();
                } catch { }
            }

            const check = canUserAddSong();
            if (!check.ok) {
                showKbToast("⚠️ " + check.reason);
                return false;
            }
            if (!trackInfo || !trackInfo.videoId) {
                showKbToast("⚠️ ไม่พบข้อมูลเพลง กรุณาลองใหม่");
                return false;
            }
            if (isTrackAlreadyInRoom(trackInfo.videoId)) {
                showKbToast("ℹ️ เพลงนี้อยู่ในคิวหรือกำลังเล่นอยู่แล้ว");
                refreshSearchQuotaControls();
                return false;
            }

            const userKey = getMyUserKey();
            const userRef = ref(db, `${ROOM_ROOT}/users/${userKey}`);
            const legacyUserRecord = state.users[safeUserKey(state.currentUser)] || null;
            let quotaReserved = false;
            try {
                const quotaLimit = getUserQuotaLimit();
                const txResult = await runTransaction(userRef, (cur) => {
                    const data = cur || (legacyUserRecord ? { ...legacyUserRecord } : { usedInCycle: 0, playedInCycle: 0, cooldownUntil: null });
                    if (data.cooldownUntil && getServerNow() >= data.cooldownUntil) {
                        data.usedInCycle = 0; data.playedInCycle = 0; data.cooldownUntil = null;
                    }
                    if (data.cooldownUntil && getServerNow() < data.cooldownUntil) return;
                    if (Number(data.usedInCycle || 0) >= quotaLimit) return;
                    data.usedInCycle = (data.usedInCycle || 0) + 1;
                    data.displayName = state.currentUser;
                    return data;
                });
                if (!txResult.committed) {
                    showKbToast("⚠️ โควตาเพลงของคุณเต็มแล้ว");
                    return false;
                }
                quotaReserved = true;
                if (txResult.snapshot && txResult.snapshot.exists()) {
                    state.users[userKey] = txResult.snapshot.val();
                    updateStatusUI();
                }

                const now = getServerNow();
                const payload = {
                    videoId: trackInfo.videoId,
                    title: trackInfo.title,
                    channel: trackInfo.channel || "YouTube",
                    addedBy: state.currentUser,
                    addedById: termqClientId,
                    addedByAvatar: state.userAvatar || "",
                    addedAt: now,
                    startedAt: now + 900,
                    playStartedAt: null,
                    isAutoDj: false
                };

                const isFirst = !state.nowPlaying;
                if (isFirst) {
                    
                    const firstPayload = {
                        ...payload,
                        instanceId: makeInstanceId(),
                        isCentralClock: true,
                        playbackOwnerId: termqClientId,
                        isPlaying: true,
                        basePosition: 0,
                        startedAt: now + 900,
                        updatedAt: now + 900
                    };
                    const loading = document.getElementById("player-transition-loading");
                    
                    preloadLyricsForTrack(firstPayload).then(result => applyPreloadedLyricsToCurrentTrack(firstPayload, result))
                        .catch(error => console.warn("[TermQ] Background lyrics preload failed:", error));
                    await set(ref(db, ROOM_ROOT + "/nowPlaying"), firstPayload);
                    // อัปเดตอุปกรณ์ผู้เพิ่มทันที ไม่ต้องรอรอบ listener ถัดไป
                    state.nowPlaying = firstPayload;
                    renderNowPlaying(false);
                    syncYouTubePlayer(false);
                } else {
                    const newRef = push(ref(db, ROOM_ROOT + "/queue"));
                    await set(newRef, payload);
                }

                recordTrackHistory(payload, trackInfo.durationSec);
                if (fromSearchSelection) {
                    // Add only the exact search result the user queued to the shared Auto-DJ pool.
                    absorbUserQueuedTrackIntoAutoDjPool(trackInfo)
                        .catch(error => console.warn("[TermQ] Queued-track discovery failed:", error));
                }
                consecutiveOverlengthSkips = 0;
                updateStatusUI();
                showKbToast(`🎵 เพิ่ม "${String(trackInfo.title || "เพลง").slice(0, 28)}" เข้าคิวแล้ว`);
                return true;
            } catch (err) {
                if (quotaReserved) {
                    try {
                        const rollback = await runTransaction(userRef, (cur) => {
                            if (!cur) return cur;
                            cur.usedInCycle = Math.max(0, (cur.usedInCycle || 0) - 1);
                            return cur;
                        });
                        if (rollback.snapshot && rollback.snapshot.exists()) {
                            state.users[userKey] = rollback.snapshot.val();
                        }
                    } catch { }
                }
                updateStatusUI();
                showKbToast("⚠️ เพิ่มเพลงไม่สำเร็จ กรุณาลองอีกครั้ง");
                console.error("TermQ enqueueTrack:", err);
                return false;
            }
        }

        function scheduleAutoDjRetry(finishedTrack) {
            if (!finishedTrack || autoDjRetryAttempts >= 5 || autoDjRetryTimer !== null) return;
            autoDjRetryAttempts++;
            const attempt = autoDjRetryAttempts;
            autoDjRetryTimer = setTimeout(async () => {
                autoDjRetryTimer = null;
                if (!db || (presenceInitialized && onlinePresenceCount <= 0)) return;
                try {
                    const candidate = await pickAutoDjTrack(finishedTrack);
                    if (!candidate) {
                        scheduleAutoDjRetry(finishedTrack);
                        return;
                    }
                    const payload = {
                        instanceId: makeInstanceId(),
                        videoId: candidate.videoId,
                        title: candidate.title,
                        channel: candidate.channel || "YouTube",
                        lang: detectTrackProfile(candidate.title, candidate.channel, candidate.description, candidate.tags).lang,
                        addedBy: "Auto-DJ",
                        isAutoDj: true,
                        isCentralClock: true,
                        playbackOwnerId: finishedTrack.playbackOwnerId || finishedTrack.addedById || "",
                        isPlaying: true,
                        basePosition: 0,
                        startedAt: getServerNow() + 900,
                        playStartedAt: null,
                        updatedAt: getServerNow() + 900
                    };
                    const tx = await runTransaction(ref(db, ROOM_ROOT + "/nowPlaying"), (cur) => {
                        if (cur !== null) return;
                        return payload;
                    });
                    if (tx.committed) {
                        recordTrackHistory(payload, null);
                        autoDjRetryAttempts = 0;
                        if (autoDjRetryTimer !== null) clearTimeout(autoDjRetryTimer);
                        autoDjRetryTimer = null;
                    } else {
                        // Someone may have added or started another song while Auto-DJ searched.
                        autoDjRetryAttempts = 0;
                    }
                } catch (err) {
                    console.warn("[TermQ] Auto-DJ retry failed:", err);
                    scheduleAutoDjRetry(finishedTrack);
                }
            }, Math.min(12000, 2500 * attempt));
        }

        let roomSkipVotes = null;
        function getSkipVoteSummary(track = state.nowPlaying) {
            const activeUsers=Math.max(1,onlinePresenceClientIds.size||onlinePresenceCount||1),required=Math.floor(activeUsers/2)+1;
            const data=roomSkipVotes&&roomSkipVotes.instanceId===track?.instanceId?roomSkipVotes:{},voters=data.voters||{};
            const validVoterIds=Object.keys(voters).filter(id=>voters[id]&&onlinePresenceClientIds.has(id));
            const myId=String(termqClientId||'').replace(/_[^_]+_[^_]+$/,'');
            return {activeUsers,required,count:validVoterIds.length,validVoterIds,voted:validVoterIds.includes(myId),isOwner:Boolean(track&&isCurrentTrackController(track))};
        }
        async function toggleSkipVote(track = state.nowPlaying) {
            if(!db||!track||!state.nowPlaying||track.instanceId!==state.nowPlaying.instanceId)return;
            const summary=getSkipVoteSummary(track);
            if(summary.isOwner||summary.required<=1){showKbToast('⏭ กำลังข้ามเพลง...');return advanceTrack(track.instanceId);}
            const voterId=String(termqClientId||'').replace(/_[^_]+_[^_]+$/,'');if(!voterId)return;
            const voterRef=ref(db,ROOM_ROOT + '/skipVotes/voters/'+voterId);
            try{
                await runTransaction(ref(db,ROOM_ROOT + '/skipVotes'),current=>{const next=current&&current.instanceId===track.instanceId?{...current,voters:{...(current.voters||{})}}:{instanceId:track.instanceId,voters:{}};if(next.voters[voterId])delete next.voters[voterId];else next.voters[voterId]=true;return next;});
                const snap=await get(ref(db,ROOM_ROOT + '/skipVotes')),data=snap.val()||{};
                if(data.instanceId===track.instanceId&&data.voters?.[voterId]){onDisconnect(voterRef).remove().catch(()=>{});showKbToast('โหวตข้ามเพลงแล้ว');}else showKbToast('ยกเลิกโหวตแล้ว');
            }catch(error){console.warn('[TermQ] Skip vote failed:',error);showKbToast('ส่งโหวตไม่สำเร็จ');}
            evaluateSkipVotes();updateSkipVoteButtonUI();
        }
        function evaluateSkipVotes(){const track=state.nowPlaying;if(!track||!roomSkipVotes||roomSkipVotes.instanceId!==track.instanceId)return;const summary=getSkipVoteSummary(track);if(summary.count>=summary.required)advanceTrack(track.instanceId,{votePassed:true});}
        function updateSkipVoteButtonUI(){const btn=document.getElementById('owner-skip-btn');if(!btn)return;const summary=getSkipVoteSummary();const showVoteCount=!summary.isOwner&&summary.required>1;btn.classList.toggle('has-vote-count',showVoteCount);btn.classList.toggle('is-voted',summary.voted);let count=btn.querySelector('.skip-vote-count');if(!count){count=document.createElement('span');count.className='skip-vote-count';btn.appendChild(count);}count.hidden=!showVoteCount;count.textContent=summary.count+'/'+summary.required;btn.title=summary.isOwner?'ข้ามเพลง (เจ้าของเพลง)':summary.required<=1?'ข้ามเพลง':'โหวตข้ามเพลง';}
        async function advanceTrack(expectedInstanceId, { naturalEnd = false, votePassed = false } = {}) {
            if (!db || !state.nowPlaying || isAdvancing) return;
            if (!naturalEnd && !votePassed && !isCurrentTrackAdvancer(state.nowPlaying)) return;
            if (presenceInitialized && onlinePresenceCount <= 0) { await pauseRoomForNoListeners(); return; }
            isAdvancing = true;
            const skipBtn = document.getElementById("owner-skip-btn");
            if (skipBtn) skipBtn.disabled = true;
            let finishedForRetry = null;
            let shouldRetryAutoDj = false;
            try {
                const targetId = expectedInstanceId || state.nowPlaying.instanceId;
                const finished = state.nowPlaying;
                finishedForRetry = finished;
                const next = state.queue.length ? state.queue[0] : null;
                const startedAt = getServerNow() + 900;
                let nextPayload = null;
                let autoTrack = null;
                if (next) {
                    preselectedNextTrack = null;
                    nextPayload = {
                        instanceId: makeInstanceId(), videoId: next.videoId, title: next.title,
                        channel: next.channel || "YouTube", addedBy: next.addedBy, addedById: next.addedById || "",
                        isAutoDj: false, isCentralClock: true,
                        playbackOwnerId: finished.playbackOwnerId || finished.addedById || next.addedById || "",
                        isPlaying: true, basePosition: 0, startedAt, updatedAt: startedAt, playStartedAt: null
                    };
                } else {
                    if (preselectedNextTrack?.forInstanceId === finished.instanceId) {
                        autoTrack = preselectedNextTrack.track;
                        preselectedNextTrack = null;
                    } else autoTrack = await pickAutoDjTrack(finished);
                    if (autoTrack) nextPayload = {
                        instanceId: makeInstanceId(), videoId: autoTrack.videoId, title: autoTrack.title,
                        channel: autoTrack.channel || "YouTube", lang: detectTrackProfile(autoTrack.title, autoTrack.channel, autoTrack.description, autoTrack.tags).lang,
                        addedBy: "Auto-DJ", isAutoDj: true, isCentralClock: true,
                        playbackOwnerId: finished.playbackOwnerId || finished.addedById || "",
                        isPlaying: true, basePosition: 0, startedAt, updatedAt: startedAt, playStartedAt: null
                    };
                }
                const tx = await runTransaction(ref(db, ROOM_ROOT + "/nowPlaying"), cur => {
                    if (!cur || cur.instanceId !== targetId) return;
                    return nextPayload || null;
                });
                if (!tx.committed) return;
                await remove(ref(db, ROOM_ROOT + '/skipVotes')).catch(() => {});
                roomSkipVotes = null;
                recordTrackHistory(finished, Number(ytPlayer && ytPlayerReady && ytPlayer.getDuration()) || finished.durationSec, { completed: Boolean(naturalEnd), countPlay: false });
                if ((finished.addedById || finished.addedBy) && !finished.isAutoDj) {
                    const ownerKey = finished.addedById ? safeUserKey(finished.addedById) : safeUserKey(finished.addedBy);
                    const anotherPersonQueued = state.queue.some(item => safeUserKey(item.addedById || item.addedBy || "") !== ownerKey);
                    await runTransaction(ref(db, `${ROOM_ROOT}/users/${ownerKey}`), cur => {
                        const data = cur || { usedInCycle: 1, playedInCycle: 0, cooldownUntil: null };
                        data.playedInCycle = Math.min(MAX_QUOTA, (data.playedInCycle || 0) + 1);
                        if ((data.usedInCycle || 0) >= MAX_QUOTA && data.playedInCycle >= MAX_QUOTA
                            && anotherPersonQueued && !(data.cooldownUntil && getServerNow() < Number(data.cooldownUntil))) {
                            data.cooldownUntil = getServerNow() + COOLDOWN_MS;
                        }
                        return data;
                    });
                }
                if (nextPayload) {
                    prefetchedLyricsKey = String(nextPayload.videoId || "");
                    preloadLyricsForTrack(nextPayload).then(result => applyPreloadedLyricsToCurrentTrack(nextPayload, result))
                        .catch(error => console.warn("[TermQ] Background lyrics preload failed:", error));
                    if (next) {
                        await remove(ref(db, `${ROOM_ROOT}/queue/${next.key}`));
                        recordTrackHistory(nextPayload, next.durationSec);
                    } else recordTrackHistory(nextPayload, null);
                    autoDjRetryAttempts = 0;
                    if (autoDjRetryTimer !== null) clearTimeout(autoDjRetryTimer);
                    autoDjRetryTimer = null;
                } else {
                    shouldRetryAutoDj = true;
                    showKbToast("กำลังลองสุ่มเพลงใหม่อีกครั้ง...");
                }
                if (shouldRetryAutoDj) scheduleAutoDjRetry(finished);
            } catch (err) {
                console.error("[TermQ] Advance track failed:", err);
                showKbToast("เปลี่ยนเพลงไม่สำเร็จ กำลังลองใหม่...");
                if (finishedForRetry) scheduleAutoDjRetry(finishedForRetry);
            } finally {
                isAdvancing = false;
                const btn = document.getElementById("owner-skip-btn");
                if (btn) btn.disabled = false;
            }
        }

        async function broadcastOwnerPlayback(isPlaying, positionSec) {
            if (!db || !state.nowPlaying || !isCurrentTrackOwner(state.nowPlaying)) return;
            lastOwnerWriteAt = performance.now();
            const now = getServerNow();
            await set(ref(db, ROOM_ROOT + "/nowPlaying"), {
                ...state.nowPlaying,
                isPlaying: Boolean(isPlaying),
                basePosition: isPlaying
                    ? Math.max(0, getRoomTimelineSec(state.nowPlaying))
                    : Math.max(0, Number(positionSec || 0) - getSharedAudioLatencySec()),
                playStartedAt: isPlaying ? (state.nowPlaying.playStartedAt || now) : (state.nowPlaying.playStartedAt || null),
                pausedAt: isPlaying ? null : now,
                pausedReason: isPlaying ? null : "manual",
                updatedAt: now
            });
        }

        // Battery-Friendly Adaptive Precision Sync Engine
        function updateSyncIndicator(absDriftSec) {
            const track = state.nowPlaying;
            const playerState = ytPlayer && ytPlayerReady && typeof ytPlayer.getPlayerState === "function"
                ? ytPlayer.getPlayerState() : -1;
            let mode = "checking";
            let label = "กำลังตรวจสอบ";
            let detail = "กำลังรอข้อมูลเวลาและสถานะจากเครื่องเล่น";

            if (!track) {
                mode = "offline"; label = "ไม่มีเพลง"; detail = "ยังไม่มีเพลงที่กำลังเล่น";
            } else if (!ytPlayer || !ytPlayerReady || !Number.isFinite(absDriftSec)) {
                mode = "checking"; label = "กำลังเชื่อมต่อ"; detail = "ยังอ่านตำแหน่งเพลงจากเครื่องเล่นไม่ได้";
            } else if (playerState === window.YT.PlayerState.BUFFERING) {
                mode = "checking"; label = "กำลังโหลด"; detail = "เครื่องเล่นกำลัง buffer จึงยังยืนยันความตรงไม่ได้";
            } else if (!track.isPlaying || playerState === window.YT.PlayerState.PAUSED) {
                mode = "paused"; label = "หยุดชั่วคราว"; detail = "เพลงหยุดอยู่ ตรวจตำแหน่งเทียบกับเวลาห้องแล้ว";
            } else if (playerState !== window.YT.PlayerState.PLAYING) {
                mode = "checking"; label = "กำลังตรวจสอบ"; detail = "เครื่องเล่นยังไม่อยู่ในสถานะเล่น";
            } else if (absDriftSec > SYNC_HARD_SEEK_SEC) {
                mode = "drifting"; label = "ไม่ตรง"; detail = `คลาดประมาณ ${absDriftSec.toFixed(2)} วิ กำลังรอรอบแก้ไข`;
            } else if (absDriftSec > SYNC_DEADBAND_SEC) {
                mode = "nudging"; label = "คลาดเล็กน้อย"; detail = `คลาดประมาณ ${absDriftSec.toFixed(2)} วิ`;
            } else {
                mode = "ok"; label = "ตรงกัน"; detail = `คลาดประมาณ ${absDriftSec.toFixed(2)} วิ (เกณฑ์ ${SYNC_DEADBAND_SEC.toFixed(2)} วิ)`;
            }

            if (mode !== lastSyncDotMode) {
                lastSyncDotMode = mode;
                const syncDot = document.getElementById("sync-dot");
                if (syncDot) {
                    syncDot.classList.toggle("drifting", mode === "drifting");
                    syncDot.classList.toggle("nudging", mode === "nudging");
                    syncDot.classList.toggle("checking", mode === "checking");
                    syncDot.classList.toggle("paused", mode === "paused");
                    syncDot.classList.toggle("offline", mode === "offline");
                }
            }
            const statusEl = document.getElementById("sync-status");
            if (statusEl && statusEl.textContent !== label) statusEl.textContent = label;
            const syncBtn = document.getElementById("manual-sync-btn");
            if (syncBtn) {
                if (syncBtn.title !== detail) syncBtn.title = detail;
                syncBtn.setAttribute("aria-label", label + ": " + detail);
            }
        }

        function scheduleAdaptiveSeekLearning() {
            if (!pendingSeekCheck || adaptiveSeekCheckTimer !== null) return;
            const pending = pendingSeekCheck;
            let bufferingRetryCount = 0;
            const scheduleCheck = delay => {
                adaptiveSeekCheckTimer = setTimeout(() => {
                    adaptiveSeekCheckTimer = null;
                    if (pendingSeekCheck !== pending) return;
                    const track = state.nowPlaying;
                    if (!track || track.instanceId !== pending.instanceId || !ytPlayer || !ytPlayerReady) {
                        pendingSeekCheck = null;
                        return;
                    }
                    const playerState = typeof ytPlayer.getPlayerState === "function" ? ytPlayer.getPlayerState() : -1;
                    if (playerState === window.YT.PlayerState.BUFFERING && bufferingRetryCount < 4) {
                        bufferingRetryCount++;
                        scheduleCheck(250);
                        return;
                    }
                    if (playerState !== window.YT.PlayerState.PLAYING) return;
                    const observedSec = Number(ytPlayer.getCurrentTime());
                    const expectedSec = getTargetPlaybackSec(track);
                    const errorSec = observedSec - expectedSec;
                    if (Number.isFinite(errorSec) && Math.abs(errorSec) <= 2.5) {
                        const minLead = -0.5;
                        const maxLead = isAndroidDevice ? 1.20 : 0.75;
                        const learnedLead = Math.min(maxLead, Math.max(minLead, pending.leadUsedSec - errorSec * 0.32));
                        adaptiveSeekLeadSec = isAndroidDevice
                            ? Math.min(1.20, Math.max(-0.5, adaptiveSeekLeadSec * 0.55 + learnedLead * 0.45))
                            : Math.min(0.75, Math.max(-0.5, adaptiveSeekLeadSec * 0.65 + learnedLead * 0.35));
                    }
                    pendingSeekCheck = null;
                }, delay);
            };
            scheduleCheck(isAndroidDevice ? 650 : 420);
        }

        function performAdaptiveHardSeek(targetSec, compensateLead = true) {
            if (joinPlaybackInProgress || isConvergingSync) return false;
            if (!ytPlayer || !ytPlayerReady) return false;
            const nowPerf = performance.now();
            const track = state.nowPlaying;
            if (IS_IOS_DEVICE && track?.instanceId) {
                if (iosAutoHardSeekTrack !== track.instanceId) { iosAutoHardSeekTrack=track.instanceId;iosAutoHardSeekTimes=[];iosAutoHardSeekBlockedUntil=0; }
                if (nowPerf < iosAutoHardSeekBlockedUntil) return false;
                iosAutoHardSeekTimes=iosAutoHardSeekTimes.filter(t=>nowPerf-t<20000);
                iosAutoHardSeekTimes.push(nowPerf);
                if (iosAutoHardSeekTimes.length >= 2) iosAutoHardSeekBlockedUntil=nowPerf+15000;
            }
            if (pendingSeekCheck && pendingSeekCheck.instanceId === (track && track.instanceId)
                && nowPerf - pendingSeekCheck.issuedAtPerf < 650) return false;
            lastHardSeekAt = nowPerf;
            lockedStreakCount = 0;
            driftSamples = [];
            burstActiveUntil = 0;
            clearTimeout(burstRestoreTimer);
            burstRestoreTimer = null;

            if (typeof ytPlayer.setPlaybackRate === "function") {
                try { ytPlayer.setPlaybackRate(1); } catch { }
            }

            // Forced/manual/foreground recovery seeks must land on the shared clock exactly.
            // Lead compensation is reserved for routine adaptive corrections; applying it to
            // a forced recovery makes the verification readout look permanently out of sync.
            const rawLead = Number(adaptiveSeekLeadSec);
            const lead = compensateLead && track && track.isPlaying
                ? (isAndroidDevice
                    ? Math.min(1.20, Math.max(-0.5, Number.isFinite(rawLead) ? rawLead : 0.22))
                    : Math.min(0.65, Math.max(-0.5, Number.isFinite(rawLead) ? rawLead : 0.18))) : 0;
            const seekPos = Math.max(0, Number(targetSec) + lead);
            const knownDuration = getKnownTrackDurationSec(track);
            if (track?.isPlaying && knownDuration > 10 && seekPos >= knownDuration - 1.5) {
                recoverOverrunTrackTimeline(track, seekPos, knownDuration);
                return false;
            }
            pendingSeekCheck = lead !== 0 ? {
                issuedAtPerf: nowPerf,
                leadUsedSec: lead,
                instanceId: track ? track.instanceId : null
            } : null;
            seekPlayerTo(seekPos, true);
            if (pendingSeekCheck && typeof ytPlayer.getPlayerState === "function"
                && ytPlayer.getPlayerState() === window.YT.PlayerState.PLAYING) {
                scheduleAdaptiveSeekLearning();
            }
            return true;
        }

        function triggerCalculatedMicroBurst(signedDriftSec, maxAllowedDriftSec = 0.35) {
            if (!isDesktopDevice || IS_IOS_DEVICE) return false;
            if (isSmartTv || !ytPlayer || !ytPlayerReady
                || typeof ytPlayer.setPlaybackRate !== "function"
                || typeof ytPlayer.getAvailablePlaybackRates !== "function") return false;
            const absDrift = Math.abs(signedDriftSec);
            const driftLimit = Math.min(0.35, Math.max(0.05, Number(maxAllowedDriftSec) || 0.35));
            if (absDrift < 0.05 || absDrift > driftLimit) return false;
            let availableRates = [];
            try { availableRates = ytPlayer.getAvailablePlaybackRates() || []; } catch { return false; }
            if (!Array.isArray(availableRates)) return false;
            const preferredRates = signedDriftSec < 0 ? [1.10, 1.25] : [0.90, 0.75];
            const rate = preferredRates.find(candidate =>
                availableRates.some(value => Math.abs(Number(value) - candidate) < 0.001));
            if (!Number.isFinite(rate)) return false;
            const nowPerf = performance.now();
            const mobileCooldown = isAndroidDevice || isIpadDevice || IS_IOS_DEVICE;
            if (nowPerf - lastMicroBurstAt < (mobileCooldown ? 3500 : 2200) || burstActiveUntil > nowPerf) return false;
            const maxBurstMs = driftLimit > 0.30 ? 4500 : 3200;
            const burstMs = Math.min(maxBurstMs, Math.max(180,
                Math.round((absDrift / Math.abs(rate - 1)) * 1000)));

            lockedStreakCount = 0;
            lastMicroBurstAt = nowPerf;
            burstActiveUntil = nowPerf + burstMs + BURST_SETTLE_MS;
            driftSamples = [];
            try { ytPlayer.setPlaybackRate(rate); }
            catch { burstActiveUntil = 0; return false; }
            clearTimeout(burstRestoreTimer);
            burstRestoreTimer = setTimeout(() => {
                if (ytPlayer && ytPlayerReady && typeof ytPlayer.setPlaybackRate === "function") {
                    try { ytPlayer.setPlaybackRate(1); } catch { }
                }
                burstRestoreTimer = null;
            }, burstMs);
            return true;
        }

        function scheduleUnmutePromptIfNeeded() {
            clearTimeout(unmuteCheckTimer);
            const tapOverlay = document.getElementById("tap-unmute-overlay");
            if (audioUnlocked) {
                if (tapOverlay) tapOverlay.hidden = true;
                return;
            }
            unmuteCheckTimer = setTimeout(() => {
                if (audioUnlocked || !ytPlayer || !ytPlayerReady || !state.nowPlaying || !state.nowPlaying.isPlaying) return;
                const st = typeof ytPlayer.getPlayerState === "function" ? ytPlayer.getPlayerState() : -1;
                const blocked = st === -1 || st === window.YT.PlayerState.CUED || st === window.YT.PlayerState.PAUSED;
                const el = document.getElementById("tap-unmute-overlay");
                if (el) el.hidden = true;
            }, 1100);
        }

        async function alignAndJoinPlayback() {
            const btn = document.getElementById("tap-unmute-btn");
            const overlay = document.getElementById("tap-unmute-overlay");
            if (joinPlaybackInProgress) return;
            if (!ytPlayer || !ytPlayerReady || !state.nowPlaying || !state.nowPlaying.isPlaying) {
                showKbToast("ยังไม่มีเพลงที่กำลังเล่น");
                return;
            }
            if (!serverClockReady) {
                showKbToast("กำลังปรับเทียบนาฬิกากับระบบกลาง กรุณารอสักครู่");
                return;
            }
            joinPlaybackInProgress = true;
            if (btn) { btn.disabled = true; btn.textContent = "กำลังเชื่อมต่อและซิงก์…"; }
            const startedAt = performance.now();
            const timeoutMs = 20000;
            let lastSeekAt = 0;
            let seekAttempts = 0;
            let stableChecks = 0;
            const toleranceSec = 0.22;
            try {
                // Start muted from the user's click so YouTube can finish buffering.
                try { if (isAndroidDevice) mutePlayerSafely(); else ytPlayer.mute(); } catch { }
                ytPlayer.playVideo();

                while (performance.now() - startedAt < timeoutMs) {
                    const track = state.nowPlaying;
                    if (!track || !track.isPlaying || !ytPlayer || !ytPlayerReady) {
                        throw new Error("Track changed while joining");
                    }
                    const playerState = ytPlayer.getPlayerState();
                    if (playerState !== window.YT.PlayerState.PLAYING) {
                        await new Promise(resolve => setTimeout(resolve, 150));
                        continue;
                    }

                    const targetSec = Math.max(0, getTargetPlaybackSec(track));
                    const currentSec = Number(ytPlayer.getCurrentTime()) || 0;
                    const drift = currentSec - targetSec;
                    if (Math.abs(drift) > toleranceSec) {
                        stableChecks = 0;
                        if (seekAttempts >= 3) {
                            listenerPlaybackEnabled = true;
                            audioUnlocked = true;
                            applyVolumeToPlayer();
                            if (overlay) overlay.hidden = true;
                            scheduleNextSyncTick();
                            return;
                        }
                        if (performance.now() - lastSeekAt > 650) {
                            const rawJoinLead = Number(adaptiveSeekLeadSec);
                            const joinLead = Math.min(1.2, Math.max(-0.5, Number.isFinite(rawJoinLead) ? rawJoinLead : 0.18));
                            seekPlayerTo(targetSec + joinLead, true);
                            seekAttempts++;
                            lastSeekAt = performance.now();
                        }
                    } else {
                        stableChecks++;
                        if (stableChecks >= 3) {
                            const finalTarget = Math.max(0, getTargetPlaybackSec(state.nowPlaying));
                            const finalDrift = (Number(ytPlayer.getCurrentTime()) || 0) - finalTarget;
                            if (Math.abs(finalDrift) <= toleranceSec) {
                                listenerPlaybackEnabled = true;
                                audioUnlocked = true;
                                applyVolumeToPlayer();
                                try {
                                    if (state.isMuted || state.volume <= 0) mutePlayerSafely();
                                    else if (!isAndroidDevice) ytPlayer.unMute();
                                } catch { }
                                if (overlay) overlay.hidden = true;
                                scheduleNextSyncTick();
                                return;
                            }
                            stableChecks = 0;
                        }
                    }
                    updateSyncIndicator(Math.abs(drift));
                    await new Promise(resolve => setTimeout(resolve, 150));
                }
                listenerPlaybackEnabled = true;
                audioUnlocked = true;
                applyVolumeToPlayer();
                if (overlay) overlay.hidden = true;
                scheduleNextSyncTick();
            } catch (err) {
                try { ytPlayer.pauseVideo(); } catch { }
                try { if (isAndroidDevice) mutePlayerSafely(); else ytPlayer.mute(); } catch { }
                showKbToast("ซิงก์ไม่สำเร็จ ลองกดฟังอีกครั้ง");
                console.warn("[TermQ] Pre-play alignment failed:", err);
            } finally {
                joinPlaybackInProgress = false;
                if (btn) {
                    btn.disabled = false;
                    btn.textContent = "▶️ กดเพื่อฟังพร้อมซิงก์";
                }
                if (overlay) overlay.hidden = Boolean(listenerPlaybackEnabled);
            }
        }

        function applyViewerSync(forceSeek) {
            if (isConvergingSync || joinPlaybackInProgress || !ytPlayer || !ytPlayerReady || !state.nowPlaying) return;
            const track = state.nowPlaying;

            const targetSec = getTargetPlaybackSec(track);
            const knownDuration = getKnownTrackDurationSec(track);
            if (track.isPlaying && knownDuration > 10 && targetSec >= knownDuration - 1.5) {
                recoverOverrunTrackTimeline(track, targetSec, knownDuration);
                return;
            }
            const playerState = typeof ytPlayer.getPlayerState === "function" ? ytPlayer.getPlayerState() : -1;
            // Every newly joined device follows the room timeline silently by default.
            if (state.isMuted || state.volume <= 0) mutePlayerSafely();

            // A newly opened page prepares the exact shared position, then waits for the
            // visitor's tap before starting audible playback (browser autoplay policy).
            if (!listenerPlaybackEnabled) {
                const joinDrift = (Number(ytPlayer.getCurrentTime()) || 0) - targetSec;
                if (forceSeek || Math.abs(joinDrift) > 0.18) {
                    try { seekPlayerTo(Math.max(0, targetSec), true); } catch { }
                }
                if (playerState === window.YT.PlayerState.PLAYING) {
                    try { ytPlayer.pauseVideo(); } catch { }
                }
                const joinOverlay = document.getElementById("tap-unmute-overlay");
                if (joinOverlay) joinOverlay.hidden = true;
                updateSyncIndicator(Math.abs((Number(ytPlayer.getCurrentTime()) || 0) - targetSec));
                return;
            }
            const currentSec = getInterpolatedPlayerTime();
            const rawDrift = currentSec - targetSec;
            const absRawDrift = Math.abs(rawDrift);
            let seekDrift = rawDrift;
            let hasStableSeekDrift = true;
            if (isAndroidDevice) {
                if (playerState !== window.YT.PlayerState.PLAYING) {
                    driftSamples = [];
                } else {
                    driftSamples.push(rawDrift);
                    if (driftSamples.length > 2) driftSamples.shift();
                }
                if (driftSamples.length >= 2) {
                    const recentDrifts = driftSamples.slice(-2);
                    const sameDirection = recentDrifts.every(sample => sample > 0)
                        || recentDrifts.every(sample => sample < 0);
                    const bothBeyondThreshold = recentDrifts.every(
                        sample => Math.abs(sample) >= SYNC_SOFT_SEEK_SEC
                    );
                    seekDrift = (recentDrifts[0] + recentDrifts[1]) / 2;
                    hasStableSeekDrift = sameDirection && bothBeyondThreshold;
                } else {
                    seekDrift = rawDrift;
                    hasStableSeekDrift = false;
                }
            } else if (IS_IOS_DEVICE) {
                driftSamples.push(rawDrift);
                if (driftSamples.length > 3) driftSamples.shift();
                seekDrift = median3(driftSamples);
                const significantSamples = driftSamples.filter(sample => Math.abs(sample) >= SYNC_SOFT_SEEK_SEC).length;
                hasStableSeekDrift = driftSamples.length >= 2 && significantSamples >= 2;
            } else {
                driftSamples = [];
            }
            const absSeekDrift = Math.abs(seekDrift);

            if (!track.isPlaying) {
                resetSyncRuntime();
                if (absRawDrift > 0.2 || forceSeek) seekPlayerTo(Math.max(0, targetSec), true);
                if (playerState === window.YT.PlayerState.PLAYING) ytPlayer.pauseVideo();
                updateSyncIndicator(0);
                return;
            }

            if (playerState !== window.YT.PlayerState.PLAYING && playerState !== window.YT.PlayerState.BUFFERING) {
                try { ytPlayer.playVideo(); } catch { }
            }

            const tapOverlay = document.getElementById("tap-unmute-overlay"); if (tapOverlay) tapOverlay.hidden = true;

            const nowPerf = performance.now();

            if (forceSeek) {
                performAdaptiveHardSeek(targetSec, true);
                updateSyncIndicator(absRawDrift);
                return;
            }

            updateSyncIndicator(absRawDrift);
            if (playerState !== window.YT.PlayerState.PLAYING) {
                lockedStreakCount = 0;
                return;
            }
            if (pendingSeekCheck && pendingSeekCheck.instanceId === track.instanceId) {
                if (burstActiveUntil > nowPerf) return;
                scheduleAdaptiveSeekLearning();
                return;
            }
            if (burstActiveUntil > nowPerf) return;

            if (hasStableSeekDrift && absSeekDrift > SYNC_HARD_SEEK_SEC) {
                if (nowPerf - lastHardSeekAt > HARD_SEEK_COOLDOWN_MS) performAdaptiveHardSeek(targetSec);
            } else if (absRawDrift >= 0.06 && absRawDrift <= 0.35
                && triggerCalculatedMicroBurst(rawDrift, 0.35)) {
                // PC only: briefly adjust speed when the IFrame API supports it.
            } else if (hasStableSeekDrift && absSeekDrift >= SYNC_SOFT_SEEK_SEC
                && nowPerf - lastHardSeekAt > HARD_SEEK_COOLDOWN_MS) {
                performAdaptiveHardSeek(targetSec);
            } else if (absRawDrift <= SYNC_DEADBAND_SEC) {
                lockedStreakCount = Math.min(10, lockedStreakCount + 1);
            }
        }

        function scheduleNextSyncTick() {
            if ((document.hidden && state.perfMode === "battery")
                || !state.nowPlaying || !state.nowPlaying.isPlaying || !ytPlayer || !ytPlayerReady) {
                stopSyncLoop();
                return;
            }

            // Keep one pending timer. Repeated Firebase snapshots must not cancel and restart
            // the loop before its next tick can run.
            if (syncTimerId !== null) return;

            const lockedDelay = state.perfMode === "normal"
                ? SYNC_LOCKED_NORMAL_MS
                : SYNC_LOCKED_BATTERY_MS;

            let delay = SYNC_FAST_MS;
            if (isCurrentTrackOwner(state.nowPlaying)) {
                delay = SYNC_OWNER_MS;
            } else if (lockedStreakCount >= 3) {
                delay = lockedDelay;
            }

            syncTimerId = setTimeout(runAdaptiveSyncTick, delay);
        }

        function runAdaptiveSyncTick() {
            syncTimerId = null;
            try {
                if ((document.hidden && state.perfMode === "battery") || !state.nowPlaying || !state.nowPlaying.isPlaying || !ytPlayer || !ytPlayerReady) {
                    return;
                }

                if (pendingSeekCheck && typeof ytPlayer.getPlayerState === "function"
                    && ytPlayer.getPlayerState() === window.YT.PlayerState.PLAYING) {
                    scheduleAdaptiveSeekLearning();
                }
                if (typeof ytPlayer.getCurrentTime === "function") {
                    const observed = Number(ytPlayer.getCurrentTime());
                    if (Number.isFinite(observed)) {
                        savePlaybackCheckpointIfPlaying();
                        const duration = Number(ytPlayer.getDuration?.() || state.nowPlaying.durationSec || 0);
                        const remainingSec = duration - observed;
                        if (duration > 30 && remainingSec <= 20 && remainingSec > 2) {
                            const queuedTrack = state.queue[0];
                            if (queuedTrack) {
                                const queueLyricsKey = String(queuedTrack.videoId || "");
                                if (queueLyricsKey && prefetchedLyricsKey !== queueLyricsKey) {
                                    prefetchedLyricsKey = queueLyricsKey;
                                    preloadLyricsForTrack(queuedTrack).catch(() => {});
                                }
                            } else if ((isCurrentTrackOwner(state.nowPlaying)
                                || state.nowPlaying.playbackOwnerId === termqClientId
                                || (state.nowPlaying.playbackOwnerId && !onlinePresenceClientIds.has(state.nowPlaying.playbackOwnerId)))
                                && autoDjPreselectedForInstanceId !== state.nowPlaying.instanceId
                                && !autoDjPreselectPromise) {
                                const sourceInstanceId = state.nowPlaying.instanceId;
                                autoDjPreselectedForInstanceId = sourceInstanceId;
                                autoDjPreselectPromise = pickAutoDjTrack(state.nowPlaying).then(picked => {
                                    if (picked && state.nowPlaying?.instanceId === sourceInstanceId
                                        && state.nowPlaying?.isPlaying && state.queue.length === 0) {
                                        preselectedNextTrack = { forInstanceId: sourceInstanceId, track: picked };
                                        const lyricsKey = String(picked.videoId || "");
                                        if (lyricsKey) prefetchedLyricsKey = lyricsKey;
                                        preloadLyricsForTrack(picked).catch(() => {});
                                    }
                                }).catch(error => {
                                    console.warn("[TermQ] Auto-DJ preselection failed:", error);
                                }).finally(() => {
                                    autoDjPreselectPromise = null;
                                });
                            }
                        }
                        if (state.nowPlaying.isAutoDj) lastAutoDjObservedPosition = observed;
                        const seekSlider = document.getElementById("song-seek-slider");
                        if (seekSlider && document.activeElement !== seekSlider) updateSeekTimeline(observed);
                    }
                }

                applyViewerSync(false);
            } catch (err) {
                // A transient YouTube API error must not permanently kill the sync loop.
                console.warn("[TermQ] Sync tick recovered from an error:", err);
            } finally {
                scheduleNextSyncTick();
            }
        }

        let manualSyncQualityRestoreTimer = null;
        let manualSyncResultTimer = null;

        async function waitForPlayerPlayingAndTicking(trackInstance, timeoutMs = 2400) {
            const startedAt = performance.now();
            const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
            let firstPlayingTime = null;
            while (performance.now() - startedAt < timeoutMs) {
                if (!state.nowPlaying || state.nowPlaying.instanceId !== trackInstance || !ytPlayer || !ytPlayerReady) return false;
                let playerState = -1;
                let currentTime = NaN;
                try {
                    playerState = ytPlayer.getPlayerState();
                    currentTime = Number(ytPlayer.getCurrentTime());
                } catch { }
                if (playerState === window.YT.PlayerState.PLAYING && Number.isFinite(currentTime)) {
                    if (firstPlayingTime === null) firstPlayingTime = currentTime;
                    else if (currentTime - firstPlayingTime >= 0.03) {
                        await wait(150);
                        if (!state.nowPlaying || state.nowPlaying.instanceId !== trackInstance || !ytPlayer || !ytPlayerReady) return false;
                        try { return ytPlayer.getPlayerState() === window.YT.PlayerState.PLAYING; } catch { return false; }
                    }
                } else {
                    firstPlayingTime = null;
                }
                await wait(60);
            }
            return false;
        }

        async function convergeSyncToGreen({ silent = false, maxAttempts = 3, manual = false } = {}) {
            if (!state.nowPlaying || !ytPlayer || !ytPlayerReady) return false;
            if (isConvergingSync && activeConvergePromise) return activeConvergePromise;
            const runId = ++activeConvergeRunId;
            isConvergingSync = true;
            const promise = (async () => {
                const trackInstance = state.nowPlaying.instanceId;
                const wait = ms => new Promise(r => setTimeout(r, ms));
                const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
                const abortForOverrun = (targetSec) => {
                    const currentTrack = state.nowPlaying;
                    const duration = getKnownTrackDurationSec(currentTrack);
                    if (currentTrack && duration > 10 && targetSec >= duration - 1.5) {
                        recoverOverrunTrackTimeline(currentTrack, targetSec, duration);
                        return true;
                    }
                    return false;
                };
                lastHardSeekAt = 0;
                lockedStreakCount = 0;
                driftSamples = [];
                latestStableDrift = null;
                latestStableDriftInstanceId = trackInstance;
                pendingSeekCheck = null;
                clearTimeout(adaptiveSeekCheckTimer);
                adaptiveSeekCheckTimer = null;
                clearTimeout(burstRestoreTimer);
                burstRestoreTimer = null;
                burstActiveUntil = 0;

                if (!listenerPlaybackEnabled) {
                    const target = Math.max(0, getTargetPlaybackSec(state.nowPlaying));
                    if (abortForOverrun(target)) return false;
                    try { seekPlayerTo(target, true); } catch { }
                    updateSyncIndicator(0);
                    return true;
                }
                if (!state.nowPlaying.isPlaying) {
                    const target = Math.max(0, getTargetPlaybackSec(state.nowPlaying));
                    if (abortForOverrun(target)) return false;
                    try { seekPlayerTo(target, true); ytPlayer.pauseVideo(); } catch { }
                    updateSyncIndicator(0);
                    return true;
                }

                const tol = isSmartTv ? 0.25 : IS_IOS_DEVICE ? 0.20 : isAndroidDevice ? 0.05 : 0.06;
                const aim = 0;
                const inRange = d => Math.abs(d) <= tol;
                let lead = clamp(Number.isFinite(Number(adaptiveSeekLeadSec)) ? Number(adaptiveSeekLeadSec) : 0.18, -0.5, 1.2);
                let finalDrift = Infinity;
                let converged = false;

                for (let i = 0; i < 4; i++) {
                    if (runId !== activeConvergeRunId) return false;
                    if (!state.nowPlaying || state.nowPlaying.instanceId !== trackInstance) return false;
                    const target = Math.max(0, getTargetPlaybackSec(state.nowPlaying));
                    if (abortForOverrun(target)) return false;
                    seekPlayerTo(target + lead, true);
                    try { ytPlayer.playVideo(); } catch { }
                    if (!(await waitForPlayerPlayingAndTicking(trackInstance, 5000))) continue;
                    if (runId !== activeConvergeRunId) return false;
                    await wait(400);
                    if (runId !== activeConvergeRunId) return false;
                    const d = await measureStableDrift(trackInstance, 3);
                    if (runId !== activeConvergeRunId) return false;
                    if (d === null || !Number.isFinite(d)) break;
                    finalDrift = Math.abs(d);
                    updateSyncIndicator(finalDrift);
                    if (inRange(d)) {
                        converged = true;
                        lockedStreakCount = Math.max(lockedStreakCount, 2);
                        adaptiveSeekLeadSec = lead;
                        safeSetStorage("termq_seek_lead_sec_v1", lead.toFixed(3));
                        break;
                    }
                    lead = clamp(lead - (d - aim) * 0.78, -0.5, 1.2);
                    adaptiveSeekLeadSec = lead;
                }

                updateSyncIndicator(finalDrift);
                if (!silent) showKbToast(converged
                    ? "ซิงก์ตรงแล้ว"
                    : `ปรับเวลาแล้ว คลาดเหลือ ${finalDrift.toFixed(2)} วินาที`);
                return converged;
            })().finally(() => {
                if (runId === activeConvergeRunId) {
                    isConvergingSync = false;
                    activeConvergePromise = null;
                }
            });
            activeConvergePromise = promise;
            return promise;
        }

        function showManualSyncResult() {
            const btn = document.getElementById("manual-sync-btn");
            if (!btn) return;
            let pill = document.getElementById("manual-sync-result");
            if (!pill) {
                pill = document.createElement("span");
                pill.id = "manual-sync-result";
                pill.className = "manual-sync-result";
                pill.setAttribute("role", "status");
                pill.setAttribute("aria-live", "polite");
                btn.insertAdjacentElement("afterend", pill);
            }
            const track = state.nowPlaying;
            const stableDrift = track && latestStableDriftInstanceId === track.instanceId
                ? latestStableDrift
                : null;
            const liveDrift = track ? getInterpolatedPlayerTime() - getTargetPlaybackSec(track) : 0;
            const drift = Number.isFinite(stableDrift) ? stableDrift : liveDrift;
            const absSec = Math.abs(Number.isFinite(drift) ? drift : 0);
            const driftMs = Math.round(absSec * 1000);
            pill.textContent = absSec <= 0.08 ? `ซิงค์ตรงแล้ว (±${absSec.toFixed(2)} วิ)`
                : (drift < 0 ? `ตามหลัง ${absSec.toFixed(2)} วิ` : `นำหน้า ${absSec.toFixed(2)} วิ`);
            pill.classList.remove("is-visible");
            void pill.offsetWidth;
            pill.classList.add("is-visible");
            clearTimeout(manualSyncResultTimer);
            manualSyncResultTimer = setTimeout(() => pill.classList.remove("is-visible"), 2500);
        }

        async function handleManualSync() {
            if (!state.nowPlaying || !ytPlayer || !ytPlayerReady) {
                showKbToast("ยังไม่มีเพลงที่กำลังเล่น");
                return;
            }
            const syncBtn = document.getElementById("manual-sync-btn");
            showKbToast("🔄 กำลังซิงก์เวลา...");
            if (syncBtn) syncBtn.disabled = true;
            const track = state.nowPlaying;
            const trackInstance = track.instanceId;

            try {
                listenerPlaybackEnabled = true;
                audioUnlocked = true;
                applyVolumeToPlayer();

                // Re-calibrate server clock before seeking.
                await Promise.race([
                    calibratePreciseServerClock(),
                    new Promise(r => setTimeout(r, 2500))
                ]).catch(() => {});

                // Manual Sync is local-only: never publish a new room anchor or seek token.
                resetInterpolatedPlayerClock();
                await convergeSyncToGreen({ silent: true, maxAttempts: 3, manual: true });

                if (state.nowPlaying && state.nowPlaying.instanceId === trackInstance) {
                    showManualSyncResult();
                    scheduleNextSyncTick();
                }
            } catch (err) {
                console.warn("[TermQ] Manual force sync failed:", err);
                showKbToast("ซิงก์ไม่สำเร็จ ลองอีกครั้ง");
            } finally {
                try { ytPlayer.setPlaybackRate?.(1); } catch { }
                if (syncBtn) syncBtn.disabled = false;
            }
        }

        function clearPlayerRecoveryTimers() {
            clearTimeout(playerReadyWatchdogTimer);
            clearTimeout(playerPlaybackRecoveryTimer);
            playerReadyWatchdogTimer = null;
            playerPlaybackRecoveryTimer = null;
        }

        function schedulePlayerReadyRecovery(instanceId) {
            clearTimeout(playerReadyWatchdogTimer);
            playerReadyWatchdogTimer = setTimeout(() => {
                playerReadyWatchdogTimer = null;
                if (!state.nowPlaying || state.nowPlaying.instanceId !== instanceId || ytPlayerReady) return;
                if (playerReadyRecoveryAttempts >= 2) {
                    showKbToast("เครื่องเล่นตอบสนองช้า กำลังรอเชื่อมต่อใหม่");
                    return;
                }
                playerReadyRecoveryAttempts++;
                console.warn("[TermQ] YouTube player onReady timeout; recreating player", playerReadyRecoveryAttempts);
                if (ytPlayer && typeof ytPlayer.destroy === "function") {
                    resetAndroidVolumeIpcState();
                    try { ytPlayer.destroy(); } catch { }
                }
                ytPlayer = null;
                ytPlayerReady = false;
                currentLoadedInstanceId = null;
                playerBufferingStallCount = 0;
                syncYouTubePlayer(true);
            }, 9000);
        }

        function scheduleTrackPlaybackRecovery(instanceId, delay = 1500) {
            clearTimeout(playerPlaybackRecoveryTimer);
            playerPlaybackRecoveryTimer = setTimeout(() => {
                playerPlaybackRecoveryTimer = null;
                const track = state.nowPlaying;
                if (!track || track.instanceId !== instanceId || !track.isPlaying
                    || !ytPlayer || !ytPlayerReady || !listenerPlaybackEnabled) return;
                let playerState = -1;
                try { playerState = ytPlayer.getPlayerState(); } catch { }
                if (playerState === window.YT.PlayerState.PLAYING) {
                    playerPlaybackRecoveryAttempts = 0;
                    playerBufferingStallCount = 0;
                    const overlay = document.getElementById("tap-unmute-overlay");
                    if (overlay) overlay.hidden = true;
                    if (IS_IOS_DEVICE) applyVolumeToPlayer();
                    return;
                }
                if (playerState === window.YT.PlayerState.BUFFERING) {
                    playerBufferingStallCount++;
                    const recoveryTarget = Math.max(0, getTargetPlaybackSec(track) + adaptiveSeekLeadSec);
                    const recoveryDuration = getKnownTrackDurationSec(track);
                    if (recoveryDuration > 10 && recoveryTarget >= recoveryDuration - 1.5) {
                        recoverOverrunTrackTimeline(track, recoveryTarget, recoveryDuration);
                        return;
                    }
                    if (playerBufferingStallCount === 3) {
                        // First buffering recovery: force a fresh seek, then request playback.
                        try {
                            seekPlayerTo(recoveryTarget, true);
                            ytPlayer.playVideo();
                        } catch (error) {
                            console.warn("[TermQ] Buffering seek recovery failed:", error);
                        }
                        scheduleTrackPlaybackRecovery(instanceId, 3000);
                        return;
                    }
                    if (playerBufferingStallCount >= 4) {
                        // Second stall: reload the current media item to release a stuck iOS WebKit pipeline.
                        try {
                            if (isAndroidDevice) mutePlayerSafely();
                            else ytPlayer.mute();
                            loadPlayerVideoById({
                                videoId: track.videoId,
                                startSeconds: recoveryTarget
                            });
                        } catch (error) {
                            console.warn("[TermQ] Buffering reload recovery failed:", error);
                        }
                        playerBufferingStallCount = 0;
                        scheduleTrackPlaybackRecovery(instanceId, IS_IOS_DEVICE ? 1500 : 2000);
                        return;
                    }
                    scheduleTrackPlaybackRecovery(instanceId, IS_IOS_DEVICE ? 1000 : 1500);
                    return;
                }
                playerBufferingStallCount = 0;
                // Retry non-buffering states at a bounded interval while the room is active.
                if (playerPlaybackRecoveryAttempts >= (IS_IOS_DEVICE ? 10 : 6)) {
                    playerPlaybackRecoveryAttempts = 0;
                    if (document.hidden) return;
                    scheduleTrackPlaybackRecovery(instanceId, IS_IOS_DEVICE ? 3200 : 4200);
                    return;
                }
                playerPlaybackRecoveryAttempts++;
                try {
                    if (state.isMuted || state.volume <= 0 || !audioUnlocked) mutePlayerSafely();
                    ytPlayer.playVideo();
                } catch (error) {
                    console.warn("[TermQ] Automatic playback recovery failed:", error);
                }
                if (IS_IOS_DEVICE && playerPlaybackRecoveryAttempts >= 2) {
                    const overlay = document.getElementById("tap-unmute-overlay");
                    if (overlay) overlay.hidden = true;
                }
                scheduleTrackPlaybackRecovery(instanceId, IS_IOS_DEVICE ? 1500 : 2200 + playerPlaybackRecoveryAttempts * 900);
            }, delay);
        }

        function scheduleCoordinatedTrackStart(track) {
            clearTimeout(coordinatedStartTimer);
            coordinatedStartTimer = null;
            if (!track?.isPlaying || !track.instanceId || !ytPlayer || !ytPlayerReady) return;
            const startAt = Number(track.startedAt || 0);
            const delay = startAt - getServerNow();
            if (delay <= 0) {
                try { ytPlayer.playVideo(); } catch { }
                return;
            }
            coordinatedStartTimer = setTimeout(() => {
                coordinatedStartTimer = null;
                if (!state.nowPlaying || state.nowPlaying.instanceId !== track.instanceId
                    || !state.nowPlaying.isPlaying || !ytPlayer || !ytPlayerReady) return;
                try { ytPlayer.playVideo(); } catch { }
            }, Math.min(5000, delay));
        }

        function syncYouTubePlayer(forceRecreate) {
            if (!ytApiReady) return;
            const track = state.nowPlaying;
            const hostEl = document.getElementById("yt-player-host");

            if (!hostEl) return;
            if (!track) {
                
                ensureLyricsTrack(null);
                clearTimeout(unmuteCheckTimer); resetSyncRuntime(); if (ytPlayer && ytPlayerReady) { try { ytPlayer.pauseVideo(); } catch { } }
                const loading = document.getElementById("player-transition-loading"); if (loading) { loading.hidden = false; clearTimeout(loading._safetyTimer); loading._safetyTimer = setTimeout(() => { loading.hidden = true; }, 2500); } return;
            }

            const ownerMode = isCurrentTrackOwner(track);
            if (currentLoadedInstanceId !== track.instanceId) resetInterpolatedPlayerClock();
            const startSec = Math.max(0, getTargetPlaybackSec(track));
            const knownDuration = getKnownTrackDurationSec(track);
            const startOverrun = knownDuration > 10 && startSec >= knownDuration - 2;
            if (startOverrun) recoverOverrunTrackTimeline(track, startSec, knownDuration);
            const safeStartSec = startOverrun ? 0 : startSec;
            const basePositionSec = Math.max(0, Number(track.basePosition) || 0);
            const isFreshTrackStart = basePositionSec < 1.5 && startSec < 3.0;
            const initialStart = isFreshTrackStart || startSec < 3.0
                ? 0
                : Math.max(0, Math.floor(startSec));
            

            // หากเป็นเพลงเดิมที่กำลังเล่นอยู่ ให้แค่ซิงก์เวลา
            if (!forceRecreate && ytPlayer && ytPlayerReady && currentLoadedInstanceId === track.instanceId) {
                currentPlayerOwnerMode = ownerMode;
                // Keep the existing player and let the scheduled sync tick handle ordinary drift.
                // Firebase timestamp heartbeats must not trigger another correction cycle.
                scheduleNextSyncTick();
                return;
            }

            // ใช้ iframe เดิมเปลี่ยนเพลงด้วย loadVideoById เพื่อไม่ให้เสียสิทธิ์ Autoplay/เสียงของเบราว์เซอร์เมื่อขึ้นเพลงใหม่
            if (!forceRecreate && ytPlayer && ytPlayerReady && typeof ytPlayer.loadVideoById === "function") {
                
                resetSyncRuntime();
                currentLoadedInstanceId = track.instanceId;
                playerBufferingStallCount = 0;
                initialPrecisionSeekInstanceId = null; // loadVideoById accepts fractional startSeconds.
                currentPlayerOwnerMode = ownerMode;

                // Only force mute when playback is meant to be silent or audio has not been unlocked.
                if (state.isMuted || state.volume <= 0 || !audioUnlocked) mutePlayerSafely();
                const scheduledStart = !isAndroidDevice && track.isPlaying && Number(track.startedAt || 0) > getServerNow();
                const loadOpts = {
                    videoId: track.videoId,
                    startSeconds: scheduledStart || startOverrun || isFreshTrackStart || startSec < 3.0 ? 0 : safeStartSec
                };
                if (state.videoQuality && state.videoQuality !== "default") {
                    loadOpts.suggestedQuality = state.videoQuality;
                }
                playerPlaybackRecoveryAttempts = 0;
                if (scheduledStart && typeof ytPlayer.cueVideoById === "function") {
                    try { ytPlayer.cueVideoById(loadOpts); } catch { loadPlayerVideoById(loadOpts); }
                } else {
                    loadPlayerVideoById(loadOpts);
                }
                if (!IS_IOS_DEVICE || !track.isPlaying) applyVolumeToPlayer();
                if (track.isPlaying && !scheduledStart) scheduleTrackPlaybackRecovery(track.instanceId, IS_IOS_DEVICE ? 1100 : 1800);
                applyVideoQuality(state.videoQuality);

                if (track.isPlaying) {
                    if (scheduledStart) scheduleCoordinatedTrackStart(track);
                    else if (!IS_IOS_DEVICE) { try { ytPlayer.playVideo(); } catch { } }
                    if (!ownerMode && !audioUnlocked) scheduleUnmutePromptIfNeeded();
                } else {
                    try { ytPlayer.pauseVideo(); } catch { }
                }
                scheduleNextSyncTick();
                return;
            }

            // ถ้า player กำลังรอ onReady อยู่ ให้อัปเดต instanceId เป้าหมายแล้วให้ onReady โหลดเพลงล่าสุด
            if (!forceRecreate && ytPlayer && !ytPlayerReady) {
                playerBufferingStallCount = 0;
                currentPlayerOwnerMode = ownerMode;
                return;
            }

            
            resetSyncRuntime();
            if (ytPlayer && typeof ytPlayer.destroy === "function") {
                resetAndroidVolumeIpcState();
                ytPlayer.destroy();
                ytPlayer = null;
                ytPlayerReady = false;
            }

            currentLoadedInstanceId = track.instanceId;
            playerBufferingStallCount = 0;
            currentPlayerOwnerMode = ownerMode;
            initialPrecisionSeekInstanceId = track.instanceId;

            const playerVars = {
                autoplay: track.isPlaying && Number(track.startedAt || 0) <= getServerNow() ? 1 : 0,
                controls: 0, // ซ่อน YouTube controls ใช้แถบควบคุมของ TermQ เท่านั้น
                disablekb: 1, // ปิดคีย์ลัดใน iframe เพื่อไม่ให้ชนกับคีย์ลัดไร้เมาส์ของเว็บ
                start: startOverrun || isFreshTrackStart ? 0 : initialStart,
                rel: 0,
                modestbranding: 1,
                playsinline: 1,
                enablejsapi: 1
            };
            if (state.videoQuality && state.videoQuality !== "default") {
                playerVars.vq = state.videoQuality;
            }
            if (window.location.protocol.startsWith("http") && window.location.origin && window.location.origin !== "null") {
                playerVars.origin = window.location.origin;
            }

            resetAndroidVolumeIpcState();
            ytPlayer = new window.YT.Player("yt-player-host", {
                width: "100%",
                height: "100%",
                videoId: track.videoId,
                playerVars,
                events: {
                    onReady: () => {
                        clearTimeout(playerReadyWatchdogTimer);
                        playerReadyWatchdogTimer = null;
                        playerReadyRecoveryAttempts = 0;
                        ytPlayerReady = true;
                        lastInitialJoinSyncAt = performance.now();
                        const readyTrack = state.nowPlaying;
                        if (IS_IOS_DEVICE && readyTrack && readyTrack.isPlaying && (state.isMuted || state.volume <= 0 || !audioUnlocked)) {
                            try { if (isAndroidDevice) mutePlayerSafely(); else ytPlayer.mute(); } catch { }
                        } else {
                            applyVolumeToPlayer();
                        }
                        applyVideoQuality(state.videoQuality);
                        updateSeekTimeline();
                        if (readyTrack && readyTrack.isPlaying && Number(readyTrack.startedAt || 0) > getServerNow()) {
                            scheduleCoordinatedTrackStart(readyTrack);
                        }

                        const latest = state.nowPlaying;
                        if (latest && (latest.instanceId !== currentLoadedInstanceId || latest.videoId !== track.videoId)) {
                            syncYouTubePlayer(false);
                            renderNowPlaying();
                            return;
                        }

                        if (latest) {
                            if (isCurrentTrackOwner(latest) && latest.isPlaying) {
                                listenerPlaybackEnabled = true;
                                try { ytPlayer.playVideo(); } catch { }
                            } else if (state.isMuted || state.volume <= 0) {
                                mutePlayerSafely();
                            }
                            const currentSec = Number(ytPlayer.getCurrentTime()) || 0;
                            const targetSec = getTargetPlaybackSec(latest);
                            if (Math.abs(currentSec - targetSec) > 1.2) applyViewerSync(true);
                        }
                        scheduleNextSyncTick();
                        if (latest && latest.isPlaying) scheduleTrackPlaybackRecovery(latest.instanceId);
                    },
                    onStateChange: (event) => {
                        if (event.data === window.YT.PlayerState.PLAYING
                            || event.data === window.YT.PlayerState.PAUSED
                            || event.data === window.YT.PlayerState.ENDED) {
                            syncScreenWakeLock();
                        }
                        const tapOverlay = document.getElementById("tap-unmute-overlay");
                        if (event.data === window.YT.PlayerState.PLAYING) {
                            const playingVid = ytPlayer?.getVideoData?.()?.video_id;
                            if (playingVid && state.nowPlaying?.videoId && playingVid !== state.nowPlaying.videoId) {
                                currentLoadedInstanceId = null;
                                syncYouTubePlayer(false);
                                renderNowPlaying();
                                return;
                            }
                            const activeTrack = state.nowPlaying;
                            playerBufferingStallCount = 0;
                            const transitionLoading = document.getElementById("player-transition-loading");
                            if (transitionLoading) { transitionLoading.hidden = true; clearTimeout(transitionLoading._safetyTimer); }
                            clearTimeout(playerPlaybackRecoveryTimer);
                            playerPlaybackRecoveryTimer = null;
                            playerPlaybackRecoveryAttempts = 0;
                            if (IS_IOS_DEVICE) applyVolumeToPlayer();
                            markCurrentTrackStarted();
                            const playingDuration = Number(ytPlayer?.getDuration?.()) || 0;
                            if (playingDuration > 10 && activeTrack
                                && (!activeTrack.durationSec || Math.abs(Number(activeTrack.durationSec) - playingDuration) > 5)) {
                                runTransaction(ref(db, ROOM_ROOT + "/nowPlaying"), cur => {
                                    if (!cur || cur.instanceId !== activeTrack.instanceId || cur.durationSec) return;
                                    return { ...cur, durationSec: Math.round(playingDuration) };
                                }).catch(error => console.warn("[TermQ] Track duration persistence failed:", error));
                            }
                            if (state.nowPlaying && initialPrecisionSeekInstanceId === state.nowPlaying.instanceId) {
                                initialPrecisionSeekInstanceId = null;
                                if (isCurrentTrackOwner(state.nowPlaying)) {
                                    const preciseTarget = getTargetPlaybackSec(state.nowPlaying);
                                    const currentPosition = Number(ytPlayer.getCurrentTime()) || 0;
                                    const freshIntro = preciseTarget < 2.2;
                                    const drift = Math.abs(currentPosition - preciseTarget);
                                    if (freshIntro ? drift > 1.0 : drift > 0.06) performAdaptiveHardSeek(preciseTarget);
                                }
                            }
                            scheduleAdaptiveSeekLearning();
                            if (state.nowPlaying && !joinPlaybackInProgress && !isConvergingSync
                                && lastFollowerJoinSyncInstanceId !== state.nowPlaying.instanceId) {
                                lastFollowerJoinSyncInstanceId = state.nowPlaying.instanceId;
                                if (state.isMuted || state.volume <= 0) mutePlayerSafely();
                                const curPos = getInterpolatedPlayerTime();
                                const tgtPos = getTargetPlaybackSec(state.nowPlaying);
                                const absDrift = Math.abs(curPos - tgtPos);
                                const followerDuration = getKnownTrackDurationSec(state.nowPlaying);
                                if (followerDuration > 10 && tgtPos >= followerDuration - 1.5) {
                                    recoverOverrunTrackTimeline(state.nowPlaying, tgtPos, followerDuration);
                                    return;
                                }
                                if (absDrift > 0.18) {
                                    const joinLead = (isAndroidDevice || IS_IOS_DEVICE) ? adaptiveSeekLeadSec : 0;
                                    if (absDrift > 0.25) {
                                        convergeSyncToGreen({ silent: true, maxAttempts: 3 }).catch(() => {});
                                    } else {
                                        try { seekPlayerTo(Math.max(0, tgtPos + joinLead), true); } catch { }
                                    }
                                } else {
                                    updateSyncIndicator(absDrift);
                                }
                            }
                            clearTimeout(unmuteCheckTimer);
                            audioUnlocked = true;
                            if (tapOverlay) tapOverlay.hidden = true;
                            applyVideoQuality(state.videoQuality);
                            updateSeekTimeline();
                            updatePulseState();
                            if (state.nowPlaying && state.nowPlaying.isAutoDj && typeof ytPlayer.getCurrentTime === "function") {
                                lastAutoDjObservedPosition = Number(ytPlayer.getCurrentTime());
                            }

                            if (state.nowPlaying && typeof ytPlayer.getDuration === "function") {
                                const dur = ytPlayer.getDuration();
                                if (dur > 0) {
                                    recordTrackHistory(state.nowPlaying, dur);
                                    if (state.nowPlaying.isAutoDj && dur > MAX_AUTODJ_DURATION_SEC) {
                                        if (consecutiveOverlengthSkips < 3) {
                                            consecutiveOverlengthSkips++;
                                            advanceTrack(state.nowPlaying.instanceId);
                                            return;
                                        }
                                    } else if (state.nowPlaying.isAutoDj) {
                                        consecutiveOverlengthSkips = 0;
                                    }
                                }
                            }

                            scheduleNextSyncTick();
                        }

                        if (!state.nowPlaying) return;

                        if (event.data === window.YT.PlayerState.CUED
                            || event.data === window.YT.PlayerState.UNSTARTED
                            || event.data === window.YT.PlayerState.PAUSED) {
                            if (state.nowPlaying.isPlaying && listenerPlaybackEnabled) {
                                scheduleTrackPlaybackRecovery(state.nowPlaying.instanceId, 1200);
                            }
                        }

                        // Auto-DJ position is read-only on clients; Firebase timeline is authoritative.
                        if (event.data === window.YT.PlayerState.ENDED) {
                            const endedTrack = state.nowPlaying;
                            let endedVideoId = "";
                            let endedDuration = 0;
                            let endedPosition = 0;
                            try {
                                endedVideoId = String(ytPlayer?.getVideoData?.()?.video_id || "");
                                endedDuration = Number(ytPlayer?.getDuration?.()) || 0;
                                endedPosition = Number(ytPlayer?.getCurrentTime?.()) || 0;
                            } catch { }
                            // Ignore delayed ENDED events from a previous iframe/video and
                            // transient false-end reports after a tab resumes.
                            const matchesCurrentTrack = Boolean(endedTrack
                                && currentLoadedInstanceId === endedTrack.instanceId
                                && endedVideoId === String(endedTrack.videoId || ""));
                            const isActuallyAtEnd = endedDuration > 0
                                && endedPosition >= endedDuration - 3;
                            if (!matchesCurrentTrack || !endedTrack.isPlaying || !isActuallyAtEnd) {
                                console.warn("[TermQ] Ignored stale/early ENDED event", {
                                    matchesCurrentTrack, endedVideoId, expectedVideoId: endedTrack?.videoId,
                                    endedPosition, endedDuration
                                });
                                if (endedTrack?.isPlaying) {
                                    try {
                                        const resumeAt = getTargetPlaybackSec(endedTrack);
                                        const endedKnownDuration = getKnownTrackDurationSec(endedTrack);
                                        if (endedKnownDuration > 10 && resumeAt >= endedKnownDuration - 1.5) {
                                            recoverOverrunTrackTimeline(endedTrack, resumeAt, endedKnownDuration);
                                            return;
                                        }
                                        seekPlayerTo(Math.max(0, resumeAt), true);
                                        ytPlayer.playVideo();
                                    } catch { }
                                    scheduleTrackPlaybackRecovery(endedTrack.instanceId, 1000);
                                }
                                return;
                            }
                            stopSyncLoop();
                            advanceTrack(endedTrack.instanceId, { naturalEnd: true });
                            return;
                        }

                        // Auto-DJ is continuous playback: immediately reject pause requests.
                        if (event.data === window.YT.PlayerState.PAUSED && state.nowPlaying.isAutoDj
                            && listenerPlaybackEnabled && state.nowPlaying.isPlaying) {
                            try { ytPlayer.playVideo(); } catch { }
                            updatePulseState();
                            scheduleNextSyncTick();
                            return;
                        }

                        if (isCurrentTrackOwner(state.nowPlaying)) {
                            const nowPos = typeof ytPlayer.getCurrentTime === "function" ? ytPlayer.getCurrentTime() : 0;
                            if (event.data === window.YT.PlayerState.PLAYING) {
                                if (ownerInitialSyncedInstance !== state.nowPlaying.instanceId) {
                                    ownerInitialSyncedInstance = state.nowPlaying.instanceId;
                                    broadcastOwnerPlayback(true, nowPos);
                                } else if (!state.nowPlaying.isPlaying || Math.abs(nowPos - getTargetPlaybackSec(state.nowPlaying)) > OWNER_DRIFT_BROADCAST_SEC) {
                                    broadcastOwnerPlayback(true, nowPos);
                                }
                            } else if (event.data === window.YT.PlayerState.PAUSED) {
                                stopSyncLoop();
                                updatePulseState();
                                if (state.nowPlaying.isPlaying || Math.abs(nowPos - Number(state.nowPlaying.basePosition || 0)) > OWNER_DRIFT_BROADCAST_SEC) {
                                    broadcastOwnerPlayback(false, nowPos);
                                }
                            }
                        }
                    },
                    onError: (event) => {
                        const erroredInstanceId = state.nowPlaying && state.nowPlaying.instanceId;
                        if (erroredInstanceId) {
                            console.warn("[TermQ] YouTube IFrame reported a real playback error:", event && event.data);
                            showKbToast("⚠️ เล่นคลิปนี้ไม่ได้ กำลังข้ามเพลงถัดไป...");
                            setTimeout(() => {
                                if (state.nowPlaying && state.nowPlaying.instanceId === erroredInstanceId) {
                                    advanceTrack(erroredInstanceId, { naturalEnd: true });
                                }
                            }, 900);
                        }
                    }
                }
            });
            schedulePlayerReadyRecovery(track.instanceId);
        }

        // Render Functions
        // Auto-DJ pool drawer: reads the same filtered playlist pool as the picker.
        const elAutoDjPoolModal = document.getElementById("autodj-pool-modal");
        let autoDjPoolCloseTimer = null;
        const elAutoDjPoolList = document.getElementById("autodj-pool-list");
        for (const listEl of [elSearchResults, elQueueList, elAutoDjPoolList]) {
            if (!listEl) continue;
            listEl.addEventListener("contextmenu", e => {
                if (e.target instanceof Element && e.target.closest(".search-row, .queue-item, .autodj-pool-item")) e.preventDefault();
            });
            listEl.addEventListener("dragstart", e => {
                if (e.target instanceof Element && e.target.closest(".search-thumb, .queue-thumb, .autodj-pool-thumb")) e.preventDefault();
            });
        }
        const elAutoDjPoolCount = document.getElementById("autodj-pool-count");
        const elAutoDjPoolSummary = document.getElementById("autodj-pool-summary");
        const elAutoDjPoolSearch = document.getElementById("autodj-pool-search");
        let autoDjPoolItems = [];
        let autoDjPoolKeyboardIndex = -1;

        const elAutoDjPoolQuota = document.getElementById("autodj-pool-quota");
        const elAutoDjPlaylistForm = document.getElementById("autodj-playlist-form");
        const elAutoDjPlaylistInput = document.getElementById("autodj-playlist-input");
        const elAutoDjPlaylistAddBtn = document.getElementById("autodj-playlist-add-btn");
        function refreshAutoDjPoolQuotaControls() {
            if (!elAutoDjPoolQuota || !elAutoDjPoolModal || elAutoDjPoolModal.hidden) return;
            const check = canUserAddSong(), rec = getMyRecord() || { usedInCycle: 0, cooldownUntil: null };
            const remaining = rec.cooldownUntil ? Math.max(0, Math.ceil((Number(rec.cooldownUntil) - getServerNow()) / 1000)) : 0;
            const cooling = remaining > 0, full = !check.ok && !cooling && Number(rec.usedInCycle || 0) >= MAX_QUOTA && state.queue.length > 0;
            elAutoDjPoolQuota.hidden = check.ok; elAutoDjPoolQuota.classList.toggle("is-locked", !check.ok);
            elAutoDjPoolQuota.textContent = cooling ? `ติดคูลดาวน์ รออีก ${remaining.toLocaleString("th-TH")} วินาที` : full ? `โควตาเต็มแล้ว (${Number(rec.usedInCycle || 0)}/${getUserQuotaLimit()} เพลง) — รอให้คิวไม่มีเพลงจากคนอื่น` : check.ok ? "" : check.reason;
            if (elAutoDjPoolList) elAutoDjPoolList.querySelectorAll(".autodj-pool-add").forEach(btn => {
                const duplicate = isTrackAlreadyInRoom(btn.dataset.videoId); btn.dataset.duplicate = String(duplicate); btn.disabled = duplicate || !check.ok;
                const label = duplicate ? "เพลงนี้อยู่ในคิวหรือกำลังเล่นอยู่แล้ว" : cooling ? `ติดคูลดาวน์ รออีก ${remaining} วินาที` : full ? "โควตาเต็ม" : check.ok ? "เพิ่มเพลงเข้าคิว" : check.reason || "ยังไม่พร้อมเพิ่มเพลง";
                setQueueActionIcon(btn, duplicate ? "added" : cooling ? "clock" : check.ok ? "add" : "locked", label, { showText: true });
            });
        }
        async function refreshAutoDjPoolAfterPlaylistChange() {
            popularAutoDjPoolPromise = null;
            const previous = db
                ? mergeAutoDjDiscoveredTracks(autoDjDiscoveredTracks)
                : mergeAutoDjDiscoveredTracks([...autoDjDiscoveredTracks, ...autoDjPoolItems]);
            autoDjDiscoveredTracks = previous;
            autoDjPoolItems = previous;
            const imported = await loadPopularAutoDjSongPool(true);
            autoDjPoolItems = db
                ? mergeAutoDjDiscoveredTracks(imported)
                : mergeAutoDjDiscoveredTracks([...previous, ...imported]);
            autoDjDiscoveredTracks = db
                ? mergeAutoDjDiscoveredTracks([...autoDjDiscoveredTracks, ...imported])
                : mergeAutoDjDiscoveredTracks([...autoDjDiscoveredTracks, ...imported]);
            writeAutoDjPoolCache(autoDjPoolItems);
            await refreshAutoDjShuffleBagsForPool(autoDjPoolItems);
            renderAutoDjPoolList();
        }
        async function persistAutoDjCustomPlaylists() {
            safeSetStorage(AUTODJ_CUSTOM_PLAYLISTS_KEY, JSON.stringify(autoDjCustomPlaylists));
            if (db) await set(ref(db, "room/autoDjCustomPlaylists"), autoDjCustomPlaylists);
            await refreshAutoDjPoolAfterPlaylistChange();
        }
        async function addAutoDjCustomPlaylist(input) {
            const id = parseYouTubePlaylistId(input);
            if (!id) { showKbToast("ลิงก์หรือ Playlist ID ไม่ถูกต้อง"); return false; }
            if (id.startsWith("RD")) { showKbToast("YouTube Mix/Radio อ่านผ่าน API ไม่ได้ กรุณาใช้ลิงก์ Playlist ปกติ"); return false; }
            const existingIndex = autoDjCustomPlaylists.findIndex(x => x.id === id);
            const isUpdate = existingIndex >= 0;
            try {
                // Fetch only in response to this explicit user action.
                const tracks = await fetchUserPlaylistTracks({ id, title: id });
                showKbToast(`กำลังบันทึกเพลง ${tracks.length.toLocaleString("th-TH")} เพลงลงคลัง...`);
                const savedCount = db && tracks.length
                    ? await appendAutoDjDiscoveredTracks(tracks)
                    : tracks.length;
                if (isUpdate) {
                    autoDjCustomPlaylists[existingIndex].songCount = tracks.length;
                } else {
                    autoDjCustomPlaylists.push({ id, title: id, songCount: tracks.length });
                }
                autoDjDiscoveredTracks = mergeAutoDjDiscoveredTracks([...autoDjDiscoveredTracks, ...tracks]);
                autoDjPoolItems = mergeAutoDjDiscoveredTracks([...autoDjPoolItems, ...tracks]);
                lastPlaylistImportCount = tracks.length;
                await persistAutoDjCustomPlaylists();
                renderAutoDjPoolList();
                if (isUpdate) {
                    if (savedCount > 0) {
                        showKbToast(`✓ อัปเดต Playlist แล้ว — เพิ่มเพลงใหม่เข้าคลัง ${savedCount.toLocaleString("th-TH")} เพลง`);
                    } else {
                        showKbToast("✓ Playlist นี้เป็นปัจจุบันแล้ว (ไม่มีเพลงใหม่เพิ่ม)");
                    }
                } else {
                    showKbToast(`✓ เพิ่ม Playlist แล้ว ${tracks.length.toLocaleString("th-TH")} เพลง (เพิ่มใหม่เข้าคลัง ${savedCount.toLocaleString("th-TH")} เพลง)`);
                }
                return true;
            } catch (error) {
                if (!isUpdate) {
                    autoDjCustomPlaylists = autoDjCustomPlaylists.filter(x => x.id !== id);
                    safeSetStorage(AUTODJ_CUSTOM_PLAYLISTS_KEY, JSON.stringify(autoDjCustomPlaylists));
                    if (db) await set(ref(db, "room/autoDjCustomPlaylists"), autoDjCustomPlaylists).catch(rollbackError =>
                        console.warn("[TermQ] Playlist rollback failed:", rollbackError));
                }
                showKbToast(`เพิ่ม Playlist ไม่สำเร็จ: ${error?.message || error}`);
                return false;
            }
        }
        async function excludeAutoDjSong(videoId) {
            const id = String(videoId || "").trim();
            if (!/^[A-Za-z0-9_-]{11}$/.test(id)) throw new Error("Invalid video ID");
            if (!db) throw new Error("Firebase unavailable");
            await set(ref(db, "room/autoDjExcludedSongs/" + id), true);
        }
        function closeAutoDjPoolModal() {
            if (!elAutoDjPoolModal) return;
            elAutoDjPoolModal.classList.remove("is-open");
            clearTimeout(autoDjPoolCloseTimer);
            autoDjPoolCloseTimer = setTimeout(() => {
                if (!elAutoDjPoolModal.classList.contains("is-open")) elAutoDjPoolModal.hidden = true;
            }, 280);
        }

        function renderAutoDjPoolList() {
            if (!elAutoDjPoolList.dataset.slideDismissBound) {
                elAutoDjPoolList.dataset.slideDismissBound = "true";
                document.addEventListener("pointerdown", event => {
                    const targetRow = event.target instanceof Element ? event.target.closest(".autodj-pool-item") : null;
                    elAutoDjPoolList.querySelectorAll(".autodj-pool-item.is-slide-armed").forEach(openRow => {
                        if (openRow === targetRow && elAutoDjPoolList.contains(targetRow)) return;
                        openRow.classList.remove("is-slide-armed");
                        openRow.querySelector(".autodj-slide-delete-track")?.classList.remove("is-dragging", "is-ready");
                        const knob = openRow.querySelector(".autodj-slide-knob");
                        const label = openRow.querySelector(".autodj-slide-label");
                        if (knob) knob.style.transform = "translate3d(0, 0, 0)";
                        if (label) label.style.opacity = "";
                    });
                }, true);
            }
            if (!elAutoDjPoolList) return;
            refreshAutoDjPoolQuotaControls(); 
            const query = String(elAutoDjPoolSearch?.value || "").trim();
            const historyMap = getRoomHistoryMap();
            const recentIds = new Set([
                ...state.history.slice(-30).map((item) => item && item.videoId).filter(Boolean),
                ...sessionPlayedIds.slice(-30)
            ]);
            const visible = autoDjPoolItems.filter(item => !query || scoreLocalMusicMatch(item, query, historyMap) > 0)
                .sort((a,b) => query ? scoreLocalMusicMatch(b,query,historyMap)-scoreLocalMusicMatch(a,query,historyMap) : 0);
            elAutoDjPoolList.replaceChildren();
            autoDjPoolKeyboardIndex = -1;
            if (elAutoDjPoolCount) elAutoDjPoolCount.textContent = `${autoDjPoolItems.length.toLocaleString("th-TH")} เพลงในคลัง`;
            if (elAutoDjPoolSummary) elAutoDjPoolSummary.hidden = true;
            if (!visible.length) {
                const empty = document.createElement("div");
                empty.className = "autodj-pool-loading";
                empty.textContent = autoDjPoolItems.length ? "ไม่พบเพลงที่ตรงกับคำค้นหา" : "ยังไม่มีเพลงในคลัง";
                elAutoDjPoolList.appendChild(empty);
                return;
            }
            const fragment = document.createDocumentFragment();
            for (const item of visible.slice(0, 500)) {
                const profile = detectTrackProfile(item.title, item.channel, item.description, item.tags);
                const row = document.createElement("article");
                row.className = "autodj-pool-item";
                const info = document.createElement("div");
                info.className = "autodj-pool-info";
                const title = document.createElement("strong");
                title.textContent = item.title || "ไม่ทราบชื่อเพลง";
                const channel = document.createElement("span");
                channel.textContent = item.channel || "YouTube";
                info.append(title, channel);
                const actions = document.createElement("div");
                actions.className = "autodj-pool-actions";
                const add = document.createElement("button");
                add.type = "button";
                add.className = "btn btn-queue-sm autodj-pool-add";
                add.dataset.duplicate = String(isTrackAlreadyInRoom(item.videoId));
                add.dataset.videoId = String(item.videoId);
                const initiallyDuplicate = isTrackAlreadyInRoom(item.videoId);
                const initialCheck = canUserAddSong();
                add.disabled = initiallyDuplicate || !initialCheck.ok;
                setQueueActionIcon(add, initiallyDuplicate ? "added" : initialCheck.ok ? "add" : "locked",
                    initiallyDuplicate ? "เพลงนี้อยู่ในคิวหรือกำลังเล่นอยู่แล้ว" : initialCheck.ok ? "เพิ่มเพลงเข้าคิว" : initialCheck.reason, { showText: true });
                add.addEventListener("click", async () => {
                    if (document.activeElement === elAutoDjPoolSearch && (isAndroidDevice || IS_IOS_DEVICE)) {
                        elAutoDjPoolSearch.blur();
                    }
                    add.disabled = true;
                    setQueueActionIcon(add, "loading", "กำลังเพิ่มเพลง", { showText: true });
                    const ok = await enqueueTrack(item);
                    const duplicateAfter = isTrackAlreadyInRoom(item.videoId);
                    const checkAfter = canUserAddSong();
                    setQueueActionIcon(add, ok || duplicateAfter ? "added" : checkAfter.ok ? "add" : "locked",
                        ok ? "เพิ่มเพลงแล้ว" : duplicateAfter ? "เพลงนี้อยู่ในคิวหรือกำลังเล่นอยู่แล้ว" : checkAfter.ok ? "เพิ่มเพลงเข้าคิว" : checkAfter.reason, { showText: true });
                    if (!ok) { add.dataset.duplicate = String(isTrackAlreadyInRoom(item.videoId)); add.disabled = isTrackAlreadyInRoom(item.videoId) || !canUserAddSong().ok; }
                    if (ok) showKbToast("✓ เพิ่มเพลงลงคิวแล้ว");
                    refreshAutoDjPoolQuotaControls();
                });
                const remove = document.createElement("button");
                remove.type = "button";
                remove.className = "autodj-pool-remove";
                remove.textContent = "×";
                remove.setAttribute("aria-label", "ลบออกจากคลัง");
                remove.title = "ลบออกจากคลัง";
                const slideTrack = document.createElement("div");
                slideTrack.className = "autodj-slide-delete-track";
                slideTrack.setAttribute("aria-hidden", "true");
                const slideKnob = document.createElement("span");
                slideKnob.className = "autodj-slide-knob";
                slideKnob.textContent = "×";
                const slideLabel = document.createElement("span");
                slideLabel.className = "autodj-slide-label";
                slideLabel.textContent = "‹‹‹ เลื่อนเพื่อลบ";
                slideTrack.append(slideKnob, slideLabel);
                let pointerId = null, dragStartX = 0, maxTravel = 0, progress = 0;
                let armed = false, dragged = false, deleteInFlight = false, closeTimer = null;
                const clearCloseTimer = () => { clearTimeout(closeTimer); closeTimer = null; };
                const closeSlide = () => {
                    clearCloseTimer();
                    if (pointerId !== null || deleteInFlight) return;
                    slideTrack.classList.remove("is-dragging", "is-ready");
                    slideKnob.style.transform = "translate3d(0, 0, 0)";
                    slideLabel.style.opacity = "";
                    row.classList.remove("is-slide-armed");
                    progress = 0; armed = false; dragged = false;
                };
                const scheduleClose = (delay = 5000) => {
                    clearCloseTimer();
                    closeTimer = setTimeout(() => { if (pointerId === null && !deleteInFlight) closeSlide(); }, delay);
                };
                const armSlide = () => {
                    elAutoDjPoolList.querySelectorAll(".autodj-pool-item.is-slide-armed").forEach(other => {
                        if (other === row) return;
                        other.classList.remove("is-slide-armed");
                        other.querySelector(".autodj-slide-delete-track")?.classList.remove("is-dragging", "is-ready");
                        const knob = other.querySelector(".autodj-slide-knob"), label = other.querySelector(".autodj-slide-label");
                        if (knob) knob.style.transform = "translate3d(0, 0, 0)";
                        if (label) label.style.opacity = "";
                    });
                    clearCloseTimer(); armed = true; row.classList.add("is-slide-armed");
                };
                const onMove = event => {
                    if (event.pointerId !== pointerId || deleteInFlight) return;
                    const dx = Math.min(0, Math.max(-maxTravel, event.clientX - dragStartX));
                    if (Math.abs(event.clientX - dragStartX) > 8) dragged = true;
                    if (!dragged) return;
                    event.preventDefault();
                    progress = maxTravel > 0 ? Math.abs(dx) / maxTravel : 0;
                    slideKnob.style.transform = `translate3d(${dx}px, 0, 0)`;
                    slideLabel.style.opacity = String(Math.max(0, 1 - progress * 1.35));
                    slideTrack.classList.toggle("is-ready", progress >= 0.72);
                };
                const onEnd = async (event, cancelled = false) => {
                    if (event.pointerId !== pointerId) return;
                    document.removeEventListener("pointermove", onMove);
                    document.removeEventListener("pointerup", onUp);
                    document.removeEventListener("pointercancel", onCancel);
                    const completed = !cancelled && dragged && progress >= 0.72;
                    pointerId = null; slideTrack.classList.remove("is-dragging");
                    if (completed) {
                        clearCloseTimer();
                        slideKnob.style.transform = `translate3d(-${maxTravel}px, 0, 0)`;
                        slideLabel.textContent = "กำลังลบ...";
                        slideLabel.style.opacity = "1"; slideTrack.classList.add("is-ready");
                        remove.disabled = true; deleteInFlight = true;
                        try {
                            await excludeAutoDjSong(item.videoId);
                            showKbToast("นำเพลงออกจากคลังสุ่มของทุกคนแล้ว");
                        } catch (error) {
                            remove.disabled = false; deleteInFlight = false;
                            slideLabel.textContent = "‹‹‹ เลื่อนเพื่อลบ";
                            slideKnob.style.transform = "translate3d(0, 0, 0)";
                            slideLabel.style.opacity = ""; slideTrack.classList.remove("is-ready");
                            row.classList.add("is-slide-armed"); armed = true; progress = 0;
                            showKbToast("ลบเพลงไม่สำเร็จ ลองอีกครั้ง");
                            console.warn("[TermQ] Auto-DJ song exclusion failed:", error);
                            scheduleClose(3500);
                        }
                    } else {
                        slideKnob.style.transform = "translate3d(0, 0, 0)";
                        slideLabel.style.opacity = ""; slideTrack.classList.remove("is-ready");
                        progress = 0; if (armed) scheduleClose(dragged ? 3500 : 5000);
                    }
                    dragged = false;
                };
                const onUp = event => onEnd(event, false), onCancel = event => onEnd(event, true);
                const beginSlide = event => {
                    if (event.button !== 0 || remove.disabled || deleteInFlight || pointerId !== null) return;
                    const fromRemove = event.currentTarget === remove;
                    if (!fromRemove && !armed) return;
                    if (fromRemove) armSlide();
                    if (!armed) return;
                    event.preventDefault(); pointerId = event.pointerId; dragStartX = event.clientX;
                    maxTravel = Math.max(44, slideTrack.clientWidth - slideKnob.offsetWidth - 8);
                    progress = 0; dragged = false; slideTrack.classList.add("is-dragging");
                    document.addEventListener("pointermove", onMove, { passive: false });
                    document.addEventListener("pointerup", onUp);
                    document.addEventListener("pointercancel", onCancel);
                };
                remove.addEventListener("pointerdown", beginSlide);
                slideTrack.addEventListener("pointerdown", beginSlide);
                remove.addEventListener("click", event => { event.preventDefault(); armSlide(); scheduleClose(5000); });
                slideTrack.addEventListener("contextmenu", event => event.preventDefault());
                remove.addEventListener("contextmenu", event => event.preventDefault());
                actions.append(add, remove);
                row.append(info, actions, slideTrack);
                fragment.appendChild(row);
            }
            elAutoDjPoolList.appendChild(fragment);
            refreshAutoDjPoolQuotaControls();
        }

        async function openAutoDjPoolModal() {
            if (!elAutoDjPoolModal) return;
            clearTimeout(autoDjPoolCloseTimer);
            elAutoDjPoolModal.hidden = false;
            requestAnimationFrame(() => elAutoDjPoolModal.classList.add("is-open"));
            if (elAutoDjPoolCount) elAutoDjPoolCount.textContent = "กำลังโหลด…";
            if (!db && !autoDjPoolItems.length) {
                try {
                    const raw = safeGetStorage(POPULAR_AUTODJ_POOL_KEY);
                    const cached = raw ? JSON.parse(raw) : null;
                    if (Array.isArray(cached?.items)) {
                        autoDjPoolItems = mergeAutoDjDiscoveredTracks(cached.items.filter(item =>
                            isUserQueuedAutoDjTrack(item) || item?.playlistImported === true || isAllowedAutoDjTrack(item)));
                        if (autoDjPoolItems.length) renderAutoDjPoolList();
                    }
                } catch { }
            }
            if (!autoDjPoolItems.length && elAutoDjPoolList) {
                elAutoDjPoolList.innerHTML = '<div class="autodj-pool-loading">กำลังอ่านคลังเพลง…</div>';
            }
            try {
                const items = await loadPopularAutoDjSongPool();
                autoDjPoolItems = items;
                renderAutoDjPoolList();
                refreshAutoDjShuffleBagsForPool(autoDjPoolItems)
                    .catch(error => console.warn("[TermQ] Auto-DJ shuffle refresh failed:", error));
            } catch (error) {
                console.warn("[TermQ] Auto-DJ pool drawer failed:", error);
                if (!autoDjPoolItems.length && elAutoDjPoolList) {
                    elAutoDjPoolList.innerHTML = '<div class="autodj-pool-loading">โหลดคลังเพลงไม่สำเร็จ</div>';
                }
                if (elAutoDjPoolCount && !autoDjPoolItems.length) elAutoDjPoolCount.textContent = "ไม่สามารถอ่านคลังได้";
            }
        }

        function updateStatusUI() {
            const nextUserLabel = state.currentUser || "ตั้งชื่อเล่น";
            if (elCurrentUserLabel.textContent !== nextUserLabel) {
                elCurrentUserLabel.textContent = nextUserLabel;
            }
            const rec = getMyRecord();
            let quotaText = `0 / ${MAX_QUOTA} เพลง`;
            let isCooldown = false;

            if (rec) {
                if (rec.cooldownUntil && getServerNow() < rec.cooldownUntil) {
                    const rem = Math.ceil((rec.cooldownUntil - getServerNow()) / 1000);
                    quotaText = `⏳ คูลดาวน์ ${formatTime(rem)}`;
                    isCooldown = true;
                } else {
                    const used = Number(rec.usedInCycle || 0);
                    const limit = getUserQuotaLimit();
                    quotaText = used > MAX_QUOTA ? `${used} / ${ABSOLUTE_MAX_QUOTA} เพลง (สำรอง)` : `${used} / ${MAX_QUOTA} เพลง`;
                }
            }

            if (elQuotaIndicator.textContent !== quotaText) {
                elQuotaIndicator.textContent = quotaText;
            }
            elQuotaIndicator.classList.toggle("cooldown", isCooldown);
            ensureCooldownTimer(isCooldown);
            refreshSearchQuotaControls();
            refreshAutoDjPoolQuotaControls();
        }

        function isTrackAlreadyInRoom(videoId) {
            if (!videoId) return false;
            const id = String(videoId);
            return Boolean(
                (state.nowPlaying && String(state.nowPlaying.videoId || "") === id) ||
                state.queue.some((track) => String(track.videoId || "") === id)
            );
        }

        function refreshSearchQuotaControls() {
            const check = canUserAddSong();
            elSearchResults.querySelectorAll(".search-row").forEach((row) => {
                const btn = row.querySelector(".btn-queue-sm");
                if (!btn) return;
                const idx = Array.from(elSearchResults.children).indexOf(row);
                const item = currentSearchItems[idx];
                const duplicate = item && isTrackAlreadyInRoom(item.videoId);
                const rec = getMyRecord();
                const isCooldown = Boolean(rec && rec.cooldownUntil && getServerNow() < rec.cooldownUntil);
                const locked = !check.ok || duplicate;
                btn.disabled = Boolean(locked);
                btn.classList.toggle("is-quota-locked", !check.ok && !duplicate);
                btn.classList.toggle("is-duplicate", Boolean(duplicate));
                const label = duplicate ? "เพลงนี้อยู่ในคิวหรือกำลังเล่นอยู่แล้ว" : (check.ok ? "เพิ่มเพลงเข้าคิว" : check.reason);
                setQueueActionIcon(btn, duplicate ? "added" : isCooldown ? "clock" : check.ok ? "add" : "locked", label);
                row.classList.toggle("search-row-locked", Boolean(locked));
            });
            renderSearchQuotaError(check);
            if (elModal.classList.contains("open")) {
                elSubmitBtn.disabled = !check.ok || !state.pendingCustomTrack;
                elFormError.hidden = check.ok;
                elFormError.textContent = check.ok ? "" : check.reason;
            }
        }

        function renderNowPlaying(forceRebuild) {
            const track = state.nowPlaying;
            const nextLyricsVideoId = String(track?.videoId || "");
            if (track && nextLyricsVideoId !== activeLyricsVideoId) {
                lyricsRows = [];
                lyricsSynced = false;
                lyricsActiveIndex = -1;
                const staleLyricsList = document.getElementById("lyrics-lines");
                if (staleLyricsList) {
                    staleLyricsList.innerHTML = '<div class="lyrics-empty">กำลังค้นหาเนื้อเพลง…</div>';
                    staleLyricsList.classList.remove("is-empty");
                }
            }
            if (track && isDesktopDevice && state.perfMode === "normal") {
                const meta = document.querySelector(".np-meta-block");
                if (meta && meta.dataset.videoId && meta.dataset.videoId !== String(track.videoId || "")) {
                    meta.classList.remove("is-track-morph"); void meta.offsetWidth; meta.classList.add("is-track-morph");
                    window.setTimeout(() => meta.classList.remove("is-track-morph"), 560);
                }
            }

            if (!track) {
                ensureLyricsTrack(null);
                clearTimeout(unmuteCheckTimer); resetSyncRuntime(); initialPrecisionSeekInstanceId = null; currentPlayerOwnerMode = null;
                if (document.getElementById("yt-player-host")) {
                    if (ytPlayer && ytPlayerReady) { try { ytPlayer.pauseVideo(); } catch { } }
                    updatePulseState(); const titleEl = document.getElementById("np-title"); if (titleEl) titleEl.textContent = "กำลังรอเพลงถัดไป…";
                    const loading = document.getElementById("player-transition-loading"); if (loading) { loading.hidden = false; clearTimeout(loading._safetyTimer); loading._safetyTimer = setTimeout(() => { loading.hidden = true; }, 2500); }
                    const shield = document.getElementById("viewer-shield"); if (shield) shield.hidden = true; return;
                }
                ensureLyricsTrack(null);
                currentLoadedInstanceId = null;
                if (ytPlayer && typeof ytPlayer.destroy === "function") { resetAndroidVolumeIpcState(); ytPlayer.destroy(); ytPlayer = null; ytPlayerReady = false; }
                updatePulseState(); elNowPlaying.innerHTML = `
          ${playerHeadingMarkup()}
          <div class="player-stage-wrap" id="player-stage-wrap">
            <div class="player-pulse-aura"></div>
            <div class="player-stage" id="player-stage">
              <div class="thumb-placeholder">
                <span style="font-size: 32px;">🎵</span>
                <span style="font-size: 13px; font-weight: 700;">ยังไม่มีเพลงกำลังเล่น</span>
              </div>
            </div>
          </div>
        `;
                return;
            }

            const controllerMode = isCurrentTrackController(track);
            const isAutoDj = Boolean(track.isAutoDj);
            const canSkip = true;
            const initial = (track.channel || "Y").trim().charAt(0).toUpperCase();

            const skipBtnHtml = canSkip
                ? `<button type="button" class="btn btn-soft skip-btn" id="owner-skip-btn" aria-label="โหวตข้ามเพลง" title="โหวตข้ามเพลง"><svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M5.5 5.2v13.6a1 1 0 0 0 1.56.83l9.44-6.8a1 1 0 0 0 0-1.66l-9.44-6.8A1 1 0 0 0 5.5 5.2ZM17 5a1 1 0 0 1 1 1v12a1 1 0 1 1-2 0V6a1 1 0 0 1 1-1Z"/></svg><span class="skip-vote-count">0/1</span></button>`
                : `<span class="owner-hint">คุมโดย ${escapeHtml(track.addedBy)}</span>`;

            const addedChipText = isAutoDj
                ? `✨ Auto-DJ`
                : `โดย ${escapeHtml(track.addedBy)}${controllerMode ? " (คุณ)" : ""}`;

            // ถ้ามี #yt-player-host อยู่แล้ว และไม่ได้บังคับสร้างใหม่ ให้อัปเดต DOM เฉพาะจุดเพื่อรักษา iframe เดิมไว้ (เพลงใหม่เล่นต่อเองเลย)
            if (document.getElementById("yt-player-host") && document.getElementById("np-title")) {
                const elTitle = document.getElementById("np-title");
                const elChannel = document.getElementById("np-channel");
                const elAvatar = document.getElementById("np-channel-avatar");
                const elChip = document.getElementById("np-added-chip");
                const elShield = document.getElementById("viewer-shield");
                const elSkipSlot = document.getElementById("np-skip-slot");
                const elSeekHint = document.getElementById("song-seek-shared-hint");
                const elSharedSeek = document.getElementById("song-seek-control");

                if (elSharedSeek) elSharedSeek.hidden = !(controllerMode || isAutoDj);

                const lyricsButton = document.getElementById("lyrics-toggle");
                if (lyricsButton) lyricsButton.hidden = false;
                if (elTitle) elTitle.textContent = track.title || "";
                const existingMeta = document.querySelector(".np-meta-block");
                if (existingMeta) existingMeta.dataset.videoId = String(track.videoId || "");
                const transitionLoading = document.getElementById("player-transition-loading");
                if (transitionLoading) { transitionLoading.hidden = !(currentLoadedInstanceId !== track.instanceId && track.isPlaying); if (!transitionLoading.hidden) { clearTimeout(transitionLoading._safetyTimer); transitionLoading._safetyTimer = setTimeout(() => { transitionLoading.hidden = true; }, 2500); } }
                if (elChannel) elChannel.textContent = track.channel || "YouTube";
                if (elAvatar) elAvatar.textContent = initial;
                if (elChip) {
                    elChip.textContent = addedChipText;
                    elChip.className = `added-by-chip ${isAutoDj ? "autodj" : ""}`;
                }
                if (elShield) {
                    // Keep the interaction shield active for owners and Auto-DJ too.
                    elShield.hidden = false;
                    elShield.classList.remove("is-seek-only");
                }
                if (elSkipSlot) {
                    elSkipSlot.innerHTML = skipBtnHtml;
                    if (canSkip) {
                        const skipBtn = document.getElementById("owner-skip-btn");
                        if (skipBtn) skipBtn.addEventListener("click", () => toggleSkipVote(track));
                    }
                }
                requestAnimationFrame(() => {
                    if (String(state.nowPlaying?.videoId || "") !== String(track.videoId || "")) return;
                    updatePulseState();
                    setTimeout(() => {
                        if (String(state.nowPlaying?.videoId || "") === String(track.videoId || "")) ensureLyricsTrack(track);
                    }, 24);
                });
                bindManualSyncInteractions();
                updateSkipVoteButtonUI();
                syncYouTubePlayer(false);
                return;
            }

            const effectiveVol = state.isMuted ? 0 : state.volume;

            elNowPlaying.innerHTML = `
        ${playerHeadingMarkup()}
        <div class="player-stage-wrap" id="player-stage-wrap">
          <div class="player-pulse-aura"></div>
          <div class="player-stage" id="player-stage">
            <div id="yt-player-host"></div>
            <div class="player-transition-loading" id="player-transition-loading" hidden>กำลังโหลดเพลงถัดไป…</div>
            <div class="viewer-shield" id="viewer-shield" aria-hidden="true"></div>
            <button type="button" class="fs-exit-btn" id="fs-exit-btn" aria-label="ออกจากเต็มจอ" title="เต็มจอ (F)"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3M21 16v3a2 2 0 0 1-2 2h-3"/></svg></button>
            <div class="tap-unmute-overlay" id="tap-unmute-overlay" hidden>
              <button type="button" class="btn btn-primary" id="tap-unmute-btn">▶️ กดเพื่อฟังพร้อมซิงก์</button>
            </div>
          </div>
        </div>
        <div class="song-seek-control" id="song-seek-control" ${(controllerMode || isAutoDj) ? "" : "hidden"}>
          <div class="song-seek-times">
            <span id="song-seek-current">0:00</span>
            <span id="song-seek-duration">--:--</span>
          </div>
          <input type="range" class="song-seek-slider" id="song-seek-slider" min="0" max="100" step="0.1" value="0" aria-label="เลื่อนเวลาเพลง">
        </div>

        <div class="np-meta-block" data-video-id="${escapeHtml(track.videoId || "")}">
          <div class="np-title-row">
            <h3 class="np-title" id="np-title">${escapeHtml(track.title)}</h3>
            <span class="np-mini-eq" id="np-mini-eq" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>
            <div class="np-channel-right">
              <span class="channel-avatar" id="np-channel-avatar">${escapeHtml(initial)}</span>
              <p class="np-channel" id="np-channel">${escapeHtml(track.channel)}</p>
            </div>
          </div>
          <div class="np-added-row">
            <div class="np-added-top-row">
              <span class="added-by-chip ${isAutoDj ? "autodj" : ""}" id="np-added-chip">${addedChipText}</span>
              <button type="button" class="lyrics-toggle" id="lyrics-toggle" aria-label="เนื้อเพลง" aria-expanded="false" aria-pressed="false" title="เนื้อเพลง">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><line x1="8" y1="8" x2="16" y2="8"/><line x1="8" y1="12" x2="13" y2="12"/></svg>
              </button>
            </div>
            <section class="lyrics-panel" id="lyrics-panel" aria-label="เนื้อเพลง" hidden>
              <div class="lyrics-lines" id="lyrics-lines"><div class="lyrics-empty">กดไอคอนเพื่อค้นหาเนื้อเพลง</div></div>
            </section>
            <div class="np-actions-right">
              <div class="volume-control-pill ${(state.isMuted || state.volume === 0) ? "is-muted" : ""}" title="ปรับระดับเสียงของเครื่องคุณ (+ / - / M)">
                <button type="button" class="volume-mute-btn" id="volume-mute-btn" aria-label="ปิดหรือเปิดเสียง">${isHardwareVolumeMobile ? `<span class="vol-icon-on" aria-hidden="true">${getVolumeSvg(100, false)}</span><span class="vol-icon-off" aria-hidden="true">${getVolumeSvg(100, true)}</span>` : getVolumeSvg(state.volume, state.isMuted)}</button>
                <input type="range" class="volume-slider" id="volume-slider" min="0" max="100" value="${effectiveVol}" style="--vol-pct:${effectiveVol}%" aria-label="ระดับเสียง">
                <span class="volume-pct" id="volume-pct">${effectiveVol}%</span>
              </div>
              <select class="quality-select" id="quality-select" aria-label="คุณภาพวิดีโอ" title="ปรับคุณภาพวิดีโอ">
                <option value="default" ${state.videoQuality === "default" ? "selected" : ""}>Auto</option>
                <option value="hd1080" ${state.videoQuality === "hd1080" ? "selected" : ""}>1080p</option>
                <option value="hd720" ${state.videoQuality === "hd720" ? "selected" : ""}>720p</option>
                <option value="large" ${state.videoQuality === "large" ? "selected" : ""}>480p</option>
                <option value="medium" ${state.videoQuality === "medium" ? "selected" : ""}>360p</option>
              </select>
              <button type="button" class="btn btn-sync-sm" id="fullscreen-btn" aria-label="เต็มจอ" title="เต็มจอ (F)"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3M21 16v3a2 2 0 0 1-2 2h-3"/></svg></button>
              <span id="np-skip-slot">${skipBtnHtml}</span>
            </div>
          </div>
        </div>
      `;

            const lyricsToggle = document.getElementById("lyrics-toggle");
            lyricsToggle?.addEventListener("click", () => setLyricsOpen(!lyricsOpen, state.nowPlaying));
            bindManualSyncInteractions();
            requestAnimationFrame(() => {
                if (String(state.nowPlaying?.videoId || "") !== String(track.videoId || "")) return;
                setTimeout(() => {
                    if (String(state.nowPlaying?.videoId || "") !== String(track.videoId || "")) return;
                    ensureLyricsTrack(track);
                    setLyricsOpen(lyricsOpen, track);
                }, 24);
            });
            updateFullscreenButton();

            const elVolMute = document.getElementById("volume-mute-btn");
            const elVolPill = elVolMute?.closest(".volume-control-pill");
            elVolPill?.addEventListener("click", (e) => {
                if (!elVolPill.classList.contains("is-muted")) return;
                if (e.target === elVolMute || elVolMute.contains(e.target)) return;
                elVolMute.click();
            });
            const elVolSlider = document.getElementById("volume-slider");
            const elQualitySelect = document.getElementById("quality-select");

            updateVolumeUI();
            updateSkipVoteButtonUI();
            updateSeekTimeline();
            const sharedSeekSlider = document.getElementById("song-seek-slider");
            if (sharedSeekSlider) {
                sharedSeekSlider.addEventListener("input", () => {
                    
                    updateSeekTimeline(Number(sharedSeekSlider.value));
                });
                sharedSeekSlider.addEventListener("change", () => {
                    if (state.nowPlaying && (state.nowPlaying.isAutoDj || isCurrentTrackController(state.nowPlaying))) {
                        commitSharedSeek(Number(sharedSeekSlider.value));
                    }
                });
            }

            elVolMute.addEventListener("pointerdown", e => { if (isAndroidDevice) e.preventDefault(); });
            elVolMute.addEventListener("click", () => {
                audioUnlocked = true;
                if (state.isMuted || (!isHardwareVolumeMobile && state.volume === 0)) {
                    const restore = isHardwareVolumeMobile ? 100 : (state.volume > 0 ? state.volume : 70);
                    setDeviceVolume(restore, false);
                } else {
                    setDeviceVolume(isHardwareVolumeMobile ? 100 : state.volume, true);
                }
            });

            elVolSlider.addEventListener("input", (e) => {
                audioUnlocked = true;
                const val = Number(e.target.value);
                setDeviceVolume(val, val === 0);
            });

            elQualitySelect.addEventListener("change", (e) => {
                applyVideoQuality(e.target.value);
                showKbToast(e.target.value === "default" ? "📺 คุณภาพวิดีโอ: Auto" : `📺 ขอคุณภาพประมาณ ${e.target.options[e.target.selectedIndex].text}`);
            });

            document.getElementById("fullscreen-btn").addEventListener("click", togglePlayerFullscreen);
            document.getElementById("fs-exit-btn").addEventListener("click", togglePlayerFullscreen);

            if (canSkip) {
                document.getElementById("owner-skip-btn").addEventListener("click", () => toggleSkipVote(track));
            }

            const viewerShield = document.getElementById("viewer-shield");
            if (viewerShield && IS_IOS_DEVICE) {
                viewerShield.addEventListener("click", () => {
                    const latest = state.nowPlaying;
                    if (!latest || !latest.isPlaying || !ytPlayer || !ytPlayerReady) return;
                    let playerState = -1;
                    try { playerState = ytPlayer.getPlayerState(); } catch { }
                    if (playerState !== window.YT.PlayerState.PLAYING) {
                        try {
                            if (isAndroidDevice) mutePlayerSafely();
                            else ytPlayer.mute();
                            ytPlayer.playVideo();
                            applyViewerSync(true);
                        } catch { }
                        scheduleTrackPlaybackRecovery(latest.instanceId, 1500);
                    }
                }, { passive: true });
            }

            document.getElementById("tap-unmute-btn").addEventListener("click", () => {
                clearTimeout(unmuteCheckTimer);
                if (state.isMuted || (!isHardwareVolumeMobile && state.volume === 0)) {
                    setDeviceVolume(isHardwareVolumeMobile ? 100 : (state.volume > 0 ? state.volume : 80), false);
                }
                alignAndJoinPlayback();
            });

            updatePulseState();
            syncYouTubePlayer(true);
        }

        const queuePanel = document.getElementById("queue-panel");
        const queueCollapseToggle = document.getElementById("queue-collapse-toggle");
        const queueCountBadge = document.getElementById("queue-count-badge");
        const queueBody = document.getElementById("queue-body");
        queueCollapseToggle?.addEventListener("click", () => {
            if (!queuePanel || !queueBody) return;
            const collapsed = !queuePanel.classList.contains("is-collapsed");
            queueCollapseToggle.setAttribute("aria-expanded", String(!collapsed));
            clearTimeout(queueBody._heightFallbackTimer);
            if (state.perfMode === "battery" || isSmartTv) {
                queuePanel.classList.toggle("is-collapsed", collapsed);
                queueBody.style.height = collapsed ? "0px" : "auto";
                return;
            }
            if (collapsed) {
                queueBody.style.height = queueBody.scrollHeight + "px";
                void queueBody.offsetHeight;
                queuePanel.classList.add("is-collapsed");
                queueBody.style.height = "0px";
            } else {
                queuePanel.classList.remove("is-collapsed");
                queueBody.style.height = "0px";
                void queueBody.offsetHeight;
                queueBody.style.height = queueBody.scrollHeight + "px";
                const finishExpand = () => {
                    if (queuePanel.classList.contains("is-collapsed")) return;
                    queueBody.style.height = "auto";
                };
                const onHeightTransitionEnd = (event) => {
                    if (event.target !== queueBody || event.propertyName !== "height") return;
                    queueBody.removeEventListener("transitionend", onHeightTransitionEnd);
                    clearTimeout(queueBody._heightFallbackTimer);
                    finishExpand();
                };
                queueBody.addEventListener("transitionend", onHeightTransitionEnd);
                queueBody._heightFallbackTimer = setTimeout(() => {
                    queueBody.removeEventListener("transitionend", onHeightTransitionEnd);
                    finishExpand();
                }, 320);
            }
        });
        const chatPanel = document.getElementById("chat-panel");
        const chatBody = document.getElementById("chat-body");
        const chatCollapseToggle = document.getElementById("chat-collapse-toggle");
        chatCollapseToggle?.addEventListener("click", () => {
            if (!chatPanel || !chatBody) return;
            const collapsed = !chatPanel.classList.contains("is-collapsed");
            chatCollapseToggle.setAttribute("aria-expanded", String(!collapsed));
            clearTimeout(chatBody._heightFallbackTimer);
            if (state.perfMode === "battery" || isSmartTv) {
                chatPanel.classList.toggle("is-collapsed", collapsed);
                chatBody.style.height = collapsed ? "0px" : "auto";
                if (!collapsed) {
                    unreadChatCount = 0;
                    updateChatUnreadIndicator();
                    if (elChatMessages) elChatMessages.scrollTop = elChatMessages.scrollHeight;
                }
                return;
            }
            if (collapsed) {
                chatBody.style.height = chatBody.scrollHeight + "px";
                void chatBody.offsetHeight;
                chatPanel.classList.add("is-collapsed");
                chatBody.style.height = "0px";
                return;
            }
            chatPanel.classList.remove("is-collapsed");
            chatBody.style.height = "0px";
            void chatBody.offsetHeight;
            chatBody.style.height = chatBody.scrollHeight + "px";
            unreadChatCount = 0;
            updateChatUnreadIndicator();
            const scrollChatToLatest = () => {
                if (elChatMessages) elChatMessages.scrollTop = elChatMessages.scrollHeight;
            };
            scrollChatToLatest();
            requestAnimationFrame(scrollChatToLatest);
            const finishChatExpand = () => {
                if (chatPanel.classList.contains("is-collapsed")) return;
                chatBody.style.height = "auto";
                scrollChatToLatest();
            };
            const onChatHeightEnd = (event) => {
                if (event.target !== chatBody || event.propertyName !== "height") return;
                chatBody.removeEventListener("transitionend", onChatHeightEnd);
                clearTimeout(chatBody._heightFallbackTimer);
                finishChatExpand();
            };
            chatBody.addEventListener("transitionend", onChatHeightEnd);
            chatBody._heightFallbackTimer = setTimeout(() => {
                chatBody.removeEventListener("transitionend", onChatHeightEnd);
                finishChatExpand();
            }, 320);
        });

        let hasRenderedQueueOnce = false;
        let queueBadgeRefreshRaf = 0;
        function renderQueue() {
            if (queueCountBadge && !queueBadgeRefreshRaf) {
                queueBadgeRefreshRaf = requestAnimationFrame(() => {
                    queueBadgeRefreshRaf = 0;
                    queueCountBadge.textContent = String(state.queue.length);
                    queueCountBadge.hidden = state.queue.length === 0;
                });
            }
            const previousQueueKeys = new Set(
                Array.from(elQueueList.querySelectorAll(".queue-item[data-track-key]"))
                    .map((node) => node.dataset.trackKey)
            );
            elQueueList.innerHTML = "";
            if (state.queue.length === 0) {
                hasRenderedQueueOnce = true;
                elQueueEmpty.hidden = false;
                return;
            }
            elQueueEmpty.hidden = true;

            const frag = document.createDocumentFragment();
            state.queue.forEach((track, idx) => {
                const isOwner = track.addedById ? (track.addedById === termqClientId) : (track.addedBy === state.currentUser);
                const li = document.createElement("li");
                li.className = "queue-item";
                li.dataset.trackKey = String(track.key || track.videoId || "");
                if (hasRenderedQueueOnce && !previousQueueKeys.has(li.dataset.trackKey)) {
                    li.classList.add("queue-item-enter");
                }

                const deleteBtnHtml = isOwner
                    ? `<button type="button" class="queue-remove" aria-label="ลบเพลง">✕</button>`
                    : "";

                li.innerHTML = `
          <span class="queue-num">${idx + 1}</span>
          <div class="queue-thumb"><img src="${getThumbUrl(track.videoId)}" data-video-id="${track.videoId}" alt="${escapeHtml(track.title)}" draggable="false" decoding="async"></div>
          <div class="queue-info">
            <p class="queue-title">${escapeHtml(track.title)}</p>
            <p class="queue-channel">${escapeHtml(track.channel)}</p>
            <span class="queue-owner ${isOwner ? "" : "other"}">${track.addedByAvatar ? `<img class="queue-owner-avatar" src="${track.addedByAvatar}" alt="">` : `<span class="member-avatar queue-owner-avatar">${escapeHtml(String(track.addedBy || "?").trim().slice(0,1).toUpperCase())}</span>`}โดย ${escapeHtml(track.addedBy)}${isOwner ? " (คุณ)" : ""}</span>
          </div>
          ${deleteBtnHtml}
        `;

                if (isOwner) {
                    const delBtn = li.querySelector(".queue-remove");
                    delBtn.addEventListener("click", async () => {
                        if (delBtn.disabled) return;
                        delBtn.disabled = true;
                        if (!db) {
                            delBtn.disabled = false;
                            showKbToast("⚠️ ยังไม่ได้เชื่อมต่อระบบ");
                            return;
                        }
                        try {
                            if (!(state.perfMode === "battery" || isSmartTv)) {
                                const startHeight = li.offsetHeight;
                                li.style.maxHeight = startHeight + "px";
                                // Stage 1: Fade in place while the row keeps its height.
                                li.classList.add("queue-item-fading");
                                await new Promise(r => setTimeout(r, 220));
                                // Stage 2: Collapse height and spacing after the fade completes.
                                void li.offsetHeight;
                                li.classList.add("queue-item-collapsing");
                                await new Promise(r => setTimeout(r, 220));
                            }
                            await remove(ref(db, `${ROOM_ROOT}/queue/${track.key}`));
                            const ownerKey = track.addedById ? safeUserKey(track.addedById) : safeUserKey(track.addedBy);
                            const quotaTx = await runTransaction(ref(db, `${ROOM_ROOT}/users/${ownerKey}`), (cur) => {
                                if (!cur) return cur;
                                cur.usedInCycle = Math.max(0, (cur.usedInCycle || 0) - 1);
                                return cur;
                            });
                            if ((track.addedById ? track.addedById === termqClientId : track.addedBy === state.currentUser) && quotaTx.snapshot && quotaTx.snapshot.exists()) {
                                state.users[ownerKey] = quotaTx.snapshot.val();
                                updateStatusUI();
                            }
                            showKbToast("ลบเพลงออกจากคิวแล้ว คืนโควตาให้เรียบร้อย");
                        } catch (err) {
                            li.classList.remove("queue-item-fading", "queue-item-collapsing");
                            li.style.maxHeight = "";
                            delBtn.disabled = false;
                            showKbToast("⚠️ ลบเพลงไม่สำเร็จ กรุณาลองอีกครั้ง");
                            console.error("TermQ remove queued track:", err);
                        }
                    });
                }
                frag.appendChild(li);
            });
            elQueueList.appendChild(frag);
            hasRenderedQueueOnce = true;
        }

        // Minimal-API Search + Keyboard Selection
        async function fetchYouTubeOEmbed(videoId) {
            if (!videoId) return null;
            try {
                const url = `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&format=json`;
                const response = await fetch(url);
                if (!response.ok) return null;
                const data = await response.json();
                const authorName = decodeHtmlEntities(data.author_name || "");
                return {
                    videoId: String(videoId),
                    title: decodeHtmlEntities(data.title || ""),
                    author_name: authorName,
                    channel: authorName
                };
            } catch (error) {
                console.warn("[TermQ] YouTube oEmbed lookup failed:", error);
                return null;
            }
        }

        function updateSearchHighlight() {
            const rows = elSearchResults.querySelectorAll(".search-row");
            rows.forEach((row, i) => {
                const isSel = i === selectedSearchIndex;
                row.classList.toggle("kb-selected", isSel);
                if (isSel) {
                    row.scrollIntoView({ block: "nearest" });
                }
            });
        }

        let searchPopoverHideTimer = null;
        function setSearchPopoverVisible(visible) {
            clearTimeout(searchPopoverHideTimer);
            if (visible) {
                elSearchPopover.hidden = false;
                requestAnimationFrame(() => elSearchPopover.classList.add("is-open"));
                return;
            }
            elSearchPopover.classList.remove("is-open");
            searchPopoverHideTimer = setTimeout(() => {
                if (!elSearchPopover.classList.contains("is-open")) elSearchPopover.hidden = true;
            }, 190);
        }

        function closeSearchPopoverAndReset() {
            setSearchPopoverVisible(false);
            elSearchSticky?.classList.remove("is-expanded-manual");
            selectedSearchIndex = -1;
            updateSearchHighlight();
        }

        async function previewFreeSearch(queryText) {
            const q = queryText.trim();
            elSearchClearBtn.hidden = !q;
            elCacheBadge.hidden = true;
            if (elCacheRefreshBtn) elCacheRefreshBtn.hidden = true;
            searchKeyboardNavActive = false;
            selectedSearchIndex = -1;

            const check = canUserAddSong();
            renderSearchQuotaError(check);

            if (!q) {
                const recentHits = searchLocalSuggestions("", { livePreview: false });
                elCatalogLabel.textContent = recentHits.length
                    ? `เพลงที่เคยเล่นและในคลัง (${recentHits.length.toLocaleString("th-TH")})`
                    : "พิมพ์ชื่อเพลงเพื่อค้นหา";
                elCacheBadge.hidden = recentHits.length === 0;
                renderSearchItems(recentHits, check.ok);
                return;
            }

            const directId = extractYouTubeId(q);
            if (directId) {
                elCatalogLabel.textContent = "พบลิงก์ YouTube";
                elCacheBadge.hidden = true;
                const meta = await fetchYouTubeOEmbed(directId);
                renderSearchItems(meta ? [meta] : [], check.ok);
                return;
            }

            const freeHits = searchLocalSuggestions(q);
            if (freeHits.length > 0) {
                elCatalogLabel.textContent = "เพลงที่เคยเล่น/ค้นหาในห้อง";
                elCacheBadge.hidden = true;
                renderSearchItems(freeHits, check.ok);
            } else {
                elCatalogLabel.textContent = "ไม่พบเพลงในประวัติ พิมพ์ชื่อเพลงเพื่อค้นหา";
                currentSearchItems = [];
                elSearchResults.innerHTML = "";
            }
        }

        async function performFullYouTubeSearch(queryText, { forceRefresh = false } = {}) {
            const q = String(queryText || "").trim();
            if (isAndroidDevice || IS_IOS_DEVICE) elSearchInput.blur();
            const queryKey = normalizeQueryKey(q);
            const isSameQueryAsRendered = Boolean(queryKey && queryKey === lastRenderedSearchQueryKey);
            const previousItems = forceRefresh && isSameQueryAsRendered ? [...currentSearchItems] : [];
            if (!isSameQueryAsRendered) {
                currentSearchItems = [];
                elSearchResults.innerHTML = "";
            }
            const reqId = ++searchRequestId;
            activeSearchController?.abort();
            const controller = new AbortController();
            activeSearchController = controller;
            const isCurrent = () => reqId === searchRequestId && !controller.signal.aborted;
            setSearchPopoverVisible(true);
            elSearchClearBtn.hidden = !q;
            elCacheBadge.hidden = true;
            const canShowRefresh = q.length >= 2 && !extractYouTubeId(q);
            if (elCacheRefreshBtn) {
                elCacheRefreshBtn.hidden = !canShowRefresh;
                if (canShowRefresh) {
                    elCacheRefreshBtn.disabled = true;
                    elCacheRefreshBtn.classList.toggle("is-loading", true);
                }
            }
            if (forceRefresh) state.apiQuotaExhausted = false;
            selectedSearchIndex = -1;
            const check = canUserAddSong();
            renderSearchQuotaError(check);
            const showStatus = message => {
                elCatalogLabel.textContent = message;
                elSearchResults.innerHTML = '<li style="padding:10px;color:var(--muted);"></li>';
                elSearchResults.firstElementChild.textContent = message;
            };
            if (!q) { await previewFreeSearch(""); return; }
            if (q.length < 2 && !extractYouTubeId(q)) { showStatus("พิมพ์อย่างน้อย 2 ตัวอักษรเพื่อค้นหา"); return; }
            elSearchSubmitBtn.disabled = true;
            showStatus("กำลังค้นหาบน YouTube...");
            try {
                const directId = extractYouTubeId(q);
                if (directId) {
                    const meta = await fetchYouTubeOEmbed(directId);
                    if (!isCurrent()) return;
                    elCatalogLabel.textContent = "พบลิงก์ YouTube";
                    lastFullSearchQuery = q
                    renderSearchItems([meta], check.ok, queryKey);
                    return;
                }
                const searchQuery = q;
                const qKey = safeKey(q);
                const localHitRaw = forceRefresh ? null : readLocalSearchCache(qKey);
                const localHit = localHitRaw;
                const localCacheIsStale = Array.isArray(localHit) && localHit.length > 0 && localHit.length < 5;
                if (Array.isArray(localHit) && localHit.length >= 5) {
                    if (!isCurrent()) return;
                    elCacheBadge.hidden = true;
                    if (elCacheRefreshBtn) elCacheRefreshBtn.hidden = false;
                    if (!localHit.length) showStatus("ไม่พบเพลงที่ตรงกับคำค้นหา");
                    else { elCatalogLabel.textContent = `ผลการค้นหาจากแคชในเครื่อง (${localHit.length})`; lastFullSearchQuery = searchQuery;
                    renderSearchItems(localHit, check.ok, queryKey); }
                    return;
                }
                const sharedHitRaw = forceRefresh || localCacheIsStale ? null : await readSharedSearchCache(qKey);
                const sharedHit = sharedHitRaw;
                if (!isCurrent()) return;
                if (Array.isArray(sharedHit) && sharedHit.length >= 5) {
                    writeLocalSearchCache(qKey, sharedHit);
                    elCacheBadge.hidden = true;
                    if (elCacheRefreshBtn) elCacheRefreshBtn.hidden = false;
                    if (!sharedHit.length) showStatus("ไม่พบเพลงที่ตรงกับคำค้นหา");
                    else { elCatalogLabel.textContent = `ผลการค้นหาจากแคชส่วนกลาง (${sharedHit.length})`; lastFullSearchQuery = searchQuery;
                    renderSearchItems(sharedHit, check.ok, queryKey); }
                    return;
                }
                const showLocalFallback = () => {
                    const fallback = searchLocalSuggestions(q, {livePreview:false});
                    if (fallback.length) {
                        if (elCacheRefreshBtn) elCacheRefreshBtn.hidden = q.length < 2 || Boolean(extractYouTubeId(q));
                        elCatalogLabel.textContent = `ผลการค้นหาจากประวัติ/คลังเพลง (${fallback.length})`;
                        elCacheBadge.hidden = true;
                        lastFullSearchQuery = searchQuery
                    renderSearchItems(fallback, check.ok, queryKey);
                        return true;
                    }
                    return false;
                };
                if (state.apiQuotaExhausted) {
                    if (forceRefresh) showStatus("ค้นหาใหม่บน YouTube ไม่สำเร็จ — โควตาค้นหาวันนี้เต็มแล้ว");
                    else if (!showLocalFallback()) showStatus("โควตาค้นหา YouTube วันนี้เต็มแล้ว — วางลิงก์ YouTube ในช่องค้นหาได้โดยตรง");
                    return;
                }
                const apiItems = await callYouTubeSearchApi(searchQuery, 50, { forAutoDj: false, signal: controller.signal });
                const items = apiItems;
                if (!isCurrent()) return;
                if (!Array.isArray(items) || !items.length) {
                    if (forceRefresh && Array.isArray(items) && items.length === 0 && previousItems.length > 0) {
                        currentSearchItems = previousItems;
                        elCatalogLabel.textContent = `แสดงรายการเดิม (${previousItems.length})`;
                        renderSearchItems(previousItems, check.ok, queryKey);
                        showKbToast("ไม่พบเพลงใหม่เพิ่มเติม — แสดงรายการเดิม");
                        return;
                    }
                    if (forceRefresh) {
                        showStatus(items === null && state.apiQuotaExhausted
                            ? "ค้นหาใหม่บน YouTube ไม่สำเร็จ — โควตาค้นหาวันนี้เต็มแล้ว"
                            : (items === null ? "ค้นหาใหม่บน YouTube ไม่สำเร็จ — เชื่อมต่อไม่ได้ กรุณาลองอีกครั้ง" : "ไม่พบเพลงที่ตรงกับคำค้นหานี้"));
                    } else if (!showLocalFallback()) {
                        showStatus(items === null && state.apiQuotaExhausted ? "โควตาค้นหา YouTube วันนี้เต็มแล้ว" : (items === null ? "ค้นหาเพลงไม่สำเร็จ ลองอีกครั้ง" : "ไม่พบเพลงที่ตรงกับคำค้นหานี้"));
                    }
                    return;
                }
                writeLocalSearchCache(qKey, items);
                writeSharedSearchCache(qKey, items);
                if (!isCurrent()) return;
                elCatalogLabel.textContent = `ผลการค้นหาใหม่จาก YouTube (${items.length})`;
                lastFullSearchQuery = searchQuery;
                renderSearchItems(items, check.ok, queryKey);
            } catch (err) {
                if (!isCurrent()) return;
                console.error("TermQ YouTube search failed:", err);
                if (forceRefresh) {
                    showStatus("ค้นหาใหม่บน YouTube ไม่สำเร็จ — เชื่อมต่อไม่ได้ กรุณาลองอีกครั้ง");
                    currentSearchItems = [];
                } else {
                    const fallbackQuery = q;
                    const fallback = searchLocalSuggestions(q, {livePreview:false});
                    if (fallback.length) {
                        elCatalogLabel.textContent = `ผลการค้นหาจากประวัติ/คลังเพลง (${fallback.length})`;
                        elCacheBadge.hidden = true;
                        lastFullSearchQuery = fallbackQuery;
                        renderSearchItems(fallback, check.ok, queryKey);
                    } else {
                        showStatus(err?.message === "ค้นหาช้าเกินไป ลองกดค้นหาอีกครั้ง" ? err.message : (err?.message || "ค้นหาไม่สำเร็จ"));
                    }
                    currentSearchItems = fallback;
                }
            } finally {
                if (reqId === searchRequestId) {
                    elSearchSubmitBtn.disabled = false;
                    if (elCacheRefreshBtn) {
                        elCacheRefreshBtn.disabled = false;
                        elCacheRefreshBtn.classList.remove("is-loading");
                    }
                    if (activeSearchController === controller) activeSearchController = null;
                }
            }
        }

        function setQueueActionIcon(button, status, label, options = {}) {
            if (!button) return;
            const icons = {
                add: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h12"/><path d="M4 11h12"/><path d="M4 16h7"/><path d="M18 13v6"/><path d="M15 16h6"/></svg>',
                added: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h12"/><path d="M4 11h10"/><path d="M4 16h6"/><path d="m14 16 2.5 2.5L21 14"/></svg>',
                locked: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m5.6 5.6 12.8 12.8"/></svg>',
                clock: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="M12 7v5l3 2"></path></svg>',
                loading: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a9 9 0 1 0 9 9"></path></svg>'
            };
            const textByStatus = { add: "เพิ่มคิว", added: "อยู่ในคิว", locked: "เต็มโควตา", clock: "คูลดาวน์", loading: "กำลังเพิ่ม..." };
            const icon = icons[status] || icons.locked;
            button.innerHTML = options.showText ? icon + "<span>" + (textByStatus[status] || label) + "</span>" : icon;
            button.dataset.queueStatus = status;
            button.setAttribute("aria-label", label);
            button.title = label;
        }

        function renderSearchQuotaError(check) {
            elSearchQuotaError.hidden = check.ok;
            if (check.ok) { elSearchQuotaError.innerHTML = ""; return; }
            const rec = getMyRecord();
            const isCooldown = Boolean(rec && rec.cooldownUntil && getServerNow() < rec.cooldownUntil);
            const icon = isCooldown
                ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="M12 7v5l3 2"></path></svg>'
                : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m5.6 5.6 12.8 12.8"/></svg>';
            const prefix = isCooldown ? "สัญลักษณ์นี้คือติดคูลดาวน์ — " : "สัญลักษณ์นี้คือเต็มโควตา — ";
            elSearchQuotaError.innerHTML = icon + "<span>" + prefix + escapeHtml(check.reason) + "</span>";
        }

        async function selectAndEnqueueSearchItem(item, button) {
            if (!item || !item.videoId) {
                showKbToast("⚠️ ไม่พบข้อมูลเพลง กรุณาลองค้นหาใหม่");
                return false;
            }
            if (button && button.disabled) return false;

            if (document.activeElement === elSearchInput && (isAndroidDevice || IS_IOS_DEVICE || !searchKeyboardNavActive)) {
                elSearchInput.blur();
            }

            const row = button && button.closest(".search-row");
            if (row) {
                row.classList.remove("is-added-pop");
                void row.offsetWidth;
                row.classList.add("is-added-pop");
                clearTimeout(row._popTimer);
                row._popTimer = setTimeout(() => row.classList.remove("is-added-pop"), 380);
            }
            if (button) {
                button.disabled = true;
                setQueueActionIcon(button, "loading", "กำลังเพิ่มเพลง");
            }

            try {
                const added = await enqueueTrack(item, { fromSearchSelection: true });
                if (button) {
                    const duplicate = isTrackAlreadyInRoom(item.videoId);
                    const check = canUserAddSong();
                    const status = added ? "added" : duplicate ? "added" : check.ok ? "add" : "locked";
                    const label = added ? "เพิ่มเพลงแล้ว" : duplicate ? "เพลงนี้อยู่ในคิวหรือกำลังเล่นอยู่แล้ว" : check.ok ? "เพิ่มเพลงเข้าคิว" : check.reason;
                    setQueueActionIcon(button, status, label);
                    button.disabled = duplicate || !check.ok;
                    button.classList.toggle("is-duplicate", Boolean(duplicate));
                    button.classList.toggle("is-quota-locked", !check.ok && !duplicate);
                    if (row) row.classList.toggle("search-row-locked", duplicate || !check.ok);
                }
                refreshSearchQuotaControls();
                return added;
            } catch (error) {
                console.error("[TermQ] Search result enqueue failed:", error);
                if (button) {
                    button.disabled = false;
                    setQueueActionIcon(button, "add", "เพิ่มเพลงเข้าคิว");
                }
                showKbToast("⚠️ เพิ่มเพลงไม่สำเร็จ กรุณาลองอีกครั้ง");
                return false;
            }
        }

        function formatCompactViewCount(value) {
            const count = Number(value) || 0;
            if (count >= 1e9) return (count / 1e9).toFixed(count >= 1e10 ? 0 : 1).replace(/\\.0$/, "") + "B";
            if (count >= 1e6) return (count / 1e6).toFixed(count >= 1e7 ? 0 : 1).replace(/\\.0$/, "") + "M";
            if (count >= 1e3) return (count / 1e3).toFixed(count >= 1e4 ? 0 : 1).replace(/\\.0$/, "") + "K";
            return String(count);
        }

        function renderSearchItems(items, canAdd, queryKey = "") {
            currentSearchItems = items || [];
            if (queryKey) lastRenderedSearchQueryKey = queryKey;
            selectedSearchIndex = -1;
            searchKeyboardNavActive = false;
            elSearchResults.innerHTML = "";
            elSearchResults.scrollTop = 0;

            if (!currentSearchItems.length) {
                elSearchResults.innerHTML = `<li style="padding:8px; color:var(--muted);">ไม่พบเพลงที่ค้นหา</li>`;
                return;
            }

            const frag = document.createDocumentFragment();
            currentSearchItems.forEach((item, idx) => {
                const duration = Number(item.durationSec) > 0 ? Math.floor(item.durationSec / 60) + ":" + String(Math.floor(item.durationSec % 60)).padStart(2, "0") : "";
                const views = Number(item.viewCount) > 0 ? formatCompactViewCount(item.viewCount) + " วิว" : "";
                const meta = [item.channel || "", duration, views].filter(Boolean).join(" • ");
                const li = document.createElement("li");
                li.className = "search-row";
                li.innerHTML = `
          <div class="search-thumb"><img src="${getThumbUrl(item.videoId)}" data-video-id="${item.videoId}" alt="${escapeHtml(item.title)}" draggable="false" loading="lazy" decoding="async"></div>
          <div class="search-info">
            <p class="search-title">${escapeHtml(item.title)}</p>
            <p class="search-meta">${escapeHtml(meta)}</p>
          </div>
          <button type="button" class="btn btn-primary btn-queue-sm" aria-label="เพิ่มเพลงเข้าคิว" title="${canAdd ? "เพิ่มเพลงเข้าคิว" : "ตรวจสอบโควตาเมื่อกด"}"></button>
        `;
                li.addEventListener("mouseenter", () => {
                    searchKeyboardNavActive = false;
                    selectedSearchIndex = idx;
                    updateSearchHighlight();
                });
                const btn = li.querySelector("button");
                if (!isAndroidDevice && !IS_IOS_DEVICE) {
                    btn.addEventListener("mousedown", (e) => e.preventDefault());
                }
                btn.addEventListener("click", (e) => {
                    e.stopPropagation();
                    selectAndEnqueueSearchItem(item, btn);
                });
                if (!isAndroidDevice && !IS_IOS_DEVICE) {
                    li.addEventListener("mousedown", (e) => e.preventDefault());
                }
                li.addEventListener("click", () => {
                    if (btn.disabled) { showKbToast(btn.title); return; }
                    selectAndEnqueueSearchItem(item, btn);
                });
                frag.appendChild(li);
            });
            elSearchResults.appendChild(frag);
            refreshSearchQuotaControls();
        }

        elSearchInput.addEventListener("focus", () => {
            searchKeyboardNavActive = false;
            if (!state.currentUser) { openNameModal(false); return; }
            setSearchPopoverVisible(true);
            if (elSearchInput.value.trim() === lastFullSearchQuery
                && lastFullSearchQuery !== "" && currentSearchItems.length > 0) return;
            previewFreeSearch(elSearchInput.value);
        });
        let searchPreviewTimer=null;
        const cancelSearchPreview=()=>{if(searchPreviewTimer!==null)clearTimeout(searchPreviewTimer);searchPreviewTimer=null;};
        elSearchInput.addEventListener("input",()=>{lastFullSearchQuery="";searchKeyboardNavActive=false;elSearchClearBtn.hidden=!elSearchInput.value.trim();setSearchPopoverVisible(true);cancelSearchPreview();searchPreviewTimer=setTimeout(()=>{searchPreviewTimer=null;previewFreeSearch(elSearchInput.value);},220);});
        elSearchInput.addEventListener("blur",cancelSearchPreview);
        const elSearchSticky=document.getElementById("search-sticky"),elSearchCollapseBtn=document.getElementById("search-collapse-btn"),elAppScrollShell=document.getElementById("app-scroll-shell");
        let searchScrollRaf=0;
        let searchCollapsedState=false;const updateSearchCollapse=()=>{searchScrollRaf=0;const root=document.documentElement;const desktopFixedSearch=window.matchMedia("(min-width: 960px) and (hover: hover) and (pointer: fine)").matches&&!root.classList.contains("is-ipad")&&!root.classList.contains("is-android")&&!root.classList.contains("is-smart-tv");if(desktopFixedSearch){searchCollapsedState=false;elSearchSticky.classList.remove("is-collapsed","is-expanded-manual");return;}const top=Math.max(window.scrollY||0,elAppScrollShell?.scrollTop||0);if(top<70){searchCollapsedState=false;elSearchSticky.classList.remove("is-collapsed","is-expanded-manual");return;}if(top>140)searchCollapsedState=true;if(searchCollapsedState&&elSearchPopover.hidden&&!elSearchSticky.classList.contains("is-expanded-manual"))elSearchSticky.classList.add("is-collapsed");else if(!searchCollapsedState)elSearchSticky.classList.remove("is-collapsed");};
        const queueSearchCollapseUpdate=()=>{if(!searchScrollRaf)searchScrollRaf=requestAnimationFrame(updateSearchCollapse);};
        window.addEventListener("scroll",queueSearchCollapseUpdate,{passive:true});elAppScrollShell?.addEventListener("scroll",queueSearchCollapseUpdate,{passive:true});
        elSearchCollapseBtn?.addEventListener("click",()=>{elSearchSticky.classList.add("is-expanded-manual");elSearchSticky.classList.remove("is-collapsed");if(state.currentUser){setSearchPopoverVisible(true);void previewFreeSearch(elSearchInput.value);}if(isAndroidDevice)setTimeout(()=>elSearchInput.focus({preventScroll:true}),180);else elSearchInput.focus({preventScroll:true});});
        document.addEventListener("pointerdown",event=>{if(!elSearchSticky.contains(event.target)&&elSearchSticky.classList.contains("is-expanded-manual")){setSearchPopoverVisible(false);elSearchSticky.classList.remove("is-expanded-manual");queueSearchCollapseUpdate();}});
        document.addEventListener("keydown",event=>{if(event.key==="Escape"&&elSearchSticky.classList.contains("is-expanded-manual")){elSearchSticky.classList.remove("is-expanded-manual");queueSearchCollapseUpdate();}});
        queueSearchCollapseUpdate();
        elSearchInput.addEventListener("keydown", (e) => {
            if (e.key === "ArrowDown") {
                if (currentSearchItems.length > 0) {
                    e.preventDefault();
                    searchKeyboardNavActive = true;
                    setSearchPopoverVisible(true);
                    selectedSearchIndex = (selectedSearchIndex + 1) % currentSearchItems.length;
                    updateSearchHighlight();
                }
                return;
            }
            if (e.key === "ArrowUp") {
                if (currentSearchItems.length > 0) {
                    e.preventDefault();
                    searchKeyboardNavActive = true;
                    setSearchPopoverVisible(true);
                    selectedSearchIndex = selectedSearchIndex <= 0 ? currentSearchItems.length - 1 : selectedSearchIndex - 1;
                    updateSearchHighlight();
                }
                return;
            }
            if (e.key === "Enter") {
                cancelSearchPreview();
                e.preventDefault();
                if (searchKeyboardNavActive && selectedSearchIndex >= 0 && selectedSearchIndex < currentSearchItems.length) {
                    selectAndEnqueueSearchItem(currentSearchItems[selectedSearchIndex], elSearchResults.querySelectorAll(".search-row")[selectedSearchIndex]?.querySelector("button"));
                } else {
                    performFullYouTubeSearch(elSearchInput.value);
                }
                searchKeyboardNavActive = false;
                return;
            }
            if (e.key === "Escape") {
                cancelSearchPreview();
                e.preventDefault();
                closeSearchPopoverAndReset();
                elSearchInput.blur();
            }
        });
        elSearchSubmitBtn.addEventListener("click", () => {
            if (!state.currentUser) { openNameModal(false); return; }
            performFullYouTubeSearch(elSearchInput.value);
        });
        if (elCacheRefreshBtn) elCacheRefreshBtn.addEventListener("click", () => {
            performFullYouTubeSearch(elSearchInput.value, { forceRefresh: true });
        });
        elSearchPopoverClose.addEventListener("click", () => {
            lastFullSearchQuery = "";
            closeSearchPopoverAndReset();
            if (elCacheRefreshBtn) elCacheRefreshBtn.hidden = true;
            elSearchInput.value = "";
            elSearchClearBtn.hidden = true;
            elCacheBadge.hidden = true;
            currentSearchItems = [];
            selectedSearchIndex = -1;
            elSearchResults.innerHTML = "";
            elSearchInput.blur();
        });
        elSearchClearBtn.addEventListener("click", () => {
            lastFullSearchQuery = "";
            elSearchInput.value = "";
            if (elCacheRefreshBtn) elCacheRefreshBtn.hidden = true;
            elSearchClearBtn.hidden = true;
            elCacheBadge.hidden = true;
            currentSearchItems = [];
            selectedSearchIndex = -1;
            elSearchResults.innerHTML = "";
            elSearchInput.focus({ preventScroll:true });
        });
        document.addEventListener("click", (e) => {
            if (!elSearchArea.contains(e.target)) closeSearchPopoverAndReset();
        });

        // Custom Link Modal
        let oembedTimer = null;
        function openCustomModal() {
            if (!state.currentUser) { openNameModal(false); return; }
            closeSearchPopoverAndReset();
            elForm.reset();
            state.pendingCustomTrack = null;
            elPreviewStrip.hidden = true;
            const check = canUserAddSong();
            elSubmitBtn.disabled = !check.ok;
            elFormError.hidden = check.ok;
            elFormError.textContent = check.ok ? "" : check.reason;
            elModal.classList.add("open");
            setTimeout(() => elUrlInput.focus(), 50);
        }
        function closeCustomModal() { elModal.classList.remove("open"); }

        if (elOpenCustomBtn) elOpenCustomBtn.addEventListener("click", openCustomModal);
        elCloseModalBtn.addEventListener("click", closeCustomModal);
        elCancelModalBtn.addEventListener("click", closeCustomModal);
        elModal.addEventListener("click", (e) => { if (e.target === elModal) closeCustomModal(); });

        elUrlInput.addEventListener("input", () => {
            clearTimeout(oembedTimer);
            const videoId = extractYouTubeId(elUrlInput.value);
            if (!videoId) {
                elPreviewStrip.hidden = true;
                state.pendingCustomTrack = null;
                return;
            }
            elPreviewImg.src = getThumbUrl(videoId);
            elPreviewStatus.textContent = "กำลังดึงชื่อเพลงจาก YouTube...";
            elPreviewStrip.hidden = false;

            oembedTimer = setTimeout(async () => {
                const meta = await fetchYouTubeOEmbed(videoId);
                state.pendingCustomTrack = meta;
                elPreviewStatus.textContent = meta
                    ? `${meta.title} • ${meta.channel}`
                    : "ดึงข้อมูลจาก YouTube ไม่สำเร็จ กรุณาลองอีกครั้ง";
            }, 250);
        });

        elForm.addEventListener("submit", async (e) => {
            e.preventDefault();
            const videoId = extractYouTubeId(elUrlInput.value);
            if (!videoId) {
                elFormError.textContent = "กรุณาวางลิงก์ YouTube ให้ถูกต้อง";
                elFormError.hidden = false;
                return;
            }
            elSubmitBtn.disabled = true;
            const track = state.pendingCustomTrack && state.pendingCustomTrack.videoId === videoId
                ? state.pendingCustomTrack
                : await fetchYouTubeOEmbed(videoId);

            if (!track) {
                elFormError.textContent = "ดึงข้อมูลจาก YouTube ไม่สำเร็จ กรุณาลองอีกครั้ง";
                elFormError.hidden = false;
                elSubmitBtn.disabled = false;
                return;
            }

            if (await enqueueTrack(track)) {
                closeCustomModal();
            } else {
                elSubmitBtn.disabled = false;
            }
        });

        // =========================================================
        // Global Keyboard-Only Controller (Works with Thai/EN layout)
        // =========================================================
        // Keyboard-only pool navigation, including when the search input owns focus.
        function setAutoDjPoolKeyboardSelection(nextIndex) {
            const rows = Array.from(elAutoDjPoolList?.querySelectorAll(".autodj-pool-item") || [])
                .filter(row => row.getClientRects().length > 0);
            if (!rows.length) { autoDjPoolKeyboardIndex = -1; return; }
            autoDjPoolKeyboardIndex = Math.max(0, Math.min(rows.length - 1, nextIndex));
            rows.forEach((row, index) => row.classList.toggle("kb-selected", index === autoDjPoolKeyboardIndex));
            rows[autoDjPoolKeyboardIndex]?.scrollIntoView({ block: "nearest" });
        }

        const kbHelpModal = document.getElementById("kb-help-modal");
        const kbHelpOpenButton = document.getElementById("kb-help-open");
        const kbHelpCloseButton = document.getElementById("kb-help-close");
        function openKbHelpModal() {
            if (!kbHelpModal) return;
            kbHelpModal.classList.add("open");
            requestAnimationFrame(() => kbHelpCloseButton?.focus());
        }
        function closeKbHelpModal() {
            if (!kbHelpModal) return;
            kbHelpModal.classList.remove("open");
            kbHelpOpenButton?.focus({ preventScroll: true });
        }
        kbHelpOpenButton?.addEventListener("click", openKbHelpModal);
        kbHelpCloseButton?.addEventListener("click", closeKbHelpModal);
        kbHelpModal?.addEventListener("click", event => {
            if (event.target === kbHelpModal) closeKbHelpModal();
        });

        document.addEventListener("keydown", (e) => {
            if (e.ctrlKey || e.metaKey || e.altKey) return;
            const activeEl = document.activeElement;
            const isTyping = Boolean(activeEl && (
                activeEl.tagName === "INPUT" ||
                activeEl.tagName === "TEXTAREA" ||
                activeEl.tagName === "SELECT" ||
                activeEl.isContentEditable
            ));
            const poolOpen = Boolean(elAutoDjPoolModal && !elAutoDjPoolModal.hidden);
            const helpOpen = Boolean(kbHelpModal?.classList.contains("open"));

            if (poolOpen) {
                if (e.key === "Escape" || e.code === "KeyA") {
                    e.preventDefault();
                    closeAutoDjPoolModal();
                    return;
                }
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                    e.preventDefault();
                    const rows = Array.from(elAutoDjPoolList?.querySelectorAll(".autodj-pool-item") || [])
                        .filter(row => row.getClientRects().length > 0);
                    if (rows.length) {
                        const next = autoDjPoolKeyboardIndex < 0
                            ? (e.key === "ArrowDown" ? 0 : rows.length - 1)
                            : autoDjPoolKeyboardIndex + (e.key === "ArrowDown" ? 1 : -1);
                        setAutoDjPoolKeyboardSelection((next + rows.length) % rows.length);
                    }
                    return;
                }
                if (e.key === "Enter" && autoDjPoolKeyboardIndex >= 0) {
                    const row = elAutoDjPoolList?.querySelectorAll(".autodj-pool-item")[autoDjPoolKeyboardIndex];
                    const addButton = row?.querySelector(".autodj-pool-add");
                    if (addButton && !addButton.disabled) {
                        e.preventDefault();
                        addButton.click();
                    }
                    return;
                }
                return;
            }

            if (e.key === "Escape") {
                const psStage = document.getElementById("player-stage");
                const roomModal = document.getElementById("room-modal");
                const membersModal = document.getElementById("members-modal");
                if (helpOpen) {
                    e.preventDefault();
                    closeKbHelpModal();
                    return;
                }
                if (roomModal?.classList.contains("open")) {
                    e.preventDefault();
                    roomModal.classList.remove("open");
                    return;
                }
                if (membersModal?.classList.contains("open")) {
                    e.preventDefault();
                    membersModal.classList.remove("open");
                    return;
                }
                if (elModal.classList.contains("open")) {
                    e.preventDefault();
                    closeCustomModal();
                    return;
                }
                if (elNameModal.classList.contains("open")) {
                    if (state.currentUser) {
                        e.preventDefault();
                        closeNameModal();
                    }
                    return;
                }
                if (!elLightbox.hidden) {
                    e.preventDefault();
                    elLightbox.hidden = true;
                    elLightboxImg.src = "";
                    return;
                }
                if (!elSearchPopover.hidden) {
                    e.preventDefault();
                    closeSearchPopoverAndReset();
                    return;
                }
                if (psStage?.classList.contains("is-pseudo-fullscreen")) {
                    e.preventDefault();
                    psStage.classList.remove("is-pseudo-fullscreen");
                    updateFullscreenButton();
                    return;
                }
                if (isTyping) {
                    e.preventDefault();
                    activeEl.blur();
                    showKbToast("ออกจากช่องพิมพ์แล้ว (ใช้คีย์ลัดได้เลย)");
                }
                return;
            }

            if (!elLightbox.hidden) return;
            if (helpOpen) {
                if (e.code === "KeyH" || (e.key === "?" && e.code === "Slash")) {
                    e.preventDefault();
                    closeKbHelpModal();
                }
                return;
            }
            if (document.querySelector(".modal-backdrop.open")) {
                if (e.code === "KeyG" && document.getElementById("room-modal")?.classList.contains("open")) {
                    document.getElementById("room-modal").classList.remove("open");
                } else if (e.code === "KeyU" && document.getElementById("members-modal")?.classList.contains("open")) {
                    document.getElementById("members-modal").classList.remove("open");
                }
                return;
            }

            if (isTyping) return;

            if (e.key === "/" || e.code === "Slash" || e.code === "NumpadDivide") {
                e.preventDefault();
                if (!state.currentUser) { openNameModal(false); return; }
                setSearchPopoverVisible(true);
                elSearchInput.focus();
                elSearchInput.select();
                return;
            }

            if (e.code === "Digit1" || e.code === "Numpad1") {
                e.preventDefault();
                if (!state.currentUser) { openNameModal(false); return; }
                const panel = document.getElementById("chat-panel");
                if (panel?.classList.contains("is-collapsed")) chatCollapseToggle?.click();
                closeSearchPopoverAndReset();
                requestAnimationFrame(() => {
                    elChatTextInput?.scrollIntoView({ behavior: "smooth", block: "center" });
                    elChatTextInput?.focus();
                });
                showKbToast("💬 เข้าช่องแชทแล้ว (กด Esc เพื่อออก)");
                return;
            }

            if (e.code === "Digit2" || e.code === "Numpad2") {
                e.preventDefault();
                openCustomModal();
                return;
            }

            if (e.code === "KeyA") {
                e.preventDefault();
                autoDjPoolKeyboardIndex = -1;
                openAutoDjPoolModal();
                requestAnimationFrame(() => elAutoDjPoolSearch?.focus());
                return;
            }

            if (e.code === "KeyL") {
                e.preventDefault();
                setLyricsOpen(!lyricsOpen, state.nowPlaying);
                showKbToast(lyricsOpen ? "🎤 เปิดเนื้อเพลงแล้ว" : "🎤 ปิดเนื้อเพลงแล้ว");
                return;
            }

            if (e.code === "KeyQ") {
                e.preventDefault();
                queueCollapseToggle?.click();
                showKbToast(queuePanel?.classList.contains("is-collapsed") ? "คิวเพลงถูกย่อแล้ว" : "แสดงคิวเพลงแล้ว");
                return;
            }

            if (e.code === "KeyC") {
                e.preventDefault();
                chatCollapseToggle?.click();
                showKbToast(chatPanel?.classList.contains("is-collapsed") ? "แชทถูกย่อแล้ว" : "แสดงแชทแล้ว");
                return;
            }

            if (e.code === "KeyR") {
                e.preventDefault();
                if (chatPanel?.classList.contains("is-collapsed")) chatCollapseToggle?.click();
                if(chatRecorder&&chatRecorder.state!=="inactive")stopChatRecording(false,true);
                else requestAnimationFrame(() => elChatVoiceBtn?.click());
                return;
            }

            if (e.code === "KeyJ" || e.code === "KeyK") {
                const track = state.nowPlaying;
                if (!track || !(track.isAutoDj || isCurrentTrackController(track))) {
                    showKbToast("เพลงนี้ไม่มีสิทธิ์เลื่อนเวลา");
                    return;
                }
                e.preventDefault();
                const current = ytPlayer && ytPlayerReady && typeof ytPlayer.getCurrentTime === "function"
                    ? Number(ytPlayer.getCurrentTime()) || 0
                    : getTargetPlaybackSec(track);
                commitSharedSeek(Math.max(0, current + (e.code === "KeyJ" ? -10 : 10)));
                return;
            }

            if (e.code === "KeyV") {
                e.preventDefault();
                const qualities = ["default", "hd1080", "hd720", "large", "medium"];
                const select = document.getElementById("quality-select");
                const current = select?.value || state.videoQuality || "default";
                const next = qualities[(qualities.indexOf(current) + 1 + qualities.length) % qualities.length];
                if (select) select.value = next;
                applyVideoQuality(next);
                const labels = { default: "Auto", hd1080: "1080p", hd720: "720p", large: "480p", medium: "360p" };
                showKbToast("📺 คุณภาพวิดีโอ: " + labels[next]);
                return;
            }

            if (e.code === "KeyG") {
                e.preventDefault();
                const modal = document.getElementById("room-modal");
                if (modal?.classList.contains("open")) modal.classList.remove("open");
                else document.getElementById("room-pill")?.click();
                return;
            }

            if (e.code === "KeyU") {
                e.preventDefault();
                const modal = document.getElementById("members-modal");
                if (modal?.classList.contains("open")) modal.classList.remove("open");
                else document.getElementById("members-pill")?.click();
                return;
            }

            if (e.code === "KeyN") {
                e.preventDefault();
                openNameModal(Boolean(state.currentUser));
                return;
            }

            if (e.code === "KeyT") {
                e.preventDefault();
                document.getElementById("theme-toggle-btn")?.click();
                showKbToast("สลับธีมแล้ว");
                return;
            }

            if (e.code === "KeyB") {
                e.preventDefault();
                document.getElementById("perf-toggle-btn")?.click();
                showKbToast("สลับโหมดประหยัดแบตแล้ว");
                return;
            }

            if (e.code === "KeyH" || (e.key === "?" && e.code === "Slash")) {
                e.preventDefault();
                openKbHelpModal();
                return;
            }

            if (e.key === "ArrowLeft") {
                e.preventDefault();
                handleManualSync();
                return;
            }
            if (e.key === "ArrowRight") {
                e.preventDefault();
                if (!state.nowPlaying) {
                    showKbToast("ยังไม่มีเพลงที่กำลังเล่น");
                    return;
                }
                toggleSkipVote(state.nowPlaying);
                return;
            }
            if (e.key === "ArrowDown" && currentSearchItems.length > 0 && elSearchPopover.hidden) {
                e.preventDefault();
                setSearchPopoverVisible(true);
                selectedSearchIndex = 0;
                updateSearchHighlight();
                return;
            }
            if (e.key === "+" || e.key === "=" || e.code === "Equal" || e.code === "NumpadAdd") {
                e.preventDefault();
                const nextVol = Math.min(100, (state.isMuted ? 0 : state.volume) + 5);
                setDeviceVolume(nextVol, nextVol === 0);
                showKbToast(getVolumeIcon(state.volume, state.isMuted) + " เสียง " + (state.isMuted ? 0 : state.volume) + "%");
                return;
            }
            if (e.key === "-" || e.code === "Minus" || e.code === "NumpadSubtract") {
                e.preventDefault();
                const nextVol = Math.max(0, (state.isMuted ? 0 : state.volume) - 5);
                setDeviceVolume(nextVol, nextVol === 0);
                showKbToast(getVolumeIcon(state.volume, state.isMuted) + " เสียง " + (state.isMuted ? 0 : state.volume) + "%");
                return;
            }
            if (e.code === "KeyM") {
                e.preventDefault();
                if (state.isMuted || (!isHardwareVolumeMobile && state.volume === 0)) {
                    const restore = isHardwareVolumeMobile ? 100 : (state.volume > 0 ? state.volume : 70);
                    setDeviceVolume(restore, false);
                    showKbToast(isHardwareVolumeMobile ? "🔊 เปิดเสียงแล้ว" : "🔊 เปิดเสียง (" + restore + "%)");
                } else {
                    setDeviceVolume(isHardwareVolumeMobile ? 100 : state.volume, true);
                    showKbToast("🔇 ปิดเสียงแล้ว");
                }
                return;
            }
            if (e.code === "KeyF") {
                e.preventDefault();
                togglePlayerFullscreen();
                return;
            }
            if (e.code === "Space" && state.nowPlaying && isCurrentTrackOwner(state.nowPlaying) && ytPlayer && ytPlayerReady) {
                e.preventDefault();
                const pState = typeof ytPlayer.getPlayerState === "function" ? ytPlayer.getPlayerState() : -1;
                if (pState === window.YT.PlayerState.PLAYING) {
                    ytPlayer.pauseVideo();
                    showKbToast("⏸ หยุดเพลงชั่วคราว");
                } else {
                    ytPlayer.playVideo();
                    showKbToast("▶️ เล่นเพลงต่อ");
                }
            }
        });

        // Keep the identity/status strip pinned independently from the sticky music search bar.
        const termqTopHeader = document.querySelector(".yt-header");
        const updateTermqHeaderHeight = () => {
            if (!termqTopHeader) return;
            document.documentElement.style.setProperty("--termq-header-height", `${Math.ceil(termqTopHeader.getBoundingClientRect().height)}px`);
        };
        updateTermqHeaderHeight();
        if (typeof ResizeObserver !== "undefined" && termqTopHeader) {
            new ResizeObserver(updateTermqHeaderHeight).observe(termqTopHeader);
        } else {
            window.addEventListener("resize", updateTermqHeaderHeight, { passive: true });
        }

        // Render initial UI
        document.getElementById("autodj-pool-open")?.addEventListener("click", openAutoDjPoolModal);
        document.getElementById("autodj-pool-close")?.addEventListener("click", closeAutoDjPoolModal);
        elAutoDjPlaylistForm?.addEventListener("submit", async event => {
            event.preventDefault(); if (!elAutoDjPlaylistInput || !elAutoDjPlaylistAddBtn) return;
            const value = elAutoDjPlaylistInput.value.trim(); if (!value) return;
            elAutoDjPlaylistAddBtn.disabled = true; elAutoDjPlaylistAddBtn.textContent = "กำลังเพิ่ม…";
            try {
                if (await addAutoDjCustomPlaylist(value)) {
                    elAutoDjPlaylistInput.value = "";
                    elAutoDjPlaylistInput.blur();
                }
            } catch (error) { console.warn("[TermQ] Playlist add failed:", error); }
            finally { elAutoDjPlaylistAddBtn.disabled = false; elAutoDjPlaylistAddBtn.textContent = "+ เพิ่มเพลย์ลิสต์"; }
        });
        elAutoDjPoolModal?.addEventListener("click", (event) => {
            if (event.target === elAutoDjPoolModal) closeAutoDjPoolModal();
        });
        elAutoDjPoolSearch?.addEventListener("input", renderAutoDjPoolList);
        document.addEventListener("keydown", (event) => {
            if (event.key === "Escape" && elAutoDjPoolModal && !elAutoDjPoolModal.hidden) closeAutoDjPoolModal();
        });
        renderNowPlaying(false);
        renderQueue();
        renderChat();
        initRoomUI();
        const missingRoom = missingRoomCode();
        if (missingRoom) showSystemBanner(`ไม่พบห้อง ${missingRoom} เลยพากลับห้องหลักให้`, false, 6000);
        if (state.currentUser) {
            closeNameModal();
            updateStatusUI();
        } else {
            openNameModal(false);
        }

        // Resume sync after tab/app switching, BFCache restore, focus or network return.
        let lastResumeResyncAtPerf = -Infinity;
        function resyncAfterForegroundReturn() {
            if (document.hidden) return;
            const nowPerf = performance.now();
            if (nowPerf - lastResumeResyncAtPerf < 450) return;
            lastResumeResyncAtPerf = nowPerf;
            updateStatusUI();
            if (db && getTodayDateKey() !== currentChatDateKey) subscribeTodayChat();
            if (db) resumeRoomForListener().catch(error => console.warn("[TermQ] Foreground room resume failed:", error));
            const track = state.nowPlaying;
            if (track && (!ytPlayer || !ytPlayerReady)) {
                // A suspended tab may return with the iframe/player lost. Recreate it
                // from the latest Firebase track instead of leaving a black player stage.
                if (!ytPlayer) {
                    currentLoadedInstanceId = null;
                    syncYouTubePlayer(false);
                } else {
                    scheduleTrackPlaybackRecovery(track.instanceId, 900);
                }
            } else if (track && ytPlayer && ytPlayerReady) {
                let playerAlive = true;
                try {
                    playerAlive = typeof ytPlayer.getPlayerState === "function"
                        && ytPlayer.getPlayerState() !== -999;
                } catch { playerAlive = false; }
                if (!playerAlive) {
                    console.warn("[TermQ] Player unavailable after foreground return; recreating.");
                    resetAndroidVolumeIpcState();
                    try { ytPlayer.destroy(); } catch { }
                    ytPlayer = null;
                    ytPlayerReady = false;
                    currentLoadedInstanceId = null;
                    syncYouTubePlayer(false);
                    // syncYouTubePlayer has recreated the iframe; do not continue this
                    // recovery pass with the old, destroyed player reference.
                    scheduleNextSyncTick();
                    return;
                }
                lockedStreakCount = 0;
                playerPlaybackRecoveryAttempts = 0;
                if (track.isPlaying) {
                    const playerState = typeof ytPlayer.getPlayerState === "function" ? ytPlayer.getPlayerState() : -1;
                    const target = getTargetPlaybackSec(track);
                    const current = Number(ytPlayer.getCurrentTime()) || 0;
                    const drift = Math.abs(current - target);
                    
                    if (playerState !== window.YT.PlayerState.PLAYING
                        && playerState !== window.YT.PlayerState.BUFFERING) {
                        try {
                            if (state.isMuted || state.volume <= 0) mutePlayerSafely();
                            ytPlayer.playVideo();
                        } catch { }
                        scheduleTrackPlaybackRecovery(track.instanceId, 500);
                    }
                    if (track.isPlaying) {
                        const resumeInstanceId = track.instanceId;
                        calibratePreciseServerClock().catch(() => {});
                        setTimeout(() => {
                            if (document.hidden || resumeRoomForListenerInProgress || !state.nowPlaying
                                || state.nowPlaying.instanceId !== resumeInstanceId
                                || !state.nowPlaying.isPlaying
                                || !ytPlayer || !ytPlayerReady) return;
                            const resumedTrack = state.nowPlaying;
                            const resumedState = typeof ytPlayer.getPlayerState === "function"
                                ? ytPlayer.getPlayerState() : -1;
                            const resumedTarget = getTargetPlaybackSec(resumedTrack);
                            const resumedDuration = getKnownTrackDurationSec(resumedTrack);
                            if (resumedDuration > 10 && resumedTarget >= resumedDuration - 1.5) {
                                recoverOverrunTrackTimeline(resumedTrack, resumedTarget, resumedDuration);
                                return;
                            }
                            const resumedCurrent = Number(ytPlayer.getCurrentTime()) || 0;
                            const resumedDrift = Math.abs(resumedCurrent - resumedTarget);
                            const trackAgeMs = getServerNow() - Number(resumedTrack.startedAt || 0);
                            if (trackAgeMs >= 4000
                                && (resumedDrift > SYNC_DEADBAND_SEC
                                    || resumedState !== window.YT.PlayerState.PLAYING)) {
                                convergeSyncToGreen({ silent: true, maxAttempts: 3 });
                            }
                        }, isAndroidDevice ? 900 : 280);
                    }
                    if (playerState === window.YT.PlayerState.PLAYING && drift <= 0.65) updateSyncIndicator(drift);
                } else {
                    const target = getTargetPlaybackSec(track), current = Number(ytPlayer.getCurrentTime()) || 0;
                    const pausedDuration = getKnownTrackDurationSec(track);
                    if (pausedDuration > 10 && target >= pausedDuration - 1.5) {
                        recoverOverrunTrackTimeline(track, target, pausedDuration);
                    } else if (Math.abs(current - target) > 0.55) { try { seekPlayerTo(target, true); } catch { }
                    } else {
                        updateSyncIndicator(Math.abs(current - target));
                    }
                }
            }
            scheduleNextSyncTick();
        }
        document.addEventListener("visibilitychange", () => {
            if (document.hidden) {
                releaseScreenWakeLock();
                savePlaybackCheckpointIfPlaying(true);
                if (presenceInitialized && onlinePresenceCount <= 1 && !hasOtherActiveRoomClients(45000)) pauseRoomForNoListeners();
                if (state.perfMode === "battery") stopSyncLoop();
                return;
            }
            syncScreenWakeLock();
            resyncAfterForegroundReturn();
        });
        window.addEventListener("pageshow", event => {
            syncScreenWakeLock();
            if (event.persisted) resyncAfterForegroundReturn();
        }, { passive: true });
        window.addEventListener("focus", () => {
            syncScreenWakeLock();
        }, { passive: true });
        window.addEventListener("online", () => {
            syncScreenWakeLock();
            resyncAfterForegroundReturn();
        }, { passive: true });
        document.addEventListener("pointerdown", () => {
            if (shouldHoldScreenWakeLock() && !screenWakeLockSentinel) requestScreenWakeLock();
        }, { passive: true });
        document.addEventListener("keydown", () => {
            if (shouldHoldScreenWakeLock() && !screenWakeLockSentinel) requestScreenWakeLock();
        }, { passive: true });
        document.addEventListener("fullscreenchange", updatePulseState);
        document.addEventListener("webkitfullscreenchange", updatePulseState);

        // เช็ครีเซ็ตแชทเที่ยงคืนแบบเบา ๆ ทุก 30 วินาที
        setInterval(() => {
            if (document.hidden || !db || !currentChatDateKey) return;
            if (getTodayDateKey() !== currentChatDateKey) {
                subscribeTodayChat();
            }
        }, 30000);

        // Connect Firebase safely
        try {
            const cfg = window.TERMQ_FIREBASE_CONFIG;
            if (!cfg) {
                throw new Error("ไม่พบค่า TERMQ_FIREBASE_CONFIG");
            }
            if (!cfg.apiKey || cfg.apiKey.includes("ใส่_API_KEY")) {
                throw new Error("ยังไม่ได้ใส่ Firebase apiKey ในบรรทัดที่ 11");
            }
            if (!cfg.appId || cfg.appId.includes("ใส่_APP_ID")) {
                throw new Error("ยังไม่ได้ใส่ Firebase appId ในบรรทัดที่ 17");
            }

            const fbApp = initializeApp(cfg);
            const database = getDatabase(fbApp);
            const fb = { ref, get, set, update, remove, onValue, runTransaction, serverTimestamp };
            // Lazy cleanup before validating the requested room.
            await cleanupExpiredRooms(database, fb, getServerNow()).catch(error => console.warn("[TermQ] Expired room cleanup failed:", error));
            // ห้องที่ไม่มีจริง: อย่าเขียนข้อมูลใด ๆ แล้วรอให้หน้าเปลี่ยนไปห้องหลัก
            if (ROOM_ID && !(await ensureCurrentRoom(database, fb))) await new Promise(() => {});
            db = database;
            connectRooms({ db, fb, clientId: termqClientId, getServerNow, getUserName: () => state.currentUser, leaveCurrentRoom: leaveCurrentRoomPresence });

            // Pre-warm the Auto-DJ pool in the background; do not block page startup.

            onValue(ref(db, ".info/serverTimeOffset"), (snap) => {
                updateServerClockOffset(snap.val());
                serverClockReady = true;
                subscribeTodayChat();
                if (state.nowPlaying && performance.now() - lastInitialJoinSyncAt > 4500) {
                    const playing = ytPlayer && ytPlayerReady && typeof ytPlayer.getPlayerState === "function"
                        && ytPlayer.getPlayerState() === window.YT.PlayerState.PLAYING;
                    const drift = playing ? Math.abs(getInterpolatedPlayerTime() - getTargetPlaybackSec(state.nowPlaying)) : Infinity;
                    if (!playing || drift > 1.2) {
                        lockedStreakCount = 0;
                        applyViewerSync(true);
                    }
                }
                scheduleNextSyncTick();
            }, handleFirebaseListenerError(".info/serverTimeOffset"));

            subscribeTodayChat();

            // Shared discovered songs: keep the Auto-DJ library in sync across devices.
            onValue(ref(db, "room/autoDjDiscoveredPool"), snap => {
                const raw = snap.val();
                if (Array.isArray(raw)) {
                    const migrated = {};
                    for (const item of raw) {
                        const compact = compactAutoDjTrack(item);
                        if (compact?.videoId) migrated[compact.videoId] = compact;
                    }
                    set(ref(db, "room/autoDjDiscoveredPool"), migrated).catch(error =>
                        console.warn("[TermQ] Legacy discovered pool migration failed:", error));
                    autoDjDiscoveredTracks = Object.values(migrated);
                } else {
                    autoDjDiscoveredTracks = Object.values(raw || {})
                        .filter(item => item && item.videoId
                            && (isUserQueuedAutoDjTrack(item) || item.playlistImported === true || isAllowedAutoDjTrack(item)))
                        .map(compactAutoDjTrack).filter(Boolean);
                }
                autoDjPoolItems = mergeAutoDjDiscoveredTracks(autoDjDiscoveredTracks);
                if (!autoDjDiscoveredTracks.length && !autoDjCustomPlaylists.length) {
                    autoDjPoolItems = [];
                    try { localStorage.removeItem(POPULAR_AUTODJ_POOL_KEY); } catch { }
                } else {
                    writeAutoDjPoolCache(autoDjPoolItems);
                }
                refreshAutoDjShuffleBagsForPool(autoDjPoolItems)
                    .catch(error => console.warn("[TermQ] Discovered pool refresh failed:", error));
                renderAutoDjPoolList();
                if (autoDjCustomPlaylists.length) {
                    popularAutoDjPoolPromise = null;
                    loadPopularAutoDjSongPool(true).then(async items => {
                        autoDjPoolItems = items;
                        await refreshAutoDjShuffleBagsForPool(items);
                        renderAutoDjPoolList();
                    }).catch(error => console.warn("[TermQ] Firebase playlist pool refresh failed:", error));
                }
            }, handleFirebaseListenerError("room/autoDjDiscoveredPool"));

            // Shared song exclusions: one person's removal updates the Auto-DJ pool for everyone.
            onValue(ref(db, "room/autoDjExcludedSongs"), snap => {
                const raw = snap.val() || {};
                autoDjExcludedSongs = new Set(Object.keys(raw).filter(id => raw[id] === true));
                autoDjPoolItems = filterAutoDjExcludedSongs(autoDjPoolItems);
                refreshAutoDjShuffleBagsForPool(autoDjPoolItems).catch(err => console.warn("[TermQ] Excluded-song shuffle refresh failed:", err));
                renderAutoDjPoolList();
            }, handleFirebaseListenerError("room/autoDjExcludedSongs"));

            // Recover immediately after Firebase reconnects (mobile network changes / sleep-wake).
            onValue(ref(db, "room/autoDjCustomPlaylists"), snap => {
                const remote = snap.val();
                const next = normalizeAutoDjCustomPlaylists(remote);
                const changed = JSON.stringify(next.map(x => x.id)) !== JSON.stringify(autoDjCustomPlaylists.map(x => x.id));
                autoDjCustomPlaylists = next;
                if (!next.length) {
                    try { localStorage.removeItem(AUTODJ_CUSTOM_PLAYLISTS_KEY); } catch { }
                } else {
                    safeSetStorage(AUTODJ_CUSTOM_PLAYLISTS_KEY, JSON.stringify(next));
                }
                if (!next.length) {
                    popularAutoDjPoolPromise = null;
                    autoDjPoolItems = mergeAutoDjDiscoveredTracks(autoDjDiscoveredTracks);
                    if (!autoDjDiscoveredTracks.length) {
                        autoDjPoolItems = [];
                        try { localStorage.removeItem(POPULAR_AUTODJ_POOL_KEY); } catch { }
                    }
                    refreshAutoDjShuffleBagsForPool(autoDjPoolItems)
                        .catch(error => console.warn("[TermQ] Empty Firebase playlist shuffle refresh failed:", error));
                    renderAutoDjPoolList();
                } else if (changed) {
                    popularAutoDjPoolPromise = null;
                    loadPopularAutoDjSongPool(true).then(async items => {
                        autoDjPoolItems = items;
                        await refreshAutoDjShuffleBagsForPool(items);
                        renderAutoDjPoolList();
                    }).catch(error => console.warn("[TermQ] Shared custom playlist refresh failed:", error));
                } else {
                    renderAutoDjPoolList();
                }
            }, handleFirebaseListenerError("room/autoDjCustomPlaylists"));

            onValue(ref(db, ".info/connected"), async (snap) => {
                if (snap.val() !== true) {
                    stopSyncLoop();
                    return;
                }
                registerRoomPresence();
                if (!autoDjPoolPrewarmed) {
                    autoDjPoolPrewarmed = true;
                    loadPopularAutoDjSongPool().catch(() => { autoDjPoolPrewarmed = false; });
                }
                if (state.nowPlaying && ytPlayer && ytPlayerReady && performance.now() - lastInitialJoinSyncAt > 4500) {
                    if (resumeRoomForListenerInProgress) {
                        setTimeout(() => {
                            if (!resumeRoomForListenerInProgress && state.nowPlaying && ytPlayer && ytPlayerReady) applyViewerSync(true);
                        }, 500);
                    } else {
                        lockedStreakCount = 0;
                        const reconnectTarget = getTargetPlaybackSec(state.nowPlaying);
                        const reconnectDuration = getKnownTrackDurationSec(state.nowPlaying);
                        if (reconnectDuration > 10 && reconnectTarget >= reconnectDuration - 1.5) {
                            recoverOverrunTrackTimeline(state.nowPlaying, reconnectTarget, reconnectDuration);
                        } else applyViewerSync(true);
                    }
                    scheduleNextSyncTick();
                }
            }, handleFirebaseListenerError(".info/connected"));

            onValue(ref(db, ROOM_ROOT + "/skipVotes"), snap => {
                roomSkipVotes = snap.val() || null;
                evaluateSkipVotes();
                updateSkipVoteButtonUI();
            }, handleFirebaseListenerError(ROOM_ROOT + "/skipVotes"));

            onValue(ref(db, ROOM_ROOT + "/nowPlaying"), (snap) => {
                const previous = state.nowPlaying;
                state.nowPlaying = snap.val();
                syncScreenWakeLock();
                const changedTrackInstance = (previous && previous.instanceId) !== (state.nowPlaying && state.nowPlaying.instanceId);
                if (changedTrackInstance) {
                    clearTimeout(coordinatedStartTimer);
                    coordinatedStartTimer = null;
                    resetInterpolatedPlayerClock();
                }
                if (previous && state.nowPlaying && state.nowPlaying.isAutoDj
                    && state.nowPlaying.seekById !== termqClientId
                    && Math.abs(Number(state.nowPlaying.basePosition || 0) - Number(previous.basePosition || 0)) > 1.6) {
                    ignoreAutoDjSeekUntil = Date.now() + 1600;
                }
                renderNowPlaying(false);
                refreshAutoDjPoolQuotaControls();

                // Ignore routine updatedAt heartbeats. Hard-seek only for track/play-state changes
                // or a deliberate remote seek that moved the shared position materially.
                if (state.nowPlaying && ytPlayer && ytPlayerReady) {
                    const instanceChanged = !previous || previous.instanceId !== state.nowPlaying.instanceId;
                    const playStateChanged = previous && previous.isPlaying !== state.nowPlaying.isPlaying;
                    const remoteSeek = Boolean(previous
                        && state.nowPlaying.seekById !== termqClientId
                        && state.nowPlaying.seekToken
                        && state.nowPlaying.seekToken !== previous.seekToken);

                    if (remoteSeek) {
                        lockedStreakCount = 0;
                        lastFollowerJoinSyncInstanceId = null;
                        // manual:true performs the 850 ms decoder-settle recheck on desktop, iPad and Android.
                        convergeSyncToGreen({ silent: true, maxAttempts: 6, manual: true }).catch(error => {
                            console.warn("[TermQ] Remote seek convergence failed:", error);
                        });
                    } else if (instanceChanged || playStateChanged) {
                        lockedStreakCount = 0;
                        if (!instanceChanged && playStateChanged) applyViewerSync(true);
                    }
                }
                scheduleNextSyncTick();
            }, handleFirebaseListenerError(ROOM_ROOT + "/nowPlaying"));

            onValue(ref(db, ROOM_ROOT + "/queue"), (snap) => {
                const list = [];
                snap.forEach((child) => {
                    list.push({ key: child.key, ...child.val() });
                });
                state.queue = list;
                renderQueue();
                refreshAutoDjPoolQuotaControls();
                evaluateQueueTriggeredCooldowns();
            }, handleFirebaseListenerError(ROOM_ROOT + "/queue"));

            onValue(ref(db, ROOM_ROOT + "/history"), (snap) => {
                const val = snap.val() || {};
                state.history = Object.values(val).sort((a, b) => (a.lastPlayedAt || 0) - (b.lastPlayedAt || 0));
            }, handleFirebaseListenerError(ROOM_ROOT + "/history"));

            onValue(ref(db, ROOM_ROOT + "/users"), (snap) => {
                state.users = snap.val() || {};
                updateStatusUI();
                evaluateQueueTriggeredCooldowns();
            }, handleFirebaseListenerError(ROOM_ROOT + "/users"));

            startPlaybackWatchdog();
            window.addEventListener("pagehide", () => {
                releaseScreenWakeLock();
                leaveCurrentRoomPresence().catch(() => {});
                if (presenceInitialized && onlinePresenceCount <= 1 && !hasOtherActiveRoomClients(45000)) pauseRoomForNoListeners();
            });
        } catch (err) {
            firebaseInitError = err && err.message ? err.message : String(err || "unknown error");
            console.error("TermQ Firebase initialization failed:", err);
            showSystemBanner("เชื่อมต่อ Firebase ไม่สำเร็จ: " + firebaseInitError);
        }
