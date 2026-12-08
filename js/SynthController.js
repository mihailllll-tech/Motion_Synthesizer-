export class SynthController {
    constructor(audioEngine, timingSystem, loopManager, options = {}) {
        if (!audioEngine || !timingSystem || !loopManager) {
            throw new Error(
                "AudioEngine, TimingSystem and LoopManager are required"
            );
        }

        this.audioEngine = audioEngine;
        this.timingSystem = timingSystem;
        this.loopManager = loopManager;

        this.instrument = options.instrument ?? "piano";
        this.startingNote = options.startingNote ?? "C4";
        this.volume = options.volume ?? 0.8;

        // ID жеста левой руки -> интервалы аккорда.
        this.chordMap = options.chordMap ?? {
            5: [0, 4, 7]
        };

        // ID жеста правой руки -> обращение аккорда.
        this.inversionMap = options.inversionMap ?? {
            1: 0,
            2: 1,
            3: 2
        };

        this.currentChord = null;
        this.currentInversion = 0;

        this.lastLeftGestureId = undefined;
        this.lastRightGestureId = undefined;

        this.isPlaying = false;

        this.setVolume(this.volume);
        this.setStartingNote(this.startingNote);
        this.setChordMap(this.chordMap);
        this.setInversionMap(this.inversionMap);
    }

    handleGesture(data) {
        if (!data) {
            return;
        }

        // Поддерживаем оба варианта названий полей,
        // чтобы не ломать интеграцию со старым кодом.
        const leftGestureId =
            data.leftHandGestureId !== undefined
                ? data.leftHandGestureId
                : data.leftGestureId;

        const rightGestureId =
            data.rightHandGestureId !== undefined
                ? data.rightHandGestureId
                : data.rightGestureId;

        if (data.volume !== undefined && data.volume !== null) {
            this.setVolume(data.volume);
        }

        let chordChanged = false;

        if (leftGestureId !== undefined &&
            leftGestureId !== this.lastLeftGestureId) {
            this.lastLeftGestureId = leftGestureId;

            if (leftGestureId === null) {
                this.currentChord = null;
                this.stopChord();
            } else if (this.chordMap[leftGestureId]) {
                this.currentChord = [...this.chordMap[leftGestureId]];
                chordChanged = true;
            } else {
                // Неизвестный жест не должен оставлять старый аккорд.
                this.currentChord = null;
                this.stopChord();
            }
        }

        if (rightGestureId !== undefined &&
            rightGestureId !== this.lastRightGestureId) {
            this.lastRightGestureId = rightGestureId;

            if (rightGestureId === null) {
                if (this.currentInversion !== 0) {
                    chordChanged = true;
                }

                this.currentInversion = 0;
            } else {
                const inversion = this.inversionMap[rightGestureId];

                if (inversion !== undefined &&
                    inversion !== this.currentInversion) {
                    this.currentInversion = inversion;
                    chordChanged = true;
                }
            }
        }

        if (chordChanged && this.currentChord) {
            this.scheduleCurrentChord();
        }
    }

    scheduleCurrentChord() {
        if (!this.currentChord) {
            return null;
        }

        const notes = this.createChordNotes(
            this.currentChord,
            this.currentInversion
        );

        // Аккорд ставится на ближайшую следующую долю.
        const time = this.timingSystem.getNextBeatTime();

        const event = {
            notes: notes,
            instrument: this.instrument,
            volume: this.volume,
            time: time
        };

        this.audioEngine.scheduleChord(notes, {
            time: time,
            instrument: this.instrument,
            volume: this.volume
        });

        // LoopManager сохраняет время относительно начала цикла.
        if (typeof this.loopManager.recordEvent === "function") {
            this.loopManager.recordEvent("synth", event);
        } else {
            this.loopManager.addEvent("synth", event);
        }

        this.isPlaying = true;

        return event;
    }

    // Вызывается, когда LoopManager вернул событие Synth Loop.
    playRecordedEvent(loopEvent) {
        if (!loopEvent) {
            return;
        }

        const event = loopEvent.event ?? loopEvent;
        const time = loopEvent.time ?? event.time;

        if (!event.notes || !Number.isFinite(time)) {
            return;
        }

        this.audioEngine.scheduleChord(event.notes, {
            time: time,
            instrument: event.instrument ?? this.instrument,
            volume: event.volume ?? this.volume
        });

        this.isPlaying = true;
    }

    createChordNotes(intervals, inversion) {
        if (!Array.isArray(intervals) || intervals.length === 0) {
            throw new Error("Chord must contain at least one interval");
        }

        const rootMidi = this.noteToMidi(this.startingNote);
        const notes = intervals.map(interval => {
            if (!Number.isFinite(interval)) {
                throw new Error("Chord intervals must be numbers");
            }

            return rootMidi + interval;
        });

        const turns = inversion % notes.length;

        for (let i = 0; i < turns; i++) {
            const note = notes.shift();
            notes.push(note + 12);
        }

        return notes.map(note => this.midiToNote(note));
    }

    noteToMidi(note) {
        if (typeof note !== "string") {
            throw new Error("Note must be a string");
        }

        const match = note.match(/^([A-G])(#|b)?(-?\d+)$/);

        if (!match) {
            throw new Error("Invalid note: " + note);
        }

        const noteValues = {
            C: 0,
            D: 2,
            E: 4,
            F: 5,
            G: 7,
            A: 9,
            B: 11
        };

        const accidental = match[2] === "#" ? 1 :
            match[2] === "b" ? -1 : 0;

        const octave = Number(match[3]);

        return (octave + 1) * 12 +
            noteValues[match[1]] + accidental;
    }

    midiToNote(midi) {
        if (!Number.isInteger(midi)) {
            throw new Error("MIDI note must be an integer");
        }

        const noteNames = [
            "C", "C#", "D", "D#", "E", "F",
            "F#", "G", "G#", "A", "A#", "B"
        ];

        const noteIndex = ((midi % 12) + 12) % 12;
        const noteName = noteNames[noteIndex];
        const octave = Math.floor(midi / 12) - 1;

        return noteName + octave;
    }

    setVolume(volume) {
        if (!Number.isFinite(volume)) {
            throw new RangeError("Volume must be a number");
        }

        this.volume = Math.max(0, Math.min(1, volume));
    }

    stopChord() {
        if (!this.isPlaying) {
            return;
        }

        if (typeof this.audioEngine.stopChord === "function") {
            this.audioEngine.stopChord();
        }

        this.isPlaying = false;
    }

    setInstrument(instrument) {
        if (typeof instrument !== "string" || instrument.length === 0) {
            throw new Error("Instrument name must be a non-empty string");
        }

        this.instrument = instrument;
    }

    setStartingNote(note) {
        this.noteToMidi(note);
        this.startingNote = note;
    }

    setChordMap(chordMap) {
        if (!chordMap || typeof chordMap !== "object") {
            throw new Error("Chord map must be an object");
        }

        for (const intervals of Object.values(chordMap)) {
            if (!Array.isArray(intervals) ||
                intervals.length === 0 ||
                !intervals.every(Number.isFinite)) {
                throw new Error("Every chord must have numeric intervals");
            }
        }

        this.chordMap = {};

        for (const [gestureId, intervals] of Object.entries(chordMap)) {
            this.chordMap[gestureId] = [...intervals];
        }
    }

    setInversionMap(inversionMap) {
        if (!inversionMap || typeof inversionMap !== "object") {
            throw new Error("Inversion map must be an object");
        }

        for (const inversion of Object.values(inversionMap)) {
            if (!Number.isInteger(inversion) || inversion < 0) {
                throw new Error("Inversions must be non-negative integers");
            }
        }

        this.inversionMap = { ...inversionMap };
    }
}
