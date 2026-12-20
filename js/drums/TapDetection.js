export class TapDetection {
    constructor(drumController, options = {}) {
        this.drumController = drumController;
        this.sharedAudioContext = options.audioContext ?? null;

        this.minThreshold = options.threshold ?? 0.04;
        this.threshold = this.minThreshold;
        this.cooldownMs = options.cooldownMs ?? 150;

        this.adaptiveNoiseFloor = options.adaptiveNoiseFloor ?? true;
        this.calibrationMode = options.calibrationMode ?? (this.adaptiveNoiseFloor ? 'auto' : 'manual');
        this.noiseMultiplier = options.noiseMultiplier ?? 3.2;
        this.calibrationDurationMs = options.calibrationDurationMs ?? 600;
        this.spikeRatio = options.spikeRatio ?? 1.6; // отсекаем плавный фон и речь, оставляем резкий стук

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

    _isCurrentSession(sessionId) {
        return this.isRunning && sessionId === this.startSessionId;
    }

    _stopStream(stream) {
        if (!stream || typeof stream.getTracks !== 'function') return;
        stream.getTracks().forEach((track) => track.stop());
    }

    async start() {
        if (this.isRunning) return;

        const sessionId = ++this.startSessionId;
        this.isRunning = true;

        let stream = null;
        let ctx = null;

        try {
            if (!navigator.mediaDevices?.getUserMedia) {
                throw new Error('getUserMedia не поддерживается в этом браузере');
            }

            // отключаем шумоподавление и автоусиление, чтобы не резать атаку короткого удара
            stream = await navigator.mediaDevices.getUserMedia({
                audio: {
                    echoCancellation: false,
                    noiseSuppression: false,
                    autoGainControl: false
                }
            });

            if (!this._isCurrentSession(sessionId)) {
                this._stopStream(stream);
                return;
            }

            ctx = this.sharedAudioContext
                || new (window.AudioContext || window.webkitAudioContext)();

            if (ctx.state === 'suspended') {
                await ctx.resume();
            }

            if (!this._isCurrentSession(sessionId)) {
                this._stopStream(stream);
                if (!this.sharedAudioContext && ctx.state !== 'closed') {
                    ctx.close();
                }
                return;
            }

            this.mediaStream = stream;
            this.audioContext = ctx;

            const source = this.audioContext.createMediaStreamSource(this.mediaStream);
            this.analyser = this.audioContext.createAnalyser();
            this.analyser.fftSize = 512;
            this.analyser.smoothingTimeConstant = 0.1;
            source.connect(this.analyser);

            this.dataArray = new Float32Array(this.analyser.fftSize);
            this.isAboveThreshold = false;
            this.prevRms = 0;

            if (this.calibrationMode === 'auto' && this.adaptiveNoiseFloor) {
                this.calibrate();
            }

            this._detectLoop(sessionId);
        } catch (error) {
            this._stopStream(stream);
            if (ctx && !this.sharedAudioContext && ctx.state !== 'closed') {
                ctx.close();
            }

            // чужая или уже отменённая сессия не должна гасить новый активный поток
            if (sessionId === this.startSessionId) {
                this.stop();
                if (typeof this.onError === 'function') {
                    this.onError(error);
                }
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
            this._stopStream(this.mediaStream);
            this.mediaStream = null;
        }

        // общий AudioContext закрывает владелец
        if (this.audioContext && !this.sharedAudioContext) {
            this.audioContext.close();
        }
        this.audioContext = null;
        this.analyser = null;
        this.dataArray = null;
    }

    calibrate() {
        this.calibrationMode = 'auto';
        this.adaptiveNoiseFloor = true;
        this.isCalibrating = true;
        this.calibrationSamples = [];
        this.calibrationStartTime = performance.now();
    }

    setCalibrationMode(mode) {
        if (mode !== 'auto' && mode !== 'manual') {
            console.warn(`[TapDetection] Неизвестный режим калибровки: ${mode}`);
            return false;
        }

        this.calibrationMode = mode;
        if (mode === 'manual') {
            this.adaptiveNoiseFloor = false;
            this.isCalibrating = false;
            this.threshold = this.minThreshold;
        } else {
            this.adaptiveNoiseFloor = true;
            if (this.isRunning) {
                this.calibrate();
            }
        }
        return true;
    }

    setManualThreshold(threshold) {
        if (typeof threshold !== 'number' || !Number.isFinite(threshold) || threshold <= 0) {
            return false;
        }
        this.calibrationMode = 'manual';
        this.isCalibrating = false;
        this.manualThreshold = threshold;
        this.threshold = threshold;
        return true;
    }

    setThreshold(newThreshold) {
        if (typeof newThreshold !== 'number' || !Number.isFinite(newThreshold)) {
            return false;
        }
        this.minThreshold = Math.max(0.005, newThreshold);
        this.threshold = this.minThreshold;
        return true;
    }

    getCalibrationState() {
        return {
            mode: this.calibrationMode,
            isCalibrating: this.isCalibrating,
            noiseFloor: this.noiseFloor,
            threshold: this.threshold,
            minThreshold: this.minThreshold
        };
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
        // резкие скачки во время калибровки не тянем в фоновый шум
        if (rms <= this.minThreshold * 1.5) {
            this.calibrationSamples.push(rms);
        }

        if (nowMs - this.calibrationStartTime >= this.calibrationDurationMs) {
            if (!this.calibrationSamples.length) {
                this.threshold = this.minThreshold;
                this.isCalibrating = false;
                return;
            }

            const avgNoise = this.calibrationSamples.reduce((acc, val) => acc + val, 0)
                / this.calibrationSamples.length;
            this.noiseFloor = avgNoise;
            this.threshold = Math.max(this.minThreshold, avgNoise * this.noiseMultiplier);
            this.isCalibrating = false;
        }
    }

    _detectLoop(sessionId = this.startSessionId) {
        if (!this._isCurrentSession(sessionId) || !this.analyser || !this.dataArray) return;

        const nowMs = performance.now();
        const rms = this._calculateRms();

        if (typeof this.onLevelUpdate === 'function') {
            this.onLevelUpdate({
                rms,
                threshold: this.threshold,
                isCalibrating: this.isCalibrating,
                mode: this.calibrationMode
            });
        }

        if (this.isCalibrating && this.calibrationMode === 'auto') {
            this._updateCalibration(rms, nowMs);
            this.prevRms = rms;
            this.rafId = requestAnimationFrame(() => this._detectLoop(sessionId));
            return;
        }

        const isLoudEnough = rms > this.threshold;
        const isSharpAttack = rms > this.prevRms * this.spikeRatio;

        if (isLoudEnough) {
            // триггерим только на нарастании, пока сигнал не упадёт ниже порога
            if (!this.isAboveThreshold && isSharpAttack && nowMs - this.lastTapTime > this.cooldownMs) {
                this.lastTapTime = nowMs;
                // силу удара не считаем, берём только время в секундах из AudioContext
                const audioTime = this.audioContext ? this.audioContext.currentTime : nowMs / 1000;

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
        this.rafId = requestAnimationFrame(() => this._detectLoop(sessionId));
    }
}