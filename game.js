  (() => {
    "use strict";
    const canvas = document.getElementById("game");
    const ctx = canvas.getContext("2d");
    const W = 1100, H = 720, TAU = Math.PI * 2;
    const COLORS = {
      ink: "#0a1422", panel: "#101b2f", brass: "#f3a712", brassLight: "#ffd36f",
      cyan: "#25b9f4", cyanDim: "#127eb2", cream: "#edf5ff", muted: "#9aabc0",
      red: "#ff7860", green: "#27c8a0"
    };
    const LEVELS = {
      1: {
        name: "THE STARTER SHAFT", relays: [
          { name: "INTAKE", phase: 0.16 },
          { name: "GOVERNOR", phase: 0.59 }
        ],
        timeLimit: 10, tolerance: 0.19, beat: 1.8, spikeEvery: 9.2, spikeLength: 1.05,
        gustEvery: 6.7, gustLength: 1.6, drift: 0.082, tokens: [0]
      },
      2: {
        name: "CROSSWIND GALLERY", relays: [
          { name: "NORTH COIL", phase: 0.12 },
          { name: "SOUTH COIL", phase: 0.49 },
          { name: "MAIN BREAKER", phase: 0.82 }
        ],
        timeLimit: 15, tolerance: 0.13, beat: 1.65, spikeEvery: 6.8, spikeLength: 1.5,
        gustEvery: 4.7, gustLength: 1.75, drift: 0.17, tokens: [0, 1]
      }
    };
    const layout = {
      center: { x: 550, y: 350 }, radius: 185,
      lanes: [{ y: 456, x1: 14, x2: 340 }, { y: 456, x1: 760, x2: 1086 }]
    };
    const PAUSE_BUTTON = { x: 940, y: 658, w: 130, h: 34 };
    const OVERLAY_BUTTON = { x: 435, y: 420, w: 230, h: 44 };
    let dpr = 1, scale = 1, offsetX = 0, offsetY = 0;
    let last = performance.now(), elapsed = 0, state = "menu", levelNo = 1;
    let level, relays = [], tokens = [], particles = [], audio = null, muted = false;
    let beatTime = 0, lastBeatIndex = 0, tutorialTime = 0, feedback = "", feedbackTime = 0;
    let completedAt = 0, menuHover = "", pointer = { x: -1, y: -1 };
    let gameTime = 0, timeLeft = 0, lastCountdownSecond = 0, gameOverReason = "";

    function resize() {
      const rect = canvas.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
      scale = Math.min(canvas.width / W, canvas.height / H);
      offsetX = (canvas.width - W * scale) / 2;
      offsetY = (canvas.height - H * scale) / 2;
    }
    window.addEventListener("resize", resize);
    resize();

    function startLevel(number) {
      levelNo = number;
      level = LEVELS[levelNo];
      relays = level.relays.map((r, i) => ({ ...r, index: i, synced: false, sparks: 0 }));
      tokens = level.tokens.map((relayIndex, i) => ({
        relayIndex, lane: i === 0 ? 0 : 1,
        progress: 0, direction: i === 0 ? 1 : -1, stable: false,
        falling: false, fallStartedAt: 0
      }));
      timeLeft = level.timeLimit;
      lastCountdownSecond = Math.ceil(timeLeft);
      gameOverReason = "";
      state = "playing";
      beatTime = 0;
      gameTime = Math.min(level.spikeEvery, level.gustEvery) * 0.5;
      tutorialTime = 0;
      lastBeatIndex = 0;
      particles = [];
      feedback = "";
      feedbackTime = 0;
      last = performance.now();
      tone(310, 0.09, "sine", 0.045);
    }

    function ensureAudio() {
      if (!audio) {
        const AudioContext = window.AudioContext || window.webkitAudioContext;
        if (AudioContext) audio = new AudioContext();
      }
      if (audio && audio.state === "suspended") audio.resume();
    }
    function tone(frequency, duration = 0.12, type = "sine", volume = 0.055) {
      if (muted) return;
      ensureAudio();
      if (!audio) return;
      const osc = audio.createOscillator(), gain = audio.createGain();
      const now = audio.currentTime;
      osc.type = type;
      osc.frequency.setValueAtTime(frequency, now);
      gain.gain.setValueAtTime(volume, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
      osc.connect(gain); gain.connect(audio.destination);
      osc.start(now); osc.stop(now + duration);
    }

    function beatPhase() {
      return (beatTime / level.beat) % 1;
    }
    function wrappedDistance(a, b) {
      let d = Math.abs(a - b) % 1;
      return Math.min(d, 1 - d);
    }
    function nextRelay() { return relays.find(r => !r.synced); }

    function lockRelay(index) {
      if (state !== "playing") return;
      const relay = typeof index === "number" ? relays[index] : nextRelay();
      if (!relay || relay.synced) {
        feedback = relay ? "THAT RELAY IS ALREADY LOCKED" : "ALL RELAYS LOCKED";
        feedbackTime = 0.9;
        tone(155, 0.1, "triangle", 0.035);
        return;
      }
      const phase = beatPhase();
      const distance = wrappedDistance(phase, relay.phase);
      if (distance <= level.tolerance) {
        relay.synced = true;
        relay.sparks = 1;
        feedback = "RELAY SYNCHRONIZED";
        feedbackTime = 1.1;
        burst(relayPosition(relay), COLORS.cyan, 22);
        tone(660, 0.09, "triangle", 0.07);
        setTimeout(() => tone(990, 0.12, "sine", 0.045), 70);
        for (const token of tokens) {
          if (token.relayIndex === relay.index) token.stable = true;
        }
        if (relays.every(r => r.synced)) {
          state = "levelComplete";
          completedAt = performance.now();
          tone(784, 0.2, "sine", 0.07);
          setTimeout(() => tone(1047, 0.28, "sine", 0.055), 170);
        }
      } else {
        feedback = distance < level.tolerance * 2.4 ? "CLOSE — FOLLOW THE MASTER BEAT" : "OFF BEAT — WAIT FOR THE MARK";
        feedbackTime = 0.9;
        burst(relayPosition(relay), COLORS.brass, 6);
        tone(180, 0.08, "triangle", 0.035);
      }
    }
    function relayPosition(r) {
      const angle = relayAngle(r.index);
      const radius = layout.radius + 9;
      return {
        x: layout.center.x + Math.cos(angle) * radius,
        y: layout.center.y + Math.sin(angle) * radius
      };
    }
    function burst(point, color, count) {
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * TAU, speed = 35 + Math.random() * 150;
        particles.push({
          x: point.x, y: point.y, vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed, life: 0.5 + Math.random() * 0.65,
          maxLife: 1.15, color, size: 1.5 + Math.random() * 3.5
        });
      }
    }

    function handleAction(key) {
      if (key === "m") {
        muted = !muted;
        feedback = `AUDIO ${muted ? "OFF" : "ON"}`;
        feedbackTime = 1;
        if (!muted) tone(660, 0.08, "sine", 0.04);
        return;
      }
      ensureAudio();
      if (key === "r") { startLevel(levelNo); return; }
      if (key === "p") {
        if (state === "playing") state = "paused";
        else if (state === "paused") state = "playing";
        return;
      }
      if (state === "paused") {
        if (key === "space") state = "playing";
        return;
      }
      if (state === "menu") {
        if (key === "1") startLevel(1);
        else if (key === "2") startLevel(2);
        else startLevel(1);
        return;
      }
      if (state === "levelComplete") {
        if (levelNo === 1) startLevel(2);
        else startLevel(1);
        return;
      }
      if (state === "gameOver" || state === "win") { startLevel(levelNo); return; }
      if (key === "1" || key === "2" || key === "3") lockRelay(Number(key) - 1);
      else lockRelay();
    }
    window.addEventListener("keydown", event => {
      const key = event.key.toLowerCase();
      const actionKeys = [" ", "1", "2", "3", "r", "m", "p", "enter"];
      if (actionKeys.includes(key)) event.preventDefault();
      if (event.repeat && actionKeys.includes(key)) return;
      if (key === " " || key === "enter") handleAction("space");
      else if (["1", "2", "3", "r", "m", "p"].includes(key)) handleAction(key);
    });

    function canvasPoint(event) {
      const rect = canvas.getBoundingClientRect();
      return { x: (event.clientX - rect.left) * dpr, y: (event.clientY - rect.top) * dpr };
    }
    canvas.addEventListener("pointermove", e => {
      const p = canvasPoint(e);
      pointer = { x: (p.x - offsetX) / scale, y: (p.y - offsetY) / scale };
    });
    canvas.addEventListener("pointerdown", e => {
      const p = canvasPoint(e);
      const x = (p.x - offsetX) / scale, y = (p.y - offsetY) / scale;
      ensureAudio();
      if (state === "menu") {
        if (y > 395 && y < 535) startLevel(x < 550 ? 1 : 2);
        else if (y > 555 && y < 650) startLevel(x < 550 ? 1 : 2);
        return;
      }
      if (state === "levelComplete") { handleAction("enter"); return; }
      if (state === "gameOver" || state === "win") { startLevel(levelNo); return; }
      if (state === "paused") {
        if (pointInRect(x, y, PAUSE_BUTTON) || pointInRect(x, y, OVERLAY_BUTTON)) state = "playing";
        return;
      }
      if (state === "playing") {
        if (pointInRect(x, y, PAUSE_BUTTON)) { state = "paused"; return; }
        const relayButton = relays.find(r => {
          const pos = relayPosition(r);
          return Math.hypot(x - pos.x, y - pos.y) < 70 && y > pos.y - 42 && y < pos.y + 42;
        });
        lockRelay(relayButton ? relayButton.index : undefined);
      }
    });

    function update(dt) {
      if (state === "paused") return;
      elapsed += dt;
      if (state !== "playing") return;
      timeLeft = Math.max(0, timeLeft - dt);
      const countdownSecond = Math.ceil(timeLeft);
      if (countdownSecond > 0 && countdownSecond <= 5 && countdownSecond < lastCountdownSecond) {
        tone(520, 0.06, "sine", 0.025);
      }
      lastCountdownSecond = countdownSecond;
      if (timeLeft === 0) {
        gameOverReason = "TIME EXPIRED";
        state = "gameOver";
        tone(90, 0.55, "sawtooth", 0.08);
        return;
      }
      gameTime += dt;
      beatTime += dt;
      const beatIndex = Math.floor(beatTime / level.beat);
      if (beatIndex > lastBeatIndex) {
        lastBeatIndex = beatIndex;
        tone(880, 0.045, "sine", 0.018);
      }
      tutorialTime += dt;
      if (feedbackTime > 0) feedbackTime -= dt;
      const spikePhase = gameTime % level.spikeEvery;
      const gustPhase = gameTime % level.gustEvery;
      if (spikePhase < level.spikeLength && Math.random() < dt * 2.8) {
        particles.push({
          x: 550 + (Math.random() - 0.5) * 170, y: 371 + (Math.random() - 0.5) * 170,
          vx: (Math.random() - 0.5) * 20, vy: (Math.random() - 0.5) * 20,
          life: 0.18, maxLife: 0.18, color: COLORS.red, size: 3
        });
      }
      if (gustPhase < level.gustLength) {
        for (const token of tokens) {
          if (!token.stable) token.progress += level.drift * dt;
        }
      }
      for (const token of tokens) {
        if (!token.stable && token.progress >= 1) {
          token.falling = true;
          token.fallStartedAt = elapsed;
          gameOverReason = "TOKEN LOST";
          state = "gameOver";
          tone(90, 0.55, "sawtooth", 0.08);
          burst(tokenPosition(token), COLORS.red, 28);
          break;
        }
      }
      for (const relay of relays) relay.sparks = Math.max(0, relay.sparks - dt);
      particles = particles.filter(p => p.life > 0);
      for (const p of particles) {
        p.x += p.vx * dt; p.y += p.vy * dt;
        p.vx *= 0.987; p.vy *= 0.987; p.life -= dt;
      }
    }

    function roundedRect(x, y, w, h, r, fill, stroke, lineWidth = 1) {
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, r);
      if (fill) { ctx.fillStyle = fill; ctx.fill(); }
      if (stroke) { ctx.lineWidth = lineWidth; ctx.strokeStyle = stroke; ctx.stroke(); }
    }
    function text(str, x, y, size, color, align = "left", weight = 500, tracking = 0) {
      ctx.save();
      ctx.font = `${weight} ${size}px "Segoe UI", sans-serif`;
      ctx.textAlign = align;
      ctx.textBaseline = "middle";
      ctx.fillStyle = color;
      if (tracking) {
        const chars = [...String(str)];
        const width = chars.reduce((n, c) => n + ctx.measureText(c).width, 0) + tracking * (chars.length - 1);
        let px = align === "center" ? x - width / 2 : align === "right" ? x - width : x;
        for (const c of chars) { ctx.fillText(c, px, y); px += ctx.measureText(c).width + tracking; }
      } else ctx.fillText(str, x, y);
      ctx.restore();
    }
    function pointInRect(x, y, rect) {
      return x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h;
    }
    function drawActionButton(rect, label, color) {
      const hovered = pointInRect(pointer.x, pointer.y, rect);
      roundedRect(rect.x, rect.y, rect.w, rect.h, 7,
        hovered ? "#174a68" : "#182b44", hovered ? COLORS.cyan : color, 1.5);
      text(label, rect.x + rect.w / 2, rect.y + rect.h / 2, 10,
        hovered ? "#d4fffa" : COLORS.cream, "center", 700, 0.8);
    }
    function line(x1, y1, x2, y2, color, width = 1, alpha = 1) {
      ctx.save(); ctx.globalAlpha = alpha; ctx.strokeStyle = color; ctx.lineWidth = width;
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); ctx.restore();
    }
    function background() {
      const grad = ctx.createLinearGradient(0, 0, W, H);
      grad.addColorStop(0, "#0b1524"); grad.addColorStop(1, "#0d1b2d");
      ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
      ctx.save();
      ctx.strokeStyle = "#203149";
      ctx.lineWidth = 1;
      ctx.globalAlpha = 0.38;
      for (let x = 110; x < W; x += 110) {
        line(x, 0, x, 568, "#203149", 1);
      }
      for (const [x, y, width] of [[0, 74, 56], [208, 105, 142], [877, 162, 120],
        [54, 326, 55], [934, 305, 82], [188, 483, 108]]) {
        line(x, y, x + width, y, "#52677e", 1, 0.55);
      }
      ctx.restore();
      ctx.fillStyle = "#071b2b";
      ctx.beginPath();
      ctx.moveTo(0, 568);
      for (let x = 0; x <= W; x += 20) {
        ctx.lineTo(x, 568 + Math.sin(x * 0.018 + elapsed * 1.1) * 2.5);
      }
      ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.closePath(); ctx.fill();
      ctx.beginPath();
      for (let x = 0; x <= W; x += 20) {
        const y = 568 + Math.sin(x * 0.018 + elapsed * 1.1) * 2.5;
        if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = "#1590b6"; ctx.lineWidth = 2; ctx.stroke();
      line(80, 605, 300, 605, "#28617a", 2, 0.55);
      line(720, 624, 940, 624, "#28617a", 2, 0.55);
      ctx.fillStyle = "#07111d99";
      ctx.fillRect(0, 0, W, 68); ctx.fillRect(0, 650, W, 70);
      line(30, 68, 1070, 68, "#34465d", 1, 0.55);
      line(30, 650, 1070, 650, "#34465d", 1, 0.45);
    }
    function header() {
      text("G1301", 42, 27, 16, COLORS.green, "left", 800, 1.8);
      if (state !== "menu") {
        text("DYNAMO CHRONOGRAPH", 42, 49, 9, COLORS.muted, "left", 700, 1.3);
        text(`LEVEL 0${levelNo}`, 1060, 34, 10, COLORS.muted, "right", 700, 1.2);
      }
    }
    function laneDraw(lane, label) {
      const { x1, x2, y } = lane;
      ctx.save();
      const grd = ctx.createLinearGradient(x1, y - 8, x1, y + 10);
      grd.addColorStop(0, "#34445b"); grd.addColorStop(1, "#202c3e");
      ctx.fillStyle = grd;
      ctx.beginPath(); ctx.roundRect(x1, y - 8, x2 - x1, 16, 3); ctx.fill();
      line(x1 + 5, y - 6, x2 - 5, y - 6, "#75869b", 1.5, 0.65);
      ctx.fillStyle = "#f18423";
      ctx.fillRect(x1, y - 8, 8, 16); ctx.fillRect(x2 - 8, y - 8, 8, 16);
      ctx.restore();
      text(label, x1 + 8, y + 27, 9, COLORS.muted, "left", 600, 0.8);
      if (state === "playing" && gameTime % level.gustEvery < level.gustLength) {
        const direction = x1 < layout.center.x ? -1 : 1;
        const span = x2 - x1 - 40;
        const offset = (elapsed * 110) % (span / 4);
        for (let i = 0; i < 4; i++) {
          const progress = (i * span / 4 + offset) % span;
          const headX = direction < 0 ? x2 - 20 - progress : x1 + 20 + progress;
          const windY = y - 43;
          line(headX - direction * 14, windY, headX, windY, COLORS.cyan, 2, 0.75);
          line(headX - direction * 6, windY - 5, headX, windY, COLORS.cyan, 2, 0.75);
          line(headX - direction * 6, windY + 5, headX, windY, COLORS.cyan, 2, 0.75);
        }
      }
    }
    function tokenPosition(token) {
      const lane = layout.lanes[token.lane];
      const safeX = token.direction > 0 ? lane.x1 + 62 : lane.x2 - 62;
      const edgeX = token.direction > 0 ? lane.x1 - 7 : lane.x2 + 7;
      const x = safeX + (edgeX - safeX) * Math.min(token.progress, 1);
      const fallDistance = token.falling ? Math.max(0, elapsed - token.fallStartedAt) * 180 : 0;
      return { x, y: lane.y - 21 + fallDistance };
    }
    function drawToken(token, i) {
      const p = tokenPosition(token);
      const bob = token.stable ? Math.sin(elapsed * 4 + i) * 2 : Math.sin(elapsed * 7 + i) * 2;
      ctx.save();
      ctx.translate(p.x, p.y + bob);
      if (token.falling) ctx.rotate(elapsed * 5);
      ctx.shadowColor = token.stable ? COLORS.cyan : COLORS.brass;
      ctx.shadowBlur = token.stable ? 16 : 8;
      ctx.fillStyle = token.stable ? COLORS.cyan : COLORS.brassLight;
      ctx.beginPath(); ctx.arc(0, 0, 12, 0, TAU); ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = "#0e2438"; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = "#17334a"; ctx.beginPath(); ctx.arc(0, 0, 4, 0, TAU); ctx.fill();
      ctx.fillStyle = "#edf5ff"; ctx.beginPath(); ctx.arc(-3, -4, 2, 0, TAU); ctx.fill();
      ctx.restore();
      if (!token.stable && (state === "playing" || state === "paused")) {
        const bx = token.direction > 0 ? 103 : 899;
        roundedRect(bx, p.y - 7, 98, 8, 4, "#0b1725", "#53667d");
        roundedRect(bx + 2, p.y - 5, 94 * (1 - token.progress), 4, 2,
          token.progress > 0.72 ? COLORS.red : COLORS.brass, null);
      }
    }
    function drawRelay(relay) {
      const p = relayPosition(relay);
      const active = nextRelay() === relay && (state === "playing" || state === "paused");
      const hovered = state === "playing" && Math.hypot(pointer.x - p.x, pointer.y - p.y) < 52;
      const angle = relayAngle(relay.index);
      const pulse = 0.5 + 0.5 * Math.sin(elapsed * 3.5);
      const markerColor = relay.synced ? COLORS.green :
        (hovered || relay.index === 0 ? COLORS.cyan : COLORS.brass);
      ctx.save();
      ctx.shadowColor = markerColor;
      ctx.shadowBlur = active || relay.synced || hovered ? 8 + pulse * 7 : 0;
      ctx.beginPath();
      ctx.arc(layout.center.x, layout.center.y, layout.radius + 9,
        angle - 0.23, angle + 0.23);
      ctx.strokeStyle = markerColor;
      ctx.lineWidth = 8;
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.fillStyle = relay.index === 0 ? "#127eb2" : "#111d31";
      ctx.strokeStyle = markerColor;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(p.x, p.y, hovered ? 19 : 16, 0, TAU); ctx.fill(); ctx.stroke();
      text(`R${relay.index + 1}`, p.x, p.y + 1, 10, COLORS.cream, "center", 700, 0.2);
      ctx.restore();
      text(relay.name, p.x, p.y + 29, 8, relay.synced ? COLORS.green : COLORS.muted, "center", 700, 0.7);
    }
    function relayAngle(index) {
      return [-Math.PI / 2, Math.PI / 4, Math.PI * 3 / 4][index] ?? -Math.PI / 2;
    }
    function drawFlywheel() {
      const { x, y } = layout.center, r = layout.radius;
      const phase = beatPhase();
      const pulse = Math.max(0, 1 - (phase < 0.5 ? phase : 1 - phase) * 2);
      const spike = (state === "playing" || state === "paused") &&
        gameTime % level.spikeEvery < level.spikeLength;
      const torque = spike ? Math.sin((gameTime % level.spikeEvery) / level.spikeLength * Math.PI) : 0;
      ctx.save();
      ctx.translate(x, y);
      const glow = ctx.createRadialGradient(0, 0, r * 0.5, 0, 0, r * 1.3);
      glow.addColorStop(0, "#0c594a33"); glow.addColorStop(1, "#0c172900");
      ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(0, 0, r * 1.35, 0, TAU); ctx.fill();
      ctx.fillStyle = "#101b2f";
      ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fill();
      ctx.strokeStyle = "#283b53"; ctx.lineWidth = 18;
      ctx.beginPath(); ctx.arc(0, 0, r - 5, 0, TAU); ctx.stroke();
      ctx.strokeStyle = `rgba(39,200,160,${0.82 + pulse * 0.18})`; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(0, 0, r + 20, 0, TAU); ctx.stroke();
      ctx.strokeStyle = "#53667d"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(0, 0, r - 17, 0, TAU); ctx.stroke();
      for (let n = 0; n < 36; n++) {
        const a = n * TAU / 36;
        const major = n % 3 === 0;
        line(Math.cos(a) * (r - 23), Math.sin(a) * (r - 23),
          Math.cos(a) * (r - (major ? 39 : 31)), Math.sin(a) * (r - (major ? 39 : 31)),
          "#71849a", major ? 2 : 1, 0.68);
      }
      ctx.strokeStyle = "#183451"; ctx.lineWidth = 12; ctx.lineCap = "round";
      for (let n = 0; n < 7; n++) {
        const a = n * TAU / 7 - Math.PI / 2;
        const endX = Math.cos(a) * (r - 42);
        const endY = Math.sin(a) * (r - 42);
        const bendX = Math.cos(a + 0.16) * r * 0.55;
        const bendY = Math.sin(a + 0.16) * r * 0.55;
        ctx.beginPath(); ctx.moveTo(0, 0);
        ctx.quadraticCurveTo(bendX, bendY, endX, endY); ctx.stroke();
      }
      ctx.save();
      ctx.rotate(phase * TAU - Math.PI / 2 + (spike ? -torque * 2.25 : 0));
      ctx.strokeStyle = COLORS.cyan; ctx.lineWidth = 5; ctx.lineCap = "round";
      ctx.shadowColor = COLORS.cyan; ctx.shadowBlur = 9;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -r + 13); ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.restore();
      ctx.fillStyle = "#0c1a2a"; ctx.beginPath(); ctx.arc(0, 0, 18, 0, TAU); ctx.fill();
      ctx.strokeStyle = COLORS.green; ctx.lineWidth = 4; ctx.stroke();
      ctx.restore();
      if (spike) {
        ctx.save(); ctx.globalAlpha = 0.3 + Math.sin(elapsed * 20) * 0.15;
        ctx.strokeStyle = COLORS.red; ctx.lineWidth = 4;
        ctx.beginPath(); ctx.arc(x, y, r + 27, 0, TAU); ctx.stroke(); ctx.restore();
      }
    }
    function drawTimingPanel() {
      const relay = nextRelay();
      roundedRect(344, 76, 412, 67, 10, "#0b1725e8", "#344b65");
      text("MASTER BEAT", 550, 90, 9, COLORS.muted, "center", 700, 1.4);
      const x0 = 378, x1 = 722, y = 113, phase = beatPhase();
      line(x0, y, x1, y, "#53667d", 4);
      for (let i = 0; i <= 8; i++) {
        const x = x0 + (x1 - x0) * i / 8;
        line(x, y - 5, x, y + 5, "#71849a", 1);
      }
      if (relay) {
        const target = x0 + (x1 - x0) * relay.phase;
        ctx.fillStyle = "#f3a7124a";
        ctx.fillRect(target - (x1 - x0) * level.tolerance, y - 8, (x1 - x0) * level.tolerance * 2, 16);
        ctx.beginPath(); ctx.moveTo(target, y - 13); ctx.lineTo(target - 6, y - 21); ctx.lineTo(target + 6, y - 21); ctx.closePath();
        ctx.fillStyle = COLORS.brassLight; ctx.fill();
        text(`NEXT: ${relay.name}`, 550, 133, 8, COLORS.brassLight, "center", 700, 0.8);
      } else text("ALL RELAYS STABLE", 550, 133, 8, COLORS.green, "center", 700, 0.8);
      const mx = x0 + (x1 - x0) * phase;
      ctx.save(); ctx.shadowColor = COLORS.cyan; ctx.shadowBlur = 12;
      ctx.fillStyle = COLORS.cyan; ctx.beginPath(); ctx.arc(mx, y, 7, 0, TAU); ctx.fill(); ctx.restore();
    }
    function drawHazards() {
      if (state !== "playing") return;
      const spike = gameTime % level.spikeEvery < level.spikeLength;
      const gust = gameTime % level.gustEvery < level.gustLength;
      roundedRect(30, 76, 202, 67, 8, "#0b1725e8", spike ? "#a75045" : "#344b65");
      text("BACKSPIN", 45, 93, 9, spike ? COLORS.red : COLORS.muted, "left", 700, 1);
      text(spike ? "ACTIVE" : `IN ${Math.max(0, level.spikeEvery - gameTime % level.spikeEvery).toFixed(1)}s`,
        45, 119, 12, spike ? COLORS.red : COLORS.cream, "left", 700, 0.5);
      roundedRect(868, 76, 202, 67, 8, "#0b1725e8", gust ? "#9b7943" : "#344b65");
      text("WIND", 884, 93, 9, gust ? COLORS.brassLight : COLORS.muted, "left", 700, 1);
      text(gust ? "GUST ACTIVE" :
        `IN ${Math.max(0, level.gustEvery - gameTime % level.gustEvery).toFixed(1)}s`,
        884, 119, 12, gust ? COLORS.brassLight : COLORS.cream, "left", 700, 0.3);
    }
    function drawHud() {
      roundedRect(30, 154, 204, 92, 8, "#0b1725e8", "#344b65");
      text(`LEVEL 0${levelNo}`, 46, 170, 8, COLORS.brass, "left", 700, 1.2);
      text(level.name, 46, 188, 12, COLORS.cream, "left", 700, 0.4);
      text(`${relays.filter(r => r.synced).length} / ${relays.length} RELAYS`, 46, 210, 8, COLORS.cyan, "left", 700, 0.8);
      const timerColor = timeLeft <= 5 ? COLORS.red : COLORS.green;
      const remainingSeconds = Math.ceil(timeLeft).toString().padStart(2, "0");
      ctx.save();
      if (state === "playing" && timeLeft <= 5) ctx.globalAlpha = 0.65 + Math.sin(elapsed * 8) * 0.35;
      text(`TIME  00:${remainingSeconds}`, 46, 231, 10, timerColor, "left", 700, 0.8);
      ctx.restore();
      const timeRatio = Math.max(0, Math.min(1, timeLeft / level.timeLimit));
      roundedRect(46, 239, 164, 4, 2, "#293b52", null);
      if (timeRatio > 0) roundedRect(46, 239, 164 * timeRatio, 4, 2, timerColor, null);
      drawTimingPanel();
      drawHazards();
      const progressX = 868;
      text("RELAY CIRCUIT", progressX, 164, 8, COLORS.muted, "left", 700, 1);
      for (let i = 0; i < relays.length; i++) {
        const x = progressX + i * 65;
        const relay = relays[i];
        const active = nextRelay() === relay;
        roundedRect(x, 178, 55, 10, 5,
          relay.synced ? COLORS.cyanDim : active ? "#174a68" : "#293b52",
          active ? COLORS.cyan : null, active ? 1.5 : 1);
        if (relays[i].synced) roundedRect(x + 2, 180, 51, 6, 3, COLORS.green, null);
      }
    }
    function drawBottom() {
      const controls = state === "paused"
        ? `SPACE / ENTER / P: RESUME     ·     R: RESTART     ·     M: SOUND ${muted ? "OFF" : "ON"}`
        : state === "gameOver"
          ? `CLICK: PLAY AGAIN     ·     R: RESTART     ·     M: SOUND ${muted ? "OFF" : "ON"}`
          : `SPACE / CLICK: NEXT     ·     1–3: RELAY     ·     P: PAUSE     ·     R: RESTART     ·     M: SOUND ${muted ? "OFF" : "ON"}`;
      text(controls, 550, 675, 10, COLORS.muted, "center", 600, 0.8);
      if (state === "playing" || state === "paused") {
        drawActionButton(PAUSE_BUTTON, state === "paused" ? "RESUME" : "PAUSE", COLORS.cyan);
      }
      if (feedbackTime > 0) {
        const alpha = Math.min(1, feedbackTime * 2);
        ctx.save(); ctx.globalAlpha = alpha;
        roundedRect(365, 596, 370, 34, 8, "#0b1725ed", feedback.includes("SYNC") ? COLORS.green : COLORS.brass);
        text(feedback, 550, 613, 10, feedback.includes("SYNC") ? COLORS.cyan : COLORS.brassLight, "center", 700, 1);
        ctx.restore();
      } else if (state === "playing" && levelNo === 1 && tutorialTime < 8) {
        const hint = tutorialTime < 3 ? "HINT  /  WAIT UNTIL THE CYAN BEAT MARK MEETS THE GOLD WINDOW" :
          tutorialTime < 5.5 ? "PRESS SPACE OR 1 TO LOCK THE INTAKE RELAY" :
          "GUSTS PUSH THE TOKEN  /  SYNC ITS RELAY TO SECURE IT";
        roundedRect(323, 596, 454, 34, 8, "#0b1725ed", "#344b65");
        text(hint, 550, 613, 9, COLORS.cyan, "center", 700, 0.5);
      }
    }
    function drawWorld() {
      for (const [i, lane] of layout.lanes.entries()) {
        if (levelNo === 2 || i === 0) laneDraw(lane, "PIT LEDGE");
      }
      drawFlywheel();
      for (const relay of relays) drawRelay(relay);
      tokens.forEach(drawToken);
      for (const p of particles) {
        ctx.save(); ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
        ctx.fillStyle = p.color; ctx.shadowColor = p.color; ctx.shadowBlur = 8;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, TAU); ctx.fill(); ctx.restore();
      }
      drawHud();
      drawBottom();
    }
    function drawMenu() {
      ctx.fillStyle = "#0b1524a8"; ctx.fillRect(0, 68, W, 500);
      text("DYNAMO CHRONOGRAPH", 550, 205, 31, COLORS.cream, "center", 800, 2.4);
      text("Sync the relays. Keep every token on the catwalk.", 550, 254, 12, COLORS.muted, "center", 500, 0.2);
      line(325, 293, 775, 293, COLORS.brass, 1, 0.55);
      drawLevelCard(1, 214, "THE STARTER SHAFT", "2 RELAYS  ·  1 TOKEN  ·  10 SEC", "START LEVEL 1");
      drawLevelCard(2, 574, "CROSSWIND GALLERY", "3 RELAYS  ·  2 TOKENS  ·  15 SEC", "START LEVEL 2");
      text("CLICK A LEVEL  ·  1 / 2 SELECT  ·  M SOUND", 550, 566, 10, COLORS.muted, "center", 600, 0.8);
    }
    function drawLevelCard(number, x, title, detail, action) {
      const y = 402, w = 312, h = 126;
      const hover = pointer.x >= x && pointer.x <= x + w && pointer.y >= y && pointer.y <= y + h;
      roundedRect(x, y, w, h, 11, hover ? "#142944" : "#101b2f", hover ? COLORS.cyan : "#344b65", 1.5);
      text(`0${number}`, x + 20, y + 22, 10, COLORS.brass, "left", 700, 1);
      text(title, x + 20, y + 50, 14, COLORS.cream, "left", 700, 0.6);
      text(detail, x + 20, y + 74, 8, COLORS.muted, "left", 600, 0.4);
      roundedRect(x + 20, y + 91, 135, 21, 5, hover ? "#174a68" : "#182b44", null);
      text(action, x + 87, y + 102, 8, hover ? "#d4fffa" : COLORS.cyan, "center", 700, 0.7);
      text("▶", x + w - 24, y + 27, 11, hover ? COLORS.cyan : COLORS.brass, "center", 700);
    }
    function overlay(title, subtitle, button, color) {
      ctx.fillStyle = "#06101ecc"; ctx.fillRect(0, 68, W, 582);
      roundedRect(330, 220, 440, 265, 16, "#0b1725f5", color, 2);
      ctx.save(); ctx.shadowColor = color; ctx.shadowBlur = 17;
      ctx.strokeStyle = color; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(550, 265, 23, 0, TAU); ctx.stroke();
      ctx.restore();
      text(title, 550, 317, 24, color, "center", 800, 2);
      text(subtitle, 550, 357, 11, COLORS.cream, "center", 500, 0.6);
      if (state === "levelComplete") {
        text(`${relays.length} / ${relays.length} RELAYS SYNCHRONIZED`, 550, 396, 10, COLORS.cyan, "center", 700, 1);
        text(button, 550, 442, 10, COLORS.brassLight, "center", 700, 1);
      } else if (state === "gameOver") {
        drawActionButton(OVERLAY_BUTTON, "PLAY AGAIN", color);
      } else if (state === "paused") {
        drawActionButton(OVERLAY_BUTTON, "RESUME", color);
      }
    }
    function render() {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(scale, 0, 0, scale, offsetX, offsetY);
      background(); header();
      if (state === "menu") drawMenu();
      else {
        drawWorld();
        if (state === "levelComplete") {
          overlay(levelNo === 1 ? "SHAFT STABILIZED" : "YOU WIN",
            levelNo === 1 ? "The starter relay pair is holding steady." : "All relay circuits are locked. The turbine is back in phase.",
            levelNo === 1 ? "PRESS SPACE / CLICK TO ENTER LEVEL 2" : "PRESS SPACE / CLICK TO RUN IT AGAIN",
            COLORS.cyan);
        } else if (state === "gameOver") {
          overlay(gameOverReason === "TIME EXPIRED" ? "TIME'S UP" : "GAME OVER",
            gameOverReason === "TIME EXPIRED" ? "The countdown ended before all relays synchronized." :
              "A token slipped from the unguarded catwalk into the turbine pit.",
            "PLAY AGAIN", COLORS.red);
        } else if (state === "paused") {
          overlay("PAUSED", "The timer and hazards are stopped.", "RESUME", COLORS.cyan);
        }
      }
    }
    function frame(now) {
      const dt = Math.min(0.04, Math.max(0, (now - last) / 1000));
      last = now;
      update(dt);
      render();
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  })();
