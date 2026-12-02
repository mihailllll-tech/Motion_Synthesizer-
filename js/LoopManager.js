export class LoopManager {
    constructor(timingSystem) {
        this.timingSystem = timingSystem;
        this.audioContext = timingSystem.audioContext;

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
            startTime: 0,
            playbackStartTime: 0,
            nextEvent: 0
        };
    }

    startRecording(type, bars) {
        const loop = this.loops[type];

        if (!loop) {
            return;
        }

        loop.events = [];
        loop.bars = bars;
        loop.startTime = this.audioContext.currentTime;
        loop.recording = true;
    }

    // Добавляем музыкальное событие в цикл
    addEvent(type, event) {
        const loop = this.loops[type];

        if (!loop || !loop.recording) {
            return;
        }

        const time = this.audioContext.currentTime - loop.startTime;
        const loopDuration = this.timingSystem.getLoopDuration(loop.bars);

        if (time >= loopDuration) {
            return;
        }

        loop.events.push({
            ...event,
            time: time
        });
    }

    stopRecording(type) {
        const loop = this.loops[type];

        if (!loop) {
            return;
        }

        loop.recording = false;

        loop.events.sort((a, b) => a.time - b.time);
    }

    startPlayback(type) {
        const loop = this.loops[type];

        if (!loop || loop.events.length === 0) {
            return;
        }

        loop.playbackStartTime = this.audioContext.currentTime;
        loop.nextEvent = 0;
        loop.playing = true;
    }

    stopPlayback(type) {
        const loop = this.loops[type];

        if (!loop) {
            return;
        }

        loop.playing = false;
    }

    update() {
        const eventsToPlay = [];

        for (const type in this.loops) {
            const loop = this.loops[type];

            if (!loop.playing || loop.events.length === 0) {
                continue;
            }

            const loopDuration =
                this.timingSystem.getLoopDuration(loop.bars);

            const currentTime = this.audioContext.currentTime;

            while (loop.playing) {
                if (loop.nextEvent >= loop.events.length) {
                    loop.nextEvent = 0;
                    loop.playbackStartTime += loopDuration;
                }

                const event = loop.events[loop.nextEvent];

                const eventTime =
                    loop.playbackStartTime + event.time;

                // Небольшой запас для планирования звука
                if (eventTime > currentTime + 0.1) {
                    break;
                }

                eventsToPlay.push({
                    type: type,
                    event: event,
                    time: eventTime
                });

                loop.nextEvent++;
            }
        }

        return eventsToPlay;
    }

    // Получаем записанные события
    getEvents(type) {
        const loop = this.loops[type];

        if (!loop) {
            return [];
        }

        return loop.events;
    }
}