import { RoomNetwork } from './network.js';
import { SoundEngine } from './audio.js';
import { getClientNormCoords, sizeCanvasToStage, traceHotspotPath, loadImageWithFallback, drawSceneBlueprint } from './assets.js';

const PROFILE_KEY = 'vsniper_student_profile_v1';

class PlayController {
  constructor() {
    this.sound = new SoundEngine();
    this.network = null;
    this.themes = [];
    this.currentTheme = null;
    this.sceneAsset = { img: null, loaded: false, src: null };

    const savedPid = (() => {
      try { return sessionStorage.getItem('vsniper_student_pid_v1'); } catch (e) { return null; }
    })();
    this.profile = {
      playerId: savedPid || `p_${Math.random().toString(36).slice(2, 10)}`,
      name: '',
      nim: '',
      team: 'red'
    };
    try { sessionStorage.setItem('vsniper_student_pid_v1', this.profile.playerId); } catch (e) {}

    this.phase = 'join';
    this.difficultyMode = 'university';
    this.pendingShot = null;
    this.finalSubmitted = false;
    this.reticle = null;
    this.pinAnim = null;
    this.pinParticles = [];
    this.pinSprites = {};
    this.highlightBox = null;
    this.revealFeedback = null;
    this.roundStartAt = 0;
    this.roundDuration = 18;
    this.timeLeft = 18;
    this.currentWord = '';
    this.lastTime = 0;
    this._roundToken = 0;
    this.allowLeave = false;

    this.stageBox = document.getElementById('play-stage-box');
    this.sceneImgEl = document.getElementById('play-scene-img');
    this.canvas = document.getElementById('play-canvas');
    this.ctx = this.canvas.getContext('2d');

    this.init();
  }

  async init() {
    const res = await fetch('data/themes.json');
    const data = await res.json();
    this.themes = data.themes;

    try {
      const draft = localStorage.getItem('vsniper_editor_draft_v1');
      if (draft) {
        const parsed = JSON.parse(draft);
        if (Array.isArray(parsed.themes)) this.themes = parsed.themes;
      }
    } catch (e) {}

    const params = new URLSearchParams(window.location.search);
    const roomParam = params.get('room');
    if (roomParam) document.getElementById('inp-room').value = roomParam.toUpperCase();

    try {
      const saved = JSON.parse(localStorage.getItem(PROFILE_KEY) || '{}');
      if (saved.name) document.getElementById('inp-name').value = saved.name;
      if (saved.nim) document.getElementById('inp-nim').value = saved.nim;
    } catch (e) {}

    const [pRed, pBlue] = await Promise.all([
      loadImageWithFallback('assets/sprites/pin-red'),
      loadImageWithFallback('assets/sprites/pin-blue')
    ]);
    this.pinSprites = { red: pRed, blue: pBlue };

    this.bindEvents();
    requestAnimationFrame((t) => this.loop(t));
  }

