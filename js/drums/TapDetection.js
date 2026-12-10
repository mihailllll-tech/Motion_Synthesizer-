export class TapDetection {
    constructor(drumController, options = {}) {
        this.drumController = drumController;
        this.threshold = options.threshold ?? 0.08;     // Порог громкости (от 0.01 до 1.0)
        this.cooldownMs = options.cooldownMs ?? 150;    // Защита от двойного срабатывания в мс

        this.audioContext = null;
        this.analyser = null;
        this.mediaStream = null;
        this.dataArray = null;
        this.isRunning = false;
        this.lastTapTime = 0;
        this.rafId = null;
    }

    async start() {
        if (this.isRunning) return;

        try {
            this.mediaStream = await navigator.mediaDevices.getUserMedia({
                audio: {
                    echoCancellation: false,
                    noiseSuppression: false,
                    autoGainControl: false
                }
            });

            this.audioContext = new (window.AudioContext || window.webkitAudioContext)();
            const source = this.audioContext.createMediaStreamSource(this.mediaStream);

            this.analyser = this.audioContext.createAnalyser();
            this.analyser.fftSize = 512;
            source.connect(this.analyser);

            this.dataArray = new Float32Array(this.analyser.fftSize);
            this.isRunning = true;
            this._detectLoop();
        } catch (error) {
            console.error('[TapDetection] Не удалось получить доступ к микрофону:', error);
            throw error;
        }
    }

    stop() {
        this.isRunning = false;

        if (this.rafId) {
            cancelAnimationFrame(this.rafId);
            this.rafId = null;
        }

        if (this.mediaStream) {
            this.mediaStream.getTracks().forEach((track) => track.stop());
            this.mediaStream = null;
        }

        if (this.audioContext) {
            this.audioContext.close();
            this.audioContext = null;
        }
    }

    setThreshold(newThreshold) {
        this.threshold = newThreshold;
    }

    _detectLoop() {
        if (!this.isRunning) return;

        this.analyser.getFloatTimeDomainData(this.dataArray);

        // Считаем среднеквадратичную громкость
        let sumSquares = 0;
        for (let i = 0; i < this.dataArray.length; i++) {
            sumSquares += this.dataArray[i] * this.dataArray[i];
        }
        const rms = Math.sqrt(sumSquares / this.dataArray.length);

        const now = performance.now();
        if (rms > this.threshold && now - this.lastTapTime > this.cooldownMs) {
            this.lastTapTime = now;

            if (this.drumController && typeof this.drumController.handleTap === 'function') {
                this.drumController.handleTap({ timestamp: now });
            }
        }

        this.rafId = requestAnimationFrame(() => this._detectLoop());
    }
}