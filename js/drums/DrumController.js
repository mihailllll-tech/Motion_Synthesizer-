export const DRUM_INSTRUMENTS = [
    'kick',
    'snare',
    'closed_hihat',
    'open_hihat',
    'tom',
    'clap'
];

const DRUM_TRACK = 'drums';

export class DrumController {
    constructor(audioEngine, timingSystem, loopManager, options = {}) {
        this.audioEngine = audioEngine;
        this.timingSystem = timingSystem;
        this.loopManager = loopManager;

        this.availableInstruments = [...DRUM_INSTRUMENTS];
        this.currentInstrument = 'kick';
        this.quantize = options.quantize ?? false;

        this._eventCounter = 0;
        this._localEvents = [];
    }

    setInstrument(instrument) {
        if (!this.availableInstruments.includes(instrument)) {
            console.warn(`[DrumController] Неизвестный инструмент: ${instrument}`);
            return false;
        }
        this.currentInstrument = instrument;
        return true;
    }

    getAvailableInstruments() {
        return [...this.availableInstruments];
    }

    setQuantize(enabled) {
        this.quantize = Boolean(enabled);
    }

    getCurrentAudioTime() {
        return this.timingSystem?.audioContext?.currentTime
            ?? this.audioEngine?.audioContext?.currentTime
            ?? performance.now() / 1000;
    }

    getEvents() {
        if (typeof this.loopManager?.getEvents === 'function') {
            const external = this.loopManager.getEvents(DRUM_TRACK);
            if (Array.isArray(external)) {
                return external;
            }
        }
        return [...this._localEvents];
    }

    handleTap({ time } = {}) {
        const info = this.loopManager?.getLoopInfo?.(DRUM_TRACK);
        // Вне записи не копим удары в локальном массиве, чтобы не засорять состояние.
        if (this.loopManager && info && !info.recording) {
            return null;
        }

        const eventTime = this._resolveTime(time, this.quantize);
        const drumEvent = this._createEvent(this.currentInstrument, eventTime);

        this._playSound(drumEvent.instrument, drumEvent.time);
        this._recordLiveEvent(drumEvent, info);

        return drumEvent;
    }

    triggerManualHit(instrument = this.currentInstrument) {
        if (instrument !== this.currentInstrument && !this.setInstrument(instrument)) {
            return null;
        }
        return this.handleTap({ time: this.getCurrentAudioTime() });
    }

    addEvent({ instrument = this.currentInstrument, time, quantize = false, playPreview = false, velocity = 1 } = {}) {
        if (!this.availableInstruments.includes(instrument)) {
            console.warn(`[DrumController] Неизвестный инструмент: ${instrument}`);
            return null;
        }

        const eventTime = this._resolveTime(time, quantize);
        if (!this._isInsideBounds(eventTime)) {
            return null;
        }

        const drumEvent = {
            ...this._createEvent(instrument, eventTime),
            velocity
        };

        const loop = this.loopManager?.getLoop?.(DRUM_TRACK);
        const info = this.loopManager?.getLoopInfo?.(DRUM_TRACK);
        const isRecording = Boolean(loop?.recording ?? info?.recording);

        if (this.loopManager && isRecording) {
            // LoopManager ждёт абсолютное время сессии и сам считает смещение внутри цикла.
            const startTime = loop?.recordingStartTime ?? 0;
            const recorded = this.loopManager.recordEvent?.(DRUM_TRACK, {
                ...drumEvent,
                time: startTime + eventTime
            });
            if (recorded === false) return null;
        } else if (loop && Array.isArray(loop.events)) {
            loop.events.push(drumEvent);
            loop.events.sort((a, b) => a.time - b.time);
        } else {
            this._localEvents.push(drumEvent);
            this._localEvents.sort((a, b) => a.time - b.time);
            this._syncTrackToLoopManager(this._localEvents);
        }

        if (playPreview) {
            this._playSound(drumEvent.instrument, drumEvent.time);
        }

        return drumEvent;
    }

    updateEventTime(eventId, newTime, { quantize = false } = {}) {
        if (typeof newTime !== 'number' || !Number.isFinite(newTime)) {
            return null;
        }

        const updatedTime = this._resolveTime(newTime, quantize);
        if (!this._isInsideBounds(updatedTime)) {
            return null;
        }

        const loop = this.loopManager?.getLoop?.(DRUM_TRACK);
        if (loop && Array.isArray(loop.events)) {
            const target = loop.events.find((ev, i) => (ev?.id ?? i) === eventId);
            if (!target) return null;
            target.time = updatedTime;
            loop.events.sort((a, b) => a.time - b.time);
            return target;
        }

        const events = [...this.getEvents()];
        const idx = events.findIndex((ev, i) => (ev?.id ?? i) === eventId);
        if (idx === -1) return null;

        const updatedEvent = { ...events[idx], time: updatedTime };
        events[idx] = updatedEvent;
        events.sort((a, b) => a.time - b.time);

        this._localEvents = events;
        this._syncTrackToLoopManager(events);
        return updatedEvent;
    }

