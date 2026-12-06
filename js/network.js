import { CONFIG, isSupabaseConfigured } from './config.js';

/**
 * Dual-Sync Transport Layer:
 * - Mode A: Supabase Realtime Broadcast + Presence (when CONFIG.SUPABASE_URL & KEY are set)
 * - Mode B: Local BroadcastChannel (zero-config multi-tab testing on same browser)
 */
export class RoomNetwork {
  constructor(roomCode, role = 'player', profile = null) {
    this.roomCode = String(roomCode).trim().toUpperCase();
    this.role = role; // 'host' | 'player'
    this.profile = profile; // { playerId, name, nim, team }
    this.mode = isSupabaseConfigured() ? 'supabase' : 'local';

    this.listeners = new Map();
    this.presenceListeners = [];
    this.localRoster = new Map();
    this.channel = null;
    this.supabaseClient = null;
  }

  on(event, fn) {
    if (!this.listeners.has(event)) this.listeners.set(event, []);
    this.listeners.get(event).push(fn);
  }

  onPresence(fn) {
    this.presenceListeners.push(fn);
  }

  _emit(event, payload) {
    const fns = this.listeners.get(event) || [];
    fns.forEach((fn) => fn(payload));
  }

  _emitPresence(players) {
    this.presenceListeners.forEach((fn) => fn(players));
  }

  async connect() {
    if (this.mode === 'supabase' && window.supabase) {
      const { createClient } = window.supabase;
      this.supabaseClient = createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY);
      this.channel = this.supabaseClient.channel(`room:${this.roomCode}`, {
        config: {
          broadcast: { self: false },
          presence: { key: this.profile?.playerId || `host_${this.roomCode}` }
        }
      });

      this.channel.on('broadcast', { event: 'msg' }, ({ payload }) => {
        if (payload && payload.type) {
          this._emit(payload.type, payload.data);
        }
      });

      this.channel.on('presence', { event: 'sync' }, () => {
        const state = this.channel.presenceState();
        const players = [];
        Object.values(state).forEach((entries) => {
          entries.forEach((entry) => {
            if (entry.role === 'player') players.push(entry);
          });
        });
        this._emitPresence(players);
      });

      await new Promise((resolve) => {
        this.channel.subscribe(async (status) => {
          if (status === 'SUBSCRIBED') {
            if (this.profile) {
              await this.channel.track({ role: this.role, ...this.profile });
            } else {
              await this.channel.track({ role: 'host' });
            }
            resolve();
          }
        });
      });
      return this.mode;
    }

    // Mode B: BroadcastChannel fallback
    this.channel = new BroadcastChannel(`vsniper_${this.roomCode}`);
    this.channel.onmessage = (ev) => {
      const msg = ev.data;
      if (!msg || !msg.type) return;

      if (msg.type === '__presence_join' && this.role === 'host') {
        this.localRoster.set(msg.data.playerId, msg.data);
        this._emitPresence(Array.from(this.localRoster.values()));
        this.send('host_sync_ack', { targetId: msg.data.playerId });
      } else if (msg.type === '__presence_leave' && this.role === 'host') {
        this.localRoster.delete(msg.data.playerId);
        this._emitPresence(Array.from(this.localRoster.values()));
      } else if (msg.type === '__presence_ping' && this.role === 'player' && this.profile) {
        this.channel.postMessage({ type: '__presence_join', data: this.profile });
      } else {
        this._emit(msg.type, msg.data);
      }
    };

    if (this.role === 'player' && this.profile) {
      this.channel.postMessage({ type: '__presence_join', data: this.profile });
      window.addEventListener('beforeunload', () => {
        try {
          this.channel.postMessage({ type: '__presence_leave', data: { playerId: this.profile.playerId } });
        } catch (e) {}
      });
    } else if (this.role === 'host') {
      this.channel.postMessage({ type: '__presence_ping', data: {} });
    }

    return this.mode;
  }

  async send(type, data = {}) {
    if (!this.channel) return;
    if (this.mode === 'supabase') {
      await this.channel.send({
        type: 'broadcast',
        event: 'msg',
        payload: { type, data }
      });
    } else {
      this.channel.postMessage({ type, data });
    }
  }

  disconnect() {
    if (!this.channel) return;
    if (this.mode === 'supabase' && this.supabaseClient) {
      this.supabaseClient.removeChannel(this.channel);
    } else {
      this.channel.close();
    }
    this.channel = null;
  }
}
