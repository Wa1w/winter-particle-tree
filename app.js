(() => {
  'use strict';
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { alpha: true });
  document.querySelector('#scene').appendChild(canvas);
  const $ = selector => document.querySelector(selector);
  const gestureBtn = $('#gestureBtn');
  const micBtn = $('#micBtn');
  const lightsBtn = $('#lightsBtn');
  const photoBack = $('#photoBack');
  const photoFront = $('#photoFront');
  const photoClose = $('#photoClose');
  const handCursor = $('#handCursor');
  const audioMeter = $('#audioMeter');
  const soundLabel = $('.sound');
  let width, height, dpr, scale, rotation = 0, dragging = false, lastPointerX = 0;
  let lightsOn = false, flash = 0, toastTimer, lastFrame = 0;
  let cameraStream, video, hands, gestureRunning = false, handSeen = false;
  let captureCanvas, captureCtx, gestureStartedAt = 0, firstResultAt = 0, noHandNotice = false;
  let handsAssetRoot = new URL('vendor/mediapipe-hands/', document.baseURI).href;
  let micStream, audioCtx, analyser, timeData, frequencyData, micRunning = false;
  let noiseFloor = .008, highFloor = 10, blowStarted = 0, lastBlow = 0, micReadyAt = 0, micEnergy = 0;
  let blowAt = -10000, lastMeterUpdate = 0;
  const sparks = [];
  const photos = [];
  let focusedPhoto = null, photoPointer = null, handPinching = false, grabbedPhoto = null;
  let grabPalm = 0, grabZoom = 1;

  const random = (min, max) => min + Math.random() * (max - min);
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const snow = Array.from({ length: 85 }, () => ({ x: Math.random(), y: Math.random(), r: random(.5, 1.8), speed: random(.000018, .00006), drift: random(-.000014, .000014) }));
  const needles = Array.from({ length: 950 }, () => {
    const u = Math.random() ** .7;
    const angle = Math.random() * Math.PI * 2;
    return { x: Math.cos(angle) * (1 - u) * random(.55, 1.5), y: -2.14 + u * 4.24, z: Math.sin(angle) * (1 - u) * random(.55, 1.5), size: random(.7, 2), phase: random(0, 7) };
  });
  const ornaments = Array.from({ length: 54 }, (_, i) => {
    const u = .10 + (i / 54) * .82;
    const angle = u * Math.PI * 15 + .2;
    const radius = (1 - u) * 1.45;
    return { x: Math.cos(angle) * radius, y: -2.18 + u * 4.35, z: Math.sin(angle) * radius, phase: random(0, 6.28), color: ['#ffd78a', '#fff2c4', '#ff9b82', '#b9e8d0'][i % 4] };
  });

  function resize() {
    width = innerWidth; height = innerHeight;
    dpr = Math.min(devicePixelRatio || 1, 1.8);
    canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
    canvas.style.width = width + 'px'; canvas.style.height = height + 'px';
    scale = Math.min(width / 760, height / 740) * (width < 700 ? .77 : .65);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  addEventListener('resize', resize); resize();

  function notify(message) {
    const toast = $('#toast'); toast.textContent = message; toast.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => toast.classList.remove('show'), 2600);
  }
  function status(message, live = false) {
    $('#statusText').textContent = message; $('#status').classList.toggle('live', live);
  }
  function setLights(on, source = '') {
    lightsOn = on; flash = on ? 1 : 0;
    lightsBtn.innerHTML = `<span class="icon">${on ? '✦' : '✧'}</span>${on ? '熄灭灯光' : '点亮灯光'}`;
    lightsBtn.classList.toggle('active', on);
    lightsBtn.setAttribute('aria-pressed', String(on));
    if (source) notify(source + (on ? '点亮了灯光 ✨' : '熄灭了灯光'));
  }
  lightsBtn.onclick = () => setLights(!lightsOn, '手动');
  setLights(false);

  function closePhoto() {
    if (!focusedPhoto) return;
    focusedPhoto.fullImage?.remove(); focusedPhoto.fullImage = null;
    focusedPhoto.card.classList.remove('focused');
    focusedPhoto = null; grabbedPhoto = null; photoPointer = null;
    photoClose.classList.remove('visible');
    status('照片继续围绕圣诞树旋转', gestureRunning || micRunning);
  }
  function focusPhoto(photo, x = width * .5, y = height * .48) {
    if (focusedPhoto && focusedPhoto !== photo) {
      focusedPhoto.fullImage?.remove(); focusedPhoto.fullImage = null;
      focusedPhoto.card.classList.remove('focused');
    }
    focusedPhoto = photo; photo.x = x; photo.y = y; photo.zoom = Math.max(photo.zoom || 1, 5);
    if (!photo.fullImage && !photo.loadingFull) {
      const fullImage = new Image();
      fullImage.className = 'full-image'; fullImage.alt = '';
      photo.loadingFull = fullImage;
      fullImage.src = photo.src;
      fullImage.decode().then(() => {
        if (focusedPhoto === photo) { photo.fullImage = fullImage; photo.card.appendChild(fullImage); }
      }).catch(console.error).finally(() => { photo.loadingFull = null; });
    }
    photo.card.classList.add('focused'); photoClose.classList.add('visible');
    status('照片已抓取 · 前后移动手掌缩放', gestureRunning || micRunning);
  }
  function addPhoto(record) {
    const card = document.createElement('button');
    card.type = 'button'; card.className = 'photo-card';
    card.setAttribute('aria-label', `查看照片 ${photos.length + 1}`);
    const image = document.createElement('img'); image.alt = record.name || '圣诞树照片';
    image.loading = 'eager'; image.decoding = 'async';
    card.appendChild(image); photoFront.appendChild(card);
    const photo = { ...record, card, image, x: width * .5, y: height * .48, zoom: 5, orbitX: 0, orbitY: 0 };
    photos.push(photo);
    card.addEventListener('click', () => { if (focusedPhoto !== photo) focusPhoto(photo); });
    card.addEventListener('pointerdown', event => {
      event.stopPropagation();
      if (focusedPhoto !== photo) focusPhoto(photo, event.clientX, event.clientY);
      photoPointer = { photo, startX: event.clientX, startY: event.clientY, x: photo.x, y: photo.y };
      card.setPointerCapture(event.pointerId);
    });
    card.addEventListener('pointermove', event => {
      if (photoPointer?.photo !== photo) return;
      photo.x = clamp(photoPointer.x + event.clientX - photoPointer.startX, 35, width - 35);
      photo.y = clamp(photoPointer.y + event.clientY - photoPointer.startY, 45, height - 75);
    });
    card.addEventListener('pointerup', () => { photoPointer = null; });
    card.addEventListener('pointercancel', () => { photoPointer = null; });
    card.addEventListener('wheel', event => {
      event.preventDefault(); if (focusedPhoto !== photo) focusPhoto(photo);
      photo.zoom = clamp(photo.zoom + (event.deltaY < 0 ? .5 : -.5), 2.5, 10);
    }, { passive: false });
  }
  (window.PHOTO_FILES || []).forEach(name => addPhoto({ name, src: `./photo-assets/${encodeURIComponent(name)}`, thumbSrc: `./photo-thumbs/${encodeURIComponent(name)}` }));
  photoClose.onclick = closePhoto;
  function renderPhotos(time) {
    const count = photos.length;
    const visibleCount = Math.min(count, width < 700 ? 10 : 18);
    const turn = time * .00015 / (Math.PI * 2);
    const start = count > visibleCount ? Math.floor(turn) * visibleCount % count : 0;
    photos.forEach((photo, index) => {
      const slot = (index - start + count) % count;
      const visible = slot < visibleCount || photo === focusedPhoto;
      photo.card.classList.toggle('out-of-orbit', !visible);
      if (!visible) return;
      if (!photo.image.hasAttribute('src')) photo.image.src = photo.thumbSrc;
      if (photo === focusedPhoto) {
        if (photo.card.parentElement !== photoFront) photoFront.appendChild(photo.card);
        const topClearance = width < 700 ? 126 : 90;
        const bottomClearance = width < 700 ? 85 : 94;
        photo.zoom = Math.min(photo.zoom, 10, (height - topClearance - bottomClearance) / photo.card.offsetHeight, (width - 20) / photo.card.offsetWidth);
        const halfWidth = photo.card.offsetWidth * photo.zoom / 2;
        const halfHeight = photo.card.offsetHeight * photo.zoom / 2;
        photo.x = clamp(photo.x, halfWidth + 10, width - halfWidth - 10);
        photo.y = clamp(photo.y, topClearance + halfHeight, height - bottomClearance - halfHeight);
        photo.card.style.left = photo.x + 'px'; photo.card.style.top = photo.y + 'px';
        photo.card.style.transform = `translate(-50%, -50%) scale(${photo.zoom})`;
        photo.card.style.opacity = '1'; photo.card.style.zIndex = '100';
        return;
      }
      const phase = time * .00015 + rotation + slot * Math.PI * 2 / visibleCount;
      const heightOffset = ((slot * 7) % 5 - 2) * .37;
      const point = project(Math.cos(phase) * 2.35, heightOffset, Math.sin(phase) * 2.35);
      const layer = point.z < 0 ? photoBack : photoFront;
      if (photo.card.parentElement !== layer) layer.appendChild(photo.card);
      photo.orbitX = point.x; photo.orbitY = point.y;
      photo.card.style.left = point.x + 'px'; photo.card.style.top = point.y + 'px';
      photo.card.style.transform = `translate(-50%, -50%) scale(${.65 + (point.z + 2.35) * .09}) rotate(${Math.sin(phase) * 7}deg)`;
      photo.card.style.opacity = String(.57 + (point.z + 2.35) * .09);
      photo.card.style.zIndex = String(Math.round((point.z + 2) * 10));
    });
  }

  canvas.addEventListener('pointerdown', event => {
    if (focusedPhoto) closePhoto();
    dragging = true; lastPointerX = event.clientX; canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', event => {
    if (dragging) { rotation += (event.clientX - lastPointerX) * .009; lastPointerX = event.clientX; }
  });
  canvas.addEventListener('pointerup', () => dragging = false);
  canvas.addEventListener('pointercancel', () => dragging = false);
  addEventListener('keydown', event => {
    if (event.key === 'Escape') closePhoto();
    if (event.key === 'ArrowLeft') rotation -= .15;
    if (event.key === 'ArrowRight') rotation += .15;
    if (event.code === 'Space' && event.target.tagName !== 'BUTTON') { event.preventDefault(); setLights(!lightsOn); }
  });

  function project(x, y, z) {
    const sine = Math.sin(rotation), cosine = Math.cos(rotation);
    const rx = x * cosine - z * sine, rz = x * sine + z * cosine;
    return { x: width * (width < 700 ? .5 : .56) + rx * scale * 156,
      y: height * (width < 700 ? .55 : .50) - y * scale * 156 + rz * scale * 17, z: rz };
  }
  function glow(x, y, radius, color, alpha) {
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
    gradient.addColorStop(0, color.replace('ALPHA', String(alpha)));
    gradient.addColorStop(.28, color.replace('ALPHA', String(alpha * .25)));
    gradient.addColorStop(1, color.replace('ALPHA', '0'));
    ctx.fillStyle = gradient; ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }
  function drawBranch(x, y, z, radius, angle, tier) {
    const start = project(x, y + .12, z);
    const mid = project(x + Math.cos(angle) * radius * .57, y - .03, z + Math.sin(angle) * radius * .57);
    const tip = project(x + Math.cos(angle) * radius, y - .29 - radius * .10, z + Math.sin(angle) * radius);
    const spread = Math.max(4, (15 - tier * .65) * scale);
    const light = Math.max(0, (mid.z + 1.6) / 3.2);
    ctx.beginPath(); ctx.moveTo(start.x, start.y);
    ctx.quadraticCurveTo(mid.x - spread, mid.y - spread * .8, tip.x, tip.y);
    ctx.quadraticCurveTo(mid.x + spread * .55, mid.y + spread * 1.55, start.x, start.y + spread * .75);
    ctx.closePath();
    ctx.fillStyle = `hsl(${145 + tier * .45}  ${29 + light * 8}% ${12 + light * 17}%)`;
    ctx.fill();
    ctx.strokeStyle = `rgba(134,190,143,${.10 + light * .14})`;
    ctx.lineWidth = Math.max(.5, scale * 1.1); ctx.stroke();
    if (tier % 2 === 0) {
      ctx.beginPath(); ctx.moveTo(start.x, start.y);
      ctx.quadraticCurveTo(mid.x, mid.y - spread * .5, tip.x, tip.y);
      ctx.strokeStyle = `rgba(156,209,159,${.08 + light * .13})`;
      ctx.stroke();
    }
  }
  function drawTree(time) {
    const burst = clamp(1 - (time - blowAt) / 2200, 0, 1);
    const center = project(0, -2.26, 0);
    glow(center.x, center.y - 215 * scale, 300 * scale, 'rgba(50,119,83,ALPHA)', .22);
    glow(center.x, center.y + 12 * scale, 200 * scale, 'rgba(102,194,122,ALPHA)', lightsOn ? .32 + burst * .35 : .12);
    ctx.beginPath(); ctx.ellipse(center.x, center.y + 14 * scale, 136 * scale, 15 * scale, 0, 0, Math.PI * 2);
    ctx.fillStyle = lightsOn ? 'rgba(211,186,117,.17)' : 'rgba(103,141,112,.12)'; ctx.fill();
    ctx.fillStyle = '#503d2b'; ctx.fillRect(center.x - 9 * scale, center.y - 9 * scale, 18 * scale, 41 * scale);

    const rightEdge = [], leftEdge = [];
    for (let tier = 11; tier >= 0; tier--) {
      const y = -1.97 + tier * .35, radius = 1.51 * (1 - tier / 12) ** .82;
      rightEdge.push(project(radius * .62, y + .13, 0), project(radius * 1.02, y - .26, 0));
      leftEdge.push(project(-radius * .62, y + .13, 0), project(-radius * 1.02, y - .26, 0));
    }
    ctx.beginPath();
    const apex = project(0, 2.19, 0); ctx.moveTo(apex.x, apex.y);
    for (const point of rightEdge) ctx.lineTo(point.x, point.y);
    for (const point of leftEdge.reverse()) ctx.lineTo(point.x, point.y);
    ctx.closePath();
    const foliage = ctx.createLinearGradient(center.x - 190 * scale, 0, center.x + 190 * scale, 0);
    foliage.addColorStop(0, '#102e27'); foliage.addColorStop(.45, '#1c4b36'); foliage.addColorStop(1, '#12382c');
    ctx.fillStyle = foliage; ctx.fill();

    const branches = [];
    for (let tier = 0; tier < 12; tier++) {
      const y = -1.97 + tier * .35, radius = 1.51 * (1 - tier / 12) ** .82;
      for (let i = 0; i < 13; i++) {
        const angle = i / 13 * Math.PI * 2 + tier * .31;
        branches.push({ y, radius, angle, tier, depth: Math.sin(angle + rotation) });
      }
    }
    branches.sort((a, b) => a.depth - b.depth || a.tier - b.tier);
    for (const branch of branches) drawBranch(0, branch.y, 0, branch.radius, branch.angle, branch.tier);

    for (const needle of needles) {
      const point = project(needle.x, needle.y, needle.z);
      const brightness = Math.max(0, (point.z + 1.2) / 2.5);
      ctx.fillStyle = `rgba(169,219,170,${.09 + brightness * .32})`;
      ctx.fillRect(point.x, point.y, needle.size * scale, needle.size * scale * 1.6);
    }

    // A strand of gold follows the surface of the tree as it turns.
    ctx.beginPath();
    for (let i = 0; i <= 280; i++) {
      const u = i / 280, angle = u * Math.PI * 15 + .2, radius = (1 - u) * 1.45;
      const point = project(Math.cos(angle) * radius, -2.18 + u * 4.35, Math.sin(angle) * radius);
      i ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y);
    }
    ctx.strokeStyle = lightsOn ? 'rgba(245,208,130,.68)' : 'rgba(165,142,90,.25)';
    ctx.lineWidth = Math.max(1, 1.65 * scale); ctx.stroke();

    for (const ornament of ornaments) {
      const point = project(ornament.x, ornament.y, ornament.z);
      const pulse = .78 + .22 * Math.sin(time * .0028 + ornament.phase);
      const radius = (3.1 + (point.z > 0 ? .9 : 0)) * scale;
      const sweepDelay = (ornament.y + 2.18) / 4.35 * 750;
      const sweep = clamp(1 - Math.abs(time - blowAt - sweepDelay) / 430, 0, 1);
      const power = burst * .35 + sweep * .95 + micEnergy * .5;
      if (lightsOn) {
        glow(point.x, point.y, (24 + power * 28) * scale, 'rgba(255,206,117,ALPHA)', clamp((.45 + flash * .23 + power * .45) * pulse, 0, 1));
        ctx.save(); ctx.shadowColor = ornament.color; ctx.shadowBlur = (18 + power * 20) * scale;
      }
      ctx.beginPath(); ctx.arc(point.x, point.y, radius * (lightsOn ? 1.22 + power * .75 : 1), 0, Math.PI * 2);
      ctx.fillStyle = lightsOn ? ornament.color : 'rgba(174,136,87,.68)'; ctx.fill();
      if (lightsOn) { ctx.restore(); ctx.beginPath(); ctx.arc(point.x - radius * .25, point.y - radius * .25, radius * .25, 0, Math.PI * 2); ctx.fillStyle = '#fffbea'; ctx.fill(); }
    }

    const star = project(0, 2.36, 0);
    if (lightsOn) glow(star.x, star.y, (83 + burst * 45) * scale, 'rgba(255,216,135,ALPHA)', clamp(.57 + flash * .22 + burst * .28, 0, 1));
    ctx.save(); ctx.translate(star.x, star.y); ctx.scale(scale, scale);
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const angle = -Math.PI / 2 + i * Math.PI / 5, radius = i % 2 ? 10 : 24;
      i ? ctx.lineTo(Math.cos(angle) * radius, Math.sin(angle) * radius) : ctx.moveTo(Math.cos(angle) * radius, Math.sin(angle) * radius);
    }
    ctx.closePath(); ctx.fillStyle = lightsOn ? '#fff0bb' : '#b49763';
    ctx.shadowColor = '#ffe2a0'; ctx.shadowBlur = lightsOn ? 26 : 3; ctx.fill(); ctx.restore();
  }
  function draw(time) {
    requestAnimationFrame(draw);
    if (time - lastFrame < (width < 700 ? 40 : 30)) return;
    const delta = Math.min(60, time - lastFrame); lastFrame = time;
    ctx.clearRect(0, 0, width, height);
    const centerX = width * (width < 700 ? .5 : .56), centerY = height * .53;
    glow(centerX, centerY, Math.min(width, height) * .42, 'rgba(63,130,88,ALPHA)', lightsOn ? .21 : .11);
    drawTree(time);
    for (let index = sparks.length - 1; index >= 0; index--) {
      const spark = sparks[index], age = (time - spark.start) / 1100;
      if (age >= 1) { sparks.splice(index, 1); continue; }
      ctx.beginPath();
      ctx.arc(spark.x + spark.vx * age, spark.y + spark.vy * age + 28 * age * age, (1 - age) * spark.size, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255,225,155,${(1 - age) * .88})`; ctx.fill();
    }
    renderPhotos(time);
    for (const flake of snow) {
      flake.y += flake.speed * delta; flake.x += flake.drift * delta;
      if (flake.y > 1.03) { flake.y = -.03; flake.x = Math.random(); }
      if (flake.x > 1.02) flake.x = -.02; if (flake.x < -.02) flake.x = 1.02;
      ctx.beginPath(); ctx.arc(flake.x * width, flake.y * height, flake.r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(238,243,228,.67)'; ctx.fill();
    }
    flash *= .93;
  }
  requestAnimationFrame(draw);

  function loadScript(url) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script'); script.src = url; script.async = true;
      const timeout = setTimeout(() => { script.remove(); reject(new Error('手势模型加载超时')); }, 12000);
      script.onload = () => { clearTimeout(timeout); resolve(); };
      script.onerror = () => { clearTimeout(timeout); script.remove(); reject(new Error('手势模型下载失败')); };
      document.head.appendChild(script);
    });
  }
  async function startGesture() {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('此浏览器不支持摄像头访问');
    cameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
    video = document.createElement('video'); video.className = 'camera-source';
    video.autoplay = true; video.muted = true; video.playsInline = true;
    video.setAttribute('playsinline', ''); video.setAttribute('aria-hidden', 'true');
    document.body.appendChild(video);
    video.srcObject = cameraStream; await video.play();
    let assetRoot = handsAssetRoot;
    if (!window.Hands) {
      try { await loadScript(assetRoot + 'hands.js'); }
      catch {
        assetRoot = 'https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1646424915/';
        try { await loadScript(assetRoot + 'hands.js'); }
        catch {
          assetRoot = 'https://unpkg.com/@mediapipe/hands@0.4.1646424915/';
          await loadScript(assetRoot + 'hands.js');
        }
      }
    }
    handsAssetRoot = assetRoot;
    hands = new window.Hands({ locateFile: file => assetRoot + file });
    hands.setOptions({ maxNumHands: 1, modelComplexity: 0, minDetectionConfidence: .35, minTrackingConfidence: .4 });
    captureCanvas = document.createElement('canvas');
    captureCanvas.width = 320; captureCanvas.height = 240;
    captureCtx = captureCanvas.getContext('2d');
    hands.onResults(result => {
      if (!gestureRunning) return;
      if (!firstResultAt) {
        firstResultAt = performance.now();
        gestureBtn.innerHTML = '<span class="icon">✋</span>关闭手势';
      }
      const hand = result.multiHandLandmarks?.[0];
      if (hand) {
        gestureBtn.classList.remove('tracking'); gestureBtn.classList.add('seeing');
        const thumb = hand[4], finger = hand[8], wrist = hand[0], knuckle = hand[9];
        const x = (1 - (thumb.x + finger.x) * .5) * width;
        const y = (thumb.y + finger.y) * .5 * height;
        const palm = Math.hypot(wrist.x - knuckle.x, wrist.y - knuckle.y);
        const pinch = Math.hypot(thumb.x - finger.x, thumb.y - finger.y);
        const threshold = clamp(palm * .68, .055, .15);
        const curledFingers = [[8, 5], [12, 9], [16, 13], [20, 17]].filter(([tip, base]) =>
          Math.hypot(hand[tip].x - hand[base].x, hand[tip].y - hand[base].y) < palm * .72).length;
        const pinching = pinch < threshold * (handPinching ? 1.35 : 1) || curledFingers >= 3;
        handCursor.style.left = x + 'px'; handCursor.style.top = y + 'px';
        handCursor.classList.add('visible'); handCursor.classList.toggle('pinching', pinching);
        if (!handSeen) { handSeen = true; status('已识别手掌 · 捏合照片来抓取', true); }
        if (pinching && !handPinching) {
          const closeRect = photoClose.getBoundingClientRect();
          if (focusedPhoto && x >= closeRect.left - 25 && x <= closeRect.right + 25 && y >= closeRect.top - 25 && y <= closeRect.bottom + 25) {
            closePhoto();
          } else {
            let nearest = focusedPhoto;
            if (!nearest) {
              let nearestDistance = Infinity;
              for (const photo of photos) {
                if (photo.card.parentElement !== photoFront || photo.card.classList.contains('out-of-orbit')) continue;
                const rect = photo.card.getBoundingClientRect();
                const distance = Math.hypot(x - (rect.left + rect.width / 2), y - (rect.top + rect.height / 2));
                if (distance < nearestDistance) { nearest = photo; nearestDistance = distance; }
              }
            }
            if (nearest) {
              focusPhoto(nearest, x, y); grabbedPhoto = nearest; grabPalm = Math.max(.01, palm); grabZoom = nearest.zoom;
              status('抓取成功 · 手掌前后移动缩放', true);
            }
          }
        }
        if (pinching && grabbedPhoto) {
          grabbedPhoto.x = clamp(x, 35, width - 35);
          grabbedPhoto.y = clamp(y, 45, height - 75);
          grabbedPhoto.zoom = clamp(grabZoom * palm / grabPalm, 2.5, 10);
        }
        if (!pinching && handPinching) {
          grabbedPhoto = null;
          if (focusedPhoto) status('照片已放开 · 再捏合可继续调整', true);
        }
        handPinching = pinching;
      } else {
        gestureBtn.classList.remove('seeing'); gestureBtn.classList.add('tracking');
        handPinching = false; grabbedPhoto = null;
        handCursor.classList.remove('visible', 'pinching');
        if (handSeen) { handSeen = false; status('摄像头已连接 · 请将手掌放在镜头前', true); }
        if (!noHandNotice && performance.now() - firstResultAt > 7000) {
          noHandNotice = true;
          notify('未识别到手掌，应用内浏览器可尝试在系统浏览器打开');
        }
      }
    });
    gestureRunning = true; handSeen = false; handPinching = false; noHandNotice = false; firstResultAt = 0;
    gestureStartedAt = performance.now();
    gestureBtn.innerHTML = '<span class="icon">…</span>识别中'; gestureBtn.classList.add('active', 'tracking');
    status('摄像头已连接 · 请将手掌放在镜头前', true);
    notify('捏合或握拳抓取，手掌前后移动可缩放');
    const detect = async () => {
      if (!gestureRunning) return;
      try {
        if (video.readyState >= 2 && video.videoWidth > 0) {
          captureCtx.drawImage(video, 0, 0, captureCanvas.width, captureCanvas.height);
          let timer;
          try {
            await Promise.race([
              hands.send({ image: captureCanvas }),
              new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('手势模型无响应，请在系统浏览器打开')), firstResultAt ? 12000 : 45000); })
            ]);
          } finally { clearTimeout(timer); }
        } else if (performance.now() - gestureStartedAt > 8000) {
          throw new Error('摄像头没有画面，请在系统浏览器打开');
        }
      } catch (error) {
        console.error(error); status('手势识别中断，请重新开启', false);
        notify(error.message || '手势识别中断，请重新开启'); stopGesture(); return;
      }
      if (gestureRunning) setTimeout(detect, 75);
    };
    detect();
  }
  function stopGesture() {
    gestureRunning = false; handSeen = false; handPinching = false; grabbedPhoto = null; firstResultAt = 0;
    captureCanvas = null; captureCtx = null;
    handCursor.classList.remove('visible', 'pinching');
    cameraStream?.getTracks().forEach(track => track.stop()); cameraStream = null;
    if (video) { video.srcObject = null; video.remove(); video = null; }
    hands?.close(); hands = null;
    gestureBtn.innerHTML = '<span class="icon">✋</span>开启手势'; gestureBtn.classList.remove('active', 'tracking', 'seeing');
    gestureBtn.disabled = false;
  }
  gestureBtn.onclick = async () => {
    if (gestureRunning) { stopGesture(); status(micRunning ? '麦克风已连接 · 对麦克风吹气' : '手势已关闭', micRunning); return; }
    gestureBtn.disabled = true; gestureBtn.innerHTML = '<span class="icon">…</span>连接中';
    try { await startGesture(); } catch (error) { console.error(error); stopGesture(); status(error.message || '手势连接失败', false); notify(error.message || '请检查摄像头权限和网络'); }
    gestureBtn.disabled = false;
  };

  function igniteBlow(now) {
    setLights(true);
    blowAt = now; flash = 1; sparks.length = 0;
    for (let index = 0; index < 46; index++) {
      const ornament = ornaments[index % ornaments.length];
      const point = project(ornament.x, ornament.y, ornament.z);
      sparks.push({ x: point.x, y: point.y, vx: random(-90, 90), vy: random(-135, 25), size: random(1.2, 3.6), start: now });
    }
    notify('吹气成功 · 圣诞树亮起来了 ✨');
    status('已检测到吹气 · 灯光正在绽放', true);
  }
  async function startMic() {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('此浏览器不支持麦克风访问');
    micStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    audioCtx = new (window.AudioContext || window.webkitAudioContext)(); await audioCtx.resume();
    analyser = audioCtx.createAnalyser(); analyser.fftSize = 2048; analyser.smoothingTimeConstant = .45;
    audioCtx.createMediaStreamSource(micStream).connect(analyser);
    timeData = new Uint8Array(analyser.fftSize); frequencyData = new Uint8Array(analyser.frequencyBinCount);
    noiseFloor = .008; highFloor = 10; blowStarted = 0; lastBlow = 0; micEnergy = 0;
    micReadyAt = performance.now() + 600; micRunning = true;
    micBtn.innerHTML = '<span class="icon">◖</span>关闭吹气'; micBtn.classList.add('active');
    audioMeter.classList.add('live');
    status('麦克风已连接 · 对麦克风持续吹气', true); notify('吹气会让整棵树的灯光绽放');
  }
  function stopMic() {
    micRunning = false; micStream?.getTracks().forEach(track => track.stop()); micStream = null;
    audioCtx?.close(); audioCtx = null; analyser = null;
    audioMeter.classList.remove('live'); audioMeter.querySelector('i').style.width = '0%'; micEnergy = 0;
    micBtn.innerHTML = '<span class="icon">◖</span>开启吹气'; micBtn.classList.remove('active'); micBtn.disabled = false;
    soundLabel.textContent = 'SOUND ON · BLOW TO GLOW';
  }
  micBtn.onclick = async () => {
    if (micRunning) { stopMic(); status(gestureRunning ? '摄像头已连接 · 请将手掌放入画面' : '吹气已关闭', gestureRunning); return; }
    micBtn.disabled = true; micBtn.innerHTML = '<span class="icon">…</span>连接中';
    try { await startMic(); } catch (error) { console.error(error); stopMic(); status(error.message || '麦克风连接失败', false); notify(error.message || '请检查麦克风权限'); }
    micBtn.disabled = false;
  };
  function listen() {
    requestAnimationFrame(listen);
    if (!micRunning || !analyser) return;
    analyser.getByteTimeDomainData(timeData); analyser.getByteFrequencyData(frequencyData);
    let square = 0; for (const sample of timeData) { const value = (sample - 128) / 128; square += value * value; }
    const rms = Math.sqrt(square / timeData.length);
    const low = Math.round(1700 * analyser.fftSize / audioCtx.sampleRate);
    const high = Math.min(frequencyData.length, Math.round(6200 * analyser.fftSize / audioCtx.sampleRate));
    let hiss = 0; for (let i = low; i < high; i++) hiss += frequencyData[i]; hiss /= Math.max(1, high - low);
    const now = performance.now();
    if (now < micReadyAt) {
      noiseFloor = noiseFloor * .9 + rms * .1;
      highFloor = highFloor * .9 + hiss * .1;
      return;
    }
    const blowing = rms > Math.max(.018, noiseFloor * 1.7)
      && (hiss > Math.max(10, highFloor * 1.3) || rms > Math.max(.055, noiseFloor * 3.5));
    if (blowing) {
      if (!blowStarted) blowStarted = now;
      if (now - blowStarted > 180 && now - lastBlow > 1700) {
        igniteBlow(now); lastBlow = now; blowStarted = 0;
      }
    } else blowStarted = 0;
    if (!blowing) { noiseFloor = noiseFloor * .992 + rms * .008; highFloor = highFloor * .992 + hiss * .008; }
    micEnergy = micEnergy * .76 + clamp((rms - noiseFloor) * 9, 0, 1) * .24;
    const meter = clamp((rms - noiseFloor) * 1150, 0, 100);
    audioMeter.querySelector('i').style.width = meter + '%';
    soundLabel.textContent = `MIC ${Math.round(meter)}% · ${blowing ? '检测到气流' : '对麦克风吹气'}`;
    if (now - lastMeterUpdate > 350 && now - blowAt > 1900) {
      status(blowing ? '检测到气流 · 请持续吹气' : '麦克风已连接 · 对麦克风持续吹气', true);
      lastMeterUpdate = now;
    }
  }
  requestAnimationFrame(listen);
})();