  bindEvents() {
    window.addEventListener('resize', () => sizeCanvasToStage(this.canvas, this.stageBox));

    document.getElementById('join-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      this.sound.unlock();
      const room = document.getElementById('inp-room').value.trim().toUpperCase();
      const name = document.getElementById('inp-name').value.trim();
      const nim = document.getElementById('inp-nim').value.trim();
      if (!room || !name || !nim) return;

      const submitBtn = e.target.querySelector('button[type="submit"]');
      if (submitBtn) submitBtn.disabled = true;

      this.profile.name = name;
      this.profile.nim = nim;
      try {
        localStorage.setItem(PROFILE_KEY, JSON.stringify({ name, nim }));
      } catch (err) {}

      try {
        await this.joinRoom(room);
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    });

    document.getElementById('btn-aim-speak').addEventListener('click', () => {
      const promptTxt = document.getElementById('aim-word').textContent || this.currentWord;
      const spoken = promptTxt.replace(/_{2,}/g, '').replace(/\s+([.,!?])/g, '$1').replace(/\s{2,}/g, ' ').trim();
      if (spoken) this.sound.speakWord(spoken);
    });

    document.getElementById('crit-opts').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-gopt]');
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      this.submitStep2Grammar(Number(btn.dataset.gopt));
    });

    this.stageBox.addEventListener('pointerdown', (e) => {
      if (this.phase !== 'aim' || this.pendingShot || this.finalSubmitted) return;
      const { x, y } = getClientNormCoords(e.clientX, e.clientY, this.stageBox);
      this.handleStep1Tap(x, y);
    });

    // Back-button & tab-close confirmation guard
    window.addEventListener('popstate', () => {
      if (this.allowLeave) return;
      if (this.phase === 'wait' || this.phase === 'aim' || this.phase === 'reveal') {
        try { window.history.pushState({ vsPlayGuard: true }, ''); } catch (e) {}
        document.getElementById('leave-modal').classList.add('open');
      } else {
        this.allowLeave = true;
        window.history.back();
      }
    });

    window.addEventListener('beforeunload', (e) => {
      if (!this.allowLeave && (this.phase === 'aim' || this.phase === 'reveal')) {
        e.preventDefault();
        e.returnValue = '';
      }
    });

    document.getElementById('btn-leave-stay').addEventListener('click', () => {
      document.getElementById('leave-modal').classList.remove('open');
    });

    document.getElementById('btn-leave-confirm').addEventListener('click', () => {
      this.allowLeave = true;
      document.getElementById('leave-modal').classList.remove('open');
      window.location.href = 'index.html';
    });

    document.getElementById('btn-wait-home').addEventListener('click', () => {
      this.allowLeave = true;
    });

    document.getElementById('btn-wait-rejoin').addEventListener('click', () => {
      if (this.network) this.network.disconnect();
      this.phase = 'join';
      document.getElementById('view-wait').style.display = 'none';
      document.getElementById('view-aim').style.display = 'none';
      document.getElementById('view-join').style.display = 'flex';
    });
  }

  async joinRoom(roomCode) {
    if (this.network) this.network.disconnect();
    this.network = new RoomNetwork(roomCode, 'player', this.profile);

    this.network.on('player_assigned', (msg) => {
      if (msg.playerId !== this.profile.playerId) return;
      this.profile.team = msg.team;
      const pill = document.getElementById('wait-team-pill');
      pill.textContent = `Team ${msg.team.toUpperCase()}`;
      pill.className = `team-pill ${msg.team}`;

      if (msg.phase === 'lobby' && this.phase !== 'join' && this.phase !== 'wait') {
        this.phase = 'wait';
        document.getElementById('crit-sheet').classList.remove('open');
        document.getElementById('lock-banner').className = 'lock-banner';
        document.getElementById('view-aim').style.display = 'none';
        document.getElementById('view-wait').style.display = 'flex';
        document.getElementById('wait-msg').textContent = 'Look at the projector screen. Waiting for lecturer to start...';
        document.getElementById('wait-actions').style.display = 'none';
      }
    });

    this.network.on('session_ended', () => {
      this.phase = 'ended';
      this.allowLeave = true;
      document.getElementById('crit-sheet').classList.remove('open');
      document.getElementById('lock-banner').className = 'lock-banner';
      document.getElementById('view-aim').style.display = 'none';
      document.getElementById('view-wait').style.display = 'flex';
      document.getElementById('wait-msg').textContent = 'Session complete! Look at the projector for final results.';
      document.getElementById('wait-actions').style.display = 'flex';
      document.getElementById('btn-wait-rejoin').style.display = 'none';
    });

    this.network.on('host_closed', () => {
      if (this.network) this.network.disconnect();
      this.phase = 'ended';
      this.allowLeave = true;
      document.getElementById('crit-sheet').classList.remove('open');
      document.getElementById('lock-banner').className = 'lock-banner';
      document.getElementById('view-aim').style.display = 'none';
      document.getElementById('view-wait').style.display = 'flex';
      document.getElementById('wait-msg').textContent = 'Dosen telah keluar dan menutup sesi ini.';
      document.getElementById('wait-actions').style.display = 'flex';
      document.getElementById('btn-wait-rejoin').style.display = 'inline-flex';
    });

    this.network.on('round_start', async (msg) => {
      if (msg.targetPlayerId && msg.targetPlayerId !== this.profile.playerId) return;
      const token = ++this._roundToken;
      this.phase = 'aim';
      this.difficultyMode = msg.difficultyMode || 'university';
      this.pendingShot = null;
      this.finalSubmitted = false;
      this.reticle = null;
      this.pinAnim = null;
      this.pinParticles = [];
      this.highlightBox = null;
      this.revealFeedback = null;
      this.roundDuration = msg.duration || 18;
      this.timeLeft = this.roundDuration;
      this.currentWord = msg.word || '';

      this.currentTheme = this.themes.find((t) => t.id === msg.themeId) || this.themes[0];
      this.sceneAsset = await loadImageWithFallback(msg.scene || this.currentTheme.scene);
      if (token !== this._roundToken || this.phase !== 'aim') return;

      this.roundStartAt = performance.now();
      if (this.sceneAsset.loaded) {
        this.sceneImgEl.src = this.sceneAsset.src;
        this.sceneImgEl.style.display = 'block';
      } else {
        this.sceneImgEl.style.display = 'none';
      }

      document.getElementById('view-wait').style.display = 'none';
      document.getElementById('view-aim').style.display = 'flex';
      document.getElementById('aim-word').textContent = msg.prompt || 'Tap the matching object!';
      document.getElementById('crit-sheet').classList.remove('open');
      document.getElementById('lock-banner').className = 'lock-banner';

      // Prepare Step 2 Grammar Crit card
      if (this.difficultyMode === 'university' && Array.isArray(msg.grammarOptions) && msg.grammarOptions.length >= 3) {
        document.getElementById('crit-topic').textContent = `GRAMMAR CRIT · ${msg.grammarTopic || 'B1-B2'}`;
        document.getElementById('crit-question').textContent = msg.grammarQuestion || '';
        const optsEl = document.getElementById('crit-opts');
        optsEl.innerHTML = msg.grammarOptions.map((opt, idx) => `
          <button type="button" class="crit-opt-btn" data-gopt="${idx}">${String.fromCharCode(65 + idx)}. ${opt}</button>
        `).join('');
      } else {
        document.getElementById('crit-opts').innerHTML = '';
      }

      sizeCanvasToStage(this.canvas, this.stageBox);
    });

    this.network.on('round_timeout_flush', () => {
      if (this.phase === 'aim' && this.pendingShot && !this.finalSubmitted) {
        this.submitFinalShot(null);
      }
    });

    this.network.on('round_reveal', (msg) => {
      this.phase = 'reveal';
      document.getElementById('crit-sheet').classList.remove('open');
      this.highlightBox = msg.hotspot;
      const mine = msg.results ? msg.results[this.profile.playerId] : null;
      const banner = document.getElementById('lock-banner');

      if (mine) {
        if (mine.tier === 'crit') {
          this.sound.playCritFanfare();
        } else if (mine.tier === 'hit') {
          this.sound.playHitBurst();
        } else if (mine.tier === 'assist') {
          this.sound.playJoin();
        } else {
          this.sound.playWrongBuzzer();
        }
        this.revealFeedback = {
          tier: mine.tier,
          earned: mine.earned,
          isVisualHit: mine.isVisualHit,
          isGrammarCorrect: mine.isGrammarCorrect,
          timer: 1.4
        };

        const iconOk = '<svg class="svg-icon" style="width:15px;height:15px;vertical-align:-2px;margin-right:4px;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
        const iconWarn = '<svg class="svg-icon" style="width:15px;height:15px;vertical-align:-2px;margin-right:4px;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>';
        const iconErr = '<svg class="svg-icon" style="width:15px;height:15px;vertical-align:-2px;margin-right:4px;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';

        const titleMap = {
          crit: `${iconOk}CRITICAL HIT! +${mine.earned} pts`,
          hit: `${iconWarn}VISUAL HIT! +${mine.earned} pts`,
          assist: `${iconOk}GRAMMAR ASSIST! +${mine.earned} pts`,
          miss: `${iconErr}MISSED! +0 pts`
        };
        banner.className = `lock-banner open ${mine.tier}`;

        const visTag = mine.isVisualHit
          ? `<span style="color:#059669;font-weight:800;">Visual: HIT</span>`
          : `<span style="color:#E11D48;font-weight:800;">Visual: MISS</span>`;

        let gramTag = '';
        let gramDetail = '';
        if (this.difficultyMode === 'university' && mine.correctGrammarOption) {
          if (mine.isGrammarCorrect) {
            gramTag = ` · <span style="color:#059669;font-weight:800;">Grammar: CORRECT ("${mine.correctGrammarOption}")</span>`;
          } else if (mine.selectedGrammarOption) {
            gramTag = ` · <span style="color:#E11D48;font-weight:800;">Grammar: WRONG</span>`;
            gramDetail = `<div style="font-size:12px;margin-top:3px;">You picked <strong>"${mine.selectedGrammarOption}"</strong> · Correct: <strong style="color:#059669;">"${mine.correctGrammarOption}"</strong></div>`;
          } else {
            gramTag = ` · <span style="color:#D97706;font-weight:800;">Grammar: SKIPPED</span>`;
            gramDetail = `<div style="font-size:12px;margin-top:3px;">Correct grammar: <strong style="color:#059669;">"${mine.correctGrammarOption}"</strong></div>`;
          }
        }

        banner.innerHTML = `
          <div><strong>${titleMap[mine.tier] || 'RESULT'}</strong> · ${mine.word} (${mine.indonesian})</div>
          <div style="font-size:12px;margin-top:3px;">${visTag}${gramTag}</div>
          ${gramDetail}
          <div style="font-weight:500;font-size:12px;margin-top:3px;opacity:0.9;">${mine.grammarExplanation || mine.sentence}</div>
        `;
      } else if (msg.hotspot) {
        banner.className = 'lock-banner open miss';
        banner.innerHTML = `<strong>TIME UP!</strong> ${msg.hotspot.word} = ${msg.hotspot.indonesian}`;
      }
      sizeCanvasToStage(this.canvas, this.stageBox);
    });

    this.network.on('host_ping', () => {
      this.network.send('join_request', this.profile);
    });

    await this.network.connect();
    this.network.send('join_request', this.profile);
    setTimeout(() => this.network.send('join_request', this.profile), 800);

    try { window.history.pushState({ vsPlayGuard: true }, ''); } catch (e) {}
    this.phase = 'wait';
    this.allowLeave = false;
    document.getElementById('view-join').style.display = 'none';
    document.getElementById('view-wait').style.display = 'flex';
    document.getElementById('wait-name').textContent = this.profile.name;
    document.getElementById('wait-msg').textContent = 'Look at the projector screen. Waiting for lecturer to start...';
    document.getElementById('wait-actions').style.display = 'none';
  }

  handleStep1Tap(x, y) {
    this.reticle = { x, y };
    this.pinAnim = { x, y, progress: 0, ripple: 0, landed: false };
    this.sound.playPinLand();
    this.pendingShot = {
      x,
      y,
      reactionMs: Math.round(performance.now() - this.roundStartAt)
    };

    if (this.difficultyMode === 'university' && document.getElementById('crit-opts').children.length > 0) {
      document.getElementById('crit-sheet').classList.add('open');
    } else {
      this.submitFinalShot(null);
    }
  }

  submitStep2Grammar(grammarIndex) {
    if (!this.pendingShot || this.finalSubmitted) return;
    this.sound.playClick();
    document.getElementById('crit-sheet').classList.remove('open');
    this.submitFinalShot(grammarIndex);
  }

  submitFinalShot(grammarIndex) {
    if (!this.pendingShot || this.finalSubmitted) return;
    this.finalSubmitted = true;

    this.network.send('shot', {
      playerId: this.profile.playerId,
      name: this.profile.name,
      nim: this.profile.nim,
      team: this.profile.team,
      x: this.pendingShot.x,
      y: this.pendingShot.y,
      grammarIndex,
      reactionMs: this.pendingShot.reactionMs
    });

    const banner = document.getElementById('lock-banner');
    banner.className = 'lock-banner open locked';
    banner.innerHTML = `
      <div>LOCKED IN! Look at the Projector</div>
      <div class="emote-row">
        <button type="button" class="emote-btn" data-em="hype" aria-label="Hype" title="Hype"><svg class="svg-icon" viewBox="0 0 24 24" fill="none" stroke="#D97706" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg></button>
        <button type="button" class="emote-btn" data-em="haha" aria-label="Haha" title="Haha"><svg class="svg-icon" viewBox="0 0 24 24" fill="none" stroke="#2563EB" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/></svg></button>
        <button type="button" class="emote-btn" data-em="whoa" aria-label="Whoa" title="Whoa"><svg class="svg-icon" viewBox="0 0 24 24" fill="none" stroke="#E11D48" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg></button>
        <button type="button" class="emote-btn" data-em="nice" aria-label="Nice" title="Nice"><svg class="svg-icon" viewBox="0 0 24 24" fill="none" stroke="#059669" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/></svg></button>
      </div>
    `;
    banner.querySelectorAll('[data-em]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.sound.playClick();
        this.network.send('emote', { kind: btn.dataset.em });
      });
    });
    sizeCanvasToStage(this.canvas, this.stageBox);
  }

  loop(now) {
    const dt = Math.min(0.05, (now - (this.lastTime || now)) / 1000);
    this.lastTime = now;

    if (this.phase === 'aim') {
      sizeCanvasToStage(this.canvas, this.stageBox);
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      document.getElementById('aim-timer-fill').style.width = `${(this.timeLeft / this.roundDuration) * 100}%`;
      if (this.timeLeft <= 0 && this.pendingShot && !this.finalSubmitted) {
        this.submitFinalShot(null);
      }
    }

    if (this.pinAnim) {
      if (!this.pinAnim.landed) {
        this.pinAnim.progress = Math.min(1, this.pinAnim.progress + dt * 5.2);
        if (this.pinAnim.progress >= 1) {
          this.pinAnim.landed = true;
          this.pinAnim.ripple = 1;
          for (let i = 0; i < 10; i++) {
            const ang = (Math.PI * 2 * i) / 10;
            this.pinParticles.push({
              x: this.pinAnim.x,
              y: this.pinAnim.y,
              vx: Math.cos(ang) * 0.18,
              vy: Math.sin(ang) * 0.28,
              life: 0.45,
              color: i % 2 === 0 ? '#D97706' : '#4F46E5'
            });
          }
        }
      } else if (this.pinAnim.ripple > 0) {
        this.pinAnim.ripple = Math.max(0, this.pinAnim.ripple - dt * 2.2);
      }
    }

    for (let i = this.pinParticles.length - 1; i >= 0; i--) {
      const p = this.pinParticles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
      if (p.life <= 0) this.pinParticles.splice(i, 1);
    }

    if (this.revealFeedback && this.revealFeedback.timer > 0) {
      this.revealFeedback.timer = Math.max(0, this.revealFeedback.timer - dt);
    }

    this.draw(now);
    requestAnimationFrame((t) => this.loop(t));
  }

  draw(now) {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.clearRect(0, 0, w, h);
    if (!this.currentTheme) return;

    if (!this.sceneAsset || !this.sceneAsset.loaded) {
      drawSceneBlueprint(ctx, w, h, this.currentTheme, false);
    }

    if (this.highlightBox && this.phase === 'reveal') {
      const hs = this.highlightBox;
      ctx.save();
      const visHit = this.revealFeedback?.isVisualHit;
      ctx.strokeStyle = visHit ? '#059669' : '#D97706';
      ctx.lineWidth = 4;
      if (traceHotspotPath(ctx, hs, w, h)) {
        ctx.stroke();
      } else {
        const cx = (hs.x + hs.w / 2) * w;
        const cy = (hs.y + hs.h / 2) * h;
        const bw = hs.w * w;
        const bh = hs.h * h;
        ctx.translate(cx, cy);
        ctx.rotate(((hs.rot || 0) * Math.PI) / 180);
        ctx.beginPath();
        ctx.roundRect(-bw / 2, -bh / 2, bw, bh, 8);
        ctx.stroke();
      }
      ctx.restore();
    }

    if (this.reticle) {
      const rx = this.reticle.x * w;
      const ry = this.reticle.y * h;

      if (this.phase === 'reveal' && this.revealFeedback) {
        const fb = this.revealFeedback;
        const ringColor = fb.tier === 'crit'
          ? '#F59E0B'
          : (fb.tier === 'hit' ? '#4F46E5' : (fb.tier === 'assist' ? '#059669' : '#E11D48'));
        ctx.save();
        ctx.strokeStyle = ringColor;
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.arc(rx, ry, 22 + Math.sin(now * 0.012) * 3, 0, Math.PI * 2);
        ctx.stroke();

        if (fb.tier === 'miss') {
          ctx.strokeStyle = '#E11D48';
          ctx.lineWidth = 3.5;
          ctx.beginPath();
          ctx.moveTo(rx - 10, ry - 10);
          ctx.lineTo(rx + 10, ry + 10);
          ctx.moveTo(rx + 10, ry - 10);
          ctx.lineTo(rx - 10, ry + 10);
          ctx.stroke();
        }

        const label = fb.tier === 'crit'
          ? `CRIT +${fb.earned}`
          : (fb.tier === 'hit' ? 'GRAMMAR WRONG' : (fb.tier === 'assist' ? 'GRAMMAR OK +50' : 'WRONG'));
        ctx.font = '700 12px "Space Grotesk", sans-serif';
        const tw = ctx.measureText(label).width + 16;
        const ly = Math.max(24, ry - 44);
        ctx.fillStyle = ringColor;
        ctx.beginPath();
        ctx.roundRect(rx - tw / 2, ly - 12, tw, 22, 6);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, rx, ly - 1);
        ctx.restore();
      }

      if (this.pinAnim && this.pinAnim.ripple > 0) {
        const rr = 14 + (1 - this.pinAnim.ripple) * 34;
        ctx.strokeStyle = `rgba(79, 70, 229, ${this.pinAnim.ripple})`;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(rx, ry, rr, 0, Math.PI * 2);
        ctx.stroke();
      }

      for (const p of this.pinParticles) {
        ctx.globalAlpha = Math.max(0, p.life * 2);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x * w, p.y * h, 4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      const prog = this.pinAnim ? this.pinAnim.progress : 1;
      const dropY = ry - 85 * (1 - prog);
      const spr = this.profile.team === 'blue' ? this.pinSprites.blue : this.pinSprites.red;
      if (spr && spr.loaded) {
        ctx.drawImage(spr.img, rx - 18, dropY - 36, 36, 36);
      } else {
        const pulse = 14 + Math.sin(now * 0.01) * 2;
        ctx.strokeStyle = '#4F46E5';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(rx, dropY, pulse, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = '#D97706';
        ctx.beginPath();
        ctx.arc(rx, dropY, 5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}

window.addEventListener('DOMContentLoaded', () => new PlayController());
