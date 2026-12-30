/**
 * Live Camera controller using navigator.mediaDevices.getUserMedia.
 * Supports front/back camera switching and clean teardown.
 */

import { compressImageSource } from './image-utils.js';

function stopTracks(stream) {
  if (!stream || typeof stream.getTracks !== 'function') return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // Ignore already-stopped tracks
    }
  }
}

export class CameraController {
  constructor(videoEl) {
    this.videoEl = videoEl;
    this.stream = null;
    this.facingMode = 'environment';
    this.active = false;
    this.starting = false;
    this._startToken = 0;

    this._onPageHide = () => {
      if (this.active || this.stream) this.stop();
    };
    this._onVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.hidden && (this.active || this.stream)) {
        this.stop();
      }
    };

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('pagehide', this._onPageHide);
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', this._onVisibilityChange);
    }
  }

  isSupported() {
    return Boolean(
      typeof navigator !== 'undefined' &&
        navigator.mediaDevices &&
        typeof navigator.mediaDevices.getUserMedia === 'function'
    );
  }

  async start() {
    if (!this.isSupported()) {
      throw new Error('Trình duyệt không hỗ trợ truy cập camera trực tiếp. Hãy dùng tab Tải / Dán ảnh.');
    }

    // Stop any previous stream and invalidate any in-flight start()
    this.stop();
    const token = ++this._startToken;
    this.starting = true;

    const constraints = {
      video: {
        facingMode: { ideal: this.facingMode },
        width: { ideal: 1280 },
        height: { ideal: 960 },
      },
      audio: false,
    };

    let acquiredStream = null;
    try {
      try {
        acquiredStream = await navigator.mediaDevices.getUserMedia(constraints);
      } catch (err) {
        const name = err?.name || '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          throw new Error('Bạn đã từ chối quyền truy cập camera. Hãy cấp quyền trong trình duyệt hoặc tải ảnh lên.');
        }
        if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          throw new Error('Không tìm thấy camera trên thiết bị này.');
        }
        if (name === 'NotReadableError' || name === 'TrackStartError') {
          throw new Error('Camera đang được sử dụng bởi ứng dụng khác. Hãy đóng ứng dụng đó rồi thử lại.');
        }
        // Fallback without facingMode/resolution constraints (e.g. OverconstrainedError on desktop webcams)
        try {
          acquiredStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        } catch (fallbackErr) {
          const fbName = fallbackErr?.name || '';
          if (fbName === 'NotAllowedError' || fbName === 'PermissionDeniedError') {
            throw new Error('Bạn đã từ chối quyền truy cập camera. Hãy cấp quyền trong trình duyệt hoặc tải ảnh lên.');
          }
          if (fbName === 'NotFoundError' || fbName === 'DevicesNotFoundError') {
            throw new Error('Không tìm thấy camera trên thiết bị này.');
          }
          if (fbName === 'NotReadableError' || fbName === 'TrackStartError') {
            throw new Error('Camera đang được sử dụng bởi ứng dụng khác. Hãy đóng ứng dụng đó rồi thử lại.');
          }
          throw new Error('Không thể khởi động camera. Hãy kiểm tra quyền truy cập hoặc ứng dụng khác đang dùng camera.');
        }
      }

      // Guard against race: if stop() or a newer start() ran while awaiting getUserMedia, release this stream immediately
      if (token !== this._startToken) {
        stopTracks(acquiredStream);
        return this.facingMode;
      }

      this.stream = acquiredStream;
      try {
        this.videoEl.srcObject = this.stream;
        this.videoEl.classList.toggle('mirrored', this.facingMode === 'user');
        await this.videoEl.play();
      } catch (playErr) {
        if (token === this._startToken) {
          this.stop();
        } else {
          stopTracks(acquiredStream);
        }
        throw playErr;
      }

      if (token !== this._startToken) {
        stopTracks(acquiredStream);
        return this.facingMode;
      }

      this.active = true;
      return this.facingMode;
    } finally {
      if (token === this._startToken) {
        this.starting = false;
      }
    }
  }

  async flip() {
    this.facingMode = this.facingMode === 'environment' ? 'user' : 'environment';
    if (this.active || this.starting) {
      return this.start();
    }
    return this.facingMode;
  }

  stop() {
    this._startToken += 1;
    this.starting = false;
    if (this.stream) {
      stopTracks(this.stream);
      this.stream = null;
    }
    if (this.videoEl) {
      this.videoEl.srcObject = null;
    }
    this.active = false;
  }

  destroy() {
    this.stop();
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('pagehide', this._onPageHide);
    }
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', this._onVisibilityChange);
    }
  }

  async capture() {
    if (
      !this.active ||
      !this.videoEl ||
      !this.videoEl.videoWidth ||
      !this.videoEl.videoHeight
    ) {
      throw new Error('Camera chưa sẵn sàng. Hãy bật camera và chờ khung hình hiển thị trước khi chụp.');
    }
    return compressImageSource(this.videoEl, {
      mirror: this.facingMode === 'user',
    });
  }
}
