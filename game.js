(() => {
  const canvas = document.getElementById('game-canvas');
  const ctx = canvas.getContext('2d');

  const p1ScoreEl = document.getElementById('p1-score');
  const p2ScoreEl = document.getElementById('p2-score');
  const p2LabelEl = document.getElementById('p2-label');
  const statusEl = document.getElementById('status-text');
  const overlayEl = document.getElementById('overlay');
  const overlayTitleEl = document.getElementById('overlay-title');
  const overlaySubtitleEl = document.getElementById('overlay-subtitle');
  const playBtn = document.getElementById('play-btn');
  const resetBtn = document.getElementById('reset-btn');
  const modeBtn = document.getElementById('mode-btn');
  const muteBtn = document.getElementById('mute-btn');
  const musicBtn = document.getElementById('music-btn');
  const tipsBtn = document.getElementById('tips-btn');
  const returnsCountEl = document.getElementById('returns-count');
  const accuracyPctEl = document.getElementById('accuracy-pct');
  const targetLabelEl = document.getElementById('target-label');
  const levelBtn = document.getElementById('level-btn');
  const pauseBtn = document.getElementById('pause-btn');
  const streakCountEl = document.getElementById('streak-count');
  const bestStreakEl = document.getElementById('best-streak');
  const rallyScoreEl = document.getElementById('rally-score');
  const rallyCountEl = document.getElementById('rally-count');
  const livesDisplayEl = document.getElementById('lives-display');
  const livesWrapEl = document.getElementById('lives-wrap');
  const livesSepEl = document.getElementById('lives-sep');

  // --- Audio (Web Audio API synth for crisp ping-pong sounds + ambient music) ---
  let audioCtx = null;
  let muted = false;
  let musicEnabled = true;
  let musicInterval = null;
  let musicStep = 0;

  function startMusic() {
    if (musicInterval || !musicEnabled || !audioCtx) return;
    const bassNotes = [130.81, 146.83, 164.81, 146.83]; // C3, D3, E3, D3
    const leadNotes = [523.25, 659.25, 587.33, 783.99, 659.25, 523.25, 587.33, 493.88];
    musicInterval = setInterval(() => {
      if (!musicEnabled || !audioCtx || state !== 'playing') return;
      const now = audioCtx.currentTime;
      // Soft rhythmic bass pulse on even steps
      if (musicStep % 2 === 0) {
        const bOsc = audioCtx.createOscillator();
        const bGain = audioCtx.createGain();
        bOsc.type = 'sine';
        bOsc.frequency.setValueAtTime(bassNotes[(musicStep / 2) % bassNotes.length], now);
        bGain.gain.setValueAtTime(0.032, now);
        bGain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
        bOsc.connect(bGain);
        bGain.connect(audioCtx.destination);
        bOsc.start(now);
        bOsc.stop(now + 0.3);
      }
      // Light upbeat sports arpeggio
      const lOsc = audioCtx.createOscillator();
      const lGain = audioCtx.createGain();
      lOsc.type = 'triangle';
      lOsc.frequency.setValueAtTime(leadNotes[musicStep % leadNotes.length], now);
      lGain.gain.setValueAtTime(0.016, now);
      lGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      lOsc.connect(lGain);
      lGain.connect(audioCtx.destination);
      lOsc.start(now);
      lOsc.stop(now + 0.18);
      musicStep++;
    }, 240);
  }

  function stopMusic() {
    if (musicInterval) {
      clearInterval(musicInterval);
      musicInterval = null;
    }
  }

  function ensureAudio() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume();
    }
    if (musicEnabled) startMusic();
  }

  function playTone(freq, duration, type = 'sine', volume = 0.08, endFreq = null) {
    if (muted || !audioCtx) return;
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + duration);
    }
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + duration);
  }

  const sfx = {
    paddle: (speedFactor = 1) => {
      playTone(460 * Math.min(1.3, 0.9 + speedFactor * 0.2), 0.055, 'triangle', 0.14, 210);
    },
    bounce: () => {
      playTone(720, 0.038, 'sine', 0.06, 480);
    },
    wall: () => {
      playTone(260, 0.045, 'triangle', 0.06, 150);
    },
    score: (playerWon) => {
      if (playerWon) {
        playTone(523, 0.12, 'triangle', 0.09);
        setTimeout(() => playTone(659, 0.16, 'triangle', 0.09), 90);
      } else {
        playTone(320, 0.14, 'sawtooth', 0.05, 220);
      }
    },
    win: () => {
      [523, 659, 784, 1046].forEach((f, i) => {
        setTimeout(() => playTone(f, 0.18, 'triangle', 0.09), i * 110);
      });
    },
  };

  // --- Virtual Court Coordinate System (scaled cleanly to any screen) ---
  const TABLE_W = 900;
  const TABLE_H = 500;
  const WIN_SCORE = 11;
  const TRAINING_TARGET_RETURNS = 10;
  const LEVEL2_TARGET_RETURNS = 15;
  const MAX_LIVES = 3;

  // Derived screen transform
  let view = {
    w: 1,
    h: 1,
    scale: 1,
    offsetX: 0,
    offsetY: 0,
  };

  function resize() {
    const rect = canvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    view.w = Math.max(1, rect.width);
    view.h = Math.max(1, rect.height);
    canvas.width = Math.round(view.w * dpr);
    canvas.height = Math.round(view.h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Leave generous arena margin around the table for paddles
    const padX = 110;
    const padY = 64;
    const scaleX = view.w / (TABLE_W + padX * 2);
    const scaleY = view.h / (TABLE_H + padY * 2);
    view.scale = Math.max(0.3, Math.min(scaleX, scaleY));
    view.offsetX = (view.w - TABLE_W * view.scale) / 2;
    view.offsetY = (view.h - TABLE_H * view.scale) / 2;
  }

  // --- Game State ---
  let twoPlayer = false;
  let currentLevel = 1; // 1 = Training, 2 = Pro Challenge
  let state = 'menu'; // 'menu' | 'playing' | 'paused' | 'point' | 'gameover'
  let scoreP1 = 0;
  let scoreP2 = 0;
  let serveDir = 1; // 1 = towards P2, -1 = towards P1
  let pointTimer = 0;
  let rallyCount = 0;
  let totalPoints = 0;
  let returnsMade = 0;
  let returnsMissed = 0;
  let comboStreak = 0;
  let bestStreak = 0;
  let lives = MAX_LIVES;

  // Subtle visual FX
  const bounceRings = [];
  const hitSparks = [];
  const floatingTexts = [];

  const paddleCfg = {
    w: 18,
    h: 92,
    inset: 26,
    speed: 580,
    accel: 3200,
    decel: 2800,
  };

  const p1 = {
    x: paddleCfg.inset,
    y: TABLE_H / 2,
    vy: 0,
    color: '#dc2626',
    rim: '#fca5a5',
    handleAngle: 0,
  };

  const p2 = {
    x: TABLE_W - paddleCfg.inset,
    y: TABLE_H / 2,
    vy: 0,
    color: '#1f2937',
    rim: '#fbbf24',
    handleAngle: 0,
  };

  const ball = {
    x: TABLE_W / 2,
    y: TABLE_H / 2,
    z: 18, // height above table for subtle arc & shadow
    vx: 0,
    vy: 0,
    vz: 0,
    r: 10,
    speed: 440,
    minSpeed: 310,
    maxSpeed: 860,
    pace: 'normal', // 'slow' | 'normal' | 'fast'
    spin: 0,        // lateral curve acceleration (sidespin)
    spinZ: 0,       // vertical curve acceleration (topspin dip / backspin float)
    spinType: 'flat', // 'flat' | 'topspin' | 'backspin' | 'sidespin'
    spinAngle: 0,   // visual rotation angle for seam indicator
    trail: [],
  };

  function pickShotSpeed(baseSpeed = 440) {
    const roll = Math.random();
    if (roll < 0.3) {
      return { pace: 'slow', speed: Math.max(ball.minSpeed, Math.round(baseSpeed * 0.72)) };
    }
    if (roll > 0.68) {
      return { pace: 'fast', speed: Math.min(ball.maxSpeed, Math.round(baseSpeed * 1.32)) };
    }
    return { pace: 'normal', speed: Math.round(baseSpeed) };
  }

  // Input state
  const keys = {};
  let pointerActive = false;
  let pointerY = TABLE_H / 2;

  function getTargetReturns() {
    return currentLevel === 2 ? LEVEL2_TARGET_RETURNS : TRAINING_TARGET_RETURNS;
  }

  function updateHud() {
    p1ScoreEl.textContent = scoreP1;
    p2ScoreEl.textContent = scoreP2;
    p2LabelEl.textContent = twoPlayer ? 'PLAYER 2' : 'CPU';
    modeBtn.textContent = twoPlayer ? '2P Local' : '1P Training';
    levelBtn.textContent = `Level ${currentLevel}`;
    levelBtn.style.display = twoPlayer ? 'none' : 'inline-flex';
    const target = getTargetReturns();
    targetLabelEl.textContent = twoPlayer ? 'FIRST TO 11' : `LVL ${currentLevel} • ${target} RETURNS`;
    const totalAttempts = returnsMade + returnsMissed;
    const accuracy = totalAttempts === 0 ? 100 : Math.round((returnsMade / totalAttempts) * 100);
    returnsCountEl.textContent = twoPlayer ? returnsMade : `${returnsMade}/${target}`;
    accuracyPctEl.textContent = `${accuracy}%`;
    streakCountEl.textContent = comboStreak >= 3 ? `${comboStreak} 🔥` : comboStreak;
    bestStreakEl.textContent = `(Best ${bestStreak})`;
    rallyScoreEl.textContent = totalPoints;
    rallyCountEl.textContent = rallyCount;
    livesWrapEl.style.display = twoPlayer ? 'none' : 'inline';
    livesSepEl.style.display = twoPlayer ? 'none' : 'inline';
    livesDisplayEl.textContent = '❤️'.repeat(Math.max(0, lives)) + '🖤'.repeat(Math.max(0, MAX_LIVES - lives));
    pauseBtn.textContent = state === 'paused' ? 'Resume' : 'Pause';
    pauseBtn.disabled = state === 'menu' || state === 'gameover';
  }

  function setStatus(text) {
    statusEl.textContent = text;
  }

  function showOverlay(title, subtitle, btnText) {
    overlayTitleEl.textContent = title;
    overlaySubtitleEl.textContent = subtitle;
    playBtn.textContent = btnText;
    overlayEl.classList.remove('hidden');
  }

  function hideOverlay() {
    overlayEl.classList.add('hidden');
  }

  function resetBall(dir = 1) {
    ball.x = TABLE_W / 2;
    ball.y = TABLE_H / 2;
    ball.z = 26;
    const isL2 = !twoPlayer && currentLevel === 2;
    const progressBoost = !twoPlayer ? Math.min(180, returnsMade * (isL2 ? 14 : 10)) : 0;
    ball.minSpeed = (isL2 ? 420 : 310) + progressBoost * 0.45;
    ball.maxSpeed = isL2 ? 1040 : 900;
    const shot = pickShotSpeed((isL2 ? 560 : 430) + progressBoost);
    ball.speed = shot.speed;
    ball.pace = shot.pace;
    // Random wide left/right trajectory so player must position accurately
    const maxAngle = isL2 ? 0.72 : 0.56;
    const minAngle = isL2 ? 0.14 : 0.08;
    const angleMag = minAngle + Math.random() * (maxAngle - minAngle);
    const angleSign = Math.random() < 0.5 ? -1 : 1;
    const angle = angleMag * angleSign;
    ball.vx = Math.cos(angle) * ball.speed * dir;
    ball.vy = Math.sin(angle) * ball.speed;
    ball.vz = shot.pace === 'slow' ? 210 : (shot.pace === 'fast' ? 165 : 185);
    // Add a varied initial spin direction on serves (stronger in Level 2)
    const serveRoll = Math.random();
    const spinBoost = isL2 ? 1.45 : 1;
    if (serveRoll < 0.35) {
      ball.spinType = 'topspin';
      ball.spin = (Math.random() - 0.5) * 110 * spinBoost;
      ball.spinZ = -320 * spinBoost;
    } else if (serveRoll < 0.65) {
      ball.spinType = 'backspin';
      ball.spin = (Math.random() - 0.5) * 110 * spinBoost;
      ball.spinZ = 250 * spinBoost;
    } else {
      ball.spinType = 'sidespin';
      ball.spin = (Math.random() < 0.5 ? -1 : 1) * (170 + Math.random() * 110) * spinBoost;
      ball.spinZ = isL2 ? (Math.random() - 0.5) * 120 : 0;
    }
    ball.spinAngle = 0;
    ball.trail = [];
    rallyCount = 0;
  }

  function startMatch() {
    ensureAudio();
    scoreP1 = 0;
    scoreP2 = 0;
    returnsMade = 0;
    returnsMissed = 0;
    totalPoints = 0;
    comboStreak = 0;
    bestStreak = 0;
    lives = MAX_LIVES;
    p1.y = TABLE_H / 2;
    p2.y = TABLE_H / 2;
    p1.vy = 0;
    p2.vy = 0;
    serveDir = -1; // Always serve the opening ball toward the player
    bounceRings.length = 0;
    hitSparks.length = 0;
    floatingTexts.length = 0;
    resetBall(serveDir);
    updateHud();
    state = 'playing';
    hideOverlay();
    setStatus('Live rally');
  }

  function resetToMenu() {
    scoreP1 = 0;
    scoreP2 = 0;
    returnsMade = 0;
    returnsMissed = 0;
    totalPoints = 0;
    comboStreak = 0;
    bestStreak = 0;
    lives = MAX_LIVES;
    p1.y = TABLE_H / 2;
    p2.y = TABLE_H / 2;
    resetBall(-1);
    updateHud();
    state = 'menu';
    setStatus('Ready to serve');
    showOverlay('TABLE TENNIS', 'Move mouse, touch, or use W / S & ↑ / ↓', 'PLAY MATCH');
  }

  function togglePause() {
    if (state === 'playing') {
      state = 'paused';
      setStatus('Paused');
      updateHud();
      showOverlay('PAUSED', 'Press Space or click Resume to continue', 'RESUME');
    } else if (state === 'paused') {
      state = 'playing';
      hideOverlay();
      setStatus('Live rally');
      updateHud();
    } else if (state === 'menu' || state === 'gameover') {
      startMatch();
    }
  }

  function spawnBounceRing(x, y) {
    bounceRings.push({ x, y, r: 4, maxR: 28, alpha: 0.7 });
  }

  function spawnFloatingText(x, y, text, color = '#ffffff') {
    floatingTexts.push({ x, y, text, color, life: 0.75, maxLife: 0.75 });
  }
  function spawnHitSparks(x, y, color) {
    for (let i = 0; i < 6; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 80 + Math.random() * 140;
      hitSparks.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        life: 0.22 + Math.random() * 0.14,
        maxLife: 0.36,
        color,
      });
    }
  }

  function checkWinner() {
    if ((scoreP1 >= WIN_SCORE || scoreP2 >= WIN_SCORE) && Math.abs(scoreP1 - scoreP2) >= 2) {
      const p1Won = scoreP1 > scoreP2;
      state = 'gameover';
      sfx.win();
      setStatus('Match finished');
      showOverlay(
        p1Won ? 'PLAYER WINS!' : (twoPlayer ? 'PLAYER 2 WINS!' : 'CPU WINS!'),
        `Final Score: ${scoreP1} — ${scoreP2}`,
        'PLAY AGAIN'
      );
      return true;
    }
    return false;
  }

  function awardPoint(scorer) {
    if (scorer === 1) {
      scoreP1++;
      serveDir = -1;
      sfx.score(true);
      setStatus('Point: Player!');
    } else {
      scoreP2++;
      returnsMissed++;
      comboStreak = 0;
      if (!twoPlayer) {
        lives = Math.max(0, lives - 1);
      }
      serveDir = 1;
      sfx.score(false);
      setStatus(!twoPlayer ? `Missed! ${lives} ${lives === 1 ? 'life' : 'lives'} left` : 'Point: Player 2!');
    }
    updateHud();
    if (!twoPlayer && lives <= 0) {
      const totalAttempts = returnsMade + returnsMissed;
      const accuracy = totalAttempts === 0 ? 100 : Math.round((returnsMade / totalAttempts) * 100);
      state = 'gameover';
      setStatus('Out of lives — Challenge Over');
      showOverlay(
        'GAME OVER',
        `Score: ${totalPoints} • Returns: ${returnsMade}/${getTargetReturns()} • Accuracy: ${accuracy}% • Best Streak: ${bestStreak}`,
        'TRY AGAIN'
      );
      return;
    }
    if (!checkWinner()) {
      state = 'point';
      pointTimer = 0.85;
    }
  }

  // --- Update Loop ---
  function clampPaddle(p) {
    const half = paddleCfg.h / 2;
    if (!Number.isFinite(p.y)) p.y = TABLE_H / 2;
    if (p.y < half) {
      p.y = half;
      p.vy = 0;
    } else if (p.y > TABLE_H - half) {
      p.y = TABLE_H - half;
      p.vy = 0;
    }
  }

  function updatePaddles(dt) {
    // Player 1: smooth keyboard movement (W/S, and ArrowUp/ArrowDown in 1P mode) or pointer
    let p1Dir = 0;
    if (keys['KeyW'] || (!twoPlayer && keys['ArrowUp'])) p1Dir -= 1;
    if (keys['KeyS'] || (!twoPlayer && keys['ArrowDown'])) p1Dir += 1;

    if (p1Dir !== 0) {
      pointerActive = false;
      // Snappier reversal when switching keyboard direction
      if (Math.sign(p1.vy) !== 0 && Math.sign(p1.vy) !== p1Dir) {
        p1.vy *= 0.35;
      }
      p1.vy += p1Dir * paddleCfg.accel * dt;
      p1.vy = Math.max(-paddleCfg.speed, Math.min(paddleCfg.speed, p1.vy));
      p1.y += p1.vy * dt;
    } else if (pointerActive) {
      const prevP1Y = p1.y;
      const diff = pointerY - p1.y;
      p1.y += diff * Math.min(1, dt * 18);
      p1.vy = (p1.y - prevP1Y) / dt;
    } else {
      // Smooth deceleration when keys are released
      if (Math.abs(p1.vy) <= paddleCfg.decel * dt) {
        p1.vy = 0;
      } else {
        p1.vy -= Math.sign(p1.vy) * paddleCfg.decel * dt;
      }
      p1.y += p1.vy * dt;
    }
    clampPaddle(p1);

    // Player 2: smooth local keyboard movement or CPU AI
    if (twoPlayer) {
      let p2Dir = 0;
      if (keys['ArrowUp']) p2Dir -= 1;
      if (keys['ArrowDown']) p2Dir += 1;
      if (p2Dir !== 0) {
        p2.vy += p2Dir * paddleCfg.accel * dt;
        p2.vy = Math.max(-paddleCfg.speed, Math.min(paddleCfg.speed, p2.vy));
      } else if (Math.abs(p2.vy) <= paddleCfg.decel * dt) {
        p2.vy = 0;
      } else {
        p2.vy -= Math.sign(p2.vy) * paddleCfg.decel * dt;
      }
      p2.y += p2.vy * dt;
    } else {
      const prevP2Y = p2.y;
      // Predict target slightly only when ball is coming toward CPU
      const targetY = ball.vx > 0
        ? ball.y + ball.vy * 0.06
        : TABLE_H / 2;
      const diff = targetY - p2.y;
      const aiMaxSpeed = (!twoPlayer && currentLevel === 2) ? 445 : 365;
      const move = Math.max(-aiMaxSpeed * dt, Math.min(aiMaxSpeed * dt, diff * 7.5 * dt));
      p2.y += move;
      p2.vy = (p2.y - prevP2Y) / dt;
    }
    clampPaddle(p2);
  }

  function handlePaddleCollision(p, isLeft, prevX, prevY) {
    const halfW = paddleCfg.w / 2;
    const halfH = paddleCfg.h / 2;
    const padY = 4;

    const faceX = isLeft ? p.x + halfW + ball.r : p.x - halfW - ball.r;
    const crossedFace = isLeft
      ? (ball.vx < 0 && prevX >= faceX - 8 && ball.x <= faceX)
      : (ball.vx > 0 && prevX <= faceX + 8 && ball.x >= faceX);

    if (!crossedFace) return;

    // Interpolate ball Y at the exact paddle face crossing for accurate hits
    const dx = ball.x - prevX;
    const t = Math.abs(dx) > 0.0001 ? Math.max(0, Math.min(1, (faceX - prevX) / dx)) : 1;
    const impactY = prevY + (ball.y - prevY) * t;

    if (impactY >= p.y - halfH - padY && impactY <= p.y + halfH + padY) {
      ball.x = faceX;
      ball.y = impactY;

      // Normalized hit offset (-1 top edge .. +1 bottom edge)
      const rel = Math.max(-1, Math.min(1, (impactY - p.y) / halfH));
      const spinInfluence = Math.max(-0.28, Math.min(0.28, p.vy * 0.00048));
      const bounceAngle = Math.max(-0.88, Math.min(0.88, rel * 0.7 + spinInfluence));

      rallyCount++;
      if (isLeft) {
        returnsMade++;
        comboStreak++;
        totalPoints += 10 + (comboStreak - 1) * 5;
        if (comboStreak > bestStreak) bestStreak = comboStreak;
        if (comboStreak === 3 || comboStreak === 5 || comboStreak === 8 || comboStreak === 10) {
          playTone(660, 0.08, 'triangle', 0.09, 990);
          spawnFloatingText(
            TABLE_W / 2 - 58,
            64,
            comboStreak >= 8 ? `${comboStreak}x UNSTOPPABLE!` : comboStreak >= 5 ? `${comboStreak}x ON FIRE!` : `${comboStreak}x COMBO!`,
            comboStreak >= 5 ? '#fbbf24' : '#38bdf8'
          );
        }
        updateHud();
        const target = getTargetReturns();
        if (!twoPlayer && returnsMade >= target) {
          const totalAttempts = returnsMade + returnsMissed;
          const accuracy = totalAttempts === 0 ? 100 : Math.round((returnsMade / totalAttempts) * 100);
          state = 'gameover';
          sfx.win();
          if (currentLevel === 1) {
            setStatus('Level 1 Complete!');
            showOverlay(
              'LEVEL 1 COMPLETE!',
              `Final Score: ${totalPoints} • Returns: ${returnsMade} • Accuracy: ${accuracy}% • Best Streak: ${bestStreak}`,
              'START LEVEL 2'
            );
          } else {
            setStatus('Level 2 Complete!');
            showOverlay(
              'LEVEL 2 COMPLETE!',
              `Final Score: ${totalPoints} • Returns: ${returnsMade} • Accuracy: ${accuracy}% • Best Streak: ${bestStreak}`,
              'RESTART LEVEL 2'
            );
          }
          return;
        }
      }
      const isL2 = !twoPlayer && currentLevel === 2;
      const progressBoost = !twoPlayer ? Math.min(180, returnsMade * (isL2 ? 14 : 10)) : 0;
      const rallyBase = isL2
        ? Math.min(920, 560 + progressBoost + rallyCount * 28)
        : Math.min(780, 440 + progressBoost + rallyCount * 22);
      const shot = pickShotSpeed(rallyBase);
      ball.speed = shot.speed;
      ball.pace = shot.pace;
      // Impart realistic spin direction (sidespin, topspin, or backspin)
      const dir = isLeft ? 1 : -1;
      // Add subtle random left/right trajectory spread on CPU returns so player must reposition
      const cpuSpread = (!isLeft && !twoPlayer)
        ? (Math.random() - 0.5) * (isL2 ? 0.58 : 0.38)
        : 0;
      const finalAngle = Math.max(-0.88, Math.min(0.88, bounceAngle + cpuSpread));
      ball.vx = Math.cos(finalAngle) * ball.speed * dir;
      ball.vy = Math.sin(finalAngle) * ball.speed;

      // Impart realistic spin direction & mixed spin combinations that intensify over time
      const difficulty = (!twoPlayer ? returnsMade / getTargetReturns() : 0) + rallyCount * 0.08;
      const spinMax = isL2 ? 460 : 350;
      const randomSpinKick = (isL2 || difficulty > 0.45) ? (Math.random() - 0.5) * (isL2 ? 230 : 120) : 0;
      const rawSpin = p.vy * 0.58 + rel * 135 + randomSpinKick;
      ball.spin = Math.max(-spinMax, Math.min(spinMax, rawSpin));

      // Mixed spin patterns unlock as rallies get longer or in Level 2
      if (isL2 && Math.random() < Math.min(0.65, 0.25 + difficulty * 0.35)) {
        const mixType = Math.random() < 0.5 ? 'topspin' : 'backspin';
        ball.spinType = mixType;
        ball.spinZ = mixType === 'topspin' ? -430 : 330;
        ball.spin = (Math.random() < 0.5 ? -1 : 1) * (200 + Math.random() * 210);
      } else if (Math.abs(p.vy) > 190) {
        ball.spinType = 'sidespin';
        ball.spinZ = -80;
      } else if (rel > 0.22) {
        ball.spinType = 'topspin';
        ball.spinZ = isL2 ? -420 : -340; // strong downward dip & fast forward kick
      } else if (rel < -0.22) {
        ball.spinType = 'backspin';
        ball.spinZ = isL2 ? 320 : 260;   // strong floating lift & higher bounce
      } else {
        ball.spinType = 'flat';
        ball.spinZ = 0;
      }

      const paceLabel = shot.pace === 'fast' ? 'Fast' : shot.pace === 'slow' ? 'Slow' : 'Normal';
      const spinLabel = ball.spinType === 'sidespin'
        ? (ball.spin < 0 ? 'Curve Up' : 'Curve Down')
        : ball.spinType === 'topspin'
          ? 'Topspin'
          : ball.spinType === 'backspin'
            ? 'Backspin'
            : 'Flat';
      setStatus(`${paceLabel} shot • ${spinLabel}`);

      // Give the ball a crisp upward arc over the net (higher on slow lobs)
      ball.vz = shot.pace === 'slow' ? 270 : (shot.pace === 'fast' ? 205 : 235);
      ball.z = Math.max(ball.z, 10);

      sfx.paddle(ball.speed / 440);
      spawnHitSparks(ball.x, ball.y, isLeft ? '#fca5a5' : '#fde68a');
      p.hitPulse = 1;
      if (isLeft) {
        const tag = shot.pace === 'fast' ? 'FAST!' : (ball.spinType !== 'flat' ? ball.spinType.toUpperCase() : 'NICE!');
        const tagColor = shot.pace === 'fast' ? '#fdba74' : ball.spinType === 'backspin' ? '#7dd3fc' : '#ffffff';
        spawnFloatingText(p.x + 28, p.y - 26, `+1 ${tag}`, tagColor);
      }
    }
  }

  function updateBall(dt) {
    // Store trail points
    ball.trail.push({ x: ball.x, y: ball.y, z: ball.z });
    if (ball.trail.length > 12) ball.trail.shift();

    const prevX = ball.x;
    const prevY = ball.y;
    // Apply lateral sidespin curve while keeping vertical velocity controlled
    ball.vy += ball.spin * dt;
    const maxVy = Math.max(260, ball.speed * 0.85);
    ball.vy = Math.max(-maxVy, Math.min(maxVy, ball.vy));
    ball.spin *= Math.max(0, 1 - dt * 0.48);
    ball.spinAngle += (ball.spin * 0.045 + (ball.spinZ < 0 ? 4 : -2)) * dt;

    // Ensure minimum horizontal speed so rallies never stall vertically
    const minVx = 240;
    if (Math.abs(ball.vx) < minVx) {
      ball.vx = Math.sign(ball.vx || 1) * minVx;
    }

    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;

    // Realistic gravity + topspin dip / backspin float (clamped height)
    ball.vz += (-820 + ball.spinZ) * dt;
    ball.z += ball.vz * dt;
    if (ball.z > 70) {
      ball.z = 70;
      ball.vz = Math.min(ball.vz, 0);
    }
    if (ball.z <= 0) {
      ball.z = 0;
      if (Math.abs(ball.vz) > 65) {
        // Stronger topspin/backspin alters bounce height, horizontal speed & direction
        const restitution = ball.spinType === 'topspin' ? 0.64 : ball.spinType === 'backspin' ? 0.90 : 0.78;
        ball.vz = Math.min(360, -ball.vz * restitution);
        if (ball.spinType === 'topspin') {
          ball.vx = Math.sign(ball.vx) * Math.min(ball.maxSpeed, Math.abs(ball.vx) * 1.07);
        } else if (ball.spinType === 'backspin') {
          ball.vx = Math.sign(ball.vx) * Math.max(minVx, Math.abs(ball.vx) * 0.91);
        }
        ball.vy = Math.max(-maxVy, Math.min(maxVy, ball.vy + ball.spin * 0.16));
        ball.spin *= 0.84;
        ball.spinZ *= 0.78;
        sfx.bounce();
        spawnBounceRing(ball.x, ball.y);
      } else {
        ball.vz = 0;
      }
    }

    // Side edges of the table (keep playable & snappy)
    if (ball.y - ball.r < 0) {
      ball.y = ball.r;
      ball.vy = Math.abs(ball.vy);
      ball.spin *= -0.5;
      sfx.wall();
    } else if (ball.y + ball.r > TABLE_H) {
      ball.y = TABLE_H - ball.r;
      ball.vy = -Math.abs(ball.vy);
      ball.spin *= -0.5;
      sfx.wall();
    }

    handlePaddleCollision(p1, true, prevX, prevY);
    handlePaddleCollision(p2, false, prevX, prevY);

    // Out of bounds -> Point
    if (ball.x < -36) {
      awardPoint(2);
    } else if (ball.x > TABLE_W + 36) {
      awardPoint(1);
    }
  }

  function updateFx(dt) {
    p1.hitPulse = Math.max(0, (p1.hitPulse || 0) - dt * 5);
    p2.hitPulse = Math.max(0, (p2.hitPulse || 0) - dt * 5);
    for (let i = bounceRings.length - 1; i >= 0; i--) {
      const r = bounceRings[i];
      r.r += 75 * dt;
      r.alpha -= 2.2 * dt;
      if (r.alpha <= 0) bounceRings.splice(i, 1);
    }
    for (let i = hitSparks.length - 1; i >= 0; i--) {
      const s = hitSparks[i];
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.life -= dt;
      if (s.life <= 0) hitSparks.splice(i, 1);
    }
    for (let i = floatingTexts.length - 1; i >= 0; i--) {
      const f = floatingTexts[i];
      f.y -= 34 * dt;
      f.life -= dt;
      if (f.life <= 0) floatingTexts.splice(i, 1);
    }
  }

  // --- Rendering ---
  function drawRoundedRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function drawTable() {
    // Subtle training progress bar along the top edge of the table (1P Training)
    if (!twoPlayer) {
      const pct = Math.min(1, returnsMade / getTargetReturns());
      ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
      drawRoundedRect(0, -14, TABLE_W, 5, 3);
      ctx.fill();
      if (pct > 0) {
        ctx.fillStyle = pct >= 1 ? '#22c55e' : '#38bdf8';
        drawRoundedRect(0, -14, TABLE_W * pct, 5, 3);
        ctx.fill();
      }
    }

    // Grounded arena shadow under the table
    ctx.save();
    ctx.fillStyle = 'rgba(2, 6, 16, 0.55)';
    drawRoundedRect(10, 18, TABLE_W, TABLE_H, 10);
    ctx.fill();
    ctx.restore();

    // Outer table frame (Blue for Level 1, Deep Emerald for Level 2)
    ctx.save();
    const tableGrad = ctx.createLinearGradient(0, 0, TABLE_W, TABLE_H);
    if (!twoPlayer && currentLevel === 2) {
      tableGrad.addColorStop(0, '#0f4c45');
      tableGrad.addColorStop(0.5, '#136f63');
      tableGrad.addColorStop(1, '#0b3b36');
    } else {
      tableGrad.addColorStop(0, '#135599');
      tableGrad.addColorStop(0.5, '#1967b2');
      tableGrad.addColorStop(1, '#104985');
    }
    ctx.fillStyle = tableGrad;
    drawRoundedRect(0, 0, TABLE_W, TABLE_H, 8);
    ctx.fill();

    // Subtle matte center sheen
    const sheen = ctx.createRadialGradient(
      TABLE_W / 2, TABLE_H / 2, 40,
      TABLE_W / 2, TABLE_H / 2, TABLE_W * 0.55
    );
    sheen.addColorStop(0, 'rgba(255, 255, 255, 0.08)');
    sheen.addColorStop(1, 'rgba(0, 0, 0, 0.12)');
    ctx.fillStyle = sheen;
    drawRoundedRect(0, 0, TABLE_W, TABLE_H, 8);
    ctx.fill();

    // Crisp white outer border lines
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.lineWidth = 6;
    drawRoundedRect(3, 3, TABLE_W - 6, TABLE_H - 6, 6);
    ctx.stroke();

    // White center service line (horizontal)
    ctx.beginPath();
    ctx.moveTo(6, TABLE_H / 2);
    ctx.lineTo(TABLE_W - 6, TABLE_H / 2);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.78)';
    ctx.lineWidth = 4;
    ctx.stroke();

    // Bounce rings on table surface
    for (const r of bounceRings) {
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(255, 255, 255, ${Math.max(0, r.alpha)})`;
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    // Net shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
    ctx.fillRect(TABLE_W / 2 + 2, -10, 10, TABLE_H + 20);

    // Net mesh band
    ctx.fillStyle = 'rgba(230, 240, 255, 0.26)';
    ctx.fillRect(TABLE_W / 2 - 4, -14, 8, TABLE_H + 28);

    // Net cross-hatch
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.42)';
    ctx.lineWidth = 1;
    for (let y = -12; y <= TABLE_H + 12; y += 12) {
      ctx.beginPath();
      ctx.moveTo(TABLE_W / 2 - 4, y);
      ctx.lineTo(TABLE_W / 2 + 4, y);
      ctx.stroke();
    }

    // Net top white tape
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(TABLE_W / 2 - 2, -14, 4, TABLE_H + 28);

    // Net posts
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(TABLE_W / 2 - 6, -20, 12, 10);
    ctx.fillRect(TABLE_W / 2 - 6, TABLE_H + 10, 12, 10);
    ctx.fillStyle = '#334155';
    ctx.fillRect(TABLE_W / 2 - 4, -18, 8, 6);
    ctx.fillRect(TABLE_W / 2 - 4, TABLE_H + 12, 8, 6);
    ctx.restore();
  }

  function drawPaddle(p) {
    const x = p.x;
    const y = p.y;
    const w = paddleCfg.w;
    const h = paddleCfg.h;

    ctx.save();
    ctx.save();
    // Brief subtle hit-pulse scale when striking the ball
    const pulse = 1 + (p.hitPulse || 0) * 0.12;
    ctx.translate(x, y);
    ctx.scale(pulse, pulse);
    ctx.translate(-x, -y);

    // Drop shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.4)';
    drawRoundedRect(x - w / 2 + 5, y - h / 2 + 7, w, h, w / 2);
    ctx.fill();

    // Paddle rubber body
    ctx.fillStyle = p.color;
    drawRoundedRect(x - w / 2, y - h / 2, w, h, w / 2);
    ctx.fill();

    // Rim highlight
    ctx.strokeStyle = p.rim;
    ctx.lineWidth = 2.5;
    drawRoundedRect(x - w / 2 + 1, y - h / 2 + 1, w - 2, h - 2, w / 2);
    ctx.stroke();

    // Gloss stripe
    ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
    drawRoundedRect(x - w / 2 + 3, y - h / 2 + 10, 4, h - 20, 2);
    ctx.fill();

    ctx.restore();
  }

  function drawBall() {
    // Trail color subtly reflects shot pace (slow = cool blue, fast = warm orange)
    const trailRgb = ball.pace === 'fast'
      ? '255, 165, 80'
      : ball.pace === 'slow'
        ? '147, 197, 253'
        : '255, 245, 215';

    // Trail
    for (let i = 0; i < ball.trail.length; i++) {
      const t = ball.trail[i];
      const frac = (i + 1) / ball.trail.length;
      const drawY = t.y - t.z * 0.28;
      ctx.beginPath();
      ctx.arc(t.x, drawY, ball.r * (0.45 + frac * 0.5), 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${trailRgb}, ${frac * 0.28})`;
      ctx.fill();
    }

    // Ground shadow based on height z
    const shadowOffset = 4 + ball.z * 0.36;
    const shadowScale = Math.max(0.58, 1 - ball.z * 0.006);
    ctx.beginPath();
    ctx.ellipse(
      ball.x + shadowOffset * 0.55,
      ball.y + shadowOffset * 0.65,
      ball.r * shadowScale,
      ball.r * shadowScale * 0.85,
      0, 0, Math.PI * 2
    );
    ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
    ctx.fill();

    // Ball body (slightly elevated by z for 3D arc feel)
    const visualY = ball.y - ball.z * 0.28;
    const visualR = ball.r * (1 + Math.min(0.28, ball.z * 0.004));
    const grad = ctx.createRadialGradient(
      ball.x - visualR * 0.32,
      visualY - visualR * 0.32,
      1,
      ball.x,
      visualY,
      visualR
    );
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.65, '#fff4dc');
    grad.addColorStop(1, '#e2b96f');

    ctx.beginPath();
    ctx.arc(ball.x, visualY, visualR, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();

    // Subtle spinning seam line tinted by spin direction
    if (Math.abs(ball.spin) > 35 || Math.abs(ball.spinZ) > 60) {
      ctx.save();
      ctx.translate(ball.x, visualY);
      ctx.rotate(ball.spinAngle);
      ctx.beginPath();
      ctx.arc(0, 0, visualR * 0.72, -0.75, 0.75);
      ctx.strokeStyle = ball.spinType === 'topspin'
        ? 'rgba(239, 68, 68, 0.65)'
        : ball.spinType === 'backspin'
          ? 'rgba(56, 189, 248, 0.65)'
          : 'rgba(234, 179, 8, 0.65)';
      ctx.lineWidth = 1.8;
      ctx.stroke();
      ctx.restore();
    }

    // Hit sparks
    for (const s of hitSparks) {
      ctx.beginPath();
      ctx.arc(s.x, s.y, 2.5, 0, Math.PI * 2);
      ctx.fillStyle = s.color;
      ctx.globalAlpha = Math.max(0, s.life / s.maxLife);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }

  function drawFloatingTexts() {
    ctx.save();
    ctx.font = '800 15px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'left';
    for (const f of floatingTexts) {
      ctx.globalAlpha = Math.max(0, f.life / f.maxLife);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
      ctx.fillText(f.text, f.x + 1, f.y + 1);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, f.y);
    }
    ctx.restore();
  }

  function render() {
    ctx.clearRect(0, 0, view.w, view.h);

    ctx.save();
    ctx.translate(view.offsetX, view.offsetY);
    ctx.scale(view.scale, view.scale);

    drawTable();
    drawPaddle(p1);
    drawPaddle(p2);
    drawBall();
    drawFloatingTexts();

    ctx.restore();
  }

  // --- Main Loop ---
  let lastTime = performance.now();
  function loop(now) {
    const dt = Math.min(0.033, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;

    if (state === 'playing') {
      updatePaddles(dt);
      updateBall(dt);
    } else if (state === 'point') {
      updatePaddles(dt);
      pointTimer -= dt;
      if (pointTimer <= 0) {
        resetBall(serveDir);
        state = 'playing';
        setStatus('Live rally');
      }
    }

    updateFx(dt);
    render();
    requestAnimationFrame(loop);
  }

  // --- Event Listeners ---
  function updatePointer(clientY) {
    const rect = canvas.getBoundingClientRect();
    const localY = clientY - rect.top;
    const rawY = (localY - view.offsetY) / (view.scale || 1);
    const half = paddleCfg.h / 2;
    pointerY = Math.max(half, Math.min(TABLE_H - half, Number.isFinite(rawY) ? rawY : TABLE_H / 2));
    pointerActive = true;
  }

  window.addEventListener('mousemove', (e) => {
    updatePointer(e.clientY);
  });

  canvas.addEventListener('touchstart', (e) => {
    if (e.touches.length > 0) {
      ensureAudio();
      updatePointer(e.touches[0].clientY);
    }
  }, { passive: true });

  canvas.addEventListener('touchmove', (e) => {
    if (e.touches.length > 0) {
      updatePointer(e.touches[0].clientY);
    }
  }, { passive: true });

  window.addEventListener('keydown', (e) => {
    keys[e.code] = true;
    if (e.code === 'Space') {
      e.preventDefault();
      ensureAudio();
      togglePause();
    } else if (e.code === 'ArrowUp' || e.code === 'ArrowDown') {
      e.preventDefault();
    }
  });

  window.addEventListener('keyup', (e) => {
    keys[e.code] = false;
  });

  playBtn.addEventListener('click', () => {
    if (state === 'paused') {
      state = 'playing';
      hideOverlay();
      setStatus('Live rally');
    } else {
      if (state === 'gameover' && !twoPlayer && currentLevel === 1 && returnsMade >= TRAINING_TARGET_RETURNS) {
        currentLevel = 2;
      }
      startMatch();
    }
  });

  levelBtn.addEventListener('click', () => {
    currentLevel = currentLevel === 1 ? 2 : 1;
    updateHud();
    startMatch();
  });

  resetBtn.addEventListener('click', () => {
    startMatch();
  });

  pauseBtn.addEventListener('click', () => {
    ensureAudio();
    if (state === 'playing' || state === 'paused') {
      togglePause();
    }
  });

  modeBtn.addEventListener('click', () => {
    twoPlayer = !twoPlayer;
    updateHud();
    if (state === 'playing' || state === 'point') {
      startMatch();
    }
  });

  muteBtn.addEventListener('click', () => {
    muted = !muted;
    muteBtn.textContent = muted ? '🔇' : '🔊';
  });

  musicBtn.addEventListener('click', () => {
    ensureAudio();
    musicEnabled = !musicEnabled;
    musicBtn.textContent = musicEnabled ? '🎵' : '🚫';
    if (musicEnabled) {
      startMusic();
    } else {
      stopMusic();
    }
  });

  tipsBtn.addEventListener('click', () => {
    if (state === 'playing') {
      state = 'paused';
      setStatus('Paused — Training Tips');
      showOverlay(
        'TRAINING TIPS',
        'Aim with paddle position • Move while hitting to add curve spin',
        'RESUME'
      );
    } else if (state === 'paused') {
      state = 'playing';
      hideOverlay();
      setStatus('Live rally');
    } else if (state === 'menu' || state === 'gameover') {
      showOverlay(
        'TRAINING TIPS',
        'Aim with paddle position • Move while hitting to add curve spin',
        'PLAY MATCH'
      );
    }
  });

  window.addEventListener('resize', resize);

  // Initialize
  resize();
  resetBall(1);
  updateHud();
  requestAnimationFrame(loop);
})();
