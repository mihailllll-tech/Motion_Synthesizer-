export const DRUM_INSTRUMENTS = [
    'kick',
    'snare',
    'closed_hihat',
    'open_hihat',
    'tom',
    'clap'
];

export class DrumController {
    constructor(audioEngine, timingSystem, loopManager, options = {}) {
        this.audioEngine = audioEngine;
        this.timingSystem = timingSystem;
        this.loopManager = loopManager;

        this.availableInstruments = [...DRUM_INSTRUMENTS];
        this.currentInstrument = 'kick';
        this.quantize = options.quantize ?? false;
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

    handleTap({ time } = {}) {
        const rawTime = typeof time === 'number' ? time : this.getCurrentAudioTime();

        // по умолчанию пишем точное время удара, но при желании можно привязать к сетке
        const eventTime = (this.quantize && typeof this.timingSystem?.getNextBeatTime === 'function')
            ? this.timingSystem.getNextBeatTime(rawTime)
            : rawTime;

        const drumEvent = {
            instrument: this.currentInstrument,
            time: eventTime
        };

        this._playSound(this.currentInstrument, eventTime);

        // LoopManager ждет имя дорожки именно 'drums'
        if (typeof this.loopManager?.recordEvent === 'function') {
            this.loopManager.recordEvent('drums', drumEvent);
        }

        return drumEvent;
    }

    triggerManualHit(instrument = this.currentInstrument) {
        if (instrument !== this.currentInstrument && !this.setInstrument(instrument)) {
            return null;
        }
        return this.handleTap({ time: this.getCurrentAudioTime() });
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