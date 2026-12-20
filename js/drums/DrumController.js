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

    _resolveTime(time, useQuantize = this.quantize) {
        const rawTime = typeof time === 'number' && Number.isFinite(time)
            ? Math.max(0, time)
            : this.getCurrentAudioTime();

        if (useQuantize && typeof this.timingSystem?.getNextBeatTime === 'function') {
            return this.timingSystem.getNextBeatTime(rawTime);
        }
        return rawTime;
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
        const eventTime = this._resolveTime(time, this.quantize);
        const drumEvent = this._createEvent(this.currentInstrument, eventTime);

        this._playSound(drumEvent.instrument, drumEvent.time);
        this._recordEvent(drumEvent);

        return drumEvent;
    }

    addEvent({ instrument = this.currentInstrument, time, quantize = false, playPreview = false } = {}) {
        if (!this.availableInstruments.includes(instrument)) {
            console.warn(`[DrumController] Неизвестный инструмент: ${instrument}`);
            return null;
        }

        const eventTime = this._resolveTime(time, quantize);
        const drumEvent = this._createEvent(instrument, eventTime);

        this._recordEvent(drumEvent);
        if (playPreview) {
            this._playSound(drumEvent.instrument, drumEvent.time);
        }

        return drumEvent;
    }

    updateEventTime(eventId, newTime, { quantize = false } = {}) {
        if (typeof newTime !== 'number' || !Number.isFinite(newTime)) {
            return null;
        }

        const events = [...this.getEvents()];
        const idx = events.findIndex((ev, i) => (ev?.id ?? i) === eventId);
        if (idx === -1) return null;

        const updatedTime = this._resolveTime(newTime, quantize);
        const updatedEvent = {
            ...events[idx],
            time: updatedTime
        };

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

    triggerManualHit(instrument = this.currentInstrument) {
        if (instrument !== this.currentInstrument && !this.setInstrument(instrument)) {
            return null;
        }
        return this.handleTap({ time: this.getCurrentAudioTime() });
    }

    _recordEvent(drumEvent) {
        this._localEvents.push(drumEvent);
        this._localEvents.sort((a, b) => a.time - b.time);

        // LoopManager ждёт имя дорожки именно 'drums'
        if (typeof this.loopManager?.recordEvent === 'function') {
            this.loopManager.recordEvent(DRUM_TRACK, drumEvent);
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