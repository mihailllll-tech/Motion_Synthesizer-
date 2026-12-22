export class LoopManager {
    constructor(timingSystem, options = {}) {
        if (!timingSystem || !timingSystem.audioContext) {
            throw new Error("A valid TimingSystem is required");
        }

        this.timingSystem = timingSystem;
        this.audioContext = timingSystem.audioContext;
        this.lookAhead = options.lookAhead ?? 0.1;

        if (!Number.isFinite(this.lookAhead) || this.lookAhead < 0) {
            throw new RangeError("lookAhead must be 0 or greater");
        }

        this.loops = {
            synth: this.createLoop(),
            drums: this.createLoop()
        };
    }

    createLoop() {
        return {
            events: [],
            bars: 4,
            recording: false,
            playing: false,
            recordingStartTime: 0,
            recordingEndTime: 0,
            playbackStartTime: 0,
            nextEvent: 0
        };
    }

    getLoop(type) {
        const loop = this.loops[type];

        if (!loop) {
            throw new Error("Unknown loop type: " + type);
        }

        return loop;
    }

    startRecording(type, bars = 4, startTime = null) {
        const loop = this.getLoop(type);
        const duration = this.timingSystem.getLoopDuration(bars);
        const nextBarTime = this.timingSystem.getNextBarTime();
        const recordingStartTime = startTime ?? nextBarTime;

        if (!Number.isFinite(recordingStartTime) ||
            recordingStartTime < nextBarTime - 0.001) {
            throw new RangeError("Recording start time must be at or after the next bar");
        }

        // Не очищаем уже записанные события: разные ударные инструменты
        // хранятся в одном Drum Loop и отображаются отдельными дорожками.
        loop.bars = bars;
        loop.recordingStartTime = recordingStartTime;
        loop.recordingEndTime =
            loop.recordingStartTime + duration;
        loop.recording = true;

        return loop.recordingStartTime;
    }

    addEvent(type, event) {
        const loop = this.getLoop(type);

        if (!loop.recording || !event) {
            return false;
        }

        const eventTime = Number.isFinite(event.time)
            ? event.time
            : this.audioContext.currentTime;

        if (eventTime < loop.recordingStartTime ||
            eventTime >= loop.recordingEndTime) {
            return false;
        }

        const relativeTime = eventTime - loop.recordingStartTime;

        loop.events.push({
            ...event,
            time: relativeTime
        });

        return true;
    }

    // Alias для SynthController и других контроллеров.
    recordEvent(type, event) {
        return this.addEvent(type, event);
    }

    stopRecording(type) {
        const loop = this.getLoop(type);

        if (!loop.recording) {
            return;
        }

        loop.recording = false;
        loop.events.sort((first, second) => first.time - second.time);
    }

    startPlayback(type) {
        const loop = this.getLoop(type);

        if (loop.recording || loop.events.length === 0) {
            return false;
        }

        loop.playbackStartTime = this.timingSystem.getNextBarTime();
        loop.nextEvent = 0;
        loop.playing = true;

        return loop.playbackStartTime;
    }

    stopPlayback(type) {
        const loop = this.getLoop(type);
        loop.playing = false;
        loop.nextEvent = 0;
    }

    stopAll() {
        for (const type of Object.keys(this.loops)) {
            const loop = this.loops[type];
            loop.recording = false;
            loop.playing = false;
            loop.nextEvent = 0;
        }
    }

    update() {
        const eventsToPlay = [];
        const currentTime = this.audioContext.currentTime;
        const scheduleUntil = currentTime + this.lookAhead;

        for (const type of Object.keys(this.loops)) {
            const loop = this.loops[type];

            // Автоматически завершаем запись после заданного числа тактов.
            if (loop.recording && currentTime >= loop.recordingEndTime) {
                this.stopRecording(type);
            }

            if (!loop.playing || loop.events.length === 0) {
                continue;
            }

            const loopDuration =
                this.timingSystem.getLoopDuration(loop.bars);

            // Защита от бесконечного цикла при некорректных данных.
            let checkedEvents = 0;

            while (loop.playing && checkedEvents < 1000) {
                if (loop.nextEvent >= loop.events.length) {
                    loop.nextEvent = 0;
                    loop.playbackStartTime += loopDuration;
                }

                const event = loop.events[loop.nextEvent];
                const eventTime =
                    loop.playbackStartTime + event.time;

                if (eventTime > scheduleUntil) {
                    break;
                }

                eventsToPlay.push({
                    type: type,
                    event: event,
                    time: eventTime
                });

                loop.nextEvent++;
                checkedEvents++;
            }
        }

        return eventsToPlay;
    }

    getEvents(type) {
        const loop = this.getLoop(type);

        return loop.events.map(event => ({
            ...event,
            notes: event.notes ? [...event.notes] : event.notes
        }));
    }

    getLoopInfo(type) {
        const loop = this.getLoop(type);

        return {
            bars: loop.bars,
            eventCount: loop.events.length,
            recording: loop.recording,
            playing: loop.playing
        };
    }
}