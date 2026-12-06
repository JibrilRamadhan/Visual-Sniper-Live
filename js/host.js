import { CONFIG } from './config.js';
import { RoomNetwork } from './network.js';
import { SoundEngine } from './audio.js';
import { sizeCanvasToStage, isPointInHotspot, traceHotspotPath, loadImageWithFallback, drawSceneBlueprint, drawBossFallback } from './assets.js';

class HostGame {
  constructor() {
    this.sound = new SoundEngine();
    this.roomCode = this.resolveRoomCode();
    this.network = null;

    this.themes = [];
    this.selectedTheme = null;
    this.sceneAsset = { img: null, loaded: false, src: null };
    this.sprites = {};

    this.difficultyMode = 'university'; // 'university' | 'classic'
    this.battleMode = 'boss';
    this.promptMode = 'word_voice';
    this.roundTimerSec = 18;
    this.totalRounds = CONFIG.DEFAULTS.ROUND_COUNT;

    this.players = new Map();
    this.phase = 'lobby';

    this.roundQueue = [];
    this.roundIndex = 0;
    this.botTimers = [];
    this.revealFlushTimer = null;
    this.currentTarget = null;
    this.timeLeft = 18;
    this.lastWholeSec = 18;
    this.submissions = new Map();

    this.bossMaxHp = 1500;
    this.bossHp = 1500;
    this.bossState = 'idle';
    this.bossHitTimer = 0;
    this.redScore = 0;
    this.blueScore = 0;
    this.grammarStats = new Map(); // topic -> { topic, correct, total }

    this.stageBox = document.getElementById('stage-box');
    this.sceneImgEl = document.getElementById('host-scene-img');
    this.canvas = document.getElementById('host-canvas');
    this.ctx = this.canvas.getContext('2d');
    this.pins = [];
    this.projectiles = [];
    this.particles = [];
    this.floatingTexts = [];
    this.floatingEmotes = [];
    this.shakeTimer = 0;
    this.lastTime = 0;

    this.init();
  }

  generateRoomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
    return code;
  }

  resolveRoomCode() {
    const params = new URLSearchParams(window.location.search);
    const urlRoom = params.get('room');
    let code = urlRoom ? urlRoom.trim().toUpperCase() : '';
    if (!code) {
      try { code = sessionStorage.getItem('vsniper_host_room_v1') || ''; } catch (e) {}
    }
    if (!code) code = this.generateRoomCode();
    try {
      sessionStorage.setItem('vsniper_host_room_v1', code);
      const u = new URL(window.location.href);
      u.searchParams.set('room', code);
      window.history.replaceState({ vsHostGuard: true }, '', u.toString());
    } catch (e) {}
    return code;
  }

  async init() {
    const res = await fetch('data/themes.json');
    const data = await res.json();
    this.themes = data.themes;

    // Merge localStorage editor coordinates while preserving B1-B2 grammar fields from themes.json
    try {
      const draft = localStorage.getItem('vsniper_editor_draft_v1');
      if (draft) {
        const parsed = JSON.parse(draft);
        if (Array.isArray(parsed.themes)) {
          const jsonLookup = new Map();
          this.themes.forEach((t) => t.hotspots.forEach((hs) => jsonLookup.set(`${t.id}:${hs.id}`, hs)));
          parsed.themes.forEach((t) => {
            t.hotspots = t.hotspots.map((hs) => {
              const base = jsonLookup.get(`${t.id}:${hs.id}`) || {};
              return { ...base, ...hs };
            });
          });
          this.themes = parsed.themes;
        }
      }
    } catch (e) {}

    this.selectedTheme = this.themes[0];

    const selTheme = document.getElementById('sel-theme');
    selTheme.innerHTML = this.themes.map((t, i) => `<option value="${i}">${t.name} (${t.hotspots.length} items)</option>`).join('');
    selTheme.addEventListener('change', () => {
      this.selectedTheme = this.themes[Number(selTheme.value)];
    });

    const [bIdle, bHit, bDef, bSmug, bAngry, pRed, pBlue] = await Promise.all([
      loadImageWithFallback('assets/sprites/boss_idle'),
      loadImageWithFallback('assets/sprites/boss_hit'),
      loadImageWithFallback('assets/sprites/boss_defeated'),
      loadImageWithFallback('assets/sprites/boss_smug'),
      loadImageWithFallback('assets/sprites/boss_angry'),
      loadImageWithFallback('assets/sprites/pin-red'),
      loadImageWithFallback('assets/sprites/pin-blue')
    ]);
    this.sprites = { bossIdle: bIdle, bossHit: bHit, bossDefeated: bDef, bossSmug: bSmug, bossAngry: bAngry, pinRed: pRed, pinBlue: pBlue };

    this.setupLobbyUI();
    await this.setupNetwork();
    this.bindEvents();
    requestAnimationFrame((t) => this.loop(t));
  }

  setupLobbyUI() {
    document.getElementById('lobby-room-code').textContent = this.roomCode;
    const joinUrl = new URL(`play.html?room=${this.roomCode}`, window.location.href).href;
    document.getElementById('join-url-label').textContent = `play.html?room=${this.roomCode}`;

    const qrBox = document.getElementById('qr-box');
    qrBox.innerHTML = '';
    if (window.QRCode) {
      new window.QRCode(qrBox, { text: joinUrl, width: 114, height: 114, colorDark: '#0F172A', colorLight: '#FFFFFF' });
    }
  }

  async setupNetwork() {
    this.network = new RoomNetwork(this.roomCode, 'host');
    document.getElementById('sync-badge').textContent =
      this.network.mode === 'supabase' ? 'SUPABASE REALTIME' : 'LOCAL BROADCAST';

    this.network.onPresence((roster) => {
      roster.forEach((p) => {
        if (!this.players.has(p.playerId)) this.registerPlayer(p);
      });
      this.renderRoster();
    });

    this.network.on('join_request', (p) => {
      this.registerPlayer(p);
      this.renderRoster();
      const player = this.players.get(p.playerId);
      this.network.send('player_assigned', {
        playerId: p.playerId,
        team: player.team,
        phase: this.phase
      });
      if (this.phase === 'round' && this.currentTarget && !this.submissions.has(p.playerId)) {
        this.network.send('round_start', this.buildRoundPayload(Math.max(1, Math.ceil(this.timeLeft)), p.playerId));
      }
    });

    this.network.on('shot', (shot) => {
      if (this.phase !== 'round' && this.phase !== 'flushing') return;
      if (this.submissions.has(shot.playerId)) return;
      this.submissions.set(shot.playerId, shot);
      this.updateLockedCounter();
      if (this.submissions.size >= this.players.size && this.players.size > 0) {
        if (this.phase === 'flushing') {
          if (this.revealFlushTimer) {
            clearTimeout(this.revealFlushTimer);
            this.revealFlushTimer = null;
          }
          this.finalizeReveal();
        } else {
          this.triggerReveal();
        }
      }
    });

    this.network.on('emote', (msg) => {
      if (!msg || (!msg.kind && !msg.emoji)) return;
      const map = {
        hype: { label: 'HYPE!', color: '#D97706' },
        haha: { label: 'HAHA!', color: '#2563EB' },
        whoa: { label: 'WHOA!', color: '#E11D48' },
        nice: { label: 'NICE!', color: '#059669' }
      };
      const item = map[msg.kind] || { label: msg.emoji || 'NICE!', color: '#4F46E5' };
      this.floatingEmotes.push({
        label: item.label,
        color: item.color,
        x: 0.15 + Math.random() * 0.7,
        y: 0.90,
        life: 1.8
      });
    });

    await this.network.connect();
    this.network.send('host_ping', {});
    setTimeout(() => this.network.send('host_ping', {}), 800);
  }

  registerPlayer(p) {
    if (this.players.has(p.playerId)) return;
    const redCount = Array.from(this.players.values()).filter((x) => x.team === 'red').length;
    const blueCount = Array.from(this.players.values()).filter((x) => x.team === 'blue').length;
    const team = redCount <= blueCount ? 'red' : 'blue';

    this.players.set(p.playerId, {
      playerId: p.playerId,
      name: p.name || 'Student',
      nim: p.nim || '-',
      team,
      score: 0,
      visualHits: 0,
      grammarCrits: 0,
      grammarCorrect: 0,
      attempts: 0,
      isBot: Boolean(p.isBot)
    });
    this.sound.playJoin();
  }

  renderRoster() {
    const grid = document.getElementById('roster-grid');
    const list = Array.from(this.players.values());
    document.getElementById('player-count').textContent = String(list.length);

    if (list.length === 0) {
      grid.innerHTML = `<div style="color:var(--muted);font-size:13px;">Waiting for students to join or add 5 demo bots to test solo...</div>`;
      return;
    }

    const duel = document.getElementById('sel-battle').value === 'duel';
    grid.innerHTML = list.map((p) => {
      const cls = duel ? `team-${p.team}` : '';
      const tag = duel ? ` (${p.team.toUpperCase()})` : '';
      return `<div class="player-chip ${cls}">${p.name}${tag}</div>`;
    }).join('');
  }

  bindEvents() {
    window.addEventListener('resize', () => sizeCanvasToStage(this.canvas, this.stageBox));
    document.getElementById('sel-battle').addEventListener('change', () => this.renderRoster());

    const ICON_SFX_ON = '<svg class="svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>';
    const ICON_MUTED = '<svg class="svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>';
    const ICON_BGM_ON = '<svg class="svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>';

    const syncSfx = () => {
      const muted = !this.sound.sfxMuted;
      this.sound.setSfxMuted(muted);
      const html = muted ? ICON_MUTED : ICON_SFX_ON;
      document.getElementById('btn-sfx').innerHTML = html;
      document.getElementById('btn-lobby-sfx').innerHTML = html;
    };
    const syncBgm = () => {
      const muted = !this.sound.bgmMuted;
      this.sound.setBgmMuted(muted);
      const html = muted ? ICON_MUTED : ICON_BGM_ON;
      document.getElementById('btn-bgm').innerHTML = html;
      document.getElementById('btn-lobby-bgm').innerHTML = html;
    };

    document.getElementById('btn-sfx').addEventListener('click', syncSfx);
    document.getElementById('btn-lobby-sfx').addEventListener('click', syncSfx);
    document.getElementById('btn-bgm').addEventListener('click', syncBgm);
    document.getElementById('btn-lobby-bgm').addEventListener('click', syncBgm);

    document.getElementById('btn-add-bots').addEventListener('click', () => {
      this.sound.unlock();
      ['Alya', 'Bima', 'Citra', 'Dimas', 'Eka'].forEach((n, idx) => {
        const id = `bot_${Date.now()}_${idx}`;
        this.registerPlayer({ playerId: id, name: `${n} (Bot)`, nim: `260810${100 + idx}`, isBot: true });
      });
      this.renderRoster();
    });

    document.getElementById('btn-start-game').addEventListener('click', () => this.startGame());
    document.getElementById('btn-force-reveal').addEventListener('click', () => {
      if (this.phase === 'round') this.triggerReveal();
    });
    document.getElementById('btn-replay-voice').addEventListener('click', () => {
      this.speakCurrentPrompt();
    });
    document.getElementById('btn-learn-speak').addEventListener('click', () => {
      if (this.currentTarget) this.sound.speakWord(this.currentTarget.word);
    });
    document.getElementById('btn-next-round').addEventListener('click', () => {
      if (this.phase === 'reveal') this.advanceRound();
    });

    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space' && this.phase === 'reveal') {
        e.preventDefault();
        this.advanceRound();
      }
    });

    document.getElementById('btn-export-csv').addEventListener('click', () => this.exportCSV());
    document.getElementById('btn-new-session').addEventListener('click', () => window.location.reload());

    document.getElementById('btn-new-room').addEventListener('click', async () => {
      try { await this.network?.send('host_closed', {}); } catch (e) {}
      const fresh = this.generateRoomCode();
      try {
        sessionStorage.setItem('vsniper_host_room_v1', fresh);
        const u = new URL(window.location.href);
        u.searchParams.set('room', fresh);
        setTimeout(() => { window.location.href = u.toString(); }, 100);
      } catch (e) {
        window.location.reload();
      }
    });

    // Back-button & tab-close confirmation guard
    let allowLeave = false;
    let pendingNavHref = null;
    try { window.history.pushState({ vsHostGuard: true }, ''); } catch (e) {}

    window.addEventListener('popstate', () => {
      if (allowLeave) return;
      if (this.players.size > 0 || this.phase !== 'lobby') {
        try { window.history.pushState({ vsHostGuard: true }, ''); } catch (e) {}
        pendingNavHref = 'index.html';
        document.getElementById('leave-modal').classList.add('open');
      } else {
        allowLeave = true;
        window.history.back();
      }
    });

    window.addEventListener('beforeunload', (e) => {
      if (!allowLeave && (this.phase === 'round' || this.phase === 'reveal')) {
        e.preventDefault();
        e.returnValue = '';
      }
    });

    window.addEventListener('pagehide', () => {
      if (allowLeave) return;
      try { this.network?.send('host_closed', {}); } catch (e) {}
    });

    document.querySelectorAll('a[href="index.html"]').forEach((a) => {
      a.addEventListener('click', (e) => {
        if (this.players.size > 0 || this.phase !== 'lobby') {
          e.preventDefault();
          pendingNavHref = 'index.html';
          document.getElementById('leave-modal').classList.add('open');
        }
      });
    });

    document.getElementById('btn-leave-stay').addEventListener('click', () => {
      pendingNavHref = null;
      document.getElementById('leave-modal').classList.remove('open');
    });

    document.getElementById('btn-leave-confirm').addEventListener('click', async () => {
      allowLeave = true;
      document.getElementById('leave-modal').classList.remove('open');
      try { await this.network?.send('host_closed', {}); } catch (e) {}
      setTimeout(() => {
        window.location.href = pendingNavHref || 'index.html';
      }, 120);
    });

    document.getElementById('boss-float-badge').addEventListener('click', () => {
      if (this.bossHp <= 0) return;
      this.sound.playJoin();
      const quips = ['Focus on the tense!', 'Precision beats speed!', 'Watch the context!'];
      this.setBossTaunt(quips[Math.floor(Math.random() * quips.length)]);
      this.triggerBossRecoil();
    });
  }

  speakCurrentPrompt() {
    if (!this.currentTarget) return;
    if (this.difficultyMode === 'university' && this.currentTarget.contextPrompt) {
      const spoken = this.currentTarget.contextPrompt
        .replace(/_{2,}/g, '')
        .replace(/\s+([.,!?])/g, '$1')
        .replace(/\s{2,}/g, ' ')
        .trim();
      this.sound.speakWord(spoken);
    } else {
      this.sound.speakWord(this.currentTarget.word);
    }
  }

  setBossTaunt(text) {
    const el = document.getElementById('boss-taunt');
    if (el) el.textContent = text;
  }

  triggerBossRecoil() {
    const badge = document.getElementById('boss-float-badge');
    if (!badge) return;
    badge.classList.remove('is-hit');
    void badge.offsetWidth;
    badge.classList.add('is-hit');
  }

  async startGame() {
    this.sound.unlock();
    this.difficultyMode = document.getElementById('sel-difficulty').value;
    this.battleMode = document.getElementById('sel-battle').value;
    this.promptMode = document.getElementById('sel-prompt').value;
    this.roundTimerSec = Number(document.getElementById('sel-timer').value);
    this.totalRounds = Number(document.getElementById('sel-rounds').value);

    this.sceneAsset = await loadImageWithFallback(this.selectedTheme.scene);
    if (this.sceneAsset.loaded) {
      this.sceneImgEl.src = this.sceneAsset.src;
      this.sceneImgEl.style.display = 'block';
    } else {
      this.sceneImgEl.style.display = 'none';
    }

    const pool = [...this.selectedTheme.hotspots].sort(() => Math.random() - 0.5);
    if (!pool.length) return;
    this.roundQueue = [];
    for (let i = 0; i < this.totalRounds; i++) {
      this.roundQueue.push(pool[i % pool.length]);
    }
    this.roundIndex = 0;
    this.bossHp = this.bossMaxHp;
    this.bossState = 'idle';
    this.redScore = 0;
    this.blueScore = 0;
    this.grammarStats.clear();
    this.players.forEach((p) => {
      p.score = 0;
      p.visualHits = 0;
      p.grammarCrits = 0;
      p.grammarCorrect = 0;
      p.attempts = 0;
    });

    document.getElementById('mode-pill').textContent = this.difficultyMode === 'university' ? 'UNI' : 'CLS';
    document.getElementById('lobby-topbar').style.display = 'none';
    document.getElementById('view-lobby').style.display = 'none';
    document.getElementById('view-summary').style.display = 'none';
    document.getElementById('view-stage').style.display = 'flex';
    sizeCanvasToStage(this.canvas, this.stageBox);

    this.startRound();
  }

  clearBotTimers() {
    this.botTimers.forEach((id) => clearTimeout(id));
    this.botTimers = [];
  }

  buildRoundPayload(durationOverride = null, targetPlayerId = null) {
    let playerPrompt = this.currentTarget.word;
    if (this.difficultyMode === 'university') {
      playerPrompt = this.promptMode === 'listening'
        ? 'Listen to the projector & tap the object!'
        : (this.currentTarget.contextPrompt || 'Locate the ________ in the scene.');
    } else if (this.promptMode === 'listening') {
      playerPrompt = 'Listen to the projector!';
    }
    const fallbackItem = this.selectedTheme.hotspots.find((h) => Array.isArray(h.grammarOptions) && h.grammarOptions.length >= 3) || {};
    return {
      targetPlayerId,
      roundIndex: this.roundIndex,
      difficultyMode: this.difficultyMode,
      themeId: this.selectedTheme.id,
      scene: this.selectedTheme.scene,
      prompt: playerPrompt,
      word: this.promptMode === 'listening' ? '' : this.currentTarget.word,
      grammarTopic: this.currentTarget.grammarTopic || fallbackItem.grammarTopic || 'Grammar',
      grammarQuestion: this.currentTarget.grammarQuestion || fallbackItem.grammarQuestion || '',
      grammarOptions: (Array.isArray(this.currentTarget.grammarOptions) && this.currentTarget.grammarOptions.length >= 3)
        ? this.currentTarget.grammarOptions
        : (fallbackItem.grammarOptions || []),
      duration: durationOverride ?? this.roundTimerSec
    };
  }

  startRound() {
    this.clearBotTimers();
    if (this.revealFlushTimer) {
      clearTimeout(this.revealFlushTimer);
      this.revealFlushTimer = null;
    }
    this.phase = 'round';
    this.currentTarget = this.roundQueue[this.roundIndex];
    this.timeLeft = this.roundTimerSec;
    this.lastWholeSec = this.roundTimerSec;
    this.submissions.clear();
    this.pins = [];
    this.projectiles = [];
    document.getElementById('learn-toast').classList.remove('open');

    document.getElementById('round-counter').textContent = `R ${this.roundIndex + 1}/${this.totalRounds}`;
    this.updateLockedCounter();
    this.renderBattleBar();

    const topicBadge = document.getElementById('grammar-topic-badge');
    const promptEl = document.getElementById('prompt-word');

    if (this.difficultyMode === 'university') {
      topicBadge.style.display = 'inline-block';
      topicBadge.textContent = (this.currentTarget.grammarTopic || 'GRAMMAR').toUpperCase();
      if (this.promptMode === 'listening') {
        promptEl.textContent = 'Listen carefully to the context sentence...';
      } else {
        const ctx = this.currentTarget.contextPrompt || `Locate the ________ in the scene.`;
        promptEl.innerHTML = ctx.replace(/_{2,}/g, '<span class="blank-hl">________</span>');
      }
    } else {
      topicBadge.style.display = 'inline-block';
      topicBadge.textContent = 'VOCAB';
      if (this.promptMode === 'listening') {
        promptEl.textContent = 'Listen carefully (Audio Only)';
      } else {
        promptEl.textContent = this.currentTarget.word.toUpperCase();
      }
    }

    this.sound.playRoundStart();
    const lowHp = this.bossHp <= this.bossMaxHp * 0.35;
    this.bossState = lowHp ? 'angry' : 'idle';
    this.setBossTaunt(lowHp ? 'Final stand!' : 'Eyes sharp!');
    const badge = document.getElementById('boss-float-badge');
    if (badge) {
      badge.classList.remove('is-urgent', 'is-hit', 'is-defeated');
      badge.classList.add('bobbing');
    }

    const roundIdx = this.roundIndex;
    setTimeout(() => {
      if (this.phase === 'round' && this.roundIndex === roundIdx) this.speakCurrentPrompt();
    }, 220);

    this.network.send('round_start', this.buildRoundPayload());

    this.scheduleBotShots();
  }

  scheduleBotShots() {
    const t = this.currentTarget;
    const roundIdx = this.roundIndex;
    this.players.forEach((p) => {
      if (!p.isBot) return;
      const delay = 1400 + Math.random() * Math.min(5200, this.roundTimerSec * 450);
      const timerId = setTimeout(() => {
        if (this.phase !== 'round' || roundIdx !== this.roundIndex || this.submissions.has(p.playerId)) return;
        const accurate = Math.random() < 0.70;
        const x = accurate ? t.x + Math.random() * t.w : Math.random() * 0.9 + 0.05;
        const y = accurate ? t.y + Math.random() * t.h : Math.random() * 0.8 + 0.1;

        let grammarIndex = null;
        if (this.difficultyMode === 'university' && Array.isArray(t.grammarOptions)) {
          const gAcc = Math.random() < 0.65;
          if (gAcc) grammarIndex = t.grammarAnswerIndex;
          else {
            const wrongOpts = [0, 1, 2].filter((i) => i !== t.grammarAnswerIndex);
            grammarIndex = wrongOpts[Math.floor(Math.random() * wrongOpts.length)];
          }
        }

        this.submissions.set(p.playerId, {
          playerId: p.playerId,
          name: p.name,
          nim: p.nim,
          team: p.team,
          x,
          y,
          grammarIndex,
          reactionMs: Math.round(delay)
        });
        this.updateLockedCounter();
        if (this.submissions.size >= this.players.size) {
          this.triggerReveal();
        }
      }, delay);
      this.botTimers.push(timerId);
    });
  }

  updateLockedCounter() {
    document.getElementById('locked-count-val').textContent = `${this.submissions.size}/${this.players.size}`;
  }

  triggerReveal() {
    if (this.phase !== 'round') return;
    this.clearBotTimers();

    // Notify phones to flush any pending Step 1 visual tap and give a short grace window if any player hasn't submitted yet
    this.network.send('round_timeout_flush', {});
    const hasPendingPlayers = this.players.size > 0 && this.submissions.size < this.players.size;
    if (hasPendingPlayers) {
      this.phase = 'flushing';
      this.revealFlushTimer = setTimeout(() => {
        this.revealFlushTimer = null;
        this.finalizeReveal();
      }, 350);
    } else {
      this.finalizeReveal();
    }
  }

  finalizeReveal() {
    if (this.phase !== 'round' && this.phase !== 'flushing') return;
    this.phase = 'reveal';

    const hs = this.currentTarget;
    const topic = hs.grammarTopic || 'Vocabulary';
    if (!this.grammarStats.has(topic)) {
      this.grammarStats.set(topic, { topic, correct: 0, total: 0 });
    }
    const gStat = this.grammarStats.get(topic);

    const shots = Array.from(this.submissions.values());
    let visualHitCount = 0;
    let grammarHitCount = 0;
    const resultsForPlayers = {};

    shots.forEach((shot, idx) => {
      const p = this.players.get(shot.playerId);
      const isVisualHit = isPointInHotspot(shot.x, shot.y, hs, CONFIG.DEFAULTS.HITBOX_PADDING);
      const isGrammarCorrect =
        this.difficultyMode === 'university' &&
        typeof shot.grammarIndex === 'number' &&
        shot.grammarIndex === hs.grammarAnswerIndex;

      if (isVisualHit) visualHitCount++;
      if (this.difficultyMode === 'university') {
        gStat.total++;
        if (isGrammarCorrect) {
          gStat.correct++;
          grammarHitCount++;
        }
      }

      const speedBonus = Math.round(
        Math.max(0, 1 - (shot.reactionMs || 5000) / (this.roundTimerSec * 1000)) * 40
      );

      let tier = 'miss';
      let earned = 0;
      if (this.difficultyMode === 'university') {
        if (isVisualHit && isGrammarCorrect) {
          tier = 'crit';
          earned = 250 + speedBonus;
        } else if (isVisualHit) {
          tier = 'hit';
          earned = 100 + speedBonus;
        } else if (isGrammarCorrect) {
          tier = 'assist';
          earned = 50;
        }
      } else {
        if (isVisualHit) {
          tier = 'hit';
          earned = 100 + speedBonus;
        }
      }

      if (p) {
        p.score += earned;
        p.attempts += 1;
        if (isVisualHit) p.visualHits += 1;
        if (tier === 'crit') p.grammarCrits += 1;
        if (isGrammarCorrect) p.grammarCorrect += 1;
        if (earned > 0) {
          if (p.team === 'red') this.redScore += earned;
          else this.blueScore += earned;
        }
      }

      resultsForPlayers[shot.playerId] = {
        tier,
        earned,
        isVisualHit,
        isGrammarCorrect,
        selectedGrammarOption: (typeof shot.grammarIndex === 'number' && Array.isArray(hs.grammarOptions))
          ? hs.grammarOptions[shot.grammarIndex]
          : null,
        correctGrammarOption: (typeof hs.grammarAnswerIndex === 'number' && Array.isArray(hs.grammarOptions))
          ? hs.grammarOptions[hs.grammarAnswerIndex]
          : null,
        word: hs.word,
        indonesian: hs.indonesian,
        sentence: hs.sentence,
        grammarTopic: hs.grammarTopic,
        grammarExplanation: hs.grammarExplanation
      };

      this.pins.push({
        xNorm: shot.x,
        yNorm: shot.y,
        team: shot.team || 'red',
        tier,
        delay: idx * 0.04,
        progress: 0,
        landed: false,
        bounceVelY: 0,
        bounceOffsetY: 0,
        tilt: 0
      });
    });

    this.network.send('round_reveal', {
      hotspot: hs,
      results: resultsForPlayers
    });

    const vAcc = shots.length ? Math.round((visualHitCount / shots.length) * 100) : 0;
    const gAcc = shots.length ? Math.round((grammarHitCount / shots.length) * 100) : 0;

    document.getElementById('learn-word').textContent = hs.word;
    document.getElementById('learn-id').textContent = hs.indonesian;
    document.getElementById('learn-grammar-pill').textContent = hs.grammarTopic || 'Vocabulary';
    document.getElementById('learn-sent').innerHTML = hs.sentence;
    const correctOpt = (typeof hs.grammarAnswerIndex === 'number' && Array.isArray(hs.grammarOptions))
      ? hs.grammarOptions[hs.grammarAnswerIndex]
      : null;
    document.getElementById('learn-grammar-exp').textContent =
      (this.difficultyMode === 'university' && correctOpt)
        ? `Correct Answer: "${correctOpt}" — ${hs.grammarExplanation || ''}`
        : (hs.grammarExplanation || '');
    document.getElementById('learn-metrics').textContent =
      this.difficultyMode === 'university'
        ? `Visual Accuracy: ${vAcc}%  |  Grammar Accuracy: ${gAcc}%`
        : `Visual Accuracy: ${vAcc}%`;
    document.getElementById('learn-toast').classList.add('open');

    const badge = document.getElementById('boss-float-badge');
    if (badge) badge.classList.remove('is-urgent');
    if (visualHitCount === 0 && grammarHitCount === 0) {
      this.bossState = 'smug';
      this.setBossTaunt('Missed completely!');
    }
  }

  advanceRound() {
    if (this.projectiles.length > 0 && this.battleMode === 'boss') {
      this.projectiles.forEach((pr) => {
        this.bossHp = Math.max(0, this.bossHp - pr.dmg);
      });
      this.projectiles = [];
      this.renderBattleBar();
    }
    this.roundIndex++;
    if (this.roundIndex >= this.totalRounds || (this.battleMode === 'boss' && this.bossHp <= 0)) {
      this.showSummary();
    } else {
      this.startRound();
    }
  }

  renderBattleBar() {
    const bossBadge = document.getElementById('boss-float-badge');
    const tugBadge = document.getElementById('tug-float-badge');

    if (this.battleMode === 'boss') {
      bossBadge.style.display = 'flex';
      tugBadge.style.display = 'none';
      const pct = Math.max(0, (this.bossHp / this.bossMaxHp) * 100);
      document.getElementById('boss-hp-text').textContent = `${this.bossHp}`;
      document.getElementById('boss-hp-fill').style.width = `${pct}%`;
    } else {
      bossBadge.style.display = 'none';
      tugBadge.style.display = 'block';
      const total = Math.max(1, this.redScore + this.blueScore);
      const redPct = Math.round((this.redScore / total) * 100);
      document.getElementById('tug-red-txt').textContent = `RED ${this.redScore}`;
      document.getElementById('tug-blue-txt').textContent = `${this.blueScore} BLUE`;
      document.getElementById('tug-red-fill').style.width = `${redPct}%`;
    }
  }

  showSummary() {
    this.clearBotTimers();
    this.phase = 'summary';
    this.sound.playVictory();
    this.network.send('session_ended', {
      bossDefeated: this.battleMode === 'boss' && this.bossHp <= 0
    });
    document.getElementById('view-stage').style.display = 'none';
    document.getElementById('lobby-topbar').style.display = 'flex';
    document.getElementById('view-summary').style.display = 'flex';

    const sorted = Array.from(this.players.values()).sort((a, b) => b.score - a.score);
    const top3 = sorted.slice(0, 3);

    document.getElementById('summary-title').textContent =
      this.battleMode === 'boss' && this.bossHp <= 0 ? 'Boss Defeated — Victory!' : 'Session Complete';
    document.getElementById('summary-sub').textContent =
      `${this.selectedTheme.name} · ${this.players.size} Players · ${this.roundIndex} Rounds`;

    document.getElementById('podium-grid').innerHTML = top3.map((p, idx) => {
      const vAcc = p.attempts ? Math.round((p.visualHits / p.attempts) * 100) : 0;
      const gAcc = p.attempts ? Math.round((p.grammarCorrect / p.attempts) * 100) : 0;
      return `
        <div class="podium-card ${idx === 0 ? 'first' : ''}">
          <div class="mono" style="font-size:12px;font-weight:700;color:var(--indigo);">#${idx + 1} SNIPER</div>
          <div style="font-family:'Space Grotesk',sans-serif;font-size:20px;font-weight:700;margin:6px 0 4px;">${p.name}</div>
          <div class="mono" style="font-size:16px;font-weight:700;">${p.score} pts</div>
          <div class="mono" style="font-size:11.5px;color:var(--muted);margin-top:4px;">Visual ${vAcc}% · Grammar ${gAcc}%</div>
        </div>
      `;
    }).join('');

    const weakest = Array.from(this.grammarStats.values())
      .map((s) => ({ ...s, acc: s.total ? Math.round((s.correct / s.total) * 100) : 0 }))
      .sort((a, b) => a.acc - b.acc)
      .slice(0, 3);

    document.getElementById('analytics-list').innerHTML = weakest.map((g) => `
      <div class="podium-card" style="text-align:left;">
        <div style="font-family:'Space Grotesk',sans-serif;font-size:16px;font-weight:700;">${g.topic}</div>
        <div class="mono" style="font-size:13px;color:var(--crimson);margin-top:6px;font-weight:700;">Grammar Accuracy: ${g.acc}% (${g.correct}/${g.total})</div>
      </div>
    `).join('');
  }

  exportCSV() {
    const rows = [['Name', 'NIM', 'Team', 'Total Score', 'Visual Hits', 'Grammar Crits', 'Visual Accuracy %', 'Grammar Accuracy %']];
    Array.from(this.players.values())
      .sort((a, b) => b.score - a.score)
      .forEach((p) => {
        const vAcc = p.attempts ? Math.round((p.visualHits / p.attempts) * 100) : 0;
        const gAcc = p.attempts ? Math.round((p.grammarCorrect / p.attempts) * 100) : 0;
        rows.push([p.name, p.nim, p.team, p.score, p.visualHits, p.grammarCrits, `${vAcc}%`, `${gAcc}%`]);
      });

    const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `visual-sniper-${this.roomCode}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  loop(now) {
    const dt = Math.min(0.05, (now - (this.lastTime || now)) / 1000);
    this.lastTime = now;

    if (this.phase === 'round') {
      sizeCanvasToStage(this.canvas, this.stageBox);
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      const sec = Math.ceil(this.timeLeft);
      if (sec !== this.lastWholeSec && sec > 0) {
        this.lastWholeSec = sec;
        this.sound.playTick(sec <= 3);
        if (sec === 3) {
          this.setBossTaunt('3... 2... 1!');
          document.getElementById('boss-float-badge')?.classList.add('is-urgent');
        }
      }
      document.getElementById('timer-sec').textContent = `${sec}s`;
      document.getElementById('timer-fill').style.width = `${(this.timeLeft / this.roundTimerSec) * 100}%`;
      if (this.timeLeft <= 0) {
        this.triggerReveal();
      }
    }

    if (this.shakeTimer > 0) this.shakeTimer -= dt;
    if (this.bossHitTimer > 0) {
      this.bossHitTimer -= dt;
      if (this.bossHitTimer <= 0 && this.bossHp > 0) {
        this.bossState = this.bossHp <= this.bossMaxHp * 0.35 ? 'angry' : 'idle';
      }
    }

    this.updateAnimations(dt);
    this.drawStage(now);
    this.drawBossMini(now);

    requestAnimationFrame((t) => this.loop(t));
  }

  updateAnimations(dt) {
    const w = this.canvas.width;
    const h = this.canvas.height;

    for (const pin of this.pins) {
      if (pin.delay > 0) {
        pin.delay -= dt;
        continue;
      }
      if (!pin.landed) {
        pin.progress = Math.min(1, pin.progress + dt * 4.5);
        if (pin.progress >= 1) {
          pin.landed = true;
          this.sound.playPinLand();
          const px = pin.xNorm * w;
          const py = pin.yNorm * h;

          if (pin.tier === 'crit' || pin.tier === 'hit') {
            const isCrit = pin.tier === 'crit';
            if (isCrit) this.sound.playCritFanfare();
            else this.sound.playHitBurst();

            for (let i = 0; i < (isCrit ? 12 : 7); i++) {
              const ang = (Math.PI * 2 * i) / (isCrit ? 12 : 7);
              this.particles.push({
                x: px, y: py,
                vx: Math.cos(ang) * (isCrit ? 130 : 90),
                vy: Math.sin(ang) * (isCrit ? 130 : 90),
                life: 0.55,
                color: isCrit ? '#F59E0B' : '#4F46E5'
              });
            }
            if (this.battleMode === 'boss') {
              this.projectiles.push({
                x: px, y: py,
                tx: w - 90, ty: 78,
                progress: 0,
                dmg: isCrit ? 250 : 100,
                isCrit,
                isAssist: false
              });
            } else {
              this.renderBattleBar();
            }
          } else if (pin.tier === 'assist') {
            this.sound.playHitBurst();
            this.floatingTexts.push({ x: px, y: py - 24, text: 'GRAMMAR ASSIST +50', color: '#059669', life: 1.0 });
            if (this.battleMode === 'boss') {
              this.projectiles.push({
                x: px, y: py,
                tx: w - 90, ty: 78,
                progress: 0,
                dmg: 35,
                isCrit: false,
                isAssist: true
              });
            } else {
              this.renderBattleBar();
            }
          } else {
            this.sound.playWrongBuzzer();
            pin.bounceVelY = -140;
            pin.tilt = (Math.random() - 0.5) * 1.1;
            for (let i = 0; i < 5; i++) {
              this.particles.push({
                x: px, y: py,
                vx: (Math.random() - 0.5) * 60, vy: -30 - Math.random() * 40,
                life: 0.4, color: '#94A3B8'
              });
            }
          }
        }
      } else if (pin.tier === 'miss' || pin.tier === 'assist') {
        pin.bounceOffsetY += pin.bounceVelY * dt;
        pin.bounceVelY += 420 * dt;
        if (pin.bounceOffsetY > 40) pin.bounceOffsetY = 40;
      }
    }

    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];
      pr.progress += dt * (pr.isCrit ? 3.2 : 2.6);
      if (pr.progress >= 1) {
        this.projectiles.splice(i, 1);
        this.bossHp = Math.max(0, this.bossHp - pr.dmg);
        this.bossState = this.bossHp <= 0 ? 'defeated' : 'hit';
        this.bossHitTimer = pr.isCrit ? 0.36 : 0.25;
        this.shakeTimer = pr.isCrit ? 0.24 : 0.12;
        this.sound.playBossHit();
        this.triggerBossRecoil();
        if (this.bossHp <= 0) {
          this.setBossTaunt('Defeated!');
          document.getElementById('boss-float-badge')?.classList.add('is-defeated');
        } else {
          this.setBossTaunt(pr.isCrit ? 'CRITICAL HIT!' : 'Direct hit!');
        }
        this.floatingTexts.push({
          x: pr.tx - 24,
          y: 112,
          text: pr.isCrit ? `CRIT -${pr.dmg}!` : `-${pr.dmg}`,
          color: pr.isCrit ? '#D97706' : (pr.isAssist ? '#059669' : '#E11D48'),
          life: 0.95
        });
        this.renderBattleBar();
      }
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
      if (p.life <= 0) this.particles.splice(i, 1);
    }

    for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
      const f = this.floatingTexts[i];
      f.y -= 28 * dt;
      f.life -= dt;
      if (f.life <= 0) this.floatingTexts.splice(i, 1);
    }

    for (let i = this.floatingEmotes.length - 1; i >= 0; i--) {
      const em = this.floatingEmotes[i];
      em.y -= 0.22 * dt;
      em.life -= dt;
      if (em.life <= 0) this.floatingEmotes.splice(i, 1);
    }
  }

  drawBossMini(now) {
    const badge = document.getElementById('boss-float-badge');
    if (!badge || badge.style.display === 'none') return;
    const c = document.getElementById('boss-mini-canvas');
    const bctx = c.getContext('2d');
    bctx.clearRect(0, 0, c.width, c.height);
    const sprite =
      this.bossState === 'defeated'
        ? this.sprites.bossDefeated
        : (this.bossState === 'hit'
          ? this.sprites.bossHit
          : (this.bossState === 'smug'
            ? this.sprites.bossSmug
            : (this.bossState === 'angry' ? this.sprites.bossAngry : this.sprites.bossIdle)));

    if (sprite && sprite.loaded) {
      bctx.drawImage(sprite.img, 4, 4, 118, 118);
    } else {
      drawBossFallback(bctx, 63, 66, 104, this.bossState, now);
    }
  }

  drawStage(now) {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.clearRect(0, 0, w, h);
    if (!this.selectedTheme) return;

    ctx.save();
    if (this.shakeTimer > 0) {
      ctx.translate((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10);
    }

    if (!this.sceneAsset || !this.sceneAsset.loaded) {
      drawSceneBlueprint(ctx, w, h, this.selectedTheme, false);
    }

    if (this.phase === 'reveal' && this.currentTarget) {
      const hs = this.currentTarget;
      const pulse = 0.65 + Math.sin(now * 0.008) * 0.35;
      ctx.save();
      ctx.strokeStyle = `rgba(217, 119, 6, ${pulse})`;
      ctx.lineWidth = 4.5;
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
        ctx.roundRect(-bw / 2 - 4, -bh / 2 - 4, bw + 8, bh + 8, 8);
        ctx.stroke();
      }
      ctx.restore();
    }

    for (const pin of this.pins) {
      if (pin.delay > 0) continue;
      const tx = pin.xNorm * w;
      const ty = pin.yNorm * h + pin.bounceOffsetY;
      const startY = ty - 90 * (1 - pin.progress);

      ctx.save();
      ctx.translate(tx, startY);
      if (pin.landed) {
        if (pin.tier === 'crit') {
          ctx.strokeStyle = '#F59E0B';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(0, -14, 20 + Math.sin(now * 0.012) * 2, 0, Math.PI * 2);
          ctx.stroke();
        } else if (pin.tier === 'assist') {
          ctx.strokeStyle = '#059669';
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.arc(0, -14, 18, 0, Math.PI * 2);
          ctx.stroke();
        } else if (pin.tier === 'miss') {
          ctx.strokeStyle = '#E11D48';
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.moveTo(-9, -23);
          ctx.lineTo(9, -5);
          ctx.moveTo(9, -23);
          ctx.lineTo(-9, -5);
          ctx.stroke();
        }
      }
      ctx.rotate(pin.tilt);
      const spr = pin.team === 'blue' ? this.sprites.pinBlue : this.sprites.pinRed;
      if (spr && spr.loaded) {
        ctx.drawImage(spr.img, -16, -32, 32, 32);
      } else {
        ctx.fillStyle = pin.team === 'blue' ? '#2563EB' : '#E11D48';
        ctx.beginPath();
        ctx.arc(0, -16, 10, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#0F172A';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.restore();
    }

    for (const pr of this.projectiles) {
      const px = pr.x + (pr.tx - pr.x) * pr.progress;
      const py = pr.y + (pr.ty - pr.y) * pr.progress;
      ctx.fillStyle = pr.isCrit ? '#F59E0B' : (pr.isAssist ? '#059669' : '#4F46E5');
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(px, py, pr.isCrit ? 11 : (pr.isAssist ? 5 : 7), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    for (const p of this.particles) {
      ctx.globalAlpha = Math.max(0, p.life * 2);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    for (const f of this.floatingTexts) {
      ctx.globalAlpha = Math.max(0, f.life);
      ctx.font = '700 20px "Space Grotesk", sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 4;
      ctx.strokeText(f.text, f.x, f.y);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, f.y);
    }
    ctx.globalAlpha = 1;

    for (const em of this.floatingEmotes) {
      const ex = em.x * w;
      const ey = em.y * h;
      ctx.save();
      ctx.globalAlpha = Math.min(1, em.life);
      ctx.font = '700 13px "Space Grotesk", sans-serif';
      const tw = ctx.measureText(em.label).width + 20;
      ctx.fillStyle = '#FFFFFF';
      ctx.strokeStyle = em.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(ex - tw / 2, ey - 14, tw, 28, 8);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = em.color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(em.label, ex, ey);
      ctx.restore();
    }
    ctx.globalAlpha = 1;

    ctx.restore();
  }
}

window.addEventListener('DOMContentLoaded', () => new HostGame());
