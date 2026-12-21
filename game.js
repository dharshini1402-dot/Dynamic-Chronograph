  (() => {
    "use strict";
    const canvas = document.getElementById("game");
    const ctx = canvas.getContext("2d");
    const W = 1100, H = 720, TAU = Math.PI * 2;
    const COLORS = {
      ink: "#071316", panel: "#102328", brass: "#c59b58", brassLight: "#f0cf83",
      cyan: "#70e7df", cyanDim: "#2b9c9b", cream: "#e8eee8", muted: "#9bb0aa",
      red: "#ff785f", green: "#a6efaa"
    };
    const LEVELS = {
      1: {
        name: "THE STARTER SHAFT", relays: [
          { name: "INTAKE", lane: "LOWER", phase: 0.16, y: 465 },
          { name: "GOVERNOR", lane: "UPPER", phase: 0.59, y: 270 }
        ],
        tolerance: 0.19, beat: 1.8, spikeEvery: 9.2, spikeLength: 1.05,
        gustEvery: 6.7, gustLength: 1.6, drift: 0.082, tokens: [0],
        subtitle: "Two relays · one drifting token · forgiving timing"
      },
      2: {
        name: "CROSSWIND GALLERY", relays: [
          { name: "NORTH COIL", lane: "UPPER", phase: 0.12, y: 275 },
          { name: "SOUTH COIL", lane: "LOWER", phase: 0.49, y: 465 },
          { name: "MAIN BREAKER", lane: "CENTER", phase: 0.82, y: 370 }
        ],
        tolerance: 0.13, beat: 1.65, spikeEvery: 6.8, spikeLength: 1.5,
        gustEvery: 4.7, gustLength: 1.75, drift: 0.17, tokens: [0, 1],
        subtitle: "Three staggered relays · twin tokens · crosswinds"
      }
    };
    const layout = {
      center: { x: 550, y: 371 }, radius: 145,
      lanes: [{ y: 275, x1: 97, x2: 1003 }, { y: 465, x1: 97, x2: 1003 }]
    };
    let dpr = 1, scale = 1, offsetX = 0, offsetY = 0;
    let last = performance.now(), elapsed = 0, state = "menu", levelNo = 1;
    let level, relays = [], tokens = [], particles = [], audio = null;
    let beatTime = 0, lastBeatIndex = 0, tutorialTime = 0, feedback = "", feedbackTime = 0;
    let completedAt = 0, menuHover = "", pointer = { x: -1, y: -1 };
    let gameTime = 0;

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
        relayIndex, lane: levelNo === 1 ? 1 : (i === 0 ? 0 : 1),
        progress: 0, direction: i === 0 ? 1 : -1, stable: false, falling: false
      }));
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
      return r.index === 0 ? { x: 320, y: r.y } :
        r.index === 1 ? { x: 780, y: r.y } : { x: 550, y: r.y };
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
      ensureAudio();
      if (key === "r") { startLevel(levelNo); return; }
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
      if ([" ", "1", "2", "3", "r", "enter"].includes(key)) event.preventDefault();
      if (key === " " || key === "enter") handleAction("space");
      else if (["1", "2", "3", "r"].includes(key)) handleAction(key);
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
      if (state === "playing") {
        const relayButton = relays.find(r => {
          const pos = relayPosition(r);
          return Math.hypot(x - pos.x, y - pos.y) < 70 && y > pos.y - 42 && y < pos.y + 42;
        });
        lockRelay(relayButton ? relayButton.index : undefined);
      }
    });

    function update(dt) {
      elapsed += dt;
      if (state !== "playing") return;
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
    function line(x1, y1, x2, y2, color, width = 1, alpha = 1) {
      ctx.save(); ctx.globalAlpha = alpha; ctx.strokeStyle = color; ctx.lineWidth = width;
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); ctx.restore();
    }
    function background() {
      const grad = ctx.createLinearGradient(0, 0, 0, H);
      grad.addColorStop(0, "#0b1b1f"); grad.addColorStop(0.52, "#14272a"); grad.addColorStop(1, "#071215");
      ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
      ctx.save();
      ctx.globalAlpha = 0.2;
      for (let x = -30; x < W + 50; x += 74) {
        line(x, 0, x + 24, H, "#6a887d", 1, 0.13);
        for (let y = 110; y < H; y += 86) {
          ctx.beginPath(); ctx.arc(x + 24, y, 2, 0, TAU); ctx.fillStyle = COLORS.brass; ctx.fill();
        }
      }
      ctx.restore();
      ctx.fillStyle = "#050b0d99";
      ctx.fillRect(0, 0, W, 82); ctx.fillRect(0, 650, W, 70);
      line(24, 82, 1076, 82, COLORS.brass, 1, 0.45);
      line(24, 650, 1076, 650, COLORS.brass, 1, 0.35);
      for (const x of [30, 1070]) {
        roundedRect(x - 9, 94, 18, 535, 6, "#0a1518", "#51635c", 2);
        for (let y = 110; y < 625; y += 28) {
          ctx.beginPath(); ctx.arc(x, y, 2.1, 0, TAU); ctx.fillStyle = "#77847a"; ctx.fill();
        }
      }
    }
    function header() {
      text("G1301", 42, 34, 20, COLORS.brassLight, "left", 800, 2);
      text("DYNAMO CHRONOGRAPH", 124, 34, 17, COLORS.cream, "left", 700, 2.2);
      text("HYDROELECTRIC TURBINE PIT  /  CONTROL DECK 04", 1070, 34, 10, COLORS.muted, "right", 600, 1.1);
    }
    function laneDraw(lane, label, direction) {
      const { x1, x2, y } = lane;
      ctx.save();
      const grd = ctx.createLinearGradient(x1, y - 10, x2, y + 10);
      grd.addColorStop(0, "#5e5540"); grd.addColorStop(0.5, "#a68a55"); grd.addColorStop(1, "#514a39");
      ctx.fillStyle = grd;
      ctx.beginPath(); ctx.moveTo(x1, y - 7); ctx.lineTo(x2, y - 7); ctx.lineTo(x2 + 17, y + 13); ctx.lineTo(x1 - 17, y + 13); ctx.closePath(); ctx.fill();
      line(x1, y - 8, x2, y - 8, COLORS.brassLight, 2, 0.8);
      for (let x = x1 + 16; x < x2; x += 32) {
        line(x, y - 3, x + 8, y + 6, "#302d25", 1, 0.75);
      }
      ctx.restore();
      text(label, x1, y - 28, 9, COLORS.muted, "left", 700, 1.4);
      text(direction, x2, y - 28, 9, COLORS.brass, "right", 700, 1.2);
      // The unguarded outer lip is intentionally narrow.
      ctx.fillStyle = "#ff785f30";
      ctx.fillRect(x1 - 20, y - 14, 16, 34); ctx.fillRect(x2 + 4, y - 14, 16, 34);
    }
    function tokenPosition(token) {
      const lane = layout.lanes[token.lane];
      const safeX = token.direction > 0 ? lane.x1 + 62 : lane.x2 - 62;
      const edgeX = token.direction > 0 ? lane.x1 - 7 : lane.x2 + 7;
      const x = safeX + (edgeX - safeX) * Math.min(token.progress, 1);
      return { x, y: lane.y - 21 - (token.falling ? gameTime * 90 : 0) };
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
      ctx.strokeStyle = "#382e1e"; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = "#393322"; ctx.beginPath(); ctx.arc(0, 0, 4, 0, TAU); ctx.fill();
      ctx.fillStyle = "#fff3c7"; ctx.beginPath(); ctx.arc(-3, -4, 2, 0, TAU); ctx.fill();
      ctx.restore();
      if (!token.stable && state === "playing") {
        const bx = token.direction > 0 ? 103 : 899;
        roundedRect(bx, p.y - 7, 98, 8, 4, "#172326", "#51605b");
        roundedRect(bx + 2, p.y - 5, 94 * (1 - token.progress), 4, 2,
          token.progress > 0.72 ? COLORS.red : COLORS.brass, null);
      }
    }
    function drawRelay(relay) {
      const p = relayPosition(relay);
      const active = nextRelay() === relay && state === "playing";
      const pulse = 0.5 + 0.5 * Math.sin(elapsed * 3.5);
      ctx.save();
      ctx.shadowColor = relay.synced ? COLORS.cyan : (active ? COLORS.brass : "#000");
      ctx.shadowBlur = relay.synced ? 18 : (active ? 9 + pulse * 8 : 0);
      ctx.fillStyle = relay.synced ? "#153b3b" : "#182628";
      ctx.strokeStyle = relay.synced ? COLORS.cyan : (active ? COLORS.brassLight : "#736749");
      ctx.lineWidth = active ? 2.5 : 1.5;
      ctx.beginPath(); ctx.arc(p.x, p.y, 37, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.beginPath(); ctx.arc(p.x, p.y, 26, 0, TAU);
      ctx.strokeStyle = relay.synced ? "#68e5d7" : "#4a5a54"; ctx.lineWidth = 2; ctx.stroke();
      for (let n = 0; n < 8; n++) {
        const a = n * TAU / 8;
        line(p.x + Math.cos(a) * 29, p.y + Math.sin(a) * 29,
          p.x + Math.cos(a) * 34, p.y + Math.sin(a) * 34, COLORS.brass, 2);
      }
      ctx.fillStyle = relay.synced ? COLORS.cyan : COLORS.brassLight;
      ctx.beginPath(); ctx.arc(p.x, p.y, 8, 0, TAU); ctx.fill();
      if (!relay.synced) {
        const a = relay.phase * TAU - Math.PI / 2;
        ctx.beginPath(); ctx.arc(p.x, p.y, 42, a - level.tolerance * TAU, a + level.tolerance * TAU);
        ctx.strokeStyle = active ? "#f0cf83" : "#c59b58"; ctx.lineWidth = 4; ctx.stroke();
      }
      ctx.restore();
      text(relay.name, p.x, p.y + 54, 10, relay.synced ? COLORS.cyan : COLORS.cream, "center", 700, 1.1);
      text(relay.synced ? "LOCKED" : `#${relay.index + 1}  /  ${Math.round(relay.phase * 100)}%`,
        p.x, p.y + 68, 8, relay.synced ? COLORS.cyanDim : COLORS.muted, "center", 600, 1);
    }
    function drawFlywheel() {
      const { x, y } = layout.center, r = layout.radius;
      const phase = beatPhase();
      const pulse = Math.max(0, 1 - (phase < 0.5 ? phase : 1 - phase) * 2);
      const spike = state === "playing" && gameTime % level.spikeEvery < level.spikeLength;
      const torque = spike ? Math.sin((gameTime % level.spikeEvery) / level.spikeLength * Math.PI) : 0;
      ctx.save();
      ctx.translate(x, y);
      const glow = ctx.createRadialGradient(0, 0, r * 0.4, 0, 0, r * 1.32);
      glow.addColorStop(0, "#1c4743aa"); glow.addColorStop(1, "#0c171900");
      ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(0, 0, r * 1.35, 0, TAU); ctx.fill();
      ctx.strokeStyle = "#8c7147"; ctx.lineWidth = 14; ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.stroke();
      ctx.strokeStyle = "#e0bb70"; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(0, 0, r - 9, 0, TAU); ctx.stroke();
      ctx.strokeStyle = "#394b46"; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(0, 0, r + 12, 0, TAU); ctx.stroke();
      for (let n = 0; n < 24; n++) {
        const a = n * TAU / 24;
        const major = n % 3 === 0;
        line(Math.cos(a) * (r - 19), Math.sin(a) * (r - 19),
          Math.cos(a) * (r - (major ? 34 : 27)), Math.sin(a) * (r - (major ? 34 : 27)),
          major ? COLORS.brassLight : "#756444", major ? 2 : 1, 0.8);
      }
      ctx.rotate(phase * TAU + (spike ? -torque * 2.25 : 0));
      ctx.strokeStyle = "#1e4c4a"; ctx.lineWidth = 17;
      for (let n = 0; n < 4; n++) {
        ctx.rotate(TAU / 4);
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -r + 26); ctx.stroke();
        ctx.fillStyle = "#b08c54"; ctx.beginPath(); ctx.arc(0, -r + 26, 8, 0, TAU); ctx.fill();
      }
      ctx.strokeStyle = "#a9f6ec"; ctx.lineWidth = 4;
      ctx.shadowColor = COLORS.cyan; ctx.shadowBlur = 12;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -r + 17); ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.fillStyle = COLORS.brassLight; ctx.beginPath(); ctx.arc(0, 0, 19, 0, TAU); ctx.fill();
      ctx.fillStyle = "#183437"; ctx.beginPath(); ctx.arc(0, 0, 13, 0, TAU); ctx.fill();
      text(`${Math.floor(phase * 100).toString().padStart(2, "0")}`, 0, 1, 7, COLORS.cyan, "center", 700, 0);
      ctx.restore();
      // Independent, steady master-beat marker, even during a torque reversal.
      ctx.save();
      ctx.translate(x, y);
      ctx.beginPath(); ctx.arc(0, 0, r + 24, -Math.PI / 2, -Math.PI / 2 + phase * TAU);
      ctx.strokeStyle = `rgba(112,231,223,${0.3 + pulse * 0.65})`; ctx.lineWidth = 3; ctx.stroke();
      ctx.beginPath(); ctx.arc(0, -r - 24, 5 + pulse * 3, 0, TAU);
      ctx.fillStyle = COLORS.cyan; ctx.shadowColor = COLORS.cyan; ctx.shadowBlur = 12; ctx.fill();
      ctx.restore();
      if (spike) {
        ctx.save(); ctx.globalAlpha = 0.3 + Math.sin(elapsed * 20) * 0.15;
        ctx.strokeStyle = COLORS.red; ctx.lineWidth = 4;
        ctx.beginPath(); ctx.arc(x, y, r + 31, 0, TAU); ctx.stroke(); ctx.restore();
      }
    }
    function drawTimingPanel() {
      const relay = nextRelay();
      roundedRect(344, 105, 412, 68, 10, "#0c1c20d9", "#6a7154");
      text("MASTER BEAT  /  LOCK WINDOW", 550, 122, 9, COLORS.muted, "center", 700, 1.6);
      const x0 = 378, x1 = 722, y = 151, phase = beatPhase();
      line(x0, y, x1, y, "#53665f", 4);
      for (let i = 0; i <= 8; i++) {
        const x = x0 + (x1 - x0) * i / 8;
        line(x, y - 5, x, y + 5, "#a18a58", 1);
      }
      if (relay) {
        const target = x0 + (x1 - x0) * relay.phase;
        ctx.fillStyle = "#f0cf8338";
        ctx.fillRect(target - (x1 - x0) * level.tolerance, y - 8, (x1 - x0) * level.tolerance * 2, 16);
        ctx.beginPath(); ctx.moveTo(target, y - 13); ctx.lineTo(target - 6, y - 21); ctx.lineTo(target + 6, y - 21); ctx.closePath();
        ctx.fillStyle = COLORS.brassLight; ctx.fill();
        text(`NEXT: ${relay.name}`, 550, 186, 10, COLORS.brassLight, "center", 700, 1);
      } else text("ALL RELAYS STABLE", 550, 186, 10, COLORS.cyan, "center", 700, 1);
      const mx = x0 + (x1 - x0) * phase;
      ctx.save(); ctx.shadowColor = COLORS.cyan; ctx.shadowBlur = 12;
      ctx.fillStyle = COLORS.cyan; ctx.beginPath(); ctx.arc(mx, y, 7, 0, TAU); ctx.fill(); ctx.restore();
    }
    function drawHazards() {
      if (state !== "playing") return;
      const spike = gameTime % level.spikeEvery < level.spikeLength;
      const gust = gameTime % level.gustEvery < level.gustLength;
      roundedRect(30, 102, 202, 62, 8, "#0b1b1edb", spike ? "#a75045" : "#374c47");
      text("TORQUE SPIKE", 45, 119, 9, spike ? COLORS.red : COLORS.muted, "left", 700, 1);
      text(spike ? "BACKSPIN ACTIVE" : `IN ${Math.max(0, level.spikeEvery - gameTime % level.spikeEvery).toFixed(1)}s`,
        45, 143, 12, spike ? COLORS.red : COLORS.cream, "left", 700, 0.5);
      roundedRect(868, 102, 202, 62, 8, "#0b1b1edb", gust ? "#9b7943" : "#374c47");
      text("CROSSWIND", 884, 119, 9, gust ? COLORS.brassLight : COLORS.muted, "left", 700, 1);
      text(gust ? "GUSTING  ·  SECURE TOKENS" :
        `IN ${Math.max(0, level.gustEvery - gameTime % level.gustEvery).toFixed(1)}s`,
        884, 143, 12, gust ? COLORS.brassLight : COLORS.cream, "left", 700, 0.3);
    }
    function drawHud() {
      roundedRect(30, 177, 204, 67, 8, "#0b1b1edb", "#384e49");
      text(`LEVEL 0${levelNo}`, 46, 194, 9, COLORS.brass, "left", 700, 1.5);
      text(level.name, 46, 215, 13, COLORS.cream, "left", 700, 0.6);
      text(`${relays.filter(r => r.synced).length} / ${relays.length} RELAYS`, 46, 233, 9, COLORS.cyan, "left", 700, 1);
      drawTimingPanel();
      drawHazards();
      const progressX = 868, progressY = 186;
      text("RELAY CIRCUIT", progressX, progressY, 9, COLORS.muted, "left", 700, 1.2);
      for (let i = 0; i < relays.length; i++) {
        const x = progressX + i * 65;
        roundedRect(x, 202, 55, 10, 5, relays[i].synced ? COLORS.cyanDim : "#293a38", null);
        if (relays[i].synced) roundedRect(x + 2, 204, 51, 6, 3, COLORS.cyan, null);
      }
    }
    function drawBottom() {
      text("SPACE / CLICK  ·  NEXT RELAY", 42, 675, 10, COLORS.cream, "left", 700, 1.1);
      text("1  2  3  ·  TARGET RELAY", 390, 675, 10, COLORS.brassLight, "center", 700, 1.1);
      text("R  ·  RESTART", 720, 675, 10, COLORS.muted, "center", 700, 1.1);
      text("G1301  /  EASY MODE", 1060, 675, 9, COLORS.muted, "right", 600, 1);
      if (feedbackTime > 0) {
        const alpha = Math.min(1, feedbackTime * 2);
        ctx.save(); ctx.globalAlpha = alpha;
        roundedRect(365, 596, 370, 34, 8, "#081619e8", feedback.includes("SYNC") ? COLORS.cyan : COLORS.brass);
        text(feedback, 550, 613, 10, feedback.includes("SYNC") ? COLORS.cyan : COLORS.brassLight, "center", 700, 1);
        ctx.restore();
      } else if (state === "playing" && levelNo === 1 && tutorialTime < 8) {
        const hint = tutorialTime < 3 ? "HINT  /  WAIT UNTIL THE CYAN BEAT MARK MEETS THE GOLD WINDOW" :
          tutorialTime < 5.5 ? "PRESS SPACE OR 1 TO LOCK THE INTAKE RELAY" :
          "GUSTS PUSH THE TOKEN  /  SYNC ITS RELAY TO SECURE IT";
        roundedRect(323, 596, 454, 34, 8, "#081619e8", "#426966");
        text(hint, 550, 613, 9, COLORS.cyan, "center", 700, 0.5);
      }
    }
    function drawWorld() {
      for (const [i, lane] of layout.lanes.entries()) {
        laneDraw(lane, i === 0 ? "UPPER CATWALK" : "LOWER CATWALK",
          state === "playing" && gameTime % level.gustEvery < level.gustLength ? (i ? "← CROSSWIND" : "CROSSWIND →") : "UNGUARDED EDGE");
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
      ctx.fillStyle = "#061114c9"; ctx.fillRect(0, 82, W, 568);
      // Decorative chronograph dial behind the title.
      ctx.save(); ctx.globalAlpha = 0.22; ctx.translate(550, 318);
      ctx.strokeStyle = COLORS.brass; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(0, 0, 177, 0, TAU); ctx.stroke();
      for (let i = 0; i < 60; i++) {
        const a = i * TAU / 60;
        line(Math.cos(a) * 160, Math.sin(a) * 160, Math.cos(a) * (i % 5 ? 167 : 176),
          Math.sin(a) * (i % 5 ? 167 : 176), COLORS.brass, i % 5 ? 1 : 2, 1);
      }
      ctx.restore();
      text("G1301  /  FIELD INSTRUMENT", 550, 160, 11, COLORS.brassLight, "center", 700, 2.2);
      text("DYNAMO", 550, 213, 41, COLORS.cream, "center", 800, 6);
      text("CHRONOGRAPH", 550, 260, 25, COLORS.cyan, "center", 700, 5);
      text("Synchronize the turbine. Keep the tokens out of the pit.", 550, 309, 13, COLORS.muted, "center", 500, 0.3);
      text("Watch the Master Beat. Lock each relay on its gold window.", 550, 332, 12, COLORS.cream, "center", 500, 0.3);
      roundedRect(249, 371, 602, 1, 0, "#9a8256", null);
      drawLevelCard(1, 214, "THE STARTER SHAFT", "2 RELAYS  ·  1 TOKEN  ·  WIDE WINDOWS",
        "GUIDED START", false);
      drawLevelCard(2, 574, "CROSSWIND GALLERY", "3 RELAYS  ·  2 TOKENS  ·  STRONGER SPIKES",
        "DUAL-LANE CHALLENGE", false);
      text("SPACE or CLICK  ·  START LEVEL 1     /     PRESS 2 FOR LEVEL 2", 550, 566, 10, COLORS.muted, "center", 600, 1.1);
      text("1 / 2 / 3  ·  LOCK A SPECIFIC RELAY     •     R  ·  RESTART", 550, 592, 9, COLORS.muted, "center", 600, 0.8);
      text("A SHORT MECHANICAL PUZZLE  /  AUDIO IS SYNTHESIZED LOCALLY", 550, 622, 8, "#627971", "center", 600, 1);
    }
    function drawLevelCard(number, x, title, detail, tag) {
      const y = 402, w = 312, h = 126;
      const hover = pointer.x >= x && pointer.x <= x + w && pointer.y >= y && pointer.y <= y + h;
      roundedRect(x, y, w, h, 11, hover ? "#18373a" : "#102326", hover ? COLORS.cyan : "#66583d", 1.5);
      text(`0${number}`, x + 20, y + 22, 10, COLORS.brass, "left", 700, 1);
      text(title, x + 20, y + 50, 14, COLORS.cream, "left", 700, 0.6);
      text(detail, x + 20, y + 74, 8, COLORS.muted, "left", 600, 0.4);
      roundedRect(x + 20, y + 91, 135, 21, 5, hover ? "#1f6967" : "#243a38", null);
      text(tag, x + 87, y + 102, 8, hover ? "#d4fffa" : COLORS.cyan, "center", 700, 0.7);
      text("▶", x + w - 24, y + 27, 11, hover ? COLORS.cyan : COLORS.brass, "center", 700);
    }
    function overlay(title, subtitle, button, color) {
      ctx.fillStyle = "#03090bc9"; ctx.fillRect(0, 82, W, 568);
      roundedRect(330, 220, 440, 265, 16, "#0d2024f5", color, 2);
      ctx.save(); ctx.shadowColor = color; ctx.shadowBlur = 17;
      ctx.strokeStyle = color; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(550, 265, 23, 0, TAU); ctx.stroke();
      ctx.restore();
      text(title, 550, 317, 24, color, "center", 800, 2);
      text(subtitle, 550, 357, 11, COLORS.cream, "center", 500, 0.6);
      if (state === "levelComplete") {
        text(`${relays.length} / ${relays.length} RELAYS SYNCHRONIZED`, 550, 396, 10, COLORS.cyan, "center", 700, 1);
        text(button, 550, 442, 10, COLORS.brassLight, "center", 700, 1);
        if (levelNo === 1) text("THE NEXT SHAFT IS READY WHEN YOU ARE", 550, 462, 8, COLORS.muted, "center", 600, 1);
      } else {
        text(subtitle, 550, 389, 10, COLORS.muted, "center", 500, 0.4);
        text(button, 550, 442, 10, COLORS.brassLight, "center", 700, 1);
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
          overlay("GAME OVER", "A token slipped from the unguarded catwalk into the turbine pit.",
            "PRESS R / CLICK / SPACE TO RETRY THIS LEVEL", COLORS.red);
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
