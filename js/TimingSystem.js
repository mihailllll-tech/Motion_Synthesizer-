export class TimingSystem {
    constructor(audioContext, options = {}) {
        if (!audioContext) {
            throw new Error("AudioContext is required");
        }

        this.audioContext = audioContext;

        this.bpm = options.bpm ?? 120;
        this.beatsPerBar = options.beatsPerBar ?? 4;
        this.scheduleAhead = options.scheduleAhead ?? 0.05;

        this.startTime = 0;
        this.running = false;

        this.setBpm(this.bpm);
        this.setBeatsPerBar(this.beatsPerBar);

        if (!Number.isFinite(this.scheduleAhead) ||
            this.scheduleAhead < 0) {
            throw new RangeError("scheduleAhead must be 0 or greater");
        }
    }

    setBpm(bpm) {
        if (!Number.isFinite(bpm) || bpm <= 0) {
            throw new RangeError("BPM must be a positive number");
        }

        // Сохраняем текущую позицию, чтобы смена BPM
        // не сбивала музыкальную сетку.
        if (this.running && this.audioContext.currentTime >= this.startTime) {
            const currentTime = this.audioContext.currentTime;
            const oldBeatDuration = 60 / this.bpm;
            const passedBeats =
                (currentTime - this.startTime) / oldBeatDuration;

            this.bpm = bpm;
            this.startTime =
                currentTime - passedBeats * this.getBeatDuration();
        } else {
            this.bpm = bpm;
        }
    }

    setBeatsPerBar(beats) {
        if (beats !== 3 && beats !== 4) {
            throw new RangeError("Beats per bar must be 3 or 4");
        }

        this.beatsPerBar = beats;
    }

    getBeatDuration() {
        return 60 / this.bpm;
    }

    getBarDuration() {
        return this.getBeatDuration() * this.beatsPerBar;
    }

    getLoopDuration(bars) {
        if (!Number.isInteger(bars) || bars < 1) {
            throw new RangeError("Number of bars must be a positive integer");
        }

        return this.getBarDuration() * bars;
    }

    start() {
        if (this.running) {
            return this.startTime;
        }

        this.startTime =
            this.audioContext.currentTime + this.scheduleAhead;
        this.running = true;

        return this.startTime;
    }

    stop() {
        this.running = false;
    }

    getCurrentBeat() {
        if (!this.running) {
            return 0;
        }

        const time = this.audioContext.currentTime - this.startTime;

        if (time < 0) {
            return 0;
        }

        return Math.floor(time / this.getBeatDuration()) + 1;
    }

    getCurrentBeatInBar() {
        const beat = this.getCurrentBeat();

        if (beat === 0) {
            return 0;
        }

        return ((beat - 1) % this.beatsPerBar) + 1;
    }

    getCurrentBar() {
        const beat = this.getCurrentBeat();

        if (beat === 0) {
            return 0;
        }

        return Math.floor((beat - 1) / this.beatsPerBar) + 1;
    }

    getNextBeatTime() {
        const currentTime = this.audioContext.currentTime;

        if (!this.running) {
            return currentTime + this.scheduleAhead;
        }

        if (currentTime < this.startTime) {
            return this.startTime;
        }

        const passedTime = currentTime - this.startTime;
        const nextBeat =
            Math.floor(passedTime / this.getBeatDuration()) + 1;

        return this.startTime + nextBeat * this.getBeatDuration();
    }

    getNextBarTime() {
        const currentTime = this.audioContext.currentTime;

        if (!this.running) {
            return currentTime + this.scheduleAhead;
        }

        if (currentTime < this.startTime) {
            return this.startTime;
        }

        const passedTime = currentTime - this.startTime;
        const nextBar =
            Math.floor(passedTime / this.getBarDuration()) + 1;

        return this.startTime + nextBar * this.getBarDuration();
    }

    getTimeAtBeat(beatNumber) {
        if (!Number.isInteger(beatNumber) || beatNumber < 1) {
            throw new RangeError("Beat number must be a positive integer");
        }

        return this.startTime +
            (beatNumber - 1) * this.getBeatDuration();
    }
}
