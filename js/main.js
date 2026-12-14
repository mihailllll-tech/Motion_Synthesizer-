
import { TimingSystem } from "./TimingSystem.js";
import { LoopManager } from "./LoopManager.js";
import { DrumController } from "./drums/DrumController.js";
import { TapDetection } from "./drums/TapDetection.js";
import { createGestureTracking } from "./gesture-recognition.js";

const AudioContextClass = window.AudioContext || window.webkitAudioContext;

const elements = {
    camera: document.getElementById("camera"),
    cameraFallback: document.getElementById("cameraFallback"),
    cameraStatus: document.getElementById("cameraStatus"),
    drumMode: document.getElementById("drumMode"),
    synthMode: document.getElementById("synthMode"),
    drumSettings: document.getElementById("drumSettings"),
    synthSettings: document.getElementById("synthSettings"),
    microphoneButton: document.getElementById("enableMicrophone"),
    microphoneStatus: document.getElementById("microphoneStatus"),
    microphoneLevel: document.getElementById("microphoneLevel"),
    microphoneLevelText: document.getElementById("microphoneLevelText"),
    tapCount: document.getElementById("tapCount"),
    lastTap: document.getElementById("lastTap"),
    leftGesture: document.getElementById("leftGesture"),
    rightGesture: document.getElementById("rightGesture"),
    gestureVolume: document.getElementById("gestureVolume"),
    chordQuality: document.getElementById("chordQuality"),
    bpm: document.getElementById("bpm"),
    beatsPerBar: document.getElementById("beatsPerBar"),
    drumInstrument: document.getElementById("drumInstrument"),
    drumBars: document.getElementById("drumBars"),
    synthBars: document.getElementById("synthBars"),
    drumStatus: document.getElementById("drumStatus"),
    synthStatus: document.getElementById("synthStatus")
};

let currentMode = "drum";
let tapCount = 0;
let audioContext = null;
let timingSystem = null;
let loopManager = null;
let drumController = null;
let tapDetection = null;
let schedulerId = null;
let wasDrumRecording = false;

function showError(message) {
    console.error("[Motion Synthesizer]", message);
    const status = currentMode === "drum"
        ? elements.drumStatus
        : elements.synthStatus;

    if (status) status.textContent = message;
}

function ensureAudioContext() {
    if (!AudioContextClass) {
        throw new Error("Этот браузер не поддерживает AudioContext.");
    }

    if (audioContext) return audioContext;

    audioContext = new AudioContextClass();
    timingSystem = new TimingSystem(audioContext, {
        bpm: Number(elements.bpm.value) || 120,
        beatsPerBar: Number(elements.beatsPerBar.value) || 4
    });
    loopManager = new LoopManager(timingSystem);

    // AudioEngine пока не используется: его реализация запланирована на второй семестр.
    drumController = new DrumController(null, timingSystem, loopManager);
    tapDetection = new TapDetection(drumController, {
        audioContext,
        threshold: 0.015,
        noiseMultiplier: 2.5,
        spikeRatio: 1.25,
        cooldownMs: 120,
        onLevelUpdate: updateMicrophoneLevel,
        onTap: handleDetectedTap,
        onError: error => {
            elements.microphoneStatus.textContent = `Ошибка микрофона: ${error.message}`;
            showError(`Микрофон: ${error.message}`);
        }
    });

    return audioContext;
}

async function resumeAudioContext() {
    const context = ensureAudioContext();

    if (context.state === "suspended") {
        await context.resume();
    }

    if (!timingSystem.running) {
        timingSystem.start();
    }
}

function normalizeDrumInstrument(value) {
    const instruments = {
        "closed-hat": "closed_hihat",
        "open-hat": "open_hihat"
    };

    return instruments[value] || value;
}

// -------------------- РАСПОЗНАВАНИЕ ЖЕСТОВ --------------------

function formatGesture(id) {
    return id == null ? "Не обнаружен" : `Жест ${id}`;
}

function handleGestures(gestures = {}) {
    elements.leftGesture.textContent = formatGesture(gestures.leftGestureId);
    elements.rightGesture.textContent = formatGesture(gestures.rightGestureId);
    elements.gestureVolume.textContent = gestures.volume == null
        ? "—"
        : `${Math.round(gestures.volume * 100)}%`;
    elements.chordQuality.textContent = gestures.chordQuality || "—";
}

// -------------------- РАСПОЗНАВАНИЕ УДАРОВ --------------------