    moveEvent(eventId, newTime, options = {}) {
        return this.updateEventTime(eventId, newTime, options);
    }

    removeEvent(eventId) {
        const loop = this.loopManager?.getLoop?.(DRUM_TRACK);
        if (loop && Array.isArray(loop.events)) {
            const idx = loop.events.findIndex((ev, i) => (ev?.id ?? i) === eventId);
            if (idx === -1) return false;
            // Меняем массив на месте, чтобы планировщик не потерял ссылку на loops.drums.events.
            loop.events.splice(idx, 1);
            return true;
        }

        const events = [...this.getEvents()];
        const idx = events.findIndex((ev, i) => (ev?.id ?? i) === eventId);
        if (idx === -1) return false;

        const [removed] = events.splice(idx, 1);
        this._localEvents = events;

        if (typeof this.loopManager?.removeEvent === 'function') {
            this.loopManager.removeEvent(DRUM_TRACK, removed.id ?? idx);
        } else {
            this._syncTrackToLoopManager(events);
        }

        return true;
    }

    _resolveTime(time, useQuantize = this.quantize) {
        const rawTime = typeof time === 'number' && Number.isFinite(time)
            ? time
            : this.getCurrentAudioTime();

        if (useQuantize && typeof this.timingSystem?.getNextBeatTime === 'function') {
            return this.timingSystem.getNextBeatTime(rawTime);
        }
        return rawTime;
    }

    _getLoopDuration() {
        const loop = this.loopManager?.getLoop?.(DRUM_TRACK);
        const info = this.loopManager?.getLoopInfo?.(DRUM_TRACK);
        const bars = loop?.bars ?? info?.bars;

        if (typeof bars === 'number' && bars > 0 && typeof this.timingSystem?.getLoopDuration === 'function') {
            const duration = this.timingSystem.getLoopDuration(bars);
            if (typeof duration === 'number' && Number.isFinite(duration) && duration > 0) {
                return duration;
            }
        }

        if (typeof loop?.duration === 'number' && loop.duration > 0) {
            return loop.duration;
        }
        if (typeof info?.duration === 'number' && info.duration > 0) {
            return info.duration;
        }
        return null;
    }

    _isInsideBounds(time) {
        if (typeof time !== 'number' || !Number.isFinite(time) || time < 0) {
            return false;
        }
        const duration = this._getLoopDuration();
        if (duration !== null && time >= duration) {
            return false;
        }
        return true;
    }

    _createEvent(instrument, time) {
        const validInstrument = this.availableInstruments.includes(instrument)
            ? instrument
            : this.currentInstrument;

        return {
            id: `drum_${++this._eventCounter}_${Math.random().toString(36).slice(2, 7)}`,
            instrument: validInstrument,
            time
        };
    }

    _recordLiveEvent(drumEvent, info) {
        if (!this.loopManager) {
            this._localEvents.push(drumEvent);
            this._localEvents.sort((a, b) => a.time - b.time);
            return;
        }

        if (typeof this.loopManager.recordEvent === 'function') {
            this.loopManager.recordEvent(DRUM_TRACK, drumEvent);
        } else if (info?.recording) {
            this._localEvents.push(drumEvent);
            this._localEvents.sort((a, b) => a.time - b.time);
        }
    }

    _syncTrackToLoopManager(events) {
        if (!this.loopManager) return;

        if (typeof this.loopManager.setTrackEvents === 'function') {
            this.loopManager.setTrackEvents(DRUM_TRACK, events);
        } else if (typeof this.loopManager.replaceEvents === 'function') {
            this.loopManager.replaceEvents(DRUM_TRACK, events);
        } else if (this.loopManager.tracks && typeof this.loopManager.tracks === 'object') {
            this.loopManager.tracks[DRUM_TRACK] = [...events];
        }
    }

    _playSound(instrument, time) {
        if (!this.audioEngine) return;

        if (typeof this.audioEngine.playDrum === 'function') {
            this.audioEngine.playDrum(instrument, time);
        } else if (typeof this.audioEngine.triggerDrum === 'function') {
            this.audioEngine.triggerDrum(instrument, time);
        }
    }
}