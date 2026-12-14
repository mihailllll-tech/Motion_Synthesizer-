import { AudioEngine } from "./AudioEngine.js";
import { TimingSystem } from "./TimingSystem.js";
import { LoopManager } from "./LoopManager.js";
import { SynthController } from "./SynthController.js";
import { DrumController } from "./drums/DrumController.js";
import { TapDetection } from "./drums/TapDetection.js";
import { createGestureTracking } from "./gesture-recognition.js";

const AudioContextClass =
    window.AudioContext || window.webkitAudioContext;

if (!AudioContextClass) {
    throw new Error("Браузер не поддерживает Web Audio API.");
}

const audioContext = new AudioContextClass();

// AudioEngine будет реализован отдельно.
// Он должен принимать общий AudioContext.
const audioEngine = new AudioEngine(audioContext);

const bpmInput = document.getElementById("bpm");
const beatsInput = document.getElementById("beatsPerBar");

const timingSystem = new TimingSystem(audioContext, {
    bpm: Number(bpmInput.value),
    beatsPerBar: Number(beatsInput.value)
});

const loopManager = new LoopManager(timingSystem);

const synthController = new SynthController(
    audioEngine,
    timingSystem,
    loopManager
);

const drumController = new DrumController(
    audioEngine,
    timingSystem,
    loopManager
);

const tapDetection = new TapDetection(drumController, {
    audioContext,
    onError: error => showError("Микрофон: " + error.message)
});

const camera = document.getElementById("camera");
const cameraFallback = document.getElementById("cameraFallback");

let currentMode = document.body.dataset.mode || "drum";

const previousRecording = {
    drums: false,
    synth: false
};

const lastLoopStatus = {
    drums: null,
    synth: null
};

let schedulerId = null;

// --------------------------------------------------
// ОБЩИЕ ФУНКЦИИ
// --------------------------------------------------

function showError(message) {
    console.error("[Motion Synthesizer]", message);

    const status = document.getElementById(
        currentMode === "synth" ? "synthStatus" : "drumStatus"
    );

    if (status) {
        status.textContent = message;
    }
}

function emitLoopStatus(type, state) {
    if (lastLoopStatus[type] === state) {
        return;
    }

    lastLoopStatus[type] = state;

    window.dispatchEvent(
        new CustomEvent("loop:status", {
            detail: { type, state }
        })
    );
}

function startTiming() {
    if (!timingSystem.running) {
        timingSystem.start();
    }
}

async function resumeAudio() {
    if (audioContext.state === "suspended") {
        await audioContext.resume();
    }

    startTiming();
}

// Разблокировка AudioContext после действия пользователя.
window.addEventListener("pointerdown", () => {
    resumeAudio().catch(error => showError(error.message));
}, { once: true });

// --------------------------------------------------
// НАСТРОЙКИ ИНТЕРФЕЙСА
// --------------------------------------------------

function handleModeChange({ mode } = {}) {
    currentMode = mode === "synth" ? "synth" : "drum";

    if (currentMode !== "synth") {
        synthController.stopChord();
    }
}

function handleTimingChange({ bpm, beatsPerBar } = {}) {
    try {
        if (Number.isFinite(bpm)) {
            timingSystem.setBpm(bpm);
        }

        if (beatsPerBar === 3 || beatsPerBar === 4) {
            timingSystem.setBeatsPerBar(beatsPerBar);
        }
    } catch (error) {
        showError(error.message);
    }
}

function handleDrumSettingsChange({ instrument } = {}) {
    if (!instrument) {
        return;
    }

    const normalizedInstrument = {
        "closed-hat": "closed_hihat",
        "open-hat": "open_hihat"
    }[instrument] ?? instrument;

    drumController.setInstrument(normalizedInstrument);
}

function handleSynthSettingsChange({ startingNote, instrument } = {}) {
    try {
        if (startingNote) {
            synthController.setStartingNote(startingNote);
        }

        if (instrument) {
            synthController.setInstrument(instrument);
        }
    } catch (error) {
        showError(error.message);
    }
}

// --------------------------------------------------
// УПРАВЛЕНИЕ ЦИКЛАМИ
// --------------------------------------------------