function updateMicrophoneLevel({ rms, threshold, isCalibrating }) {
    elements.microphoneLevel.value = Math.max(0, Math.min(1, rms * 8));
    elements.microphoneLevelText.textContent =
        `Уровень: ${rms.toFixed(3)} | порог: ${threshold.toFixed(3)}`;

    if (isCalibrating) {
        elements.microphoneStatus.textContent = "Калибровка фонового шума…";
    } else if (tapDetection?.isRunning) {
        elements.microphoneStatus.textContent = "Микрофон активен. Ожидание ударов.";
    }
}

function handleDetectedTap(event) {
    if (!event) return;

    tapCount += 1;
    elements.tapCount.textContent = String(tapCount);

    const names = {
        kick: "Kick",
        snare: "Snare",
        closed_hihat: "Closed Hi-Hat",
        open_hihat: "Open Hi-Hat",
        tom: "Tom",
        clap: "Clap"
    };

    elements.lastTap.textContent = names[event.instrument] || event.instrument || "Удар";
    elements.microphoneStatus.textContent = "Удар обнаружен";
}

async function startMicrophone() {
    try {
        await resumeAudioContext();
        await tapDetection.start();

        elements.microphoneButton.textContent = "Выключить микрофон";
        elements.microphoneButton.setAttribute("aria-pressed", "true");
        elements.microphoneStatus.textContent = "Микрофон включён. Калибровка…";
        return true;
    } catch (error) {
        elements.microphoneButton.textContent = "Включить микрофон";
        elements.microphoneButton.setAttribute("aria-pressed", "false");
        elements.microphoneStatus.textContent = `Не удалось включить микрофон: ${error.message}`;
        return false;
    }
}

function stopMicrophone() {
    tapDetection?.stop();
    elements.microphoneButton.textContent = "Включить микрофон";
    elements.microphoneButton.setAttribute("aria-pressed", "false");
    elements.microphoneStatus.textContent = "Микрофон выключен";
    elements.microphoneLevel.value = 0;
    elements.microphoneLevelText.textContent = "Уровень: —";
}

elements.microphoneButton.addEventListener("click", async () => {
    if (currentMode !== "drum") {
        elements.microphoneStatus.textContent = "Микрофон используется в режиме ударных.";
        return;
    }

    if (tapDetection?.isRunning) {
        stopMicrophone();
    } else {
        await startMicrophone();
    }
});

// -------------------- ПЕРЕКЛЮЧЕНИЕ РЕЖИМОВ --------------------

function setMode(mode) {
    currentMode = mode === "synth" ? "synth" : "drum";
    document.body.dataset.mode = currentMode;

    elements.drumMode.setAttribute("aria-pressed", String(currentMode === "drum"));
    elements.synthMode.setAttribute("aria-pressed", String(currentMode === "synth"));
    elements.drumSettings.hidden = currentMode !== "drum";
    elements.synthSettings.hidden = currentMode !== "synth";

    // Камера и распознавание жестов продолжают работать в обоих режимах.
    if (currentMode === "synth") {
        if (tapDetection?.isRunning) stopMicrophone();
        elements.synthStatus.textContent =
            "Распознавание жестов активно. Генерация звука будет подключена позже.";
    } else {
        elements.drumStatus.textContent =
            "Режим ударных. Включите микрофон для обнаружения ударов.";
    }
}

elements.drumMode.addEventListener("click", () => setMode("drum"));
elements.synthMode.addEventListener("click", () => setMode("synth"));

window.addEventListener("keydown", event => {
    if (event.repeat || event.ctrlKey || event.altKey || event.metaKey) return;
    if (["INPUT", "SELECT", "TEXTAREA"].includes(event.target?.tagName)) return;

    if (event.key === "1") setMode("drum");
    if (event.key === "2") setMode("synth");
});

// -------------------- ОБЩИЕ НАСТРОЙКИ --------------------

function applyTimingSettings() {
    if (!timingSystem) return;

    const bpm = Number(elements.bpm.value);
    const beatsPerBar = Number(elements.beatsPerBar.value);

    if (Number.isFinite(bpm) && bpm >= 40 && bpm <= 240) {
        timingSystem.setBpm(bpm);
    }

    if (beatsPerBar === 3 || beatsPerBar === 4) {
        timingSystem.setBeatsPerBar(beatsPerBar);
    }
}

elements.bpm.addEventListener("change", applyTimingSettings);
elements.beatsPerBar.addEventListener("change", applyTimingSettings);

