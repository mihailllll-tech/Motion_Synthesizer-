export class TapDetection {
    constructor(drumController, options = {}) {
        this.drumController = drumController;
        this.sharedAudioContext = options.audioContext ?? null;

        this.minThreshold = options.threshold ?? 0.04;
        this.threshold = this.minThreshold;
        this.cooldownMs = options.cooldownMs ?? 150;

        this.adaptiveNoiseFloor = options.adaptiveNoiseFloor ?? true;
        this.noiseMultiplier = options.noiseMultiplier ?? 3.2;
        this.calibrationDurationMs = options.calibrationDurationMs ?? 600;
        this.spikeRatio = options.spikeRatio ?? 1.6; // резкость скачка, чтобы отличать стук от голоса

        this.audioContext = null;
        this.analyser = null;
        this.mediaStream = null;
        this.dataArray = null;

        this.isRunning = false;
        this.isAboveThreshold = false;
        this.lastTapTime = 0;
        this.prevRms = 0;
        this.noiseFloor = 0;
        this.calibrationSamples = [];
        this.calibrationStartTime = 0;
        this.isCalibrating = false;

        this.rafId = null;
        this.startSessionId = 0;

        this.onLevelUpdate = options.onLevelUpdate ?? null;
        this.onTap = options.onTap ?? null;
        this.onError = options.onError ?? null;
    }

    async start() {
        if (this.isRunning) return;

        const sessionId = ++this.startSessionId;
        this.isRunning = true;

        try {
            if (!navigator.mediaDevices?.getUserMedia) {
                throw new Error('getUserMedia не поддерживается в этом браузере');
            }

            // отключаем встроенное шумоподавление, иначе браузер режет короткие стуки
            const stream = await navigator.mediaDevices.getUserMedia({
                audio: {
                    echoCancellation: false,
                    noiseSuppression: false,
                    autoGainControl: false
                }
            });

            // если нажали stop() пока висело окно разрешения микрофона
            if (!this.isRunning || sessionId !== this.startSessionId) {
                stream.getTracks().forEach((track) => track.stop());
                return;
            }

            this.mediaStream = stream;
            this.audioContext = this.sharedAudioContext
                || new (window.AudioContext || window.webkitAudioContext)();

            if (this.audioContext.state === 'suspended') {
                await this.audioContext.resume();
            }

            const source = this.audioContext.createMediaStreamSource(this.mediaStream);
            this.analyser = this.audioContext.createAnalyser();
            this.analyser.fftSize = 512;
            this.analyser.smoothingTimeConstant = 0.1;
            source.connect(this.analyser);

            this.dataArray = new Float32Array(this.analyser.fftSize);
            this.isAboveThreshold = false;
            this.prevRms = 0;

            if (this.adaptiveNoiseFloor) {
                this.calibrate();
            }

            this._detectLoop();
        } catch (error) {
            this.stop();
            if (typeof this.onError === 'function') {
                this.onError(error);
            }
            throw error;
        }
    }

    stop() {
        this.isRunning = false;
        this.isAboveThreshold = false;
        this.isCalibrating = false;
        this.startSessionId++;

        if (this.rafId) {
            cancelAnimationFrame(this.rafId);
            this.rafId = null;
        }

        if (this.mediaStream) {
            this.mediaStream.getTracks().forEach((track) => track.stop());
            this.mediaStream = null;
        }

        // не закрываем context, если он общий с AudioEngine
        if (this.audioContext && !this.sharedAudioContext) {
            this.audioContext.close();
        }
        this.audioContext = null;
        this.analyser = null;
        this.dataArray = null;
    }

    calibrate() {
        this.isCalibrating = true;
        this.calibrationSamples = [];
        this.calibrationStartTime = performance.now();
    }

    setThreshold(newThreshold) {
        this.minThreshold = Math.max(0.005, newThreshold);
        this.threshold = this.minThreshold;
    }

    _calculateRms() {
        if (!this.analyser || !this.dataArray) return 0;

        this.analyser.getFloatTimeDomainData(this.dataArray);
        let sumSquares = 0;
        for (let i = 0; i < this.dataArray.length; i++) {
            const sample = this.dataArray[i];
            sumSquares += sample * sample;
        }
        return Math.sqrt(sumSquares / this.dataArray.length);
    }

    _updateCalibration(rms, nowMs) {
        this.calibrationSamples.push(rms);

        if (nowMs - this.calibrationStartTime >= this.calibrationDurationMs) {
            if (!this.calibrationSamples.length) {
                this.isCalibrating = false;
                return;
            }

            const avgNoise = this.calibrationSamples.reduce((acc, val) => acc + val, 0) / this.calibrationSamples.length;
            this.noiseFloor = avgNoise;
            this.threshold = Math.max(this.minThreshold, avgNoise * this.noiseMultiplier);
            this.isCalibrating = false;
        }
    }

    _detectLoop() {
        if (!this.isRunning || !this.analyser || !this.dataArray) return;

        const nowMs = performance.now();
        const rms = this._calculateRms();

        if (typeof this.onLevelUpdate === 'function') {
            this.onLevelUpdate({
                rms,
                threshold: this.threshold,
                isCalibrating: this.isCalibrating
            });
        }

        if (this.isCalibrating) {
            this._updateCalibration(rms, nowMs);
            this.prevRms = rms;
            this.rafId = requestAnimationFrame(() => this._detectLoop());
            return;
        }

        const isLoudEnough = rms > this.threshold;
        const isSharpAttack = rms > this.prevRms * this.spikeRatio;

        if (isLoudEnough) {
            // срабатываем только на фронт удара, пока громкость не упадет обратно ниже порога
            if (!this.isAboveThreshold && isSharpAttack && nowMs - this.lastTapTime > this.cooldownMs) {
                this.lastTapTime = nowMs;
                const audioTime = this.audioContext ? this.audioContext.currentTime : nowMs / 1000;

                // по ТЗ силу удара не меряем, передаем только время
                if (typeof this.drumController?.handleTap === 'function') {
                    const event = this.drumController.handleTap({ time: audioTime });
                    if (typeof this.onTap === 'function') {
                        this.onTap(event);
                    }
                }
            }
            this.isAboveThreshold = true;
        } else {
            this.isAboveThreshold = false;
        }

        this.prevRms = rms;
        this.rafId = requestAnimationFrame(() => this._detectLoop());
    }
}