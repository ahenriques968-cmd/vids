(function (global) {
  // Capture only on an administrator's explicit request. Wasabi sources use an
  // authenticated same-origin stream; external public sources still need CORS.
  async function capture(url) {
    var video = document.createElement('video');
    video.crossOrigin = 'anonymous'; video.muted = true; video.playsInline = true; video.preload = 'auto';
    try {
      await new Promise(function (resolve, reject) {
        var ready = false;
        var timer = setTimeout(function () { finish(new Error('O vídeo demorou a responder. Tente novamente.')); }, 30000);
        function finish(error) {
          if (ready) return; ready = true; clearTimeout(timer);
          video.onloadedmetadata = video.onseeked = video.onloadeddata = video.onerror = null;
          error ? reject(error) : resolve();
        }
        video.onerror = function () { finish(new Error('Não foi possível abrir o vídeo para gerar a thumbnail.')); };
        video.onloadedmetadata = function () {
          var time = Number.isFinite(video.duration) ? Math.min(3, Math.max(0, video.duration - 0.1)) : 3;
          video.onseeked = function () { if (video.readyState >= 2) finish(); };
          video.onloadeddata = function () { if (!video.seeking && Math.abs(video.currentTime - time) < 0.15) finish(); };
          video.currentTime = time;
        };
        video.src = url; video.load();
      });
      var canvas = document.createElement('canvas'); canvas.width = 480; canvas.height = 270;
      var context = canvas.getContext('2d');
      if (!context || !video.videoWidth || !video.videoHeight) throw new Error('Não foi possível capturar a imagem do vídeo.');
      var scale = Math.max(480 / video.videoWidth, 270 / video.videoHeight);
      var width = video.videoWidth * scale, height = video.videoHeight * scale;
      context.drawImage(video, (480 - width) / 2, (270 - height) / 2, width, height);
      return await new Promise(function (resolve, reject) {
        canvas.toBlob(function (blob) { blob ? resolve(blob) : reject(new Error('Não foi possível gerar o JPEG.')); }, 'image/jpeg', 0.76);
      });
    } catch (error) {
      if (error.name === 'SecurityError') throw new Error('O endereço público do vídeo precisa permitir CORS para gerar a thumbnail.');
      throw error;
    } finally {
      video.pause(); video.removeAttribute('src'); video.load();
    }
  }
  global.AdminThumbnails = { capture: capture };
})(window);