elements.drumInstrument.addEventListener("change", () => {
    try {
        ensureAudioContext();
        drumController.setInstrument(normalizeDrumInstrument(elements.drumInstrument.value));
    } catch (error) {
        showError(error.message);
    }
});

// -------------------- DRUM LOOP --------------------

async function startDrumRecording() {
    if (currentMode !== "drum") {
        showError("Сначала переключитесь в режим ударных.");
        return;
    }

    try {
        if (!tapDetection?.isRunning) {
            const started = await startMicrophone();
            if (!started) return;
        }

        await resumeAudioContext();
        applyTimingSettings();

        const bars = Math.max(1, Math.min(16, Number(elements.drumBars.value) || 2));
        const startTime = loopManager.startRecording("drums", bars);

        if (startTime === false) {
            showError("Не удалось начать запись Drum Loop.");
            return;
        }

        elements.drumStatus.textContent =
            `Запись начнётся на следующей границе такта (${bars} такт.)`;
    } catch (error) {
        showError(error.message);
    }
}

function stopDrumLoop() {
    if (!loopManager) return;

    const info = loopManager.getLoopInfo("drums");
    if (info.recording) loopManager.stopRecording("drums");
    loopManager.stopPlayback("drums");

    const updatedInfo = loopManager.getLoopInfo("drums");
    elements.drumStatus.textContent = `Запись остановлена. Событий: ${updatedInfo.eventCount}`;
    wasDrumRecording = false;
}

document.getElementById("recordDrums").addEventListener("click", startDrumRecording);
document.getElementById("playDrums").addEventListener("click", () => {
    elements.drumStatus.textContent =
        "Воспроизведение будет подключено после реализации AudioEngine.";
});
document.getElementById("stopDrums").addEventListener("click", stopDrumLoop);

// Synth Loop пока отображается в интерфейсе, но его запись и звук
// подключаются вместе с AudioEngine на следующем этапе проекта.
for (const id of ["recordSynth", "playSynth", "stopSynth"]) {
    document.getElementById(id).addEventListener("click", () => {
        elements.synthStatus.textContent =
            "Synth Loop будет подключён после реализации AudioEngine.";
    });
}

// Совместимость с событиями, которые может отправлять ui.js.
window.addEventListener("ui:mode-change", event => setMode(event.detail?.mode));
window.addEventListener("ui:timing-change", applyTimingSettings);
window.addEventListener("ui:drum-settings-change", event => {
    const instrument = event.detail?.instrument;
    if (!instrument) return;

    try {
        ensureAudioContext();
        drumController.setInstrument(normalizeDrumInstrument(instrument));
    } catch (error) {
        showError(error.message);
    }
});

// -------------------- КАМЕРА --------------------

const gestureTracking = createGestureTracking({
    video: elements.camera,
    onFrame: () => {},
    onGestures: handleGestures,
    onError: error => {
        elements.camera.hidden = true;
        elements.cameraFallback.hidden = false;
        elements.cameraStatus.textContent = `Камера недоступна: ${error.message}`;
    }
});

async function startCamera() {
    elements.cameraStatus.textContent = "Запуск камеры и модели…";

    try {
        // Модуль распознавания сам запрашивает камеру и устанавливает video.srcObject.
        const startPromise = gestureTracking.start();
        elements.camera.hidden = false;
        elements.cameraFallback.hidden = true;
        await startPromise;
        elements.cameraStatus.textContent = "Камера и распознавание активны";
    } catch (error) {
        elements.camera.hidden = true;
        elements.cameraFallback.hidden = false;
        elements.cameraStatus.textContent = `Ошибка камеры: ${error.message}`;
    }
}

// -------------------- ОБНОВЛЕНИЕ ЦИКЛОВ --------------------

function scheduler() {
    if (loopManager) {
        loopManager.update();
        const info = loopManager.getLoopInfo("drums");

        if (wasDrumRecording && !info.recording) {
            elements.drumStatus.textContent =
                `Запись завершена. Событий: ${info.eventCount}`;
        }

        wasDrumRecording = info.recording;
    }

    schedulerId = requestAnimationFrame(scheduler);
}

setMode("drum");
startCamera();
schedulerId = requestAnimationFrame(scheduler);

window.addEventListener("beforeunload", () => {
    if (schedulerId !== null) cancelAnimationFrame(schedulerId);
    gestureTracking.stop();
    tapDetection?.stop();
    loopManager?.stopAll();

    if (audioContext && audioContext.state !== "closed") {
        audioContext.close();
    }
});
