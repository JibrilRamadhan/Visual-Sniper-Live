# Visual Sniper Live — Second-Screen Interactive Visual Dictionary

Ultra-lightweight second-screen classroom party game built with pure HTML5, CSS3, Vanilla JS (ES Modules), and HTML5 Canvas 2D.

## 1. Local Testing (Zero Config)
1. Serve the folder with any static HTTP server (required for ES Modules):
   ```bash
   npx serve .
   ```
   *(Or `python -m http.server 8080`)*
2. Open `host.html` in Tab 1.
3. Click **Add 5 Demo Bots** to preview Pin Rain + Boss Raid / Tug-of-War solo, **or** open `play.html?room=XXXXXX` in Tab 2 to join as a student via `BroadcastChannel`.

## 2. Adding Scene Images & Mapping Hotspots (`editor.html`)
1. Place your `.webp` or `.png` images in `assets/scenes/` (`theme_01_tech.webp` through `theme_07_tennis.webp`) and optional sprites in `assets/sprites/`.
   - If an image is not present yet, the game automatically renders a clean Canvas 2D blueprint fallback.
2. Open `editor.html` in your browser.
3. Select a theme (or upload a local image), click-and-drag boxes over each object, edit the English/Indonesian fields, and click **Export themes.json** to replace `data/themes.json`.

## 3. Classroom Deployment (Vercel + Supabase Realtime)
1. Create a free project at [Supabase](https://supabase.com/) (no SQL tables required).
2. Copy your **Project URL** and **Anon Public Key** into `js/config.js`:
   ```js
   SUPABASE_URL: 'https://your-project.supabase.co',
   SUPABASE_ANON_KEY: 'your-anon-key',
   ```
3. Deploy the `visual-sniper-live` folder to Vercel or Cloudflare Pages (`npx vercel --prod`).
4. Open `host.html` on the classroom projector and let students scan the QR code from their phones.
