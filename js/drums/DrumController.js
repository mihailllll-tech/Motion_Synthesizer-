export class DrumController {
    constructor(audioEngine, timingSystem, loopManager) {
        this.audioEngine = audioEngine;
        this.timingSystem = timingSystem;
        this.loopManager = loopManager;

        this.currentInstrument = 'kick';
        this.availableInstruments = ['kick', 'snare', 'hihat', 'clap'];
    }

    setInstrument(instrument) {
        if (this.availableInstruments.includes(instrument)) {
            this.currentInstrument = instrument;
        } else {
            console.warn(`[DrumController] Неизвестный инструмент: ${instrument}`);
        }
    }

    handleTap({ timestamp }) {
        // Получаем позицию в ритмической сетке от модуля Богдана
        const beatPosition = this.timingSystem?.getCurrentBeatPosition
            ? this.timingSystem.getCurrentBeatPosition(timestamp)
            : 0;

        const drumEvent = {
            instrument: this.currentInstrument,
            beatPosition,
            timestamp
        };

        // Проигрываем звук сразу
        this._playSound(this.currentInstrument);

        // Пишем событие в лупер
        if (this.loopManager && typeof this.loopManager.recordEvent === 'function') {
            this.loopManager.recordEvent('drum', drumEvent);
        }

        return drumEvent;
    }

    // Метод для ручного теста удара с кнопки интерфейса
    triggerManualHit(instrument = this.currentInstrument) {
        this.setInstrument(instrument);
        return this.handleTap({ timestamp: performance.now() });
    }

    _playSound(instrument) {
        if (!this.audioEngine) return;

        if (typeof this.audioEngine.playDrum === 'function') {
            this.audioEngine.playDrum(instrument);
        } else if (typeof this.audioEngine.triggerDrum === 'function') {
            this.audioEngine.triggerDrum(instrument);
        }
    }
}