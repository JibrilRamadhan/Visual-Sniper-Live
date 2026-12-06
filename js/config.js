export const CONFIG = {
  // Fill these two values from your Supabase Project Settings > API to enable multi-device Wi-Fi play.
  // Leave empty to use local BroadcastChannel + Demo Bots mode automatically.
  SUPABASE_URL: 'https://hyrwzrowxqxkwjovohsi.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_GoGbus8PX1SFOuchbgUjNA__aeZY2bk',

  DEFAULTS: {
    ROUND_TIMER: 15,
    ROUND_COUNT: 10,
    HITBOX_PADDING: 0.03, // +3% forgiveness padding around normalized boxes
    BOSS_MAX_HP: 1000,
    BASE_HIT_SCORE: 100,
    SPEED_BONUS_MAX: 50
  }
};

export function isSupabaseConfigured() {
  return Boolean(
    CONFIG.SUPABASE_URL &&
    CONFIG.SUPABASE_ANON_KEY &&
    CONFIG.SUPABASE_URL.startsWith('http') &&
    !CONFIG.SUPABASE_URL.includes('YOUR_')
  );
}
