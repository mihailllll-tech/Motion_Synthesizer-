export class TimingSystem {
    constructor(audioContext) {
        this.audioContext = audioContext;

        this.bpm = 120;
        this.beatsPerBar = 4;

        this.startTime = 0;
        this.running = false;
    }

    setBpm(bpm) {
        this.bpm = bpm;
    }

    setBeatsPerBar(beats) {
        this.beatsPerBar = beats;
    }

    getBeatDuration() {
        return 60 / this.bpm;
    }

    getBarDuration() {
        return this.getBeatDuration() * this.beatsPerBar;
    }

    getLoopDuration(bars) {
        return this.getBarDuration() * bars;
    }

    start() {
        this.startTime = this.audioContext.currentTime;
        this.running = true;
    }

    stop() {
        this.running = false;
    }

    getCurrentBeat() {
        if (!this.running) {
            return 0;
        }

        const time = this.audioContext.currentTime - this.startTime;

        return Math.floor(time / this.getBeatDuration()) + 1;
    }

    getCurrentBar() {
        const beat = this.getCurrentBeat();

        return Math.floor((beat - 1) / this.beatsPerBar) + 1;
    }

    getNextBeatTime() {
        if (!this.running) {
            return this.audioContext.currentTime;
        }

        const time = this.audioContext.currentTime - this.startTime;
        const beat = Math.floor(time / this.getBeatDuration()) + 1;

        return this.startTime + beat * this.getBeatDuration();
    }
}