/**
 * Live Camera controller using navigator.mediaDevices.getUserMedia.
 * Supports front/back camera switching and clean teardown.
 */

import { compressImageSource } from './image-utils.js';

export class CameraController {
  constructor(videoEl) {
    this.videoEl = videoEl;
    this.stream = null;
    this.facingMode = 'environment';
    this.active = false;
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

    this.stop();

    const constraints = {
      video: {
        facingMode: { ideal: this.facingMode },
        width: { ideal: 1280 },
        height: { ideal: 960 },
      },
      audio: false,
    };

    try {
      this.stream = await navigator.mediaDevices.getUserMedia(constraints);
    } catch (err) {
      if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
        throw new Error('Bạn đã từ chối quyền truy cập camera. Hãy cấp quyền trong trình duyệt hoặc tải ảnh lên.');
      }
      if (err?.name === 'NotFoundError' || err?.name === 'DevicesNotFoundError') {
        throw new Error('Không tìm thấy camera trên thiết bị này.');
      }
      // Fallback without facingMode constraint for desktop webcams
      try {
        this.stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      } catch {
        throw new Error('Không thể khởi động camera. Hãy kiểm tra quyền truy cập hoặc ứng dụng khác đang dùng camera.');
      }
    }

    this.videoEl.srcObject = this.stream;
    this.videoEl.classList.toggle('mirrored', this.facingMode === 'user');
    await this.videoEl.play();
    this.active = true;
    return this.facingMode;
  }

  async flip() {
    this.facingMode = this.facingMode === 'environment' ? 'user' : 'environment';
    if (this.active) {
      return this.start();
    }
    return this.facingMode;
  }

  stop() {
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    if (this.videoEl) {
      this.videoEl.srcObject = null;
    }
    this.active = false;
  }

  async capture() {
    if (!this.active || !this.videoEl || !this.videoEl.videoWidth) {
      throw new Error('Camera chưa sẵn sàng. Hãy bật camera trước khi chụp.');
    }
    return compressImageSource(this.videoEl, {
      mirror: this.facingMode === 'user',
    });
  }
}
