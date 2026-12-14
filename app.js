/* Mismatch - color hunt game */
(function () {
  'use strict';

  /* ---------- Data ---------- */
  var PALETTE = [
    { name: 'Laal',   en: 'Red',    hex: '#e33a3a' },
    { name: 'Orange', en: 'Orange', hex: '#f0891f' },
    { name: 'Peela',  en: 'Yellow', hex: '#f0cd10' },
    { name: 'Hara',   en: 'Green',  hex: '#2aa84e' },
    { name: 'Neela',  en: 'Blue',   hex: '#2a6bef' },
    { name: 'Jamni',  en: 'Purple', hex: '#8a3ce0' },
    { name: 'Gulabi', en: 'Pink',   hex: '#ef4b96' },
    { name: 'Bhoora', en: 'Brown',  hex: '#8a5a30' }
  ];

  var SIGMA = 18;      /* color tolerance for match (stricter, so wrong colors score lower) */
  var MIN_MATCH = 30;  /* below this the photo does not count as a match */
  var MICRO = 96;      /* analysis resolution */
  var THUMB = 420;     /* saved photo size */

  var state = {
    players: 2,
    color: null,       /* {name, en, hex, lab} */
    photos: [],        /* index -> {score, thumb} */
    turn: 0,
    lastColor: null,
    timeLimit: 120,    /* seconds per turn */
    timeUp: false,
    stopped: false,
    deadline: 0,
    timer: null,
    pausedLeft: 0
  };

  var $ = function (id) { return document.getElementById(id); };

  var screens = {
    players: $('screen-players'),
    shake: $('screen-shake'),
    color: $('screen-color'),
    turn: $('screen-turn'),
    shoot: $('screen-shoot'),
    result: $('screen-result')
  };

  /* Screen order: used to pick the slide direction (iPhone push / pop). */
  var ORDER = { players: 0, shake: 1, color: 2, turn: 3, shoot: 4, result: 5 };
  var currentKey = 'players';
  var animTimer = null;

  var IN_CLASSES = ['anim-in-fwd', 'anim-in-back'];
  var OUT_CLASSES = ['anim-out-fwd', 'anim-out-back'];

  function reduceMotion() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function clearAnim(el) {
    el.classList.remove('leaving');
    IN_CLASSES.concat(OUT_CLASSES).forEach(function (c) { el.classList.remove(c); });
  }

  function show(name) {
    var next = screens[name];
    if (!next || name === currentKey) { return; }
    var prev = screens[currentKey];
    var back = ORDER[name] < ORDER[currentKey];
    currentKey = name;

    clearTimeout(animTimer);
    /* Clean every other screen, so a fast tap sequence cannot leave one stuck on top. */
    Object.keys(screens).forEach(function (k) {
      var el = screens[k];
      if (el === prev || el === next) { clearAnim(el); return; }
      clearAnim(el);
      el.classList.remove('active');
    });

    if (reduceMotion()) {
      Object.keys(screens).forEach(function (k) {
        screens[k].classList.toggle('active', k === name);
      });
      next.scrollTop = 0;
      return;
    }

    prev.classList.remove('active');
    prev.classList.add('leaving', back ? 'anim-out-back' : 'anim-out-fwd');
    next.classList.add('active', back ? 'anim-in-back' : 'anim-in-fwd');
    next.scrollTop = 0;

    animTimer = setTimeout(function () {
      clearAnim(prev);
      clearAnim(next);
    }, 520);
  }

  function vibrate(ms) {
    if (navigator.vibrate) { navigator.vibrate(ms); }
  }

  /* ---------- Color math ---------- */
  function hexToRgb(hex) {
    var n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function rgbToLab(r, g, b) {
    var R = r / 255, G = g / 255, B = b / 255;
    R = R > 0.04045 ? Math.pow((R + 0.055) / 1.055, 2.4) : R / 12.92;
    G = G > 0.04045 ? Math.pow((G + 0.055) / 1.055, 2.4) : G / 12.92;
    B = B > 0.04045 ? Math.pow((B + 0.055) / 1.055, 2.4) : B / 12.92;

    var X = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
    var Y = (R * 0.2126 + G * 0.7152 + B * 0.0722);
    var Z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;

    var f = function (t) { return t > 0.008856 ? Math.cbrt(t) : (7.787 * t + 16 / 116); };
    var fx = f(X), fy = f(Y), fz = f(Z);
    return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
  }

  function makeColor(p) {
    var rgb = hexToRgb(p.hex);
    return { name: p.name, en: p.en, hex: p.hex, lab: rgbToLab(rgb[0], rgb[1], rgb[2]) };
  }

  /* Score 0-100: how much of the photo matches the color. */
  function scoreImage(img, targetLab) {
    var canvas = document.createElement('canvas');
    canvas.width = MICRO;
    canvas.height = MICRO;
    var ctx = canvas.getContext('2d', { willReadFrequently: true });

    var s = Math.min(img.width, img.height);
    var sx = (img.width - s) / 2;
    var sy = (img.height - s) / 2;
    ctx.drawImage(img, sx, sy, s, s, 0, 0, MICRO, MICRO);

    var d = ctx.getImageData(0, 0, MICRO, MICRO).data;
    var total = 0;
    var limit = 2 * SIGMA * SIGMA;
    var step = 4; /* use every pixel */

    for (var i = 0; i < d.length; i += step) {
      var lab = rgbToLab(d[i], d[i + 1], d[i + 2]);
      var dl = lab[0] - targetLab[0];
      var da = lab[1] - targetLab[1];
      var db = lab[2] - targetLab[2];
      var de2 = dl * dl + da * da + db * db;
      total += Math.exp(-de2 / limit);
    }

    var count = MICRO * MICRO;
    var score = Math.min(100, 100 * total / count);
    /* Keep one decimal, so two different photos rarely land on the same score. */
    return Math.round(score * 10) / 10;
  }

  function makeThumb(img) {
    var canvas = document.createElement('canvas');
    canvas.width = THUMB;
    canvas.height = THUMB;
    var ctx = canvas.getContext('2d');
    var s = Math.min(img.width, img.height);
    ctx.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, THUMB, THUMB);
    return canvas.toDataURL('image/jpeg', 0.8);
  }

  function loadImage(src) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = reject;
      img.src = src;
    });
  }

  function readFile(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(reader.result); };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  /* ---------- Screen 1: players ---------- */
  $('playerGrid').addEventListener('click', function (e) {
    var btn = e.target.closest('.player-btn');
    if (!btn) { return; }
    state.players = parseInt(btn.dataset.count, 10);
    vibrate(15);
    enterShakeScreen();
  });

  /* ---------- Screen 2: shake ---------- */
  var motionHandler = null;
  var lastMag = null;
  var hits = [];
  var shakeRunning = false;
  var noMotionTimer = null;

  function setShakeState(text) {
    $('shakeState').textContent = text;
  }

  function stopShake() {
    if (motionHandler) {
      window.removeEventListener('devicemotion', motionHandler);
      motionHandler = null;
    }
    shakeRunning = false;
    clearTimeout(noMotionTimer);
  }

  function onMotion(e) {
    var a = e.accelerationIncludingGravity || e.acceleration;
    if (!a || a.x === null) { return; }
    var mag = Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
    if (lastMag === null) { lastMag = mag; return; }
    var delta = Math.abs(mag - lastMag);
    lastMag = mag;
    if (delta < 10) { return; }
    var now = performance.now();
    hits = hits.filter(function (t) { return now - t < 1200; });
    hits.push(now);
    if (hits.length >= 3) {
      stopShake();
      vibrate([30, 40, 30]);
      pickColor();
    }
  }

  function startShakeDetection() {
    if (shakeRunning) { return; }
    stopShake();
    lastMag = null;
    hits = [];
    shakeRunning = true;
    motionHandler = onMotion;
    window.addEventListener('devicemotion', motionHandler);
    $('startShakeBtn').hidden = true;
    setShakeState('Now shake the phone hard…');
    noMotionTimer = setTimeout(function () {
      if (shakeRunning) {
        setShakeState('No motion detected. Tap below to pick a color.');
      }
    }, 5000);
  }

  async function requestShake() {
    var DME = window.DeviceMotionEvent;
    if (DME && typeof DME.requestPermission === 'function') {
      try {
        var res = await DME.requestPermission();
        if (res !== 'granted') {
          setShakeState('Motion permission not granted. Tap to pick a color.');
          return;
        }
      } catch (err) {
        setShakeState('Motion ki ijazat nahi mili. Tap karke color lo.');
        return;
      }
    }
    startShakeDetection();
  }

  function enterShakeScreen() {
    stopShake();
    $('startShakeBtn').hidden = false;
    setShakeState('Press the button below to start shaking.');
    show('shake');
  }

  $('startShakeBtn').addEventListener('click', requestShake);

  $('pickManuallyBtn').addEventListener('click', function () {
    stopShake();
    pickColor();
  });

  /* ---------- Color pick ---------- */
  function pickColor() {
    var pool = PALETTE.filter(function (p) { return !state.lastColor || p.hex !== state.lastColor.hex; });
    var pick = pool[Math.floor(Math.random() * pool.length)];
    state.color = makeColor(pick);
    state.lastColor = state.color;
    showColor();
  }

  function showColor() {
    var c = state.color;
    $('colorSwatch').style.background = c.hex;
    $('colorName').textContent = c.en;

    var rgb = hexToRgb(c.hex);
    var bright = (rgb[0] * 299 + rgb[1] * 587 + rgb[2] * 114) / 1000;
    var ink = bright > 150 ? '#141018' : '#ffffff';
    $('colorName').style.color = ink;
    $('colorHex').style.color = ink;
    $('colorHex').textContent = c.hex.toUpperCase();

    /* Restart the reveal animation every time a new color comes up. */
    var sc = $('screen-color');
    sc.classList.remove('reveal');
    void sc.offsetWidth;
    sc.classList.add('reveal');

    show('color');
  }

  $('reshakeBtn').addEventListener('click', function () {
    enterShakeScreen();
  });

  /* ---------- Timer ---------- */
  var pickerOpen = false;

  function fmtTime(ms) {
    var s = Math.ceil(ms / 1000);
    var m = Math.floor(s / 60);
    var r = s % 60;
    return m + ':' + (r < 10 ? '0' + r : r);
  }

  function updateTimerUI() {
    var total = state.timeLimit * 1000;
    var left;
    if (state.timeUp) { left = 0; }
    else if (state.timer) { left = Math.max(0, state.deadline - Date.now()); }
    else { left = Math.max(0, state.pausedLeft || 0); }
    var pct = Math.max(0, Math.min(100, (left / total) * 100));
    var dial = $('dialTimer');
    dial.style.setProperty('--p', pct);
    dial.classList.toggle('warn', !state.timeUp && !state.stopped && left <= 10000);
    $('timerText').textContent = state.timeUp ? 'Time up' : (state.stopped ? 'Stopped' : fmtTime(left));
    if (cameraOpen) {
      $('camTimer').textContent = state.timeUp ? 'Time up' : (state.stopped ? 'Timer stopped' : fmtTime(left));
    }
  }

  function tickTimer() {
    var left = state.deadline - Date.now();
    if (left <= 0) {
      updateTimerUI();
      onTimeUp();
      return;
    }
    var wasWarn = $('dialTimer').classList.contains('warn');
    updateTimerUI();
    if (!wasWarn && left <= 10000) { vibrate(30); }
  }

  function stopTimer() {
    clearInterval(state.timer);
    state.timer = null;
    pickerOpen = false;
  }

  function startTurnTimer() {
    stopTimer();
    state.timeUp = false;
    state.stopped = false;
    state.pausedLeft = 0;
    state.deadline = Date.now() + state.timeLimit * 1000;
    updateTimerUI();
    state.timer = setInterval(tickTimer, 200);
  }

  function pauseTimer() {
    if (!state.timer) { return; }
    clearInterval(state.timer);
    state.timer = null;
    state.pausedLeft = Math.max(0, state.deadline - Date.now());
  }

  function resumeTimer() {
    if (state.timer || state.timeUp || state.stopped) { return; }
    state.deadline = Date.now() + (state.pausedLeft || 0);
    state.timer = setInterval(tickTimer, 200);
    tickTimer();
  }

  /* Time is up: the run is over and every player fails. No photos after this. */
  function onTimeUp() {
    clearTimeout(autoResultTimer);
    if (cameraOpen) { closeCamera(); }
    stopTimer();
    state.timeUp = true;
    state.stopped = true;
    state.pausedLeft = 0;
    updateTimerUI();
    renderTurn();
    renderShoot();
    vibrate([60, 50, 60, 50, 120]);
    showTimeUp();
  }

  function showTimeUp() {
    $('resultStep').textContent = 'Time up';
    $('winnerCard').innerHTML =
      '<div class="wc-info">' +
        '<p class="wc-label">Time up</p>' +
        '<p class="wc-name">Every player fails</p>' +
        '<p class="wc-score">The timer ran out. No photo counts in this game. Start a new game.</p>' +
      '</div>';
    $('ranking').innerHTML = '';
    $('againBtn').hidden = true;
    $('newGameBtn').textContent = 'New game';
    show('result');
  }

  $('timerPick').addEventListener('click', function (e) {
    var seg = e.target.closest('.seg');
    if (!seg) { return; }
    state.timeLimit = parseInt(seg.dataset.sec, 10);
    Array.prototype.forEach.call($('timerPick').querySelectorAll('.seg'), function (b) {
      b.classList.toggle('is-on', b === seg);
    });
    vibrate(10);
  });

  /* ---------- Screen 4: turns ---------- */
  function startTurns() {
    state.photos = new Array(state.players).fill(null);
    state.turn = 0;
    state.timeUp = false;
    state.stopped = false;
    renderTurn();
    renderShoot();
    show('turn');
    startTurnTimer();
  }

  /* Turn screen: only the running circle timer and the Stop button. */
  function renderTurn() {
    var n = state.turn + 1;
    $('turnProgress').textContent = 'Player ' + n + ' / ' + state.players;
    $('turnTitle').textContent = 'Player ' + n + ' turn';
    $('turnSub').textContent = 'Find something in this color. Then tap Stop.';
    $('turnColorChip').style.background = state.color.hex;
    $('turnColorChip').textContent = state.color.en;
    $('stopTimerBtn').hidden = state.timeUp || state.stopped;
  }

  /* Photo screen: shown only after the timer stops. */
  function renderShoot() {
    var n = state.turn + 1;
    $('shootProgress').textContent = 'Player ' + n + ' / ' + state.players;
    $('shootColorChip').style.background = state.color.hex;
    $('shootColorChip').textContent = state.color.en;
    $('shootTitle').textContent = 'Player ' + n + ' photo';
    $('shootSub').textContent = 'Find something in this color. Then take a photo.';

    var photo = state.photos[state.turn];
    var shot = $('shotArea');
    if (photo) {
      shot.classList.add('filled');
      shot.innerHTML = '<img alt="Player photo" src="' + photo.thumb + '">';
    } else {
      shot.classList.remove('filled');
      shot.innerHTML = '<div class="shot-empty"><span class="shot-icon"><svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/></svg></span><span>No photo yet</span></div>';
    }

    /* Photo is allowed only after the timer stops (time up or stopped by hand). */
    if (state.timeUp || state.stopped) {
      $('shootBtn').disabled = false;
      $('shootBtn').textContent = photo ? 'Retake photo' : 'Take photo';
    } else {
      $('shootBtn').disabled = true;
      $('shootBtn').textContent = 'Stop the timer first';
    }
    $('nextBtn').hidden = !photo;

    var last = state.turn === state.players - 1;
    $('nextBtn').textContent = last ? 'Save and show result' : 'Save and next player';
    $('nextBtn').classList.toggle('is-result', last);
    $('nextBtn').disabled = false;
    $('endEarlyBtn').disabled = false;
    $('endEarlyBtn').hidden = !state.photos.some(Boolean);
  }

  $('beginTurnsBtn').addEventListener('click', startTurns);

  $('stopTimerBtn').addEventListener('click', function () {
    if (state.timeUp || state.stopped) { return; }
    vibrate(20);
    state.stopped = true;
    pauseTimer();
    updateTimerUI();
    renderTurn();
    renderShoot();
    show('shoot');
  });

  $('shootBtn').addEventListener('click', function () {
    if (!(state.timeUp || state.stopped)) { return; }
    clearTimeout(autoResultTimer);
    /* Open the camera; the timer pauses while framing/capturing. */
    openCamera();
  });

  window.addEventListener('focus', function () {
    if (!pickerOpen) { return; }
    pickerOpen = false;
    resumeTimer();
  });

  function commitPhoto(score, thumb) {
    state.photos[state.turn] = { score: score, thumb: thumb };
    vibrate(20);
    pickerOpen = false;
    /* Stop the shared timer while the photo uploads. */
    pauseTimer();
    $('shootBtn').disabled = false;
    renderShoot();
    clearTimeout(autoResultTimer);
    if (state.turn === state.players - 1) {
      autoResultTimer = setTimeout(showResult, 2500);
    }
  }

  /* Camera app fallback: only used when the live camera cannot start. */
  $('photoInput').addEventListener('change', async function (e) {
    var file = e.target.files && e.target.files[0];
    pickerOpen = false;
    if (!file) {
      resumeTimer();
      return;
    }
    $('shootBtn').disabled = true;
    $('shootBtn').textContent = 'Checking photo…';
    $('nextBtn').disabled = true;
    $('endEarlyBtn').disabled = true;
    try {
      var dataUrl = await readFile(file);
      var img = await loadImage(dataUrl);
      commitPhoto(scoreImage(img, state.color.lab), makeThumb(img));
    } catch (err) {
      $('shootBtn').disabled = false;
      alert('Could not read the photo. Try again.');
      resumeTimer();
      renderShoot();
    }
  });

  /* ---------- In-app camera (no gallery, direct click) ---------- */
  var cameraStream = null;
  var cameraOpen = false;
  var autoResultTimer = null;

  function stopStream() {
    if (!cameraStream) { return; }
    cameraStream.getTracks().forEach(function (t) { t.stop(); });
    cameraStream = null;
  }

  function openCamera() {
    /* Pause the shared timer while the camera is open. */
    pauseTimer();
    var md = navigator.mediaDevices;
    if (!md || !md.getUserMedia) {
      openFallbackPicker();
      return;
    }
    md.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
      .then(function (stream) {
        cameraStream = stream;
        var video = $('cameraVideo');
        video.srcObject = stream;
        cameraOpen = true;
        $('shutter').disabled = true;
        var hint = document.querySelector('.cam-hint');
        if (hint) { hint.textContent = 'Preparing camera…'; }
        $('camera').hidden = false;
        updateTimerUI();

        var markReady = function () {
          if (!$('shutter').disabled) { return; }
          if (!video.videoWidth) {
            setTimeout(markReady, 200);
            return;
          }
          $('shutter').disabled = false;
          if (hint) { hint.textContent = 'Frame the object, then tap the shutter'; }
          var playing = video.play();
          if (playing && playing.catch) { playing.catch(function () {}); }
        };
        if (video.readyState >= 1 && video.videoWidth) {
          markReady();
        } else {
          video.addEventListener('loadedmetadata', markReady, { once: true });
          setTimeout(markReady, 1500);
        }
      })
      .catch(function () {
        openFallbackPicker();
      });
  }

  function closeCamera() {
    stopStream();
    cameraOpen = false;
    $('camera').hidden = true;
    $('shutter').disabled = true;
    var video = $('cameraVideo');
    if (video) { video.srcObject = null; }
  }

  function openFallbackPicker() {
    pickerOpen = true;
    pauseTimer();
    $('photoInput').value = '';
    $('photoInput').click();
  }

  function grabFrame() {
    var video = $('cameraVideo');
    var w = video.videoWidth;
    var h = video.videoHeight;
    if (!w || !h) { return null; }
    var side = Math.min(w, h);
    var out = Math.min(1024, side);
    var canvas = document.createElement('canvas');
    canvas.width = out;
    canvas.height = out;
    canvas.getContext('2d').drawImage(video, (w - side) / 2, (h - side) / 2, side, side, 0, 0, out, out);
    return canvas;
  }

  $('shutter').addEventListener('click', function () {
    if ($('shutter').disabled) { return; }
    var frame = grabFrame();
    closeCamera();
    if (!frame) {
      renderShoot();
      return;
    }
    commitPhoto(scoreImage(frame, state.color.lab), makeThumb(frame));
  });

  $('camClose').addEventListener('click', function () {
    closeCamera();
    /* Resume the shared timer if the user cancelled the shot. */
    resumeTimer();
    renderShoot();
  });

  window.addEventListener('pagehide', closeCamera);

  /* Next player: the game has one timer only, and it already ran.
     So every next player goes straight to the photo screen. */
  $('nextBtn').addEventListener('click', function () {
    clearTimeout(autoResultTimer);
    if (state.turn < state.players - 1) {
      state.turn += 1;
      stopTimer();
      state.timeUp = false;
      state.stopped = true;
      state.pausedLeft = 0;
      renderTurn();
      renderShoot();
      show('shoot');
    } else {
      showResult();
    }
  });

  $('endEarlyBtn').addEventListener('click', showResult);

  /* ---------- Screen 5: result ---------- */
  function launchConfetti() {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) { return; }
    var box = $('confetti');
    if (!box) { return; }
    box.innerHTML = '';
    var colors = ['#ffd23f', '#ff7a3d', '#ff5c9a', '#2aa84e', '#2a6bef', '#8a3ce0', '#ef4b96', '#ffffff'];
    var pieces = 48;
    for (var i = 0; i < pieces; i++) {
      var p = document.createElement('span');
      p.className = 'confetti-piece';
      p.style.left = (Math.random() * 100) + '%';
      p.style.background = colors[Math.floor(Math.random() * colors.length)];
      p.style.setProperty('--dx', (Math.random() * 200 - 100) + 'px');
      p.style.animationDelay = (Math.random() * 0.4) + 's';
      p.style.animationDuration = (2.2 + Math.random() * 1.2) + 's';
      p.style.width = (6 + Math.random() * 8) + 'px';
      p.style.height = (10 + Math.random() * 10) + 'px';
      box.appendChild(p);
    }
    setTimeout(function () { box.innerHTML = ''; }, 3600);
  }

  function showResult() {
    clearTimeout(autoResultTimer);
    stopTimer();
    $('resultStep').textContent = 'Result';
    $('againBtn').hidden = false;
    $('newGameBtn').textContent = 'New game';
    vibrate([80, 60, 120]);
    var entries = [];
    state.photos.forEach(function (p, i) {
      if (p) { entries.push({ player: i + 1, score: p.score, thumb: p.thumb }); }
    });

    if (!entries.length) {
      alert('No player took a photo. Try again.');
      show('players');
      return;
    }

    entries.sort(function (a, b) { return b.score - a.score; });

    var best = entries[0];
    var topScore = best.score;
    var noMatch = topScore < MIN_MATCH;
    var tied = noMatch ? [best] : entries.filter(function (e) { return e.score === topScore; });
    var isTie = !noMatch && tied.length > 1;

    var photoHtml;
    if (isTie) {
      photoHtml = '<div class="wc-photos">' + tied.map(function (e) {
        return '<img alt="Player ' + e.player + ' photo" src="' + e.thumb + '">';
      }).join('') + '</div>';
    } else {
      photoHtml = '<div class="wc-photo"><img alt="Winner photo" src="' + best.thumb + '"></div>';
    }

    var nameText;
    var label;
    if (noMatch) {
      label = 'No match';
      nameText = 'Nobody found the color';
    } else if (isTie) {
      label = 'Tie';
      nameText = tied.map(function (e) { return 'Player ' + e.player; }).join(' & ');
    } else {
      label = '<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg> Winner';
      nameText = 'Player ' + best.player;
    }

    $('winnerCard').innerHTML =
      photoHtml +
      '<div class="wc-info">' +
        '<p class="wc-label">' + label + '</p>' +
        '<p class="wc-name">' + nameText + '</p>' +
        '<p class="wc-score">' +
          (noMatch ? 'Best photo is only ' + Math.round(best.score) + '% ' + state.color.en + '. Try again.'
                   : state.color.en + ' match: ' + Math.round(best.score) + '%') +
        '</p>' +
      '</div>';

    var rank = '';
    entries.forEach(function (e, i) {
      rank +=
        '<div class="rank-row' + (i === 0 && !isTie && !noMatch ? ' top' : '') + '">' +
          '<span class="rank-pos">' + (i + 1) + '</span>' +
          '<span class="rank-thumb"><img alt="Player ' + e.player + '" src="' + e.thumb + '"></span>' +
          '<span class="rank-main">' +
            '<span class="rank-name">Player ' + e.player + '</span>' +
            '<span class="bar"><i data-w="' + e.score + '"></i></span>' +
          '</span>' +
          '<span class="rank-score">' + Math.round(e.score) + '%</span>' +
        '</div>';
    });
    $('ranking').innerHTML = rank;

    show('result');
    launchConfetti();

    requestAnimationFrame(function () {
      var bars = $('ranking').querySelectorAll('.bar > i');
      for (var i = 0; i < bars.length; i++) {
        bars[i].style.width = bars[i].dataset.w + '%';
      }
    });
  }

  $('againBtn').addEventListener('click', function () {
    stopTimer();
    state.photos = [];
    enterShakeScreen();
  });

  $('newGameBtn').addEventListener('click', function () {
    stopShake();
    stopTimer();
    state.photos = [];
    state.color = null;
    state.lastColor = null;
    show('players');
  });

  /* ---------- Back buttons ---------- */
  document.addEventListener('click', function (e) {
    var btn = e.target.closest('.back-btn');
    if (!btn) { return; }
    var target = btn.dataset.back;
    stopShake();
    stopTimer();
    clearTimeout(autoResultTimer);
    if (target === 'players') {
      state.photos = [];
      state.color = null;
      state.lastColor = null;
      show('players');
    } else if (target === 'shake') {
      enterShakeScreen();
    } else if (target === 'color') {
      showColor();
    }
  });

  /* Mark the build that is actually running, so a stale app.js is easy to spot. */
  (function markBuild() {
    var tag = document.getElementById('buildTag');
    if (tag) { tag.textContent = 'Build 16 ready'; }
  })();

  /* ---------- Service worker ---------- */
  /* Force stale clients (old cached app) to pick up the new version. */
  (function forceFresh() {
    var V = 'mismatch-v16';
    try {
      if (localStorage.getItem('appver') !== V) {
        localStorage.setItem('appver', V);
        if (window.caches) { caches.keys().then(function (ks) { ks.forEach(function (k) { caches.delete(k); }); }).catch(function () {}); }
        if (navigator.serviceWorker) { navigator.serviceWorker.getRegistrations().then(function (rs) { rs.forEach(function (r) { r.unregister(); }); }).catch(function () {}); }
        if (!sessionStorage.getItem('appver_reloaded')) {
          sessionStorage.setItem('appver_reloaded', '1');
          window.location.reload();
          return;
        }
      }
    } catch (e) {}
  })();

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      var V = 'mismatch-v16';
      var force = (localStorage.getItem('swver') !== V);
      var job = Promise.resolve();
      if (force) {
        job = navigator.serviceWorker.getRegistrations().then(function (regs) {
          return Promise.all(regs.map(function (r) { return r.unregister(); }));
        });
      }
      job.then(function () {
        if (force) { localStorage.setItem('swver', V); localStorage.setItem('appver', V); }
        return navigator.serviceWorker.register('sw.js?v=16', { updateViaCache: 'none' });
      }).then(function (reg) {
        try { reg.update(); } catch (e) {}
        reg.addEventListener('updatefound', function () {
          var nw = reg.installing;
          if (!nw) { return; }
          nw.addEventListener('statechange', function () {
            if (nw.state === 'installed') {
              try { nw.postMessage({ type: 'SKIP_WAITING' }); } catch (e) {}
            }
          });
        });
        var hadController = !!navigator.serviceWorker.controller;
        navigator.serviceWorker.addEventListener('controllerchange', function () {
          if (hadController) { window.location.reload(); }
        });
      }).catch(function () { /* offline cache is optional */ });
    });
  }
})();