async function handleLoopCommand({ type, action, bars } = {}) {
    if (type !== "drums" && type !== "synth") {
        return;
    }

    try {
        await resumeAudio();

        if (action === "record") {
            // Для записи ударных сначала запускаем микрофон.
            if (type === "drums") {
                await tapDetection.start();
            }

            const startTime = loopManager.startRecording(
                type,
                bars ?? 4
            );

            if (startTime === false) {
                if (type === "drums") {
                    tapDetection.stop();
                }
                return;
            }

            previousRecording[type] = true;
            emitLoopStatus(type, "recording");
            return;
        }

        if (action === "play") {
            const startTime = loopManager.startPlayback(type);

            if (startTime === false) {
                showError(
                    type === "drums"
                        ? "Сначала запишите Drum Loop."
                        : "Сначала запишите Synth Loop."
                );
                return;
            }

            emitLoopStatus(type, "playing");
            return;
        }

        if (action === "stop") {
            const info = loopManager.getLoopInfo(type);

            if (info.recording) {
                loopManager.stopRecording(type);
            }

            loopManager.stopPlayback(type);

            if (type === "drums") {
                tapDetection.stop();
            }

            if (type === "synth") {
                synthController.stopChord();
            }

            previousRecording[type] = false;
            emitLoopStatus(type, "stopped");
        }
    } catch (error) {
        if (type === "drums") {
            tapDetection.stop();
        }

        emitLoopStatus(type, "stopped");
        showError(error.message);
    }
}

// --------------------------------------------------
// ПОДКЛЮЧЕНИЕ СОБЫТИЙ ИНТЕРФЕЙСА
// --------------------------------------------------

window.addEventListener("ui:mode-change", event => {
    handleModeChange(event.detail);
});

window.addEventListener("ui:timing-change", event => {
    handleTimingChange(event.detail);
});

window.addEventListener("ui:drum-settings-change", event => {
    handleDrumSettingsChange(event.detail);
});

window.addEventListener("ui:synth-settings-change", event => {
    handleSynthSettingsChange(event.detail);
});

window.addEventListener("ui:loop-command", event => {
    handleLoopCommand(event.detail);
});


handleModeChange({
    mode: document.body.dataset.mode
});

handleTimingChange({
    bpm: Number(bpmInput.value),
    beatsPerBar: Number(beatsInput.value)
});

handleDrumSettingsChange({
    instrument: document.getElementById("drumInstrument").value
});

handleSynthSettingsChange({
    startingNote: document.getElementById("startNote").value,
    instrument: document.getElementById("synthInstrument").value
});

// --------------------------------------------------
// ЦИКЛ ОБНОВЛЕНИЯ LOOP MANAGER
// --------------------------------------------------

function scheduler() {
    const dueEvents = loopManager.update();

    for (const loopEvent of dueEvents) {
        if (loopEvent.type === "synth") {
            synthController.playRecordedEvent(loopEvent);
        }

        if (loopEvent.type === "drums") {
            drumController.playRecordedEvent(loopEvent);
        }
    }

    // Проверяем автоматическое завершение записи.
    for (const type of ["drums", "synth"]) {
        const info = loopManager.getLoopInfo(type);

        if (previousRecording[type] && !info.recording) {
            if (type === "drums") {
                tapDetection.stop();
            }

            emitLoopStatus(type, "stopped");
        }

        previousRecording[type] = info.recording;

        if (info.playing) {
            emitLoopStatus(type, "playing");
        }
    }

    schedulerId = requestAnimationFrame(scheduler);
}

schedulerId = requestAnimationFrame(scheduler);

// --------------------------------------------------
// РАСПОЗНАВАНИЕ ЖЕСТОВ
// --------------------------------------------------

const gestureTracking = createGestureTracking({
    video: camera,

    onFrame: () => {},

    onGestures: gestures => {
        if (currentMode === "synth") {
            synthController.handleGesture(gestures);
        }
    },

    onError: error => {
        camera.hidden = true;
        cameraFallback.hidden = false;

        showError("Камера: " + error.message);
    }
});

gestureTracking.start()
    .then(() => {
        camera.hidden = false;
        cameraFallback.hidden = true;
    })
    .catch(error => {
        camera.hidden = true;
        cameraFallback.hidden = false;

        showError("Камера: " + error.message);
    });

// --------------------------------------------------
// ЗАВЕРШЕНИЕ РАБОТЫ
// --------------------------------------------------

window.addEventListener("beforeunload", () => {
    cancelAnimationFrame(schedulerId);

    gestureTracking.stop();
    tapDetection.stop();

    loopManager.stopAll();
    synthController.stopChord();

    audioContext.close();
});
